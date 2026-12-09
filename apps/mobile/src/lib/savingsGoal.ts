import type { YearlySavingsGoal } from "@budget-app/shared";

export type SavingsGoalConfig = YearlySavingsGoal;

export interface YearlySavingsGoalProgress {
  name: string;
  /** Yearly savings goal is strictly joint across the full household (`"all"`). */
  scope: "all";
  year: number;
  throughMonth: number;
  periodLabel: string;
  /** Non-negative progress toward the goal (0 when awaiting income setup or net deficit). */
  savedCents: number;
  /** Raw signed YTD net cashflow in auto mode (or manual saved override). */
  netCents: number;
  /** Positive deficit magnitude when income is configured yet spending exceeds income. */
  deficitCents: number;
  targetCents: number;
  remainingCents: number;
  /** Display percentage clamped to 0..999 (never shows confusing negative progress). */
  percent: number;
  /** Visual progress track fill clamped to 0..100. */
  barPercent: number;
  isComplete: boolean;
  isAutoFromCashflow: boolean;
  hasIncomeConfigured: boolean;
  /** True in auto mode when no recurring monthly income has been entered yet. */
  needsIncomeSetup: boolean;
}

export const DEFAULT_YEARLY_SAVINGS_GOAL: YearlySavingsGoal = {
  name: "Joint Yearly Savings Goal",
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

/** Safely normalizes raw household yearly goal JSON into joint integer-cent state. */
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
  return { name, targetCents, savedOverrideCents, scope: "all" };
}

/**
 * Computes integer-cent joint yearly savings goal progress from household
 * year-to-date net cashflow (`ytdIncome - ytdRecurringExpenses - ytdVariableSpent`),
 * or uses the manual saved override when set. Avoids misleading negative percentages
 * when recurring monthly income has not been configured yet or cashflow is in deficit.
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
  const hasIncomeConfigured = Boolean(options.hasIncomeConfigured);
  const needsIncomeSetup = isAutoFromCashflow && !hasIncomeConfigured;

  const netCents = isAutoFromCashflow
    ? ytdNetSavingsCents
    : Math.max(0, config.savedOverrideCents ?? 0);
  const savedCents = needsIncomeSetup ? 0 : Math.max(0, netCents);
  const deficitCents = !needsIncomeSetup && netCents < 0 ? Math.abs(netCents) : 0;

  const remainingCents = Math.max(0, targetCents - savedCents);
  const rawPct = Math.round((savedCents / targetCents) * 100);
  const percent = Math.max(0, Math.min(rawPct, 999));
  const barPercent = Math.max(0, Math.min(rawPct, 100));

  return {
    name: config.name,
    scope: "all",
    year: options.year,
    throughMonth,
    periodLabel: formatYtdPeriodLabel(options.year, throughMonth),
    savedCents,
    netCents,
    deficitCents,
    targetCents,
    remainingCents,
    percent,
    barPercent,
    isComplete: savedCents >= targetCents,
    isAutoFromCashflow,
    hasIncomeConfigured,
    needsIncomeSetup,
  };
}
