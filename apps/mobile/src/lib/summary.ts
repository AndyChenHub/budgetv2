import type { BudgetTransaction, Member } from "@budget-app/shared";

export interface CategoryBreakdown {
  category: string;
  budgetCents: number;
  totalCents: number;
  leftToSpendCents: number;
  count: number;
  /** Share of net spend (0 when total net spend <= 0 or category net <= 0). */
  percent: number;
  /** Usage % of category budget (null when budgetCents === 0). */
  budgetPercent: number | null;
  isOverBudget: boolean;
}

export interface MemberBreakdown {
  memberId: string;
  displayName: string;
  sheetCode: string;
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
  /** Filter totals and budgets to a single household member. */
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
 * starting from the earliest available data month up to `currentMonthKey`
 * (this month), inclusive. Any stray dates beyond `currentMonthKey` are excluded
 * from `maxMonth` unless `includeFutureMonths` is true.
 */
export function buildContinuousMonthRange(
  dataMonths: ReadonlyArray<string>,
  currentMonthKey: string,
  options: { maxSpanMonths?: number } = {},
): ContinuousMonthRange {
  const maxSpan = Math.max(1, options.maxSpanMonths ?? MAX_CONTINUOUS_MONTH_SPAN);
  const fallbackOrd =
    monthKeyToOrdinal(currentMonthKey) ??
    new Date().getUTCFullYear() * 12 + new Date().getUTCMonth();
  const maxOrd = fallbackOrd;

  const dataMonthSet = new Set<string>();
  let minOrd = maxOrd;
  for (const raw of dataMonths) {
    const key = raw.slice(0, 7);
    const ord = monthKeyToOrdinal(key);
    if (ord === null) continue;
    dataMonthSet.add(key);
    if (ord <= maxOrd && ord < minOrd) {
      minOrd = ord;
    }
  }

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

export function formatMonthLabel(monthKey: string): string {
  const [yearStr, monthStr] = monthKey.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  if (!year || !month) return monthKey;
  const dt = new Date(Date.UTC(year, month - 1, 1));
  return new Intl.DateTimeFormat("en-AU", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(dt);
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
}

/** Computes chronological (oldest -> newest) monthly spend totals for historical trend bars. */
export function computeMonthlyTrend(
  transactions: ReadonlyArray<BudgetTransaction>,
  members: ReadonlyArray<Member>,
  monthKeysDesc: ReadonlyArray<string>,
  options: { memberId?: string | null; maxMonths?: number } = {},
): MonthlyTrendPoint[] {
  const scopedMemberId = options.memberId ?? null;
  const maxMonths = options.maxMonths ?? 12;
  const scopedMembers = scopedMemberId
    ? members.filter((m) => m.id === scopedMemberId)
    : members;

  let monthlyBudgetCents = 0;
  for (const m of scopedMembers) {
    for (const rawCap of Object.values(m.categoryBudgets ?? {})) {
      if (Number.isSafeInteger(rawCap) && rawCap > 0) {
        monthlyBudgetCents += rawCap;
      }
    }
  }

  const orderedAsc = [...monthKeysDesc]
    .slice(0, Math.max(1, maxMonths))
    .sort((a, b) => a.localeCompare(b));
  const years = new Set(orderedAsc.map((k) => k.slice(0, 4)));
  const multiYear = years.size > 1;

  const totals = new Map<string, { totalCents: number; count: number }>();
  for (const tx of transactions) {
    if (tx.status !== "logged" || tx.txDate.length < 7) continue;
    if (scopedMemberId !== null && tx.memberId !== scopedMemberId) continue;
    const mk = tx.txDate.slice(0, 7);
    const prev = totals.get(mk) ?? { totalCents: 0, count: 0 };
    totals.set(mk, {
      totalCents: prev.totalCents + tx.amountCents,
      count: prev.count + 1,
    });
  }

  return orderedAsc.map((monthKey) => {
    const agg = totals.get(monthKey) ?? { totalCents: 0, count: 0 };
    return {
      monthKey,
      shortLabel: formatMonthShortLabel(monthKey, { includeYear: multiYear }),
      totalCents: agg.totalCents,
      budgetCents: monthlyBudgetCents,
      count: agg.count,
      isOverBudget: monthlyBudgetCents > 0 && agg.totalCents > monthlyBudgetCents,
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
  const scopedMemberId = options.memberId ?? null;
  const scopedMembers = scopedMemberId
    ? members.filter((m) => m.id === scopedMemberId)
    : members;

  const logged = transactions.filter(
    (t) =>
      t.status === "logged" &&
      t.txDate.startsWith(monthKey) &&
      (scopedMemberId === null || t.memberId === scopedMemberId),
  );

  let totalCents = 0;
  let refundTotalCents = 0;
  const catMap = new Map<string, { totalCents: number; count: number }>();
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

    const prevMem = memMap.get(tx.memberId) ?? { totalCents: 0, count: 0 };
    memMap.set(tx.memberId, {
      totalCents: prevMem.totalCents + tx.amountCents,
      count: prevMem.count + 1,
    });
  }

  // Sum budget caps per category across scoped members.
  const catBudgetMap = new Map<string, number>();
  let totalBudgetCents = 0;
  for (const m of scopedMembers) {
    for (const [cat, rawCap] of Object.entries(m.categoryBudgets ?? {})) {
      if (Number.isSafeInteger(rawCap) && rawCap > 0) {
        catBudgetMap.set(cat, (catBudgetMap.get(cat) ?? 0) + rawCap);
        totalBudgetCents += rawCap;
      }
    }
  }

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

  const byCategory: CategoryBreakdown[] = orderedCategories
    .map((category) => {
      const agg = catMap.get(category) ?? { totalCents: 0, count: 0 };
      const budgetCents = catBudgetMap.get(category) ?? 0;
      const leftToSpendCents = budgetCents - agg.totalCents;
      const percent =
        totalCents > 0 && agg.totalCents > 0
          ? Math.round((agg.totalCents / totalCents) * 100)
          : 0;
      const budgetPercent =
        budgetCents > 0
          ? Math.max(0, Math.round((agg.totalCents / budgetCents) * 100))
          : null;
      const isOverBudget = budgetCents > 0 && agg.totalCents > budgetCents;

      return {
        category,
        budgetCents,
        totalCents: agg.totalCents,
        leftToSpendCents,
        count: agg.count,
        percent,
        budgetPercent,
        isOverBudget,
      };
    })
    .sort((a, b) => {
      // Preserve explicit workbook category order when provided; otherwise sort by spend desc.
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
  ).filter((id) => memMap.has(id) || (scopedMemberId === null && scopedMembers.some((m) => m.id === id)));

  const byMember: MemberBreakdown[] = memberIds
    .map((memberId) => {
      const m = memberLookup.get(memberId);
      const agg = memMap.get(memberId) ?? { totalCents: 0, count: 0 };
      const budgetCents = Object.values(m?.categoryBudgets ?? {}).reduce(
        (sum, v) => (Number.isSafeInteger(v) && v > 0 ? sum + v : sum),
        0,
      );
      return {
        memberId,
        displayName: m?.displayName ?? "Member",
        sheetCode: m?.sheetCode ?? "",
        avatarColor: m?.avatarColor ?? "#64748B",
        budgetCents,
        totalCents: agg.totalCents,
        leftToSpendCents: budgetCents - agg.totalCents,
        count: agg.count,
        percent:
          totalCents > 0 && agg.totalCents > 0
            ? Math.round((agg.totalCents / totalCents) * 100)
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
