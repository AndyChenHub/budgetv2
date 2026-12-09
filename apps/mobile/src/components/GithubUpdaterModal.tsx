import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import * as Linking from "expo-linking";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { friendlyOtaError, useOtaUpdate } from "../context/OtaUpdateContext";
import {
  formatByteSize,
  formatVersionLabel,
  getFlareStoreSourceUrl,
  getGithubReleasesPageUrl,
  isAllowedGithubDownloadUrl,
} from "../lib/appUpdate";
import { confirmAction } from "../lib/confirm";
import {
  buildSideloadStoreUrl,
  formatOtaTimestamp,
  formatShortSha,
  getGithubRepoUrl,
  type OtaManifest,
  type SideloadStore,
} from "../lib/otaUpdate";
import { COLORS, LAYOUT, RADIUS, SPACING } from "../theme";
import { Ionicons, type IoniconsName } from "./Icon";
import { AnimatedBar, SpringPressable } from "./Motion";
import { SheetHeader } from "./SheetHeader";

const REINSTALL_STEPS: ReadonlyArray<string> = [
  "Open SideStore, AltStore, or FlareStore",
  "Refresh My Apps",
  "Tap Update",
];

function getStatusPillProps(params: {
  checking: boolean;
  downloading: boolean;
  reloading: boolean;
  hasPendingReload: boolean;
  status: string | null;
  hasRunningOta: boolean;
}): { label: string; bg: string; fg: string; dot: string } {
  if (params.reloading) {
    return {
      label: "Restarting",
      bg: COLORS.successSoft,
      fg: COLORS.success,
      dot: COLORS.successMark,
    };
  }
  if (params.downloading) {
    return {
      label: "Downloading",
      bg: COLORS.primarySoft,
      fg: COLORS.primaryText,
      dot: COLORS.primary,
    };
  }
  if (params.hasPendingReload || params.status === "ready_to_reload") {
    return {
      label: "Ready to restart",
      bg: COLORS.successSoft,
      fg: COLORS.success,
      dot: COLORS.successMark,
    };
  }
  if (params.checking) {
    return {
      label: "Checking",
      bg: COLORS.surfaceSubtle,
      fg: COLORS.inkSecondary,
      dot: COLORS.inkMuted,
    };
  }
  if (params.status === "update_available") {
    return {
      label: "Update available",
      bg: COLORS.primarySoft,
      fg: COLORS.primaryText,
      dot: COLORS.primary,
    };
  }
  if (params.status === "native_update_required") {
    return {
      label: "Reinstall needed",
      bg: COLORS.warningSoft,
      fg: COLORS.warning,
      dot: COLORS.warning,
    };
  }
  if (params.status === "up_to_date") {
    return {
      label: "Up to date",
      bg: COLORS.successSoft,
      fg: COLORS.success,
      dot: COLORS.successMark,
    };
  }
  if (params.status === "not_published") {
    return {
      label: "Publishing",
      bg: COLORS.surfaceSubtle,
      fg: COLORS.inkSecondary,
      dot: COLORS.inkMuted,
    };
  }
  return {
    label: params.hasRunningOta ? "Updated in-app" : "Original install",
    bg: COLORS.surfaceSubtle,
    fg: COLORS.inkSecondary,
    dot: params.hasRunningOta ? COLORS.successMark : COLORS.inkMuted,
  };
}

function getStatusHeadline(params: {
  checking: boolean;
  downloading: boolean;
  reloading: boolean;
  hasPendingReload: boolean;
  pendingVersion?: string;
  status: string | null;
  manifestVersion?: string;
}): string {
  const pendingVer = params.pendingVersion?.trim() ?? "";
  const manifestVer = params.manifestVersion?.trim() ?? "";
  if (params.reloading) return "Applying update…";
  if (params.downloading) return "Downloading update…";
  if (params.hasPendingReload) {
    return pendingVer
      ? `Version ${pendingVer} is ready`
      : "Update ready to apply";
  }
  if (params.checking) return "Checking for updates…";
  switch (params.status) {
    case "update_available":
      return manifestVer ? `Version ${manifestVer} available` : "Update available";
    case "ready_to_reload":
      return manifestVer
        ? `Version ${manifestVer} is ready`
        : "Update ready to apply";
    case "native_update_required":
      return "Full reinstall required";
    case "up_to_date":
      return "You’re up to date";
    case "not_published":
      return "Update still publishing";
    case "error":
      return "Couldn’t check for updates";
    default:
      return "App updates";
  }
}

export function GithubUpdaterModal() {
  const {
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
    error,
    technicalError,
    modalOpen,
    closeModal,
    setAutoUpdate,
    checkNow,
    installNow,
    reloadNow,
    revertToBundled,
    checkIpaFallback,
  } = useOtaUpdate();

  const [sideloadExpanded, setSideloadExpanded] = useState(false);
  const [techExpanded, setTechExpanded] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [storeNotice, setStoreNotice] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);

  useEffect(() => {
    if (checkResult?.status === "native_update_required") {
      setSideloadExpanded(true);
    }
  }, [checkResult?.status]);

  useEffect(() => {
    if (!modalOpen) {
      setStoreNotice(null);
      setTechExpanded(false);
    }
  }, [modalOpen]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const manifest: OtaManifest | null =
    checkResult && "manifest" in checkResult ? checkResult.manifest : null;

  const sourceUrl = getFlareStoreSourceUrl(nativeState.githubRepo);
  const releasesUrl = getGithubReleasesPageUrl(nativeState.githubRepo);
  const repoUrl = getGithubRepoUrl(nativeState.githubRepo);
  const latestIpa =
    ipaResult &&
    (ipaResult.status === "update_available" ||
      ipaResult.status === "up_to_date")
      ? ipaResult.latest
      : null;

  const canInstallNativeOta = nativeState.supported && !nativeState.isDebug;
  const hasAnyCachedOta = nativeState.activeOta !== null;
  const busy = downloading || reloading || reverting;

  const installedHeadline = runningOta
    ? `v${runningOta.version}`
    : `v${nativeState.bundledVersion}`;
  const installedSub = runningOta ? "Updated in-app" : "Original install";

  const latestHeadline = manifest
    ? `v${manifest.version}`
    : checking
      ? "Checking…"
      : checkResult?.status === "not_published"
        ? "Not yet live"
        : "—";
  const latestSub = manifest
    ? manifest.bundleSize > 0
      ? formatByteSize(manifest.bundleSize)
      : "Verified release"
    : checkResult?.status === "error"
      ? "Unavailable"
      : "Latest release";

  const pill = getStatusPillProps({
    checking,
    downloading,
    reloading,
    hasPendingReload: pendingReload !== null,
    status: checkResult?.status ?? null,
    hasRunningOta: runningOta !== null,
  });

  const statusTitle = getStatusHeadline({
    checking,
    downloading,
    reloading,
    hasPendingReload: pendingReload !== null,
    pendingVersion: pendingReload?.version,
    status: checkResult?.status ?? null,
    manifestVersion: manifest?.version,
  });

  const lastCheckedLabel = prefs.lastCheckedAt
    ? `Checked ${formatOtaTimestamp(prefs.lastCheckedAt).replace(/^Just now$/, "just now")}`
    : null;

  const isWeb = Platform.OS === "web";
  const displayError = !isWeb && error ? friendlyOtaError(error) : null;
  const installedSha = runningOta
    ? formatShortSha(runningOta.sha)
    : nativeState.bundledCommitSha
      ? formatShortSha(nativeState.bundledCommitSha)
      : null;

  async function handleCopy(key: string, value: string) {
    try {
      await Clipboard.setStringAsync(value);
      void Haptics.selectionAsync().catch(() => undefined);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      setCopiedKey(key);
      copyTimerRef.current = setTimeout(() => setCopiedKey(null), 2200);
    } catch {
      setStoreNotice("Could not copy to clipboard on this device.");
    }
  }

  async function openExternalHttps(url: string) {
    if (
      url !== repoUrl &&
      !isAllowedGithubDownloadUrl(url, nativeState.githubRepo)
    ) {
      setStoreNotice("Blocked an unrecognised download link.");
      return;
    }
    try {
      await Linking.openURL(url);
    } catch {
      setStoreNotice("Could not open link on this device.");
    }
  }

  async function handleOpenStore(store: SideloadStore) {
    setStoreNotice(null);
    const label =
      store === "sidestore"
        ? "SideStore"
        : store === "altstore"
          ? "AltStore"
          : "FlareStore";
    const schemeUrl = buildSideloadStoreUrl(store, sourceUrl);
    if (Platform.OS === "web") {
      await handleCopy("source", sourceUrl);
      setStoreNotice(
        `Copied source link — paste it inside ${label} → Sources on your iPhone.`,
      );
      return;
    }
    try {
      const supported = await Linking.canOpenURL(schemeUrl);
      if (supported) {
        await Linking.openURL(schemeUrl);
        return;
      }
    } catch {
      // Fall through to clipboard copy fallback.
    }
    await handleCopy("source", sourceUrl);
    setStoreNotice(
      `${label} didn’t open automatically — copied the source link so you can paste it in ${label} → Sources.`,
    );
  }

  function expandSideloadOptions() {
    setSideloadExpanded(true);
    if (!ipaResult && !checkingIpa) {
      void checkIpaFallback();
    }
    requestAnimationFrame(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    });
  }

  function handleToggleSideload() {
    const next = !sideloadExpanded;
    setSideloadExpanded(next);
    if (next && !ipaResult && !checkingIpa) {
      void checkIpaFallback();
    }
  }

  async function handleRevertPress() {
    if (busy) return;
    const targetVer = formatVersionLabel(
      nativeState.bundledVersion,
      nativeState.bundledBuild,
    );
    const confirmed = await confirmAction({
      title: "Revert to original version?",
      message: `This removes the downloaded in-app update and restarts ${targetVer}. Your transactions, budgets, and Apple Pay settings stay untouched.`,
      confirmLabel: "Revert & Restart",
      cancelLabel: "Cancel",
      destructive: true,
    });
    if (!confirmed) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(
      () => undefined,
    );
    void revertToBundled();
  }

  const isDebugUpdateBlocked =
    checkResult?.status === "update_available" &&
    Platform.OS !== "web" &&
    !canInstallNativeOta &&
    nativeState.isDebug;

  const isUnsupportedUpdateFallback =
    checkResult?.status === "update_available" &&
    Platform.OS !== "web" &&
    !canInstallNativeOta &&
    !nativeState.isDebug;

  function handlePrimaryAction() {
    if (busy || checking || isDebugUpdateBlocked) return;
    if (pendingReload || checkResult?.status === "ready_to_reload") {
      void Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
      void reloadNow();
      return;
    }
    if (checkResult?.status === "native_update_required") {
      const targetUrl = latestIpa?.ipaDownloadUrl ?? releasesUrl;
      void openExternalHttps(targetUrl);
      return;
    }
    if (checkResult?.status === "update_available") {
      if (canInstallNativeOta) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
          () => undefined,
        );
        void installNow({ reloadImmediately: true });
        return;
      }
      if (Platform.OS === "web") {
        void reloadNow();
        return;
      }
      if (isUnsupportedUpdateFallback) {
        void Haptics.selectionAsync().catch(() => undefined);
        expandSideloadOptions();
        return;
      }
    }
    void Haptics.selectionAsync().catch(() => undefined);
    void checkNow({ silent: false, allowAutoDownload: false });
  }

  const showProgressCard = downloading || reloading || progress !== null;
  const progressPhaseText =
    progress?.phase === "reloading" || reloading
      ? "Verified. Restarting with update…"
      : progress?.phase === "installed"
        ? "Verified and saved — ready to apply"
        : progress?.phase === "verifying"
          ? "Verifying update…"
          : progress && progress.totalBytes > 0
            ? `Downloading (${formatByteSize(progress.bytesWritten)} / ${formatByteSize(progress.totalBytes)})…`
            : "Downloading update…";
  const progressPct = Math.round(progress?.percent ?? (reloading ? 100 : 0));

  let primaryLabel = isWeb ? "Available in iPhone App" : "Check for Updates";
  let primaryIcon: IoniconsName = isWeb
    ? "phone-portrait-outline"
    : "sync-outline";
  if (reverting) {
    primaryLabel = "Reverting…";
  } else if (reloading) {
    primaryLabel = "Restarting App…";
  } else if (downloading) {
    primaryLabel =
      progress?.phase === "verifying"
        ? "Verifying Update…"
        : `Downloading… ${progressPct}%`;
  } else if (pendingReload || checkResult?.status === "ready_to_reload") {
    const ver = (pendingReload?.version ?? manifest?.version ?? "").trim();
    primaryLabel = ver ? `Restart to Apply v${ver}` : "Restart to Apply Update";
    primaryIcon = "refresh";
  } else if (checkResult?.status === "native_update_required") {
    primaryLabel = latestIpa
      ? `Download v${latestIpa.version}`
      : "Open Releases Page";
    primaryIcon = "download-outline";
  } else if (checkResult?.status === "update_available") {
    if (Platform.OS === "web") {
      primaryLabel = "Refresh Web Preview";
      primaryIcon = "refresh";
    } else if (isDebugUpdateBlocked) {
      primaryLabel = "Unavailable in Debug Build";
      primaryIcon = "information-circle-outline";
    } else if (isUnsupportedUpdateFallback) {
      primaryLabel = "View Reinstall Options";
      primaryIcon = "layers-outline";
    } else {
      primaryLabel = "Install Update";
      primaryIcon = "download-outline";
    }
  } else if (checking) {
    primaryLabel = "Checking…";
  }

  const webSwitchProps = isWeb
    ? ({ activeThumbColor: COLORS.white } as Record<string, string>)
    : undefined;
  const primaryBusy = busy || checking;
  const primaryDisabled = primaryBusy || isDebugUpdateBlocked || isWeb;

  return (
    <Modal
      visible={modalOpen}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={() => {
        if (!reloading) closeModal();
      }}
    >
      {modalOpen ? (
        <SafeAreaView
          style={styles.safe}
          edges={["top", "bottom"]}
          accessibilityViewIsModal
        >
          <SheetHeader
            variant="surface"
            title="App updates"
            leftAction={{
              label: "Close",
              onPress: () => {
                if (!reloading) closeModal();
              },
              disabled: reloading,
              accessibilityLabel: "Close app updates",
            }}
            rightAction={
              isWeb
                ? undefined
                : {
                    label: checking ? "Checking…" : "Check",
                    onPress: () => {
                      if (!busy && !checking) {
                        void Haptics.selectionAsync().catch(() => undefined);
                        void checkNow({
                          silent: false,
                          allowAutoDownload: false,
                        });
                      }
                    },
                    disabled: busy,
                    busy: checking,
                    accessibilityLabel: "Check for app updates",
                  }
            }
          />

          <ScrollView
            ref={scrollRef}
            style={styles.flexOne}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            {/* Calm Light Inset-Grouped Status Card */}
            <View style={styles.card}>
              <View style={styles.statusTopRow}>
                <View style={[styles.statusPill, { backgroundColor: pill.bg }]}>
                  <View
                    style={[styles.statusDot, { backgroundColor: pill.dot }]}
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                  />
                  <Text style={[styles.statusPillText, { color: pill.fg }]}>
                    {pill.label}
                  </Text>
                </View>
                {lastCheckedLabel ? (
                  <Text style={styles.mutedMeta} numberOfLines={1}>
                    {lastCheckedLabel}
                  </Text>
                ) : null}
              </View>

              <Text style={styles.statusTitle}>{statusTitle}</Text>
              <Text style={styles.cardSub}>
                {pendingReload
                  ? "This update is ready. Restart now, or it will apply automatically next time you open the app."
                  : checkResult?.status === "native_update_required"
                    ? "This release includes iOS system changes and needs a quick reinstall using the steps below."
                    : "Updates download right inside the app without reinstalling."}
              </Text>

              <View style={styles.divider} />

              <View style={styles.versionRow}>
                <View style={styles.versionCol}>
                  <Text style={styles.versionLabel}>Installed</Text>
                  <Text style={styles.versionValue} numberOfLines={1}>
                    {installedHeadline}
                  </Text>
                  <Text style={styles.mutedMeta} numberOfLines={1}>
                    {installedSub}
                  </Text>
                </View>
                <View style={styles.versionDivider} />
                <View style={styles.versionCol}>
                  <Text style={styles.versionLabel}>Latest</Text>
                  <Text style={styles.versionValue} numberOfLines={1}>
                    {latestHeadline}
                  </Text>
                  <Text style={styles.mutedMeta} numberOfLines={1}>
                    {latestSub}
                  </Text>
                </View>
              </View>
            </View>

            {/* Download / Verify Progress */}
            {showProgressCard ? (
              <View style={styles.card} accessibilityLiveRegion="polite">
                <View style={styles.rowBetween}>
                  <Text style={styles.progressLabel} numberOfLines={1}>
                    {progressPhaseText}
                  </Text>
                  <Text style={styles.progressPct}>{progressPct}%</Text>
                </View>
                <AnimatedBar
                  progress={progressPct / 100}
                  height={8}
                  trackColor={COLORS.surfaceSubtle}
                  fillColor={
                    progressPct >= 100 ? COLORS.successMark : COLORS.primary
                  }
                  durationMs={200}
                />
              </View>
            ) : null}

            {/* Plain-English Rollback Recovery Notice */}
            {nativeState.rollback ? (
              <View style={styles.amberBanner} accessibilityRole="alert">
                <Ionicons
                  name="shield-checkmark-outline"
                  size={18}
                  color={COLORS.warning}
                  style={styles.bannerIcon}
                />
                <View style={styles.flexOne}>
                  <Text style={styles.amberTitle}>
                    Returned to previous working version
                  </Text>
                  <Text style={styles.amberBody}>
                    Version {nativeState.rollback.version} couldn&apos;t open on
                    this iPhone, so automatic downloads are paused until a newer
                    update is released.
                  </Text>
                </View>
              </View>
            ) : null}

            {/* Friendly Error Banner */}
            {displayError ? (
              <View style={styles.errorBanner} accessibilityRole="alert">
                <Ionicons
                  name="alert-circle-outline"
                  size={18}
                  color={COLORS.danger}
                  style={styles.bannerIcon}
                />
                <Text style={styles.errorText}>{displayError}</Text>
              </View>
            ) : null}

            {/* Previously Rolled Back Warning on Manual Retry */}
            {checkResult?.status === "update_available" &&
            checkResult.previouslyRolledBack ? (
              <View style={styles.amberBanner} accessibilityRole="alert">
                <Ionicons
                  name="warning-outline"
                  size={18}
                  color={COLORS.warning}
                  style={styles.bannerIcon}
                />
                <Text style={styles.amberBody}>
                  Version {checkResult.manifest.version} was previously rolled
                  back on this iPhone after a startup problem. You can still try
                  installing it manually below.
                </Text>
              </View>
            ) : null}

            {/* Calm Release Summary */}
            {manifest && checkResult?.status !== "up_to_date" ? (
              <View style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={styles.cardTitle}>Release summary</Text>
                  {manifest.publishedAt ? (
                    <Text style={styles.mutedMeta}>
                      {formatOtaTimestamp(manifest.publishedAt)}
                    </Text>
                  ) : null}
                </View>
                <Text style={styles.cardSub}>
                  {checkResult?.status === "native_update_required"
                    ? `Version ${manifest.version} updates native iPhone capabilities and should be reinstalled.`
                    : `Version ${manifest.version} is signed, verified, and ready for this iPhone.`}
                </Text>
                <View style={styles.metaChipRow}>
                  <View style={styles.metaChip}>
                    <Ionicons
                      name="lock-closed-outline"
                      size={12}
                      color={COLORS.successMark}
                    />
                    <Text style={styles.metaChipText}>Verified</Text>
                  </View>
                  {manifest.bundleSize > 0 ? (
                    <View style={styles.metaChip}>
                      <Ionicons
                        name="cube-outline"
                        size={12}
                        color={COLORS.inkSecondary}
                      />
                      <Text style={styles.metaChipText}>
                        {formatByteSize(manifest.bundleSize)}
                      </Text>
                    </View>
                  ) : null}
                  <View style={styles.metaChip}>
                    <Ionicons
                      name={
                        checkResult?.status === "native_update_required"
                          ? "alert-circle-outline"
                          : "checkmark-circle-outline"
                      }
                      size={12}
                      color={
                        checkResult?.status === "native_update_required"
                          ? COLORS.warning
                          : COLORS.primaryText
                      }
                    />
                    <Text style={styles.metaChipText}>
                      {checkResult?.status === "native_update_required"
                        ? "Reinstall needed"
                        : "Compatible"}
                    </Text>
                  </View>
                </View>
              </View>
            ) : checkResult?.status === "not_published" ? (
              <View style={styles.infoBanner}>
                <Ionicons
                  name="information-circle-outline"
                  size={18}
                  color={COLORS.info}
                  style={styles.bannerIcon}
                />
                <Text style={styles.infoText}>
                  The newest update is still finishing up. Check back in about a
                  minute.
                </Text>
              </View>
            ) : null}

            {/* Environment Notice on Web / Debug / Legacy Build */}
            {!canInstallNativeOta ? (
              <View style={styles.infoBanner}>
                <Ionicons
                  name="phone-portrait-outline"
                  size={18}
                  color={COLORS.info}
                  style={styles.bannerIcon}
                />
                <Text style={styles.infoText}>
                  {isWeb
                    ? "In-app updates check and install automatically inside the installed iPhone app."
                    : nativeState.isDebug
                      ? "In-app updates are disabled in debug builds and activate automatically in release installs."
                      : "Reinstall the latest iPhone build once to turn on automatic in-app updates."}
                </Text>
              </View>
            ) : null}

            {/* Automatic Updates Toggle */}
            <View style={styles.card}>
              <View style={styles.switchRow}>
                <View style={styles.switchCopy}>
                  <Text style={styles.cardTitle}>Automatic updates</Text>
                  <Text style={styles.cardSub}>
                    Download updates in the background and apply them next time
                    you reopen the app.
                  </Text>
                </View>
                <Switch
                  value={prefs.autoUpdate}
                  onValueChange={(val) => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    void setAutoUpdate(val);
                  }}
                  trackColor={{
                    false: COLORS.separator,
                    true: COLORS.success,
                  }}
                  thumbColor={COLORS.white}
                  {...webSwitchProps}
                  accessibilityLabel="Download app updates automatically"
                />
              </View>
            </View>

            {/* Revert to Original Install */}
            {hasAnyCachedOta ? (
              <View style={styles.group}>
                <Pressable
                  onPress={() => void handleRevertPress()}
                  disabled={busy}
                  style={({ pressed }) => [
                    styles.revertRow,
                    pressed && !busy && styles.rowPressed,
                    busy && styles.btnDisabled,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Revert to originally installed version"
                  accessibilityState={{ disabled: busy, busy: reverting }}
                >
                  {reverting ? (
                    <ActivityIndicator size="small" color={COLORS.danger} />
                  ) : null}
                  <Text style={styles.revertRowText}>
                    {reverting
                      ? "Reverting to original version…"
                      : `Revert to original version (v${nativeState.bundledVersion})`}
                  </Text>
                </Pressable>
              </View>
            ) : null}

            {/* Manual Reinstall Options */}
            <View style={styles.card}>
              <Pressable
                onPress={handleToggleSideload}
                style={({ pressed }) => [
                  styles.accordionHeader,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="button"
                accessibilityState={{ expanded: sideloadExpanded }}
                accessibilityLabel="Manual reinstall options"
              >
                <View style={styles.flexOne}>
                  <Text style={styles.cardTitle}>Manual reinstall options</Text>
                  <Text style={styles.mutedMeta}>
                    Only needed when deeper iOS changes ship
                  </Text>
                </View>
                <Ionicons
                  name={sideloadExpanded ? "chevron-up" : "chevron-down"}
                  size={18}
                  color={COLORS.inkSubtle}
                />
              </Pressable>

              {sideloadExpanded ? (
                <View style={styles.accordionBody}>
                  <View style={styles.stepsList}>
                    {REINSTALL_STEPS.map((stepText, idx) => (
                      <View key={stepText} style={styles.stepRow}>
                        <View
                          style={styles.stepBadge}
                          accessibilityElementsHidden
                          importantForAccessibility="no"
                        >
                          <Text style={styles.stepNum}>{idx + 1}</Text>
                        </View>
                        <Text style={styles.stepText}>{stepText}</Text>
                      </View>
                    ))}
                  </View>

                  {checkingIpa ? (
                    <View style={styles.ipaLoadingRow}>
                      <ActivityIndicator size="small" color={COLORS.primary} />
                      <Text style={styles.cardSub}>
                        Checking latest installer…
                      </Text>
                    </View>
                  ) : latestIpa ? (
                    <View style={styles.ipaMetaBox}>
                      <View style={styles.rowBetween}>
                        <Text style={styles.ipaMetaTitle}>
                          {formatVersionLabel(
                            latestIpa.version,
                            latestIpa.buildNumber,
                          )}
                        </Text>
                        {latestIpa.ipaSizeBytes ? (
                          <Text style={styles.mutedMeta}>
                            {formatByteSize(latestIpa.ipaSizeBytes)}
                          </Text>
                        ) : null}
                      </View>
                      {latestIpa.publishedAt ? (
                        <Text style={styles.mutedMeta}>
                          Published {latestIpa.publishedAt.slice(0, 10)}
                        </Text>
                      ) : null}
                    </View>
                  ) : ipaResult?.status === "error" ? (
                    <View style={styles.rowBetween}>
                      <Text style={styles.cardSub}>
                        Couldn&apos;t load installer release info.
                      </Text>
                      <Pressable
                        onPress={() => void checkIpaFallback()}
                        style={({ pressed }) => [
                          styles.retryBtn,
                          pressed && styles.pressed,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel="Retry loading installer info"
                      >
                        <Text style={styles.retryText}>Retry</Text>
                      </Pressable>
                    </View>
                  ) : null}

                  <View style={styles.dualBtnRow}>
                    <Pressable
                      onPress={() =>
                        void openExternalHttps(
                          latestIpa?.ipaDownloadUrl ?? releasesUrl,
                        )
                      }
                      style={({ pressed }) => [
                        styles.secondaryTintBtn,
                        pressed && styles.pressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel="Download iOS installer file"
                    >
                      <Ionicons
                        name="download-outline"
                        size={16}
                        color={COLORS.primaryText}
                      />
                      <Text style={styles.secondaryTintText}>
                        Download .ipa
                      </Text>
                    </Pressable>

                    <Pressable
                      onPress={() =>
                        void handleCopy(
                          "ipa",
                          latestIpa?.ipaDownloadUrl ?? releasesUrl,
                        )
                      }
                      style={({ pressed }) => [
                        styles.neutralBtn,
                        pressed && styles.pressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel="Copy iOS installer download link"
                    >
                      <Ionicons
                        name={
                          copiedKey === "ipa" ? "checkmark" : "copy-outline"
                        }
                        size={15}
                        color={COLORS.inkSecondary}
                      />
                      <Text style={styles.neutralBtnText}>
                        {copiedKey === "ipa" ? "Copied" : "Copy link"}
                      </Text>
                    </Pressable>
                  </View>

                  <Text style={styles.storeLabel}>Add source in sideloader</Text>
                  <View style={styles.storeRow}>
                    {(
                      [
                        { id: "flarestore", label: "FlareStore" },
                        { id: "sidestore", label: "SideStore" },
                        { id: "altstore", label: "AltStore" },
                      ] as const
                    ).map((item) => (
                      <Pressable
                        key={item.id}
                        onPress={() => void handleOpenStore(item.id)}
                        style={({ pressed }) => [
                          styles.storeChip,
                          pressed && styles.pressed,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel={`Open source in ${item.label}`}
                      >
                        <Text style={styles.storeChipText}>{item.label}</Text>
                        <Ionicons
                          name="open-outline"
                          size={12}
                          color={COLORS.inkSecondary}
                        />
                      </Pressable>
                    ))}
                  </View>

                  {storeNotice ? (
                    <Text style={styles.storeNoticeText}>{storeNotice}</Text>
                  ) : null}

                  <Pressable
                    onPress={() => void handleCopy("source", sourceUrl)}
                    style={({ pressed }) => [
                      styles.copyBox,
                      pressed && styles.pressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="Copy FlareStore, SideStore, and AltStore source JSON URL"
                  >
                    <Text style={styles.copyLabel}>
                      {copiedKey === "source"
                        ? "Copied source link"
                        : "Source link (tap to copy)"}
                    </Text>
                    <Text style={styles.mono} numberOfLines={2}>
                      {sourceUrl}
                    </Text>
                  </Pressable>
                </View>
              ) : null}
            </View>

            {/* Collapsed Technical Details Accordion */}
            <View style={styles.card}>
              <Pressable
                onPress={() => setTechExpanded((prev) => !prev)}
                style={({ pressed }) => [
                  styles.accordionHeader,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="button"
                accessibilityState={{ expanded: techExpanded }}
                accessibilityLabel="Technical details"
              >
                <Text style={styles.cardTitle}>Technical details</Text>
                <Ionicons
                  name={techExpanded ? "chevron-up" : "chevron-down"}
                  size={18}
                  color={COLORS.inkSubtle}
                />
              </Pressable>

              {techExpanded ? (
                <View style={styles.accordionBody}>
                  <View style={styles.techRow}>
                    <Text style={styles.techLabel}>Bundled app</Text>
                    <Text style={styles.techValue}>
                      {formatVersionLabel(
                        nativeState.bundledVersion,
                        nativeState.bundledBuild,
                      )}
                    </Text>
                  </View>
                  <View style={styles.techRow}>
                    <Text style={styles.techLabel}>Installed commit</Text>
                    <Text style={styles.techValueMono}>
                      {installedSha ?? "—"}
                    </Text>
                  </View>
                  {manifest ? (
                    <View style={styles.techRow}>
                      <Text style={styles.techLabel}>Latest commit</Text>
                      <Text style={styles.techValueMono}>
                        {manifest.shortSha}
                      </Text>
                    </View>
                  ) : null}
                  {manifest?.message ? (
                    <View style={styles.techBlock}>
                      <Text style={styles.techLabel}>Release note</Text>
                      <Text style={styles.techBlockText}>
                        {manifest.message}
                      </Text>
                    </View>
                  ) : null}
                  {nativeState.rollback ? (
                    <View style={styles.techBlock}>
                      <Text style={styles.techLabel}>
                        Last rollback (v{nativeState.rollback.version} ·{" "}
                        {formatShortSha(nativeState.rollback.sha)})
                      </Text>
                      <Text style={styles.techBlockText}>
                        {nativeState.rollback.reason}
                      </Text>
                    </View>
                  ) : null}
                  {technicalError ? (
                    <View style={styles.techBlock}>
                      <Text style={styles.techLabel}>Last error</Text>
                      <Text style={styles.mono}>{technicalError}</Text>
                    </View>
                  ) : null}
                  <Pressable
                    onPress={() => void openExternalHttps(repoUrl)}
                    style={({ pressed }) => [
                      styles.repoLinkRow,
                      pressed && styles.pressed,
                    ]}
                    accessibilityRole="link"
                    accessibilityLabel={`Open ${nativeState.githubRepo} on GitHub`}
                  >
                    <View style={styles.repoLinkLeft}>
                      <Ionicons
                        name="logo-github"
                        size={15}
                        color={COLORS.inkSecondary}
                      />
                      <Text style={styles.repoLinkText} numberOfLines={1}>
                        {nativeState.githubRepo}
                      </Text>
                    </View>
                    <Ionicons
                      name="open-outline"
                      size={14}
                      color={COLORS.primaryText}
                    />
                  </Pressable>
                </View>
              ) : null}
            </View>
          </ScrollView>

          {/* Pinned Sticky Bottom Action Bar */}
          <View style={styles.footer}>
            <SpringPressable
              onPress={handlePrimaryAction}
              disabled={primaryDisabled}
              haptic="light"
              accessibilityRole="button"
              accessibilityLabel={primaryLabel}
              accessibilityState={{
                disabled: primaryDisabled,
                busy: primaryBusy,
              }}
              aria-label={primaryLabel}
              contentStyle={[
                styles.primaryBtn,
                primaryBusy && styles.primaryBtnBusy,
                (isDebugUpdateBlocked || isWeb) && styles.primaryBtnDisabled,
              ]}
            >
              {primaryBusy ? (
                <ActivityIndicator size="small" color={COLORS.white} />
              ) : (
                <Ionicons name={primaryIcon} size={18} color={COLORS.white} />
              )}
              <Text style={styles.primaryBtnText}>{primaryLabel}</Text>
            </SpringPressable>
            <Text style={styles.footerCaption}>
              Reverts automatically to the previous version if an update fails
              to open.
            </Text>
          </View>
        </SafeAreaView>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  flexOne: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.xxl,
    gap: SPACING.md,
    maxWidth: LAYOUT.pageMaxWidth,
    width: "100%",
    alignSelf: "center",
  },
  group: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    overflow: "hidden",
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.lg,
    gap: SPACING.sm + 2,
  },
  statusTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    flexWrap: "wrap",
  },
  statusPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  statusPillText: {
    fontSize: 12,
    fontWeight: "600",
  },
  statusTitle: {
    fontSize: 22,
    lineHeight: 27,
    fontWeight: "600",
    color: COLORS.ink,
    letterSpacing: -0.4,
    marginTop: 2,
    fontVariant: ["tabular-nums"],
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
    marginVertical: 2,
  },
  versionRow: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: SPACING.md,
  },
  versionCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  versionDivider: {
    width: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
  },
  versionLabel: {
    fontSize: 12,
    fontWeight: "500",
    color: COLORS.inkMuted,
  },
  versionValue: {
    fontSize: 18,
    fontWeight: "600",
    color: COLORS.ink,
    letterSpacing: -0.3,
    fontVariant: ["tabular-nums"],
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.ink,
    letterSpacing: -0.2,
  },
  cardSub: {
    fontSize: 14,
    lineHeight: 20,
    color: COLORS.inkSecondary,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  mutedMeta: {
    fontSize: 12.5,
    fontWeight: "400",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  progressLabel: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    fontWeight: "500",
    color: COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  progressPct: {
    fontSize: 13.5,
    fontWeight: "600",
    color: COLORS.primaryText,
    fontVariant: ["tabular-nums"],
  },
  metaChipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 2,
  },
  metaChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  metaChipText: {
    fontSize: 12,
    fontWeight: "500",
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
  amberBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    backgroundColor: COLORS.warningSoft,
    borderRadius: RADIUS.lg,
    padding: SPACING.md + 2,
  },
  amberTitle: {
    fontSize: 13.5,
    fontWeight: "600",
    color: COLORS.warning,
    marginBottom: 2,
  },
  amberBody: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.warning,
  },
  errorBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    backgroundColor: COLORS.dangerSoft,
    borderRadius: RADIUS.lg,
    padding: SPACING.md + 2,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    fontWeight: "500",
    lineHeight: 18,
    color: COLORS.danger,
  },
  infoBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    backgroundColor: COLORS.infoSoft,
    borderRadius: RADIUS.lg,
    padding: SPACING.md + 2,
  },
  infoText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.info,
  },
  bannerIcon: {
    marginTop: 1,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.md,
  },
  switchCopy: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  revertRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 50,
    paddingHorizontal: SPACING.lg,
  },
  revertRowText: {
    fontSize: 15.5,
    fontWeight: "400",
    color: COLORS.danger,
    fontVariant: ["tabular-nums"],
  },
  rowPressed: {
    backgroundColor: COLORS.surfaceMuted,
  },
  accordionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    minHeight: 44,
  },
  accordionBody: {
    gap: SPACING.md,
    paddingTop: SPACING.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.divider,
  },
  stepsList: {
    gap: 8,
  },
  stepRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  stepBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: COLORS.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  stepNum: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  stepText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
    color: COLORS.inkPrimary,
  },
  ipaLoadingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    paddingVertical: 4,
  },
  ipaMetaBox: {
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.md,
    padding: 11,
    gap: 2,
  },
  ipaMetaTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  retryBtn: {
    minHeight: 44,
    minWidth: 52,
    paddingHorizontal: SPACING.xs,
    alignItems: "flex-end",
    justifyContent: "center",
  },
  retryText: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  dualBtnRow: {
    flexDirection: "row",
    gap: SPACING.sm,
  },
  secondaryTintBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: COLORS.primarySoft,
    borderRadius: RADIUS.md,
    minHeight: 44,
    paddingHorizontal: 12,
  },
  secondaryTintText: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  neutralBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    backgroundColor: COLORS.surfaceSubtle,
    borderRadius: RADIUS.md,
    minHeight: 44,
    paddingHorizontal: 14,
  },
  neutralBtnText: {
    fontSize: 14,
    fontWeight: "500",
    color: COLORS.inkSecondary,
  },
  storeLabel: {
    fontSize: 12,
    fontWeight: "500",
    color: COLORS.inkMuted,
  },
  storeRow: {
    flexDirection: "row",
    gap: SPACING.sm,
  },
  storeChip: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.md,
    minHeight: 44,
    paddingHorizontal: 6,
  },
  storeChipText: {
    fontSize: 12.5,
    fontWeight: "500",
    color: COLORS.inkPrimary,
  },
  storeNoticeText: {
    fontSize: 12.5,
    lineHeight: 17.5,
    color: COLORS.primaryText,
    fontWeight: "500",
  },
  copyBox: {
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    gap: 4,
  },
  copyLabel: {
    fontSize: 12.5,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  mono: {
    fontSize: 12,
    color: COLORS.inkSecondary,
    lineHeight: 16.5,
    fontFamily: Platform.select({
      ios: "Menlo",
      android: "monospace",
      default: "monospace",
    }),
  },
  techRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.md,
  },
  techLabel: {
    fontSize: 13,
    color: COLORS.inkMuted,
  },
  techValue: {
    fontSize: 13,
    fontWeight: "500",
    color: COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  techValueMono: {
    fontSize: 12.5,
    fontWeight: "500",
    color: COLORS.inkPrimary,
    fontFamily: Platform.select({
      ios: "Menlo",
      android: "monospace",
      default: "monospace",
    }),
  },
  techBlock: {
    gap: 3,
  },
  techBlockText: {
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.inkPrimary,
  },
  repoLinkRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    minHeight: 44,
  },
  repoLinkLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  repoLinkText: {
    flex: 1,
    fontSize: 13,
    fontWeight: "500",
    color: COLORS.inkPrimary,
  },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.divider,
    backgroundColor: COLORS.surface,
    paddingHorizontal: SPACING.lg,
    paddingTop: 12,
    paddingBottom: 12,
    gap: 7,
  },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: COLORS.primary,
    minHeight: 50,
    borderRadius: RADIUS.md + 2,
    paddingHorizontal: SPACING.lg,
    maxWidth: LAYOUT.pageMaxWidth,
    width: "100%",
    alignSelf: "center",
  },
  primaryBtnBusy: {
    backgroundColor: COLORS.primaryBusy,
    opacity: 1,
  },
  primaryBtnDisabled: {
    opacity: 0.48,
  },
  primaryBtnText: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.white,
    letterSpacing: -0.15,
    fontVariant: ["tabular-nums"],
  },
  footerCaption: {
    fontSize: 12,
    color: COLORS.inkMuted,
    textAlign: "center",
  },
  pressed: {
    opacity: 0.72,
  },
  btnDisabled: {
    opacity: 0.48,
  },
});
