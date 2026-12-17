import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

export interface WalletShortcutNativeStatus {
  supported: boolean;
  configured: boolean;
  webhookUrl: string;
  memberName: string;
  lastSavedAt: string;
  tokenHint: string;
  /** Number of offline/unflushed Apple Pay taps currently queued safely on this iPhone. */
  pendingTapCount: number;
}

export const FALLBACK_WALLET_SHORTCUT_STATUS: WalletShortcutNativeStatus = {
  supported: false,
  configured: false,
  webhookUrl: "",
  memberName: "",
  lastSavedAt: "",
  tokenHint: "",
  pendingTapCount: 0,
};

export interface WalletShortcutFlushResult {
  supported: boolean;
  configured: boolean;
  flushed: number;
  dropped: number;
  remaining: number;
  unauthorized: boolean;
}

export const FALLBACK_WALLET_FLUSH_RESULT: WalletShortcutFlushResult = {
  supported: false,
  configured: false,
  flushed: 0,
  dropped: 0,
  remaining: 0,
  unauthorized: false,
};

interface RawBudgetWalletShortcutModule {
  getStatusAsync(): Promise<Record<string, unknown>>;
  saveCredentialsAsync(
    webhookUrl: string,
    token: string,
    memberName: string,
  ): Promise<Record<string, unknown>>;
  clearCredentialsAsync(): Promise<boolean>;
  flushPendingTapsAsync?: () => Promise<Record<string, unknown>>;
}

let cachedModule: RawBudgetWalletShortcutModule | null | undefined;

function getNativeModule(): RawBudgetWalletShortcutModule | null {
  if (Platform.OS !== "ios") return null;
  if (cachedModule !== undefined) return cachedModule;
  try {
    cachedModule =
      requireOptionalNativeModule<RawBudgetWalletShortcutModule>(
        "BudgetWalletShortcut",
      ) ?? null;
  } catch {
    cachedModule = null;
  }
  return cachedModule;
}

function toNonNegativeInt(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function normalizeStatus(raw: unknown): WalletShortcutNativeStatus {
  if (!raw || typeof raw !== "object") {
    return { ...FALLBACK_WALLET_SHORTCUT_STATUS };
  }
  const o = raw as Record<string, unknown>;
  const supported = Boolean(o.supported);
  const configured = supported && Boolean(o.configured);
  return {
    supported,
    configured,
    webhookUrl: configured ? String(o.webhookUrl ?? "").trim() : "",
    memberName: configured ? String(o.memberName ?? "").trim() : "",
    lastSavedAt: configured ? String(o.lastSavedAt ?? "").trim() : "",
    tokenHint: configured ? String(o.tokenHint ?? "").trim() : "",
    pendingTapCount: supported ? toNonNegativeInt(o.pendingTapCount) : 0,
  };
}

function normalizeFlushResult(raw: unknown): WalletShortcutFlushResult {
  if (!raw || typeof raw !== "object") {
    return { ...FALLBACK_WALLET_FLUSH_RESULT };
  }
  const o = raw as Record<string, unknown>;
  return {
    supported: true,
    configured: Boolean(o.configured),
    flushed: toNonNegativeInt(o.flushed),
    dropped: toNonNegativeInt(o.dropped),
    remaining: toNonNegativeInt(o.remaining),
    unauthorized: Boolean(o.unauthorized),
  };
}

/** Reads whether the native iOS Keychain stores credentials for `LogApplePayTapIntent`. Never reads back raw tokens. */
export async function readWalletShortcutStatus(): Promise<WalletShortcutNativeStatus> {
  const mod = getNativeModule();
  if (!mod) return { ...FALLBACK_WALLET_SHORTCUT_STATUS };
  try {
    return normalizeStatus(await mod.getStatusAsync());
  } catch {
    return { ...FALLBACK_WALLET_SHORTCUT_STATUS };
  }
}

/** Persists the HTTPS webhook URL and `X-Ingest-Token` into iOS Keychain for the native `Log Apple Pay Tap` action. */
export async function saveWalletShortcutCredentials(params: {
  webhookUrl: string;
  token: string;
  memberName: string;
}): Promise<WalletShortcutNativeStatus> {
  const mod = getNativeModule();
  if (!mod) return { ...FALLBACK_WALLET_SHORTCUT_STATUS };
  const url = params.webhookUrl.trim();
  const token = params.token.trim();
  if (!url.toLowerCase().startsWith("https://")) {
    throw new Error("Webhook URL must use HTTPS.");
  }
  if (token.length === 0 || token.length > 256) {
    throw new Error("Ingest token must be between 1 and 256 characters.");
  }
  const raw = await mod.saveCredentialsAsync(
    url,
    token,
    params.memberName.trim().slice(0, 80),
  );
  return normalizeStatus(raw);
}

/**
 * Flushes any offline/queued Apple Pay taps persisted by `LogApplePayTapIntent`
 * straight to `ingest-apple-pay` using the iPhone Keychain `X-Ingest-Token`.
 * Safe to call even while signed out of Supabase Auth; gracefully no-ops on web
 * or older IPA binaries that do not expose `flushPendingTapsAsync`.
 */
export async function flushPendingWalletTaps(): Promise<WalletShortcutFlushResult> {
  const mod = getNativeModule();
  if (!mod || typeof mod.flushPendingTapsAsync !== "function") {
    return { ...FALLBACK_WALLET_FLUSH_RESULT };
  }
  try {
    return normalizeFlushResult(await mod.flushPendingTapsAsync());
  } catch {
    return { ...FALLBACK_WALLET_FLUSH_RESULT };
  }
}

/** Removes the stored `X-Ingest-Token` from iOS Keychain (used when another account signs in on this iPhone or when the user explicitly disconnects). */
export async function clearWalletShortcutCredentials(): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod) return false;
  try {
    return await mod.clearCredentialsAsync();
  } catch {
    return false;
  }
}

export const WALLET_SHORTCUT_OWNER_STORAGE_KEY =
  "budget_app_wallet_shortcut_owner_uid_v1";

export interface WalletShortcutKeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export async function readWalletShortcutOwnerUid(
  storage: WalletShortcutKeyValueStorage,
): Promise<string | null> {
  try {
    const raw = await storage.getItem(WALLET_SHORTCUT_OWNER_STORAGE_KEY);
    const trimmed = raw?.trim() ?? "";
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

export async function writeWalletShortcutOwnerUid(
  storage: WalletShortcutKeyValueStorage,
  authUserId: string,
): Promise<void> {
  const trimmed = authUserId.trim();
  if (!trimmed) return;
  try {
    await storage.setItem(WALLET_SHORTCUT_OWNER_STORAGE_KEY, trimmed);
  } catch {
    // Non-fatal: Keychain token still works even if AsyncStorage write fails.
  }
}

export async function removeWalletShortcutOwnerUid(
  storage: WalletShortcutKeyValueStorage,
): Promise<void> {
  try {
    await storage.removeItem(WALLET_SHORTCUT_OWNER_STORAGE_KEY);
  } catch {
    // Ignore storage cleanup failure.
  }
}

/**
 * Records the current user as the owner of an existing Keychain token if no
 * owner UID was persisted yet (e.g., upgrading from a build before owner tracking).
 */
export async function recordWalletShortcutOwnerIfMissing(params: {
  storage: WalletShortcutKeyValueStorage;
  authUserId: string;
  readStatus?: () => Promise<WalletShortcutNativeStatus>;
}): Promise<boolean> {
  const cleanUid = params.authUserId.trim();
  if (!cleanUid) return false;

  const existingOwner = await readWalletShortcutOwnerUid(params.storage);
  if (existingOwner) return false;

  const readStatus = params.readStatus ?? readWalletShortcutStatus;
  const status = await readStatus();
  if (!status.supported || !status.configured) return false;

  await writeWalletShortcutOwnerUid(params.storage, cleanUid);
  return true;
}

export type ReconcileWalletShortcutOwnerOutcome =
  | "unsupported"
  | "unconfigured"
  | "kept"
  | "backfilled"
  | "pending_member"
  | "cleared"
  | "clear_failed"
  | "stale";

/**
 * Keeps the iPhone Keychain `X-Ingest-Token` unchanged across sign-out/sign-in
 * for the same account so background Apple Pay Shortcuts always keep logging,
 * while flushing any pending offline taps belonging to the previous owner and
 * clearing Keychain credentials automatically if a *different* account signs in
 * on the same device.
 */
export async function reconcileWalletShortcutOwner(params: {
  storage: WalletShortcutKeyValueStorage;
  authUserId: string;
  previousAuthUserId?: string | null;
  memberDisplayName?: string | null;
  otherMemberDisplayNames?: ReadonlyArray<string>;
  isStale?: () => boolean;
  readStatus?: () => Promise<WalletShortcutNativeStatus>;
  flushPendingTaps?: () => Promise<WalletShortcutFlushResult>;
  clearCredentials?: () => Promise<boolean>;
}): Promise<ReconcileWalletShortcutOwnerOutcome> {
  const cleanUid = params.authUserId.trim();
  if (!cleanUid || params.isStale?.()) return "stale";

  const readStatus = params.readStatus ?? readWalletShortcutStatus;
  const flushPendingTaps = params.flushPendingTaps ?? flushPendingWalletTaps;
  const clearCredentials =
    params.clearCredentials ?? clearWalletShortcutCredentials;

  const status = await readStatus();
  if (params.isStale?.()) return "stale";
  if (!status.supported) return "unsupported";

  const storedOwner = await readWalletShortcutOwnerUid(params.storage);
  if (params.isStale?.()) return "stale";

  if (!status.configured) {
    if (storedOwner !== null) {
      await removeWalletShortcutOwnerUid(params.storage);
    }
    return "unconfigured";
  }

  const flushThenClear = async (
    removeOwner: boolean,
  ): Promise<ReconcileWalletShortcutOwnerOutcome> => {
    // Best-effort deliver any offline taps queued under the previous owner's
    // Keychain token before wiping it for the newly signed-in household member.
    await flushPendingTaps().catch(() => ({ ...FALLBACK_WALLET_FLUSH_RESULT }));
    if (params.isStale?.()) return "stale";

    const cleared = await clearCredentials();
    if (params.isStale?.()) return "stale";
    if (cleared) {
      if (removeOwner) {
        await removeWalletShortcutOwnerUid(params.storage);
      }
      return "cleared";
    }
    const after = await readStatus();
    if (params.isStale?.()) return "stale";
    if (!after.configured) {
      if (removeOwner) {
        await removeWalletShortcutOwnerUid(params.storage);
      }
      return "cleared";
    }
    return "clear_failed";
  };

  const prevUid = params.previousAuthUserId?.trim() ?? "";
  const switchedInSession = prevUid.length > 0 && prevUid !== cleanUid;

  if (storedOwner !== null) {
    if (storedOwner === cleanUid) {
      return "kept";
    }
    return flushThenClear(true);
  }

  if (switchedInSession) {
    return flushThenClear(false);
  }

  // Legacy upgrade: Keychain token exists without a stored owner UID yet.
  // Wait for the linked member profile before claiming or clearing ownership.
  const currentName = params.memberDisplayName?.trim().toLowerCase() ?? "";
  if (!currentName) {
    return "pending_member";
  }

  const storedName = status.memberName.trim().toLowerCase();
  if (storedName.length > 0 && storedName !== currentName) {
    if (params.otherMemberDisplayNames !== undefined) {
      const otherNames = new Set(
        params.otherMemberDisplayNames
          .map((n) => n.trim().toLowerCase())
          .filter((n) => n.length > 0),
      );
      // Only clear if the legacy Keychain memberName matches another household
      // member; renaming your own display name must never wipe your private key.
      if (otherNames.has(storedName)) {
        return flushThenClear(false);
      }
    } else {
      return flushThenClear(false);
    }
  }

  await writeWalletShortcutOwnerUid(params.storage, cleanUid);
  return "backfilled";
}
