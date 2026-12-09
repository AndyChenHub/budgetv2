import type { CategoryIconKey } from "./schemas";

export type TransactionSource =
  | "apple_pay_shortcut"
  | "manual"
  | "bank_statement";
export type TransactionStatus = "inbox" | "logged" | "dismissed" | "deleted";
export type BudgetScope = "personal" | "together";
export type RecurringItemKind = "expense" | "income";
/** `"all"`, `"together"`, or an active member UUID. */
export type YearlyGoalScope = string;

export interface YearlySavingsGoal {
  name: string;
  targetCents: number;
  /** When null, automatically tracks year-to-date net savings (income minus recurring & variable spend). */
  savedOverrideCents: number | null;
  scope: YearlyGoalScope;
}

export interface RecurringItem {
  id: string;
  householdId: string;
  memberId: string;
  kind: RecurringItemKind;
  budgetScope: BudgetScope;
  name: string;
  categoryType: string | null;
  amountCents: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CategoryStyle {
  /** Uppercase #RRGGBB accent hex chosen for light-surface badges and charts. */
  color?: string;
  /** Validated Ionicons outline icon name from CATEGORY_ICON_KEYS. */
  icon?: CategoryIconKey;
}

export interface Household {
  id: string;
  name: string;
  currencyCode: string;
  categories: string[];
  /** Optional household-synced colour and icon overrides keyed by uppercase category name. */
  categoryStyles?: Record<string, CategoryStyle>;
  /** Monthly category budget caps (integer cents) for the shared Together bucket. */
  sharedCategoryBudgets: Record<string, number>;
  /** Synced customizable yearly savings goal (integer cents). */
  yearlySavingsGoal: YearlySavingsGoal;
  createdAt: string;
}

export interface Member {
  id: string;
  householdId: string;
  authUserId: string | null;
  displayName: string;
  /** Short member initials/code (e.g. "AQ", "AC"). */
  memberCode: string;
  /** Personal monthly category budget caps in integer cents (e.g. { GROCERIES: 40000 }). */
  categoryBudgets: Record<string, number>;
  avatarColor: string;
  isActive: boolean;
  /** Timestamp when this member completed (or dismissed) the one-time setup wizard. */
  setupCompletedAt?: string | null;
  createdAt: string;
}

export interface BudgetTransaction {
  id: string;
  householdId: string;
  memberId: string;
  source: TransactionSource;
  status: TransactionStatus;
  budgetScope: BudgetScope;
  txDate: string; // YYYY-MM-DD
  occurredAt: string; // ISO-8601
  merchantRaw: string | null;
  description: string;
  categoryType: string | null;
  amountCents: number;
  cardLabel: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export class OptimisticConcurrencyError extends Error {
  readonly code = "CONFLICT" as const;
  readonly latest: BudgetTransaction | null;

  constructor(message: string, latest: BudgetTransaction | null = null) {
    super(message);
    this.name = "OptimisticConcurrencyError";
    this.latest = latest;
  }
}
