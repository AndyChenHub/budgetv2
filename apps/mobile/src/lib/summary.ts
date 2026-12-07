import type { BudgetTransaction, Member } from "@budget-app/shared";

export interface CategoryBreakdown {
  category: string;
  totalCents: number;
  count: number;
  percent: number;
}

export interface MemberBreakdown {
  memberId: string;
  displayName: string;
  avatarColor: string;
  totalCents: number;
  count: number;
  percent: number;
}

export interface MonthlySummary {
  monthKey: string; // YYYY-MM
  totalCents: number;
  transactionCount: number;
  byCategory: CategoryBreakdown[];
  byMember: MemberBreakdown[];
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
): MonthlySummary {
  const logged = transactions.filter(
    (t) => t.status === "logged" && t.txDate.startsWith(monthKey),
  );

  let totalCents = 0;
  const catMap = new Map<string, { totalCents: number; count: number }>();
  const memMap = new Map<string, { totalCents: number; count: number }>();

  for (const tx of logged) {
    totalCents += tx.amountCents;

    const catKey = tx.categoryType?.trim() || "Other";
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

  const byCategory: CategoryBreakdown[] = Array.from(catMap.entries())
    .map(([category, agg]) => ({
      category,
      totalCents: agg.totalCents,
      count: agg.count,
      percent: totalCents > 0 ? Math.round((agg.totalCents / totalCents) * 100) : 0,
    }))
    .sort((a, b) => b.totalCents - a.totalCents || a.category.localeCompare(b.category));

  const memberLookup = new Map(members.map((m) => [m.id, m]));
  const byMember: MemberBreakdown[] = Array.from(memMap.entries())
    .map(([memberId, agg]) => {
      const m = memberLookup.get(memberId);
      return {
        memberId,
        displayName: m?.displayName ?? "Member",
        avatarColor: m?.avatarColor ?? "#64748B",
        totalCents: agg.totalCents,
        count: agg.count,
        percent: totalCents > 0 ? Math.round((agg.totalCents / totalCents) * 100) : 0,
      };
    })
    .sort((a, b) => b.totalCents - a.totalCents);

  return {
    monthKey,
    totalCents,
    transactionCount: logged.length,
    byCategory,
    byMember,
  };
}
