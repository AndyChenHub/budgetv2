import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import Constants from "expo-constants";
import * as Linking from "expo-linking";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useBudget } from "../../context/BudgetContext";
import {
  checkForAppUpdate,
  formatByteSize,
  formatVersionLabel,
  getFlareStoreSourceUrl,
  isAllowedGithubDownloadUrl,
  normalizeGithubRepo,
  type AppUpdateCheckResult,
} from "../../lib/appUpdate";
import { getCurrentMonthKey } from "../../lib/id";
import { getMemberMonthTabLabel } from "../../lib/transactions";
import { COLORS, RADIUS, SHADOWS, SPACING } from "../../theme";

const SHORTCUT_JSON_TEMPLATE = JSON.stringify(
  {
    merchant: "<Shortcut Input: Merchant>",
    amount: "<Shortcut Input: Amount>",
    card_label: "<Shortcut Input: Card or Pass>",
    occurred_at: "<Formatted Current Date (ISO 8601)>",
  },
  null,
  2,
);

const APP_VERSION = Constants.expoConfig?.version ?? "0.1.0";
const APP_BUILD = Constants.expoConfig?.ios?.buildNumber ?? "1";
const APP_BUNDLE_ID =
  Constants.expoConfig?.ios?.bundleIdentifier ?? "com.household.budgetapp";
const GITHUB_REPO = normalizeGithubRepo(process.env.EXPO_PUBLIC_GITHUB_REPO);
const FLARESTORE_SOURCE_URL = getFlareStoreSourceUrl(GITHUB_REPO);

export default function SettingsScreen() {
  const {
    mode,
    authUser,
    signOut,
    ingestWebhookUrl,
    household,
    members,
    activeMember,
    setActiveMemberId,
    queuedMutations,
    flushOfflineQueue,
    pullingSheets,
    lastSheetPull,
    pullFromSheets,
  } = useBudget();

  const [copiedField, setCopiedField] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [pullError, setPullError] = useState<string | null>(null);
  const [updateResult, setUpdateResult] =
    useState<AppUpdateCheckResult | null>(null);

  async function handlePullSheets() {
    setPullError(null);
    try {
      await pullFromSheets();
    } catch (err) {
      setPullError(
        err instanceof Error
          ? err.message
          : "Could not pull historical rows from Google Sheets.",
      );
    }
  }

  async function executeSignOut() {
    setSigningOut(true);
    try {
      await signOut();
    } finally {
      setSigningOut(false);
    }
  }

  function handleSignOutPress() {
    if (queuedMutations.length === 0) {
      void executeSignOut();
      return;
    }
    const msg = `You have ${queuedMutations.length} offline change(s) queued. They stay safely saved for your account on this device and will sync next time you sign back in.`;
    if (Platform.OS === "web") {
      const ok =
        typeof (globalThis as { confirm?: (m: string) => boolean }).confirm ===
        "function"
          ? (globalThis as { confirm: (m: string) => boolean }).confirm(
              `Sign out now?\n\n${msg}`,
            )
          : true;
      if (ok) void executeSignOut();
      return;
    }
    Alert.alert("Sign out now?", msg, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Sign Out",
        style: "destructive",
        onPress: () => void executeSignOut(),
      },
    ]);
  }

  async function copy(label: string, value: string) {
    await Clipboard.setStringAsync(value);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    setCopiedField(label);
    copyTimerRef.current = setTimeout(() => setCopiedField(null), 2000);
  }

  async function handleCheckUpdates() {
    setCheckingUpdate(true);
    try {
      const res = await checkForAppUpdate({
        currentVersion: APP_VERSION,
        currentBuild: APP_BUILD,
        bundleIdentifier: APP_BUNDLE_ID,
        repo: GITHUB_REPO,
      });
      setUpdateResult(res);
    } finally {
      setCheckingUpdate(false);
    }
  }

  async function openTrustedUrl(url: string) {
    if (!isAllowedGithubDownloadUrl(url)) return;
    await Linking.openURL(url).catch(() => undefined);
  }

  const cfg = household.sheetConfig;
  const activeTabLabel = getMemberMonthTabLabel(
    cfg,
    getCurrentMonthKey(),
    activeMember?.sheetCode,
  );
  const installedLabel = formatVersionLabel(APP_VERSION, APP_BUILD);

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.titleRow}>
        <Text style={styles.title}>Settings</Text>
        <View style={styles.modePill}>
          <Text style={styles.modePillText}>
            {mode === "demo" ? "Demo" : "Live"}
          </Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >

        {mode === "supabase" ? (
          <View style={styles.card}>
            <View style={styles.updateHeaderRow}>
              <Text style={styles.cardTitle}>Your Account</Text>
              <Text style={styles.authPill}>Signed in</Text>
            </View>
            {activeMember ? (
              <View style={[styles.memberRow, styles.memberRowActive]}>
                <View style={styles.memberLeft}>
                  <View
                    style={[
                      styles.avatar,
                      { backgroundColor: activeMember.avatarColor },
                    ]}
                  >
                    <Text style={styles.avatarText}>
                      {activeMember.displayName.slice(0, 1).toUpperCase()}
                    </Text>
                  </View>
                  <View style={styles.accountMeta}>
                    <Text style={styles.memberName}>
                      {activeMember.displayName}
                      {activeMember.sheetCode
                        ? ` (${activeMember.sheetCode})`
                        : ""}
                    </Text>
                    {authUser?.email ? (
                      <Text style={styles.accountEmail} numberOfLines={1}>
                        {authUser.email}
                      </Text>
                    ) : null}
                  </View>
                </View>
                <Ionicons
                  name="shield-checkmark"
                  size={20}
                  color={COLORS.primary}
                />
              </View>
            ) : null}
            <Text style={styles.cardSub}>
              Transactions only shows your own entries; Summary combines
              everyone in the household.
            </Text>
            <Pressable
              onPress={handleSignOutPress}
              disabled={signingOut}
              style={[
                styles.signOutBtn,
                signingOut && styles.actionBtnDisabled,
              ]}
              accessibilityRole="button"
            >
              <Ionicons
                name="log-out-outline"
                size={16}
                color={COLORS.danger}
              />
              <Text style={styles.signOutBtnText}>
                {signingOut ? "Signing out…" : "Sign Out"}
              </Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Your Profile (Demo Mode)</Text>
            <Text style={styles.cardSub}>
              Switch profiles to test personal isolation locally. Live Supabase
              builds require signing in with your email and password.
            </Text>
            <View style={styles.memberList} accessibilityRole="radiogroup">
              {members.map((m) => {
                const selected = activeMember?.id === m.id;
                return (
                  <Pressable
                    key={m.id}
                    onPress={() => void setActiveMemberId(m.id)}
                    style={[styles.memberRow, selected && styles.memberRowActive]}
                    accessibilityRole="radio"
                    aria-checked={selected}
                    accessibilityState={{ checked: selected }}
                  >
                    <View style={styles.memberLeft}>
                      <View
                        style={[styles.avatar, { backgroundColor: m.avatarColor }]}
                      >
                        <Text style={styles.avatarText}>
                          {m.displayName.slice(0, 1).toUpperCase()}
                        </Text>
                      </View>
                      <Text style={styles.memberName}>
                        {m.displayName}
                        {m.sheetCode ? ` (${m.sheetCode})` : ""}
                      </Text>
                    </View>
                    {selected ? (
                      <Ionicons
                        name="checkmark-circle"
                        size={22}
                        color={COLORS.primary}
                      />
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}

        <View style={styles.card}>
          <View style={styles.updateHeaderRow}>
            <Text style={styles.cardTitle}>Google Sheets History</Text>
            {lastSheetPull ? (
              <Text style={styles.authPill}>
                {lastSheetPull.summary.months.length} month
                {lastSheetPull.summary.months.length === 1 ? "" : "s"}
              </Text>
            ) : null}
          </View>
          <Text style={styles.cardSub}>
            Pulls past and edited rows from every monthly member tab (
            <Text style={styles.codeInline}>J:M</Text>, strictly read-only).
            Rows already pushed from the app are skipped so nothing duplicates.
          </Text>

          <Pressable
            onPress={() => void handlePullSheets()}
            disabled={pullingSheets}
            style={[
              styles.actionBtn,
              pullingSheets && styles.actionBtnDisabled,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Pull historical months from Google Sheets"
          >
            {pullingSheets ? (
              <View style={styles.btnInner}>
                <ActivityIndicator size="small" color={COLORS.white} />
                <Text style={styles.actionBtnText}>
                  Pulling from Google Sheets…
                </Text>
              </View>
            ) : (
              <View style={styles.btnInner}>
                <Ionicons
                  name="sync-outline"
                  size={18}
                  color={COLORS.white}
                />
                <Text style={styles.actionBtnText}>
                  Pull History from Google Sheets
                </Text>
              </View>
            )}
          </Pressable>

          {lastSheetPull ? (
            <View style={styles.okBox}>
              <Ionicons
                name="checkmark-circle-outline"
                size={16}
                color={COLORS.success}
              />
              <Text style={styles.okText}>
                {`Checked ${lastSheetPull.summary.tabsScanned} tab(s) · ${lastSheetPull.summary.activeImported} sheet row(s) active (+${lastSheetPull.summary.inserted + lastSheetPull.summary.restored} added, −${lastSheetPull.summary.removed} removed, ${lastSheetPull.summary.skippedAppTagged} app-synced skipped).`}
              </Text>
            </View>
          ) : null}

          {lastSheetPull && lastSheetPull.summary.warnings.length > 0 ? (
            <View style={styles.infoBox}>
              <Ionicons
                name="information-circle-outline"
                size={16}
                color={COLORS.info}
              />
              <Text style={styles.infoText}>
                {lastSheetPull.summary.warnings.join(" ")}
              </Text>
            </View>
          ) : null}

          {pullError ? (
            <View style={styles.warnBox}>
              <Ionicons
                name="alert-circle-outline"
                size={16}
                color={COLORS.warning}
              />
              <Text style={styles.warnText}>{pullError}</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.card}>
          <View style={styles.updateHeaderRow}>
            <Text style={styles.cardTitle}>App Updates (FlareStore)</Text>
            <Text style={styles.versionPill}>{installedLabel}</Text>
          </View>
          <Text style={styles.cardSub}>
            Checks GitHub Releases ({GITHUB_REPO}) for the latest .ipa built
            from <Text style={styles.codeInline}>main</Text>. iOS blocks apps
            from overwriting themselves directly, so install updates via{" "}
            <Text style={styles.codeInline}>FlareStore</Text>.
          </Text>

          <Pressable
            onPress={() => void handleCheckUpdates()}
            disabled={checkingUpdate}
            style={[styles.actionBtn, checkingUpdate && styles.actionBtnDisabled]}
            accessibilityRole="button"
            accessibilityLabel="Check GitHub for app updates"
          >
            {checkingUpdate ? (
              <View style={styles.btnInner}>
                <ActivityIndicator size="small" color={COLORS.white} />
                <Text style={styles.actionBtnText}>Checking GitHub...</Text>
              </View>
            ) : (
              <View style={styles.btnInner}>
                <Ionicons
                  name="cloud-download-outline"
                  size={18}
                  color={COLORS.white}
                />
                <Text style={styles.actionBtnText}>Check for Updates</Text>
              </View>
            )}
          </Pressable>

          {updateResult?.status === "update_available" ? (
            <View style={styles.updateAvailBox}>
              <View style={styles.updateHeaderRow}>
                <Text style={styles.updateAvailTitle}>
                  Update ready:{" "}
                  {formatVersionLabel(
                    updateResult.latest.version,
                    updateResult.latest.buildNumber,
                  )}
                </Text>
                {updateResult.latest.ipaSizeBytes ? (
                  <Text style={styles.updateAvailMeta}>
                    {formatByteSize(updateResult.latest.ipaSizeBytes)}
                  </Text>
                ) : null}
              </View>
              {updateResult.latest.publishedAt ? (
                <Text style={styles.updateAvailMeta}>
                  Published {updateResult.latest.publishedAt.slice(0, 10)}
                </Text>
              ) : null}
              {updateResult.latest.notes ? (
                <Text style={styles.updateNotes} numberOfLines={5}>
                  {updateResult.latest.notes}
                </Text>
              ) : null}
              <View style={styles.updateActionsRow}>
                <Pressable
                  onPress={() =>
                    void openTrustedUrl(updateResult.latest.ipaDownloadUrl)
                  }
                  style={styles.updatePrimaryBtn}
                  accessibilityRole="button"
                >
                  <Ionicons
                    name="download-outline"
                    size={16}
                    color={COLORS.white}
                  />
                  <Text style={styles.updatePrimaryText}>Download .ipa</Text>
                </Pressable>
                <Pressable
                  onPress={() =>
                    void copy("ipa", updateResult.latest.ipaDownloadUrl)
                  }
                  style={styles.updateSecondaryBtn}
                  accessibilityRole="button"
                >
                  <Text style={styles.updateSecondaryText}>
                    {copiedField === "ipa" ? "Copied URL" : "Copy .ipa URL"}
                  </Text>
                </Pressable>
              </View>
              <Text style={styles.footnote}>
                Tap Download .ipa → Share to FlareStore (or paste the copied URL
                into FlareStore to sign &amp; install over this version without
                losing data).
              </Text>
            </View>
          ) : null}

          {updateResult?.status === "up_to_date" ? (
            <View style={styles.okBox}>
              <Ionicons
                name="checkmark-circle-outline"
                size={16}
                color={COLORS.success}
              />
              <Text style={styles.okText}>
                You&apos;re on the latest release (
                {formatVersionLabel(
                  updateResult.latest.version,
                  updateResult.latest.buildNumber,
                )}
                ).
              </Text>
            </View>
          ) : null}

          {updateResult?.status === "no_releases" ? (
            <View style={styles.infoBox}>
              <Ionicons
                name="information-circle-outline"
                size={16}
                color={COLORS.info}
              />
              <Text style={styles.infoText}>
                No GitHub Release published yet. Once the &ldquo;Build iOS
                Unsigned IPA&rdquo; action finishes, updates will appear here.
              </Text>
            </View>
          ) : null}

          {updateResult?.status === "error" ? (
            <View style={styles.warnBox}>
              <Ionicons
                name="alert-circle-outline"
                size={16}
                color={COLORS.warning}
              />
              <Text style={styles.warnText}>{updateResult.message}</Text>
            </View>
          ) : null}

          <Pressable
            onPress={() => void copy("source", FLARESTORE_SOURCE_URL)}
            style={styles.copyBox}
            accessibilityRole="button"
            accessibilityLabel="Copy FlareStore source JSON URL"
          >
            <Text style={styles.copyLabel}>
              {copiedField === "source"
                ? "Copied FlareStore Source URL"
                : "FlareStore Source URL (tap to copy)"}
            </Text>
            <Text style={styles.mono} numberOfLines={2}>
              {FLARESTORE_SOURCE_URL}
            </Text>
          </Pressable>
          <Text style={styles.footnote}>
            Add this URL once inside FlareStore → Sources for automatic update
            badges whenever new changes are pushed to GitHub.
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Google Sheet Target</Text>
          <Text style={styles.kv}>
            Routing:{" "}
            {cfg.tabRoutingMode === "monthly_member"
              ? "Monthly per-member tab ({Mmm}{YY} {code}, space-tolerant)"
              : `Fixed tab · ${cfg.tabName} (gid ${cfg.sheetGid})`}
          </Text>
          {activeMember ? (
            <Text style={styles.kv}>
              Your current tab: {activeMember.displayName} → {activeTabLabel}
            </Text>
          ) : null}
          <Text style={styles.kv} numberOfLines={1}>
            ID: {cfg.spreadsheetId}
          </Text>
          <Text style={styles.kv}>
            Columns: {cfg.columns.date}=DATE · {cfg.columns.transaction}
            =TRANSACTION · {cfg.columns.type}=CATEGORY · {cfg.columns.amount}
            =ACTUAL
          </Text>
          <Text style={styles.kv}>
            Bounds: &ldquo;{cfg.headerMarker}&rdquo; → &ldquo;{cfg.footerMarker}
            &rdquo; ·{" "}
            {cfg.autoInsertAboveTotal ? "auto-insert above Total" : "fixed rows"}
          </Text>
          <Text style={styles.kv}>
            Tracking: {cfg.trackingMode} · Delete: {cfg.deleteMode}
          </Text>

          {!cfg.verifiedLayout ? (
            <View style={styles.warnBox}>
              <Ionicons
                name="shield-checkmark-outline"
                size={16}
                color={COLORS.warning}
              />
              <Text style={styles.warnText}>
                Sync safety gate active: confirm exact column letters on tab
                &ldquo;{cfg.tabName}&rdquo; and set verifiedLayout=true in
                households.sheet_config before running live sync.
              </Text>
            </View>
          ) : (
            <View style={styles.okBox}>
              <Ionicons
                name="checkmark-circle-outline"
                size={16}
                color={COLORS.success}
              />
              <Text style={styles.okText}>
                Verified workbook layout active (header marker &ldquo;
                {cfg.headerMarker}&rdquo; required before every write).
              </Text>
            </View>
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Offline Mutation Queue</Text>
          <Text style={styles.cardSub}>
            {queuedMutations.length === 0
              ? "All device edits are synced."
              : `${queuedMutations.length} change(s) waiting to replay safely with UUID idempotency keys.`}
          </Text>
          {queuedMutations.length > 0 ? (
            <Pressable
              onPress={() => void flushOfflineQueue()}
              style={styles.actionBtn}
              accessibilityRole="button"
            >
              <Text style={styles.actionBtnText}>Retry Queue Now</Text>
            </Pressable>
          ) : null}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Apple Pay Shortcuts Setup</Text>
          <Text style={styles.cardSub}>
            In iPhone Shortcuts → Automation → + → Transaction (Wallet) → Run
            Immediately → Get Contents of URL (POST JSON with header{" "}
            <Text style={styles.codeInline}>X-Ingest-Token</Text>).
          </Text>

          <Pressable
            onPress={() => void copy("url", ingestWebhookUrl)}
            style={styles.copyBox}
            accessibilityRole="button"
            accessibilityLabel="Copy webhook URL"
          >
            <Text style={styles.copyLabel}>
              {copiedField === "url"
                ? "Copied Webhook URL"
                : "Webhook URL (tap to copy)"}
            </Text>
            <Text style={styles.mono} numberOfLines={2}>
              {ingestWebhookUrl}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => void copy("json", SHORTCUT_JSON_TEMPLATE)}
            style={styles.copyBox}
            accessibilityRole="button"
            accessibilityLabel="Copy JSON payload template"
          >
            <Text style={styles.copyLabel}>
              {copiedField === "json"
                ? "Copied JSON template"
                : "JSON Payload Template (tap to copy)"}
            </Text>
            <Text style={styles.mono}>{SHORTCUT_JSON_TEMPLATE}</Text>
          </Pressable>

          <Text style={styles.footnote}>
            Note: iOS triggers Wallet automations on physical NFC taps only. Use
            Quick Add for online or in-app Apple Pay purchases.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  content: {
    paddingHorizontal: SPACING.lg,
    paddingTop: 6,
    gap: SPACING.lg,
    paddingBottom: 44,
    maxWidth: 680,
    width: "100%",
    alignSelf: "center",
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xs + 2,
    paddingBottom: SPACING.xs,
    gap: SPACING.sm,
    maxWidth: 680,
    width: "100%",
    alignSelf: "center",
    minHeight: 48,
  },
  title: {
    fontSize: 30,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.7,
  },
  modePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.border,
  },
  modePillText: {
    fontSize: 11.5,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    padding: SPACING.lg,
    gap: SPACING.sm + 2,
    ...SHADOWS.card,
  },
  cardTitle: {
    fontSize: 16.5,
    fontWeight: "600",
    color: COLORS.ink,
    letterSpacing: -0.25,
  },
  cardSub: { fontSize: 13, color: COLORS.inkSecondary, lineHeight: 19 },
  updateHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  versionPill: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.primaryText,
    backgroundColor: COLORS.primarySoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    overflow: "hidden",
    fontVariant: ["tabular-nums"],
  },
  btnInner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: SPACING.sm,
  },
  updateAvailBox: {
    backgroundColor: COLORS.primarySoft,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    gap: SPACING.xs,
    borderWidth: 1,
    borderColor: COLORS.primary,
  },
  updateAvailTitle: {
    fontSize: 14,
    fontWeight: "800",
    color: COLORS.primaryText,
    flexShrink: 1,
  },
  updateAvailMeta: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.primaryText,
    fontVariant: ["tabular-nums"],
  },
  updateNotes: {
    fontSize: 12,
    color: COLORS.ink,
    lineHeight: 17,
    marginTop: 2,
  },
  updateActionsRow: {
    flexDirection: "row",
    gap: SPACING.sm,
    marginTop: SPACING.xs,
  },
  updatePrimaryBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: COLORS.primary,
    borderRadius: RADIUS.md,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  updatePrimaryText: { color: COLORS.white, fontSize: 13, fontWeight: "700" },
  updateSecondaryBtn: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.primary,
    borderRadius: RADIUS.md,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  updateSecondaryText: {
    color: COLORS.primaryText,
    fontSize: 13,
    fontWeight: "700",
  },
  memberList: { gap: SPACING.sm, marginTop: SPACING.xs },
  memberRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  memberRowActive: {
    borderColor: COLORS.primary,
    backgroundColor: COLORS.primarySoft,
  },
  memberLeft: { flexDirection: "row", alignItems: "center", gap: SPACING.md, flex: 1 },
  accountMeta: { flex: 1, gap: 2 },
  accountEmail: { fontSize: 12, color: COLORS.inkSecondary },
  authPill: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.success,
    backgroundColor: COLORS.successSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    overflow: "hidden",
  },
  signOutBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: COLORS.dangerSoft,
    borderRadius: RADIUS.md,
    minHeight: 46,
    marginTop: SPACING.xs,
  },
  signOutBtnText: { color: COLORS.danger, fontSize: 14, fontWeight: "700" },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: COLORS.white, fontWeight: "700", fontSize: 15 },
  memberName: { fontSize: 15, fontWeight: "700", color: COLORS.ink },
  kv: {
    fontSize: 13,
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
  infoBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: SPACING.sm,
    backgroundColor: COLORS.infoSoft,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    marginTop: SPACING.xs,
  },
  infoText: { flex: 1, fontSize: 12, color: COLORS.info, lineHeight: 17 },
  warnBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: SPACING.sm,
    backgroundColor: COLORS.warningSoft,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    marginTop: SPACING.xs,
  },
  warnText: { flex: 1, fontSize: 12, color: COLORS.warning, lineHeight: 17 },
  okBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: SPACING.sm,
    backgroundColor: COLORS.successSoft,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    marginTop: SPACING.xs,
  },
  okText: { flex: 1, fontSize: 12, color: COLORS.success, lineHeight: 17 },
  actionBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: RADIUS.md,
    minHeight: 46,
    justifyContent: "center",
    alignItems: "center",
    marginTop: SPACING.xs,
  },
  actionBtnDisabled: { opacity: 0.65 },
  actionBtnText: { color: COLORS.white, fontWeight: "600", fontSize: 15 },
  codeInline: { fontWeight: "600", color: COLORS.ink },
  copyBox: {
    backgroundColor: COLORS.bg,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    gap: 4,
  },
  copyLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  mono: { fontSize: 12, color: COLORS.ink },
  footnote: { fontSize: 12, color: COLORS.inkMuted, lineHeight: 17 },
});
