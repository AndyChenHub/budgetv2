import Constants from "expo-constants";
import { reloadAppAsync, requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";
import { normalizeGithubRepo } from "./appUpdate";
import {
  buildCacheBustedBundleUrl,
  type NativeOtaMetadata,
  type NativeOtaRollback,
  type NativeOtaState,
  type OtaDownloadPhase,
  type OtaDownloadProgress,
  type OtaManifest,
} from "./otaUpdate";

interface RawBudgetGithubOtaModule {
  getStateAsync(): Promise<Record<string, unknown>>;
  markBootHealthyAsync(): Promise<boolean>;
  clearOtaAsync(): Promise<boolean>;
  downloadAndInstallAsync(
    bundleUrl: string,
    expectedSha256: string,
    format: string,
    metaJson: string,
  ): Promise<Record<string, unknown>>;
  addListener?: (
    eventName: "onDownloadProgress",
    listener: (payload: Record<string, unknown>) => void,
  ) => { remove: () => void };
}

function getExtraRecord(): Record<string, unknown> {
  const extra = Constants.expoConfig?.extra;
  return extra && typeof extra === "object"
    ? (extra as Record<string, unknown>)
    : {};
}

export function getFallbackOtaState(): NativeOtaState {
  const extra = getExtraRecord();
  const bundledVersion = Constants.expoConfig?.version ?? "0.1.0";
  const bundledBuild = Constants.expoConfig?.ios?.buildNumber ?? "1";
  const rawRepo =
    (typeof extra.githubRepo === "string" && extra.githubRepo) ||
    process.env.EXPO_PUBLIC_GITHUB_REPO;
  const rawRuntime =
    (typeof extra.otaRuntimeKey === "string" && extra.otaRuntimeKey) ||
    process.env.EXPO_PUBLIC_OTA_RUNTIME_KEY ||
    "";
  const rawSha =
    (typeof extra.bundledCommitSha === "string" && extra.bundledCommitSha) ||
    process.env.EXPO_PUBLIC_BUNDLED_SHA ||
    "";

  return {
    supported: false,
    isDebug: typeof __DEV__ === "boolean" ? __DEV__ : false,
    bundledVersion,
    bundledBuild,
    bundledCommitSha: rawSha.trim(),
    runtimeKey: rawRuntime.trim(),
    githubRepo: normalizeGithubRepo(rawRepo),
    bootedFromOta: false,
    bootedBundleSha: "",
    activeOta: null,
    rollback: null,
  };
}

let cachedModule: RawBudgetGithubOtaModule | null | undefined;

function getNativeModule(): RawBudgetGithubOtaModule | null {
  if (Platform.OS !== "ios") return null;
  if (cachedModule !== undefined) return cachedModule;
  try {
    cachedModule =
      requireOptionalNativeModule<RawBudgetGithubOtaModule>("BudgetGithubOta") ??
      null;
  } catch {
    cachedModule = null;
  }
  return cachedModule;
}

function normalizeMetadata(raw: unknown): NativeOtaMetadata | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const bundleSha256 = String(o.bundleSha256 ?? "").trim();
  const sha = String(o.sha ?? "").trim();
  if (!bundleSha256 || !sha) return null;
  return {
    version: String(o.version ?? "0.0.0"),
    sha,
    message: String(o.message ?? ""),
    publishedAt: String(o.publishedAt ?? ""),
    installedAt: String(o.installedAt ?? ""),
    bundleSha256,
    bundleFileName: String(o.bundleFileName ?? ""),
    bundleSize: Number(o.bundleSize) || 0,
    format: o.format === "js" ? "js" : "hbc",
    runtimeKey: String(o.runtimeKey ?? ""),
    installedOnIpaVersion: String(o.installedOnIpaVersion ?? ""),
    installedOnIpaBuild: String(o.installedOnIpaBuild ?? ""),
    healthy: Boolean(o.healthy),
    pendingAttempts: Number(o.pendingAttempts) || 0,
  };
}

function normalizeRollback(raw: unknown): NativeOtaRollback | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const sha = String(o.sha ?? "").trim();
  if (!sha) return null;
  return {
    sha,
    version: String(o.version ?? ""),
    reason: String(
      o.reason ??
        "Reverted to original bundled IPA after the update failed to start.",
    ),
    at: String(o.at ?? ""),
  };
}

export async function readNativeOtaState(): Promise<NativeOtaState> {
  const fallback = getFallbackOtaState();
  const mod = getNativeModule();
  if (!mod) return fallback;
  try {
    const raw = await mod.getStateAsync();
    const rawRuntime = String(raw.runtimeKey ?? "").trim();
    const rawSha = String(raw.bundledCommitSha ?? "").trim();
    const rawRepo = String(raw.githubRepo ?? "").trim();
    return {
      supported: Boolean(raw.supported),
      isDebug: Boolean(raw.isDebug),
      bundledVersion: String(raw.bundledVersion ?? fallback.bundledVersion),
      bundledBuild: String(raw.bundledBuild ?? fallback.bundledBuild),
      bundledCommitSha: rawSha || fallback.bundledCommitSha,
      runtimeKey: rawRuntime || fallback.runtimeKey,
      githubRepo: normalizeGithubRepo(rawRepo || fallback.githubRepo),
      bootedFromOta: Boolean(raw.bootedFromOta),
      bootedBundleSha: String(raw.bootedBundleSha ?? "").trim(),
      activeOta: normalizeMetadata(raw.activeOta),
      rollback: normalizeRollback(raw.rollback),
    };
  } catch {
    return fallback;
  }
}

export async function markNativeBootHealthy(): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod) return false;
  try {
    return await mod.markBootHealthyAsync();
  } catch {
    return false;
  }
}

export async function clearNativeOta(): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod) return false;
  return await mod.clearOtaAsync();
}

export async function downloadAndInstallNativeOta(
  manifest: OtaManifest,
): Promise<NativeOtaMetadata> {
  const mod = getNativeModule();
  if (!mod) {
    throw new Error(
      "Instant in-app updates require an installed Budget App release .ipa (v1.4.0+).",
    );
  }
  const cacheBustedUrl = buildCacheBustedBundleUrl(
    manifest.bundleUrl,
    manifest.bundleSha256,
  );
  const metaJson = JSON.stringify({
    version: manifest.version,
    sha: manifest.sha,
    message: manifest.message,
    publishedAt: manifest.publishedAt,
    runtimeKey: manifest.runtimeKey,
  });
  const raw = await mod.downloadAndInstallAsync(
    cacheBustedUrl,
    manifest.bundleSha256,
    manifest.format,
    metaJson,
  );
  const meta = normalizeMetadata(raw);
  if (!meta) {
    throw new Error("Native OTA installer returned invalid metadata.");
  }
  return meta;
}

export function subscribeNativeOtaProgress(
  listener: (progress: OtaDownloadProgress) => void,
): () => void {
  const mod = getNativeModule();
  if (!mod || typeof mod.addListener !== "function") {
    return () => undefined;
  }
  try {
    const sub = mod.addListener("onDownloadProgress", (payload) => {
      const rawPhase = String(payload.phase ?? "downloading");
      const phase: OtaDownloadPhase =
        rawPhase === "verifying" ||
        rawPhase === "installed" ||
        rawPhase === "reloading"
          ? rawPhase
          : "downloading";
      listener({
        percent: Math.max(0, Math.min(100, Number(payload.percent) || 0)),
        bytesWritten: Math.max(0, Number(payload.bytesWritten) || 0),
        totalBytes: Math.max(0, Number(payload.totalBytes) || 0),
        phase,
      });
    });
    return () => {
      try {
        sub.remove();
      } catch {
        // Ignore teardown race during JS runtime reload.
      }
    };
  } catch {
    return () => undefined;
  }
}

export async function reloadIntoUpdatedBundle(): Promise<void> {
  if (Platform.OS === "web") {
    if (typeof window !== "undefined" && window.location) {
      window.location.reload();
    }
    return;
  }
  await reloadAppAsync("BudgetGithubOtaUpdate");
}
