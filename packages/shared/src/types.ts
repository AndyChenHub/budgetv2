export type TransactionSource = "apple_pay_shortcut" | "manual";
export type TransactionStatus = "inbox" | "logged" | "dismissed" | "deleted";

export interface Household {
  id: string;
  name: string;
  currencyCode: string;
  categories: string[];
  createdAt: string;
}

export interface Member {
  id: string;
  householdId: string;
  authUserId: string | null;
  displayName: string;
  /** Short member initials/code (e.g. "AQ", "AC"). */
  memberCode: string;
  /** Monthly category budget caps in integer cents (e.g. { GROCERIES: 40000 }). */
  categoryBudgets: Record<string, number>;
  avatarColor: string;
  isActive: boolean;
  createdAt: string;
}

export interface BudgetTransaction {
  id: string;
  householdId: string;
  memberId: string;
  source: TransactionSource;
  status: TransactionStatus;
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
