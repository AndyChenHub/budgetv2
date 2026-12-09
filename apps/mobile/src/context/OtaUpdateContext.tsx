import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AppState, Platform, type AppStateStatus } from "react-native";
import {
  checkForAppUpdate,
  type AppUpdateCheckResult,
} from "../lib/appUpdate";
import {
  clearNativeOta,
  downloadAndInstallNativeOta,
  getFallbackOtaState,
  markNativeBootHealthy,
  readNativeOtaState,
  reloadIntoUpdatedBundle,
  subscribeNativeOtaProgress,
} from "../lib/otaNative";
import {
  DEFAULT_OTA_PREFS,
  OTA_PREFS_STORAGE_KEY,
  evaluateOtaManifest,
  fetchOtaManifest,
  friendlyOtaError,
  parseOtaPrefs,
  sameCommitSha,
  shouldAutoDownloadManifest,
  shouldRunAutoCheck,
  type NativeOtaMetadata,
  type NativeOtaState,
  type OtaCheckResult,
  type OtaDownloadProgress,
  type OtaManifest,
  type OtaPrefs,
} from "../lib/otaUpdate";

export { friendlyOtaError };

const INITIAL_AUTO_CHECK_DELAY_MS = 2400;
const APP_BUNDLE_ID =
  Constants.expoConfig?.ios?.bundleIdentifier ?? "com.household.budgetapp";

export interface OtaUpdateContextValue {
  nativeState: NativeOtaState;
  prefs: OtaPrefs;
  checking: boolean;
  downloading: boolean;
  reloading: boolean;
  reverting: boolean;
  progress: OtaDownloadProgress | null;
  checkResult: OtaCheckResult | null;
  ipaResult: AppUpdateCheckResult | null;
  checkingIpa: boolean;
  /** Newly verified OTA sitting on disk waiting for the next launch or Reload tap. */
  pendingReload: NativeOtaMetadata | null;
  /** Currently running OTA bundle metadata (null when running embedded `.ipa`). */
  runningOta: NativeOtaMetadata | null;
  bannerDismissed: boolean;
  error: string | null;
  technicalError?: string | null;
  modalOpen: boolean;
  openModal: (autoCheck?: boolean) => void;
  closeModal: () => void;
  dismissBanner: () => void;
  setAutoUpdate: (enabled: boolean) => Promise<void>;
  checkNow: (opts?: { silent?: boolean; allowAutoDownload?: boolean }) => Promise<OtaCheckResult | null>;
  installNow: (opts?: { reloadImmediately?: boolean; manifestOverride?: OtaManifest }) => Promise<boolean>;
  reloadNow: () => Promise<void>;
  revertToBundled: () => Promise<void>;
  checkIpaFallback: () => Promise<AppUpdateCheckResult | null>;
}

const OtaUpdateContext = createContext<OtaUpdateContextValue | null>(null);

export function OtaUpdateProvider({ children }: { children: ReactNode }) {
  const [nativeState, setNativeState] = useState<NativeOtaState>(() =>
    getFallbackOtaState(),
  );
  const [prefs, setPrefs] = useState<OtaPrefs>(DEFAULT_OTA_PREFS);
  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [reverting, setReverting] = useState(false);
  const [progress, setProgress] = useState<OtaDownloadProgress | null>(null);
  const [checkResult, setCheckResult] = useState<OtaCheckResult | null>(null);
  const [ipaResult, setIpaResult] = useState<AppUpdateCheckResult | null>(null);
  const [checkingIpa, setCheckingIpa] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [technicalError, setTechnicalError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const setOtaError = useCallback((raw: string | null) => {
    if (!raw) {
      setError(null);
      setTechnicalError(null);
      return;
    }
    setError(friendlyOtaError(raw));
    setTechnicalError(raw);
  }, []);

  const prefsRef = useRef<OtaPrefs>(DEFAULT_OTA_PREFS);
  const prefsWriteChainRef = useRef<Promise<void>>(Promise.resolve());
  const nativeStateRef = useRef<NativeOtaState>(nativeState);
  const checkingRef = useRef(false);
  const downloadingRef = useRef(false);
  const mountedRef = useRef(true);
  const prefsLoadedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const persistPrefs = useCallback(async (updater: (prev: OtaPrefs) => OtaPrefs) => {
    const next = updater(prefsRef.current);
    prefsRef.current = next;
    if (mountedRef.current) {
      setPrefs(next);
    }
    const write = prefsWriteChainRef.current.then(async () => {
      try {
        await AsyncStorage.setItem(OTA_PREFS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Non-fatal: keep in-memory state responsive.
      }
    });
    prefsWriteChainRef.current = write;
    await write;
    return next;
  }, []);

  const refreshNativeState = useCallback(async (): Promise<NativeOtaState> => {
    const next = await readNativeOtaState();
    nativeStateRef.current = next;
    if (mountedRef.current) {
      setNativeState(next);
    }
    return next;
  }, []);

  const checkIpaFallback = useCallback(async (): Promise<AppUpdateCheckResult | null> => {
    const st = nativeStateRef.current;
    if (mountedRef.current) setCheckingIpa(true);
    try {
      const res = await checkForAppUpdate({
        currentVersion: st.bundledVersion,
        currentBuild: st.bundledBuild,
        bundleIdentifier: APP_BUNDLE_ID,
        repo: st.githubRepo,
      });
      if (mountedRef.current) setIpaResult(res);
      return res;
    } finally {
      if (mountedRef.current) setCheckingIpa(false);
    }
  }, []);

  const installManifest = useCallback(
    async (
      manifest: OtaManifest,
      options: { reloadImmediately: boolean; silent: boolean },
    ): Promise<boolean> => {
      if (downloadingRef.current) return false;
      const st = nativeStateRef.current;
      if (!st.supported || st.isDebug) {
        if (!options.silent && mountedRef.current) {
          setOtaError(
            st.isDebug
              ? "In-app OTA applies to Release .ipa builds (Debug uses Metro live reload)."
              : "Instant in-app OTA runs inside the installed iOS Release .ipa (v1.4.0+).",
          );
        }
        return false;
      }

      downloadingRef.current = true;
      if (mountedRef.current) {
        setDownloading(true);
        if (!options.silent) setOtaError(null);
        setProgress({
          percent: 2,
          bytesWritten: 0,
          totalBytes: manifest.bundleSize,
          phase: "downloading",
        });
      }

      try {
        const installedMeta = await downloadAndInstallNativeOta(manifest);
        await persistPrefs((prev) => ({
          ...prev,
          skippedAutoSha:
            prev.skippedAutoSha && sameCommitSha(prev.skippedAutoSha, manifest.sha)
              ? null
              : prev.skippedAutoSha,
          dismissedReadySha:
            prev.dismissedReadySha &&
            sameCommitSha(prev.dismissedReadySha, manifest.sha)
              ? null
              : prev.dismissedReadySha,
        }));
        const updatedState = await refreshNativeState();
        if (mountedRef.current) {
          setCheckResult({
            status: "ready_to_reload",
            manifest,
            stagedOta: updatedState.activeOta ?? installedMeta,
            checkedAt: new Date().toISOString(),
          });
        }

        if (options.reloadImmediately) {
          if (mountedRef.current) {
            setReloading(true);
            setProgress({
              percent: 100,
              bytesWritten: installedMeta.bundleSize,
              totalBytes: installedMeta.bundleSize,
              phase: "reloading",
            });
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 350));
          await reloadIntoUpdatedBundle();
        }
        return true;
      } catch (err) {
        if (!options.silent && mountedRef.current) {
          setOtaError(
            err instanceof Error
              ? err.message
              : "Failed to download and verify OTA bundle.",
          );
        }
        if (mountedRef.current) setProgress(null);
        return false;
      } finally {
        downloadingRef.current = false;
        if (mountedRef.current) setDownloading(false);
      }
    },
    [persistPrefs, refreshNativeState, setOtaError],
  );

  const checkNow = useCallback(
    async (opts?: {
      silent?: boolean;
      allowAutoDownload?: boolean;
    }): Promise<OtaCheckResult | null> => {
      if (Platform.OS === "web") {
        if (mountedRef.current) setOtaError(null);
        return null;
      }
      const silent = opts?.silent ?? false;
      const allowAutoDownload = opts?.allowAutoDownload ?? false;
      if (checkingRef.current) return null;

      checkingRef.current = true;
      if (mountedRef.current) {
        setChecking(true);
        if (!silent) setOtaError(null);
      }

      try {
        const st = await refreshNativeState();
        const checkedAt = new Date().toISOString();
        const outcome = await fetchOtaManifest({ repo: st.githubRepo });

        await persistPrefs((prev) => ({ ...prev, lastCheckedAt: checkedAt }));

        if (!outcome.ok) {
          const result: OtaCheckResult = outcome.notPublished
            ? { status: "not_published", checkedAt }
            : {
                status: "error",
                message: friendlyOtaError(outcome.message),
                checkedAt,
              };
          if (mountedRef.current) {
            setCheckResult(result);
            if (!silent && !outcome.notPublished) {
              setOtaError(outcome.message);
            }
          }
          return result;
        }

        const evaluation = evaluateOtaManifest(outcome.manifest, st);
        const result: OtaCheckResult = { ...evaluation, checkedAt };
        if (mountedRef.current) {
          setCheckResult(result);
        }

        if (evaluation.status === "native_update_required") {
          void checkIpaFallback();
        } else if (
          allowAutoDownload &&
          shouldAutoDownloadManifest(evaluation, prefsRef.current, st)
        ) {
          void installManifest(evaluation.manifest, {
            reloadImmediately: false,
            silent: true,
          });
        }

        return result;
      } finally {
        checkingRef.current = false;
        if (mountedRef.current) setChecking(false);
      }
    },
    [checkIpaFallback, installManifest, persistPrefs, refreshNativeState, setOtaError],
  );

  // Subscribe to live native URLSession download progress events.
  useEffect(() => {
    return subscribeNativeOtaProgress((evt) => {
      if (mountedRef.current) {
        setProgress(evt);
      }
    });
  }, []);

  // Boot handshake: mark current OTA bundle healthy ONLY once after JS mounts,
  // hydrate persisted preferences + native state, and schedule a silent check.
  useEffect(() => {
    let active = true;
    let delayTimer: ReturnType<typeof setTimeout> | null = null;

    async function bootstrap() {
      const [rawPrefs, st] = await Promise.all([
        AsyncStorage.getItem(OTA_PREFS_STORAGE_KEY).catch(() => null),
        markNativeBootHealthy().then(() => readNativeOtaState()),
      ]);
      if (!active) return;

      const loadedPrefs = parseOtaPrefs(rawPrefs);
      prefsRef.current = loadedPrefs;
      prefsLoadedRef.current = true;
      nativeStateRef.current = st;
      setPrefs(loadedPrefs);
      setNativeState(st);

      if (
        Platform.OS === "web" ||
        !st.supported ||
        st.isDebug ||
        !shouldRunAutoCheck(loadedPrefs)
      ) {
        return;
      }

      delayTimer = setTimeout(() => {
        if (!active) return;
        void checkNow({ silent: true, allowAutoDownload: true });
      }, INITIAL_AUTO_CHECK_DELAY_MS);
    }

    void bootstrap();
    return () => {
      active = false;
      if (delayTimer) clearTimeout(delayTimer);
    };
  }, [checkNow]);

  // Silent re-check when returning to foreground after cooldown expires.
  useEffect(() => {
    let lastState: AppStateStatus =
      (AppState.currentState as AppStateStatus | null | undefined) ?? "active";
    const sub = AppState.addEventListener("change", (nextState) => {
      const resumed =
        (lastState === "background" || lastState === "inactive") &&
        nextState === "active";
      lastState = nextState;
      if (
        resumed &&
        Platform.OS !== "web" &&
        nativeStateRef.current.supported &&
        !nativeStateRef.current.isDebug &&
        prefsLoadedRef.current &&
        shouldRunAutoCheck(prefsRef.current)
      ) {
        void checkNow({ silent: true, allowAutoDownload: true });
      }
    });
    return () => sub.remove();
  }, [checkNow]);

  const setAutoUpdate = useCallback(
    async (enabled: boolean) => {
      const next = await persistPrefs((prev) => ({
        ...prev,
        autoUpdate: enabled,
      }));
      if (
        enabled &&
        checkResult?.status === "update_available" &&
        shouldAutoDownloadManifest(checkResult, next, nativeStateRef.current)
      ) {
        void installManifest(checkResult.manifest, {
          reloadImmediately: false,
          silent: true,
        });
      }
    },
    [checkResult, installManifest, persistPrefs],
  );

  const installNow = useCallback(
    async (opts?: {
      reloadImmediately?: boolean;
      manifestOverride?: OtaManifest;
    }): Promise<boolean> => {
      const reloadImmediately = opts?.reloadImmediately ?? true;
      let target =
        opts?.manifestOverride ??
        (checkResult &&
        (checkResult.status === "update_available" ||
          checkResult.status === "ready_to_reload")
          ? checkResult.manifest
          : null);

      if (!target) {
        const fresh = await checkNow({ silent: false, allowAutoDownload: false });
        if (
          fresh &&
          (fresh.status === "update_available" ||
            fresh.status === "ready_to_reload")
        ) {
          target = fresh.manifest;
        }
      }

      if (!target) return false;

      // If this exact bundle is already verified & staged on disk, reload straight into it.
      const st = nativeStateRef.current;
      if (
        st.activeOta &&
        st.activeOta.bundleSha256.toLowerCase() === target.bundleSha256 &&
        st.bootedBundleSha.toLowerCase() !== target.bundleSha256
      ) {
        if (reloadImmediately) {
          if (mountedRef.current) {
            setReloading(true);
            setProgress({
              percent: 100,
              bytesWritten: st.activeOta.bundleSize,
              totalBytes: st.activeOta.bundleSize,
              phase: "reloading",
            });
          }
          await reloadIntoUpdatedBundle();
        }
        return true;
      }

      return await installManifest(target, {
        reloadImmediately,
        silent: false,
      });
    },
    [checkNow, checkResult, installManifest],
  );

  const reloadNow = useCallback(async () => {
    if (mountedRef.current) setReloading(true);
    try {
      await reloadIntoUpdatedBundle();
    } catch (err) {
      if (mountedRef.current) {
        setReloading(false);
        setOtaError(
          err instanceof Error ? err.message : "Could not reload the app.",
        );
      }
    }
  }, [setOtaError]);

  const revertToBundled = useCallback(async () => {
    if (reverting) return;
    if (mountedRef.current) {
      setReverting(true);
      setOtaError(null);
    }
    try {
      const currentSha = nativeStateRef.current.activeOta?.sha ?? null;
      await clearNativeOta();
      await persistPrefs((prev) => ({
        ...prev,
        dismissedReadySha: null,
        skippedAutoSha: currentSha,
      }));
      await refreshNativeState();
      await reloadIntoUpdatedBundle();
    } catch (err) {
      if (mountedRef.current) {
        setReverting(false);
        setOtaError(
          err instanceof Error
            ? err.message
            : "Could not clear cached OTA bundle.",
        );
      }
    }
  }, [persistPrefs, refreshNativeState, reverting, setOtaError]);

  const runningOta = useMemo<NativeOtaMetadata | null>(() => {
    const active = nativeState.activeOta;
    if (!active || !nativeState.bootedFromOta) return null;
    return active.bundleSha256.toLowerCase() ===
      nativeState.bootedBundleSha.toLowerCase()
      ? active
      : null;
  }, [nativeState]);

  const pendingReload = useMemo<NativeOtaMetadata | null>(() => {
    const active = nativeState.activeOta;
    if (!active) return null;
    if (
      nativeState.bootedBundleSha &&
      active.bundleSha256.toLowerCase() ===
        nativeState.bootedBundleSha.toLowerCase()
    ) {
      return null;
    }
    return active;
  }, [nativeState]);

  const bannerDismissed = useMemo(() => {
    if (pendingReload) {
      return Boolean(
        prefs.dismissedReadySha &&
          sameCommitSha(prefs.dismissedReadySha, pendingReload.sha),
      );
    }
    if (checkResult?.status === "native_update_required") {
      return Boolean(
        prefs.dismissedReadySha &&
          sameCommitSha(prefs.dismissedReadySha, checkResult.manifest.sha),
      );
    }
    return false;
  }, [checkResult, pendingReload, prefs.dismissedReadySha]);

  const dismissBanner = useCallback(() => {
    const targetSha =
      pendingReload?.sha ??
      (checkResult?.status === "native_update_required"
        ? checkResult.manifest.sha
        : null);
    if (!targetSha) return;
    void persistPrefs((prev) => ({
      ...prev,
      dismissedReadySha: targetSha,
    }));
  }, [checkResult, pendingReload, persistPrefs]);

  const openModal = useCallback(
    (autoCheck = true) => {
      setOtaError(null);
      setModalOpen(true);
      if (autoCheck && Platform.OS !== "web") {
        void checkNow({ silent: false, allowAutoDownload: false });
      }
    },
    [checkNow, setOtaError],
  );

  const closeModal = useCallback(() => {
    setModalOpen(false);
  }, []);

  const value = useMemo<OtaUpdateContextValue>(
    () => ({
      nativeState,
      prefs,
      checking,
      downloading,
      reloading,
      reverting,
      progress,
      checkResult,
      ipaResult,
      checkingIpa,
      pendingReload,
      runningOta,
      bannerDismissed,
      error,
      technicalError,
      modalOpen,
      openModal,
      closeModal,
      dismissBanner,
      setAutoUpdate,
      checkNow,
      installNow,
      reloadNow,
      revertToBundled,
      checkIpaFallback,
    }),
    [
      nativeState,
      prefs,
      checking,
      downloading,
      reloading,
      reverting,
      progress,
      checkResult,
      ipaResult,
      checkingIpa,
      pendingReload,
      runningOta,
      bannerDismissed,
      error,
      technicalError,
      modalOpen,
      openModal,
      closeModal,
      dismissBanner,
      setAutoUpdate,
      checkNow,
      installNow,
      reloadNow,
      revertToBundled,
      checkIpaFallback,
    ],
  );

  return (
    <OtaUpdateContext.Provider value={value}>
      {children}
    </OtaUpdateContext.Provider>
  );
}

export function useOtaUpdate(): OtaUpdateContextValue {
  const ctx = useContext(OtaUpdateContext);
  if (!ctx) {
    throw new Error("useOtaUpdate must be used inside <OtaUpdateProvider>.");
  }
  return ctx;
}
