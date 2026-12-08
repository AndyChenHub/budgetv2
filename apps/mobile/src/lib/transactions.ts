import {
  formatCanonicalMonthTab,
  isValidIsoDate,
  type BudgetTransaction,
  type SheetConfig,
} from "@budget-app/shared";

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

/** Formats the target Google Sheet tab label for a member and `YYYY-MM` month key. */
export function getMemberMonthTabLabel(
  sheetConfig: SheetConfig,
  monthKey: string,
  memberSheetCode: string | null | undefined,
): string {
  const code = memberSheetCode?.trim() ?? "";
  const sampleDate = `${monthKey}-01`;
  if (
    sheetConfig.tabRoutingMode === "monthly_member" &&
    code.length > 0 &&
    isValidIsoDate(sampleDate)
  ) {
    return formatCanonicalMonthTab(sampleDate, code);
  }
  return sheetConfig.tabName;
}
