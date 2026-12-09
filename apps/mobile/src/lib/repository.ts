import {
  DEFAULT_CATEGORIES,
  MAX_BANK_STATEMENT_BATCH_SIZE,
  MAX_HOUSEHOLD_CATEGORIES,
  OptimisticConcurrencyError,
  PROTECTED_CATEGORY,
  addCategorySchema,
  approveInboxTxSchema,
  createManualTxSchema,
  deleteCategorySchema,
  deleteRecurringItemSchema,
  deleteTxSchema,
  dismissInboxTxSchema,
  editLoggedTxSchema,
  importBankStatementSchema,
  normalizeMerchant,
  renameCategorySchema,
  reorderCategoriesSchema,
  setCategoryBudgetSchema,
  setCategoryStyleSchema,
  setSharedCategoryBudgetSchema,
  setYearlySavingsGoalSchema,
  upsertRecurringItemSchema,
  type AddCategoryInput,
  type ApproveInboxTxInput,
  type BudgetScope,
  type BudgetTransaction,
  type CategoryIconKey,
  type CategoryStyle,
  type CreateManualTxInput,
  type DeleteCategoryInput,
  type DeleteRecurringItemInput,
  type DeleteTxInput,
  type DismissInboxTxInput,
  type EditLoggedTxInput,
  type Household,
  type ImportBankStatementInput,
  type Member,
  type RecurringItem,
  type RenameCategoryInput,
  type ReorderCategoriesInput,
  type SetCategoryBudgetInput,
  type SetCategoryStyleInput,
  type SetSharedCategoryBudgetInput,
  type SetYearlySavingsGoalInput,
  type TransactionSource,
  type UpsertRecurringItemInput,
} from "@budget-app/shared";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isValidCategoryIcon } from "./categories";
import { generateUuid, getLocalTodayIso } from "./id";
import {
  DEFAULT_YEARLY_SAVINGS_GOAL,
  normalizeYearlySavingsGoal,
} from "./savingsGoal";
import { chunkStatementImportItems } from "./statementImport";
import { isValidSha256Hex } from "./walletConnect";
import { COLORS } from "../tokens";

export interface RotateIngestTokenResult {
  memberId: string;
  rotatedAt: string;
}

export interface ImportBankStatementResult {
  insertedCount: number;
  duplicateCount: number;
  transactions: BudgetTransaction[];
}

export interface BudgetRepository {
  readonly mode: "demo" | "supabase";
  getHousehold(): Promise<Household | null>;
  listMembers(): Promise<Member[]>;
  listTransactions(): Promise<BudgetTransaction[]>;
  listRecurringItems(): Promise<RecurringItem[]>;
  createManualTx(input: CreateManualTxInput): Promise<BudgetTransaction>;
  importBankStatement(
    input: ImportBankStatementInput,
  ): Promise<ImportBankStatementResult>;
  approveInboxTx(input: ApproveInboxTxInput): Promise<BudgetTransaction>;
  dismissInboxTx(input: DismissInboxTxInput): Promise<BudgetTransaction>;
  editLoggedTx(input: EditLoggedTxInput): Promise<BudgetTransaction>;
  deleteTx(input: DeleteTxInput): Promise<BudgetTransaction>;
  setCategoryBudget(input: SetCategoryBudgetInput): Promise<Member>;
  setSharedCategoryBudget(input: SetSharedCategoryBudgetInput): Promise<Household>;
  addCategory(input: AddCategoryInput): Promise<Household>;
  renameCategory(input: RenameCategoryInput): Promise<Household>;
  reorderCategories(input: ReorderCategoriesInput): Promise<Household>;
  setCategoryStyle(input: SetCategoryStyleInput): Promise<Household>;
  deleteCategory(input: DeleteCategoryInput): Promise<Household>;
  setYearlySavingsGoal(input: SetYearlySavingsGoalInput): Promise<Household>;
  upsertRecurringItem(
    input: UpsertRecurringItemInput,
    actorMemberId?: string,
  ): Promise<RecurringItem>;
  deleteRecurringItem(input: DeleteRecurringItemInput): Promise<void>;
  completeMySetup(actorMemberId?: string): Promise<Member>;
  rotateMyIngestToken(tokenHash: string): Promise<RotateIngestTokenResult>;
  subscribe(onChange: () => void): () => void;
  simulateApplePayTap?(memberId: string): Promise<BudgetTransaction>;
}

interface RpcRow {
  id: string;
  household_id: string;
  member_id: string;
  source: string;
  status: "inbox" | "logged" | "dismissed" | "deleted";
  budget_scope?: string | null;
  tx_date: string;
  occurred_at: string;
  merchant_raw: string | null;
  description: string;
  category_type: string | null;
  amount_cents: number | string;
  card_label: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

function normalizeBudgetScope(raw: unknown): BudgetScope {
  return raw === "together" ? "together" : "personal";
}

function mapHouseholdRow(data: Record<string, unknown>): Household {
  const rawCats = Array.isArray(data.categories)
    ? (data.categories as unknown[])
        .map((c) => (typeof c === "string" ? c.trim() : ""))
        .filter((c) => c.length > 0)
    : [...DEFAULT_CATEGORIES];
  return {
    id: String(data.id),
    name: String(data.name),
    currencyCode: String(data.currency_code),
    categories: rawCats.length > 0 ? rawCats : [...DEFAULT_CATEGORIES],
    categoryStyles: normalizeCategoryStyles(data.category_styles),
    sharedCategoryBudgets: normalizeBudgets(data.shared_category_budgets),
    yearlySavingsGoal: normalizeYearlySavingsGoal(data.yearly_savings_goal),
    createdAt: String(data.created_at),
  };
}

function parseSafeAmountCents(raw: unknown, context: string): number {
  if (
    raw === null ||
    raw === undefined ||
    typeof raw === "boolean" ||
    (typeof raw === "string" && raw.trim().length === 0)
  ) {
    throw new Error(`Invalid ${context} amount_cents: expected a safe integer.`);
  }
  const num = Number(raw);
  if (!Number.isSafeInteger(num)) {
    throw new Error(`Invalid ${context} amount_cents: expected a safe integer.`);
  }
  return num;
}

function mapRecurringRow(row: Record<string, unknown>): RecurringItem {
  return {
    id: String(row.id),
    householdId: String(row.household_id),
    memberId: String(row.member_id),
    kind: row.kind === "income" ? "income" : "expense",
    budgetScope: normalizeBudgetScope(row.budget_scope),
    name: String(row.name),
    categoryType:
      typeof row.category_type === "string" && row.category_type.trim().length > 0
        ? row.category_type.trim()
        : null,
    amountCents: parseSafeAmountCents(row.amount_cents, "recurring item"),
    isActive: row.is_active !== false,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function normalizeBudgets(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, number> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const num = Number(val);
    if (Number.isSafeInteger(num) && num >= 0) {
      result[key] = num;
    }
  }
  return result;
}

const CATEGORY_HEX_RE = /^#[0-9A-Fa-f]{6}$/;

function normalizeCategoryStyles(raw: unknown): Record<string, CategoryStyle> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, CategoryStyle> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const upper = key.trim().toUpperCase();
    if (!upper || !val || typeof val !== "object" || Array.isArray(val)) {
      continue;
    }
    const rec = val as Record<string, unknown>;
    const entry: CategoryStyle = {};
    if (typeof rec.color === "string" && CATEGORY_HEX_RE.test(rec.color.trim())) {
      entry.color = rec.color.trim().toUpperCase();
    }
    if (typeof rec.icon === "string") {
      const trimmedIcon = rec.icon.trim();
      if (isValidCategoryIcon(trimmedIcon)) {
        entry.icon = trimmedIcon;
      }
    }
    if (entry.color || entry.icon) {
      result[upper] = entry;
    }
  }
  return result;
}

function mergeCategoryStyleEntry(
  existing: CategoryStyle | undefined,
  color?: string | null,
  icon?: CategoryIconKey | null,
): CategoryStyle | null {
  const next: CategoryStyle = existing ? { ...existing } : {};
  if (typeof color === "string" && color.length > 0) {
    next.color = color;
  }
  if (icon) {
    next.icon = icon;
  }
  return next.color || next.icon ? next : null;
}

function cloneCategoryStyles(
  styles?: Record<string, CategoryStyle>,
): Record<string, CategoryStyle> {
  if (!styles) return {};
  const copy: Record<string, CategoryStyle> = {};
  for (const [key, value] of Object.entries(styles)) {
    copy[key] = { ...value };
  }
  return copy;
}

function mapMemberRow(m: Record<string, unknown>): Member {
  return {
    id: String(m.id),
    householdId: String(m.household_id),
    authUserId: (m.auth_user_id as string | null) ?? null,
    displayName: String(m.display_name),
    memberCode: typeof m.sheet_code === "string" ? m.sheet_code : "",
    categoryBudgets: normalizeBudgets(m.category_budgets),
    avatarColor: String(m.avatar_color),
    isActive: Boolean(m.is_active),
    setupCompletedAt:
      typeof m.setup_completed_at === "string" ? m.setup_completed_at : null,
    createdAt: String(m.created_at),
  };
}

function normalizeSource(raw: string): TransactionSource {
  if (raw === "apple_pay_shortcut") return "apple_pay_shortcut";
  if (raw === "bank_statement") return "bank_statement";
  return "manual";
}

function mapTransactionRow(row: RpcRow): BudgetTransaction {
  return {
    id: row.id,
    householdId: row.household_id,
    memberId: row.member_id,
    source: normalizeSource(row.source),
    status: row.status,
    budgetScope: normalizeBudgetScope(row.budget_scope),
    txDate: row.tx_date,
    occurredAt: row.occurred_at,
    merchantRaw: row.merchant_raw,
    description: row.description,
    categoryType: row.category_type,
    amountCents: parseSafeAmountCents(row.amount_cents, "transaction"),
    cardLabel: row.card_label,
    version: Number(row.version),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function handleVersionedRpcOutcome(
  data: unknown,
  actionLabel: string,
): BudgetTransaction {
  const res = data as {
    outcome?: "ok" | "conflict" | "not_found";
    transaction?: RpcRow | null;
  };
  if (res.outcome === "conflict") {
    throw new OptimisticConcurrencyError(
      `Someone else updated this transaction before your ${actionLabel}. Review the latest version and try again.`,
      res.transaction ? mapTransactionRow(res.transaction) : null,
    );
  }
  if (res.outcome === "not_found" || !res.transaction) {
    throw new Error(`Transaction not found during ${actionLabel}`);
  }
  return mapTransactionRow(res.transaction);
}

const DEFAULT_TRANSACTION_PAGE_SIZE = 500;
const MAX_TRANSACTION_PAGES = 20;

export class SupabaseBudgetRepository implements BudgetRepository {
  readonly mode = "supabase" as const;

  constructor(
    private readonly client: SupabaseClient,
    private readonly householdId: string,
    private readonly pageSize = DEFAULT_TRANSACTION_PAGE_SIZE,
  ) {}

  async getHousehold(): Promise<Household | null> {
    const { data, error } = await this.client
      .from("households")
      .select(
        "id, name, currency_code, categories, category_styles, shared_category_budgets, yearly_savings_goal, created_at",
      )
      .eq("id", this.householdId)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to load household: ${error.message}`);
    }
    if (!data) {
      return null;
    }
    return mapHouseholdRow(data as Record<string, unknown>);
  }

  async listRecurringItems(): Promise<RecurringItem[]> {
    const { data, error } = await this.client
      .from("recurring_items")
      .select(
        "id, household_id, member_id, kind, budget_scope, name, category_type, amount_cents, is_active, created_at, updated_at",
      )
      .eq("household_id", this.householdId)
      .order("created_at", { ascending: true });

    if (error) {
      throw new Error(`Failed to load recurring items: ${error.message}`);
    }
    return ((data ?? []) as Array<Record<string, unknown>>).map(mapRecurringRow);
  }

  async listMembers(): Promise<Member[]> {
    const { data, error } = await this.client
      .from("members_public")
      .select(
        "id, household_id, auth_user_id, display_name, sheet_code, category_budgets, avatar_color, is_active, setup_completed_at, created_at",
      )
      .eq("household_id", this.householdId)
      .eq("is_active", true)
      .order("created_at", { ascending: true });

    if (error) {
      throw new Error(`Failed to load members: ${error.message}`);
    }
    return ((data ?? []) as Array<Record<string, unknown>>).map(mapMemberRow);
  }

  async listTransactions(): Promise<BudgetTransaction[]> {
    const size = Math.max(1, this.pageSize);
    const seen = new Map<string, BudgetTransaction>();
    let reachedPageLimit = true;

    for (let page = 0; page < MAX_TRANSACTION_PAGES; page += 1) {
      const from = page * size;
      const to = from + size - 1;
      const { data, error } = await this.client
        .from("transactions")
        .select(
          "id, household_id, member_id, source, status, budget_scope, tx_date, occurred_at, merchant_raw, description, category_type, amount_cents, card_label, version, created_at, updated_at",
        )
        .eq("household_id", this.householdId)
        .in("status", ["inbox", "logged"])
        .order("tx_date", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to);

      if (error) {
        throw new Error(`Failed to load transactions: ${error.message}`);
      }
      const rows = (data ?? []) as RpcRow[];
      for (const row of rows) {
        if (!seen.has(row.id)) {
          seen.set(row.id, mapTransactionRow(row));
        }
      }
      if (rows.length < size) {
        reachedPageLimit = false;
        break;
      }
    }

    if (reachedPageLimit) {
      console.warn(
        `[BudgetRepository] listTransactions reached MAX_TRANSACTION_PAGES (${MAX_TRANSACTION_PAGES} x ${size}); older rows may be truncated.`,
      );
    }

    return Array.from(seen.values());
  }

  async createManualTx(input: CreateManualTxInput): Promise<BudgetTransaction> {
    const parsed = createManualTxSchema.parse(input);
    const { data, error } = await this.client.rpc("create_manual_tx", {
      p_household_id: parsed.householdId,
      p_member_id: parsed.memberId,
      p_status: parsed.status,
      p_tx_date: parsed.txDate,
      p_description: parsed.description,
      p_category_type: parsed.categoryType,
      p_amount_cents: parsed.amountCents,
      p_card_label: parsed.cardLabel ?? null,
      p_client_mutation_id: parsed.clientMutationId,
      p_budget_scope: parsed.budgetScope,
    });
    if (error) throw new Error(error.message);
    return mapTransactionRow((data as { transaction: RpcRow }).transaction);
  }

  async approveInboxTx(input: ApproveInboxTxInput): Promise<BudgetTransaction> {
    const parsed = approveInboxTxSchema.parse(input);
    const { data, error } = await this.client.rpc("approve_inbox_tx", {
      p_transaction_id: parsed.transactionId,
      p_expected_version: parsed.expectedVersion,
      p_tx_date: parsed.txDate,
      p_description: parsed.description,
      p_category_type: parsed.categoryType,
      p_amount_cents: parsed.amountCents,
      p_idempotency_key: parsed.idempotencyKey,
      p_budget_scope: parsed.budgetScope,
    });
    if (error) throw new Error(error.message);
    return handleVersionedRpcOutcome(data, "approval");
  }

  async dismissInboxTx(input: DismissInboxTxInput): Promise<BudgetTransaction> {
    const parsed = dismissInboxTxSchema.parse(input);
    const { data, error } = await this.client.rpc("dismiss_inbox_tx", {
      p_transaction_id: parsed.transactionId,
      p_expected_version: parsed.expectedVersion,
      p_idempotency_key: parsed.idempotencyKey,
    });
    if (error) throw new Error(error.message);
    return handleVersionedRpcOutcome(data, "dismissal");
  }

  async editLoggedTx(input: EditLoggedTxInput): Promise<BudgetTransaction> {
    const parsed = editLoggedTxSchema.parse(input);
    const { data, error } = await this.client.rpc("edit_logged_tx", {
      p_transaction_id: parsed.transactionId,
      p_expected_version: parsed.expectedVersion,
      p_tx_date: parsed.txDate,
      p_description: parsed.description,
      p_category_type: parsed.categoryType,
      p_amount_cents: parsed.amountCents,
      p_idempotency_key: parsed.idempotencyKey,
      p_budget_scope: parsed.budgetScope ?? null,
    });
    if (error) throw new Error(error.message);
    return handleVersionedRpcOutcome(data, "edit");
  }

  async deleteTx(input: DeleteTxInput): Promise<BudgetTransaction> {
    const parsed = deleteTxSchema.parse(input);
    const { data, error } = await this.client.rpc("delete_tx", {
      p_transaction_id: parsed.transactionId,
      p_expected_version: parsed.expectedVersion,
      p_idempotency_key: parsed.idempotencyKey,
    });
    if (error) throw new Error(error.message);
    return handleVersionedRpcOutcome(data, "delete");
  }

  async setCategoryBudget(input: SetCategoryBudgetInput): Promise<Member> {
    const parsed = setCategoryBudgetSchema.parse(input);
    const { data, error } = await this.client.rpc("set_member_category_budget", {
      p_member_id: parsed.memberId,
      p_category_type: parsed.categoryType,
      p_budget_cents: parsed.budgetCents,
    });
    if (error || !data) {
      throw new Error(error?.message ?? "Failed to update category budget");
    }
    return mapMemberRow(data as Record<string, unknown>);
  }

  async setSharedCategoryBudget(
    input: SetSharedCategoryBudgetInput,
  ): Promise<Household> {
    const parsed = setSharedCategoryBudgetSchema.parse(input);
    const { data, error } = await this.client.rpc("set_shared_category_budget", {
      p_household_id: parsed.householdId,
      p_category_type: parsed.categoryType,
      p_budget_cents: parsed.budgetCents,
    });
    if (error || !data) {
      throw new Error(error?.message ?? "Failed to update Together budget");
    }
    return mapHouseholdRow(data as Record<string, unknown>);
  }

  async addCategory(input: AddCategoryInput): Promise<Household> {
    const parsed = addCategorySchema.parse(input);
    const { data, error } = await this.client.rpc("add_household_category", {
      p_household_id: parsed.householdId,
      p_name: parsed.name,
      p_color: parsed.color ?? null,
      p_icon: parsed.icon ?? null,
    });
    if (error || !data) {
      throw new Error(error?.message ?? "Failed to add category");
    }
    return mapHouseholdRow(data as Record<string, unknown>);
  }

  async renameCategory(input: RenameCategoryInput): Promise<Household> {
    const parsed = renameCategorySchema.parse(input);
    const { data, error } = await this.client.rpc("rename_household_category", {
      p_household_id: parsed.householdId,
      p_old_name: parsed.oldName,
      p_new_name: parsed.newName,
      p_color: parsed.color ?? null,
      p_icon: parsed.icon ?? null,
    });
    if (error || !data) {
      throw new Error(error?.message ?? "Failed to rename category");
    }
    return mapHouseholdRow(data as Record<string, unknown>);
  }

  async reorderCategories(input: ReorderCategoriesInput): Promise<Household> {
    const parsed = reorderCategoriesSchema.parse(input);
    const { data, error } = await this.client.rpc(
      "reorder_household_categories",
      {
        p_household_id: parsed.householdId,
        p_categories: parsed.categories,
      },
    );
    if (error || !data) {
      throw new Error(error?.message ?? "Failed to reorder categories");
    }
    return mapHouseholdRow(data as Record<string, unknown>);
  }

  async setCategoryStyle(input: SetCategoryStyleInput): Promise<Household> {
    const parsed = setCategoryStyleSchema.parse(input);
    const { data, error } = await this.client.rpc("set_category_style", {
      p_household_id: parsed.householdId,
      p_category_type: parsed.categoryType,
      p_color: parsed.color ?? null,
      p_icon: parsed.icon ?? null,
    });
    if (error || !data) {
      throw new Error(error?.message ?? "Failed to update category style");
    }
    return mapHouseholdRow(data as Record<string, unknown>);
  }

  async deleteCategory(input: DeleteCategoryInput): Promise<Household> {
    const parsed = deleteCategorySchema.parse(input);
    const { data, error } = await this.client.rpc("delete_household_category", {
      p_household_id: parsed.householdId,
      p_name: parsed.name,
    });
    if (error || !data) {
      throw new Error(error?.message ?? "Failed to delete category");
    }
    return mapHouseholdRow(data as Record<string, unknown>);
  }

  async setYearlySavingsGoal(
    input: SetYearlySavingsGoalInput,
  ): Promise<Household> {
    const parsed = setYearlySavingsGoalSchema.parse(input);
    const { data, error } = await this.client.rpc("set_yearly_savings_goal", {
      p_household_id: parsed.householdId,
      p_name: parsed.name,
      p_target_cents: parsed.targetCents,
      p_saved_override_cents: parsed.savedOverrideCents,
      p_scope: "all",
    });
    if (error || !data) {
      throw new Error(error?.message ?? "Failed to update yearly savings goal");
    }
    return mapHouseholdRow(data as Record<string, unknown>);
  }

  async upsertRecurringItem(
    input: UpsertRecurringItemInput,
  ): Promise<RecurringItem> {
    const parsed = upsertRecurringItemSchema.parse(input);
    const { data, error } = await this.client.rpc("upsert_recurring_item", {
      p_household_id: parsed.householdId,
      p_id: parsed.id,
      p_kind: parsed.kind,
      p_budget_scope: parsed.budgetScope,
      p_name: parsed.name,
      p_category_type: parsed.categoryType,
      p_amount_cents: parsed.amountCents,
      p_is_active: parsed.isActive,
    });
    if (error || !data) {
      throw new Error(error?.message ?? "Failed to save recurring item");
    }
    return mapRecurringRow(data as Record<string, unknown>);
  }

  async deleteRecurringItem(input: DeleteRecurringItemInput): Promise<void> {
    const parsed = deleteRecurringItemSchema.parse(input);
    const { error } = await this.client.rpc("delete_recurring_item", {
      p_item_id: parsed.itemId,
    });
    if (error) {
      throw new Error(error.message);
    }
  }

  async completeMySetup(): Promise<Member> {
    const { data, error } = await this.client.rpc("complete_my_setup");
    if (error || !data) {
      throw new Error(error?.message ?? "Failed to complete setup");
    }
    return mapMemberRow(data as Record<string, unknown>);
  }

  async rotateMyIngestToken(tokenHash: string): Promise<RotateIngestTokenResult> {
    const clean = tokenHash.trim().toLowerCase();
    if (!isValidSha256Hex(clean)) {
      throw new Error("Invalid SHA-256 ingest token hash");
    }
    const { data, error } = await this.client.rpc("rotate_my_ingest_token", {
      p_token_hash: clean,
    });
    if (error || !data) {
      throw new Error(
        error?.message ?? "Could not rotate personal Apple Pay ingest token",
      );
    }
    const row = data as Record<string, unknown>;
    return {
      memberId: String(row.member_id ?? ""),
      rotatedAt:
        typeof row.rotated_at === "string"
          ? row.rotated_at
          : new Date().toISOString(),
    };
  }

  async importBankStatement(
    input: ImportBankStatementInput,
  ): Promise<ImportBankStatementResult> {
    const parsed = importBankStatementSchema.parse(input);
    const ordered = [
      ...parsed.items.filter((i) => i.skipInsert),
      ...parsed.items.filter((i) => !i.skipInsert),
    ];
    // Send the entire import in one atomic RPC whenever within the 2,000-row / 4,000-entry limit.
    const batches =
      ordered.length <= MAX_BANK_STATEMENT_BATCH_SIZE * 2
        ? [ordered]
        : chunkStatementImportItems(ordered, MAX_BANK_STATEMENT_BATCH_SIZE);
    let insertedCount = 0;
    let duplicateCount = 0;
    const inserted: BudgetTransaction[] = [];

    for (const batch of batches) {
      const payload = batch.map((item) => ({
        tx_date: item.txDate,
        description: item.description,
        merchant_raw: item.merchantRaw ?? null,
        amount_cents: item.amountCents,
        card_label: item.cardLabel ?? null,
        ingest_dedupe_key: item.ingestDedupeKey,
        ...(item.skipInsert ? { skip_insert: true } : {}),
      }));
      const { data, error } = await this.client.rpc(
        "import_bank_statement_txs",
        {
          p_household_id: parsed.householdId,
          p_items: payload,
        },
      );
      if (error) {
        throw new Error(`import_bank_statement_txs failed: ${error.message}`);
      }
      const res = data as {
        insertedCount?: number;
        duplicateCount?: number;
        transactions?: RpcRow[];
      } | null;
      const batchRows = Array.isArray(res?.transactions)
        ? res.transactions.map(mapTransactionRow)
        : [];
      inserted.push(...batchRows);
      insertedCount +=
        typeof res?.insertedCount === "number"
          ? res.insertedCount
          : batchRows.length;
      duplicateCount +=
        typeof res?.duplicateCount === "number" ? res.duplicateCount : 0;
    }

    return { insertedCount, duplicateCount, transactions: inserted };
  }

  subscribe(onChange: () => void): () => void {
    const channel = this.client
      .channel(`household:${this.householdId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "transactions",
          filter: `household_id=eq.${this.householdId}`,
        },
        onChange,
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "households",
          filter: `id=eq.${this.householdId}`,
        },
        onChange,
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "recurring_items",
          filter: `household_id=eq.${this.householdId}`,
        },
        onChange,
      )
      .subscribe();

    return () => {
      void this.client.removeChannel(channel);
    };
  }
}

const DEMO_SAMPLE_MERCHANTS = [
  { merchant: "Corner Coffee", cents: 550, card: "Visa" },
  { merchant: "Local Supermarket", cents: 3240, card: "Everyday" },
  { merchant: "Transit Tap", cents: 480, card: "Express Transit" },
  { merchant: "Fuel Station", cents: 5400, card: "Visa" },
  { merchant: "City Bakery", cents: 1450, card: "Everyday" },
];

function shiftMonthPrefix(baseMonthPrefix: string, deltaMonths: number): string {
  const [yStr, mStr] = baseMonthPrefix.split("-");
  const dt = new Date(Date.UTC(Number(yStr), Number(mStr) - 1 + deltaMonths, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

export class DemoBudgetRepository implements BudgetRepository {
  readonly mode = "demo" as const;

  private household: Household = {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Household Budget",
    currencyCode: "AUD",
    categories: [...DEFAULT_CATEGORIES],
    categoryStyles: {},
    sharedCategoryBudgets: {
      GROCERIES: 50000,
      "DINING OUT": 25000,
    },
    yearlySavingsGoal: { ...DEFAULT_YEARLY_SAVINGS_GOAL },
    createdAt: "2026-12-01T00:00:00Z",
  };

  private recurringItems: RecurringItem[] = [
    {
      id: "00000000-0000-4000-8000-000000003001",
      householdId: "00000000-0000-4000-8000-000000000001",
      memberId: "00000000-0000-4000-8000-000000000011",
      kind: "income",
      budgetScope: "personal",
      name: "Monthly Salary",
      categoryType: null,
      amountCents: 600000,
      isActive: true,
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
    },
    {
      id: "00000000-0000-4000-8000-000000003002",
      householdId: "00000000-0000-4000-8000-000000000001",
      memberId: "00000000-0000-4000-8000-000000000010",
      kind: "expense",
      budgetScope: "together",
      name: "Rent",
      categoryType: null,
      amountCents: 220000,
      isActive: true,
      createdAt: "2026-12-01T00:01:00Z",
      updatedAt: "2026-12-01T00:01:00Z",
    },
    {
      id: "00000000-0000-4000-8000-000000003003",
      householdId: "00000000-0000-4000-8000-000000000001",
      memberId: "00000000-0000-4000-8000-000000000011",
      kind: "expense",
      budgetScope: "personal",
      name: "Phone Plan",
      categoryType: null,
      amountCents: 5500,
      isActive: true,
      createdAt: "2026-12-01T00:02:00Z",
      updatedAt: "2026-12-01T00:02:00Z",
    },
  ];

  private members: Member[] = [
    {
      id: "00000000-0000-4000-8000-000000000010",
      householdId: "00000000-0000-4000-8000-000000000001",
      authUserId: null,
      displayName: "Annie",
      memberCode: "AQ",
      categoryBudgets: {
        SHOPPING: 20000,
        GROCERIES: 30000,
        "DINING OUT": 25000,
        ENTERTAINMENT: 10000,
        TRAVEL: 10000,
        "PERSONAL CARE": 10000,
        AUTO: 10000,
        UNCATEGORISED: 10000,
      },
      avatarColor: COLORS.primary,
      isActive: true,
      setupCompletedAt: "2026-12-01T00:00:00Z",
      createdAt: "2026-12-01T00:00:00Z",
    },
    {
      id: "00000000-0000-4000-8000-000000000011",
      householdId: "00000000-0000-4000-8000-000000000001",
      authUserId: null,
      displayName: "Andrew",
      memberCode: "AC",
      categoryBudgets: {
        SHOPPING: 10000,
        GROCERIES: 30000,
        "DINING OUT": 25000,
        ENTERTAINMENT: 20000,
        TRAVEL: 10000,
        "PERSONAL CARE": 5000,
        AUTO: 15000,
        UNCATEGORISED: 5000,
      },
      avatarColor: COLORS.success,
      isActive: true,
      setupCompletedAt: "2026-12-01T00:00:00Z",
      createdAt: "2026-12-01T00:01:00Z",
    },
  ];

  private txs: Map<string, BudgetTransaction>;
  private clientMutationIndex = new Map<string, string>();
  private idempotencyIndex = new Map<
    string,
    { txId: string; action: "approve" | "dismiss" | "edit" | "delete" }
  >();
  private sampleCursor = 0;

  constructor() {
    const today = getLocalTodayIso();
    const monthPrefix = today.slice(0, 7);
    const m1 = shiftMonthPrefix(monthPrefix, -1);
    const m2 = shiftMonthPrefix(monthPrefix, -2);
    const m3 = shiftMonthPrefix(monthPrefix, -3);
    const m4 = shiftMonthPrefix(monthPrefix, -4);
    const m13 = shiftMonthPrefix(monthPrefix, -13);
    const annieId = this.members[0]!.id;
    const andrewId = this.members[1]!.id;
    const makeHistoryRow = (
      idx: number,
      memberId: string,
      mp: string,
      day: string,
      description: string,
      categoryType: string,
      amountCents: number,
    ): BudgetTransaction => ({
      id: `00000000-0000-4000-8000-0000000020${String(idx).padStart(2, "0")}`,
      householdId: this.household.id,
      memberId,
      source: "manual",
      status: "logged",
      budgetScope: "personal",
      txDate: `${mp}-${day}`,
      occurredAt: `${mp}-${day}T00:00:00Z`,
      merchantRaw: null,
      description,
      categoryType,
      amountCents,
      cardLabel: null,
      version: 1,
      createdAt: `${mp}-${day}T00:00:00Z`,
      updatedAt: `${mp}-${day}T00:00:00Z`,
    });

    const seed: Array<Omit<BudgetTransaction, "budgetScope">> = [
      {
        id: "00000000-0000-4000-8000-000000001001",
        householdId: this.household.id,
        memberId: annieId,
        source: "apple_pay_shortcut",
        status: "inbox",
        txDate: today,
        occurredAt: new Date().toISOString(),
        merchantRaw: "SAMPLE GROCER METRO",
        description: "SAMPLE GROCER METRO",
        categoryType: null,
        amountCents: 4250,
        cardLabel: "Everyday Card",
        version: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: "00000000-0000-4000-8000-000000001006",
        householdId: this.household.id,
        memberId: annieId,
        source: "apple_pay_shortcut",
        status: "inbox",
        txDate: today,
        occurredAt: new Date(Date.now() - 600_000).toISOString(),
        merchantRaw: "NEIGHBOURHOOD BAKERY",
        description: "NEIGHBOURHOOD BAKERY",
        categoryType: null,
        amountCents: 1280,
        cardLabel: "Everyday Card",
        version: 1,
        createdAt: new Date(Date.now() - 600_000).toISOString(),
        updatedAt: new Date(Date.now() - 600_000).toISOString(),
      },
      {
        id: "00000000-0000-4000-8000-000000001008",
        householdId: this.household.id,
        memberId: annieId,
        source: "apple_pay_shortcut",
        status: "inbox",
        txDate: today,
        occurredAt: new Date(Date.now() - 1_200_000).toISOString(),
        merchantRaw: "CITY TRANSIT OPAL",
        description: "CITY TRANSIT OPAL",
        categoryType: null,
        amountCents: 1840,
        cardLabel: "Express Transit",
        version: 1,
        createdAt: new Date(Date.now() - 1_200_000).toISOString(),
        updatedAt: new Date(Date.now() - 1_200_000).toISOString(),
      },
      {
        id: "00000000-0000-4000-8000-000000001009",
        householdId: this.household.id,
        memberId: annieId,
        source: "apple_pay_shortcut",
        status: "logged",
        txDate: `${monthPrefix}-06`,
        occurredAt: `${monthPrefix}-06T11:30:00Z`,
        merchantRaw: "HARBOUR BISTRO",
        description: "Harbour Bistro",
        categoryType: "DINING OUT",
        amountCents: 8400,
        cardLabel: "Everyday Card",
        version: 2,
        createdAt: `${monthPrefix}-06T11:30:00Z`,
        updatedAt: `${monthPrefix}-06T11:35:00Z`,
      },
      {
        id: "00000000-0000-4000-8000-000000001010",
        householdId: this.household.id,
        memberId: annieId,
        source: "manual",
        status: "logged",
        txDate: `${monthPrefix}-05`,
        occurredAt: `${monthPrefix}-05T14:20:00Z`,
        merchantRaw: null,
        description: "Homewares & Essentials",
        categoryType: "SHOPPING",
        amountCents: 6800,
        cardLabel: null,
        version: 1,
        createdAt: `${monthPrefix}-05T14:20:00Z`,
        updatedAt: `${monthPrefix}-05T14:20:00Z`,
      },
      {
        id: "00000000-0000-4000-8000-000000001011",
        householdId: this.household.id,
        memberId: annieId,
        source: "apple_pay_shortcut",
        status: "logged",
        txDate: `${monthPrefix}-02`,
        occurredAt: `${monthPrefix}-02T09:00:00Z`,
        merchantRaw: "CHEMIST STUDIO",
        description: "Chemist Studio",
        categoryType: "PERSONAL CARE",
        amountCents: 3900,
        cardLabel: "Everyday Card",
        version: 2,
        createdAt: `${monthPrefix}-02T09:00:00Z`,
        updatedAt: `${monthPrefix}-02T09:05:00Z`,
      },
      {
        id: "00000000-0000-4000-8000-000000001002",
        householdId: this.household.id,
        memberId: andrewId,
        source: "apple_pay_shortcut",
        status: "inbox",
        txDate: today,
        occurredAt: new Date().toISOString(),
        merchantRaw: "SAMPLE COFFEE ROASTERS",
        description: "SAMPLE COFFEE ROASTERS",
        categoryType: null,
        amountCents: 1120,
        cardLabel: "Visa Debit",
        version: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: "00000000-0000-4000-8000-000000001007",
        householdId: this.household.id,
        memberId: andrewId,
        source: "apple_pay_shortcut",
        status: "inbox",
        txDate: today,
        occurredAt: new Date(Date.now() - 900_000).toISOString(),
        merchantRaw: "METRO PETROL STATION",
        description: "METRO PETROL STATION",
        categoryType: null,
        amountCents: 6450,
        cardLabel: "Visa Debit",
        version: 1,
        createdAt: new Date(Date.now() - 900_000).toISOString(),
        updatedAt: new Date(Date.now() - 900_000).toISOString(),
      },
      {
        id: "00000000-0000-4000-8000-000000001003",
        householdId: this.household.id,
        memberId: annieId,
        source: "apple_pay_shortcut",
        status: "logged",
        txDate: `${monthPrefix}-04`,
        occurredAt: `${monthPrefix}-04T08:15:00Z`,
        merchantRaw: "WEEKLY GROCERIES",
        description: "Weekly Groceries",
        categoryType: "GROCERIES",
        amountCents: 12400,
        cardLabel: "Everyday Card",
        version: 2,
        createdAt: `${monthPrefix}-04T08:15:00Z`,
        updatedAt: `${monthPrefix}-04T08:20:00Z`,
      },
      {
        id: "00000000-0000-4000-8000-000000001004",
        householdId: this.household.id,
        memberId: annieId,
        source: "manual",
        status: "logged",
        txDate: `${monthPrefix}-03`,
        occurredAt: `${monthPrefix}-03T12:00:00Z`,
        merchantRaw: null,
        description: "Store Return Credit",
        categoryType: "SHOPPING",
        amountCents: -1500,
        cardLabel: null,
        version: 1,
        createdAt: `${monthPrefix}-03T12:00:00Z`,
        updatedAt: `${monthPrefix}-03T12:00:00Z`,
      },
      {
        id: "00000000-0000-4000-8000-000000001005",
        householdId: this.household.id,
        memberId: andrewId,
        source: "apple_pay_shortcut",
        status: "logged",
        txDate: `${monthPrefix}-05`,
        occurredAt: `${monthPrefix}-05T09:10:00Z`,
        merchantRaw: "LOCAL BISTRO",
        description: "Dinner Out",
        categoryType: "DINING OUT",
        amountCents: 6850,
        cardLabel: "Visa Debit",
        version: 2,
        createdAt: `${monthPrefix}-05T09:10:00Z`,
        updatedAt: `${monthPrefix}-05T09:12:00Z`,
      },
      // Neutral placeholder historical months (Demo Mode only)
      makeHistoryRow(1, annieId, m1, "18", "Fresh Market", "GROCERIES", 18600),
      makeHistoryRow(2, annieId, m1, "12", "Corner Ramen", "DINING OUT", 4800),
      makeHistoryRow(3, annieId, m1, "07", "Pharmacy Essentials", "PERSONAL CARE", 3450),
      makeHistoryRow(4, andrewId, m1, "21", "Supermarket Run", "GROCERIES", 14200),
      makeHistoryRow(5, andrewId, m1, "15", "Cinema Tickets", "ENTERTAINMENT", 4400),
      makeHistoryRow(6, andrewId, m1, "04", "Highway Fuel", "AUTO", 7800),
      makeHistoryRow(7, annieId, m2, "19", "Groceries Haul", "GROCERIES", 21400),
      makeHistoryRow(8, annieId, m2, "10", "Homewares Store", "SHOPPING", 9500),
      makeHistoryRow(9, andrewId, m2, "22", "Weekend Brunch", "DINING OUT", 6200),
      makeHistoryRow(10, andrewId, m2, "11", "Train Pass", "TRAVEL", 5600),
      makeHistoryRow(11, annieId, m3, "16", "Neighborhood Grocer", "GROCERIES", 16800),
      makeHistoryRow(12, andrewId, m3, "14", "Car Wash & Fuel", "AUTO", 9100),
      makeHistoryRow(13, annieId, m4, "20", "Sample Grocery", "GROCERIES", 15500),
      makeHistoryRow(14, andrewId, m4, "09", "Sample Dinner", "DINING OUT", 7900),
      makeHistoryRow(15, annieId, m13, "14", "Prior Year Market", "GROCERIES", 13200),
      makeHistoryRow(16, andrewId, m13, "19", "Prior Year Transit", "TRAVEL", 4800),
    ];
    this.txs = new Map(
      seed.map((t) => [
        t.id,
        {
          ...t,
          budgetScope:
            t.id === "00000000-0000-4000-8000-000000001003" ||
            t.id === "00000000-0000-4000-8000-000000001005"
              ? "together"
              : "personal",
        },
      ]),
    );
  }

  private cloneHousehold(): Household {
    return {
      ...this.household,
      categories: [...this.household.categories],
      categoryStyles: cloneCategoryStyles(this.household.categoryStyles),
      sharedCategoryBudgets: { ...this.household.sharedCategoryBudgets },
      yearlySavingsGoal: { ...this.household.yearlySavingsGoal },
    };
  }

  async getHousehold(): Promise<Household> {
    return this.cloneHousehold();
  }

  async listRecurringItems(): Promise<RecurringItem[]> {
    return this.recurringItems.map((r) => ({ ...r }));
  }

  async listMembers(): Promise<Member[]> {
    return this.members.map((m) => ({
      ...m,
      categoryBudgets: { ...m.categoryBudgets },
    }));
  }

  async listTransactions(): Promise<BudgetTransaction[]> {
    return Array.from(this.txs.values())
      .filter((t) => t.status === "inbox" || t.status === "logged")
      .sort(
        (a, b) =>
          b.txDate.localeCompare(a.txDate) ||
          b.createdAt.localeCompare(a.createdAt),
      )
      .map((t) => ({ ...t }));
  }

  async createManualTx(input: CreateManualTxInput): Promise<BudgetTransaction> {
    const parsed = createManualTxSchema.parse(input);
    const existingId = this.clientMutationIndex.get(parsed.clientMutationId);
    if (existingId) {
      return { ...this.txs.get(existingId)! };
    }
    const nowIso = new Date().toISOString();
    const created: BudgetTransaction = {
      id: generateUuid(),
      householdId: parsed.householdId,
      memberId: parsed.memberId,
      source: "manual",
      status: parsed.status,
      budgetScope: parsed.budgetScope,
      txDate: parsed.txDate,
      occurredAt: nowIso,
      merchantRaw: null,
      description: parsed.description,
      categoryType: parsed.categoryType,
      amountCents: parsed.amountCents,
      cardLabel: parsed.cardLabel ?? null,
      version: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.txs.set(created.id, created);
    this.clientMutationIndex.set(parsed.clientMutationId, created.id);
    return { ...created };
  }

  async approveInboxTx(input: ApproveInboxTxInput): Promise<BudgetTransaction> {
    const parsed = approveInboxTxSchema.parse(input);
    const prior = this.idempotencyIndex.get(parsed.idempotencyKey);
    if (prior) {
      if (prior.txId !== parsed.transactionId || prior.action !== "approve") {
        throw new Error("idempotency_key reused for a different transaction or action");
      }
      return { ...this.txs.get(prior.txId)! };
    }
    const current = this.txs.get(parsed.transactionId);
    if (!current) throw new Error("Transaction not found");
    if (current.status !== "inbox" || current.version !== parsed.expectedVersion) {
      throw new OptimisticConcurrencyError(
        "Someone else already sorted or edited this transaction.",
        { ...current },
      );
    }
    const updated: BudgetTransaction = {
      ...current,
      status: "logged",
      budgetScope: parsed.budgetScope,
      txDate: parsed.txDate,
      description: parsed.description,
      categoryType: parsed.categoryType,
      amountCents: parsed.amountCents,
      version: current.version + 1,
      updatedAt: new Date().toISOString(),
    };
    this.txs.set(updated.id, updated);
    this.idempotencyIndex.set(parsed.idempotencyKey, {
      txId: updated.id,
      action: "approve",
    });
    return { ...updated };
  }

  async dismissInboxTx(input: DismissInboxTxInput): Promise<BudgetTransaction> {
    const parsed = dismissInboxTxSchema.parse(input);
    const prior = this.idempotencyIndex.get(parsed.idempotencyKey);
    if (prior) {
      if (prior.txId !== parsed.transactionId || prior.action !== "dismiss") {
        throw new Error("idempotency_key reused for a different transaction or action");
      }
      return { ...this.txs.get(prior.txId)! };
    }
    const current = this.txs.get(parsed.transactionId);
    if (!current) throw new Error("Transaction not found");
    if (current.status !== "inbox" || current.version !== parsed.expectedVersion) {
      throw new OptimisticConcurrencyError(
        "Transaction was already updated by another member.",
        { ...current },
      );
    }
    const updated: BudgetTransaction = {
      ...current,
      status: "dismissed",
      version: current.version + 1,
      updatedAt: new Date().toISOString(),
    };
    this.txs.set(updated.id, updated);
    this.idempotencyIndex.set(parsed.idempotencyKey, {
      txId: updated.id,
      action: "dismiss",
    });
    return { ...updated };
  }

  async editLoggedTx(input: EditLoggedTxInput): Promise<BudgetTransaction> {
    const parsed = editLoggedTxSchema.parse(input);
    const prior = this.idempotencyIndex.get(parsed.idempotencyKey);
    if (prior) {
      if (prior.txId !== parsed.transactionId || prior.action !== "edit") {
        throw new Error("idempotency_key reused for a different transaction or action");
      }
      return { ...this.txs.get(prior.txId)! };
    }
    const current = this.txs.get(parsed.transactionId);
    if (!current) throw new Error("Transaction not found");
    if (current.status !== "logged" || current.version !== parsed.expectedVersion) {
      throw new OptimisticConcurrencyError(
        "Another member updated this expense. Latest changes have been loaded.",
        { ...current },
      );
    }
    const updated: BudgetTransaction = {
      ...current,
      budgetScope: parsed.budgetScope ?? current.budgetScope,
      txDate: parsed.txDate,
      description: parsed.description,
      categoryType: parsed.categoryType,
      amountCents: parsed.amountCents,
      version: current.version + 1,
      updatedAt: new Date().toISOString(),
    };
    this.txs.set(updated.id, updated);
    this.idempotencyIndex.set(parsed.idempotencyKey, {
      txId: updated.id,
      action: "edit",
    });
    return { ...updated };
  }

  async deleteTx(input: DeleteTxInput): Promise<BudgetTransaction> {
    const parsed = deleteTxSchema.parse(input);
    const prior = this.idempotencyIndex.get(parsed.idempotencyKey);
    if (prior) {
      if (prior.txId !== parsed.transactionId || prior.action !== "delete") {
        throw new Error("idempotency_key reused for a different transaction or action");
      }
      return { ...this.txs.get(prior.txId)! };
    }
    const current = this.txs.get(parsed.transactionId);
    if (!current) throw new Error("Transaction not found");
    if (current.status === "deleted" || current.version !== parsed.expectedVersion) {
      throw new OptimisticConcurrencyError(
        "Transaction changed before deletion.",
        { ...current },
      );
    }
    const updated: BudgetTransaction = {
      ...current,
      status: "deleted",
      version: current.version + 1,
      updatedAt: new Date().toISOString(),
    };
    this.txs.set(updated.id, updated);
    this.idempotencyIndex.set(parsed.idempotencyKey, {
      txId: updated.id,
      action: "delete",
    });
    return { ...updated };
  }

  async setCategoryBudget(input: SetCategoryBudgetInput): Promise<Member> {
    const parsed = setCategoryBudgetSchema.parse(input);
    const idx = this.members.findIndex((m) => m.id === parsed.memberId);
    if (idx === -1) throw new Error("Member not found");
    const target = this.members[idx]!;
    const next: Member = {
      ...target,
      categoryBudgets: {
        ...target.categoryBudgets,
        [parsed.categoryType]: parsed.budgetCents,
      },
    };
    this.members = this.members.map((m, i) => (i === idx ? next : m));
    return { ...next, categoryBudgets: { ...next.categoryBudgets } };
  }

  async setSharedCategoryBudget(
    input: SetSharedCategoryBudgetInput,
  ): Promise<Household> {
    const parsed = setSharedCategoryBudgetSchema.parse(input);
    this.household = {
      ...this.household,
      sharedCategoryBudgets: {
        ...this.household.sharedCategoryBudgets,
        [parsed.categoryType]: parsed.budgetCents,
      },
    };
    return this.cloneHousehold();
  }

  async addCategory(input: AddCategoryInput): Promise<Household> {
    const parsed = addCategorySchema.parse(input);
    if (this.household.categories.length >= MAX_HOUSEHOLD_CATEGORIES) {
      throw new Error("Maximum of 30 household categories reached");
    }
    if (
      this.household.categories.some(
        (c) => c.trim().toUpperCase() === parsed.name,
      )
    ) {
      throw new Error(`Category "${parsed.name}" already exists`);
    }
    const withoutFallback = this.household.categories.filter(
      (c) => c.trim().toUpperCase() !== PROTECTED_CATEGORY,
    );
    const hasFallback = withoutFallback.length !== this.household.categories.length;
    const nextStyles = cloneCategoryStyles(this.household.categoryStyles);
    delete nextStyles[parsed.name];
    const mergedStyle = mergeCategoryStyleEntry(
      undefined,
      parsed.color,
      parsed.icon,
    );
    if (mergedStyle) {
      nextStyles[parsed.name] = mergedStyle;
    }
    this.household = {
      ...this.household,
      categories: hasFallback
        ? [...withoutFallback, parsed.name, PROTECTED_CATEGORY]
        : [...this.household.categories, parsed.name],
      categoryStyles: nextStyles,
    };
    return this.cloneHousehold();
  }

  async renameCategory(input: RenameCategoryInput): Promise<Household> {
    const parsed = renameCategorySchema.parse(input);
    if (parsed.oldName.trim().toUpperCase() === PROTECTED_CATEGORY) {
      throw new Error(
        "Uncategorised is the default fallback category and cannot be renamed",
      );
    }
    const matched = this.household.categories.find(
      (c) => c.trim().toUpperCase() === parsed.oldName.trim().toUpperCase(),
    );
    if (!matched) throw new Error("Category not found");
    const matchedKey = matched.trim().toUpperCase();
    const nextStyles = cloneCategoryStyles(this.household.categoryStyles);
    const mergedStyle = mergeCategoryStyleEntry(
      nextStyles[matched] ?? nextStyles[matchedKey],
      parsed.color,
      parsed.icon,
    );
    delete nextStyles[matched];
    delete nextStyles[matchedKey];
    if (mergedStyle) {
      nextStyles[parsed.newName] = mergedStyle;
    }
    if (matchedKey === parsed.newName) {
      this.household = {
        ...this.household,
        categoryStyles: nextStyles,
      };
      return this.cloneHousehold();
    }
    if (
      this.household.categories.some(
        (c) => c.trim().toUpperCase() === parsed.newName,
      )
    ) {
      throw new Error(`Category "${parsed.newName}" already exists`);
    }
    const renameBudgetMap = (map: Record<string, number>) => {
      if (!(matched in map)) return map;
      const copy = { ...map };
      const val = copy[matched]!;
      delete copy[matched];
      copy[parsed.newName] = val;
      return copy;
    };
    this.household = {
      ...this.household,
      categories: this.household.categories.map((c) =>
        c === matched ? parsed.newName : c,
      ),
      categoryStyles: nextStyles,
      sharedCategoryBudgets: renameBudgetMap(this.household.sharedCategoryBudgets),
    };
    this.members = this.members.map((m) => ({
      ...m,
      categoryBudgets: renameBudgetMap(m.categoryBudgets),
    }));
    for (const [id, tx] of this.txs.entries()) {
      if (tx.categoryType?.trim().toUpperCase() === matchedKey) {
        this.txs.set(id, { ...tx, categoryType: parsed.newName });
      }
    }
    this.recurringItems = this.recurringItems.map((r) =>
      r.categoryType?.trim().toUpperCase() === matchedKey
        ? { ...r, categoryType: parsed.newName }
        : r,
    );
    return this.cloneHousehold();
  }

  async reorderCategories(input: ReorderCategoriesInput): Promise<Household> {
    const parsed = reorderCategoriesSchema.parse(input);
    if (parsed.categories.length !== this.household.categories.length) {
      throw new Error(
        "Category order must include every existing household category",
      );
    }
    const byUpper = new Map(
      this.household.categories.map((c) => [c.trim().toUpperCase(), c]),
    );
    const seen = new Set<string>();
    const reordered: string[] = [];
    let fallback: string | null = null;
    for (const raw of parsed.categories) {
      const key = raw.trim().toUpperCase();
      const matched = byUpper.get(key);
      if (!matched || seen.has(key)) {
        throw new Error(
          !matched
            ? `Unknown category "${raw}" in reorder list`
            : "Category order contains blank or duplicate entries",
        );
      }
      seen.add(key);
      if (key === PROTECTED_CATEGORY) {
        fallback = matched;
      } else {
        reordered.push(matched);
      }
    }
    this.household = {
      ...this.household,
      categories: fallback ? [...reordered, fallback] : reordered,
    };
    return this.cloneHousehold();
  }

  async setCategoryStyle(input: SetCategoryStyleInput): Promise<Household> {
    const parsed = setCategoryStyleSchema.parse(input);
    const targetUpper = parsed.categoryType.trim().toUpperCase();
    const matched = this.household.categories.find(
      (c) => c.trim().toUpperCase() === targetUpper,
    );
    if (!matched) throw new Error("Category not found");
    const matchedKey = matched.trim().toUpperCase();
    const nextStyles = cloneCategoryStyles(this.household.categoryStyles);
    const mergedStyle = mergeCategoryStyleEntry(
      nextStyles[matched] ?? nextStyles[matchedKey],
      parsed.color,
      parsed.icon,
    );
    delete nextStyles[matched];
    delete nextStyles[matchedKey];
    if (mergedStyle) {
      nextStyles[matchedKey] = mergedStyle;
    }
    this.household = {
      ...this.household,
      categoryStyles: nextStyles,
    };
    return this.cloneHousehold();
  }

  async deleteCategory(input: DeleteCategoryInput): Promise<Household> {
    const parsed = deleteCategorySchema.parse(input);
    if (parsed.name.trim().toUpperCase() === PROTECTED_CATEGORY) {
      throw new Error(
        "Uncategorised is the default fallback category and cannot be deleted",
      );
    }
    const matched = this.household.categories.find(
      (c) => c.trim().toUpperCase() === parsed.name.trim().toUpperCase(),
    );
    if (!matched) throw new Error("Category not found");
    const stripBudgetMap = (map: Record<string, number>) => {
      if (!(matched in map)) return map;
      const copy = { ...map };
      delete copy[matched];
      return copy;
    };
    const nextCats = this.household.categories.filter((c) => c !== matched);
    if (!nextCats.includes(PROTECTED_CATEGORY)) {
      nextCats.push(PROTECTED_CATEGORY);
    }
    const nextStyles = cloneCategoryStyles(this.household.categoryStyles);
    delete nextStyles[matched];
    delete nextStyles[matched.trim().toUpperCase()];
    this.household = {
      ...this.household,
      categories: nextCats,
      categoryStyles: nextStyles,
      sharedCategoryBudgets: stripBudgetMap(this.household.sharedCategoryBudgets),
    };
    this.members = this.members.map((m) => ({
      ...m,
      categoryBudgets: stripBudgetMap(m.categoryBudgets),
    }));
    for (const [id, tx] of this.txs.entries()) {
      if (tx.categoryType?.trim().toUpperCase() === matched.trim().toUpperCase()) {
        this.txs.set(id, { ...tx, categoryType: PROTECTED_CATEGORY });
      }
    }
    this.recurringItems = this.recurringItems.map((r) =>
      r.categoryType?.trim().toUpperCase() === matched.trim().toUpperCase()
        ? { ...r, categoryType: null }
        : r,
    );
    return this.cloneHousehold();
  }

  async setYearlySavingsGoal(
    input: SetYearlySavingsGoalInput,
  ): Promise<Household> {
    const parsed = setYearlySavingsGoalSchema.parse(input);
    this.household = {
      ...this.household,
      yearlySavingsGoal: {
        name: parsed.name,
        targetCents: parsed.targetCents,
        savedOverrideCents: parsed.savedOverrideCents,
        scope: "all",
      },
    };
    return this.cloneHousehold();
  }

  async upsertRecurringItem(
    input: UpsertRecurringItemInput,
    actorMemberId?: string,
  ): Promise<RecurringItem> {
    const parsed = upsertRecurringItemSchema.parse(input);
    const nowIso = new Date().toISOString();
    if (!parsed.id) {
      const created: RecurringItem = {
        id: generateUuid(),
        householdId: parsed.householdId,
        memberId: actorMemberId ?? this.members[0]?.id ?? "demo-member",
        kind: parsed.kind,
        budgetScope: parsed.budgetScope,
        name: parsed.name,
        categoryType: parsed.categoryType,
        amountCents: parsed.amountCents,
        isActive: parsed.isActive,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.recurringItems = [...this.recurringItems, created];
      return { ...created };
    }
    const existing = this.recurringItems.find((r) => r.id === parsed.id);
    if (!existing) throw new Error("Recurring item not found");
    const updated: RecurringItem = {
      ...existing,
      kind: parsed.kind,
      budgetScope: parsed.budgetScope,
      name: parsed.name,
      categoryType: parsed.categoryType,
      amountCents: parsed.amountCents,
      isActive: parsed.isActive,
      updatedAt: nowIso,
    };
    this.recurringItems = this.recurringItems.map((r) =>
      r.id === updated.id ? updated : r,
    );
    return { ...updated };
  }

  async deleteRecurringItem(input: DeleteRecurringItemInput): Promise<void> {
    const parsed = deleteRecurringItemSchema.parse(input);
    this.recurringItems = this.recurringItems.filter(
      (r) => r.id !== parsed.itemId,
    );
  }

  async completeMySetup(actorMemberId?: string): Promise<Member> {
    const nowIso = new Date().toISOString();
    const targetId = actorMemberId ?? this.members[0]?.id;
    let updated: Member | null = null;
    this.members = this.members.map((m) => {
      if (m.id === targetId) {
        updated = { ...m, setupCompletedAt: m.setupCompletedAt ?? nowIso };
        return updated;
      }
      return m;
    });
    if (!updated) throw new Error("Member not found");
    return updated;
  }

  async rotateMyIngestToken(tokenHash: string): Promise<RotateIngestTokenResult> {
    if (!isValidSha256Hex(tokenHash)) {
      throw new Error("Invalid SHA-256 ingest token hash");
    }
    return {
      memberId: this.members[0]?.id ?? "demo-member",
      rotatedAt: new Date().toISOString(),
    };
  }

  private statementDedupeKeys = new Map<string, string>();

  async importBankStatement(
    input: ImportBankStatementInput,
  ): Promise<ImportBankStatementResult> {
    const parsed = importBankStatementSchema.parse(input);
    const nowIso = new Date().toISOString();
    const consumedIds = new Set<string>();
    const inserted: BudgetTransaction[] = [];
    let duplicateCount = 0;
    const ordered = [
      ...parsed.items.filter((i) => i.skipInsert),
      ...parsed.items.filter((i) => !i.skipInsert),
    ];

    for (const item of ordered) {
      const scopedKey = `${parsed.memberId}:${item.ingestDedupeKey}`;
      const priorByKey = this.statementDedupeKeys.get(scopedKey);
      if (priorByKey) {
        consumedIds.add(priorByKey);
        if (!item.skipInsert) duplicateCount += 1;
        continue;
      }

      const normDesc = normalizeMerchant(item.description);
      const normRaw = item.merchantRaw
        ? normalizeMerchant(item.merchantRaw)
        : null;

      let existingMatchId: string | null = null;
      for (const existing of this.txs.values()) {
        if (
          existing.householdId !== parsed.householdId ||
          existing.memberId !== parsed.memberId ||
          (existing.status !== "inbox" && existing.status !== "logged") ||
          existing.txDate !== item.txDate ||
          existing.amountCents !== item.amountCents ||
          consumedIds.has(existing.id)
        ) {
          continue;
        }
        const exDesc = normalizeMerchant(existing.description);
        const exRaw = existing.merchantRaw
          ? normalizeMerchant(existing.merchantRaw)
          : null;
        if (
          exDesc === normDesc ||
          (exRaw !== null && exRaw === normDesc) ||
          (normRaw !== null &&
            (exDesc === normRaw || (exRaw !== null && exRaw === normRaw)))
        ) {
          existingMatchId = existing.id;
          break;
        }
      }

      if (existingMatchId) {
        consumedIds.add(existingMatchId);
        if (!item.skipInsert) duplicateCount += 1;
        continue;
      }

      if (item.skipInsert) {
        continue;
      }

      const created: BudgetTransaction = {
        id: generateUuid(),
        householdId: parsed.householdId,
        memberId: parsed.memberId,
        source: "bank_statement",
        status: "inbox",
        budgetScope: "personal",
        txDate: item.txDate,
        occurredAt: `${item.txDate}T00:00:00.000Z`,
        merchantRaw: item.merchantRaw ?? null,
        description: item.description,
        categoryType: null,
        amountCents: item.amountCents,
        cardLabel: item.cardLabel ?? null,
        version: 1,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.txs.set(created.id, created);
      this.statementDedupeKeys.set(scopedKey, created.id);
      consumedIds.add(created.id);
      inserted.push({ ...created });
    }

    return {
      insertedCount: inserted.length,
      duplicateCount,
      transactions: inserted,
    };
  }

  subscribe(): () => void {
    return () => undefined;
  }

  async simulateApplePayTap(memberId: string): Promise<BudgetTransaction> {
    const sample =
      DEMO_SAMPLE_MERCHANTS[this.sampleCursor % DEMO_SAMPLE_MERCHANTS.length]!;
    this.sampleCursor += 1;
    const nowIso = new Date().toISOString();
    const created: BudgetTransaction = {
      id: generateUuid(),
      householdId: this.household.id,
      memberId,
      source: "apple_pay_shortcut",
      status: "inbox",
      budgetScope: "personal",
      txDate: getLocalTodayIso(),
      occurredAt: nowIso,
      merchantRaw: sample.merchant.toUpperCase(),
      description: sample.merchant,
      categoryType: null,
      amountCents: sample.cents,
      cardLabel: sample.card,
      version: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.txs.set(created.id, created);
    return { ...created };
  }
}
