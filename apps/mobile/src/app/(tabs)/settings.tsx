import { Ionicons } from "@expo/vector-icons";
import {
  centsToDecimalNumber,
  formatCents,
  parseCurrencyToCents,
  type BudgetScope,
} from "@budget-app/shared";
import * as Clipboard from "expo-clipboard";
import Constants from "expo-constants";
import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CategoryManagerCard } from "../../components/CategoryManagerCard";
import { RecurringItemsCard } from "../../components/RecurringItemsCard";
import { useBudget } from "../../context/BudgetContext";
import { useOtaUpdate } from "../../context/OtaUpdateContext";
import {
  formatVersionLabel,
  getFlareStoreSourceUrl,
  normalizeGithubRepo,
} from "../../lib/appUpdate";
import { getLocalTodayIso } from "../../lib/id";
import { formatShortSha } from "../../lib/otaUpdate";
import { getCategoryVisual } from "../../lib/categories";
import {
  DEFAULT_YEARLY_SAVINGS_GOAL,
  MIN_GOAL_CENTS,
  formatYtdPeriodLabel,
} from "../../lib/savingsGoal";
import { computeYearlyCashflow } from "../../lib/summary";
import {
  SHORTCUT_JSON_TEMPLATE,
  formatLastTapDate,
} from "../../lib/walletConnect";
import { COLORS, RADIUS, SHADOWS, SPACING } from "../../theme";

function formatBudgetDraft(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents <= 0) return "";
  return cents % 100 === 0
    ? String(cents / 100)
    : centsToDecimalNumber(cents).toFixed(2);
}

function parseNonNegativeCentsOrNull(raw: string): number | null {
  const trimmed = raw.trim();
  const stripped = trimmed.replace(/[$,\s]/g, "");
  if (stripped === "" || /^0+(?:\.0{1,2})?$/.test(stripped)) {
    return 0;
  }
  try {
    return parseCurrencyToCents(trimmed);
  } catch {
    return null;
  }
}

const APP_VERSION = Constants.expoConfig?.version ?? "0.1.0";
const APP_BUILD = Constants.expoConfig?.ios?.buildNumber ?? "1";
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
    transactions,
    recurringItems,
    queuedMutations,
    syncingQueue,
    flushOfflineQueue,
    setCategoryBudget,
    setSharedCategoryBudget,
    addCategory,
    renameCategory,
    deleteCategory,
    saveRecurringItem,
    deleteRecurringItem,
    savingsGoal,
    updateSavingsGoal,
    walletConnection,
    openWalletConnectModal,
  } = useBudget();

  const {
    nativeState: otaState,
    prefs: otaPrefs,
    checking: otaChecking,
    downloading: otaDownloading,
    progress: otaProgress,
    checkResult: otaCheckResult,
    pendingReload: otaPendingReload,
    runningOta,
    openModal: openOtaModal,
    setAutoUpdate: setOtaAutoUpdate,
    reloadNow: reloadOtaNow,
    revertToBundled: revertOtaToBundled,
  } = useOtaUpdate();

  const [copiedField, setCopiedField] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const budgetToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const goalToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [budgetScopeTab, setBudgetScopeTab] = useState<BudgetScope>("personal");
  const [budgetDrafts, setBudgetDrafts] = useState<Record<string, string>>({});
  const [savingBudgets, setSavingBudgets] = useState(false);
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [budgetSavedMsg, setBudgetSavedMsg] = useState<string | null>(null);

  const [goalNameInput, setGoalNameInput] = useState(savingsGoal.name);
  const [goalTargetInput, setGoalTargetInput] = useState(
    formatBudgetDraft(savingsGoal.targetCents),
  );
  const [goalScopeInput, setGoalScopeInput] = useState<string>(
    savingsGoal.scope || "all",
  );
  const [goalAutoTrack, setGoalAutoTrack] = useState(
    savingsGoal.savedOverrideCents === null,
  );
  const [goalSavedInput, setGoalSavedInput] = useState(
    savingsGoal.savedOverrideCents !== null
      ? formatBudgetDraft(savingsGoal.savedOverrideCents)
      : "",
  );
  const [savingGoal, setSavingGoal] = useState(false);
  const [goalError, setGoalError] = useState<string | null>(null);
  const [goalSavedMsg, setGoalSavedMsg] = useState<string | null>(null);

  const activeBudgetSource = useMemo<Record<string, number>>(
    () =>
      budgetScopeTab === "together"
        ? (household.sharedCategoryBudgets ?? {})
        : (activeMember?.categoryBudgets ?? {}),
    [budgetScopeTab, household.sharedCategoryBudgets, activeMember],
  );

  const activeBudgetsSignature = useMemo(() => {
    if (!activeMember) return "";
    return `${budgetScopeTab}:${activeMember.id}:${household.categories
      .map((c) => `${c}=${activeBudgetSource[c] ?? 0}`)
      .join("|")}`;
  }, [budgetScopeTab, activeMember, household.categories, activeBudgetSource]);

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const cat of household.categories) {
      next[cat] = formatBudgetDraft(activeBudgetSource[cat] ?? 0);
    }
    setBudgetDrafts(next);
    setBudgetError(null);
  }, [activeBudgetsSignature, household.categories, activeBudgetSource]);

  useEffect(() => {
    setGoalNameInput(savingsGoal.name);
    setGoalTargetInput(formatBudgetDraft(savingsGoal.targetCents));
    setGoalScopeInput(savingsGoal.scope || "all");
    setGoalAutoTrack(savingsGoal.savedOverrideCents === null);
    setGoalSavedInput(
      savingsGoal.savedOverrideCents !== null
        ? formatBudgetDraft(savingsGoal.savedOverrideCents)
        : "",
    );
    setGoalError(null);
  }, [savingsGoal]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (budgetToastTimerRef.current) clearTimeout(budgetToastTimerRef.current);
      if (goalToastTimerRef.current) clearTimeout(goalToastTimerRef.current);
    };
  }, []);

  const { myDraftTotalCents, dirtyBudgetCount, householdSavedTotalCents } =
    useMemo(() => {
      let draftTotal = 0;
      let dirty = 0;
      for (const cat of household.categories) {
        const saved = activeBudgetSource[cat] ?? 0;
        const raw = budgetDrafts[cat] ?? "";
        const parsed = parseNonNegativeCentsOrNull(raw);
        if (parsed === null) {
          dirty += 1;
          draftTotal += saved;
        } else {
          draftTotal += parsed;
          if (parsed !== saved) dirty += 1;
        }
      }
      let hhTotal = 0;
      for (const m of members) {
        for (const rawCap of Object.values(m.categoryBudgets ?? {})) {
          if (Number.isSafeInteger(rawCap) && rawCap > 0) {
            hhTotal += rawCap;
          }
        }
      }
      for (const rawCap of Object.values(household.sharedCategoryBudgets ?? {})) {
        if (Number.isSafeInteger(rawCap) && rawCap > 0) {
          hhTotal += rawCap;
        }
      }
      return {
        myDraftTotalCents: draftTotal,
        dirtyBudgetCount: dirty,
        householdSavedTotalCents: hhTotal,
      };
    }, [
      household.categories,
      household.sharedCategoryBudgets,
      activeBudgetSource,
      budgetDrafts,
      members,
    ]);

  const todayIso = getLocalTodayIso();
  const currentYear = Number(todayIso.slice(0, 4));
  const currentMonthNum = Number(todayIso.slice(5, 7));

  const ytdGoalPreview = useMemo(
    () =>
      computeYearlyCashflow(
        transactions,
        recurringItems,
        currentYear,
        currentMonthNum,
        goalScopeInput || "all",
      ),
    [transactions, recurringItems, currentYear, currentMonthNum, goalScopeInput],
  );

  const goalIsDirty = useMemo(() => {
    const nameClean = goalNameInput.trim() || DEFAULT_YEARLY_SAVINGS_GOAL.name;
    if (nameClean !== savingsGoal.name) return true;
    const targetParsed = parseNonNegativeCentsOrNull(goalTargetInput);
    if (targetParsed !== savingsGoal.targetCents) return true;
    if ((goalScopeInput || "all") !== (savingsGoal.scope || "all")) return true;
    const savedAuto = savingsGoal.savedOverrideCents === null;
    if (goalAutoTrack !== savedAuto) return true;
    if (!goalAutoTrack) {
      const overrideParsed = parseNonNegativeCentsOrNull(goalSavedInput);
      if (overrideParsed !== savingsGoal.savedOverrideCents) return true;
    }
    return false;
  }, [
    goalNameInput,
    goalTargetInput,
    goalScopeInput,
    goalAutoTrack,
    goalSavedInput,
    savingsGoal,
  ]);

  function resetBudgetDrafts() {
    const next: Record<string, string> = {};
    for (const cat of household.categories) {
      next[cat] = formatBudgetDraft(activeBudgetSource[cat] ?? 0);
    }
    setBudgetDrafts(next);
    setBudgetError(null);
    setBudgetSavedMsg(null);
  }

  async function handleSaveAllBudgets() {
    if (!activeMember || savingBudgets) return;
    setBudgetError(null);
    setBudgetSavedMsg(null);

    const updates: Array<{ category: string; cents: number }> = [];
    for (const cat of household.categories) {
      const vis = getCategoryVisual(cat);
      const raw = budgetDrafts[cat] ?? "";
      const parsed = parseNonNegativeCentsOrNull(raw);
      if (parsed === null) {
        setBudgetError(
          `Enter 0 or a valid positive amount for ${vis.label}.`,
        );
        return;
      }
      const saved = activeBudgetSource[cat] ?? 0;
      if (parsed !== saved) {
        updates.push({ category: cat, cents: parsed });
      }
    }

    if (updates.length === 0) return;

    setSavingBudgets(true);
    try {
      // Save sequentially so each RPC merges cleanly on the latest JSONB state.
      for (const item of updates) {
        if (budgetScopeTab === "together") {
          await setSharedCategoryBudget(item.category, item.cents);
        } else {
          await setCategoryBudget(activeMember.id, item.category, item.cents);
        }
      }
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
      if (budgetToastTimerRef.current) {
        clearTimeout(budgetToastTimerRef.current);
      }
      setBudgetSavedMsg(
        `Saved ${updates.length} ${budgetScopeTab === "together" ? "Together" : "personal"} budget cap${updates.length === 1 ? "" : "s"}.`,
      );
      budgetToastTimerRef.current = setTimeout(
        () => setBudgetSavedMsg(null),
        3200,
      );
    } catch (err) {
      setBudgetError(
        err instanceof Error ? err.message : "Failed to save monthly budgets.",
      );
    } finally {
      setSavingBudgets(false);
    }
  }

  async function handleSaveGoal() {
    if (savingGoal) return;
    setGoalError(null);
    setGoalSavedMsg(null);

    const targetCents = parseNonNegativeCentsOrNull(goalTargetInput);
    if (targetCents === null || targetCents < MIN_GOAL_CENTS) {
      setGoalError("Enter a yearly savings target of at least $1.00.");
      return;
    }

    let savedOverrideCents: number | null = null;
    if (!goalAutoTrack) {
      const parsedOverride = parseNonNegativeCentsOrNull(goalSavedInput);
      if (parsedOverride === null) {
        setGoalError("Enter 0 or a valid positive saved amount.");
        return;
      }
      savedOverrideCents = parsedOverride;
    }

    setSavingGoal(true);
    try {
      await updateSavingsGoal({
        name: goalNameInput.trim() || DEFAULT_YEARLY_SAVINGS_GOAL.name,
        targetCents,
        savedOverrideCents,
        scope: goalScopeInput || "all",
      });
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
      if (goalToastTimerRef.current) clearTimeout(goalToastTimerRef.current);
      setGoalSavedMsg("Saved yearly savings goal (synced).");
      goalToastTimerRef.current = setTimeout(() => setGoalSavedMsg(null), 3200);
    } catch (err) {
      setGoalError(
        err instanceof Error
          ? err.message
          : "Could not save goal. Please try again.",
      );
    } finally {
      setSavingGoal(false);
    }
  }
  const [signingOut, setSigningOut] = useState(false);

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

  function handleRevertOtaPress() {
    const msg = `Remove the cached GitHub OTA bundle and reload bundled ${installedLabel}? Your data stays untouched.`;
    if (Platform.OS === "web") {
      const fn = (globalThis as { confirm?: (m: string) => boolean }).confirm;
      if (typeof fn !== "function" || fn(`Revert to bundled IPA?\n\n${msg}`)) {
        void revertOtaToBundled();
      }
      return;
    }
    Alert.alert("Revert to bundled IPA?", msg, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Revert & Reload",
        style: "destructive",
        onPress: () => void revertOtaToBundled(),
      },
    ]);
  }

  const installedLabel = runningOta
    ? `v${runningOta.version} · OTA #${formatShortSha(runningOta.sha)}`
    : formatVersionLabel(
        otaState.bundledVersion || APP_VERSION,
        otaState.bundledBuild || APP_BUILD,
      );
  const otaStatusBadge = otaPendingReload
    ? { text: "Reload ready", isSuccess: true }
    : otaDownloading
      ? {
          text: `Updating ${Math.round(otaProgress?.percent ?? 0)}%`,
          isSuccess: false,
        }
      : otaCheckResult?.status === "update_available"
        ? { text: `v${otaCheckResult.manifest.version} available`, isSuccess: false }
        : otaCheckResult?.status === "native_update_required"
          ? { text: "New .ipa required", isSuccess: false }
          : runningOta
            ? { text: `OTA #${formatShortSha(runningOta.sha)}`, isSuccess: true }
            : otaCheckResult?.status === "up_to_date"
              ? { text: "Up to date", isSuccess: true }
              : { text: installedLabel, isSuccess: false };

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

      <KeyboardAvoidingView
        style={styles.flexOne}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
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
                      {activeMember.memberCode
                        ? ` (${activeMember.memberCode})`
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
                        {m.memberCode ? ` (${m.memberCode})` : ""}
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

        {activeMember ? (
          <>
            <CategoryManagerCard
              categories={household.categories}
              onAdd={addCategory}
              onRename={renameCategory}
              onDelete={deleteCategory}
            />

            <RecurringItemsCard
              items={recurringItems}
              members={members}
              activeMember={activeMember}
              categories={household.categories}
              currencyCode={household.currencyCode}
              onSave={saveRecurringItem}
              onDelete={deleteRecurringItem}
            />

            <View style={styles.card}>
              <View style={styles.updateHeaderRow}>
                <Text style={styles.cardTitle}>Monthly Budgets</Text>
                <Text style={styles.versionPill}>
                  {formatCents(myDraftTotalCents, household.currencyCode)} / mo
                </Text>
              </View>
              <View style={styles.goalModeRow} accessibilityRole="tablist">
                {(
                  [
                    { key: "personal", label: `${activeMember.displayName} (Personal)` },
                    { key: "together", label: "Together (Shared)" },
                  ] as const
                ).map((opt) => {
                  const active = budgetScopeTab === opt.key;
                  return (
                    <Pressable
                      key={opt.key}
                      onPress={() => {
                        setBudgetScopeTab(opt.key);
                        setBudgetSavedMsg(null);
                        setBudgetError(null);
                      }}
                      style={[
                        styles.goalModeBtn,
                        active && styles.goalModeBtnActive,
                      ]}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: active }}
                    >
                      <Text
                        style={[
                          styles.goalModeText,
                          active && styles.goalModeTextActive,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text style={styles.cardSub}>
                {budgetScopeTab === "together"
                  ? `Set shared monthly category caps for Together (${household.currencyCode}). Both household members can edit these.`
                  : `Set ${activeMember.displayName}'s personal monthly category caps (${household.currencyCode}). Leave blank or enter 0 for no cap.`}
              </Text>

              <View style={styles.budgetList}>
                {household.categories.map((cat, idx) => {
                  const vis = getCategoryVisual(cat);
                  const isLast = idx === household.categories.length - 1;
                  const rawVal = budgetDrafts[cat] ?? "";
                  const savedCents = activeBudgetSource[cat] ?? 0;
                const parsedVal = parseNonNegativeCentsOrNull(rawVal);
                const isDirty = parsedVal === null || parsedVal !== savedCents;
                const isInvalid = parsedVal === null;

                return (
                  <View
                    key={cat}
                    style={[
                      styles.budgetRow,
                      !isLast && styles.budgetRowDivider,
                    ]}
                  >
                    <View
                      style={[
                        styles.budgetIconCircle,
                        { backgroundColor: vis.bg },
                      ]}
                    >
                      <Ionicons name={vis.icon} size={16} color={vis.color} />
                    </View>
                    <Text style={styles.budgetCatLabel} numberOfLines={1}>
                      {vis.label}
                    </Text>
                    <View
                      style={[
                        styles.budgetInputWrap,
                        isDirty && styles.budgetInputDirty,
                        isInvalid && styles.budgetInputError,
                      ]}
                    >
                      <Text style={styles.budgetPrefix}>$</Text>
                      <TextInput
                        value={rawVal}
                        onChangeText={(text) => {
                          setBudgetDrafts((prev) => ({ ...prev, [cat]: text }));
                          setBudgetError(null);
                          setBudgetSavedMsg(null);
                        }}
                        placeholder="0"
                        placeholderTextColor={COLORS.inkMuted}
                        keyboardType="decimal-pad"
                        style={styles.budgetInput}
                        accessibilityLabel={`${vis.label} monthly budget cap in ${household.currencyCode}`}
                      />
                    </View>
                  </View>
                );
              })}
            </View>

            {budgetError ? (
              <View style={styles.warnBox} accessibilityRole="alert">
                <Ionicons
                  name="alert-circle-outline"
                  size={16}
                  color={COLORS.danger}
                />
                <Text style={styles.errText}>{budgetError}</Text>
              </View>
            ) : null}

            {budgetSavedMsg ? (
              <View style={styles.okBox} accessibilityRole="status">
                <Ionicons
                  name="checkmark-circle-outline"
                  size={16}
                  color={COLORS.success}
                />
                <Text style={styles.okText}>{budgetSavedMsg}</Text>
              </View>
            ) : null}

            {dirtyBudgetCount > 0 ? (
              <View style={styles.budgetActionsRow}>
                <Pressable
                  onPress={resetBudgetDrafts}
                  disabled={savingBudgets}
                  style={styles.budgetResetBtn}
                  accessibilityRole="button"
                >
                  <Text style={styles.budgetResetText}>Reset</Text>
                </Pressable>
                <Pressable
                  onPress={() => void handleSaveAllBudgets()}
                  disabled={savingBudgets}
                  style={[
                    styles.budgetSaveBtn,
                    savingBudgets && styles.actionBtnDisabled,
                  ]}
                  accessibilityRole="button"
                >
                  <Text style={styles.actionBtnText}>
                    {savingBudgets
                      ? "Saving…"
                      : `Save ${dirtyBudgetCount} Change${dirtyBudgetCount === 1 ? "" : "s"}`}
                  </Text>
                </Pressable>
              </View>
            ) : null}

            {members.length > 1 ? (
              <Text style={styles.footnote}>
                All budgets combined (Personal + Together):{" "}
                <Text style={styles.codeInline}>
                  {formatCents(householdSavedTotalCents, household.currencyCode)}{" "}
                  / mo
                </Text>
                .
              </Text>
            ) : null}
          </View>
          </>
        ) : null}

        <View style={styles.card}>
          <View style={styles.updateHeaderRow}>
            <Text style={styles.cardTitle}>Yearly Savings Goal</Text>
            <Text style={styles.versionPill}>
              {formatCents(savingsGoal.targetCents, household.currencyCode)} / yr
            </Text>
          </View>
          <Text style={styles.cardSub}>
            Synced across both devices. Auto mode tracks year-to-date recurring
            income minus recurring expenses and logged spending.
          </Text>

          <View style={styles.goalField}>
            <Text style={styles.goalLabel}>Goal Name</Text>
            <TextInput
              value={goalNameInput}
              onChangeText={(t) => {
                setGoalNameInput(t);
                setGoalError(null);
                setGoalSavedMsg(null);
              }}
              placeholder="e.g. Yearly Savings Goal, House Deposit"
              placeholderTextColor={COLORS.inkMuted}
              style={styles.goalTextInput}
              maxLength={60}
              accessibilityLabel="Yearly savings goal name"
            />
          </View>

          <View style={styles.goalField}>
            <Text style={styles.goalLabel}>
              Yearly Target ({household.currencyCode})
            </Text>
            <View style={styles.goalMoneyRow}>
              <Text style={styles.budgetPrefix}>$</Text>
              <TextInput
                value={goalTargetInput}
                onChangeText={(t) => {
                  setGoalTargetInput(t);
                  setGoalError(null);
                  setGoalSavedMsg(null);
                }}
                placeholder="12000"
                placeholderTextColor={COLORS.inkMuted}
                keyboardType="decimal-pad"
                style={styles.goalMoneyInput}
                accessibilityLabel={`Yearly savings target in ${household.currencyCode}`}
              />
            </View>
          </View>

          <View style={styles.goalField}>
            <Text style={styles.goalLabel}>Tracks</Text>
            <View style={styles.goalScopeWrap} accessibilityRole="radiogroup">
              {[
                { key: "all", label: "All Household" },
                { key: "together", label: "Together" },
                ...members.map((m) => ({ key: m.id, label: m.displayName })),
              ].map((opt) => {
                const active = goalScopeInput === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    onPress={() => {
                      setGoalScopeInput(opt.key);
                      setGoalError(null);
                      setGoalSavedMsg(null);
                    }}
                    style={[
                      styles.goalScopeChip,
                      active && styles.goalScopeChipActive,
                    ]}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: active }}
                  >
                    <Text
                      style={[
                        styles.goalScopeChipText,
                        active && styles.goalScopeChipTextActive,
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.goalModeRow} accessibilityRole="radiogroup">
            <Pressable
              onPress={() => {
                setGoalAutoTrack(true);
                setGoalError(null);
                setGoalSavedMsg(null);
              }}
              style={[
                styles.goalModeBtn,
                goalAutoTrack && styles.goalModeBtnActive,
              ]}
              accessibilityRole="radio"
              aria-checked={goalAutoTrack}
              accessibilityState={{ checked: goalAutoTrack }}
            >
              <Text
                style={[
                  styles.goalModeText,
                  goalAutoTrack && styles.goalModeTextActive,
                ]}
              >
                Auto (YTD net)
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setGoalAutoTrack(false);
                setGoalError(null);
                setGoalSavedMsg(null);
              }}
              style={[
                styles.goalModeBtn,
                !goalAutoTrack && styles.goalModeBtnActive,
              ]}
              accessibilityRole="radio"
              aria-checked={!goalAutoTrack}
              accessibilityState={{ checked: !goalAutoTrack }}
            >
              <Text
                style={[
                  styles.goalModeText,
                  !goalAutoTrack && styles.goalModeTextActive,
                ]}
              >
                Custom saved
              </Text>
            </Pressable>
          </View>

          {goalAutoTrack ? (
            <Text style={styles.footnote}>
              {formatYtdPeriodLabel(currentYear, currentMonthNum)} net preview:{" "}
              <Text style={styles.codeInline}>
                {ytdGoalPreview.ytdNetSavingsCents < 0 ? "−" : "+"}
                {formatCents(
                  Math.abs(ytdGoalPreview.ytdNetSavingsCents),
                  household.currencyCode,
                )}
              </Text>
              {!ytdGoalPreview.hasIncomeConfigured
                ? " · Add monthly income above for accurate auto tracking."
                : "."}
            </Text>
          ) : (
            <View style={styles.goalField}>
              <Text style={styles.goalLabel}>
                Amount Saved This Year ({household.currencyCode})
              </Text>
              <View style={styles.goalMoneyRow}>
                <Text style={styles.budgetPrefix}>$</Text>
                <TextInput
                  value={goalSavedInput}
                  onChangeText={(t) => {
                    setGoalSavedInput(t);
                    setGoalError(null);
                    setGoalSavedMsg(null);
                  }}
                  placeholder="0"
                  placeholderTextColor={COLORS.inkMuted}
                  keyboardType="decimal-pad"
                  style={styles.goalMoneyInput}
                  accessibilityLabel={`Amount saved this year in ${household.currencyCode}`}
                />
              </View>
            </View>
          )}

          {goalError ? (
            <View style={styles.warnBox} accessibilityRole="alert">
              <Ionicons
                name="alert-circle-outline"
                size={16}
                color={COLORS.danger}
              />
              <Text style={styles.errText}>{goalError}</Text>
            </View>
          ) : null}

          {goalSavedMsg ? (
            <View style={styles.okBox} accessibilityRole="status">
              <Ionicons
                name="checkmark-circle-outline"
                size={16}
                color={COLORS.success}
              />
              <Text style={styles.okText}>{goalSavedMsg}</Text>
            </View>
          ) : null}

          {goalIsDirty ? (
            <Pressable
              onPress={() => void handleSaveGoal()}
              disabled={savingGoal}
              style={[styles.actionBtn, savingGoal && styles.actionBtnDisabled]}
              accessibilityRole="button"
            >
              <Text style={styles.actionBtnText}>
                {savingGoal ? "Saving…" : "Save Yearly Goal"}
              </Text>
            </Pressable>
          ) : null}
        </View>

        <View style={styles.card}>
          <View style={styles.updateHeaderRow}>
            <Text style={styles.cardTitle}>App Updates (Auto OTA)</Text>
            <Text
              style={
                otaStatusBadge.isSuccess ? styles.authPill : styles.versionPill
              }
            >
              {otaStatusBadge.text}
            </Text>
          </View>
          <Text style={styles.cardSub}>
            Installed <Text style={styles.codeInline}>{installedLabel}</Text>.
            Automatically installs JS &amp; UI updates straight from GitHub (
            {GITHUB_REPO}) with zero .ipa reinstall or re-signing.
          </Text>

          <View style={styles.otaSwitchRow}>
            <View style={styles.flexOne}>
              <Text style={styles.otaSwitchLabel}>Auto-update in background</Text>
              <Text style={styles.otaSwitchHint}>
                Downloads &amp; verifies SHA-256 on launch; applies next restart
              </Text>
            </View>
            <Switch
              value={otaPrefs.autoUpdate}
              onValueChange={(val) => {
                void Haptics.selectionAsync().catch(() => undefined);
                void setOtaAutoUpdate(val);
              }}
              trackColor={{
                false: COLORS.separator,
                true: COLORS.primaryBright,
              }}
              thumbColor={COLORS.white}
              accessibilityLabel="Auto-update app in background"
            />
          </View>

          {otaPendingReload ? (
            <View style={styles.okBox}>
              <Ionicons
                name="checkmark-circle"
                size={17}
                color={COLORS.success}
              />
              <Text style={styles.okText}>
                Update v{otaPendingReload.version} (#
                {formatShortSha(otaPendingReload.sha)}) is verified and staged.
                Reload now or reopen the app later to activate it.
              </Text>
            </View>
          ) : otaState.rollback ? (
            <View style={styles.warnBox}>
              <Ionicons
                name="shield-checkmark-outline"
                size={16}
                color={COLORS.warning}
              />
              <Text style={styles.warnText}>
                Auto-reverted from v{otaState.rollback.version} (#
                {formatShortSha(otaState.rollback.sha)}) after a startup failure.
              </Text>
            </View>
          ) : null}

          <View style={styles.updateActionsRow}>
            {otaPendingReload ? (
              <Pressable
                onPress={() => void reloadOtaNow()}
                style={[styles.updatePrimaryBtn, styles.otaReloadBtn]}
                accessibilityRole="button"
                accessibilityLabel="Reload into staged update"
              >
                <Ionicons name="refresh" size={16} color={COLORS.white} />
                <Text style={styles.updatePrimaryText}>
                  Reload v{otaPendingReload.version}
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => openOtaModal(true)}
              style={[
                otaPendingReload
                  ? styles.updateSecondaryBtn
                  : styles.otaHeroBtn,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Open instant GitHub updater"
            >
              {otaChecking || otaDownloading ? (
                <ActivityIndicator
                  size="small"
                  color={otaPendingReload ? COLORS.primaryText : COLORS.white}
                />
              ) : (
                <Ionicons
                  name="flash-outline"
                  size={17}
                  color={otaPendingReload ? COLORS.primaryText : COLORS.white}
                />
              )}
              <Text
                style={
                  otaPendingReload
                    ? styles.updateSecondaryText
                    : styles.actionBtnText
                }
              >
                {otaPendingReload
                  ? "Details"
                  : otaDownloading
                    ? `Updating… ${Math.round(otaProgress?.percent ?? 0)}%`
                    : "Update from GitHub"}
              </Text>
            </Pressable>
          </View>

          {otaState.activeOta ? (
            <Pressable
              onPress={handleRevertOtaPress}
              style={styles.otaRevertLink}
              accessibilityRole="button"
              accessibilityLabel="Revert to original bundled IPA"
            >
              <Ionicons
                name="arrow-undo-outline"
                size={14}
                color={COLORS.danger}
              />
              <Text style={styles.otaRevertText}>
                Revert to Bundled IPA (v{otaState.bundledVersion})
              </Text>
            </Pressable>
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
                : "Sideload Source URL (tap to copy)"}
            </Text>
            <Text style={styles.mono} numberOfLines={2}>
              {FLARESTORE_SOURCE_URL}
            </Text>
          </Pressable>
          <Text style={styles.footnote}>
            Full .ipa reinstalls via FlareStore, SideStore, or AltStore are only
            needed when native iOS packages change.
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Background Sync Queue</Text>
          <Text style={styles.cardSub}>
            {queuedMutations.length === 0
              ? "All device edits are synced."
              : syncingQueue
                ? `Syncing ${queuedMutations.length} change(s) in the background…`
                : `${queuedMutations.length} change(s) queued to replay safely with UUID idempotency keys.`}
          </Text>
          {queuedMutations.length > 0 ? (
            <Pressable
              onPress={() => void flushOfflineQueue()}
              style={styles.actionBtn}
              accessibilityRole="button"
            >
              <Text style={styles.actionBtnText}>
                {syncingQueue ? "Syncing…" : "Retry Queue Now"}
              </Text>
            </Pressable>
          ) : null}
        </View>

        <View style={styles.card}>
          <View style={styles.updateHeaderRow}>
            <Text style={styles.cardTitle}>Apple Wallet &amp; Shortcuts</Text>
            <Text
              style={
                walletConnection.verifiedLive
                  ? styles.authPill
                  : styles.versionPill
              }
            >
              {walletConnection.verifiedLive
                ? "Connected"
                : walletConnection.markedReady
                  ? "Ready"
                  : "Not connected"}
            </Text>
          </View>
          <Text style={styles.cardSub}>
            {walletConnection.verifiedLive
              ? `${walletConnection.shortcutTxCount} Apple Wallet tap${walletConnection.shortcutTxCount === 1 ? "" : "s"} received${formatLastTapDate(walletConnection.lastTapAt) ? ` (latest ${formatLastTapDate(walletConnection.lastTapAt)})` : ""}. Open the setup popup to rotate your token or send a test tap.`
              : "Auto-track contactless Apple Pay taps and alert banners via iPhone Shortcuts Transaction Automation."}
          </Text>

          <Pressable
            onPress={openWalletConnectModal}
            style={styles.actionBtn}
            accessibilityRole="button"
            accessibilityLabel="Open Apple Wallet setup popup"
          >
            <View style={styles.btnInner}>
              <Ionicons name="wallet-outline" size={18} color={COLORS.white} />
              <Text style={styles.actionBtnText}>
                {walletConnection.verifiedLive
                  ? "Manage Apple Wallet Connection"
                  : "Connect Apple Wallet"}
              </Text>
            </View>
          </Pressable>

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
            Note: iOS blocks third-party apps from reading Wallet or bank
            notifications directly. Apple Shortcuts triggers on physical NFC
            taps only — use Quick Add for online purchases.
          </Text>
        </View>
      </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  flexOne: { flex: 1 },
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
  otaSwitchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.md,
    backgroundColor: COLORS.bg,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
  },
  otaSwitchLabel: {
    fontSize: 13.5,
    fontWeight: "600",
    color: COLORS.ink,
  },
  otaSwitchHint: {
    fontSize: 11.5,
    color: COLORS.inkMuted,
    marginTop: 1,
    lineHeight: 15.5,
  },
  otaHeroBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: SPACING.sm,
    backgroundColor: COLORS.obsidian,
    borderRadius: RADIUS.md,
    minHeight: 46,
    paddingHorizontal: 14,
  },
  otaReloadBtn: {
    backgroundColor: COLORS.success,
    minHeight: 46,
  },
  otaRevertLink: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 38,
  },
  otaRevertText: {
    fontSize: 12.5,
    fontWeight: "600",
    color: COLORS.danger,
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
  errText: { flex: 1, fontSize: 12, color: COLORS.danger, fontWeight: "600", lineHeight: 17 },
  budgetList: {
    marginTop: 2,
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.bg,
    paddingHorizontal: 12,
  },
  budgetRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 52,
    paddingVertical: 6,
  },
  budgetRowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.divider,
  },
  budgetIconCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  budgetCatLabel: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: "600",
    color: COLORS.ink,
  },
  budgetInputWrap: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    minWidth: 108,
    maxWidth: 124,
    minHeight: 38,
  },
  budgetInputDirty: {
    borderColor: COLORS.primary,
    backgroundColor: COLORS.primarySoft,
  },
  budgetInputError: {
    borderColor: COLORS.danger,
    backgroundColor: COLORS.dangerSoft,
  },
  budgetPrefix: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.inkMuted,
    marginRight: 3,
  },
  budgetInput: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: "600",
    color: COLORS.ink,
    textAlign: "right",
    paddingVertical: 6,
    fontVariant: ["tabular-nums"],
  },
  budgetActionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    marginTop: SPACING.xs,
  },
  budgetResetBtn: {
    minHeight: 46,
    paddingHorizontal: 16,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceSubtle,
  },
  budgetResetText: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  budgetSaveBtn: {
    flex: 1,
    backgroundColor: COLORS.primary,
    borderRadius: RADIUS.md,
    minHeight: 46,
    justifyContent: "center",
    alignItems: "center",
  },
  goalField: { gap: 5 },
  goalLabel: {
    fontSize: 12.5,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  goalTextInput: {
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: COLORS.ink,
    minHeight: 44,
  },
  goalMoneyRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    minHeight: 44,
  },
  goalMoneyInput: {
    flex: 1,
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.ink,
    paddingVertical: 9,
    fontVariant: ["tabular-nums"],
  },
  goalModeRow: {
    flexDirection: "row",
    backgroundColor: COLORS.surfaceSubtle,
    borderRadius: RADIUS.md,
    padding: 3,
  },
  goalModeBtn: {
    flex: 1,
    minHeight: 38,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: RADIUS.sm,
  },
  goalModeBtnActive: {
    backgroundColor: COLORS.surface,
    ...SHADOWS.pill,
  },
  goalModeText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkMuted,
  },
  goalModeTextActive: {
    color: COLORS.ink,
    fontWeight: "700",
  },
  goalScopeWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  goalScopeChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  goalScopeChipActive: {
    borderColor: COLORS.ink,
    backgroundColor: COLORS.ink,
  },
  goalScopeChipText: {
    fontSize: 12.5,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  goalScopeChipTextActive: {
    color: COLORS.white,
    fontWeight: "700",
  },
});
