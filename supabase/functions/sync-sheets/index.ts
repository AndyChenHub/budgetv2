import { createClient } from "@supabase/supabase-js";
import { parseSheetConfig } from "../_shared/domain.ts";
import { getGoogleAccessToken } from "../_shared/google-auth.ts";
import {
  createGoogleSheetsGateway,
  type SheetImportOrigin,
} from "../_shared/sheets-client.ts";
import {
  createSyncHandler,
  type OutboxJob,
  type SyncRepository,
} from "../_shared/sync-handler.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const syncSecret = Deno.env.get("SYNC_WORKER_SECRET") ?? "";
const gcpEmail = Deno.env.get("GCP_SERVICE_ACCOUNT_EMAIL") ?? "";
const gcpPrivateKey = Deno.env.get("GCP_PRIVATE_KEY") ?? "";

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false },
});

function parseSheetImportOrigin(raw: unknown): SheetImportOrigin | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const txDate = typeof obj.tx_date === "string" ? obj.tx_date.trim() : "";
  const description = typeof obj.description === "string" ? obj.description : "";
  const categoryType =
    typeof obj.category_type === "string" && obj.category_type.trim().length > 0
      ? obj.category_type.trim()
      : "UNCATEGORISED";
  const amountCents = Number(obj.amount_cents);
  if (!txDate || !description || !Number.isSafeInteger(amountCents) || amountCents === 0) {
    return null;
  }
  const parseNonNegInt = (v: unknown): number | null => {
    if (typeof v === "number") {
      return Number.isSafeInteger(v) && v >= 0 ? v : null;
    }
    if (typeof v === "string" && /^\d+$/.test(v.trim())) {
      const n = Number(v.trim());
      return Number.isSafeInteger(n) && n >= 0 ? n : null;
    }
    return null;
  };
  const sheetGid = parseNonNegInt(obj.sheet_gid);
  const rowIndex = parseNonNegInt(obj.row_index);
  return { sheetGid, txDate, description, categoryType, amountCents, rowIndex };
}

const repo: SyncRepository = {
  async listHouseholds(householdId) {
    let query = supabase.from("households").select("id, categories, sheet_config");
    if (householdId) {
      query = query.eq("id", householdId);
    }
    const { data, error } = await query;
    if (error) throw new Error(`listHouseholds failed: ${error.message}`);
    return (data ?? []).map((row) => ({
      id: row.id as string,
      categories: Array.isArray(row.categories)
        ? row.categories.map((c) => String(c))
        : undefined,
      sheetConfig: parseSheetConfig(row.sheet_config),
    }));
  },

  async acquireLock(spreadsheetId, ownerToken, ttlSeconds) {
    const { data, error } = await supabase.rpc("acquire_sheet_sync_lock", {
      p_spreadsheet_id: spreadsheetId,
      p_owner_token: ownerToken,
      p_ttl_seconds: ttlSeconds,
    });
    if (error) throw new Error(`acquire_sheet_sync_lock failed: ${error.message}`);
    return Boolean(data);
  },

  async releaseLock(spreadsheetId, ownerToken) {
    const { error } = await supabase.rpc("release_sheet_sync_lock", {
      p_spreadsheet_id: spreadsheetId,
      p_owner_token: ownerToken,
    });
    if (error) {
      console.error("release_sheet_sync_lock failed:", error.message);
    }
  },

  async claimOutboxBatch(householdId, limit) {
    const { data, error } = await supabase.rpc("claim_outbox_batch", {
      p_household_id: householdId,
      p_limit: limit,
    });
    if (error) throw new Error(`claim_outbox_batch failed: ${error.message}`);
    return (data ?? []).map((row: Record<string, unknown>): OutboxJob => ({
      jobId: String(row.job_id),
      householdId: String(row.household_id),
      transactionId: String(row.transaction_id),
      op: row.op as OutboxJob["op"],
      targetVersion: Number(row.target_version),
      attemptCount: Number(row.attempt_count),
      maxAttempts: Number(row.max_attempts),
      sheetSeq: Number(row.sheet_seq),
      memberSheetCode: row.member_sheet_code
        ? String(row.member_sheet_code)
        : null,
      txDate: String(row.tx_date),
      description: String(row.description),
      categoryType: row.category_type ? String(row.category_type) : null,
      amountCents: Number(row.amount_cents),
      txStatus: row.tx_status as OutboxJob["txStatus"],
      txVersion: Number(row.tx_version),
      sheetImportOrigin: parseSheetImportOrigin(row.sheet_import_origin),
    }));
  },

  async completeOutboxJob(params) {
    const { error } = await supabase.rpc("complete_outbox_job", {
      p_job_id: params.jobId,
      p_spreadsheet_id: params.spreadsheetId,
      p_sheet_gid: params.sheetGid,
      p_sync_tag: params.syncTag,
      p_sheet_row_number: params.sheetRowNumber,
      p_synced_version: params.syncedVersion,
      p_remove_mapping: params.removeMapping ?? false,
      p_clear_import_origin: params.clearImportOrigin ?? false,
    });
    if (error) throw new Error(`complete_outbox_job failed: ${error.message}`);
  },

  async failOutboxJob(jobId, errorMsg) {
    const { error } = await supabase.rpc("fail_outbox_job", {
      p_job_id: jobId,
      p_error: errorMsg,
    });
    if (error) {
      console.error("fail_outbox_job failed:", error.message);
    }
  },
};

const sheets = createGoogleSheetsGateway({
  getAccessToken: () => {
    if (!gcpEmail || !gcpPrivateKey) {
      throw new Error("Missing GCP_SERVICE_ACCOUNT_EMAIL or GCP_PRIVATE_KEY secret");
    }
    return getGoogleAccessToken({
      clientEmail: gcpEmail,
      privateKeyPem: gcpPrivateKey,
    });
  },
});

const handler = createSyncHandler({ syncSecret, repo, sheets });

Deno.serve(handler);
