import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const DEFAULT_HOUSEHOLD_ID = "00000000-0000-4000-8000-000000000001";

export interface SupabaseAuthStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export function getAppEnv() {
  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim() ?? "";
  const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? "";
  const householdId =
    process.env.EXPO_PUBLIC_HOUSEHOLD_ID?.trim() || DEFAULT_HOUSEHOLD_ID;
  const explicitDemo = process.env.EXPO_PUBLIC_DEMO_MODE?.trim().toLowerCase();

  const hasValidSupabaseConfig =
    supabaseUrl.startsWith("https://") &&
    !supabaseUrl.includes("YOUR_PROJECT_REF") &&
    supabaseAnonKey.length > 20 &&
    !supabaseAnonKey.includes("YOUR_SUPABASE_ANON_KEY");

  const demoMode =
    explicitDemo === "true" || !hasValidSupabaseConfig;

  return {
    supabaseUrl,
    supabaseAnonKey,
    householdId,
    demoMode,
    ingestWebhookUrl: hasValidSupabaseConfig
      ? `${supabaseUrl.replace(/\/$/, "")}/functions/v1/ingest-apple-pay`
      : "https://<YOUR_PROJECT_REF>.supabase.co/functions/v1/ingest-apple-pay",
    parseStatementUrl: hasValidSupabaseConfig
      ? `${supabaseUrl.replace(/\/$/, "")}/functions/v1/parse-bank-statement`
      : "",
  };
}

let cachedClient: SupabaseClient | null = null;

/**
 * Returns the singleton Supabase client. Pass `AsyncStorage` from the React
 * Native / Expo layer to enable persisted sessions and automatic token refresh
 * across iOS launches while keeping this module Node-testable under Vitest.
 */
export function getSupabaseClient(
  storage?: SupabaseAuthStorage,
): SupabaseClient {
  if (cachedClient) return cachedClient;
  const env = getAppEnv();
  if (env.demoMode) {
    throw new Error("Supabase client requested while running in demo mode");
  }
  const hasStorage = Boolean(storage);
  cachedClient = createClient(env.supabaseUrl, env.supabaseAnonKey, {
    auth: {
      ...(storage ? { storage } : {}),
      persistSession: hasStorage,
      autoRefreshToken: hasStorage,
      detectSessionInUrl: false,
    },
  });
  return cachedClient;
}
