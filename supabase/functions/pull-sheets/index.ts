import { createClient } from "@supabase/supabase-js";
import { parseSheetConfig } from "../_shared/domain.ts";
import { getGoogleAccessToken } from "../_shared/google-auth.ts";
import {
  createPullHandler,
  type PullRepository,
  type ReconcileTabResult,
} from "../_shared/pull-handler.ts";
import { createGoogleSheetsGateway } from "../_shared/sheets-client.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const syncSecret = Deno.env.get("SYNC_WORKER_SECRET") ?? "";
const gcpEmail = Deno.env.get("GCP_SERVICE_ACCOUNT_EMAIL") ?? "";
const gcpPrivateKey = Deno.env.get("GCP_PRIVATE_KEY") ?? "";

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false },
});

async function resolveMemberHouseholdByJwt(jwt: string): Promise<string | null> {
  const { data: userData, error: userErr } = await supabase.auth.getUser(jwt);
  if (userErr || !userData.user) {
    return null;
  }
  const { data: memberRow, error: memErr } = await supabase
    .from("members")
    .select("household_id")
    .eq("auth_user_id", userData.user.id)
    .eq("is_active", true)
    .maybeSingle();

  if (memErr || !memberRow?.household_id) {
    return null;
  }
  return String(memberRow.household_id);
}

const repo: PullRepository = {
  async getHousehold(householdId) {
    const { data, error } = await supabase
      .from("households")
      .select("id, categories, sheet_config")
      .eq("id", householdId)
      .maybeSingle();
    if (error) throw new Error(`getHousehold failed (${error.code ?? "db_error"})`);
    if (!data) return null;
    return {
      id: String(data.id),
      categories: Array.isArray(data.categories)
        ? data.categories.map((c) => String(c))
        : [],
      sheetConfig: parseSheetConfig(data.sheet_config),
    };
  },

  async listActiveMembers(householdId) {
    const { data, error } = await supabase
      .from("members")
      .select("id, sheet_code, is_active")
      .eq("household_id", householdId)
      .eq("is_active", true);
    if (error) throw new Error(`listActiveMembers failed (${error.code ?? "db_error"})`);
    return (data ?? []).map((row) => ({
      id: String(row.id),
      sheetCode: typeof row.sheet_code === "string" ? row.sheet_code : "",
      isActive: Boolean(row.is_active),
    }));
  },

  async reconcileTab({ householdId, memberId, sheetGid, tabTitle, rows }) {
    const { data, error } = await supabase.rpc("reconcile_sheet_import_tab", {
      p_household_id: householdId,
      p_member_id: memberId,
      p_sheet_gid: sheetGid,
      p_tab_title: tabTitle,
      p_rows: rows,
    });
    if (error) {
      throw new Error(`reconcile_sheet_import_tab failed (${error.code ?? "db_error"})`);
    }
    const obj = (data ?? {}) as Record<string, unknown>;
    return {
      inserted: Number(obj.inserted ?? 0),
      restored: Number(obj.restored ?? 0),
      removed: Number(obj.removed ?? 0),
      active: Number(obj.active ?? 0),
    } satisfies ReconcileTabResult;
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

const handler = createPullHandler({
  syncSecret,
  resolveMemberHouseholdByJwt,
  repo,
  sheets,
  cooldownMs: 8_000,
});

Deno.serve(handler);
