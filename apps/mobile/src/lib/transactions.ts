import { isValidIsoDate, type BudgetTransaction } from "@budget-app/shared";

export type TransactionFilter = "all" | "unsorted" | "logged";

export interface FilterMemberTransactionsOptions {
  memberId: string | null;
  monthKey: string;
  statusFilter: TransactionFilter;
  category: string;
  query: string;
}

export interface MemberTransactionsView {
  unsorted: BudgetTransaction[];
  logged: BudgetTransaction[];
  allUnsortedCount: number;
  unsortedTotalCents: number;
  loggedNetTotalCents: number;
}

export interface TransactionSection {
  key: "unsorted" | "logged";
  title: string;
  count: number;
  totalCents: number;
  data: BudgetTransaction[];
}

/** Counts pending unsorted (`status === "inbox"`) transactions for a single member. */
export function countUnsortedForMember(
  transactions: ReadonlyArray<BudgetTransaction>,
  memberId: string | null,
): number {
  if (!memberId) return 0;
  let count = 0;
  for (const tx of transactions) {
    if (tx.status === "inbox" && tx.memberId === memberId) {
      count += 1;
    }
  }
  return count;
}

/** Counts pending unsorted (`status === "inbox"`) transactions across the household. */
export function countAllUnsorted(
  transactions: ReadonlyArray<BudgetTransaction>,
): number {
  let count = 0;
  for (const tx of transactions) {
    if (tx.status === "inbox") {
      count += 1;
    }
  }
  return count;
}

/** Lists unique descending `YYYY-MM` months across a single member's active transactions. */
export function getMemberAvailableMonths(
  transactions: ReadonlyArray<BudgetTransaction>,
  memberId: string | null,
  currentMonthKey: string,
): string[] {
  const set = new Set<string>([currentMonthKey]);
  if (memberId) {
    for (const tx of transactions) {
      if (
        tx.memberId === memberId &&
        (tx.status === "logged" || tx.status === "inbox") &&
        tx.txDate.length >= 7
      ) {
        set.add(tx.txDate.slice(0, 7));
      }
    }
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

/**
 * Filters transactions strictly for a single member into unsorted (`status === "inbox"`)
 * and logged (`status === "logged"`) buckets with integer-cent totals.
 *
 * Unsorted items span all months so month rollovers never hide pending items counted in
 * the tab badge. Choosing a specific category hides unsorted items in `"all"` mode since
 * they are uncategorized until sorted.
 */
export function filterMemberTransactions(
  transactions: ReadonlyArray<BudgetTransaction>,
  options: FilterMemberTransactionsOptions,
): MemberTransactionsView {
  if (!options.memberId) {
    return {
      unsorted: [],
      logged: [],
      allUnsortedCount: 0,
      unsortedTotalCents: 0,
      loggedNetTotalCents: 0,
    };
  }

  const q = options.query.trim().toLowerCase();
  const hasQuery = q.length > 0;
  const includeUnsorted =
    options.statusFilter === "unsorted" ||
    (options.statusFilter === "all" && options.category === "All");
  const includeLogged =
    options.statusFilter === "logged" || options.statusFilter === "all";

  const unsorted: BudgetTransaction[] = [];
  const logged: BudgetTransaction[] = [];
  let allUnsortedCount = 0;
  let unsortedTotalCents = 0;
  let loggedNetTotalCents = 0;

  for (const tx of transactions) {
    if (tx.memberId !== options.memberId) continue;

    if (tx.status === "inbox") {
      allUnsortedCount += 1;
      if (!includeUnsorted) continue;
      if (hasQuery) {
        const matchDesc = tx.description.toLowerCase().includes(q);
        const matchCard = (tx.cardLabel ?? "").toLowerCase().includes(q);
        if (!matchDesc && !matchCard) continue;
      }
      unsorted.push(tx);
      unsortedTotalCents += tx.amountCents;
      continue;
    }

    if (tx.status === "logged" && includeLogged) {
      if (!tx.txDate.startsWith(options.monthKey)) continue;
      if (
        options.category !== "All" &&
        tx.categoryType !== options.category
      ) {
        continue;
      }
      if (hasQuery) {
        const matchDesc = tx.description.toLowerCase().includes(q);
        const matchCat = (tx.categoryType ?? "").toLowerCase().includes(q);
        if (!matchDesc && !matchCat) continue;
      }
      logged.push(tx);
      loggedNetTotalCents += tx.amountCents;
    }
  }

  return {
    unsorted,
    logged,
    allUnsortedCount,
    unsortedTotalCents,
    loggedNetTotalCents,
  };
}

/** Builds ordered `SectionList` sections, omitting empty sections so empty states show. */
export function buildTransactionSections(
  view: MemberTransactionsView,
): TransactionSection[] {
  const sections: TransactionSection[] = [];
  if (view.unsorted.length > 0) {
    sections.push({
      key: "unsorted",
      title: "To Sort",
      count: view.unsorted.length,
      totalCents: view.unsortedTotalCents,
      data: view.unsorted,
    });
  }
  if (view.logged.length > 0) {
    sections.push({
      key: "logged",
      title: "Logged",
      count: view.logged.length,
      totalCents: view.loggedNetTotalCents,
      data: view.logged,
    });
  }
  return sections;
}

export interface DateTransactionSection {
  key: string; // YYYY-MM-DD
  title: string;
  count: number;
  totalCents: number;
  data: BudgetTransaction[];
}

const MAX_DATE_FORMATTER_CACHE = 32;
const dateFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getCachedDateFormatter(
  key: string,
  locale: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const existing = dateFormatterCache.get(key);
  if (existing) return existing;
  if (dateFormatterCache.size >= MAX_DATE_FORMATTER_CACHE) {
    const oldest = dateFormatterCache.keys().next().value;
    if (oldest !== undefined) dateFormatterCache.delete(oldest);
  }
  const formatter = new Intl.DateTimeFormat(locale, options);
  dateFormatterCache.set(key, formatter);
  return formatter;
}

let cachedTodayIso = "";
let cachedYesterdayIso = "";

function shiftIsoDay(isoDate: string, deltaDays: number): string {
  if (!isValidIsoDate(isoDate)) return "";
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function getYesterdayIso(todayIso: string): string {
  if (todayIso === cachedTodayIso) return cachedYesterdayIso;
  const yesterday = shiftIsoDay(todayIso, -1);
  cachedTodayIso = todayIso;
  cachedYesterdayIso = yesterday;
  return yesterday;
}

/** Formats an ISO date into a crisp calendar group label (`Today`, `Yesterday`, `Fri, 4 Dec`). */
export function formatFriendlyDateLabel(isoDate: string, todayIso: string): string {
  if (isoDate === todayIso) return "Today";
  if (isoDate === getYesterdayIso(todayIso)) return "Yesterday";
  if (!isValidIsoDate(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  const sameYear = todayIso.slice(0, 4) === isoDate.slice(0, 4);
  const formatter = getCachedDateFormatter(
    sameYear ? "friendly:same" : "friendly:diff",
    "en-AU",
    {
      weekday: "short",
      day: "numeric",
      month: "short",
      ...(sameYear ? {} : { year: "2-digit" }),
      timeZone: "UTC",
    },
  );
  return formatter.format(dt);
}

/** Groups logged transactions descending by calendar date with exact integer-cent day totals. */
export function groupTransactionsByDate(
  items: ReadonlyArray<BudgetTransaction>,
  todayIso: string,
): DateTransactionSection[] {
  const byDay = new Map<string, BudgetTransaction[]>();
  for (const tx of items) {
    const bucket = byDay.get(tx.txDate);
    if (bucket) {
      bucket.push(tx);
    } else {
      byDay.set(tx.txDate, [tx]);
    }
  }

  return Array.from(byDay.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([isoDate, dayItems]) => ({
      key: isoDate,
      title: formatFriendlyDateLabel(isoDate, todayIso),
      count: dayItems.length,
      totalCents: dayItems.reduce((sum, tx) => sum + tx.amountCents, 0),
      data: dayItems,
    }));
}

const SHORT_MONTH_NAMES = [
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

const DATE_ONLY_ISO_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isExactUtcMidnight(dt: Date): boolean {
  return (
    dt.getUTCHours() === 0 &&
    dt.getUTCMinutes() === 0 &&
    dt.getUTCSeconds() === 0 &&
    dt.getUTCMilliseconds() === 0
  );
}

function getCalendarDateInTimeZone(dt: Date, timeZone?: string): string {
  if (timeZone) {
    const formatter = getCachedDateFormatter(`cal:${timeZone}`, "en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone,
    });
    const parts = formatter.formatToParts(dt);
    const y = parts.find((p) => p.type === "year")?.value ?? "";
    const m = parts.find((p) => p.type === "month")?.value ?? "";
    const d = parts.find((p) => p.type === "day")?.value ?? "";
    if (y && m && d) {
      return `${y}-${m}-${d}`;
    }
  }
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

/**
 * Formats a clean fintech timestamp matching the Recent Transactions list design:
 * e.g. `"Today, 09:42"`, `"Yesterday, 18:15"`, `"Jun 28, 10:22"`.
 *
 * Omits the clock time (returning just `"Today"`, `"Yesterday"`, `"Jun 28"`, or
 * `"Jun 28, 2025"`) when no meaningful local time exists for `tx.txDate`:
 * - date-only `occurredAt` strings (`YYYY-MM-DD`),
 * - imported historical or manual rows whose placeholder `occurredAt`
 *   remains exact UTC midnight `00:00:00.000Z` (which would otherwise render as
 *   e.g. `"11:00"` in `Australia/Sydney` AEDT / `UTC+11:00`),
 * - date-edited or backdated entries whose `txDate` differs from `occurredAt`'s local day.
 */
export function formatRecentTransactionTimestamp(
  tx: Pick<BudgetTransaction, "txDate" | "occurredAt" | "source">,
  todayIso: string,
  options: { timeZone?: string } = {},
): string {
  let dayLabel: string;
  if (tx.txDate === todayIso) {
    dayLabel = "Today";
  } else if (tx.txDate === getYesterdayIso(todayIso)) {
    dayLabel = "Yesterday";
  } else if (isValidIsoDate(tx.txDate)) {
    const [y, m, d] = tx.txDate.split("-").map(Number);
    const mon = SHORT_MONTH_NAMES[(m ?? 1) - 1] ?? "";
    const sameYear = todayIso.slice(0, 4) === tx.txDate.slice(0, 4);
    dayLabel = sameYear ? `${mon} ${d}` : `${mon} ${d}, ${y}`;
  } else {
    dayLabel = tx.txDate;
  }

  const rawOccurredAt = tx.occurredAt?.trim() ?? "";
  if (!rawOccurredAt || DATE_ONLY_ISO_PATTERN.test(rawOccurredAt)) {
    return dayLabel;
  }

  const parsedMs = Date.parse(rawOccurredAt);
  if (!Number.isFinite(parsedMs)) {
    return dayLabel;
  }

  const dt = new Date(parsedMs);
  if (
    (tx.source === "manual" || tx.source === "bank_statement") &&
    isExactUtcMidnight(dt)
  ) {
    return dayLabel;
  }
  if (
    isValidIsoDate(tx.txDate) &&
    getCalendarDateInTimeZone(dt, options.timeZone) !== tx.txDate
  ) {
    return dayLabel;
  }

  const hhmm = options.timeZone
    ? getCachedDateFormatter(`hhmm:${options.timeZone}`, "en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: options.timeZone,
      }).format(dt)
    : `${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;

  return `${dayLabel}, ${hhmm}`;
}

/**
 * Formats ALL-CAPS EFTPOS/Apple Pay merchant descriptions (e.g. `"SAMPLE GROCER METRO"`)
 * into readable Title Case (`"Sample Grocer Metro"`) for UI display without mutating
 * stored transaction records. Mixed-case names (`"Harbour Bistro"`, `"JB Hi-Fi"`) pass
 * through untouched, and short uppercase tokens (`"BP"`, `"AU"`, `"IGA"`) stay crisp.
 */
const LOWERCASE_CONNECTORS = new Set([
  "AND",
  "AT",
  "BY",
  "FOR",
  "IN",
  "OF",
  "ON",
  "OR",
  "THE",
  "TO",
]);

export function formatMerchantDisplayName(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return raw;
  const hasLetters = /[A-Za-z]/.test(trimmed);
  if (!hasLetters || trimmed !== trimmed.toUpperCase()) {
    return trimmed;
  }
  const words = trimmed.split(/\s+/);
  return words
    .map((word, idx) => {
      const alphaOnly = word.replace(/[^A-Z]/g, "");
      if (idx > 0 && LOWERCASE_CONNECTORS.has(word)) {
        return word.toLowerCase();
      }
      if (alphaOnly.length > 0 && alphaOnly.length <= 2 && /^[A-Z0-9]+$/.test(word)) {
        return word;
      }
      return word
        .toLowerCase()
        .replace(
          /(^|[-/'&])([a-z])/g,
          (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`,
        );
    })
    .join(" ");
}

/** Sorts logged or pending transactions newest-first by calendar date, then `occurredAt` / `createdAt`. */
export function sortRecentTransactions(
  items: ReadonlyArray<BudgetTransaction>,
): BudgetTransaction[] {
  return [...items].sort((a, b) => {
    const dayCmp = b.txDate.localeCompare(a.txDate);
    if (dayCmp !== 0) return dayCmp;
    const occCmp = (b.occurredAt || "").localeCompare(a.occurredAt || "");
    if (occCmp !== 0) return occCmp;
    return (b.createdAt || "").localeCompare(a.createdAt || "");
  });
}

/**
 * Authorization mirror of the Supabase RPC rules:
 * - Inbox (`To Sort`) items stay private to their owner.
 * - Logged `personal` entries may only be edited/deleted by their owner.
 * - Logged `together` entries may be edited/deleted by any active household member.
 */
export function canEditTransaction(
  tx: Pick<BudgetTransaction, "memberId" | "status" | "budgetScope">,
  activeMemberId: string | null | undefined,
): boolean {
  if (!activeMemberId) return false;
  if (tx.memberId === activeMemberId) return true;
  return tx.status === "logged" && tx.budgetScope === "together";
}

/** Only the member who originally logged an entry can reassign it between Personal and Together. */
export function canChangeBudgetScope(
  tx: Pick<BudgetTransaction, "memberId">,
  activeMemberId: string | null | undefined,
): boolean {
  return Boolean(activeMemberId && tx.memberId === activeMemberId);
}

/** Personal recurring items are owner-editable; Together recurring items are editable by any member. */
export function canEditRecurringItem(
  item: { memberId: string; budgetScope: "personal" | "together" },
  activeMemberId: string | null | undefined,
): boolean {
  if (!activeMemberId) return false;
  return item.memberId === activeMemberId || item.budgetScope === "together";
}
