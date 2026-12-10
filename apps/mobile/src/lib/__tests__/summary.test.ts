import { describe, expect, it, vi } from "vitest";
import type { BudgetTransaction, Member, RecurringItem } from "@budget-app/shared";

vi.mock("react-native", () => ({
  Platform: {
    OS: "ios",
    select: <T,>(spec: Record<string, T>) => spec.ios ?? spec.default,
  },
}));

import { COLORS, getCurrencySymbol, getTabBarMetrics, pageMaxWidth } from "../../theme";
import { getCategoryVisual } from "../categories";
import { findDonutSliceAtAngle } from "../donut";
import {
  ANDREW_ACCENT,
  ANNIE_ACCENT,
  EXTRA_MEMBER_ACCENTS,
  FALLBACK_MEMBER_ACCENT,
  TOGETHER_ACCENT,
  computeCategoryDetailBreakdown,
  computeMonthlyCashflow,
  computeMonthlySummary,
  computeMonthlyTrend,
  computeYearlyCashflow,
  computeYearlyMonthlySavings,
  formatMonthLabel,
  getAvailableMonths,
  getMemberSummaryColors,
  getYearMonthKeysDesc,
  matchesBudgetViewScope,
  pickDefaultMonthForYear,
  sortCategoriesBySpendDesc,
} from "../summary";
import { getCurrentMonthKey } from "../id";

function wcagContrast(fgHex: string, bgHex: string): number {
  const lum = (hex: string) => {
    const clean = hex.replace("#", "");
    const channels = [0, 2, 4].map((offset) => {
      const s = Number.parseInt(clean.slice(offset, offset + 2), 16) / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
  };
  const l1 = lum(fgHex);
  const l2 = lum(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const MEMBERS: Member[] = [
  {
    id: "m1",
    householdId: "h1",
    authUserId: null,
    displayName: "Annie",
    memberCode: "AQ",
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
    memberCode: "AC",
    categoryBudgets: { GROCERIES: 40000, SHOPPING: 0, "DINING OUT": 2000 },
    avatarColor: "#2563EB",
    isActive: true,
    createdAt: "2026-12-01T00:00:00Z",
  },
];

function tx(partial: Partial<BudgetTransaction>): BudgetTransaction {
  return {
    id: "t",
    householdId: "h1",
    memberId: "m1",
    source: "apple_pay_shortcut",
    status: "logged",
    budgetScope: "personal",
    txDate: "2026-12-08",
    occurredAt: "2026-12-08T01:00:00Z",
    merchantRaw: "Shop",
    description: "Shop",
    categoryType: "GROCERIES",
    amountCents: 1000,
    cardLabel: "Visa",
    version: 2,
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

    // A $0-budget category IS flagged over budget as soon as positive net spend occurs.
    const zeroBudgetSpend = computeMonthlySummary(
      [tx({ id: "u1", memberId: "m1", categoryType: "TRAVEL", amountCents: 1200 })],
      MEMBERS,
      "2026-12",
      { memberId: "m1", categories: ["GROCERIES", "TRAVEL"] },
    );
    const travel = zeroBudgetSpend.byCategory.find((c) => c.category === "TRAVEL")!;
    expect(travel.budgetCents).toBe(0);
    expect(travel.isOverBudget).toBe(true);
  });

  it("formats readable month labels and returns YYYY-MM for current month", () => {
    expect(formatMonthLabel("2026-12")).toContain("2026");
    expect(formatMonthLabel("invalid")).toBe("invalid");
    expect(getCurrentMonthKey(new Date(2026, 11, 8))).toBe("2026-12");
  });

  it("computes category detail breakdown with per-member split, refunds, MoM delta, and strict privacy", () => {
    const txs = [
      // Prior month (Nov) GROCERIES: $100.00
      tx({ id: "p1", memberId: "m1", txDate: "2026-11-10", categoryType: "GROCERIES", amountCents: 10000 }),
      // Current month (Dec) GROCERIES: Annie $120 + $30 - $20 refund = $130; Andrew $50 -> net $180
      tx({ id: "c1", memberId: "m1", txDate: "2026-12-03", description: "Coles", categoryType: "GROCERIES", amountCents: 12000 }),
      tx({ id: "c2", memberId: "m1", txDate: "2026-12-07", description: "Aldi", categoryType: "GROCERIES", amountCents: 3000 }),
      tx({ id: "c3", memberId: "m1", txDate: "2026-12-08", description: "Coles Refund", categoryType: "GROCERIES", amountCents: -2000 }),
      tx({ id: "c4", memberId: "m2", txDate: "2026-12-05", description: "Secret Andrew Shop", categoryType: "GROCERIES", amountCents: 5000 }),
      // Other category in Dec so total month net spend is $280 ($180 + $100)
      tx({ id: "o1", memberId: "m2", txDate: "2026-12-06", description: "Fuel", categoryType: "AUTO", amountCents: 10000 }),
      // Ignored inbox item
      tx({ id: "i1", memberId: "m1", status: "inbox", categoryType: "GROCERIES", amountCents: 9999 }),
    ];

    const detail = computeCategoryDetailBreakdown(txs, MEMBERS, "2026-12", "GROCERIES", {
      activeMemberId: "m1",
      previousMonthKey: "2026-11",
    });

    expect(detail.totalCents).toBe(18000);
    expect(detail.grossSpendCents).toBe(20000);
    expect(detail.refundTotalCents).toBe(-2000);
    expect(detail.expenseCount).toBe(3);
    expect(detail.refundCount).toBe(1);
    expect(detail.count).toBe(4);
    expect(detail.averageExpenseCents).toBe(6667);
    expect(detail.budgetCents).toBe(80000);
    expect(detail.leftToSpendCents).toBe(62000);
    expect(detail.budgetPercent).toBe(23);
    expect(detail.isOverBudget).toBe(false);
    expect(detail.shareOfMonthPercent).toBe(64);
    expect(detail.momDelta).toEqual({ diffCents: 8000, percentChange: 80, direction: "up" });

    // Member split reflects both members accurately
    expect(detail.byMember).toHaveLength(2);
    expect(detail.byMember[0]).toMatchObject({
      memberId: "m1",
      totalCents: 13000,
      count: 3,
      sharePercent: 72,
      budgetCents: 40000,
    });
    expect(detail.byMember[1]).toMatchObject({
      memberId: "m2",
      totalCents: 5000,
      count: 1,
      sharePercent: 28,
      budgetCents: 40000,
    });

    // Strict privacy: ownTransactions contains ONLY m1's entries, sorted newest-first
    expect(detail.ownTransactions.map((t) => t.id)).toEqual(["c3", "c2", "c1"]);
    expect(detail.ownTransactions.some((t) => t.description.includes("Secret"))).toBe(false);
    expect(detail.otherMembersTxCount).toBe(1);
    expect(detail.otherMemberNames).toEqual(["Andrew"]);

    // Scoped to another member (m2) still hides individual items when activeMemberId is m1
    const andrewScoped = computeCategoryDetailBreakdown(txs, MEMBERS, "2026-12", "GROCERIES", {
      scopedMemberId: "m2",
      activeMemberId: "m1",
    });
    expect(andrewScoped.totalCents).toBe(5000);
    expect(andrewScoped.budgetCents).toBe(40000);
    expect(andrewScoped.ownTransactions).toEqual([]);
    expect(andrewScoped.otherMembersTxCount).toBe(1);
  });

  it("maps Annie to blue, Andrew to green, and exposes per-member slices on categories and trend", () => {
    expect(getMemberSummaryColors(MEMBERS[0]!).color).toBe(ANNIE_ACCENT.color);
    expect(getMemberSummaryColors(MEMBERS[1]!).color).toBe(ANDREW_ACCENT.color);
    const guestPalette = getMemberSummaryColors({
      displayName: "Guest",
      memberCode: "GS",
      avatarColor: "#8B5CF6",
    });
    expect(guestPalette.color).toMatch(/^#[0-9A-F]{6}$/);
    expect(wcagContrast(guestPalette.color, "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrast(guestPalette.color, "#EEEEF0")).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrast(guestPalette.color, guestPalette.softBg)).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrast(guestPalette.vivid, COLORS.obsidian)).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrast(guestPalette.muted, "#FFFFFF")).toBeGreaterThanOrEqual(3.0);

    // Additional members without avatarColor receive deterministic distinct accents instead of one flat slate.
    const sam = getMemberSummaryColors({ displayName: "Sam", memberCode: "SM", avatarColor: "" });
    const priya = getMemberSummaryColors({ displayName: "Priya", memberCode: "PR", avatarColor: "" });
    expect(EXTRA_MEMBER_ACCENTS).toContainEqual(sam);
    expect(EXTRA_MEMBER_ACCENTS).toContainEqual(priya);
    expect(sam.color).not.toBe(priya.color);
    expect(
      getMemberSummaryColors({ displayName: "", memberCode: "", avatarColor: "" }),
    ).toEqual(FALLBACK_MEMBER_ACCENT);

    const txs = [
      tx({ id: "1", memberId: "m1", txDate: "2026-12-03", categoryType: "GROCERIES", amountCents: 6000 }),
      tx({ id: "2", memberId: "m2", txDate: "2026-12-04", categoryType: "GROCERIES", amountCents: 4000 }),
    ];
    const summary = computeMonthlySummary(txs, MEMBERS, "2026-12", {
      categories: ["GROCERIES"],
    });
    expect(summary.byMember.find((m) => m.memberId === "m1")?.avatarColor).toBe(
      ANNIE_ACCENT.color,
    );
    expect(summary.byMember.find((m) => m.memberId === "m2")?.avatarColor).toBe(
      ANDREW_ACCENT.color,
    );
    expect(summary.byCategory[0]?.byMember).toEqual([
      {
        memberId: "m1",
        displayName: "Annie",
        memberCode: "AQ",
        avatarColor: ANNIE_ACCENT.color,
        totalCents: 6000,
        count: 1,
      },
      {
        memberId: "m2",
        displayName: "Andrew",
        memberCode: "AC",
        avatarColor: ANDREW_ACCENT.color,
        totalCents: 4000,
        count: 1,
      },
    ]);

    const trend = computeMonthlyTrend(txs, MEMBERS, ["2026-12"]);
    expect(trend[0]?.byMember.map((s) => [s.displayName, s.avatarColor, s.totalCents])).toEqual([
      ["Annie", ANNIE_ACCENT.color, 6000],
      ["Andrew", ANDREW_ACCENT.color, 4000],
    ]);
  });

  it("separates Personal vs Together scopes, shared budgets, and recurring monthly/YTD cashflow", () => {
    const txs = [
      tx({ id: "t1", memberId: "m1", budgetScope: "personal", txDate: "2026-12-02", categoryType: "GROCERIES", amountCents: 10000 }),
      tx({ id: "t2", memberId: "m1", budgetScope: "together", txDate: "2026-12-03", categoryType: "GROCERIES", amountCents: 20000 }),
      tx({ id: "t3", memberId: "m2", budgetScope: "together", txDate: "2026-12-04", categoryType: "GROCERIES", amountCents: 15000 }),
      tx({ id: "t4", memberId: "m2", budgetScope: "personal", txDate: "2026-06-10", categoryType: "SHOPPING", amountCents: 5000 }),
    ];
    const shared = { GROCERIES: 50000 };

    expect(matchesBudgetViewScope({ memberId: "m1", budgetScope: "together" }, "m1")).toBe(false);
    expect(matchesBudgetViewScope({ memberId: "m1", budgetScope: "together" }, "together")).toBe(true);
    expect(matchesBudgetViewScope({ memberId: "m1", budgetScope: "personal" }, "all")).toBe(true);

    const annieOnly = computeMonthlySummary(txs, MEMBERS, "2026-12", {
      scopeKey: "m1",
      sharedCategoryBudgets: shared,
    });
    expect(annieOnly.totalCents).toBe(10000);
    expect(annieOnly.totalBudgetCents).toBe(61000);

    const together = computeMonthlySummary(txs, MEMBERS, "2026-12", {
      scopeKey: "together",
      sharedCategoryBudgets: shared,
    });
    expect(together.totalCents).toBe(35000);
    expect(together.totalBudgetCents).toBe(50000);
    expect(together.byMember.map((m) => [m.memberId, m.totalCents])).toEqual([
      ["m1", 20000],
      ["m2", 15000],
    ]);

    const allDetail = computeCategoryDetailBreakdown(txs, MEMBERS, "2026-12", "GROCERIES", {
      scopeKey: "together",
      sharedCategoryBudgets: shared,
      activeMemberId: "m2",
    });
    expect(allDetail.visibleTransactions).toHaveLength(2);
    expect(allDetail.budgetCents).toBe(50000);

    const recurring: RecurringItem[] = [
      {
        id: "r1",
        householdId: "h1",
        memberId: "m2",
        kind: "income",
        budgetScope: "personal",
        name: "Salary",
        categoryType: null,
        amountCents: 500000,
        isActive: true,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      },
      {
        id: "r2",
        householdId: "h1",
        memberId: "m1",
        kind: "expense",
        budgetScope: "together",
        name: "Rent",
        categoryType: null,
        amountCents: 200000,
        isActive: true,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      },
      {
        id: "r3",
        householdId: "h1",
        memberId: "m2",
        kind: "expense",
        budgetScope: "personal",
        name: "Paused Gym",
        categoryType: null,
        amountCents: 8000,
        isActive: false,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      },
    ];

    const decFlow = computeMonthlyCashflow(txs, recurring, "2026-12", "all");
    expect(decFlow).toMatchObject({
      variableSpentCents: 45000,
      recurringExpenseCents: 200000,
      recurringIncomeCents: 500000,
      totalOutflowCents: 245000,
      netCashflowCents: 255000,
    });

    const ytd = computeYearlyCashflow(txs, recurring, 2026, 12, "all");
    expect(ytd).toMatchObject({
      ytdVariableSpentCents: 50000,
      ytdRecurringExpenseCents: 2400000,
      ytdRecurringIncomeCents: 6000000,
      ytdTotalOutflowCents: 2450000,
      ytdNetSavingsCents: 3550000,
      hasIncomeConfigured: true,
    });
  });

  it("flags $0-budget categories as over budget at $0.01+ spend, but not at $0 or net credit", () => {
    const txs = [
      tx({ id: "z1", memberId: "m2", budgetScope: "personal", txDate: "2026-12-05", categoryType: "SHOPPING", amountCents: 1 }),
      tx({ id: "z2", memberId: "m2", budgetScope: "personal", txDate: "2026-12-05", categoryType: "TRAVEL", amountCents: -250 }),
    ];
    const sum = computeMonthlySummary(txs, MEMBERS, "2026-12", {
      scopeKey: "m2",
      categories: ["SHOPPING", "TRAVEL", "AUTO"],
    });
    const shopping = sum.byCategory.find((c) => c.category === "SHOPPING")!;
    const travel = sum.byCategory.find((c) => c.category === "TRAVEL")!;
    const auto = sum.byCategory.find((c) => c.category === "AUTO")!;

    expect(shopping).toMatchObject({ budgetCents: 0, totalCents: 1, leftToSpendCents: -1, isOverBudget: true });
    expect(travel).toMatchObject({ budgetCents: 0, totalCents: -250, isOverBudget: false });
    expect(auto).toMatchObject({ budgetCents: 0, totalCents: 0, isOverBudget: false });

    const detail = computeCategoryDetailBreakdown(txs, MEMBERS, "2026-12", "SHOPPING", {
      scopeKey: "m2",
    });
    expect(detail.isOverBudget).toBe(true);
    expect(detail.leftToSpendCents).toBe(-1);
  });

  it("computes chronological monthly savings and running YTD cumulative balance across a year", () => {
    const txs = [
      tx({ id: "y1", memberId: "m1", budgetScope: "personal", txDate: "2026-01-10", amountCents: 100000 }),
      tx({ id: "y2", memberId: "m2", budgetScope: "together", txDate: "2026-02-14", amountCents: 350000 }),
      tx({ id: "y3", memberId: "m2", budgetScope: "personal", txDate: "2026-02-20", amountCents: -20000 }),
      tx({ id: "y4", memberId: "m1", budgetScope: "personal", txDate: "2025-12-30", amountCents: 999999 }),
      tx({ id: "y5", memberId: "m1", budgetScope: "personal", txDate: "2026-04-02", amountCents: 50000 }),
    ];
    const recurring: RecurringItem[] = [
      {
        id: "ri1",
        householdId: "h1",
        memberId: "m1",
        kind: "income",
        budgetScope: "personal",
        name: "Salary",
        categoryType: null,
        amountCents: 500000,
        isActive: true,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      },
      {
        id: "re1",
        householdId: "h1",
        memberId: "m1",
        kind: "expense",
        budgetScope: "together",
        name: "Rent",
        categoryType: null,
        amountCents: 200000,
        isActive: true,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      },
    ];

    const rows = computeYearlyMonthlySavings(txs, recurring, 2026, 3, "all");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      monthKey: "2026-01",
      label: "January",
      variableSpentCents: 100000,
      netSavingsCents: 200000,
      cumulativeSavingsCents: 200000,
      transactionCount: 1,
    });
    expect(rows[1]).toMatchObject({
      monthKey: "2026-02",
      label: "February",
      variableSpentCents: 330000,
      netSavingsCents: -30000,
      cumulativeSavingsCents: 170000,
      transactionCount: 2,
    });
    expect(rows[2]).toMatchObject({
      monthKey: "2026-03",
      label: "March",
      variableSpentCents: 0,
      netSavingsCents: 300000,
      cumulativeSavingsCents: 470000,
      transactionCount: 0,
    });
  });

  it("counts logged one-off INCOME entries toward cashflow and yearly savings without offsetting category spend", async () => {
    const mod = await import("../summary");
    const txs: BudgetTransaction[] = [
      {
        id: "tx-exp",
        householdId: "hh-1",
        memberId: MEMBERS[0]!.id,
        source: "manual",
        status: "logged",
        budgetScope: "personal",
        txDate: "2026-05-04",
        occurredAt: "2026-05-04T09:00:00Z",
        merchantRaw: "Grocer",
        description: "Grocer",
        categoryType: "GROCERIES",
        amountCents: 10000,
        cardLabel: null,
        version: 1,
        createdAt: "2026-05-04T09:00:00Z",
        updatedAt: "2026-05-04T09:00:00Z",
      },
      {
        id: "tx-rent-in",
        householdId: "hh-1",
        memberId: MEMBERS[0]!.id,
        source: "manual",
        status: "logged",
        budgetScope: "together",
        txDate: "2026-05-10",
        occurredAt: "2026-05-10T09:00:00Z",
        merchantRaw: null,
        description: "Rental income",
        categoryType: "INCOME",
        amountCents: -65000,
        cardLabel: null,
        version: 1,
        createdAt: "2026-05-10T09:00:00Z",
        updatedAt: "2026-05-10T09:00:00Z",
      },
    ];
    expect(mod.isIncomeTransaction(txs[1]!)).toBe(true);
    expect(mod.isIncomeTransaction(txs[0]!)).toBe(false);

    const summary = mod.computeMonthlySummary(txs, MEMBERS, "2026-05", {
      categories: ["GROCERIES", "UNCATEGORISED"],
      scopeKey: "all",
    });
    expect(summary.totalCents).toBe(10000);
    expect(summary.byCategory.some((c) => c.category === "INCOME")).toBe(false);

    const cashflow = mod.computeMonthlyCashflow(txs, [], "2026-05", "all");
    expect(cashflow.recurringIncomeCents).toBe(0);
    expect(cashflow.extraIncomeCents).toBe(65000);
    expect(cashflow.totalIncomeCents).toBe(65000);
    expect(cashflow.variableSpentCents).toBe(10000);
    expect(cashflow.netCashflowCents).toBe(55000);

    const yearly = mod.computeYearlyCashflow(txs, [], 2026, 5, "all");
    expect(yearly.ytdExtraIncomeCents).toBe(65000);
    expect(yearly.ytdTotalIncomeCents).toBe(65000);
    expect(yearly.ytdNetSavingsCents).toBe(55000);
    expect(yearly.hasIncomeConfigured).toBe(true);

    const monthlyRows = mod.computeYearlyMonthlySavings(txs, [], 2026, 5, "all");
    expect(monthlyRows[3]!.totalIncomeCents).toBe(0);
    expect(monthlyRows[4]!.extraIncomeCents).toBe(65000);
    expect(monthlyRows[4]!.netSavingsCents).toBe(55000);

    const trend = mod.computeMonthlyTrend(txs, MEMBERS, ["2026-05", "2026-04"], {
      scopeKey: "all",
    });
    expect(trend.at(-1)!.totalCents).toBe(10000);
  });

  it("divides category spend percent by positive net category spend when refunds offset spend (UC8)", () => {
    const txs = [
      tx({ id: "g1", memberId: "m1", categoryType: "GROCERIES", amountCents: 10000 }),
      tx({ id: "s1", memberId: "m1", categoryType: "SHOPPING", amountCents: -5000 }),
    ];
    const summary = computeMonthlySummary(txs, MEMBERS, "2026-12", {
      categories: ["GROCERIES", "SHOPPING"],
    });
    expect(summary.totalCents).toBe(5000);
    expect(summary.refundTotalCents).toBe(-5000);
    expect(summary.byCategory.find((c) => c.category === "GROCERIES")?.percent).toBe(100);
    expect(summary.byCategory.find((c) => c.category === "SHOPPING")?.percent).toBe(0);

    const detail = computeCategoryDetailBreakdown(txs, MEMBERS, "2026-12", "GROCERIES");
    expect(detail.shareOfMonthPercent).toBe(100);
  });

  it("keeps TOGETHER_ACCENT distinct from AUTO indigo and passes WCAG 2.1 contrast tokens", () => {
    const autoVisual = getCategoryVisual("AUTO");
    expect(TOGETHER_ACCENT.color).toBe("#2C3545");
    expect(TOGETHER_ACCENT.color).not.toBe(autoVisual.color);
    expect(TOGETHER_ACCENT.vivid).not.toBe(autoVisual.darkColor);

    for (const palette of [
      TOGETHER_ACCENT,
      ANNIE_ACCENT,
      ANDREW_ACCENT,
      FALLBACK_MEMBER_ACCENT,
      ...EXTRA_MEMBER_ACCENTS,
    ]) {
      expect(wcagContrast(palette.color, COLORS.white)).toBeGreaterThanOrEqual(4.5);
      expect(wcagContrast(palette.color, palette.softBg)).toBeGreaterThanOrEqual(4.5);
      expect(wcagContrast(palette.vivid, COLORS.obsidian)).toBeGreaterThanOrEqual(4.5);
      expect(wcagContrast(palette.darkText, COLORS.obsidian)).toBeGreaterThanOrEqual(4.5);
      expect(wcagContrast(palette.muted, COLORS.white)).toBeGreaterThanOrEqual(3.0);
    }
    expect(wcagContrast(FALLBACK_MEMBER_ACCENT.color, COLORS.surfaceSubtle)).toBeGreaterThanOrEqual(6.5);
    expect(wcagContrast(COLORS.primaryBusy, COLORS.white)).toBeGreaterThanOrEqual(7.0);
    expect(wcagContrast(COLORS.successBusy, COLORS.white)).toBeGreaterThanOrEqual(7.0);
    expect(wcagContrast(COLORS.successMark, COLORS.white)).toBeGreaterThanOrEqual(4.4);
    expect(wcagContrast(COLORS.chartBarMuted, COLORS.white)).toBeGreaterThanOrEqual(3.0);
    expect(wcagContrast(COLORS.chartBarOverMuted, COLORS.white)).toBeGreaterThanOrEqual(3.4);

    expect(pageMaxWidth).toBe(600);
    expect(getTabBarMetrics(34, "ios")).toMatchObject({ paddingBottom: 34, height: 84 });
    expect(getTabBarMetrics(0, "ios")).toMatchObject({ paddingBottom: 8, height: 58 });
    expect(getTabBarMetrics(0, "android").height).toBeGreaterThanOrEqual(60);
    expect(getCurrencySymbol("AUD", "en-AU")).toBe("$");
    expect(getCurrencySymbol("AUD", "en-AU")).toBe("$");
  });

  it("scopes Summary month lists strictly to a single calendar year", () => {
    const history = ["2027-01", "2026-12", "2026-06", "2025-01"];
    expect(getYearMonthKeysDesc(2027, history, "2027-01")).toEqual(["2027-01"]);
    const months2026 = getYearMonthKeysDesc(2026, history, "2027-01");
    expect(months2026).toHaveLength(12);
    expect(months2026[0]).toBe("2026-12");
    expect(months2026[11]).toBe("2026-01");
    expect(getYearMonthKeysDesc(2026, ["2026-03", "2026-01"], "2026-03")).toEqual([
      "2026-03",
      "2026-02",
      "2026-01",
    ]);
    expect(pickDefaultMonthForYear(2027, history, "2027-01")).toBe("2027-01");
    expect(pickDefaultMonthForYear(2026, history, "2027-01")).toBe("2026-12");
    expect(pickDefaultMonthForYear(2025, history, "2027-01")).toBe("2025-01");
    expect(pickDefaultMonthForYear(2024, history, "2027-01")).toBe("2024-12");
  });

  it("sorts category breakdown from biggest spend to smallest, leaving unused rows last", () => {
    const makeRow = (
      category: string,
      totalCents: number,
      budgetCents: number,
      count = totalCents === 0 ? 0 : 1,
    ) => ({
      category,
      totalCents,
      budgetCents,
      leftToSpendCents: budgetCents - totalCents,
      count,
      percent: 0,
      budgetPercent:
        budgetCents > 0 ? Math.max(0, Math.round((totalCents / budgetCents) * 100)) : null,
      isOverBudget: totalCents > budgetCents,
      byMember: [],
    });

    const sorted = sortCategoriesBySpendDesc([
      makeRow("UNUSED_A", 0, 0, 0),
      makeRow("SMALL_SPEND", 5_000, 50_000),
      makeRow("MID_ZERO_CAP", 12_000, 0),
      makeRow("ZERO_WITH_CAP", 0, 20_000, 0),
      makeRow("BIG_UNDER_CAP", 28_000, 30_000),
      makeRow("BIGGEST_SPEND", 45_000, 30_000),
      makeRow("REFUND_SMALL", -3_000, 0),
      makeRow("REFUND_BIG", -8_000, 0),
      makeRow("UNUSED_B", 0, 0, 0),
    ]);

    expect(sorted.map((r) => r.category)).toEqual([
      "BIGGEST_SPEND",
      "BIG_UNDER_CAP",
      "MID_ZERO_CAP",
      "SMALL_SPEND",
      "ZERO_WITH_CAP",
      "REFUND_SMALL",
      "REFUND_BIG",
      "UNUSED_A",
      "UNUSED_B",
    ]);
  });

  it("resolves polar tap angles on DonutChart clockwise from 12 o'clock", () => {
    const slices = [
      { key: "A", label: "A", valueCents: 2500, color: "#C81E1E" },
      { key: "B", label: "B", valueCents: 5000, color: "#0066D6" },
      { key: "C", label: "C", valueCents: 2500, color: "#157A36" },
    ];
    expect(findDonutSliceAtAngle(slices, 10)?.key).toBe("A");
    expect(findDonutSliceAtAngle(slices, 180)?.key).toBe("B");
    expect(findDonutSliceAtAngle(slices, 300)?.key).toBe("C");
    expect(findDonutSliceAtAngle(slices, -30)?.key).toBe("C");
    expect(findDonutSliceAtAngle([], 45)).toBeNull();
  });
});
