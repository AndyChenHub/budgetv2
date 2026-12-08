import {
  DEFAULT_CATEGORIES,
  DEFAULT_SHEET_CONFIG,
  OptimisticConcurrencyError,
  approveInboxTxSchema,
  createManualTxSchema,
  deleteTxSchema,
  dismissInboxTxSchema,
  editLoggedTxSchema,
  setCategoryBudgetSchema,
  type ApproveInboxTxInput,
  type BudgetTransaction,
  type CreateManualTxInput,
  type DeleteTxInput,
  type DismissInboxTxInput,
  type EditLoggedTxInput,
  type Household,
  type Member,
  type SetCategoryBudgetInput,
  type SheetPullSummary,
  type SyncStatus,
  type TransactionSource,
} from "@budget-app/shared";
import type { SupabaseClient } from "@supabase/supabase-js";
import { generateUuid, getLocalTodayIso } from "./id";
import { isValidSha256Hex } from "./walletConnect";

export interface RotateIngestTokenResult {
  memberId: string;
  rotatedAt: string;
}

export interface BudgetRepository {
  readonly mode: "demo" | "supabase";
  getHousehold(): Promise<Household | null>;
  listMembers(): Promise<Member[]>;
  listTransactions(): Promise<BudgetTransaction[]>;
  createManualTx(input: CreateManualTxInput): Promise<BudgetTransaction>;
  approveInboxTx(input: ApproveInboxTxInput): Promise<BudgetTransaction>;
  dismissInboxTx(input: DismissInboxTxInput): Promise<BudgetTransaction>;
  editLoggedTx(input: EditLoggedTxInput): Promise<BudgetTransaction>;
  deleteTx(input: DeleteTxInput): Promise<BudgetTransaction>;
  setCategoryBudget(input: SetCategoryBudgetInput): Promise<Member>;
  rotateMyIngestToken(tokenHash: string): Promise<RotateIngestTokenResult>;
  retrySync(transactionId: string): Promise<boolean>;
  pullFromSheets(months?: string[]): Promise<SheetPullSummary>;
  subscribe(onChange: () => void): () => void;
  simulateApplePayTap?(memberId: string): Promise<BudgetTransaction>;
}

interface RpcRow {
  id: string;
  sheet_seq: number | string;
  household_id: string;
  member_id: string;
  source: TransactionSource;
  status: "inbox" | "logged" | "dismissed" | "deleted";
  tx_date: string;
  occurred_at: string;
  merchant_raw: string | null;
  description: string;
  category_type: string | null;
  amount_cents: number | string;
  card_label: string | null;
  version: number;
  sync_status: SyncStatus;
  sync_error: string | null;
  created_at: string;
  updated_at: string;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

function mapMemberRow(m: Record<string, unknown>): Member {
  return {
    id: String(m.id),
    householdId: String(m.household_id),
    authUserId: (m.auth_user_id as string | null) ?? null,
    displayName: String(m.display_name),
    sheetCode: typeof m.sheet_code === "string" ? m.sheet_code : "",
    categoryBudgets: normalizeBudgets(m.category_budgets),
    avatarColor: String(m.avatar_color),
    isActive: Boolean(m.is_active),
    createdAt: String(m.created_at),
  };
}

function mapTransactionRow(row: RpcRow): BudgetTransaction {
  return {
    id: row.id,
    sheetSeq: Number(row.sheet_seq),
    householdId: row.household_id,
    memberId: row.member_id,
    source: row.source,
    status: row.status,
    txDate: row.tx_date,
    occurredAt: row.occurred_at,
    merchantRaw: row.merchant_raw,
    description: row.description,
    categoryType: row.category_type,
    amountCents: Number(row.amount_cents),
    cardLabel: row.card_label,
    version: Number(row.version),
    syncStatus: row.sync_status,
    syncError: row.sync_error,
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
      .select("id, name, currency_code, categories, sheet_config, created_at")
      .eq("id", this.householdId)
      .maybeSingle();

    if (error) {
      throw new Error(`Failed to load household: ${error.message}`);
    }
    if (!data) {
      return null;
    }
    return {
      id: data.id as string,
      name: data.name as string,
      currencyCode: data.currency_code as string,
      categories: (data.categories as string[]) ?? [...DEFAULT_CATEGORIES],
      sheetConfig: data.sheet_config,
      createdAt: data.created_at as string,
    };
  }

  async listMembers(): Promise<Member[]> {
    const { data, error } = await this.client
      .from("members_public")
      .select(
        "id, household_id, auth_user_id, display_name, sheet_code, category_budgets, avatar_color, is_active, created_at",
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

    for (let page = 0; page < MAX_TRANSACTION_PAGES; page += 1) {
      const from = page * size;
      const to = from + size - 1;
      const { data, error } = await this.client
        .from("transactions_with_sync")
        .select("*")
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
        break;
      }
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

  async retrySync(transactionId: string): Promise<boolean> {
    if (!UUID_REGEX.test(transactionId)) {
      throw new Error("Invalid transactionId (expected UUID)");
    }
    const { data, error } = await this.client.rpc("retry_failed_outbox_job", {
      p_transaction_id: transactionId,
    });
    if (error) throw new Error(error.message);
    return Boolean(data);
  }

  async pullFromSheets(months?: string[]): Promise<SheetPullSummary> {
    const body = months && months.length > 0 ? { months } : {};
    const { data, error } = await this.client.functions.invoke("pull-sheets", {
      body,
    });
    if (error) {
      throw new Error(
        error.message || "Could not pull historical rows from Google Sheets.",
      );
    }
    const raw = (data ?? {}) as Record<string, unknown>;
    if (typeof raw.tabsScanned !== "number" || !Number.isFinite(raw.tabsScanned)) {
      throw new Error("Unexpected response from Google Sheets sync function.");
    }
    return {
      tabsScanned: Number(raw.tabsScanned ?? 0),
      tabsSkipped: Number(raw.tabsSkipped ?? 0),
      months: Array.isArray(raw.months) ? raw.months.map((m) => String(m)) : [],
      inserted: Number(raw.inserted ?? 0),
      restored: Number(raw.restored ?? 0),
      removed: Number(raw.removed ?? 0),
      activeImported: Number(raw.activeImported ?? 0),
      skippedAppTagged: Number(raw.skippedAppTagged ?? 0),
      warnings: Array.isArray(raw.warnings)
        ? raw.warnings.map((w) => String(w))
        : [],
    };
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
          event: "*",
          schema: "public",
          table: "sheet_sync_outbox",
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

function buildDemoTabLabel(monthPrefix: string, code: string): string {
  const short = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  const [yStr, mStr] = monthPrefix.split("-");
  const yy = (yStr ?? "2026").slice(-2);
  const mon = short[Math.max(0, Math.min(11, Number(mStr) - 1))] ?? "Jan";
  return `${mon}${yy} ${code}`;
}

/**
 * In-memory repository mirroring the exact idempotency + optimistic-concurrency
 * contract of the Postgres RPCs using neutral placeholder demo records.
 */
export class DemoBudgetRepository implements BudgetRepository {
  readonly mode = "demo" as const;

  private readonly household: Household = {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Household Budget",
    currencyCode: "AUD",
    categories: [...DEFAULT_CATEGORIES],
    sheetConfig: { ...DEFAULT_SHEET_CONFIG },
    createdAt: "2026-12-01T00:00:00Z",
  };

  private members: Member[] = [
    {
      id: "00000000-0000-4000-8000-000000000010",
      householdId: "00000000-0000-4000-8000-000000000001",
      authUserId: null,
      displayName: "Annie",
      sheetCode: "AQ",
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
      avatarColor: "#1B6E30",
      isActive: true,
      createdAt: "2026-12-01T00:00:00Z",
    },
    {
      id: "00000000-0000-4000-8000-000000000011",
      householdId: "00000000-0000-4000-8000-000000000001",
      authUserId: null,
      displayName: "Andrew",
      sheetCode: "AC",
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
      avatarColor: "#0066D6",
      isActive: true,
      createdAt: "2026-12-01T00:01:00Z",
    },
  ];

  private txs: Map<string, BudgetTransaction>;
  private clientMutationIndex = new Map<string, string>();
  private idempotencyIndex = new Map<
    string,
    { txId: string; action: "approve" | "dismiss" | "edit" | "delete" }
  >();
  private seq = 30;
  private sampleCursor = 0;
  private demoPulledOnce = false;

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
    const makeSheetRow = (
      idx: number,
      memberId: string,
      code: string,
      mp: string,
      day: string,
      description: string,
      categoryType: string,
      amountCents: number,
    ): BudgetTransaction => ({
      id: `00000000-0000-4000-8000-0000000020${String(idx).padStart(2, "0")}`,
      sheetSeq: 100 + idx,
      householdId: this.household.id,
      memberId,
      source: "sheet_import",
      status: "logged",
      txDate: `${mp}-${day}`,
      occurredAt: `${mp}-${day}T00:00:00Z`,
      merchantRaw: null,
      description,
      categoryType,
      amountCents,
      cardLabel: buildDemoTabLabel(mp, code),
      version: 1,
      syncStatus: "synced",
      syncError: null,
      createdAt: `${mp}-${day}T00:00:00Z`,
      updatedAt: `${mp}-${day}T00:00:00Z`,
    });

    const seed: BudgetTransaction[] = [
      {
        id: "00000000-0000-4000-8000-000000001001",
        sheetSeq: 1,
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
        syncStatus: "not_synced",
        syncError: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: "00000000-0000-4000-8000-000000001006",
        sheetSeq: 6,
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
        syncStatus: "not_synced",
        syncError: null,
        createdAt: new Date(Date.now() - 600_000).toISOString(),
        updatedAt: new Date(Date.now() - 600_000).toISOString(),
      },
      {
        id: "00000000-0000-4000-8000-000000001008",
        sheetSeq: 8,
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
        syncStatus: "not_synced",
        syncError: null,
        createdAt: new Date(Date.now() - 1_200_000).toISOString(),
        updatedAt: new Date(Date.now() - 1_200_000).toISOString(),
      },
      {
        id: "00000000-0000-4000-8000-000000001009",
        sheetSeq: 9,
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
        syncStatus: "synced",
        syncError: null,
        createdAt: `${monthPrefix}-06T11:30:00Z`,
        updatedAt: `${monthPrefix}-06T11:35:00Z`,
      },
      {
        id: "00000000-0000-4000-8000-000000001010",
        sheetSeq: 10,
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
        syncStatus: "synced",
        syncError: null,
        createdAt: `${monthPrefix}-05T14:20:00Z`,
        updatedAt: `${monthPrefix}-05T14:20:00Z`,
      },
      {
        id: "00000000-0000-4000-8000-000000001011",
        sheetSeq: 11,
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
        syncStatus: "synced",
        syncError: null,
        createdAt: `${monthPrefix}-02T09:00:00Z`,
        updatedAt: `${monthPrefix}-02T09:05:00Z`,
      },
      {
        id: "00000000-0000-4000-8000-000000001002",
        sheetSeq: 2,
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
        syncStatus: "not_synced",
        syncError: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: "00000000-0000-4000-8000-000000001007",
        sheetSeq: 7,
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
        syncStatus: "not_synced",
        syncError: null,
        createdAt: new Date(Date.now() - 900_000).toISOString(),
        updatedAt: new Date(Date.now() - 900_000).toISOString(),
      },
      {
        id: "00000000-0000-4000-8000-000000001003",
        sheetSeq: 3,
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
        syncStatus: "synced",
        syncError: null,
        createdAt: `${monthPrefix}-04T08:15:00Z`,
        updatedAt: `${monthPrefix}-04T08:20:00Z`,
      },
      {
        id: "00000000-0000-4000-8000-000000001004",
        sheetSeq: 4,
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
        syncStatus: "synced",
        syncError: null,
        createdAt: `${monthPrefix}-03T12:00:00Z`,
        updatedAt: `${monthPrefix}-03T12:00:00Z`,
      },
      {
        id: "00000000-0000-4000-8000-000000001005",
        sheetSeq: 5,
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
        syncStatus: "failed",
        syncError: "Demo error: simulated Sheets HTTP 503 — tap to retry",
        createdAt: `${monthPrefix}-05T09:10:00Z`,
        updatedAt: `${monthPrefix}-05T09:12:00Z`,
      },
      // Neutral placeholder historical months imported from Google Sheets (Demo Mode only)
      makeSheetRow(1, annieId, "AQ", m1, "18", "Fresh Market", "GROCERIES", 18600),
      makeSheetRow(2, annieId, "AQ", m1, "12", "Corner Ramen", "DINING OUT", 4800),
      makeSheetRow(3, annieId, "AQ", m1, "07", "Pharmacy Essentials", "PERSONAL CARE", 3450),
      makeSheetRow(4, andrewId, "AC", m1, "21", "Supermarket Run", "GROCERIES", 14200),
      makeSheetRow(5, andrewId, "AC", m1, "15", "Cinema Tickets", "ENTERTAINMENT", 4400),
      makeSheetRow(6, andrewId, "AC", m1, "04", "Highway Fuel", "AUTO", 7800),
      makeSheetRow(7, annieId, "AQ", m2, "19", "Groceries Haul", "GROCERIES", 21400),
      makeSheetRow(8, annieId, "AQ", m2, "10", "Homewares Store", "SHOPPING", 9500),
      makeSheetRow(9, andrewId, "AC", m2, "22", "Weekend Brunch", "DINING OUT", 6200),
      makeSheetRow(10, andrewId, "AC", m2, "11", "Train Pass", "TRAVEL", 5600),
      makeSheetRow(11, annieId, "AQ", m3, "16", "Neighborhood Grocer", "GROCERIES", 16800),
      makeSheetRow(12, andrewId, "AC", m3, "14", "Car Wash & Fuel", "AUTO", 9100),
      makeSheetRow(13, annieId, "AQ", m4, "20", "Sample Grocery", "GROCERIES", 15500),
      makeSheetRow(14, andrewId, "AC", m4, "09", "Sample Dinner", "DINING OUT", 7900),
      makeSheetRow(15, annieId, "AQ", m13, "14", "Prior Year Market", "GROCERIES", 13200),
      makeSheetRow(16, andrewId, "AC", m13, "19", "Prior Year Transit", "TRAVEL", 4800),
    ];
    this.txs = new Map(seed.map((t) => [t.id, t]));
  }

  async getHousehold(): Promise<Household> {
    return { ...this.household, categories: [...this.household.categories] };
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
      sheetSeq: this.seq++,
      householdId: parsed.householdId,
      memberId: parsed.memberId,
      source: "manual",
      status: parsed.status,
      txDate: parsed.txDate,
      occurredAt: nowIso,
      merchantRaw: null,
      description: parsed.description,
      categoryType: parsed.categoryType,
      amountCents: parsed.amountCents,
      cardLabel: parsed.cardLabel ?? null,
      version: 1,
      syncStatus: parsed.status === "logged" ? "synced" : "not_synced",
      syncError: null,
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
      txDate: parsed.txDate,
      description: parsed.description,
      categoryType: parsed.categoryType,
      amountCents: parsed.amountCents,
      version: current.version + 1,
      syncStatus: "synced",
      syncError: null,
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
      syncStatus: "not_synced",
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
      source: current.source === "sheet_import" ? "manual" : current.source,
      txDate: parsed.txDate,
      description: parsed.description,
      categoryType: parsed.categoryType,
      amountCents: parsed.amountCents,
      version: current.version + 1,
      syncStatus: "synced",
      syncError: null,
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
      source: current.source === "sheet_import" ? "manual" : current.source,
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

  async retrySync(transactionId: string): Promise<boolean> {
    const current = this.txs.get(transactionId);
    if (!current || current.syncStatus !== "failed") return false;
    this.txs.set(transactionId, {
      ...current,
      syncStatus: "synced",
      syncError: null,
      updatedAt: new Date().toISOString(),
    });
    return true;
  }

  async pullFromSheets(): Promise<SheetPullSummary> {
    let inserted = 0;
    if (!this.demoPulledOnce) {
      this.demoPulledOnce = true;
      const m5 = shiftMonthPrefix(getLocalTodayIso().slice(0, 7), -5);
      const id = "00000000-0000-4000-8000-000000002099";
      if (!this.txs.has(id)) {
        this.txs.set(id, {
          id,
          sheetSeq: 199,
          householdId: this.household.id,
          memberId: this.members[0]!.id,
          source: "sheet_import",
          status: "logged",
          txDate: `${m5}-14`,
          occurredAt: `${m5}-14T00:00:00Z`,
          merchantRaw: null,
          description: "Historical Sheet Sample",
          categoryType: "TRAVEL",
          amountCents: 11200,
          cardLabel: buildDemoTabLabel(m5, "AQ"),
          version: 1,
          syncStatus: "synced",
          syncError: null,
          createdAt: `${m5}-14T00:00:00Z`,
          updatedAt: `${m5}-14T00:00:00Z`,
        });
        inserted = 1;
      }
    }
    const importedRows = Array.from(this.txs.values()).filter(
      (t) => t.source === "sheet_import" && t.status === "logged",
    );
    const months = Array.from(
      new Set(importedRows.map((t) => t.txDate.slice(0, 7))),
    ).sort((a, b) => b.localeCompare(a));
    return {
      tabsScanned: months.length * 2,
      tabsSkipped: 0,
      months,
      inserted,
      restored: 0,
      removed: 0,
      activeImported: importedRows.length,
      skippedAppTagged: 3,
      warnings: [],
    };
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
      sheetSeq: this.seq++,
      householdId: this.household.id,
      memberId,
      source: "apple_pay_shortcut",
      status: "inbox",
      txDate: getLocalTodayIso(),
      occurredAt: nowIso,
      merchantRaw: sample.merchant.toUpperCase(),
      description: sample.merchant,
      categoryType: null,
      amountCents: sample.cents,
      cardLabel: sample.card,
      version: 1,
      syncStatus: "not_synced",
      syncError: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.txs.set(created.id, created);
    return { ...created };
  }
}
