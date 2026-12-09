import {
  DEFAULT_GITHUB_REPO,
  compareAppVersions,
  normalizeGithubRepo,
  parseVersionTag,
} from "./appUpdate";

export const OTA_RELEASE_TAG = "ota-latest";
export const OTA_PREFS_STORAGE_KEY = "budget_app_ota_prefs_v1";
export const AUTO_CHECK_COOLDOWN_MS = 5 * 60 * 1000;
export const MIN_OTA_BUNDLE_BYTES = 1024;
export const MAX_OTA_BUNDLE_BYTES = 45 * 1024 * 1024;

const RUNTIME_KEY_PATTERN = /^rt-[0-9a-f]{12}$/i;
const COMMIT_SHA_PATTERN = /^[0-9a-f]{7,40}$/i;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/i;
const UNSAFE_URL_PATH_PATTERN = /(?:%2e%2e|\.\.|%2e\.|\.%2e|%2f|%5c|\\)/i;
const MANIFEST_TIMEOUT_MS = 10_000;

/** Maps raw OTA network, HTTP, hash, or runtime messages to calm, plain-English copy. */
export function friendlyOtaError(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "Couldn't complete the update right now. Please try again later.";
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes("metro live reload") || lower.includes("debug")) {
    return "In-app updates are only available in the installed release build of the app.";
  }
  if (
    lower.includes("installed ios release") ||
    lower.includes("installed budget app release")
  ) {
    return "In-app updates are only available in the installed iOS app.";
  }
  if (lower.includes("cors") || lower.includes("web preview")) {
    return "Update checks aren't available in the web preview. Check from the iOS app instead.";
  }
  if (
    lower.includes("timed out") ||
    lower.includes("timeout") ||
    lower.includes("abort")
  ) {
    return "The update check timed out. Check your connection and try again.";
  }
  if (
    lower.includes("rate limit") ||
    /\b(?:http\s*)?(?:403|429)\b/.test(lower)
  ) {
    return "Updates are temporarily busy. Please try again in a few minutes.";
  }
  if (
    /\b(?:http\s*)?5\d{2}\b/.test(lower) ||
    lower.includes("service unavailable")
  ) {
    return "The update server is temporarily unavailable. Please try again shortly.";
  }
  if (/\b(?:http\s*)?4\d{2}\b/.test(lower)) {
    return "Couldn't check for updates right now. Please try again later.";
  }
  if (
    lower.includes("sha-256") ||
    lower.includes("sha256") ||
    lower.includes("checksum") ||
    lower.includes("hash") ||
    lower.includes("signature") ||
    lower.includes("integrity") ||
    lower.includes("hermes") ||
    lower.includes("magic")
  ) {
    return "The downloaded update couldn't be verified, so your current version was kept. Please try again.";
  }
  if (lower.includes("untrusted") || lower.includes("blocked")) {
    return "This update link couldn't be verified and was skipped for your safety.";
  }
  if (
    lower.includes("network") ||
    lower.includes("failed to fetch") ||
    lower.includes("load failed") ||
    lower.includes("could not reach") ||
    lower.includes("offline") ||
    lower.includes("internet")
  ) {
    return "You appear to be offline or the update service couldn't be reached. Try again when connected.";
  }
  if (
    lower.includes("manifest") ||
    lower.includes("schema") ||
    lower.includes("metadata")
  ) {
    return "The update details couldn't be read right now. Please try again later.";
  }
  if (lower.includes("reload")) {
    return "The update is ready, but the app couldn't restart automatically. Close and reopen the app to apply it.";
  }
  if (lower.includes("clear") || lower.includes("revert")) {
    return "Couldn't restore the bundled version right now. Please restart the app and try again.";
  }
  return "Couldn't complete the update right now. Please try again later.";
}

export type OtaBundleFormat = "hbc" | "js";

export interface OtaManifest {
  schemaVersion: 1;
  channel: string;
  platform: "ios";
  version: string;
  runtimeKey: string;
  sha: string;
  shortSha: string;
  message: string;
  publishedAt: string;
  bundleUrl: string;
  bundleFileName: string;
  bundleSha256: string;
  bundleSize: number;
  format: OtaBundleFormat;
}

export interface NativeOtaMetadata {
  version: string;
  sha: string;
  message: string;
  publishedAt: string;
  installedAt: string;
  bundleSha256: string;
  bundleFileName: string;
  bundleSize: number;
  format: OtaBundleFormat;
  runtimeKey: string;
  installedOnIpaVersion: string;
  installedOnIpaBuild: string;
  healthy: boolean;
  pendingAttempts: number;
}

export interface NativeOtaRollback {
  sha: string;
  version: string;
  reason: string;
  at: string;
}

export interface NativeOtaState {
  supported: boolean;
  isDebug: boolean;
  bundledVersion: string;
  bundledBuild: string;
  bundledCommitSha: string;
  runtimeKey: string;
  githubRepo: string;
  bootedFromOta: boolean;
  bootedBundleSha: string;
  activeOta: NativeOtaMetadata | null;
  rollback: NativeOtaRollback | null;
}

export type OtaDownloadPhase =
  | "downloading"
  | "verifying"
  | "installed"
  | "reloading";

export interface OtaDownloadProgress {
  percent: number;
  bytesWritten: number;
  totalBytes: number;
  phase: OtaDownloadPhase;
}

export interface OtaPrefs {
  autoUpdate: boolean;
  lastCheckedAt: string | null;
  dismissedReadySha: string | null;
  skippedAutoSha: string | null;
}

export const DEFAULT_OTA_PREFS: OtaPrefs = {
  autoUpdate: true,
  lastCheckedAt: null,
  dismissedReadySha: null,
  skippedAutoSha: null,
};

export type OtaUpToDateReason =
  | "ota_current"
  | "ota_newer"
  | "bundled_current"
  | "bundled_newer";

export type OtaEvaluationResult =
  | {
      status: "update_available";
      manifest: OtaManifest;
      previouslyRolledBack: boolean;
    }
  | {
      status: "ready_to_reload";
      manifest: OtaManifest;
      stagedOta: NativeOtaMetadata;
    }
  | {
      status: "up_to_date";
      manifest: OtaManifest;
      reason: OtaUpToDateReason;
    }
  | {
      status: "native_update_required";
      manifest: OtaManifest;
      localRuntimeKey: string;
      reason: string;
    };

export type OtaCheckResult =
  | (OtaEvaluationResult & { checkedAt: string })
  | {
      status: "not_published";
      checkedAt: string;
    }
  | {
      status: "error";
      message: string;
      checkedAt: string;
    };

export type SideloadStore = "sidestore" | "altstore" | "flarestore";

export function getOtaManifestUrl(repo = DEFAULT_GITHUB_REPO): string {
  const slug = normalizeGithubRepo(repo);
  return `https://github.com/${slug}/releases/download/${OTA_RELEASE_TAG}/ota-manifest.json`;
}

export function getGithubRepoUrl(repo = DEFAULT_GITHUB_REPO): string {
  const slug = normalizeGithubRepo(repo);
  return `https://github.com/${slug}`;
}

/**
 * Initial OTA bundle downloads must originate strictly from HTTPS on `github.com`
 * under `/<expectedRepo>/releases/download/`. Matches `GithubOtaStore.swift`.
 */
export function isAllowedOtaBundleUrl(
  rawUrl: string,
  expectedRepo = DEFAULT_GITHUB_REPO,
): boolean {
  try {
    const trimmed = rawUrl.trim();
    if (!trimmed) return false;
    const slug = normalizeGithubRepo(expectedRepo).toLowerCase();
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return false;
    if (parsed.hostname.toLowerCase() !== "github.com") return false;
    if (parsed.username || parsed.password) return false;
    // Reject literal and percent-encoded traversal segments prior to URL normalization/prefix checks.
    const afterScheme = trimmed.slice("https://".length);
    const pathStart = afterScheme.indexOf("/");
    if (pathStart === -1) return false;
    const rawPath = afterScheme.slice(pathStart).split(/[?#]/, 1)[0] ?? "";
    if (
      UNSAFE_URL_PATH_PATTERN.test(rawPath) ||
      UNSAFE_URL_PATH_PATTERN.test(parsed.pathname)
    ) {
      return false;
    }
    const expectedPrefix = `/${slug}/releases/download/`;
    const lowerPath = parsed.pathname.toLowerCase();
    return (
      lowerPath.startsWith(expectedPrefix) &&
      lowerPath.length > expectedPrefix.length
    );
  } catch {
    return false;
  }
}

export function buildCacheBustedBundleUrl(
  bundleUrl: string,
  bundleSha256: string,
): string {
  const parsed = new URL(bundleUrl.trim());
  parsed.searchParams.set("sha", bundleSha256.trim().toLowerCase().slice(0, 12));
  return parsed.toString();
}

export function parseOtaManifest(
  raw: unknown,
  expectedRepo = DEFAULT_GITHUB_REPO,
): { ok: true; manifest: OtaManifest } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Invalid OTA manifest JSON object." };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== 1) {
    return {
      ok: false,
      error: `Unsupported OTA manifest schema (${String(obj.schemaVersion ?? "missing")}).`,
    };
  }
  if (obj.platform !== "ios") {
    return {
      ok: false,
      error: `Unsupported OTA platform (${String(obj.platform ?? "missing")}).`,
    };
  }

  const rawVersion = String(obj.version ?? "").trim();
  const parsedVer = parseVersionTag(rawVersion);
  if (!parsedVer) {
    return { ok: false, error: `Invalid OTA version "${rawVersion}".` };
  }
  const normalizedVersion = `${parsedVer.major}.${parsedVer.minor}.${parsedVer.patch}`;

  const runtimeKey = String(obj.runtimeKey ?? "").trim().toLowerCase();
  if (!RUNTIME_KEY_PATTERN.test(runtimeKey)) {
    return { ok: false, error: "OTA manifest has an invalid runtimeKey." };
  }

  const sha = String(obj.sha ?? "").trim().toLowerCase();
  if (!COMMIT_SHA_PATTERN.test(sha)) {
    return { ok: false, error: "OTA manifest has an invalid commit SHA." };
  }

  const bundleSha256 = String(obj.bundleSha256 ?? "").trim().toLowerCase();
  if (!SHA256_HEX_PATTERN.test(bundleSha256)) {
    return {
      ok: false,
      error: "OTA manifest is missing a valid 64-character SHA-256 checksum.",
    };
  }

  const bundleSize = Number(obj.bundleSize);
  if (
    !Number.isSafeInteger(bundleSize) ||
    bundleSize < MIN_OTA_BUNDLE_BYTES ||
    bundleSize > MAX_OTA_BUNDLE_BYTES
  ) {
    return { ok: false, error: "OTA bundle size is outside safe bounds." };
  }

  const rawFormat = String(obj.format ?? "").trim().toLowerCase();
  if (rawFormat !== "hbc" && rawFormat !== "js") {
    return { ok: false, error: `Unsupported OTA bundle format "${rawFormat}".` };
  }

  const bundleUrl = String(obj.bundleUrl ?? "").trim();
  if (!isAllowedOtaBundleUrl(bundleUrl, expectedRepo)) {
    return {
      ok: false,
      error: "Blocked untrusted OTA bundle URL outside this GitHub repository.",
    };
  }

  const rawFileName = String(obj.bundleFileName ?? "").trim();
  const bundleFileName =
    rawFileName && !/[\\/]|\.\./.test(rawFileName)
      ? rawFileName
      : rawFormat === "hbc"
        ? "budget-ios-ota.hbc"
        : "budget-ios-ota.jsbundle";

  const message = String(obj.message ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);

  const publishedAt =
    typeof obj.publishedAt === "string" ? obj.publishedAt.trim().slice(0, 40) : "";

  const channel =
    typeof obj.channel === "string" && obj.channel.trim().length > 0
      ? obj.channel.trim().slice(0, 32)
      : "production";

  return {
    ok: true,
    manifest: {
      schemaVersion: 1,
      channel,
      platform: "ios",
      version: normalizedVersion,
      runtimeKey,
      sha,
      shortSha: sha.slice(0, 7),
      message,
      publishedAt,
      bundleUrl,
      bundleFileName,
      bundleSha256,
      bundleSize,
      format: rawFormat,
    },
  };
}

export function sameCommitSha(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = (a ?? "").trim().toLowerCase();
  const right = (b ?? "").trim().toLowerCase();
  if (left.length < 7 || right.length < 7) return false;
  return left.startsWith(right) || right.startsWith(left);
}

export function evaluateOtaManifest(
  manifest: OtaManifest,
  localState: Pick<
    NativeOtaState,
    | "bundledVersion"
    | "bundledCommitSha"
    | "runtimeKey"
    | "bootedBundleSha"
    | "activeOta"
    | "rollback"
  >,
): OtaEvaluationResult {
  const localRuntime = localState.runtimeKey.trim().toLowerCase();
  if (localRuntime.length === 0 || manifest.runtimeKey !== localRuntime) {
    return {
      status: "native_update_required",
      manifest,
      localRuntimeKey: localRuntime,
      reason:
        localRuntime.length === 0
          ? "This build is missing a native runtime key, so automatic in-app updates are disabled. Install the newest .ipa release instead."
          : "This update changes native iOS code or packages. Install the newest .ipa once, then automatic in-app updates resume.",
    };
  }

  const manifestSemver = parseVersionTag(manifest.version, 0);
  const bundledSemver = parseVersionTag(localState.bundledVersion, 0);
  if (
    manifestSemver &&
    bundledSemver &&
    compareAppVersions(manifestSemver, bundledSemver) < 0
  ) {
    return {
      status: "up_to_date",
      manifest,
      reason: "bundled_newer",
    };
  }

  const active = localState.activeOta;
  if (active) {
    const activeHash = active.bundleSha256.trim().toLowerCase();
    const matchesBundle =
      activeHash === manifest.bundleSha256 ||
      (sameCommitSha(active.sha, manifest.sha) &&
        active.format === manifest.format);
    if (matchesBundle) {
      const bootedHash = localState.bootedBundleSha.trim().toLowerCase();
      if (bootedHash.length > 0 && bootedHash === activeHash) {
        return {
          status: "up_to_date",
          manifest,
          reason: "ota_current",
        };
      }
      return {
        status: "ready_to_reload",
        manifest,
        stagedOta: active,
      };
    }

    const activeSemver = parseVersionTag(active.version, 0);
    if (
      manifestSemver &&
      activeSemver &&
      compareAppVersions(manifestSemver, activeSemver) < 0
    ) {
      return {
        status: "up_to_date",
        manifest,
        reason: "ota_newer",
      };
    }
  }

  if (
    !active &&
    sameCommitSha(localState.bundledCommitSha, manifest.sha)
  ) {
    return {
      status: "up_to_date",
      manifest,
      reason: "bundled_current",
    };
  }

  const previouslyRolledBack = Boolean(
    localState.rollback && sameCommitSha(localState.rollback.sha, manifest.sha),
  );

  return {
    status: "update_available",
    manifest,
    previouslyRolledBack,
  };
}

export function shouldAutoDownloadManifest(
  evaluation: OtaEvaluationResult,
  prefs: OtaPrefs,
  state: Pick<NativeOtaState, "supported" | "isDebug">,
): boolean {
  if (!state.supported || state.isDebug) return false;
  if (!prefs.autoUpdate) return false;
  if (evaluation.status !== "update_available") return false;
  if (evaluation.previouslyRolledBack) return false;
  if (
    prefs.skippedAutoSha &&
    sameCommitSha(prefs.skippedAutoSha, evaluation.manifest.sha)
  ) {
    return false;
  }
  return true;
}

export function parseOtaPrefs(raw: string | null | undefined): OtaPrefs {
  if (!raw) return { ...DEFAULT_OTA_PREFS };
  try {
    const parsed = JSON.parse(raw) as Partial<Record<keyof OtaPrefs, unknown>>;
    return {
      autoUpdate:
        typeof parsed.autoUpdate === "boolean"
          ? parsed.autoUpdate
          : DEFAULT_OTA_PREFS.autoUpdate,
      lastCheckedAt:
        typeof parsed.lastCheckedAt === "string" &&
        parsed.lastCheckedAt.length > 0
          ? parsed.lastCheckedAt
          : null,
      dismissedReadySha:
        typeof parsed.dismissedReadySha === "string" &&
        parsed.dismissedReadySha.length > 0
          ? parsed.dismissedReadySha
          : null,
      skippedAutoSha:
        typeof parsed.skippedAutoSha === "string" &&
        parsed.skippedAutoSha.length > 0
          ? parsed.skippedAutoSha
          : null,
    };
  } catch {
    return { ...DEFAULT_OTA_PREFS };
  }
}

export function shouldRunAutoCheck(
  prefs: OtaPrefs,
  nowMs = Date.now(),
  cooldownMs = AUTO_CHECK_COOLDOWN_MS,
): boolean {
  if (!prefs.lastCheckedAt) return true;
  const lastMs = Date.parse(prefs.lastCheckedAt);
  if (!Number.isFinite(lastMs)) return true;
  return nowMs - lastMs >= cooldownMs;
}

export function buildSideloadStoreUrl(
  store: SideloadStore,
  sourceJsonUrl: string,
): string {
  const encoded = encodeURIComponent(sourceJsonUrl.trim());
  switch (store) {
    case "sidestore":
      return `sidestore://source?url=${encoded}`;
    case "altstore":
      return `altstore://source?url=${encoded}`;
    case "flarestore":
      return `flarestore://source?url=${encoded}`;
  }
}

export function formatShortSha(sha: string | null | undefined): string {
  const clean = (sha ?? "").trim().toLowerCase();
  if (!clean) return "";
  return clean.slice(0, 7);
}

export function formatOtaTimestamp(
  iso: string | null | undefined,
  now = new Date(),
): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const diffSec = Math.round((now.getTime() - ms) / 1000);
  if (diffSec >= 0 && diffSec < 60) return "Just now";
  if (diffSec >= 60 && diffSec < 3600) {
    const mins = Math.floor(diffSec / 60);
    return `${mins}m ago`;
  }
  if (diffSec >= 3600 && diffSec < 86400) {
    const hrs = Math.floor(diffSec / 3600);
    return `${hrs}h ago`;
  }
  const d = new Date(ms);
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const day = d.getDate();
  const mon = months[d.getMonth()] ?? "";
  return d.getFullYear() === now.getFullYear()
    ? `${mon} ${day}`
    : `${mon} ${day}, ${d.getFullYear()}`;
}

export interface FetchOtaManifestOptions {
  repo?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export type FetchOtaManifestOutcome =
  | { ok: true; manifest: OtaManifest }
  | { ok: false; notPublished: true }
  | { ok: false; notPublished: false; message: string };

export async function fetchOtaManifest(
  options: FetchOtaManifestOptions = {},
): Promise<FetchOtaManifestOutcome> {
  const repo = normalizeGithubRepo(options.repo);
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? MANIFEST_TIMEOUT_MS;
  const url = `${getOtaManifestUrl(repo)}?_cb=${Date.now()}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: controller.signal,
    });
    if (res.status === 404) {
      await res.body?.cancel().catch(() => undefined);
      return { ok: false, notPublished: true };
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return {
        ok: false,
        notPublished: false,
        message: `GitHub OTA check failed (HTTP ${res.status}).`,
      };
    }
    const parsed = parseOtaManifest(await res.json(), repo);
    if (!parsed.ok) {
      return { ok: false, notPublished: false, message: parsed.error };
    }
    return { ok: true, manifest: parsed.manifest };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    const rawMsg = err instanceof Error ? err.message : "";
    const isGenericFetchErr = /^failed to fetch$/i.test(rawMsg.trim());
    return {
      ok: false,
      notPublished: false,
      message: isAbort
        ? "Update check timed out. Check your internet connection."
        : isGenericFetchErr
          ? "Could not reach GitHub. Check your connection (on Web preview, browser CORS blocks direct release JSON fetches)."
          : rawMsg || "Could not reach GitHub.",
    };
  } finally {
    clearTimeout(timer);
  }
}
