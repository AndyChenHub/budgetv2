import type { YearlySavingsGoal } from "@budget-app/shared";

export type SavingsGoalConfig = YearlySavingsGoal;

export interface YearlySavingsGoalProgress {
  name: string;
  scope: string;
  year: number;
  throughMonth: number;
  periodLabel: string;
  /** Signed saved integer cents (may be negative when auto-tracking YTD net cashflow in deficit). */
  savedCents: number;
  targetCents: number;
  remainingCents: number;
  /** Signed percent clamped to -999..999 for headline display. */
  percent: number;
  /** Non-negative fill percent clamped to 0..100 for visual progress tracks. */
  barPercent: number;
  isComplete: boolean;
  isAutoFromCashflow: boolean;
  hasIncomeConfigured: boolean;
}

export const DEFAULT_YEARLY_SAVINGS_GOAL: YearlySavingsGoal = {
  name: "Yearly Savings Goal",
  targetCents: 1_200_000, // $12,000.00 default integer cents until customized
  savedOverrideCents: null,
  scope: "all",
};

export const MIN_GOAL_CENTS = 100;
const MAX_GOAL_CENTS = 9_999_999_999;

const SHORT_MONTHS = [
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

export function formatYtdPeriodLabel(year: number, throughMonth: number): string {
  const m = Math.max(1, Math.min(12, Math.floor(throughMonth || 1)));
  if (m === 1) return `Jan ${year}`;
  return `Jan–${SHORT_MONTHS[m - 1]} ${year}`;
}

/** Safely normalizes raw JSON/object household goal state into integer cents. */
export function normalizeYearlySavingsGoal(raw: unknown): YearlySavingsGoal {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_YEARLY_SAVINGS_GOAL };
  }
  const obj = raw as Record<string, unknown>;
  const name =
    typeof obj.name === "string" && obj.name.trim().length > 0
      ? obj.name.trim().slice(0, 60)
      : DEFAULT_YEARLY_SAVINGS_GOAL.name;
  const parsedTarget = Number(obj.targetCents);
  const targetCents =
    Number.isSafeInteger(parsedTarget) &&
    parsedTarget >= MIN_GOAL_CENTS &&
    parsedTarget <= MAX_GOAL_CENTS
      ? parsedTarget
      : DEFAULT_YEARLY_SAVINGS_GOAL.targetCents;
  let savedOverrideCents: number | null = null;
  if (obj.savedOverrideCents !== null && obj.savedOverrideCents !== undefined) {
    const n = Number(obj.savedOverrideCents);
    if (Number.isSafeInteger(n) && n >= 0 && n <= MAX_GOAL_CENTS) {
      savedOverrideCents = n;
    }
  }
  const scope =
    typeof obj.scope === "string" && obj.scope.trim().length > 0
      ? obj.scope.trim()
      : "all";
  return { name, targetCents, savedOverrideCents, scope };
}

/**
 * Computes integer-cent yearly savings goal progress from year-to-date net
 * cashflow (`ytdIncome - ytdRecurringExpenses - ytdVariableSpent`), or uses
 * the user's explicit manual saved override when configured.
 */
export function computeYearlySavingsGoalProgress(
  config: YearlySavingsGoal,
  ytdNetSavingsCents: number,
  options: {
    year: number;
    throughMonth: number;
    hasIncomeConfigured?: boolean;
  },
): YearlySavingsGoalProgress {
  const targetCents = Math.max(MIN_GOAL_CENTS, config.targetCents);
  const throughMonth = Math.max(1, Math.min(12, Math.floor(options.throughMonth || 1)));
  const isAutoFromCashflow = config.savedOverrideCents === null;
  const savedCents = isAutoFromCashflow
    ? ytdNetSavingsCents
    : Math.max(0, config.savedOverrideCents ?? 0);

  const remainingCents = Math.max(0, targetCents - savedCents);
  const rawPct = Math.round((savedCents / targetCents) * 100);
  const percent = Math.max(-999, Math.min(rawPct, 999));
  const barPercent = Math.max(0, Math.min(rawPct, 100));

  return {
    name: config.name,
    scope: config.scope,
    year: options.year,
    throughMonth,
    periodLabel: formatYtdPeriodLabel(options.year, throughMonth),
    savedCents,
    targetCents,
    remainingCents,
    percent,
    barPercent,
    isComplete: savedCents >= targetCents,
    isAutoFromCashflow,
    hasIncomeConfigured: Boolean(options.hasIncomeConfigured),
  };
}
