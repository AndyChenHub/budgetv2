import type { BudgetTransaction } from "@budget-app/shared";
import { generateRandomBytes, generateUuid, sha256Hex } from "./id";

export const SHORTCUT_AUTOMATION_URL = "shortcuts://create-automation";
export const SHORTCUT_FALLBACK_URL = "shortcuts://";
export const APP_DEEP_LINK_URL = "budgetapp://";
export const INGEST_TOKEN_PREFIX = "bg_";

export const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
export const EMPTY_STRING_SHA256 =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

export const SHORTCUT_TOKEN_PLACEHOLDER = "<PASTE_YOUR_X_INGEST_TOKEN>";
export const SYNTHETIC_TEST_TAP_MERCHANT = "Apple Wallet Test Tap";
export const SYNTHETIC_TEST_TAP_AMOUNT_CENTS = 1;

/**
 * Minimal 2-field JSON payload for the single-action Apple Shortcuts automation.
 * `Content-Type: application/json` is added automatically by Shortcuts when
 * Request Body = JSON, `occurred_at` defaults to the live tap time on the server
 * (in `Australia/Sydney` local date), and `card_label` is optional.
 */
export const SHORTCUT_JSON_TEMPLATE = JSON.stringify(
  {
    merchant: "<Shortcut Input: Merchant>",
    amount: "<Shortcut Input: Amount>",
  },
  null,
  2,
);

const ICLOUD_SHORTCUT_PATH_PATTERN = /^\/shortcuts\/[0-9a-f]{16,64}\/?$/i;

/** Validates a canonical Apple iCloud Shortcut sharing link (`https://www.icloud.com/shortcuts/...`). */
export function isAllowedIcloudShortcutUrl(
  rawUrl: string | null | undefined,
): boolean {
  const trimmed = rawUrl?.trim() ?? "";
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    return (
      parsed.protocol === "https:" &&
      (host === "www.icloud.com" || host === "icloud.com") &&
      ICLOUD_SHORTCUT_PATH_PATTERN.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

/** Returns the configured household iCloud Shortcut link when valid, else `null`. */
export function getSharedShortcutIcloudUrl(
  rawEnv: string | undefined = process.env.EXPO_PUBLIC_SHORTCUT_ICLOUD_URL,
): string | null {
  return isAllowedIcloudShortcutUrl(rawEnv) ? rawEnv!.trim() : null;
}

/**
 * Generates a ready-to-paste natural-language prompt for Apple Shortcuts'
 * built-in "Describe a Shortcut" AI (or an external assistant). Keeps the live
 * `X-Ingest-Token` redacted behind a placeholder unless `includeToken` is
 * explicitly enabled by the user for on-device Apple Shortcuts use.
 */
export function buildShortcutAiPrompt(params: {
  webhookUrl: string;
  token?: string | null;
  includeToken?: boolean;
}): string {
  const cleanUrl = params.webhookUrl.trim();
  const cleanToken = params.token?.trim() ?? "";
  const tokenValue =
    params.includeToken && cleanToken.length > 0
      ? cleanToken
      : SHORTCUT_TOKEN_PLACEHOLDER;

  return [
    'Create a shortcut called "Log to Budget App" that receives a Wallet Transaction as Shortcut Input and has one action: Get Contents of URL.',
    `- URL: ${cleanUrl}`,
    "- Method: POST",
    `- Header: X-Ingest-Token = ${tokenValue}`,
    "- Request Body: JSON with two Text fields:",
    "  - merchant = Shortcut Input (Merchant)",
    "  - amount = Shortcut Input (Amount)",
    "  - (Optional) card_label = Shortcut Input (Card or Pass)",
    "Do not add Format Date or Content-Type header — the server sets the timestamp automatically and JSON body sets Content-Type.",
  ].join("\n");
}

export type WalletConnectPromptState = "unset" | "dismissed" | "completed";

export interface WalletConnectPrefs {
  status: WalletConnectPromptState;
  updatedAt: string | null;
  tokenRotatedAt: string | null;
}

export const DEFAULT_WALLET_CONNECT_PREFS: WalletConnectPrefs = {
  status: "unset",
  updatedAt: null,
  tokenRotatedAt: null,
};

export interface WalletConnectionStatus {
  /** True when at least one real `apple_pay_shortcut` transaction has reached this member's account. */
  verifiedLive: boolean;
  /** True when the user finished the setup sheet or rotated a personal token, awaiting first real tap. */
  markedReady: boolean;
  /** Total `apple_pay_shortcut` entries belonging to this member. */
  shortcutTxCount: number;
  /** ISO timestamp of the newest `apple_pay_shortcut` entry, if any. */
  lastTapAt: string | null;
  /** ISO timestamp of the last self-serve token rotation on this device, if any. */
  tokenRotatedAt: string | null;
  /** True only when the user has zero shortcut taps AND hasn't dismissed or completed setup yet. */
  shouldAutoPrompt: boolean;
  /** Current persisted prompt preference state. */
  promptStatus: WalletConnectPromptState;
}

const BASE64URL_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** Encodes raw bytes to unpadded RFC 4648 base64url without `Buffer`/`btoa` reliance. */
export function encodeBase64Url(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? (bytes[i + 1] ?? 0) : 0;
    const b2 = has2 ? (bytes[i + 2] ?? 0) : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64URL_ALPHABET[(triplet >> 18) & 0x3f];
    out += BASE64URL_ALPHABET[(triplet >> 12) & 0x3f];
    if (has1) out += BASE64URL_ALPHABET[(triplet >> 6) & 0x3f];
    if (has2) out += BASE64URL_ALPHABET[triplet & 0x3f];
  }
  return out;
}

/** Validates a lowercase 64-char SHA-256 hex string and rejects the empty-string hash. */
export function isValidSha256Hex(raw: string | null | undefined): boolean {
  if (typeof raw !== "string") return false;
  const clean = raw.trim().toLowerCase();
  return SHA256_HEX_PATTERN.test(clean) && clean !== EMPTY_STRING_SHA256;
}

/**
 * Generates a 256-bit CSPRNG `X-Ingest-Token` (`bg_<43 base64url chars>`) and
 * its lowercase SHA-256 hex digest. Keep `token` strictly ephemeral in memory;
 * persist ONLY `tokenHash` in Postgres.
 */
export async function generateIngestTokenPair(options?: {
  randomBytes?: (n: number) => Uint8Array;
  digestSha256?: (input: string) => Promise<string>;
}): Promise<{ token: string; tokenHash: string }> {
  const getBytes = options?.randomBytes ?? generateRandomBytes;
  const digest = options?.digestSha256 ?? sha256Hex;
  const raw = getBytes(32);
  if (raw.length !== 32) {
    throw new Error("Expected 32 cryptographically random bytes");
  }
  const token = `${INGEST_TOKEN_PREFIX}${encodeBase64Url(raw)}`;
  const tokenHash = (await digest(token)).trim().toLowerCase();
  if (!isValidSha256Hex(tokenHash)) {
    throw new Error("Generated invalid SHA-256 token hash");
  }
  return { token, tokenHash };
}

/** Masks a generated token for safe glance display (shows prefix + last 4 chars). */
export function maskIngestToken(token: string): string {
  const clean = token.trim();
  if (clean.length <= 12) return "••••••••";
  return `${clean.slice(0, 7)}••••••••••••${clean.slice(-4)}`;
}

export function getWalletConnectStorageKey(
  isDemo: boolean,
  authUserId: string | null | undefined,
  memberId?: string | null,
): string {
  const base = "budget_app_wallet_connect_v1";
  if (isDemo) {
    return memberId ? `${base}:demo:${memberId}` : `${base}:demo`;
  }
  return authUserId ? `${base}:${authUserId}` : base;
}

export function parseWalletConnectPrefs(
  raw: string | null | undefined,
): WalletConnectPrefs {
  if (!raw) return { ...DEFAULT_WALLET_CONNECT_PREFS };
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const status: WalletConnectPromptState =
      parsed.status === "dismissed" || parsed.status === "completed"
        ? parsed.status
        : "unset";
    const updatedAt =
      typeof parsed.updatedAt === "string" && parsed.updatedAt.trim().length > 0
        ? parsed.updatedAt.trim()
        : null;
    const tokenRotatedAt =
      typeof parsed.tokenRotatedAt === "string" &&
      parsed.tokenRotatedAt.trim().length > 0
        ? parsed.tokenRotatedAt.trim()
        : null;
    return { status, updatedAt, tokenRotatedAt };
  } catch {
    return { ...DEFAULT_WALLET_CONNECT_PREFS };
  }
}

export type WalletStatusTransaction = Pick<
  BudgetTransaction,
  "source" | "status" | "occurredAt"
> &
  Partial<
    Pick<BudgetTransaction, "amountCents" | "description" | "merchantRaw">
  >;

/**
 * Returns true for synthetic `$0.01` server-connection test rows emitted by
 * `sendApplePayTestTap()` so direct webhook checks never masquerade as a
 * verified physical Apple Pay Shortcut tap.
 */
export function isSyntheticWalletTestTap(
  tx: WalletStatusTransaction,
): boolean {
  if (tx.source !== "apple_pay_shortcut") return false;
  if (tx.amountCents !== SYNTHETIC_TEST_TAP_AMOUNT_CENTS) return false;
  const expected = SYNTHETIC_TEST_TAP_MERCHANT.toLowerCase();
  const description = tx.description?.trim().toLowerCase() ?? "";
  const merchantRaw = tx.merchantRaw?.trim().toLowerCase() ?? "";
  return description === expected || merchantRaw === expected;
}

/**
 * Derives live Apple Pay Shortcut connectivity purely from the signed-in
 * member's own non-test transactions and local setup preferences.
 */
export function deriveWalletConnectionStatus(
  myTransactions: ReadonlyArray<WalletStatusTransaction>,
  prefs: WalletConnectPrefs,
): WalletConnectionStatus {
  let shortcutTxCount = 0;
  let lastTapMs = -1;
  let lastTapAt: string | null = null;

  for (const tx of myTransactions) {
    if (tx.source !== "apple_pay_shortcut") continue;
    if (isSyntheticWalletTestTap(tx)) continue;
    shortcutTxCount += 1;
    const ms = Date.parse(tx.occurredAt);
    if (!Number.isNaN(ms) && ms > lastTapMs) {
      lastTapMs = ms;
      lastTapAt = tx.occurredAt;
    } else if (lastTapAt === null && tx.occurredAt) {
      lastTapAt = tx.occurredAt;
    }
  }

  const verifiedLive = shortcutTxCount > 0;
  const markedReady =
    prefs.status === "completed" || prefs.tokenRotatedAt !== null;

  return {
    verifiedLive,
    markedReady,
    shortcutTxCount,
    lastTapAt,
    tokenRotatedAt: prefs.tokenRotatedAt,
    shouldAutoPrompt: !verifiedLive && prefs.status === "unset",
    promptStatus: prefs.status,
  };
}

/** Restricts client-triggered test POSTs to HTTPS endpoints or loopback dev hosts. */
export function isAllowedWebhookUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") return true;
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export type TestTapResult =
  | { ok: true; deduplicated: boolean }
  | { ok: false; error: string };

/**
 * Sends a throwaway `$0.01` verification webhook POST to `ingest-apple-pay`
 * using the caller's ephemeral `X-Ingest-Token` so users can confirm end-to-end
 * delivery without spending money.
 */
export async function sendApplePayTestTap(params: {
  webhookUrl: string;
  token: string;
  merchant?: string;
  amount?: string;
  cardLabel?: string;
  fetchImpl?: typeof fetch;
  now?: Date;
  eventId?: string;
}): Promise<TestTapResult> {
  const url = params.webhookUrl.trim();
  if (!isAllowedWebhookUrl(url)) {
    return {
      ok: false,
      error: "Invalid webhook URL (must use HTTPS).",
    };
  }
  const token = params.token.trim();
  if (token.length === 0 || token.length > 256) {
    return {
      ok: false,
      error: "Generate or paste your personal X-Ingest-Token first.",
    };
  }

  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== "function") {
    return { ok: false, error: "Network client unavailable on this device." };
  }

  const now = params.now ?? new Date();
  const eventId = params.eventId ?? `setup-test-${generateUuid()}`;

  let res: Response;
  try {
    res = await fetchFn(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Ingest-Token": token,
      },
      body: JSON.stringify({
        merchant: params.merchant ?? SYNTHETIC_TEST_TAP_MERCHANT,
        amount: params.amount ?? "$0.01",
        card_label: params.cardLabel ?? "Apple Wallet",
        occurred_at: now.toISOString(),
        client_event_id: eventId,
      }),
    });
  } catch {
    return {
      ok: false,
      error:
        "Could not reach webhook. On iPhone verify internet access; in a desktop web browser, run the test directly from Apple Shortcuts.",
    };
  }

  let body: Record<string, unknown> = {};
  try {
    const json: unknown = await res.json();
    if (json && typeof json === "object" && !Array.isArray(json)) {
      body = json as Record<string, unknown>;
    }
  } catch {
    // Non-JSON error body handled via HTTP status below.
  }

  if (res.status === 201 || res.status === 200) {
    return { ok: true, deduplicated: Boolean(body.deduplicated) };
  }
  if (res.status === 401) {
    return {
      ok: false,
      error:
        "Token was rejected (401). Generate a fresh token above or double-check the pasted value.",
    };
  }
  const serverErr =
    typeof body.error === "string" && body.error.trim().length > 0
      ? body.error.trim()
      : `Webhook returned HTTP ${res.status}.`;
  return { ok: false, error: serverErr };
}

/** Formats a compact friendly label for the last received Apple Pay tap date. */
export function formatLastTapDate(
  iso: string | null | undefined,
  options?: { timeZone?: string },
): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  try {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      ...(options?.timeZone ? { timeZone: options.timeZone } : {}),
    }).format(new Date(ms));
  } catch {
    return iso.slice(0, 10);
  }
}
