import { describe, expect, it, vi } from "vitest";
import type { BudgetTransaction, Member } from "@budget-app/shared";

const rnMock = vi.hoisted(() => ({
  os: "ios" as "ios" | "android" | "web",
  alert: vi.fn(),
}));

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return rnMock.os;
    },
    select: <T,>(spec: Record<string, T>) => spec[rnMock.os] ?? spec.default,
  },
  Alert: {
    alert: (...args: unknown[]) => rnMock.alert(...args),
  },
}));

import {
  CATEGORY_COLOR_SWATCHES,
  CATEGORY_ICON_OPTIONS,
  clampAccessibleAccent,
  formatCategoryLabel,
  getCategoryVisual,
  getDefaultCategoryVisual,
  guessConfidentCategory,
  isValidCategoryIcon,
  resolveCategorySwatch,
  setActiveCategoryStyles,
  suggestCategoryForMerchant,
} from "../categories";
import { confirmAction } from "../confirm";
import { centsToDraft, formatWholeOrExact, parseNonNegativeCents } from "../moneyDraft";
import { buildDonutLayout } from "../donut";
import {
  DEFAULT_YEARLY_SAVINGS_GOAL,
  computeYearlySavingsGoalProgress,
  formatYtdPeriodLabel,
  normalizeYearlySavingsGoal,
} from "../savingsGoal";
import {
  buildContinuousMonthRange,
  computeMonthOverMonthDelta,
  computeMonthlyTrend,
  formatCompactCents,
  formatMonthShortLabel,
} from "../summary";
import {
  formatFriendlyDateLabel,
  formatMerchantDisplayName,
  formatRecentTransactionTimestamp,
  groupTransactionsByDate,
  sortRecentTransactions,
} from "../transactions";

const MEMBERS: Member[] = [
  {
    id: "m1",
    householdId: "h1",
    authUserId: "u1",
    displayName: "Annie",
    memberCode: "AQ",
    categoryBudgets: { GROCERIES: 30000, SHOPPING: 20000 },
    avatarColor: "#0066D6",
    isActive: true,
    createdAt: "2026-01-01T00:00:00Z",
  },
];

function makeTx(overrides: Partial<BudgetTransaction>): BudgetTransaction {
  return {
    id: "tx-1",
    householdId: "h1",
    memberId: "m1",
    source: "manual",
    status: "logged",
    budgetScope: "personal",
    txDate: "2026-12-08",
    occurredAt: "2026-12-08T00:00:00Z",
    merchantRaw: null,
    description: "Grocer",
    categoryType: "GROCERIES",
    amountCents: 10000,
    cardLabel: null,
    version: 1,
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
    const customVis = getCategoryVisual("PET SUPPLIES");
    expect(customVis.label).toBe("Pet Supplies");
    expect(customVis.shortLabel).toBe("Pet Supplies");
    expect(customVis.icon).toBe("pricetag-outline");
    expect(customVis.darkColor).toMatch(/^#[0-9A-F]{6}$/);
    expect(getCategoryVisual("PET SUPPLIES")).toEqual(customVis);

    const canonical = [
      "GROCERIES",
      "DINING OUT",
      "SHOPPING",
      "TRAVEL",
      "AUTO",
      "ENTERTAINMENT",
      "PERSONAL CARE",
      "UNCATEGORISED",
    ];
    for (const key of [...canonical, "INCOME"]) {
      const vis = getCategoryVisual(key);
      expect(vis.shortLabel).toBe(vis.label);
    }
    expect(getCategoryVisual("ENTERTAINMENT").shortLabel).toBe("Entertainment");
    expect(getCategoryVisual("DINING OUT").shortLabel).toBe("Dining Out");
    expect(getCategoryVisual("PERSONAL CARE").shortLabel).toBe("Personal Care");
    expect(getCategoryVisual("UNCATEGORISED").shortLabel).toBe("Uncategorised");
    const darkHexes = canonical.map((key) => getCategoryVisual(key).darkColor);
    for (const hex of darkHexes) {
      expect(hex).toMatch(/^#[0-9A-F]{6}$/);
    }
    expect(new Set(darkHexes).size).toBe(canonical.length);
  });

  it("exposes curated swatches & icons and resolves custom category style overrides", () => {
    expect(CATEGORY_COLOR_SWATCHES).toHaveLength(16);
    expect(new Set(CATEGORY_COLOR_SWATCHES.map((s) => s.color)).size).toBe(16);
    expect(new Set(CATEGORY_COLOR_SWATCHES.map((s) => s.id)).size).toBe(16);
    expect(CATEGORY_ICON_OPTIONS).toHaveLength(41);
    expect(new Set(CATEGORY_ICON_OPTIONS.map((i) => i.name)).size).toBe(41);
    for (const opt of CATEGORY_ICON_OPTIONS) {
      expect(isValidCategoryIcon(opt.name)).toBe(true);
    }
    expect(isValidCategoryIcon("nonexistent-icon-xyz")).toBe(false);

    // Preset and legacy swatches resolve to aligned canonical tokens (case-insensitive)
    expect(resolveCategorySwatch("#0f6248")).toEqual({
      color: "#0F6248",
      darkColor: "#2EB88B",
      bg: "#E4F5EF",
    });
    expect(resolveCategorySwatch("#0d6b4b")).toEqual({
      color: "#0F6248",
      darkColor: "#2EB88B",
      bg: "#E4F5EF",
    });
    // Every unstyled custom category picks directly from the curated 16-swatch list
    const swatchHexSet = new Set(CATEGORY_COLOR_SWATCHES.map((s) => s.color));
    for (const sample of ["PET SUPPLIES", "COFFEE CLUB", "GYM", "CHILDCARE", "GIFTS", "BOOKS"]) {
      expect(swatchHexSet.has(getDefaultCategoryVisual(sample).color)).toBe(true);
    }
    // Reserved INCOME visual stays fixed green with cash icon
    expect(getCategoryVisual("INCOME")).toMatchObject({
      label: "Income",
      icon: "cash-outline",
      color: "#157A36",
    });
    // Arbitrary bright and dark hexes derive clamped valid hex triples; malformed returns null
    const pale = resolveCategorySwatch("#F9FAFB");
    expect(pale?.color).toMatch(/^#[0-9A-F]{6}$/);
    expect(pale?.color).not.toBe("#F9FAFB");
    expect(pale?.bg).toMatch(/^#[0-9A-F]{6}$/);
    const deep = resolveCategorySwatch("#050A14");
    expect(deep?.darkColor).toMatch(/^#[0-9A-F]{6}$/);
    expect(deep?.darkColor).not.toBe("#050A14");
    expect(resolveCategorySwatch("not-a-hex")).toBeNull();

    // Arbitrary bright hexes (e.g. #DD0044) pass WCAG 2.1 AA (>= 4.5:1, 0.04045 threshold) on bg, #F2F2F7, and #FFFFFF.
    const contrast21 = (fg: string, bg: string) => {
      const lum = (hex: string) => {
        const c = hex.replace("#", "");
        const [r, g, b] = [0, 2, 4].map((o) => {
          const s = Number.parseInt(c.slice(o, o + 2), 16) / 255;
          return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      };
      const l1 = lum(fg);
      const l2 = lum(bg);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const crimson = resolveCategorySwatch("#DD0044")!;
    expect(crimson).not.toBeNull();
    expect(contrast21(crimson.color, crimson.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast21(crimson.color, "#F2F2F7")).toBeGreaterThanOrEqual(4.5);
    expect(contrast21(crimson.color, "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
    expect(contrast21(crimson.darkColor, "#111214")).toBeGreaterThanOrEqual(5.0);

    const clampedYellow = clampAccessibleAccent("#FDE047");
    expect(contrast21(clampedYellow, "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
    expect(contrast21(clampedYellow, "#EEEEF0")).toBeGreaterThanOrEqual(4.5);
    expect(clampAccessibleAccent("invalid")).toBe("#475569");

    // Explicit overrides stay stateless (mapping legacy hexes cleanly) and ignore invalid fields
    const overridden = getCategoryVisual("PETS", {
      pets: { color: "#7928ca", icon: "paw-outline" },
    });
    expect(overridden.color).toBe("#7928CA");
    expect(overridden.bg).toBe("#F4EAFC");
    expect(overridden.icon).toBe("paw-outline");
    expect(getDefaultCategoryVisual("PETS").icon).toBe("pricetag-outline");
    expect(
      getCategoryVisual("GROCERIES", {
        GROCERIES: {
          color: "invalid",
          icon: "bad-icon" as never,
        },
      }).icon,
    ).toBe("basket-outline");

    // Module-level active styles update defaults (including empty/UNCATEGORISED) and clear cleanly
    try {
      setActiveCategoryStyles({
        groceries: { color: "#0B6E75", icon: "cart-outline" },
        UNCATEGORISED: { color: "#6E4123", icon: "receipt-outline" },
      });
      expect(getCategoryVisual("GROCERIES")).toMatchObject({
        color: "#0B6E75",
        icon: "cart-outline",
      });
      expect(getCategoryVisual("")).toMatchObject({
        color: "#6E4123",
        icon: "receipt-outline",
      });
      // Explicit null override bypasses active styles
      expect(getCategoryVisual("GROCERIES", null).icon).toBe("basket-outline");
    } finally {
      setActiveCategoryStyles(null);
    }
    expect(getCategoryVisual("GROCERIES").icon).toBe("basket-outline");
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

    expect(guessConfidentCategory("WOOLWORTHS METRO", cats)).toBe("GROCERIES");
    expect(guessConfidentCategory("WOOLWORTHS METRO")).toBe("GROCERIES");
    expect(guessConfidentCategory("XYZ RANDOM PTY", cats)).toBeNull();
    expect(guessConfidentCategory("XYZ RANDOM PTY")).toBeNull();
    expect(guessConfidentCategory("", cats)).toBeNull();
    expect(guessConfidentCategory("WOOLWORTHS METRO", [])).toBeNull();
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

  it("normalizes and computes integer-cent yearly savings goal progress in auto and custom modes", () => {
    expect(formatYtdPeriodLabel(2026, 1)).toBe("Jan 2026");
    expect(formatYtdPeriodLabel(2026, 12)).toBe("Jan–Dec 2026");
    expect(normalizeYearlySavingsGoal(null)).toEqual(DEFAULT_YEARLY_SAVINGS_GOAL);
    expect(normalizeYearlySavingsGoal({ targetCents: -100 }).targetCents).toBe(
      DEFAULT_YEARLY_SAVINGS_GOAL.targetCents,
    );
    expect(normalizeYearlySavingsGoal({ targetCents: 50 }).targetCents).toBe(
      DEFAULT_YEARLY_SAVINGS_GOAL.targetCents,
    );

    const parsed = normalizeYearlySavingsGoal({
      name: "House Deposit",
      targetCents: 2_000_000,
      savedOverrideCents: 500_000,
      scope: "together",
    });
    expect(parsed).toEqual({
      name: "House Deposit",
      targetCents: 2_000_000,
      savedOverrideCents: 500_000,
      scope: "all",
    });

    const autoProg = computeYearlySavingsGoalProgress(
      DEFAULT_YEARLY_SAVINGS_GOAL,
      960_000,
      { year: 2026, throughMonth: 12, hasIncomeConfigured: true },
    );
    expect(autoProg).toMatchObject({
      savedCents: 960_000,
      netCents: 960_000,
      deficitCents: 0,
      targetCents: 1_200_000,
      remainingCents: 240_000,
      percent: 80,
      barPercent: 80,
      periodLabel: "Jan–Dec 2026",
      isComplete: false,
      isAutoFromCashflow: true,
      hasIncomeConfigured: true,
      needsIncomeSetup: false,
    });

    const awaitingIncome = computeYearlySavingsGoalProgress(
      DEFAULT_YEARLY_SAVINGS_GOAL,
      -1_164_000,
      { year: 2026, throughMonth: 12, hasIncomeConfigured: false },
    );
    expect(awaitingIncome).toMatchObject({
      savedCents: 0,
      deficitCents: 0,
      percent: 0,
      barPercent: 0,
      needsIncomeSetup: true,
    });

    const deficit = computeYearlySavingsGoalProgress(
      DEFAULT_YEARLY_SAVINGS_GOAL,
      -120_000,
      { year: 2026, throughMonth: 3, hasIncomeConfigured: true },
    );
    expect(deficit).toMatchObject({
      savedCents: 0,
      deficitCents: 120_000,
      percent: 0,
      barPercent: 0,
      needsIncomeSetup: false,
    });

    const customDone = computeYearlySavingsGoalProgress(
      {
        name: "Emergency",
        targetCents: 500_000,
        savedOverrideCents: 650_000,
        scope: "all",
      },
      0,
      { year: 2026, throughMonth: 6 },
    );
    expect(customDone.isComplete).toBe(true);
    expect(customDone.remainingCents).toBe(0);
    expect(customDone.isAutoFromCashflow).toBe(false);
  });

  it("builds a continuous descending month/year range including future logged months safely (UC6)", () => {
    const range = buildContinuousMonthRange(
      ["2025-10", "2026-08", "2027-03"], // future logged month remains reachable in MonthStrip
      "2026-12",
    );
    expect(range.minMonth).toBe("2025-10");
    expect(range.maxMonth).toBe("2027-03");
    expect(range.monthsDesc).toHaveLength(18);
    expect(range.monthsDesc[0]).toBe("2027-03");
    expect(range.monthsDesc[range.monthsDesc.length - 1]).toBe("2025-10");
    expect(range.monthsDesc).toContain("2026-12");
    expect(range.monthsDesc).toContain("2026-01"); // gap month filled continuously
    expect(range.yearsDesc).toEqual([2027, 2026, 2025]);
    expect(range.dataMonthSet.has("2025-10")).toBe(true);
    expect(range.dataMonthSet.has("2027-03")).toBe(true);
    expect(range.dataMonthSet.has("2026-01")).toBe(false);

    const extremeFuture = buildContinuousMonthRange(["2099-06"], "2026-12");
    expect(extremeFuture.monthsDesc.length).toBeLessThanOrEqual(120);
    expect(extremeFuture.monthsDesc).toContain("2026-12");

    const clamped = buildContinuousMonthRange(["2005-01"], "2026-12", {
      maxSpanMonths: 24,
    });
    expect(clamped.monthsDesc).toHaveLength(24);
    expect(clamped.minMonth).toBe("2025-01");
  });

  it("formats Recent Transactions timestamps cleanly and sorts newest-first", () => {
    expect(
      formatRecentTransactionTimestamp(
        {
          txDate: "2026-12-08",
          occurredAt: "2026-12-08T09:42:00Z",
          source: "apple_pay_shortcut",
        },
        "2026-12-08",
        { timeZone: "UTC" },
      ),
    ).toBe("Today, 09:42");

    expect(
      formatRecentTransactionTimestamp(
        {
          txDate: "2026-12-07",
          occurredAt: "2026-12-07T08:15:00Z",
          source: "manual",
        },
        "2026-12-08",
        { timeZone: "UTC" },
      ),
    ).toBe("Yesterday, 08:15");

    expect(
      formatRecentTransactionTimestamp(
        {
          txDate: "2026-06-28",
          occurredAt: "2026-06-28T10:22:00Z",
          source: "manual",
        },
        "2026-12-08",
        { timeZone: "UTC" },
      ),
    ).toBe("Jun 28, 10:22");

    // Historical rows at UTC midnight omit fake 00:00 times and include prior year.
    expect(
      formatRecentTransactionTimestamp(
        {
          txDate: "2025-11-14",
          occurredAt: "2025-11-14T00:00:00Z",
          source: "manual",
        },
        "2026-12-08",
        { timeZone: "UTC" },
      ),
    ).toBe("Nov 14, 2025");

    // Manual/historical rows at exact UTC midnight must NOT render a fake local timezone
    // offset like "11:00" in AEDT.
    expect(
      formatRecentTransactionTimestamp(
        {
          txDate: "2026-12-06",
          occurredAt: "2026-12-06T00:00:00+00:00",
          source: "manual",
        },
        "2026-12-09",
        { timeZone: "Australia/Sydney" },
      ),
    ).toBe("Dec 6");

    // Changing a transaction's calendar date drops the stale time from the original day.
    expect(
      formatRecentTransactionTimestamp(
        {
          txDate: "2026-12-09",
          occurredAt: "2026-12-06T00:00:00+00:00",
          source: "manual",
        },
        "2026-12-09",
        { timeZone: "Australia/Sydney" },
      ),
    ).toBe("Today");
    expect(
      formatRecentTransactionTimestamp(
        {
          txDate: "2026-12-05",
          occurredAt: "2026-12-09T03:15:22.451Z",
          source: "manual",
        },
        "2026-12-09",
        { timeZone: "Australia/Sydney" },
      ),
    ).toBe("Dec 5");

    // Date-only occurredAt omits time on all sources, while real same-day Sydney taps keep time.
    expect(
      formatRecentTransactionTimestamp(
        {
          txDate: "2026-12-09",
          occurredAt: "2026-12-09",
          source: "apple_pay_shortcut",
        },
        "2026-12-09",
        { timeZone: "Australia/Sydney" },
      ),
    ).toBe("Today");
    expect(
      formatRecentTransactionTimestamp(
        {
          txDate: "2026-12-09",
          occurredAt: "2026-12-08T22:30:00Z", // 09:30 AEDT on Dec 9
          source: "apple_pay_shortcut",
        },
        "2026-12-09",
        { timeZone: "Australia/Sydney" },
      ),
    ).toBe("Today, 09:30");

    const sorted = sortRecentTransactions([
      makeTx({ id: "old", txDate: "2026-12-04", occurredAt: "2026-12-04T12:00:00Z" }),
      makeTx({ id: "t1", txDate: "2026-12-08", occurredAt: "2026-12-08T08:15:00Z" }),
      makeTx({ id: "t2", txDate: "2026-12-08", occurredAt: "2026-12-08T09:42:00Z" }),
    ]);
    expect(sorted.map((t) => t.id)).toEqual(["t2", "t1", "old"]);

    expect(formatMerchantDisplayName("SAMPLE GROCER METRO")).toBe(
      "Sample Grocer Metro",
    );
    expect(formatMerchantDisplayName("AMAZON AU STORE")).toBe("Amazon AU Store");
    expect(formatMerchantDisplayName("HOMEWARES AND GIFTS")).toBe(
      "Homewares and Gifts",
    );
    expect(formatMerchantDisplayName("Harbour Bistro")).toBe("Harbour Bistro");
    expect(formatMerchantDisplayName("JB Hi-Fi")).toBe("JB Hi-Fi");
  });

  it("formats and parses non-negative money drafts without float drift", () => {
    expect(centsToDraft(0)).toBe("");
    expect(centsToDraft(-500)).toBe("");
    expect(centsToDraft(12000)).toBe("120");
    expect(centsToDraft(1250)).toBe("12.50");
    expect(centsToDraft(105)).toBe("1.05");

    expect(parseNonNegativeCents("")).toBe(0);
    expect(parseNonNegativeCents("   ")).toBe(0);
    expect(parseNonNegativeCents("AUD $0.00")).toBe(0);
    expect(parseNonNegativeCents("£0")).toBe(0);
    expect(parseNonNegativeCents("€42.50")).toBe(4250);
    expect(parseNonNegativeCents("US$ 1,234.56")).toBe(123456);
    expect(parseNonNegativeCents("¥ 500")).toBe(50000);
    expect(parseNonNegativeCents("AUD 99")).toBe(9900);
    expect(parseNonNegativeCents(".")).toBeNull();
    expect(parseNonNegativeCents("abc")).toBeNull();
    expect(parseNonNegativeCents("-$10")).toBeNull();

    expect(formatWholeOrExact(12000, "AUD")).toBe("$120");
    expect(formatWholeOrExact(1250, "AUD")).toBe("$12.50");
  });

  it("prompts via Alert.alert on native and window.confirm on web", async () => {
    rnMock.os = "ios";
    rnMock.alert.mockImplementationOnce((_t, _m, buttons: Array<{ onPress?: () => void }>) => {
      buttons[1]?.onPress?.();
    });
    expect(
      await confirmAction({ title: "Delete?", message: "Gone forever", confirmLabel: "Delete", destructive: true }),
    ).toBe(true);

    rnMock.alert.mockImplementationOnce((_t, _m, buttons: Array<{ onPress?: () => void }>) => {
      buttons[0]?.onPress?.();
    });
    expect(await confirmAction({ title: "Discard?", confirmLabel: "Discard" })).toBe(false);

    rnMock.os = "web";
    const confirmSpy = vi.fn(() => true);
    vi.stubGlobal("window", { confirm: confirmSpy });
    try {
      expect(await confirmAction({ title: "Remove", message: "Item", confirmLabel: "Remove" })).toBe(true);
      expect(confirmSpy).toHaveBeenCalledWith("Remove\n\nItem");
    } finally {
      vi.unstubAllGlobals();
      rnMock.os = "ios";
    }
  });
});
