import { describe, expect, it } from "vitest";
import type { BudgetTransaction, Member } from "@budget-app/shared";
import {
  formatCategoryLabel,
  getCategoryVisual,
  suggestCategoryForMerchant,
} from "../categories";
import { buildDonutLayout } from "../donut";
import {
  DEFAULT_SAVINGS_GOAL,
  computeSavingsGoalProgress,
  getSavingsGoalStorageKey,
  parseSavingsGoalJson,
} from "../savingsGoal";
import {
  computeMonthOverMonthDelta,
  computeMonthlyTrend,
  formatCompactCents,
  formatMonthShortLabel,
} from "../summary";
import {
  formatFriendlyDateLabel,
  groupTransactionsByDate,
} from "../transactions";

const MEMBERS: Member[] = [
  {
    id: "m1",
    householdId: "h1",
    authUserId: "u1",
    displayName: "Annie",
    sheetCode: "AQ",
    categoryBudgets: { GROCERIES: 30000, SHOPPING: 20000 },
    avatarColor: "#0F766E",
    isActive: true,
    createdAt: "2026-01-01T00:00:00Z",
  },
];

function makeTx(overrides: Partial<BudgetTransaction>): BudgetTransaction {
  return {
    id: "tx-1",
    sheetSeq: 1,
    householdId: "h1",
    memberId: "m1",
    source: "sheet_import",
    status: "logged",
    txDate: "2026-12-08",
    occurredAt: "2026-12-08T00:00:00Z",
    merchantRaw: null,
    description: "Grocer",
    categoryType: "GROCERIES",
    amountCents: 10000,
    cardLabel: "Dec26 AQ",
    version: 1,
    syncStatus: "synced",
    syncError: null,
    createdAt: "2026-12-08T00:00:00Z",
    updatedAt: "2026-12-08T00:00:00Z",
    ...overrides,
  };
}

describe("UI & analytics helpers", () => {
  it("maps canonical uppercase categories to icons and Title Case labels", () => {
    expect(formatCategoryLabel("DINING OUT")).toBe("Dining Out");
    expect(formatCategoryLabel("groceries")).toBe("Groceries");
    expect(formatCategoryLabel("")).toBe("Uncategorised");
    expect(getCategoryVisual("AUTO").icon).toBe("car-outline");
    expect(getCategoryVisual("PET SUPPLIES")).toMatchObject({
      label: "Pet Supplies",
      icon: "pricetag-outline",
    });
  });

  it("formats short month labels and compact currency values", () => {
    expect(formatMonthShortLabel("2026-12", { referenceYear: 2026 })).toBe("Dec");
    expect(formatMonthShortLabel("2025-12", { referenceYear: 2026 })).toBe("Dec '25");
    expect(formatMonthShortLabel("2026-07", { includeYear: true })).toBe("Jul '26");
    expect(formatCompactCents(0)).toBe("$0");
    expect(formatCompactCents(84200)).toBe("$842");
    expect(formatCompactCents(124000)).toBe("$1.2k");
    expect(formatCompactCents(200000)).toBe("$2k");
    expect(formatCompactCents(1250000)).toBe("$13k");
    expect(formatCompactCents(-1500)).toBe("−$15");
  });

  it("computes chronological monthly trend and month-over-month delta", () => {
    const txs = [
      makeTx({ id: "t1", txDate: "2026-10-05", amountCents: 20000 }),
      makeTx({ id: "t2", txDate: "2026-11-12", amountCents: 60000 }),
      makeTx({ id: "t3", txDate: "2026-12-01", amountCents: 45000 }),
    ];
    const trend = computeMonthlyTrend(
      txs,
      MEMBERS,
      ["2026-12", "2026-11", "2026-10"],
      { memberId: "m1" },
    );
    expect(trend.map((p) => p.monthKey)).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(trend[1]?.isOverBudget).toBe(true);
    expect(trend[2]?.isOverBudget).toBe(false);

    expect(computeMonthOverMonthDelta(45000, 60000)).toEqual({
      diffCents: -15000,
      percentChange: 25,
      direction: "down",
    });
    expect(computeMonthOverMonthDelta(60000, 40000)).toEqual({
      diffCents: 20000,
      percentChange: 50,
      direction: "up",
    });
    expect(computeMonthOverMonthDelta(1000, 1000)?.direction).toBe("flat");
    expect(computeMonthOverMonthDelta(1000, 0)).toBeNull();
  });

  it("groups logged transactions by date with friendly labels and integer totals", () => {
    const groups = groupTransactionsByDate(
      [
        makeTx({ id: "a", txDate: "2026-12-08", amountCents: 1500 }),
        makeTx({ id: "b", txDate: "2026-12-08", amountCents: -500 }),
        makeTx({ id: "c", txDate: "2026-12-07", amountCents: 3200 }),
        makeTx({ id: "d", txDate: "2026-11-20", amountCents: 8000 }),
      ],
      "2026-12-08",
    );
    expect(groups.map((g) => g.title)).toEqual([
      "Today",
      "Yesterday",
      formatFriendlyDateLabel("2026-11-20", "2026-12-08"),
    ]);
    expect(groups[0]?.totalCents).toBe(1000);
    expect(groups[1]?.totalCents).toBe(3200);
    expect(formatFriendlyDateLabel("2025-11-20", "2026-12-08")).toContain("25");
  });

  it("suggests sensible categories from merchant names within available list", () => {
    const cats = [
      "SHOPPING",
      "GROCERIES",
      "DINING OUT",
      "ENTERTAINMENT",
      "TRAVEL",
      "PERSONAL CARE",
      "AUTO",
      "UNCATEGORISED",
    ];
    expect(suggestCategoryForMerchant("WOOLWORTHS METRO", cats)).toBe("GROCERIES");
    expect(suggestCategoryForMerchant("Neighborhood Bakery", cats)).toBe("DINING OUT");
    expect(suggestCategoryForMerchant("CITY TRANSIT OPAL", cats)).toBe("TRAVEL");
    expect(suggestCategoryForMerchant("METRO PETROL STATION", cats)).toBe("AUTO");
    expect(suggestCategoryForMerchant("PRICELINE PHARMACY", cats)).toBe("PERSONAL CARE");
    expect(suggestCategoryForMerchant("HOYTS CINEMA", cats)).toBe("ENTERTAINMENT");
    expect(suggestCategoryForMerchant("AMAZON AU STORE", cats)).toBe("SHOPPING");
    expect(suggestCategoryForMerchant("Mystery Transfer 123", cats)).toBe("UNCATEGORISED");
    expect(suggestCategoryForMerchant("", cats)).toBe("UNCATEGORISED");
  });

  it("builds donut chart sub-arcs strictly <= 180 degrees with empty and single-slice cases", () => {
    expect(buildDonutLayout([]).totalCents).toBe(0);
    expect(
      buildDonutLayout([{ key: "g", label: "Groceries", valueCents: 0, color: "#0D4F52" }])
        .totalCents,
    ).toBe(0);

    const single = buildDonutLayout([
      { key: "g", label: "Groceries", valueCents: 5000, color: "#0D4F52" },
    ]);
    expect(single.singleFullColor).toBe("#0D4F52");
    expect(single.arcs).toHaveLength(0);

    // 75% slice (270 deg) must split into two sub-arcs each <= 180 deg.
    const multi = buildDonutLayout([
      { key: "g", label: "Groceries", valueCents: 7500, color: "#0D4F52" },
      { key: "d", label: "Dining", valueCents: 2500, color: "#E86F52" },
    ]);
    expect(multi.totalCents).toBe(10000);
    expect(multi.singleFullColor).toBeNull();
    expect(multi.arcs).toHaveLength(3);
    for (const arc of multi.arcs) {
      expect(arc.sweepDeg).toBeGreaterThan(0);
      expect(arc.sweepDeg).toBeLessThanOrEqual(180);
    }
  });

  it("parses and computes integer-cent savings goal progress in auto and custom modes", () => {
    expect(getSavingsGoalStorageKey(true, "u1")).toBe("budget_app_savings_goal_v1");
    expect(getSavingsGoalStorageKey(false, "u1")).toBe("budget_app_savings_goal_v1:u1");
    expect(parseSavingsGoalJson(null)).toBeNull();
    expect(parseSavingsGoalJson("{bad")).toBeNull();
    expect(parseSavingsGoalJson(JSON.stringify({ targetCents: -100 }))).toBeNull();
    expect(parseSavingsGoalJson(JSON.stringify({ targetCents: 50 }))).toBeNull();

    const parsed = parseSavingsGoalJson(
      JSON.stringify({ name: "Holiday Fund", targetCents: 200000, savedOverrideCents: 50000 }),
    );
    expect(parsed).toEqual({
      name: "Holiday Fund",
      targetCents: 200000,
      savedOverrideCents: 50000,
    });

    const autoProg = computeSavingsGoalProgress(DEFAULT_SAVINGS_GOAL, 125000, 45000);
    expect(autoProg).toMatchObject({
      savedCents: 80000,
      targetCents: 100000,
      remainingCents: 20000,
      percent: 80,
      isComplete: false,
      isAutoFromBudget: true,
    });

    const customDone = computeSavingsGoalProgress(
      { name: "Emergency", targetCents: 50000, savedOverrideCents: 65000 },
      0,
      0,
    );
    expect(customDone.isComplete).toBe(true);
    expect(customDone.remainingCents).toBe(0);
    expect(customDone.isAutoFromBudget).toBe(false);
  });
});
