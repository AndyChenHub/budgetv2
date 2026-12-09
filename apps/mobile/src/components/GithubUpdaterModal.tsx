import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import * as Linking from "expo-linking";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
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
import { useOtaUpdate } from "../context/OtaUpdateContext";
import {
  formatByteSize,
  formatVersionLabel,
  getFlareStoreSourceUrl,
  getGithubReleasesPageUrl,
  isAllowedGithubDownloadUrl,
} from "../lib/appUpdate";
import {
  buildSideloadStoreUrl,
  formatOtaTimestamp,
  formatShortSha,
  getGithubRepoUrl,
  type OtaManifest,
  type SideloadStore,
} from "../lib/otaUpdate";
import { COLORS, RADIUS, SHADOWS, SPACING } from "../theme";
import { AnimatedBar, SpringPressable } from "./Motion";

function confirmDialog(
  title: string,
  message: string,
  confirmLabel: string,
  onConfirm: () => void,
) {
  if (Platform.OS === "web") {
    const fn = (globalThis as { confirm?: (m: string) => boolean }).confirm;
    if (typeof fn !== "function" || fn(`${title}\n\n${message}`)) {
      onConfirm();
    }
    return;
  }
  Alert.alert(title, message, [
    { text: "Cancel", style: "cancel" },
    { text: confirmLabel, style: "destructive", onPress: onConfirm },
  ]);
}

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
      label: "Reloading",
      bg: COLORS.obsidianSuccessSoft,
      fg: COLORS.obsidianSuccess,
      dot: COLORS.obsidianSuccess,
    };
  }
  if (params.downloading) {
    return {
      label: "Updating",
      bg: COLORS.obsidianInfoSoft,
      fg: COLORS.obsidianInfo,
      dot: COLORS.obsidianTint,
    };
  }
  if (params.hasPendingReload || params.status === "ready_to_reload") {
    return {
      label: "Restart to apply",
      bg: COLORS.obsidianSuccessSoft,
      fg: COLORS.obsidianSuccess,
      dot: COLORS.obsidianSuccess,
    };
  }
  if (params.checking) {
    return {
      label: "Checking",
      bg: COLORS.obsidianPillTrack,
      fg: COLORS.obsidianInkSecondary,
      dot: COLORS.obsidianInkMuted,
    };
  }
  if (params.status === "update_available") {
    return {
      label: "Update available",
      bg: COLORS.obsidianInfoSoft,
      fg: COLORS.obsidianInfo,
      dot: COLORS.obsidianTint,
    };
  }
  if (params.status === "native_update_required") {
    return {
      label: "Reinstall needed",
      bg: COLORS.obsidianWarningSoft,
      fg: COLORS.obsidianWarning,
      dot: COLORS.obsidianWarning,
    };
  }
  if (params.status === "up_to_date") {
    return {
      label: "Up to date",
      bg: COLORS.obsidianSuccessSoft,
      fg: COLORS.obsidianSuccess,
      dot: COLORS.obsidianSuccess,
    };
  }
  if (params.status === "not_published") {
    return {
      label: "Awaiting first release",
      bg: COLORS.obsidianPillTrack,
      fg: COLORS.obsidianInkSecondary,
      dot: COLORS.obsidianInkMuted,
    };
  }
  return {
    label: params.hasRunningOta ? "Updated in-app" : "Original install",
    bg: COLORS.obsidianPillTrack,
    fg: COLORS.obsidianInkSecondary,
    dot: params.hasRunningOta ? COLORS.obsidianSuccess : COLORS.obsidianInkMuted,
  };
}

function getHeroHeadline(params: {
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
    return pendingVer ? `v${pendingVer} ready to apply` : "Update ready to apply";
  }
  if (params.checking) return "Checking for updates…";
  switch (params.status) {
    case "update_available":
      return manifestVer ? `v${manifestVer} available` : "Update available";
    case "ready_to_reload":
      return manifestVer ? `v${manifestVer} ready to apply` : "Update ready to apply";
    case "native_update_required":
      return "Full reinstall required";
    case "up_to_date":
      return "You’re up to date";
    case "not_published":
      return "First update publishing";
    case "error":
      return "Couldn’t check for updates";
    default:
      return "App Updates";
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
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [storeNotice, setStoreNotice] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (checkResult?.status === "native_update_required") {
      setSideloadExpanded(true);
    }
  }, [checkResult?.status]);

  useEffect(() => {
    if (!modalOpen) {
      setStoreNotice(null);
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
  const installedSub = runningOta
    ? `Update ${formatShortSha(runningOta.sha)}`
    : nativeState.bundledCommitSha
      ? `Build ${nativeState.bundledBuild} · ${formatShortSha(nativeState.bundledCommitSha)}`
      : `Build ${nativeState.bundledBuild}`;

  const latestHeadline = manifest
    ? `v${manifest.version}`
    : checking
      ? "Checking…"
      : checkResult?.status === "not_published"
        ? "Not yet live"
        : "—";
  const latestSub = manifest
    ? `${manifest.shortSha}${manifest.bundleSize > 0 ? ` · ${formatByteSize(manifest.bundleSize)}` : ""}`
    : checkResult?.status === "error"
      ? "Offline or unreachable"
      : "Latest release";

  const pill = getStatusPillProps({
    checking,
    downloading,
    reloading,
    hasPendingReload: pendingReload !== null,
    status: checkResult?.status ?? null,
    hasRunningOta: runningOta !== null,
  });

  const heroTitle = getHeroHeadline({
    checking,
    downloading,
    reloading,
    hasPendingReload: pendingReload !== null,
    pendingVersion: pendingReload?.version,
    status: checkResult?.status ?? null,
    manifestVersion: manifest?.version,
  });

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
    if (!isAllowedGithubDownloadUrl(url)) {
      setStoreNotice("Blocked an unrecognized download link.");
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
        `Copied Source JSON URL — paste it inside ${label} → Sources on your iPhone.`,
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
      `${label} didn’t handle the direct link — copied the Source JSON URL so you can paste it in ${label} → Sources.`,
    );
  }

  function handleToggleSideload() {
    const next = !sideloadExpanded;
    setSideloadExpanded(next);
    if (next && !ipaResult && !checkingIpa) {
      void checkIpaFallback();
    }
  }

  function handleRevertPress() {
    const targetVer = formatVersionLabel(
      nativeState.bundledVersion,
      nativeState.bundledBuild,
    );
    confirmDialog(
      "Revert to original version?",
      `This removes the downloaded in-app update and immediately restarts ${targetVer}. Your transactions, budgets, and Apple Pay settings stay untouched.`,
      "Revert & Restart",
      () => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(
          () => undefined,
        );
        void revertToBundled();
      },
    );
  }

  function handlePrimaryAction() {
    if (busy || checking) return;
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
      // Debug iOS build: re-check instead of attempting native replacement.
      void checkNow({ silent: false, allowAutoDownload: false });
      return;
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
          ? "Verifying update integrity…"
          : progress && progress.totalBytes > 0
            ? `Downloading (${formatByteSize(progress.bytesWritten)} / ${formatByteSize(progress.totalBytes)})…`
            : "Downloading update…";
  const progressPct = Math.round(progress?.percent ?? (reloading ? 100 : 0));

  let primaryLabel = "Check for Updates";
  let primaryIcon: keyof typeof Ionicons.glyphMap = "sync-outline";
  let primaryStyle: "blue" | "green" = "blue";
  if (reverting) {
    primaryLabel = "Reverting…";
  } else if (reloading) {
    primaryLabel = "Restarting App…";
    primaryStyle = "green";
  } else if (downloading) {
    primaryLabel =
      progress?.phase === "verifying"
        ? "Verifying Update…"
        : `Downloading… ${progressPct}%`;
  } else if (pendingReload || checkResult?.status === "ready_to_reload") {
    const ver = (pendingReload?.version ?? manifest?.version ?? "").trim();
    primaryLabel = ver ? `Restart to Apply v${ver}` : "Restart to Apply Update";
    primaryIcon = "refresh";
    primaryStyle = "green";
  } else if (checkResult?.status === "native_update_required") {
    primaryLabel = latestIpa
      ? `Download v${latestIpa.version}`
      : "Open GitHub Releases";
    primaryIcon = "download-outline";
  } else if (checkResult?.status === "update_available") {
    if (Platform.OS === "web") {
      primaryLabel = "Refresh Web Preview";
      primaryIcon = "refresh";
    } else {
      primaryLabel = "Install Update";
      primaryIcon = "flash";
    }
  } else if (checking) {
    primaryLabel = "Checking…";
  }

  return (
    <Modal
      visible={modalOpen}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={() => {
        if (!reloading) closeModal();
      }}
    >
      <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
        {/* Sheet Header */}
        <View style={styles.header}>
          <Pressable
            onPress={() => {
              if (!busy && !checking) {
                void Haptics.selectionAsync().catch(() => undefined);
                void checkNow({ silent: false, allowAutoDownload: false });
              }
            }}
            disabled={busy || checking}
            style={({ pressed }) => [
              styles.headerIconBtn,
              (pressed || checking || busy) && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Re-check GitHub for updates"
          >
            {checking ? (
              <ActivityIndicator size="small" color={COLORS.inkSecondary} />
            ) : (
              <Ionicons name="refresh" size={18} color={COLORS.inkPrimary} />
            )}
          </Pressable>

          <View style={styles.headerCenter}>
            <Text style={styles.headerTitle}>App Updates</Text>
            {prefs.lastCheckedAt ? (
              <Text style={styles.headerSub}>
                Checked{" "}
                {formatOtaTimestamp(prefs.lastCheckedAt).replace(
                  /^Just now$/,
                  "just now",
                )}
              </Text>
            ) : null}
          </View>

          <Pressable
            onPress={() => {
              if (!reloading) closeModal();
            }}
            disabled={reloading}
            style={({ pressed }) => [
              styles.headerIconBtn,
              (pressed || reloading) && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Close updater"
          >
            <Ionicons name="close" size={20} color={COLORS.inkPrimary} />
          </Pressable>
        </View>

        <ScrollView
          style={styles.flexOne}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Matte Obsidian Flagship Status Slab */}
          <View style={styles.heroCard}>
            <View style={styles.heroTopRow}>
              <View style={[styles.statusPill, { backgroundColor: pill.bg }]}>
                <View
                  style={[styles.statusDot, { backgroundColor: pill.dot }]}
                />
                <Text style={[styles.statusPillText, { color: pill.fg }]}>
                  {pill.label}
                </Text>
              </View>

              <Pressable
                onPress={() => void openExternalHttps(repoUrl)}
                hitSlop={10}
                style={({ pressed }) => [
                  styles.repoChip,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="link"
                accessibilityLabel={`Open ${nativeState.githubRepo} on GitHub`}
              >
                <Ionicons
                  name="logo-github"
                  size={13}
                  color={COLORS.obsidianInkMuted}
                />
                <Text style={styles.repoChipText} numberOfLines={1}>
                  {nativeState.githubRepo}
                </Text>
              </Pressable>
            </View>

            <Text style={styles.heroTitle}>{heroTitle}</Text>
            <Text style={styles.heroDesc}>
              {pendingReload
                ? "Verified and ready. Tap Restart below, or reopen the app later to apply it."
                : checkResult?.status === "native_update_required"
                  ? "This release includes deeper iOS changes and needs a reinstall using the options below."
                  : "Updates download right inside the app without needing to reinstall."}
            </Text>

            {/* Side-by-side Installed vs Latest readout deck */}
            <View style={styles.telemetryDeck}>
              <View style={styles.telemetryCol}>
                <Text style={styles.telemetryEyebrow}>Installed</Text>
                <Text style={styles.telemetryValue} numberOfLines={1}>
                  {installedHeadline}
                </Text>
                <Text
                  style={[
                    styles.telemetrySub,
                    runningOta && styles.telemetrySubAccent,
                  ]}
                  numberOfLines={1}
                >
                  {installedSub}
                </Text>
              </View>

              <View style={styles.telemetryDivider} />

              <View style={styles.telemetryCol}>
                <Text style={styles.telemetryEyebrow}>Latest</Text>
                <Text style={styles.telemetryValue} numberOfLines={1}>
                  {latestHeadline}
                </Text>
                <Text style={styles.telemetrySub} numberOfLines={1}>
                  {latestSub}
                </Text>
              </View>
            </View>
          </View>

          {/* Animated Download / Verify Progress Card */}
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
                height={10}
                trackColor={COLORS.surfaceSubtle}
                fillColor={
                  progressPct >= 100 ? COLORS.successMark : COLORS.primaryBright
                }
                durationMs={200}
              />
            </View>
          ) : null}

          {/* Automatic Crash-Rollback Recovery Notice */}
          {nativeState.rollback ? (
            <View style={styles.amberBanner} accessibilityRole="alert">
              <Ionicons
                name="shield-checkmark"
                size={18}
                color={COLORS.warning}
                style={styles.bannerIcon}
              />
              <View style={styles.flexOne}>
                <Text style={styles.amberTitle}>
                  Auto-reverted from v{nativeState.rollback.version} (#
                  {formatShortSha(nativeState.rollback.sha)})
                </Text>
                <Text style={styles.amberBody}>
                  {nativeState.rollback.reason} Auto-download is paused for that
                  commit until a newer update ships.
                </Text>
              </View>
            </View>
          ) : null}

          {/* Error Box */}
          {error ? (
            <View style={styles.errorBanner} accessibilityRole="alert">
              <Ionicons
                name="alert-circle"
                size={18}
                color={COLORS.danger}
                style={styles.bannerIcon}
              />
              <Text style={styles.errorText}>{error}</Text>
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
                Update {checkResult.manifest.shortSha} was previously rolled
                back on this phone after a startup error. You can still retry it
                manually below.
              </Text>
            </View>
          ) : null}

          {/* Latest Release Details Card */}
          {manifest ? (
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>What&apos;s New</Text>
                {manifest.publishedAt ? (
                  <Text style={styles.mutedMeta}>
                    {formatOtaTimestamp(manifest.publishedAt)}
                  </Text>
                ) : null}
              </View>
              <Text style={styles.commitMsg}>
                {manifest.message || `Release v${manifest.version}`}
              </Text>
              <View style={styles.metaChipRow}>
                <View style={styles.metaChip}>
                  <Ionicons
                    name="lock-closed-outline"
                    size={12}
                    color={COLORS.success}
                  />
                  <Text style={styles.metaChipText}>Verified</Text>
                </View>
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
                The latest update is still publishing. Check back in about a
                minute.
              </Text>
            </View>
          ) : null}

          {/* Honest Environment Notice on Web / Expo Go / Debug */}
          {!canInstallNativeOta ? (
            <View style={styles.infoBanner}>
              <Ionicons
                name="phone-portrait-outline"
                size={18}
                color={COLORS.info}
                style={styles.bannerIcon}
              />
              <Text style={styles.infoText}>
                {Platform.OS === "web"
                  ? "Web preview shows live update status. In-app updates run automatically inside the installed iPhone app."
                  : nativeState.isDebug
                    ? "In-app updates are disabled in debug builds and activate automatically in release installs."
                    : "Reinstall the latest iPhone build once to enable automatic in-app updates."}
              </Text>
            </View>
          ) : null}

          {/* Automatic Background Update Toggle */}
          <View style={styles.card}>
            <View style={styles.switchRow}>
              <View style={styles.switchCopy}>
                <Text style={styles.cardTitle}>Automatic updates</Text>
                <Text style={styles.cardSub}>
                  Downloads updates in the background and applies them the next
                  time you reopen the app.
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
                accessibilityLabel="Download and verify app updates automatically"
              />
            </View>
          </View>

          {/* Revert to Original Install */}
          {hasAnyCachedOta ? (
            <Pressable
              onPress={handleRevertPress}
              disabled={busy}
              style={({ pressed }) => [
                styles.revertBtn,
                (pressed || busy) && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Revert to originally installed version"
            >
              {reverting ? (
                <ActivityIndicator size="small" color={COLORS.danger} />
              ) : (
                <Ionicons
                  name="arrow-undo-outline"
                  size={17}
                  color={COLORS.danger}
                />
              )}
              <Text style={styles.revertBtnText}>
                {reverting
                  ? "Reverting to original version…"
                  : `Revert to Original Version (v${nativeState.bundledVersion})`}
              </Text>
            </Pressable>
          ) : null}

          {/* Collapsible Manual Install Fallback */}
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
              <View style={styles.accordionLeft}>
                <View style={styles.accordionIcon}>
                  <Ionicons
                    name="layers-outline"
                    size={16}
                    color={COLORS.inkSecondary}
                  />
                </View>
                <View style={styles.flexOne}>
                  <Text style={styles.cardTitle}>Manual Reinstall Options</Text>
                  <Text style={styles.mutedMeta}>
                    Only needed when deeper iOS features change
                  </Text>
                </View>
              </View>
              <Ionicons
                name={sideloadExpanded ? "chevron-up" : "chevron-down"}
                size={18}
                color={COLORS.inkMuted}
              />
            </Pressable>

            {sideloadExpanded ? (
              <View style={styles.sideloadBody}>
                {checkingIpa ? (
                  <View style={styles.ipaLoadingRow}>
                    <ActivityIndicator size="small" color={COLORS.primary} />
                    <Text style={styles.cardSub}>
                      Checking latest .ipa release…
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
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel="Retry loading installer info"
                    >
                      <Text style={styles.copyLabel}>Retry</Text>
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
                      styles.secondaryFillBtn,
                      pressed && styles.pressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="Download iOS installer file"
                  >
                    <Ionicons
                      name="download-outline"
                      size={16}
                      color={COLORS.white}
                    />
                    <Text style={styles.secondaryFillText}>Download .ipa</Text>
                  </Pressable>

                  <Pressable
                    onPress={() =>
                      void handleCopy(
                        "ipa",
                        latestIpa?.ipaDownloadUrl ?? releasesUrl,
                      )
                    }
                    style={({ pressed }) => [
                      styles.secondaryOutlineBtn,
                      pressed && styles.pressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="Copy iOS installer download URL"
                  >
                    <Ionicons
                      name={
                        copiedKey === "ipa" ? "checkmark" : "copy-outline"
                      }
                      size={15}
                      color={COLORS.primaryText}
                    />
                    <Text style={styles.secondaryOutlineText}>
                      {copiedKey === "ipa" ? "Copied" : "Copy .ipa URL"}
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
                      ? "Copied Source JSON URL"
                      : "Source JSON URL (tap to copy)"}
                  </Text>
                  <Text style={styles.mono} numberOfLines={2}>
                    {sourceUrl}
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        </ScrollView>

        {/* Pinned Sticky Bottom Action Bar */}
        <View style={styles.footer}>
          <SpringPressable
            onPress={handlePrimaryAction}
            disabled={busy || checking}
            haptic="light"
            accessibilityRole="button"
            accessibilityLabel={primaryLabel}
            aria-label={primaryLabel}
            contentStyle={[
              styles.primaryBtn,
              primaryStyle === "blue" && styles.primaryBtnBlue,
              primaryStyle === "green" && styles.primaryBtnGreen,
              (busy || checking) && styles.primaryBtnDisabled,
            ]}
          >
            {busy || checking ? (
              <ActivityIndicator size="small" color={COLORS.white} />
            ) : (
              <Ionicons name={primaryIcon} size={18} color={COLORS.white} />
            )}
            <Text style={styles.primaryBtnText}>{primaryLabel}</Text>
          </SpringPressable>
          <Text style={styles.footerCaption}>
            Automatically reverts to the last working version if an update fails
            to open
          </Text>
        </View>
      </SafeAreaView>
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
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.separator,
    backgroundColor: COLORS.surface,
    gap: SPACING.sm,
  },
  headerCenter: {
    flex: 1,
    alignItems: "center",
    gap: 1,
  },
  headerTitle: {
    fontSize: 16.5,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.3,
  },
  headerSub: {
    fontSize: 11.5,
    fontWeight: "500",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  headerIconBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.surfaceSubtle,
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.xxl,
    gap: SPACING.md,
    maxWidth: 620,
    width: "100%",
    alignSelf: "center",
  },
  heroCard: {
    backgroundColor: COLORS.obsidian,
    borderRadius: RADIUS.hero,
    padding: SPACING.lg + 2,
    borderWidth: 1,
    borderColor: COLORS.obsidianRim,
    borderTopColor: COLORS.obsidianRimTop,
    gap: SPACING.sm + 2,
    ...SHADOWS.obsidian,
  },
  heroTopRow: {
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
    fontSize: 11.5,
    fontWeight: "700",
    letterSpacing: 0.1,
  },
  repoChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.obsidianPillTrack,
    maxWidth: "58%",
  },
  repoChipText: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.obsidianInkMuted,
  },
  heroTitle: {
    fontSize: 25,
    fontWeight: "700",
    color: COLORS.obsidianInk,
    letterSpacing: -0.6,
    marginTop: 2,
    fontVariant: ["tabular-nums"],
  },
  heroDesc: {
    fontSize: 13,
    lineHeight: 18.5,
    color: COLORS.obsidianInkSecondary,
  },
  telemetryDeck: {
    flexDirection: "row",
    alignItems: "stretch",
    backgroundColor: COLORS.obsidianRaised,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.obsidianRim,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginTop: 4,
    gap: 12,
  },
  telemetryCol: {
    flex: 1,
    gap: 3,
  },
  telemetryDivider: {
    width: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.obsidianDivider,
  },
  telemetryEyebrow: {
    fontSize: 11.5,
    fontWeight: "600",
    color: COLORS.obsidianInkMuted,
  },
  telemetryValue: {
    fontSize: 18,
    fontWeight: "700",
    color: COLORS.obsidianInk,
    letterSpacing: -0.35,
    fontVariant: ["tabular-nums"],
  },
  telemetrySub: {
    fontSize: 11.5,
    fontWeight: "500",
    color: COLORS.obsidianInkMuted,
    fontVariant: ["tabular-nums"],
  },
  telemetrySubAccent: {
    color: COLORS.obsidianSuccess,
    fontWeight: "600",
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    padding: SPACING.lg,
    gap: SPACING.sm,
    ...SHADOWS.card,
  },
  cardTitle: {
    fontSize: 15.5,
    fontWeight: "600",
    color: COLORS.ink,
    letterSpacing: -0.2,
  },
  cardSub: {
    fontSize: 12.5,
    lineHeight: 18,
    color: COLORS.inkSecondary,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  mutedMeta: {
    fontSize: 12,
    fontWeight: "500",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  progressLabel: {
    flex: 1,
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  progressPct: {
    fontSize: 13,
    fontWeight: "700",
    color: COLORS.primaryText,
    fontVariant: ["tabular-nums"],
  },
  commitMsg: {
    fontSize: 14,
    fontWeight: "500",
    color: COLORS.inkPrimary,
    lineHeight: 20,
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
    backgroundColor: COLORS.bg,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  metaChipText: {
    fontSize: 11.5,
    fontWeight: "600",
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
  amberBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    backgroundColor: COLORS.warningSoft,
    borderRadius: RADIUS.lg,
    padding: SPACING.md,
  },
  amberTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: COLORS.warning,
    marginBottom: 2,
    fontVariant: ["tabular-nums"],
  },
  amberBody: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 17.5,
    color: COLORS.warning,
    fontVariant: ["tabular-nums"],
  },
  errorBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: COLORS.dangerBorder,
    borderRadius: RADIUS.lg,
    padding: SPACING.md,
  },
  errorText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: "600",
    lineHeight: 17.5,
    color: COLORS.danger,
  },
  infoBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    backgroundColor: COLORS.infoSoft,
    borderRadius: RADIUS.lg,
    padding: SPACING.md,
  },
  infoText: {
    flex: 1,
    fontSize: 12.5,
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
    gap: 3,
  },
  revertBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: COLORS.dangerBorder,
    borderRadius: RADIUS.lg,
    minHeight: 48,
    paddingHorizontal: SPACING.md,
  },
  revertBtnText: {
    fontSize: 13.5,
    fontWeight: "700",
    color: COLORS.danger,
    fontVariant: ["tabular-nums"],
  },
  accordionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    minHeight: 44,
  },
  accordionLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  accordionIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: COLORS.bg,
    alignItems: "center",
    justifyContent: "center",
  },
  sideloadBody: {
    gap: SPACING.sm + 2,
    paddingTop: SPACING.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.divider,
  },
  ipaLoadingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    paddingVertical: 4,
  },
  ipaMetaBox: {
    backgroundColor: COLORS.bg,
    borderRadius: RADIUS.md,
    padding: 10,
    gap: 2,
  },
  ipaMetaTitle: {
    fontSize: 13.5,
    fontWeight: "700",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  dualBtnRow: {
    flexDirection: "row",
    gap: SPACING.sm,
  },
  secondaryFillBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: COLORS.primary,
    borderRadius: RADIUS.md,
    minHeight: 44,
    paddingHorizontal: 12,
  },
  secondaryFillText: {
    fontSize: 13.5,
    fontWeight: "700",
    color: COLORS.white,
  },
  secondaryOutlineBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    backgroundColor: COLORS.primarySoft,
    borderWidth: 1,
    borderColor: COLORS.primaryBorder,
    borderRadius: RADIUS.md,
    minHeight: 44,
    paddingHorizontal: 12,
  },
  secondaryOutlineText: {
    fontSize: 13,
    fontWeight: "700",
    color: COLORS.primaryText,
  },
  storeLabel: {
    fontSize: 11.5,
    fontWeight: "600",
    color: COLORS.inkMuted,
    marginTop: 2,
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
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    minHeight: 44,
    paddingHorizontal: 6,
  },
  storeChipText: {
    fontSize: 12.5,
    fontWeight: "600",
    color: COLORS.inkPrimary,
  },
  storeNoticeText: {
    fontSize: 12,
    lineHeight: 17,
    color: COLORS.primaryText,
    fontWeight: "500",
  },
  copyBox: {
    backgroundColor: COLORS.bg,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    gap: 3,
  },
  copyLabel: {
    fontSize: 11.5,
    fontWeight: "700",
    color: COLORS.primaryText,
  },
  mono: {
    fontSize: 11.5,
    color: COLORS.inkSecondary,
    lineHeight: 16,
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
    minHeight: 50,
    borderRadius: RADIUS.lg,
    paddingHorizontal: SPACING.lg,
    maxWidth: 620,
    width: "100%",
    alignSelf: "center",
  },
  primaryBtnBlue: {
    backgroundColor: COLORS.primary,
  },
  primaryBtnGreen: {
    backgroundColor: COLORS.success,
  },
  primaryBtnDisabled: {
    opacity: 0.65,
  },
  primaryBtnText: {
    fontSize: 15.5,
    fontWeight: "700",
    color: COLORS.white,
    letterSpacing: -0.2,
    fontVariant: ["tabular-nums"],
  },
  footerCaption: {
    fontSize: 11,
    color: COLORS.inkMuted,
    textAlign: "center",
    fontVariant: ["tabular-nums"],
  },
  pressed: {
    opacity: 0.72,
  },
});
