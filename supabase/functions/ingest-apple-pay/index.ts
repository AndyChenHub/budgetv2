import { createClient } from "@supabase/supabase-js";
import {
  createIngestHandler,
  type IngestRepository,
} from "../_shared/ingest-handler.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false },
});

const repo: IngestRepository = {
  async findMemberByTokenHash(tokenHash) {
    const { data, error } = await supabase
      .from("members")
      .select("id, household_id, is_active, ingest_token_hash")
      .eq("ingest_token_hash", tokenHash)
      .maybeSingle();

    if (error) {
      throw new Error(`member lookup failed: ${error.message}`);
    }
    if (!data) return null;
    return {
      id: data.id,
      householdId: data.household_id,
      isActive: data.is_active,
      ingestTokenHash: data.ingest_token_hash,
    };
  },

  async ingestApplePayTx(params) {
    const { data, error } = await supabase.rpc("ingest_apple_pay_tx", {
      p_household_id: params.householdId,
      p_member_id: params.memberId,
      p_tx_date: params.txDate,
      p_occurred_at: params.occurredAt,
      p_merchant_raw: params.merchantRaw,
      p_description: params.description,
      p_amount_cents: params.amountCents,
      p_card_label: params.cardLabel,
      p_ingest_dedupe_key: params.ingestDedupeKey,
    });
    if (error) {
      throw new Error(`ingest_apple_pay_tx failed: ${error.message}`);
    }
    return data as {
      deduplicated: boolean;
      transaction: Record<string, unknown>;
    };
  },
};

const handler = createIngestHandler({
  repo,
  defaultTimeZone: Deno.env.get("DEFAULT_HOUSEHOLD_TIMEZONE") ?? "Australia/Sydney",
});

Deno.serve(handler);
