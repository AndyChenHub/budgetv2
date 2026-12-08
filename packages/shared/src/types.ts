import type { SheetConfig } from "./schemas";

export type TransactionSource = "apple_pay_shortcut" | "manual" | "sheet_import";

export interface SheetPullSummary {
  tabsScanned: number;
  tabsSkipped: number;
  months: string[];
  inserted: number;
  restored: number;
  removed: number;
  activeImported: number;
  skippedAppTagged: number;
  warnings: string[];
}
export type TransactionStatus = "inbox" | "logged" | "dismissed" | "deleted";
export type SyncStatus = "not_synced" | "pending" | "processing" | "synced" | "failed";
export type OutboxOp = "insert" | "update" | "delete";

export interface Household {
  id: string;
  name: string;
  currencyCode: string;
  categories: string[];
  sheetConfig: SheetConfig;
  createdAt: string;
}

export interface Member {
  id: string;
  householdId: string;
  authUserId: string | null;
  displayName: string;
  /** Short suffix used to route monthly Google Sheet tabs (e.g. "AQ", "AC"). */
  sheetCode: string;
  /** Monthly category budget caps in integer cents (e.g. { GROCERIES: 40000 }). */
  categoryBudgets: Record<string, number>;
  avatarColor: string;
  isActive: boolean;
  createdAt: string;
}

export interface BudgetTransaction {
  id: string;
  sheetSeq: number;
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
  syncStatus: SyncStatus;
  syncError: string | null;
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
