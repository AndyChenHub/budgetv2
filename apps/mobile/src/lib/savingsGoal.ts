export interface SavingsGoalConfig {
  name: string;
  targetCents: number;
  /** When null, progress automatically tracks unspent monthly budget (`max(0, budget - spent)`). */
  savedOverrideCents: number | null;
}

export interface SavingsGoalProgress {
  name: string;
  savedCents: number;
  targetCents: number;
  remainingCents: number;
  percent: number;
  isComplete: boolean;
  isAutoFromBudget: boolean;
}

export const DEFAULT_SAVINGS_GOAL: SavingsGoalConfig = {
  name: "Monthly Savings Goal",
  targetCents: 100_000, // $1,000.00 default integer cents until user customizes
  savedOverrideCents: null,
};

export const MIN_GOAL_CENTS = 100;
const MAX_GOAL_CENTS = 9_999_999_999;

export function getSavingsGoalStorageKey(
  isDemo: boolean,
  authUserId: string | null | undefined,
): string {
  const base = "budget_app_savings_goal_v1";
  if (isDemo || !authUserId) return base;
  return `${base}:${authUserId}`;
}

export function parseSavingsGoalJson(
  raw: string | null | undefined,
): SavingsGoalConfig | null {
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    const name =
      typeof obj.name === "string" && obj.name.trim().length > 0
        ? obj.name.trim().slice(0, 60)
        : DEFAULT_SAVINGS_GOAL.name;
    const targetCents = Number(obj.targetCents);
    if (
      !Number.isSafeInteger(targetCents) ||
      targetCents < MIN_GOAL_CENTS ||
      targetCents > MAX_GOAL_CENTS
    ) {
      return null;
    }
    let savedOverrideCents: number | null = null;
    if (obj.savedOverrideCents !== null && obj.savedOverrideCents !== undefined) {
      const n = Number(obj.savedOverrideCents);
      if (Number.isSafeInteger(n) && n >= 0 && n <= MAX_GOAL_CENTS) {
        savedOverrideCents = n;
      }
    }
    return { name, targetCents, savedOverrideCents };
  } catch {
    return null;
  }
}

/** Computes integer-cent savings goal progress without IEEE-754 money storage. */
export function computeSavingsGoalProgress(
  config: SavingsGoalConfig,
  monthlyBudgetCents: number,
  monthlySpentCents: number,
): SavingsGoalProgress {
  const targetCents = Math.max(MIN_GOAL_CENTS, config.targetCents);
  const isAutoFromBudget = config.savedOverrideCents === null;
  const savedCents = isAutoFromBudget
    ? monthlyBudgetCents > 0
      ? Math.max(0, monthlyBudgetCents - monthlySpentCents)
      : 0
    : Math.max(0, config.savedOverrideCents ?? 0);

  const remainingCents = Math.max(0, targetCents - savedCents);
  const rawPct = Math.round((savedCents / targetCents) * 100);
  const percent = Math.max(0, Math.min(rawPct, 999));

  return {
    name: config.name,
    savedCents,
    targetCents,
    remainingCents,
    percent,
    isComplete: savedCents >= targetCents,
    isAutoFromBudget,
  };
}
