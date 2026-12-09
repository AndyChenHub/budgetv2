import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

export interface WalletShortcutNativeStatus {
  supported: boolean;
  configured: boolean;
  webhookUrl: string;
  memberName: string;
  lastSavedAt: string;
  tokenHint: string;
}

export const FALLBACK_WALLET_SHORTCUT_STATUS: WalletShortcutNativeStatus = {
  supported: false,
  configured: false,
  webhookUrl: "",
  memberName: "",
  lastSavedAt: "",
  tokenHint: "",
};

interface RawBudgetWalletShortcutModule {
  getStatusAsync(): Promise<Record<string, unknown>>;
  saveCredentialsAsync(
    webhookUrl: string,
    token: string,
    memberName: string,
  ): Promise<Record<string, unknown>>;
  clearCredentialsAsync(): Promise<boolean>;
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

/** Removes the stored `X-Ingest-Token` from iOS Keychain (called automatically on sign-out). */
export async function clearWalletShortcutCredentials(): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod) return false;
  try {
    return await mod.clearCredentialsAsync();
  } catch {
    return false;
  }
}
