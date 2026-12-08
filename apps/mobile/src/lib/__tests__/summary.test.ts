import { describe, expect, it } from "vitest";
import type { BudgetTransaction, Member } from "@budget-app/shared";
import { computeMonthlySummary, formatMonthLabel, getAvailableMonths } from "../summary";
import { getCurrentMonthKey } from "../id";

const MEMBERS: Member[] = [
  {
    id: "m1",
    householdId: "h1",
    authUserId: null,
    displayName: "Annie",
    sheetCode: "AQ",
    categoryBudgets: { GROCERIES: 40000, SHOPPING: 20000, "DINING OUT": 1000 },
    avatarColor: "#0F766E",
    isActive: true,
    createdAt: "2026-12-01T00:00:00Z",
  },
  {
    id: "m2",
    householdId: "h1",
    authUserId: null,
    displayName: "Andrew",
    sheetCode: "AC",
    categoryBudgets: { GROCERIES: 40000, SHOPPING: 0, "DINING OUT": 2000 },
    avatarColor: "#2563EB",
    isActive: true,
    createdAt: "2026-12-01T00:00:00Z",
  },
];

function tx(partial: Partial<BudgetTransaction>): BudgetTransaction {
  return {
    id: "t",
    sheetSeq: 1,
    householdId: "h1",
    memberId: "m1",
    source: "apple_pay_shortcut",
    status: "logged",
    txDate: "2026-12-08",
    occurredAt: "2026-12-08T01:00:00Z",
    merchantRaw: "Shop",
    description: "Shop",
    categoryType: "GROCERIES",
    amountCents: 1000,
    cardLabel: "Visa",
    version: 2,
    syncStatus: "synced",
    syncError: null,
    createdAt: "2026-12-08T01:00:00Z",
    updatedAt: "2026-12-08T01:00:00Z",
    ...partial,
  };
}

describe("summary helpers", () => {
  it("lists unique months descending across logged transactions", () => {
    const months = getAvailableMonths(
      [
        tx({ id: "1", txDate: "2026-11-15" }),
        tx({ id: "2", txDate: "2026-12-02" }),
        tx({ id: "3", txDate: "2026-12-08" }),
        tx({ id: "4", txDate: "2026-10-01", status: "inbox" }),
      ],
      "2026-12",
    );
    expect(months).toEqual(["2026-12", "2026-11"]);
  });

  it("computes net integer cent totals with refunds, category budgets, and left-to-spend", () => {
    const summary = computeMonthlySummary(
      [
        tx({ id: "1", memberId: "m1", categoryType: "GROCERIES", amountCents: 6000 }),
        tx({ id: "2", memberId: "m2", categoryType: "GROCERIES", amountCents: 1500 }),
        tx({ id: "3", memberId: "m2", categoryType: "DINING OUT", amountCents: 4000 }),
        tx({ id: "4", memberId: "m1", categoryType: "SHOPPING", amountCents: -1500 }),
        tx({ id: "5", memberId: "m1", status: "inbox", amountCents: 9999 }),
        tx({ id: "6", memberId: "m1", txDate: "2026-11-20", amountCents: 5000 }),
      ],
      MEMBERS,
      "2026-12",
      { categories: ["SHOPPING", "GROCERIES", "DINING OUT", "TRAVEL"] },
    );

    expect(summary.totalCents).toBe(10000);
    expect(summary.refundTotalCents).toBe(-1500);
    expect(summary.totalBudgetCents).toBe(103000);
    expect(summary.leftToSpendCents).toBe(93000);
    expect(summary.transactionCount).toBe(4);

    const shopping = summary.byCategory.find((c) => c.category === "SHOPPING")!;
    expect(shopping.totalCents).toBe(-1500);
    expect(shopping.leftToSpendCents).toBe(21500);

    const dining = summary.byCategory.find((c) => c.category === "DINING OUT")!;
    expect(dining.budgetCents).toBe(3000);
    expect(dining.isOverBudget).toBe(true);
    expect(dining.leftToSpendCents).toBe(-1000);

    const travel = summary.byCategory.find((c) => c.category === "TRAVEL")!;
    expect(travel.totalCents).toBe(0);
    expect(travel.budgetPercent).toBeNull();
  });

  it("filters cleanly to a single member scope", () => {
    const annieOnly = computeMonthlySummary(
      [
        tx({ id: "1", memberId: "m1", categoryType: "GROCERIES", amountCents: 5000 }),
        tx({ id: "2", memberId: "m2", categoryType: "GROCERIES", amountCents: 9000 }),
      ],
      MEMBERS,
      "2026-12",
      { memberId: "m1" },
    );
    expect(annieOnly.totalCents).toBe(5000);
    expect(annieOnly.totalBudgetCents).toBe(61000);

    // Uncapped category (budgetCents === 0) must NOT be flagged over budget just because another category has a cap.
    const uncappedSpend = computeMonthlySummary(
      [tx({ id: "u1", memberId: "m1", categoryType: "TRAVEL", amountCents: 1200 })],
      MEMBERS,
      "2026-12",
      { memberId: "m1", categories: ["GROCERIES", "TRAVEL"] },
    );
    const travel = uncappedSpend.byCategory.find((c) => c.category === "TRAVEL")!;
    expect(travel.budgetCents).toBe(0);
    expect(travel.isOverBudget).toBe(false);
  });

  it("formats readable month labels and returns YYYY-MM for current month", () => {
    expect(formatMonthLabel("2026-12")).toContain("2026");
    expect(formatMonthLabel("invalid")).toBe("invalid");
    expect(getCurrentMonthKey(new Date(2026, 11, 8))).toBe("2026-12");
  });
});
