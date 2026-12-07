import { describe, expect, it } from "vitest";
import type { BudgetTransaction, Member } from "@budget-app/shared";
import { computeMonthlySummary, formatMonthLabel, getAvailableMonths } from "../summary";
import { getCurrentMonthKey } from "../id";

const MEMBERS: Member[] = [
  {
    id: "m1",
    householdId: "h1",
    authUserId: null,
    displayName: "Andy",
    avatarColor: "#0F766E",
    isActive: true,
    createdAt: "2026-12-01T00:00:00Z",
  },
  {
    id: "m2",
    householdId: "h1",
    authUserId: null,
    displayName: "Partner",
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
    categoryType: "Groceries",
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

  it("computes exact integer cent totals grouped by category and member", () => {
    const summary = computeMonthlySummary(
      [
        tx({ id: "1", memberId: "m1", categoryType: "Groceries", amountCents: 6000 }),
        tx({ id: "2", memberId: "m2", categoryType: "Groceries", amountCents: 1500 }),
        tx({ id: "3", memberId: "m2", categoryType: "Dining", amountCents: 2500 }),
        tx({ id: "4", memberId: "m1", status: "inbox", amountCents: 9999 }),
        tx({ id: "5", memberId: "m1", txDate: "2026-11-20", amountCents: 5000 }),
      ],
      MEMBERS,
      "2026-12",
    );

    expect(summary.totalCents).toBe(10000);
    expect(summary.transactionCount).toBe(3);
    expect(summary.byCategory[0]).toEqual({
      category: "Groceries",
      totalCents: 7500,
      count: 2,
      percent: 75,
    });
    expect(summary.byCategory[1]).toEqual({
      category: "Dining",
      totalCents: 2500,
      count: 1,
      percent: 25,
    });
    expect(summary.byMember[0]?.displayName).toBe("Andy");
    expect(summary.byMember[0]?.totalCents).toBe(6000);
    expect(summary.byMember[1]?.displayName).toBe("Partner");
    expect(summary.byMember[1]?.totalCents).toBe(4000);
  });

  it("formats readable month labels and returns YYYY-MM for current month", () => {
    expect(formatMonthLabel("2026-12")).toContain("2026");
    expect(formatMonthLabel("invalid")).toBe("invalid");
    expect(getCurrentMonthKey(new Date(2026, 11, 8))).toBe("2026-12");
  });
});
