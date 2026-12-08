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
