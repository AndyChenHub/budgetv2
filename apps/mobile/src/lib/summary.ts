import {
  isIncomeCategory,
  type BudgetScope,
  type BudgetTransaction,
  type Member,
  type RecurringItem,
} from "@budget-app/shared";
import {
  ANDREW_ACCENT,
  ANNIE_ACCENT,
  EXTRA_MEMBER_ACCENTS,
  FALLBACK_MEMBER_ACCENT,
  TOGETHER_ACCENT,
  type MemberAccentPalette,
} from "../tokens";
import { deriveAccessibleMemberPalette } from "./categories";

export {
  ANDREW_ACCENT,
  ANNIE_ACCENT,
  EXTRA_MEMBER_ACCENTS,
  FALLBACK_MEMBER_ACCENT,
  TOGETHER_ACCENT,
  type MemberAccentPalette,
};

/** True when a logged/pending transaction represents additional income (not an expense refund). */
export function isIncomeTransaction(
  tx: Pick<BudgetTransaction, "categoryType" | "amountCents">,
): boolean {
  return tx.amountCents < 0 && isIncomeCategory(tx.categoryType);
}

/** Scope key used across Home, Summary, and Yearly Savings views: `"all"`, `"together"`, or a member UUID. */
export type BudgetScopeKey = "all" | "together" | string;

/**
 * Matches a transaction or recurring item against a view scope:
 * - `"all"` → every item across Personal + Together
 * - `"together"` → shared Together items paid/owned by any member
 * - `<memberId>` → that specific member's Personal items only
 */
export function matchesBudgetViewScope(
  item: { memberId: string; budgetScope?: BudgetScope | null },
  scopeKey: BudgetScopeKey,
): boolean {
  if (scopeKey === "all") return true;
  const itemScope: BudgetScope =
    item.budgetScope === "together" ? "together" : "personal";
  if (scopeKey === "together") return itemScope === "together";
  return itemScope === "personal" && item.memberId === scopeKey;
}

function resolveScopeKey(options: {
  scopeKey?: BudgetScopeKey | null;
  memberId?: string | null;
}): BudgetScopeKey {
  if (options.scopeKey && options.scopeKey.trim().length > 0) {
    return options.scopeKey.trim();
  }
  if (options.memberId && options.memberId.trim().length > 0) {
    return options.memberId.trim();
  }
  return "all";
}

function collectScopedBudgets(
  members: ReadonlyArray<Member>,
  scopeKey: BudgetScopeKey,
  sharedCategoryBudgets?: Record<string, number>,
): { catBudgetMap: Map<string, number>; totalBudgetCents: number } {
  const catBudgetMap = new Map<string, number>();
  let totalBudgetCents = 0;

  const addRecord = (record: Record<string, number> | undefined) => {
    for (const [cat, rawCap] of Object.entries(record ?? {})) {
      if (Number.isSafeInteger(rawCap) && rawCap > 0) {
        catBudgetMap.set(cat, (catBudgetMap.get(cat) ?? 0) + rawCap);
        totalBudgetCents += rawCap;
      }
    }
  };

  if (scopeKey === "together") {
    addRecord(sharedCategoryBudgets);
  } else if (scopeKey === "all") {
    for (const m of members) addRecord(m.categoryBudgets);
    addRecord(sharedCategoryBudgets);
  } else {
    const target = members.find((m) => m.id === scopeKey);
    if (target) addRecord(target.categoryBudgets);
  }

  return { catBudgetMap, totalBudgetCents };
}

export interface MonthlyCashflow {
  monthKey: string;
  scopeKey: BudgetScopeKey;
  variableSpentCents: number;
  recurringExpenseCents: number;
  recurringIncomeCents: number;
  /** One-off / additional income logged directly in this month (`categoryType = "INCOME"`). */
  extraIncomeCents: number;
  /** Combined recurring baseline income plus additional logged income for this month. */
  totalIncomeCents: number;
  totalOutflowCents: number;
  netCashflowCents: number;
  activeExpenseCount: number;
  activeIncomeCount: number;
  extraIncomeCount: number;
}

/** Integer-cent monthly cashflow combining active recurring baseline items with logged transactions. */
export function computeMonthlyCashflow(
  transactions: ReadonlyArray<BudgetTransaction>,
  recurringItems: ReadonlyArray<RecurringItem>,
  monthKey: string,
  scopeKey: BudgetScopeKey,
): MonthlyCashflow {
  let variableSpentCents = 0;
  let extraIncomeCents = 0;
  let extraIncomeCount = 0;
  for (const tx of transactions) {
    if (tx.status !== "logged" || !tx.txDate.startsWith(monthKey)) continue;
    if (!matchesBudgetViewScope(tx, scopeKey)) continue;
    if (isIncomeTransaction(tx)) {
      extraIncomeCents += Math.abs(tx.amountCents);
      extraIncomeCount += 1;
    } else {
      variableSpentCents += tx.amountCents;
    }
  }

  let recurringExpenseCents = 0;
  let recurringIncomeCents = 0;
  let activeExpenseCount = 0;
  let activeIncomeCount = 0;
  for (const item of recurringItems) {
    if (!item.isActive) continue;
    if (!matchesBudgetViewScope(item, scopeKey)) continue;
    if (item.kind === "income") {
      recurringIncomeCents += item.amountCents;
      activeIncomeCount += 1;
    } else {
      recurringExpenseCents += item.amountCents;
      activeExpenseCount += 1;
    }
  }

  const totalIncomeCents = recurringIncomeCents + extraIncomeCents;
  const totalOutflowCents = variableSpentCents + recurringExpenseCents;
  return {
    monthKey,
    scopeKey,
    variableSpentCents,
    recurringExpenseCents,
    recurringIncomeCents,
    extraIncomeCents,
    totalIncomeCents,
    totalOutflowCents,
    netCashflowCents: totalIncomeCents - totalOutflowCents,
    activeExpenseCount,
    activeIncomeCount,
    extraIncomeCount,
  };
}

export interface YearlyCashflow {
  year: number;
  throughMonth: number;
  scopeKey: BudgetScopeKey;
  ytdVariableSpentCents: number;
  ytdRecurringExpenseCents: number;
  ytdRecurringIncomeCents: number;
  ytdExtraIncomeCents: number;
  ytdTotalIncomeCents: number;
  ytdTotalOutflowCents: number;
  ytdNetSavingsCents: number;
  hasIncomeConfigured: boolean;
}

/**
 * Integer-cent year-to-date cashflow for calendar year `year` from January
 * through `throughMonth` (inclusive, 1..12).
 */
export function computeYearlyCashflow(
  transactions: ReadonlyArray<BudgetTransaction>,
  recurringItems: ReadonlyArray<RecurringItem>,
  year: number,
  throughMonth: number,
  scopeKey: BudgetScopeKey,
): YearlyCashflow {
  const safeMonth = Math.max(1, Math.min(12, Math.floor(throughMonth || 1)));
  const startKey = `${String(year).padStart(4, "0")}-01`;
  const endKey = `${String(year).padStart(4, "0")}-${String(safeMonth).padStart(2, "0")}`;

  let ytdVariableSpentCents = 0;
  let ytdExtraIncomeCents = 0;
  for (const tx of transactions) {
    if (tx.status !== "logged" || tx.txDate.length < 7) continue;
    const mk = tx.txDate.slice(0, 7);
    if (mk < startKey || mk > endKey) continue;
    if (!matchesBudgetViewScope(tx, scopeKey)) continue;
    if (isIncomeTransaction(tx)) {
      ytdExtraIncomeCents += Math.abs(tx.amountCents);
    } else {
      ytdVariableSpentCents += tx.amountCents;
    }
  }

  let monthlyExpenseCents = 0;
  let monthlyIncomeCents = 0;
  for (const item of recurringItems) {
    if (!item.isActive) continue;
    if (!matchesBudgetViewScope(item, scopeKey)) continue;
    if (item.kind === "income") {
      monthlyIncomeCents += item.amountCents;
    } else {
      monthlyExpenseCents += item.amountCents;
    }
  }

  const ytdRecurringExpenseCents = monthlyExpenseCents * safeMonth;
  const ytdRecurringIncomeCents = monthlyIncomeCents * safeMonth;
  const ytdTotalIncomeCents = ytdRecurringIncomeCents + ytdExtraIncomeCents;
  const ytdTotalOutflowCents = ytdVariableSpentCents + ytdRecurringExpenseCents;

  return {
    year,
    throughMonth: safeMonth,
    scopeKey,
    ytdVariableSpentCents,
    ytdRecurringExpenseCents,
    ytdRecurringIncomeCents,
    ytdExtraIncomeCents,
    ytdTotalIncomeCents,
    ytdTotalOutflowCents,
    ytdNetSavingsCents: ytdTotalIncomeCents - ytdTotalOutflowCents,
    hasIncomeConfigured: monthlyIncomeCents > 0 || ytdExtraIncomeCents > 0,
  };
}

export interface YearlyMonthSavingsRow {
  monthKey: string; // YYYY-MM
  monthNumber: number; // 1..12
  label: string; // e.g. "January"
  shortLabel: string; // e.g. "Jan"
  recurringIncomeCents: number;
  extraIncomeCents: number;
  totalIncomeCents: number;
  recurringExpenseCents: number;
  variableSpentCents: number;
  totalOutflowCents: number;
  netSavingsCents: number;
  cumulativeSavingsCents: number;
  transactionCount: number;
}

const FULL_MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/**
 * Computes chronological (Jan..throughMonth) integer-cent monthly savings rows
 * and running YTD cumulative totals for a calendar year and budget scope.
 */
export function computeYearlyMonthlySavings(
  transactions: ReadonlyArray<BudgetTransaction>,
  recurringItems: ReadonlyArray<RecurringItem>,
  year: number,
  throughMonth: number,
  scopeKey: BudgetScopeKey = "all",
): YearlyMonthSavingsRow[] {
  const safeMonth = Math.max(1, Math.min(12, Math.floor(throughMonth || 1)));
  const yearPrefix = `${String(year).padStart(4, "0")}-`;

  let monthlyIncomeCents = 0;
  let monthlyExpenseCents = 0;
  for (const item of recurringItems) {
    if (!item.isActive) continue;
    if (!matchesBudgetViewScope(item, scopeKey)) continue;
    if (item.kind === "income") {
      monthlyIncomeCents += item.amountCents;
    } else {
      monthlyExpenseCents += item.amountCents;
    }
  }

  const byMonth = new Map<
    number,
    { spentCents: number; extraIncomeCents: number; count: number }
  >();
  for (const tx of transactions) {
    if (tx.status !== "logged" || !tx.txDate.startsWith(yearPrefix)) continue;
    const mNum = Number(tx.txDate.slice(5, 7));
    if (!Number.isInteger(mNum) || mNum < 1 || mNum > safeMonth) continue;
    if (!matchesBudgetViewScope(tx, scopeKey)) continue;
    const prev = byMonth.get(mNum) ?? {
      spentCents: 0,
      extraIncomeCents: 0,
      count: 0,
    };
    if (isIncomeTransaction(tx)) {
      byMonth.set(mNum, {
        spentCents: prev.spentCents,
        extraIncomeCents: prev.extraIncomeCents + Math.abs(tx.amountCents),
        count: prev.count + 1,
      });
    } else {
      byMonth.set(mNum, {
        spentCents: prev.spentCents + tx.amountCents,
        extraIncomeCents: prev.extraIncomeCents,
        count: prev.count + 1,
      });
    }
  }

  const rows: YearlyMonthSavingsRow[] = [];
  let runningCents = 0;
  for (let m = 1; m <= safeMonth; m += 1) {
    const agg = byMonth.get(m) ?? {
      spentCents: 0,
      extraIncomeCents: 0,
      count: 0,
    };
    const totalIncomeCents = monthlyIncomeCents + agg.extraIncomeCents;
    const totalOutflowCents = monthlyExpenseCents + agg.spentCents;
    const netSavingsCents = totalIncomeCents - totalOutflowCents;
    runningCents += netSavingsCents;
    const fullName = FULL_MONTH_NAMES[m - 1]!;
    rows.push({
      monthKey: `${yearPrefix}${String(m).padStart(2, "0")}`,
      monthNumber: m,
      label: fullName,
      shortLabel: fullName.slice(0, 3),
      recurringIncomeCents: monthlyIncomeCents,
      extraIncomeCents: agg.extraIncomeCents,
      totalIncomeCents,
      recurringExpenseCents: monthlyExpenseCents,
      variableSpentCents: agg.spentCents,
      totalOutflowCents,
      netSavingsCents,
      cumulativeSavingsCents: runningCents,
      transactionCount: agg.count,
    });
  }

  return rows;
}

function pickDeterministicMemberAccent(seed: string): MemberAccentPalette {
  const clean = seed.trim().toLowerCase();
  if (clean.length === 0 || EXTRA_MEMBER_ACCENTS.length === 0) {
    return FALLBACK_MEMBER_ACCENT;
  }
  let hash = 2166136261;
  for (let i = 0; i < clean.length; i += 1) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return EXTRA_MEMBER_ACCENTS[hash % EXTRA_MEMBER_ACCENTS.length] ?? FALLBACK_MEMBER_ACCENT;
}

/**
 * Resolves the canonical Summary color palette for a household member:
 * - Annie (`AQ`) → iOS Blue (`ANNIE_ACCENT`)
 * - Andrew (`AC`) → Emerald Green (`ANDREW_ACCENT`)
 * - Any additional member with a valid `avatarColor` → hue-preserved WCAG-clamped palette
 * - Any additional member without a valid `avatarColor` → deterministic distinct palette from `EXTRA_MEMBER_ACCENTS`
 */
export function getMemberSummaryColors(
  member: Pick<Member, "displayName" | "memberCode" | "avatarColor">,
): MemberAccentPalette {
  const code = (member.memberCode ?? "").trim().toUpperCase();
  const name = (member.displayName ?? "").trim().toLowerCase();
  if (code === "AQ" || name === "annie" || name.startsWith("annie ")) {
    return ANNIE_ACCENT;
  }
  if (code === "AC" || name === "andrew" || name.startsWith("andrew ")) {
    return ANDREW_ACCENT;
  }
  const derived = deriveAccessibleMemberPalette(member.avatarColor);
  if (derived) return derived;
  return pickDeterministicMemberAccent(code || name);
}

export interface MemberSpendSlice {
  memberId: string;
  displayName: string;
  memberCode: string;
  avatarColor: string;
  totalCents: number;
  count: number;
}

export interface CategoryBreakdown {
  category: string;
  budgetCents: number;
  totalCents: number;
  leftToSpendCents: number;
  count: number;
  /** Share of positive net category spend (0..100; 0 when category net <= 0). */
  percent: number;
  /** Usage % of category budget (null when budgetCents === 0). */
  budgetPercent: number | null;
  isOverBudget: boolean;
  /** Per-member net integer-cent breakdown in stable member order (for stacked `Everyone` bars). */
  byMember: MemberSpendSlice[];
}

export interface MemberBreakdown {
  memberId: string;
  displayName: string;
  memberCode: string;
  avatarColor: string;
  budgetCents: number;
  totalCents: number;
  leftToSpendCents: number;
  count: number;
  percent: number;
}

export interface MonthlySummary {
  monthKey: string; // YYYY-MM
  totalCents: number;
  refundTotalCents: number;
  totalBudgetCents: number;
  leftToSpendCents: number;
  transactionCount: number;
  byCategory: CategoryBreakdown[];
  byMember: MemberBreakdown[];
}

export interface ComputeSummaryOptions {
  /** Include all configured categories even when actual spend is 0. */
  categories?: ReadonlyArray<string>;
  /** Unified budget scope (`"all"`, `"together"`, or a member UUID for their personal entries). */
  scopeKey?: BudgetScopeKey | null;
  /** Shared monthly category budget caps (integer cents) for the Together bucket. */
  sharedCategoryBudgets?: Record<string, number>;
  /** Legacy shorthand equivalent to `scopeKey: memberId ?? "all"`. */
  memberId?: string | null;
}

export function getAvailableMonths(
  transactions: ReadonlyArray<BudgetTransaction>,
  currentMonthKey: string,
): string[] {
  const set = new Set<string>([currentMonthKey]);
  for (const tx of transactions) {
    if (tx.status === "logged" && tx.txDate.length >= 7) {
      set.add(tx.txDate.slice(0, 7));
    }
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

const MONTH_KEY_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;
const MAX_CONTINUOUS_MONTH_SPAN = 120; // 10-year safety cap against stray typo dates
const MAX_FUTURE_MONTH_SPAN = 60; // 5-year forward safety cap keeping currentMonth reachable
let monthLabelFormatter: Intl.DateTimeFormat | null = null;

export interface ContinuousMonthRange {
  /** Continuous `YYYY-MM` list from `maxMonth` down to `minMonth` (inclusive, descending). */
  monthsDesc: string[];
  /** Distinct 4-digit years descending across `[minMonth, maxMonth]`. */
  yearsDesc: number[];
  minMonth: string;
  maxMonth: string;
  /** Months that actually contain at least one transaction entry. */
  dataMonthSet: Set<string>;
}

function monthKeyToOrdinal(key: string): number | null {
  const match = MONTH_KEY_PATTERN.exec(key);
  if (!match) return null;
  return Number(match[1]) * 12 + (Number(match[2]) - 1);
}

function ordinalToMonthKey(ordinal: number): string {
  const year = Math.floor(ordinal / 12);
  const month = (ordinal % 12) + 1;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
}

/**
 * Expands available data months into a continuous descending month/year range
 * spanning from the earliest available data month up to the later of
 * `currentMonthKey` and the newest data month (bounded safely against extreme
 * outlier dates so `MonthStrip` stays fast and always keeps `currentMonthKey`).
 */
export function buildContinuousMonthRange(
  dataMonths: ReadonlyArray<string>,
  currentMonthKey: string,
  options: { maxSpanMonths?: number; maxFutureMonths?: number } = {},
): ContinuousMonthRange {
  const maxSpan = Math.max(1, options.maxSpanMonths ?? MAX_CONTINUOUS_MONTH_SPAN);
  const parsedCurrent = monthKeyToOrdinal(currentMonthKey);
  const now = new Date();
  const currentOrd =
    parsedCurrent ?? now.getFullYear() * 12 + now.getMonth();
  const maxFuture = Math.max(
    0,
    Math.min(options.maxFutureMonths ?? MAX_FUTURE_MONTH_SPAN, maxSpan - 1),
  );
  const upperCapOrd = currentOrd + maxFuture;

  const dataMonthSet = new Set<string>();
  let minOrd = currentOrd;
  let latestTxOrd = currentOrd;
  for (const raw of dataMonths) {
    const key = raw.slice(0, 7);
    const ord = monthKeyToOrdinal(key);
    if (ord === null) continue;
    dataMonthSet.add(key);
    if (ord < minOrd) {
      minOrd = ord;
    }
    if (ord > latestTxOrd) {
      latestTxOrd = ord;
    }
  }

  const maxOrd = Math.min(Math.max(currentOrd, latestTxOrd), upperCapOrd);
  const clampedMinOrd = Math.max(minOrd, maxOrd - (maxSpan - 1));
  const monthsDesc: string[] = [];
  const yearSet = new Set<number>();
  for (let ord = maxOrd; ord >= clampedMinOrd; ord -= 1) {
    const mk = ordinalToMonthKey(ord);
    monthsDesc.push(mk);
    yearSet.add(Math.floor(ord / 12));
  }

  return {
    monthsDesc,
    yearsDesc: Array.from(yearSet).sort((a, b) => b - a),
    minMonth: ordinalToMonthKey(clampedMinOrd),
    maxMonth: ordinalToMonthKey(maxOrd),
    dataMonthSet,
  };
}

/**
 * Returns descending `YYYY-MM` keys strictly inside calendar `year`:
 * - Past years (`year < currentYear`): full year `YYYY-12` down to `YYYY-01`.
 * - Current year: `YYYY-01` through the later of `currentMonthKey` and the
 *   latest month with data in `year` (so January only shows January of the new year).
 * - Future years: `YYYY-01` through the latest month with data in `year`.
 */
export function getYearMonthKeysDesc(
  year: number,
  dataMonths: ReadonlyArray<string>,
  currentMonthKey: string,
): string[] {
  const safeYear = Math.max(1900, Math.min(9999, Math.floor(year)));
  const yearPrefix = `${String(safeYear).padStart(4, "0")}-`;
  const match = MONTH_KEY_PATTERN.exec(currentMonthKey);
  const now = new Date();
  const currentYear = match ? Number(match[1]) : now.getFullYear();
  const currentMonthNum = match ? Number(match[2]) : now.getMonth() + 1;

  let latestDataMonth = 0;
  for (const raw of dataMonths) {
    const key = raw.slice(0, 7);
    if (!key.startsWith(yearPrefix)) continue;
    const m = MONTH_KEY_PATTERN.exec(key);
    if (!m) continue;
    const monthNum = Number(m[2]);
    if (monthNum > latestDataMonth) latestDataMonth = monthNum;
  }

  const endMonth =
    safeYear < currentYear
      ? 12
      : safeYear === currentYear
        ? Math.max(1, Math.min(12, Math.max(currentMonthNum, latestDataMonth)))
        : Math.max(1, Math.min(12, latestDataMonth));

  const out: string[] = [];
  for (let m = endMonth; m >= 1; m -= 1) {
    out.push(`${yearPrefix}${String(m).padStart(2, "0")}`);
  }
  return out;
}

/**
 * Chooses the best landing month when jumping into a calendar `year` on Summary:
 * `currentMonthKey` for the current year, otherwise the newest month containing
 * logged data inside `year`, falling back to December (`YYYY-12`).
 */
export function pickDefaultMonthForYear(
  year: number,
  dataMonths: ReadonlyArray<string>,
  currentMonthKey: string,
): string {
  const safeYear = Math.max(1900, Math.min(9999, Math.floor(year)));
  const yearPrefix = `${String(safeYear).padStart(4, "0")}-`;
  if (currentMonthKey.startsWith(yearPrefix)) {
    return currentMonthKey;
  }
  let best: string | null = null;
  for (const raw of dataMonths) {
    const key = raw.slice(0, 7);
    if (!key.startsWith(yearPrefix) || !MONTH_KEY_PATTERN.test(key)) continue;
    if (best === null || key > best) {
      best = key;
    }
  }
  return best ?? `${yearPrefix}12`;
}

/**
 * Sorts category breakdown rows from most over budget to least over budget:
 * 1. Over-budget rows (`totalCents > budgetCents`) by largest dollar overrun first
 *    (ties broken by highest `%` of cap, highest spend, then name).
 * 2. On/under-budget rows with non-negative net spend and a cap or activity, by
 *    smallest remaining headroom first (`leftToSpendCents` ascending).
 * 3. Net-credit (refund) rows (`totalCents < 0`) by smallest net credit first.
 * 4. Completely unused rows (`totalCents === 0 && budgetCents === 0 && count === 0`)
 *    at the bottom, preserving their incoming relative order.
 */
export function sortCategoriesByOverBudget(
  rows: ReadonlyArray<CategoryBreakdown>,
): CategoryBreakdown[] {
  const tierOf = (r: CategoryBreakdown): number => {
    if (r.isOverBudget) return 0;
    if (r.totalCents < 0) return 2;
    if (r.budgetCents > 0 || r.totalCents > 0 || r.count > 0) return 1;
    return 3;
  };
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const tierDiff = tierOf(a.row) - tierOf(b.row);
      if (tierDiff !== 0) return tierDiff;
      if (tierOf(a.row) === 3) return a.index - b.index;
      const overA = a.row.totalCents - a.row.budgetCents;
      const overB = b.row.totalCents - b.row.budgetCents;
      if (overB !== overA) return overB - overA;
      const pctA =
        a.row.budgetPercent ??
        (a.row.isOverBudget ? Number.POSITIVE_INFINITY : -1);
      const pctB =
        b.row.budgetPercent ??
        (b.row.isOverBudget ? Number.POSITIVE_INFINITY : -1);
      if (pctB !== pctA) return pctB - pctA;
      if (b.row.totalCents !== a.row.totalCents) {
        return b.row.totalCents - a.row.totalCents;
      }
      return a.row.category.localeCompare(b.row.category);
    })
    .map((entry) => entry.row);
}

export function formatMonthLabel(monthKey: string): string {
  const [yearStr, monthStr] = monthKey.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  if (!year || !month) return monthKey;
  const dt = new Date(Date.UTC(year, month - 1, 1));
  if (!monthLabelFormatter) {
    monthLabelFormatter = new Intl.DateTimeFormat("en-AU", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
  }
  return monthLabelFormatter.format(dt);
}

const SHORT_MONTH_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/** Compact 3-letter pill label, e.g. `"Dec '26"` or `"Dec"` when matching `referenceYear`. */
export function formatMonthShortLabel(
  monthKey: string,
  options: { referenceYear?: number; includeYear?: boolean } = {},
): string {
  const [yearStr, monthStr] = monthKey.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  if (!year || !month || month < 1 || month > 12) return monthKey;
  const mon = SHORT_MONTH_LABELS[month - 1]!;
  const showYear =
    options.includeYear === true ||
    (options.referenceYear !== undefined && options.referenceYear !== year);
  return showYear ? `${mon} '${String(year).slice(-2)}` : mon;
}

/** Compact currency text for chart bar labels (integer cents, zero float storage). */
export function formatCompactCents(amountCents: number): string {
  const sign = amountCents < 0 ? "−" : "";
  const absDollars = Math.round(Math.abs(amountCents) / 100);
  if (absDollars >= 10_000) {
    return `${sign}$${Math.round(absDollars / 1000)}k`;
  }
  if (absDollars >= 1_000) {
    const tenths = Math.round(absDollars / 100);
    const whole = Math.floor(tenths / 10);
    const rem = tenths % 10;
    return rem === 0 ? `${sign}$${whole}k` : `${sign}$${whole}.${rem}k`;
  }
  return `${sign}$${absDollars}`;
}

export interface MonthlyTrendPoint {
  monthKey: string;
  shortLabel: string;
  totalCents: number;
  budgetCents: number;
  count: number;
  isOverBudget: boolean;
  /** Per-member net integer-cent slices in stable member order (used for stacked `Everyone` columns). */
  byMember: MemberSpendSlice[];
}

/** Computes chronological (oldest -> newest) monthly spend totals for historical trend bars. */
export function computeMonthlyTrend(
  transactions: ReadonlyArray<BudgetTransaction>,
  members: ReadonlyArray<Member>,
  monthKeysDesc: ReadonlyArray<string>,
  options: {
    scopeKey?: BudgetScopeKey | null;
    sharedCategoryBudgets?: Record<string, number>;
    memberId?: string | null;
    maxMonths?: number;
  } = {},
): MonthlyTrendPoint[] {
  const scopeKey = resolveScopeKey(options);
  const maxMonths = options.maxMonths ?? 12;
  const scopedMembers =
    scopeKey === "all" || scopeKey === "together"
      ? members
      : members.filter((m) => m.id === scopeKey);

  const { totalBudgetCents: monthlyBudgetCents } = collectScopedBudgets(
    members,
    scopeKey,
    options.sharedCategoryBudgets,
  );

  const orderedAsc = [...monthKeysDesc]
    .slice(0, Math.max(1, maxMonths))
    .sort((a, b) => a.localeCompare(b));
  const years = new Set(orderedAsc.map((k) => k.slice(0, 4)));
  const multiYear = years.size > 1;

  const totals = new Map<string, { totalCents: number; count: number }>();
  const memberMonthTotals = new Map<
    string,
    Map<string, { totalCents: number; count: number }>
  >();
  for (const tx of transactions) {
    if (tx.status !== "logged" || tx.txDate.length < 7) continue;
    if (isIncomeTransaction(tx)) continue;
    if (!matchesBudgetViewScope(tx, scopeKey)) continue;
    const mk = tx.txDate.slice(0, 7);
    const prev = totals.get(mk) ?? { totalCents: 0, count: 0 };
    totals.set(mk, {
      totalCents: prev.totalCents + tx.amountCents,
      count: prev.count + 1,
    });

    let perMem = memberMonthTotals.get(mk);
    if (!perMem) {
      perMem = new Map();
      memberMonthTotals.set(mk, perMem);
    }
    const prevM = perMem.get(tx.memberId) ?? { totalCents: 0, count: 0 };
    perMem.set(tx.memberId, {
      totalCents: prevM.totalCents + tx.amountCents,
      count: prevM.count + 1,
    });
  }

  return orderedAsc.map((monthKey) => {
    const agg = totals.get(monthKey) ?? { totalCents: 0, count: 0 };
    const perMem = memberMonthTotals.get(monthKey);
    const byMember: MemberSpendSlice[] = scopedMembers
      .map((m) => {
        const mAgg = perMem?.get(m.id);
        return {
          memberId: m.id,
          displayName: m.displayName,
          memberCode: m.memberCode ?? "",
          avatarColor: getMemberSummaryColors(m).color,
          totalCents: mAgg?.totalCents ?? 0,
          count: mAgg?.count ?? 0,
        };
      })
      .filter((s) => s.count > 0);
    return {
      monthKey,
      shortLabel: formatMonthShortLabel(monthKey, { includeYear: multiYear }),
      totalCents: agg.totalCents,
      budgetCents: monthlyBudgetCents,
      count: agg.count,
      isOverBudget: monthlyBudgetCents > 0 && agg.totalCents > monthlyBudgetCents,
      byMember,
    };
  });
}

export interface MonthDelta {
  diffCents: number;
  percentChange: number;
  direction: "up" | "down" | "flat";
}

/** Compares two months' net spend when the baseline month has positive spend. */
export function computeMonthOverMonthDelta(
  currentCents: number,
  previousCents: number,
): MonthDelta | null {
  if (previousCents <= 0) return null;
  const diffCents = currentCents - previousCents;
  if (diffCents === 0) {
    return { diffCents: 0, percentChange: 0, direction: "flat" };
  }
  const percentChange = Math.round((Math.abs(diffCents) / previousCents) * 100);
  return {
    diffCents,
    percentChange,
    direction: diffCents > 0 ? "up" : "down",
  };
}

export function computeMonthlySummary(
  transactions: ReadonlyArray<BudgetTransaction>,
  members: ReadonlyArray<Member>,
  monthKey: string,
  options: ComputeSummaryOptions = {},
): MonthlySummary {
  const scopeKey = resolveScopeKey(options);
  const isMultiMemberScope = scopeKey === "all" || scopeKey === "together";
  const scopedMembers = isMultiMemberScope
    ? members
    : members.filter((m) => m.id === scopeKey);

  const logged = transactions.filter(
    (t) =>
      t.status === "logged" &&
      !isIncomeTransaction(t) &&
      t.txDate.startsWith(monthKey) &&
      matchesBudgetViewScope(t, scopeKey),
  );

  let totalCents = 0;
  let refundTotalCents = 0;
  const catMap = new Map<string, { totalCents: number; count: number }>();
  const catMemMap = new Map<
    string,
    Map<string, { totalCents: number; count: number }>
  >();
  const memMap = new Map<string, { totalCents: number; count: number }>();

  for (const tx of logged) {
    totalCents += tx.amountCents;
    if (tx.amountCents < 0) {
      refundTotalCents += tx.amountCents;
    }

    const catKey = tx.categoryType?.trim() || "UNCATEGORISED";
    const prevCat = catMap.get(catKey) ?? { totalCents: 0, count: 0 };
    catMap.set(catKey, {
      totalCents: prevCat.totalCents + tx.amountCents,
      count: prevCat.count + 1,
    });

    let perMem = catMemMap.get(catKey);
    if (!perMem) {
      perMem = new Map();
      catMemMap.set(catKey, perMem);
    }
    const prevCatMem = perMem.get(tx.memberId) ?? { totalCents: 0, count: 0 };
    perMem.set(tx.memberId, {
      totalCents: prevCatMem.totalCents + tx.amountCents,
      count: prevCatMem.count + 1,
    });

    const prevMem = memMap.get(tx.memberId) ?? { totalCents: 0, count: 0 };
    memMap.set(tx.memberId, {
      totalCents: prevMem.totalCents + tx.amountCents,
      count: prevMem.count + 1,
    });
  }

  // Sum budget caps per category for the active scope (personal, together, or combined all).
  const { catBudgetMap, totalBudgetCents } = collectScopedBudgets(
    members,
    scopeKey,
    options.sharedCategoryBudgets,
  );

  // Include configured category list + any category appearing in budgets or actuals.
  const orderedCategories: string[] = [];
  const seenCats = new Set<string>();
  for (const cat of options.categories ?? []) {
    if (!seenCats.has(cat)) {
      seenCats.add(cat);
      orderedCategories.push(cat);
    }
  }
  for (const cat of [...catMap.keys(), ...catBudgetMap.keys()]) {
    if (!seenCats.has(cat)) {
      seenCats.add(cat);
      orderedCategories.push(cat);
    }
  }

  // Divide spend share by the sum of positive category totals so offsetting refunds never push shares > 100%.
  let positiveTotalCents = 0;
  for (const agg of catMap.values()) {
    if (agg.totalCents > 0) {
      positiveTotalCents += agg.totalCents;
    }
  }

  const byCategory: CategoryBreakdown[] = orderedCategories
    .map((category) => {
      const agg = catMap.get(category) ?? { totalCents: 0, count: 0 };
      const budgetCents = catBudgetMap.get(category) ?? 0;
      const leftToSpendCents = budgetCents - agg.totalCents;
      const percent =
        positiveTotalCents > 0 && agg.totalCents > 0
          ? Math.round((agg.totalCents / positiveTotalCents) * 100)
          : 0;
      const budgetPercent =
        budgetCents > 0
          ? Math.max(0, Math.round((agg.totalCents / budgetCents) * 100))
          : null;
      const isOverBudget = agg.totalCents > budgetCents;

      const perMem = catMemMap.get(category);
      const catByMember: MemberSpendSlice[] = scopedMembers
        .map((m) => {
          const mAgg = perMem?.get(m.id);
          return {
            memberId: m.id,
            displayName: m.displayName,
            memberCode: m.memberCode ?? "",
            avatarColor: getMemberSummaryColors(m).color,
            totalCents: mAgg?.totalCents ?? 0,
            count: mAgg?.count ?? 0,
          };
        })
        .filter((s) => s.count > 0);

      return {
        category,
        budgetCents,
        totalCents: agg.totalCents,
        leftToSpendCents,
        count: agg.count,
        percent,
        budgetPercent,
        isOverBudget,
        byMember: catByMember,
      };
    })
    .sort((a, b) => {
      // Preserve explicit household category order when provided; otherwise sort by spend desc.
      if (options.categories && options.categories.length > 0) {
        const idxA = options.categories.indexOf(a.category);
        const idxB = options.categories.indexOf(b.category);
        if (idxA !== -1 && idxB !== -1) return idxA - idxB;
        if (idxA !== -1) return -1;
        if (idxB !== -1) return 1;
      }
      return b.totalCents - a.totalCents || a.category.localeCompare(b.category);
    });

  const memberLookup = new Map(members.map((m) => [m.id, m]));
  const memberIds = Array.from(
    new Set([...scopedMembers.map((m) => m.id), ...memMap.keys()]),
  ).filter((id) => memMap.has(id) || (isMultiMemberScope && scopedMembers.some((m) => m.id === id)));

  let positiveMemberTotalCents = 0;
  for (const agg of memMap.values()) {
    if (agg.totalCents > 0) {
      positiveMemberTotalCents += agg.totalCents;
    }
  }

  const byMember: MemberBreakdown[] = memberIds
    .map((memberId) => {
      const m = memberLookup.get(memberId);
      const agg = memMap.get(memberId) ?? { totalCents: 0, count: 0 };
      const budgetCents =
        scopeKey === "together"
          ? 0
          : Object.values(m?.categoryBudgets ?? {}).reduce(
              (sum, v) => (Number.isSafeInteger(v) && v > 0 ? sum + v : sum),
              0,
            );
      return {
        memberId,
        displayName: m?.displayName ?? "Member",
        memberCode: m?.memberCode ?? "",
        avatarColor: m
          ? getMemberSummaryColors(m).color
          : FALLBACK_MEMBER_ACCENT.color,
        budgetCents,
        totalCents: agg.totalCents,
        leftToSpendCents: budgetCents - agg.totalCents,
        count: agg.count,
        percent:
          positiveMemberTotalCents > 0 && agg.totalCents > 0
            ? Math.round((agg.totalCents / positiveMemberTotalCents) * 100)
            : 0,
      };
    })
    .filter((m) => m.count > 0 || m.budgetCents > 0)
    .sort((a, b) => b.totalCents - a.totalCents);

  return {
    monthKey,
    totalCents,
    refundTotalCents,
    totalBudgetCents,
    leftToSpendCents: totalBudgetCents - totalCents,
    transactionCount: logged.length,
    byCategory,
    byMember,
  };
}

export interface CategoryMemberSplit {
  memberId: string;
  displayName: string;
  memberCode: string;
  avatarColor: string;
  totalCents: number;
  grossSpendCents: number;
  refundTotalCents: number;
  budgetCents: number;
  leftToSpendCents: number;
  count: number;
  /** Share of this category's positive net spend (0..100). */
  sharePercent: number;
  /** Usage % of this member's personal cap for this category (null if no cap). */
  budgetPercent: number | null;
  isOverBudget: boolean;
}

export interface CategoryDetailBreakdown {
  category: string;
  monthKey: string;
  totalCents: number;
  grossSpendCents: number;
  refundTotalCents: number;
  expenseCount: number;
  refundCount: number;
  count: number;
  /** Average positive purchase amount in integer cents (0 when no expenses). */
  averageExpenseCents: number;
  budgetCents: number;
  leftToSpendCents: number;
  budgetPercent: number | null;
  isOverBudget: boolean;
  shareOfMonthPercent: number;
  momDelta: MonthDelta | null;
  byMember: CategoryMemberSplit[];
  /** All logged transactions matching the active scope (newest-first). */
  visibleTransactions: BudgetTransaction[];
  /** Subset logged directly by `activeMemberId`. */
  ownTransactions: BudgetTransaction[];
  otherMembersTxCount: number;
  otherMemberNames: string[];
}

export interface ComputeCategoryDetailOptions {
  /** Unified scope (`"all"`, `"together"`, or a member UUID for personal spend). */
  scopeKey?: BudgetScopeKey | null;
  /** Shared monthly category budget caps for the Together bucket. */
  sharedCategoryBudgets?: Record<string, number>;
  /** Legacy shorthand equivalent to `scopeKey: scopedMemberId ?? "all"`. */
  scopedMemberId?: string | null;
  /** Signed-in member id used to identify the caller's own transactions. */
  activeMemberId?: string | null;
  /** Optional prior month key (`YYYY-MM`) for category month-over-month delta. */
  previousMonthKey?: string | null;
}

/**
 * Computes a complete integer-cent breakdown for a single category in a month,
 * including per-member contribution split, expenses vs credits, MoM delta, and
 * scoped logged transactions visible to household members.
 */
export function computeCategoryDetailBreakdown(
  transactions: ReadonlyArray<BudgetTransaction>,
  members: ReadonlyArray<Member>,
  monthKey: string,
  category: string,
  options: ComputeCategoryDetailOptions = {},
): CategoryDetailBreakdown {
  const normalizedCat = category.trim() || "UNCATEGORISED";
  const scopeKey = resolveScopeKey({
    scopeKey: options.scopeKey,
    memberId: options.scopedMemberId,
  });
  const activeMemberId = options.activeMemberId ?? null;
  const previousMonthKey = options.previousMonthKey ?? null;

  const scopedMembers =
    scopeKey === "all" || scopeKey === "together"
      ? members
      : members.filter((m) => m.id === scopeKey);

  const monthCatTotals = new Map<string, number>();
  let prevCatTotalCents = 0;
  let totalCents = 0;
  let grossSpendCents = 0;
  let refundTotalCents = 0;
  let expenseCount = 0;
  let refundCount = 0;
  let otherMembersTxCount = 0;
  const otherMemberIdSet = new Set<string>();
  const visibleTransactions: BudgetTransaction[] = [];
  const ownTransactions: BudgetTransaction[] = [];

  const perMember = new Map<
    string,
    {
      totalCents: number;
      grossSpendCents: number;
      refundTotalCents: number;
      count: number;
    }
  >();

  for (const tx of transactions) {
    if (tx.status !== "logged" || isIncomeTransaction(tx)) continue;
    if (!matchesBudgetViewScope(tx, scopeKey)) continue;

    const txCat = tx.categoryType?.trim() || "UNCATEGORISED";

    if (previousMonthKey && tx.txDate.startsWith(previousMonthKey) && txCat === normalizedCat) {
      prevCatTotalCents += tx.amountCents;
      continue;
    }

    if (!tx.txDate.startsWith(monthKey)) continue;
    monthCatTotals.set(txCat, (monthCatTotals.get(txCat) ?? 0) + tx.amountCents);

    if (txCat !== normalizedCat) continue;

    totalCents += tx.amountCents;
    if (tx.amountCents < 0) {
      refundTotalCents += tx.amountCents;
      refundCount += 1;
    } else {
      grossSpendCents += tx.amountCents;
      expenseCount += 1;
    }

    const prev = perMember.get(tx.memberId) ?? {
      totalCents: 0,
      grossSpendCents: 0,
      refundTotalCents: 0,
      count: 0,
    };
    perMember.set(tx.memberId, {
      totalCents: prev.totalCents + tx.amountCents,
      grossSpendCents: prev.grossSpendCents + (tx.amountCents > 0 ? tx.amountCents : 0),
      refundTotalCents: prev.refundTotalCents + (tx.amountCents < 0 ? tx.amountCents : 0),
      count: prev.count + 1,
    });

    visibleTransactions.push(tx);
    if (activeMemberId && tx.memberId === activeMemberId) {
      ownTransactions.push(tx);
    } else {
      otherMembersTxCount += 1;
      otherMemberIdSet.add(tx.memberId);
    }
  }

  const sortDesc = (a: BudgetTransaction, b: BudgetTransaction) =>
    b.txDate.localeCompare(a.txDate) ||
    (b.occurredAt || "").localeCompare(a.occurredAt || "") ||
    b.createdAt.localeCompare(a.createdAt);
  visibleTransactions.sort(sortDesc);
  ownTransactions.sort(sortDesc);

  const { catBudgetMap } = collectScopedBudgets(
    members,
    scopeKey,
    options.sharedCategoryBudgets,
  );
  const budgetCents = catBudgetMap.get(normalizedCat) ?? 0;

  const positiveMemberSum = Array.from(perMember.values()).reduce(
    (sum, agg) => (agg.totalCents > 0 ? sum + agg.totalCents : sum),
    0,
  );

  const memberLookup = new Map(members.map((m) => [m.id, m]));
  const memberIds = Array.from(
    new Set([...scopedMembers.map((m) => m.id), ...perMember.keys()]),
  );

  const byMember: CategoryMemberSplit[] = memberIds
    .map((memberId) => {
      const m = memberLookup.get(memberId);
      const agg = perMember.get(memberId) ?? {
        totalCents: 0,
        grossSpendCents: 0,
        refundTotalCents: 0,
        count: 0,
      };
      const rawCap = scopeKey === "together" ? 0 : m?.categoryBudgets?.[normalizedCat];
      const cap =
        typeof rawCap === "number" && Number.isSafeInteger(rawCap) && rawCap > 0
          ? rawCap
          : 0;
      return {
        memberId,
        displayName: m?.displayName ?? "Member",
        memberCode: m?.memberCode ?? "",
        avatarColor: m ? getMemberSummaryColors(m).color : FALLBACK_MEMBER_ACCENT.color,
        totalCents: agg.totalCents,
        grossSpendCents: agg.grossSpendCents,
        refundTotalCents: agg.refundTotalCents,
        budgetCents: cap,
        leftToSpendCents: cap - agg.totalCents,
        count: agg.count,
        sharePercent:
          positiveMemberSum > 0 && agg.totalCents > 0
            ? Math.round((agg.totalCents / positiveMemberSum) * 100)
            : 0,
        budgetPercent:
          cap > 0 ? Math.max(0, Math.round((agg.totalCents / cap) * 100)) : null,
        isOverBudget:
          scopeKey !== "all" && scopeKey !== "together"
            ? agg.totalCents > cap
            : cap > 0 && agg.totalCents > cap,
      };
    })
    .filter((row) => row.count > 0 || row.budgetCents > 0)
    .sort((a, b) => b.totalCents - a.totalCents || b.budgetCents - a.budgetCents);

  const otherMemberNames = Array.from(otherMemberIdSet).map(
    (id) => memberLookup.get(id)?.displayName ?? "another member",
  );

  const count = expenseCount + refundCount;
  const leftToSpendCents = budgetCents - totalCents;
  const budgetPercent =
    budgetCents > 0 ? Math.max(0, Math.round((totalCents / budgetCents) * 100)) : null;
  let monthPositiveSpendCents = 0;
  for (const catNet of monthCatTotals.values()) {
    if (catNet > 0) monthPositiveSpendCents += catNet;
  }
  const shareOfMonthPercent =
    monthPositiveSpendCents > 0 && totalCents > 0
      ? Math.round((totalCents / monthPositiveSpendCents) * 100)
      : 0;

  return {
    category: normalizedCat,
    monthKey,
    totalCents,
    grossSpendCents,
    refundTotalCents,
    expenseCount,
    refundCount,
    count,
    averageExpenseCents:
      expenseCount > 0 ? Math.round(grossSpendCents / expenseCount) : 0,
    budgetCents,
    leftToSpendCents,
    budgetPercent,
    isOverBudget: totalCents > budgetCents,
    shareOfMonthPercent,
    momDelta: previousMonthKey
      ? computeMonthOverMonthDelta(totalCents, prevCatTotalCents)
      : null,
    byMember,
    visibleTransactions,
    ownTransactions,
    otherMembersTxCount,
    otherMemberNames,
  };
}
