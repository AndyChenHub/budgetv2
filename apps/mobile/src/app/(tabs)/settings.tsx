import { Ionicons } from "@expo/vector-icons";
import {
  centsToDecimalNumber,
  formatCents,
  parseCurrencyToCents,
  type BudgetScope,
  type RecurringItemKind,
} from "@budget-app/shared";
import * as Clipboard from "expo-clipboard";
import Constants from "expo-constants";
import * as Haptics from "expo-haptics";
import { useLocalSearchParams, useRouter, type Href } from "expo-router";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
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
import { SlidingSegmentedControl } from "../../components/Motion";
import { RecurringItemsCard } from "../../components/RecurringItemsCard";
import { useBudget } from "../../context/BudgetContext";
import { useOtaUpdate } from "../../context/OtaUpdateContext";
import {
  formatVersionLabel,
  getFlareStoreSourceUrl,
  normalizeGithubRepo,
} from "../../lib/appUpdate";
import { getCategoryVisual } from "../../lib/categories";
import { getLocalTodayIso } from "../../lib/id";
import { formatShortSha } from "../../lib/otaUpdate";
import {
  DEFAULT_YEARLY_SAVINGS_GOAL,
  MIN_GOAL_CENTS,
  formatYtdPeriodLabel,
} from "../../lib/savingsGoal";
import {
  TOGETHER_ACCENT,
  computeYearlyCashflow,
  getMemberSummaryColors,
} from "../../lib/summary";
import {
  SHORTCUT_JSON_TEMPLATE,
  formatLastTapDate,
} from "../../lib/walletConnect";
import { COLORS, RADIUS, SPACING } from "../../theme";

type SettingsSheet =
  | "budgets"
  | "recurring"
  | "categories"
  | "goal"
  | "wallet"
  | "updates";

type IoniconName = ComponentProps<typeof Ionicons>["name"];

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

function formatWholeOrExact(cents: number, currencyCode: string): string {
  return formatCents(cents, currencyCode).replace(/\.00$/, "");
}

/** Integer-only compact formatter (e.g. `$6k`, `$2.4k`) for paired row hints. */
function formatCompactWhole(absCents: number, currencyCode: string): string {
  if (!Number.isSafeInteger(absCents) || absCents < 100_000) {
    return formatWholeOrExact(absCents, currencyCode);
  }
  const symbol =
    formatCents(0, currencyCode).replace(/[0-9.,\s-]/g, "") || "$";
  const roundedTenths = Math.trunc((absCents + 5_000) / 10_000);
  const wholeK = Math.trunc(roundedTenths / 10);
  const tenth = roundedTenths % 10;
  return tenth === 0 ? `${symbol}${wholeK}k` : `${symbol}${wholeK}.${tenth}k`;
}

const APP_VERSION = Constants.expoConfig?.version ?? "0.1.0";
const APP_BUILD = Constants.expoConfig?.ios?.buildNumber ?? "1";
const GITHUB_REPO = normalizeGithubRepo(process.env.EXPO_PUBLIC_GITHUB_REPO);
const FLARESTORE_SOURCE_URL = getFlareStoreSourceUrl(GITHUB_REPO);

interface IndexRowProps {
  icon: IoniconName;
  label: string;
  value?: string;
  valueTone?: "muted" | "accent";
  labelTone?: "default" | "accent";
  statusDotColor?: string;
  onPress?: () => void;
  showChevron?: boolean;
  accessibilityLabel?: string;
}

function IndexRow({
  icon,
  label,
  value,
  valueTone = "muted",
  labelTone = "default",
  statusDotColor,
  onPress,
  showChevron = Boolean(onPress),
  accessibilityLabel,
}: IndexRowProps) {
  const inner = (
    <>
      <View style={styles.rowIconWrap}>
        <Ionicons
          name={icon}
          size={17}
          color={labelTone === "accent" ? COLORS.primaryText : COLORS.inkSecondary}
        />
      </View>
      <Text
        style={[
          styles.rowLabel,
          labelTone === "accent" && styles.rowLabelAccent,
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
      {statusDotColor || value ? (
        <View style={styles.rowValueWrap}>
          {statusDotColor ? (
            <View
              style={[styles.statusDot, { backgroundColor: statusDotColor }]}
            />
          ) : null}
          {value ? (
            <Text
              style={[
                styles.rowValue,
                valueTone === "accent" && styles.rowValueAccent,
              ]}
              numberOfLines={1}
            >
              {value}
            </Text>
          ) : null}
        </View>
      ) : null}
      {showChevron ? (
        <Ionicons
          name="chevron-forward"
          size={16}
          color={COLORS.inkSubtle}
          style={styles.chevron}
        />
      ) : null}
    </>
  );

  if (!onPress) {
    return (
      <View
        style={styles.indexRow}
        accessible
        accessibilityLabel={accessibilityLabel ?? (value ? `${label}, ${value}` : label)}
      >
        {inner}
      </View>
    );
  }

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.indexRow,
        pressed && styles.rowPressed,
      ]}
      accessibilityRole="button"
      accessibilityLabel={
        accessibilityLabel ?? (value ? `${label}, ${value}` : label)
      }
    >
      {inner}
    </Pressable>
  );
}

const SHEET_TITLES: Record<SettingsSheet, string> = {
  budgets: "Monthly Budgets",
  recurring: "Income & Bills",
  categories: "Categories",
  goal: "Joint Yearly Goal",
  wallet: "Apple Pay",
  updates: "App Updates",
};

export default function SettingsScreen() {
  const router = useRouter();
  const searchParams = useLocalSearchParams<{ sheet?: string; tab?: string }>();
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
    reorderCategories,
    setCategoryStyle,
    deleteCategory,
    saveRecurringItem,
    deleteRecurringItem,
    savingsGoal,
    updateSavingsGoal,
    openSetupWizard,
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

  const [activeSheet, setActiveSheet] = useState<SettingsSheet | null>(null);
  const [recurringInitialTab, setRecurringInitialTab] =
    useState<RecurringItemKind>("expense");
  const [recurringEditing, setRecurringEditing] = useState(false);

  useEffect(() => {
    if (searchParams.sheet === "recurring") {
      setRecurringInitialTab(
        searchParams.tab === "income" ? "income" : "expense",
      );
      setActiveSheet("recurring");
      router.setParams({ sheet: undefined, tab: undefined });
    } else if (searchParams.sheet === "categories") {
      setActiveSheet("categories");
      router.setParams({ sheet: undefined, tab: undefined });
    }
  }, [searchParams.sheet, searchParams.tab, router]);
  const [walletAdvancedOpen, setWalletAdvancedOpen] = useState(false);
  const [updatesAdvancedOpen, setUpdatesAdvancedOpen] = useState(false);

  const [copiedField, setCopiedField] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const budgetToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const goalToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSheetActionRef = useRef<(() => void) | null>(null);
  const sheetTransitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const [budgetScopeTab, setBudgetScopeTab] = useState<BudgetScope>("personal");
  const [budgetDrafts, setBudgetDrafts] = useState<Record<string, string>>({});
  const [savingBudgets, setSavingBudgets] = useState(false);
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [budgetSavedMsg, setBudgetSavedMsg] = useState<string | null>(null);

  const [goalNameInput, setGoalNameInput] = useState(savingsGoal.name);
  const [goalTargetInput, setGoalTargetInput] = useState(
    formatBudgetDraft(savingsGoal.targetCents),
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
  const [signingOut, setSigningOut] = useState(false);

  const flushPendingSheetAction = useCallback(() => {
    if (sheetTransitionTimerRef.current) {
      clearTimeout(sheetTransitionTimerRef.current);
      sheetTransitionTimerRef.current = null;
    }
    const action = pendingSheetActionRef.current;
    pendingSheetActionRef.current = null;
    action?.();
  }, []);

  function openSheet(sheet: SettingsSheet) {
    setBudgetError(null);
    setBudgetSavedMsg(null);
    setGoalError(null);
    setGoalSavedMsg(null);
    setRecurringEditing(false);
    setWalletAdvancedOpen(false);
    setUpdatesAdvancedOpen(false);
    setActiveSheet(sheet);
  }

  function closeSheet() {
    setRecurringEditing(false);
    setActiveSheet(null);
  }

  /**
   * Waits for the Settings pageSheet dismissal before launching another native
   * iOS modal so two modal transitions never collide.
   */
  function transitionFromSheet(action: () => void) {
    pendingSheetActionRef.current = action;
    if (sheetTransitionTimerRef.current) {
      clearTimeout(sheetTransitionTimerRef.current);
    }
    closeSheet();
    sheetTransitionTimerRef.current = setTimeout(flushPendingSheetAction, 320);
  }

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
      if (sheetTransitionTimerRef.current) {
        clearTimeout(sheetTransitionTimerRef.current);
      }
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
      for (const rawCap of Object.values(
        household.sharedCategoryBudgets ?? {},
      )) {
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

  const recurringSummaryLabel = useMemo(() => {
    let incomeCents = 0;
    let expenseCents = 0;
    for (const item of recurringItems) {
      if (!item.isActive) continue;
      if (item.kind === "income") incomeCents += item.amountCents;
      else expenseCents += item.amountCents;
    }
    if (incomeCents === 0 && expenseCents === 0) return "None";
    if (incomeCents > 0 && expenseCents > 0) {
      return `+${formatCompactWhole(incomeCents, household.currencyCode)} · −${formatCompactWhole(expenseCents, household.currencyCode)}`;
    }
    if (incomeCents > 0) {
      return `+${formatWholeOrExact(incomeCents, household.currencyCode)}/mo`;
    }
    return `−${formatWholeOrExact(expenseCents, household.currencyCode)}/mo`;
  }, [recurringItems, household.currencyCode]);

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
        "all",
      ),
    [transactions, recurringItems, currentYear, currentMonthNum],
  );

  const goalIsDirty = useMemo(() => {
    const nameClean = goalNameInput.trim() || DEFAULT_YEARLY_SAVINGS_GOAL.name;
    if (nameClean !== savingsGoal.name) return true;
    const targetParsed = parseNonNegativeCentsOrNull(goalTargetInput);
    if (targetParsed !== savingsGoal.targetCents) return true;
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

  function resetGoalDrafts() {
    setGoalNameInput(savingsGoal.name);
    setGoalTargetInput(formatBudgetDraft(savingsGoal.targetCents));
    setGoalAutoTrack(savingsGoal.savedOverrideCents === null);
    setGoalSavedInput(
      savingsGoal.savedOverrideCents !== null
        ? formatBudgetDraft(savingsGoal.savedOverrideCents)
        : "",
    );
    setGoalError(null);
    setGoalSavedMsg(null);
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
        setBudgetError(`Enter 0 or a valid amount for ${vis.label}.`);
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
      const scopeName =
        budgetScopeTab === "together" ? "Together" : "personal";
      setBudgetSavedMsg(
        `Saved ${updates.length} ${scopeName} budget${updates.length === 1 ? "" : "s"}.`,
      );
      budgetToastTimerRef.current = setTimeout(
        () => setBudgetSavedMsg(null),
        2800,
      );
    } catch (err) {
      setBudgetError(
        err instanceof Error ? err.message : "Could not save monthly budgets.",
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
      setGoalError("Enter a yearly target of at least $1.00.");
      return;
    }

    let savedOverrideCents: number | null = null;
    if (!goalAutoTrack) {
      const parsedOverride = parseNonNegativeCentsOrNull(goalSavedInput);
      if (parsedOverride === null) {
        setGoalError("Enter 0 or a valid saved amount.");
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
        scope: "all",
      });
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
      if (goalToastTimerRef.current) clearTimeout(goalToastTimerRef.current);
      setGoalSavedMsg("Saved yearly goal.");
      goalToastTimerRef.current = setTimeout(() => setGoalSavedMsg(null), 2800);
    } catch (err) {
      setGoalError(
        err instanceof Error ? err.message : "Could not save yearly goal.",
      );
    } finally {
      setSavingGoal(false);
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
    const count = queuedMutations.length;
    const noun = count === 1 ? "change" : "changes";
    const msg = `You have ${count} unsynced ${noun}. ${count === 1 ? "It stays" : "They stay"} saved on this phone and will sync next time you sign in.`;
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

  const bundledVersionLabel = formatVersionLabel(
    otaState.bundledVersion || APP_VERSION,
    otaState.bundledBuild || APP_BUILD,
  );
  const currentVersionShort =
    runningOta?.version ?? (otaState.bundledVersion || APP_VERSION);
  const installedSummary = runningOta
    ? `v${runningOta.version} (${formatShortSha(runningOta.sha)})`
    : bundledVersionLabel;

  function handleRevertOtaPress() {
    const msg = `Switch back to the originally installed version (${bundledVersionLabel}) and restart? Your budget data stays untouched.`;
    if (Platform.OS === "web") {
      const fn = (globalThis as { confirm?: (m: string) => boolean }).confirm;
      if (
        typeof fn !== "function" ||
        fn(`Revert to original version?\n\n${msg}`)
      ) {
        void revertOtaToBundled();
      }
      return;
    }
    Alert.alert("Revert to original version?", msg, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Revert & Restart",
        style: "destructive",
        onPress: () => void revertOtaToBundled(),
      },
    ]);
  }

  const budgetsRowValue =
    householdSavedTotalCents > 0
      ? `${formatWholeOrExact(householdSavedTotalCents, household.currencyCode)}/mo`
      : "Not set";

  const walletRowValue = walletConnection.verifiedLive
    ? "Connected"
    : walletConnection.markedReady
      ? "Almost ready"
      : "Set up";

  const updatesRowValue = otaPendingReload
    ? "Restart ready"
    : otaDownloading
      ? `Updating ${Math.round(otaProgress?.percent ?? 0)}%`
      : otaCheckResult?.status === "update_available"
        ? "Update available"
        : otaCheckResult?.status === "native_update_required"
          ? "Reinstall needed"
          : `v${currentVersionShort}`;
  const updatesValueAccent =
    Boolean(otaPendingReload) ||
    otaCheckResult?.status === "update_available";

  const queuedCount = queuedMutations.length;
  const syncRowValue =
    queuedCount === 0
      ? "Synced"
      : syncingQueue
        ? `Syncing ${queuedCount}…`
        : `${queuedCount} waiting · Retry`;

  const lastTapLabel = formatLastTapDate(walletConnection.lastTapAt);
  const personalAccent = activeMember
    ? getMemberSummaryColors(activeMember).color
    : COLORS.primary;

  const planningRows: Array<IndexRowProps & { key: string }> = [
    ...(activeMember
      ? [
          {
            key: "budgets",
            icon: "pie-chart-outline" as IoniconName,
            label: "Monthly budgets",
            value: budgetsRowValue,
            onPress: () => openSheet("budgets"),
          },
          {
            key: "recurring",
            icon: "repeat-outline" as IoniconName,
            label: "Income & bills",
            value: recurringSummaryLabel,
            onPress: () => openSheet("recurring"),
          },
          {
            key: "categories",
            icon: "pricetags-outline" as IoniconName,
            label: "Categories",
            value: String(household.categories.length),
            onPress: () => openSheet("categories"),
          },
        ]
      : []),
    {
      key: "goal",
      icon: "flag-outline",
      label: "Joint yearly goal",
      value: formatWholeOrExact(savingsGoal.targetCents, household.currencyCode),
      onPress: () => openSheet("goal"),
    },
    ...(activeMember
      ? [
          {
            key: "setup",
            icon: "compass-outline" as IoniconName,
            label: "Guided setup",
            onPress: openSetupWizard,
          },
        ]
      : []),
  ];

  const appRows: Array<IndexRowProps & { key: string }> = [
    {
      key: "wallet",
      icon: "wallet-outline",
      label: "Apple Pay",
      value: walletRowValue,
      statusDotColor: walletConnection.verifiedLive
        ? COLORS.success
        : undefined,
      onPress: () => openSheet("wallet"),
    },
    ...(activeMember
      ? [
          {
            key: "import-statement",
            icon: "document-text-outline" as IoniconName,
            label: "Import bank statement",
            onPress: () => router.push("/import-statement" as Href),
          },
        ]
      : []),
    {
      key: "updates",
      icon: "arrow-down-circle-outline",
      label: "App updates",
      value: updatesRowValue,
      valueTone: updatesValueAccent ? "accent" : "muted",
      onPress: () => openSheet("updates"),
    },
    ...(otaPendingReload
      ? [
          {
            key: "reload-ota",
            icon: "refresh-outline" as IoniconName,
            label: `Restart to apply v${otaPendingReload.version}`,
            labelTone: "accent" as const,
            showChevron: false,
            onPress: () => void reloadOtaNow(),
          },
        ]
      : []),
    {
      key: "sync",
      icon: queuedCount === 0 ? "cloud-done-outline" : "cloud-upload-outline",
      label: "Sync",
      value: syncRowValue,
      valueTone: queuedCount > 0 && !syncingQueue ? "accent" : "muted",
      showChevron: false,
      onPress:
        queuedCount > 0 && !syncingQueue
          ? () => void flushOfflineQueue()
          : undefined,
    },
  ];

  const showBudgetsSave = activeSheet === "budgets" && dirtyBudgetCount > 0;
  const showGoalSave = activeSheet === "goal" && goalIsDirty;

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.titleRow}>
          <Text style={styles.title}>Settings</Text>
          {mode === "demo" ? (
            <View style={styles.demoPill}>
              <Text style={styles.demoPillText}>Demo</Text>
            </View>
          ) : null}
        </View>

        {mode === "supabase" ? (
          activeMember ? (
            <View style={styles.section}>
              <View style={styles.group}>
                <View style={styles.profileRow}>
                  <View
                    style={[
                      styles.avatar,
                      { backgroundColor: personalAccent },
                    ]}
                  >
                    <Text style={styles.avatarText}>
                      {activeMember.displayName.slice(0, 1).toUpperCase()}
                    </Text>
                  </View>
                  <View style={styles.profileMeta}>
                    <Text style={styles.profileName} numberOfLines={1}>
                      {activeMember.displayName}
                    </Text>
                    {authUser?.email ? (
                      <Text style={styles.profileEmail} numberOfLines={1}>
                        {authUser.email}
                      </Text>
                    ) : null}
                  </View>
                </View>
              </View>
              <Text style={styles.footnote}>
                Your To Sort inbox is private. Personal history is view-only for
                your partner; Together is shared.
              </Text>
            </View>
          ) : null
        ) : (
          <View style={styles.section}>
            <View style={styles.group} accessibilityRole="radiogroup">
              {members.map((m, idx) => {
                const selected = activeMember?.id === m.id;
                const isLast = idx === members.length - 1;
                const memberColor = getMemberSummaryColors(m).color;
                return (
                  <View key={m.id}>
                    <Pressable
                      onPress={() => void setActiveMemberId(m.id)}
                      style={({ pressed }) => [
                        styles.demoMemberRow,
                        pressed && styles.rowPressed,
                      ]}
                      accessibilityRole="radio"
                      aria-checked={selected}
                      accessibilityState={{ checked: selected }}
                    >
                      <View
                        style={[
                          styles.avatarSmall,
                          { backgroundColor: memberColor },
                        ]}
                      >
                        <Text style={styles.avatarSmallText}>
                          {m.displayName.slice(0, 1).toUpperCase()}
                        </Text>
                      </View>
                      <Text style={styles.rowLabel} numberOfLines={1}>
                        {m.displayName}
                      </Text>
                      {selected ? (
                        <Ionicons
                          name="checkmark"
                          size={20}
                          color={COLORS.primaryText}
                        />
                      ) : null}
                    </Pressable>
                    {!isLast ? <View style={styles.rowSeparator} /> : null}
                  </View>
                );
              })}
            </View>
            <Text style={styles.footnote}>
              Switch profiles to preview separate personal histories offline.
            </Text>
          </View>
        )}

        <View style={styles.group}>
          {planningRows.map(({ key, ...rowProps }, idx) => (
            <View key={key}>
              <IndexRow {...rowProps} />
              {idx < planningRows.length - 1 ? (
                <View style={styles.rowSeparator} />
              ) : null}
            </View>
          ))}
        </View>

        <View style={styles.group}>
          {appRows.map(({ key, ...rowProps }, idx) => (
            <View key={key}>
              <IndexRow {...rowProps} />
              {idx < appRows.length - 1 ? (
                <View style={styles.rowSeparator} />
              ) : null}
            </View>
          ))}
        </View>

        {mode === "supabase" ? (
          <View style={styles.signOutSection}>
            <View style={styles.group}>
              <Pressable
                onPress={handleSignOutPress}
                disabled={signingOut}
                style={({ pressed }) => [
                  styles.signOutRow,
                  pressed && styles.rowPressed,
                  signingOut && styles.disabled,
                ]}
                accessibilityRole="button"
              >
                <Text style={styles.signOutText}>
                  {signingOut ? "Signing out…" : "Sign Out"}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        <Text style={styles.versionFooter}>
          Version {currentVersionShort}
          {runningOta ? ` · ${formatShortSha(runningOta.sha)}` : ""}
        </Text>
      </ScrollView>

      <Modal
        visible={activeSheet !== null}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={closeSheet}
        onDismiss={flushPendingSheetAction}
      >
        <KeyboardAvoidingView
          style={styles.sheetRoot}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          {!(activeSheet === "recurring" && recurringEditing) ? (
            <View style={styles.sheetHeader}>
              <View style={styles.sheetHeaderSideLeft}>
                {showBudgetsSave ? (
                  <Pressable
                    onPress={resetBudgetDrafts}
                    disabled={savingBudgets}
                    style={({ pressed }) => [
                      styles.sheetNavBtn,
                      pressed && styles.pressed,
                    ]}
                    accessibilityRole="button"
                  >
                    <Text style={styles.sheetNavAction}>Reset</Text>
                  </Pressable>
                ) : showGoalSave ? (
                  <Pressable
                    onPress={resetGoalDrafts}
                    disabled={savingGoal}
                    style={({ pressed }) => [
                      styles.sheetNavBtn,
                      pressed && styles.pressed,
                    ]}
                    accessibilityRole="button"
                  >
                    <Text style={styles.sheetNavAction}>Reset</Text>
                  </Pressable>
                ) : null}
              </View>

              <Text style={styles.sheetTitle} numberOfLines={1}>
                {activeSheet ? SHEET_TITLES[activeSheet] : ""}
              </Text>

              <View style={styles.sheetHeaderSideRight}>
                {showBudgetsSave ? (
                  <Pressable
                    onPress={() => void handleSaveAllBudgets()}
                    disabled={savingBudgets}
                    style={({ pressed }) => [
                      styles.sheetNavBtn,
                      pressed && styles.pressed,
                    ]}
                    accessibilityRole="button"
                  >
                    <Text
                      style={[
                        styles.sheetNavDone,
                        savingBudgets && styles.disabled,
                      ]}
                    >
                      {savingBudgets ? "Saving…" : "Save"}
                    </Text>
                  </Pressable>
                ) : showGoalSave ? (
                  <Pressable
                    onPress={() => void handleSaveGoal()}
                    disabled={savingGoal}
                    style={({ pressed }) => [
                      styles.sheetNavBtn,
                      pressed && styles.pressed,
                    ]}
                    accessibilityRole="button"
                  >
                    <Text
                      style={[
                        styles.sheetNavDone,
                        savingGoal && styles.disabled,
                      ]}
                    >
                      {savingGoal ? "Saving…" : "Save"}
                    </Text>
                  </Pressable>
                ) : (
                  <Pressable
                    onPress={closeSheet}
                    style={({ pressed }) => [
                      styles.sheetNavBtn,
                      pressed && styles.pressed,
                    ]}
                    accessibilityRole="button"
                  >
                    <Text style={styles.sheetNavDone}>Done</Text>
                  </Pressable>
                )}
              </View>
            </View>
          ) : null}

          <ScrollView
            contentContainerStyle={[
              styles.sheetBody,
              activeSheet === "recurring" &&
                recurringEditing &&
                styles.sheetBodyCompactTop,
            ]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {activeSheet === "budgets" && activeMember ? (
              <View style={styles.sheetStack}>
                <SlidingSegmentedControl
                  options={[
                    {
                      key: "personal",
                      label: activeMember.displayName,
                      dotColor: personalAccent,
                    },
                    {
                      key: "together",
                      label: "Together",
                      dotColor: TOGETHER_ACCENT.color,
                    },
                  ]}
                  selectedKey={budgetScopeTab}
                  onSelect={(next) => {
                    setBudgetScopeTab(next as BudgetScope);
                    setBudgetSavedMsg(null);
                    setBudgetError(null);
                  }}
                />

                {budgetError ? (
                  <View style={styles.errorBanner} accessibilityRole="alert">
                    <Ionicons
                      name="alert-circle-outline"
                      size={16}
                      color={COLORS.danger}
                    />
                    <Text style={styles.errorText}>{budgetError}</Text>
                  </View>
                ) : budgetSavedMsg ? (
                  <View style={styles.statusBanner} accessibilityRole="status">
                    <Ionicons
                      name="checkmark-circle-outline"
                      size={16}
                      color={COLORS.success}
                    />
                    <Text style={styles.statusText}>{budgetSavedMsg}</Text>
                  </View>
                ) : null}

                <View style={styles.section}>
                  <View style={styles.group}>
                    {household.categories.map((cat, idx) => {
                      const vis = getCategoryVisual(cat);
                      const isLast = idx === household.categories.length - 1;
                      const rawVal = budgetDrafts[cat] ?? "";
                      const savedCents = activeBudgetSource[cat] ?? 0;
                      const parsedVal = parseNonNegativeCentsOrNull(rawVal);
                      const isDirty =
                        parsedVal === null || parsedVal !== savedCents;
                      const isInvalid = parsedVal === null;

                      return (
                        <View key={cat}>
                          <View style={styles.budgetRow}>
                            <View
                              style={[
                                styles.catBadge,
                                { backgroundColor: vis.bg },
                              ]}
                            >
                              <Ionicons
                                name={vis.icon}
                                size={15}
                                color={vis.color}
                              />
                            </View>
                            <Text style={styles.rowLabel} numberOfLines={1}>
                              {vis.label}
                            </Text>
                            <View style={styles.moneyWrap}>
                              <Text style={styles.moneyPrefix}>$</Text>
                              <TextInput
                                value={rawVal}
                                onChangeText={(text) => {
                                  setBudgetDrafts((prev) => ({
                                    ...prev,
                                    [cat]: text,
                                  }));
                                  setBudgetError(null);
                                  setBudgetSavedMsg(null);
                                }}
                                placeholder="0"
                                placeholderTextColor={COLORS.inkMuted}
                                keyboardType="decimal-pad"
                                style={[
                                  styles.moneyInput,
                                  isDirty && styles.moneyInputDirty,
                                  isInvalid && styles.moneyInputInvalid,
                                ]}
                                accessibilityLabel={`${vis.label} monthly budget in ${household.currencyCode}`}
                              />
                            </View>
                          </View>
                          {!isLast ? (
                            <View style={styles.rowSeparator} />
                          ) : null}
                        </View>
                      );
                    })}
                    <View style={styles.insetSeparator} />
                    <View style={styles.totalRow}>
                      <Text style={styles.totalRowLabel}>
                        {budgetScopeTab === "together"
                          ? "Together total"
                          : `${activeMember.displayName}'s total`}
                      </Text>
                      <Text style={styles.totalRowValue}>
                        {formatWholeOrExact(
                          myDraftTotalCents,
                          household.currencyCode,
                        )}
                        /mo
                      </Text>
                    </View>
                  </View>

                  <Text style={styles.footnote}>
                    Categories left at $0 turn red as soon as anything is spent.
                    {members.length > 1
                      ? ` All household budgets combined: ${formatWholeOrExact(householdSavedTotalCents, household.currencyCode)}/mo.`
                      : ""}
                  </Text>
                </View>
              </View>
            ) : null}

            {activeSheet === "recurring" && activeMember ? (
              <RecurringItemsCard
                items={recurringItems}
                members={members}
                activeMember={activeMember}
                categories={household.categories}
                currencyCode={household.currencyCode}
                initialTab={recurringInitialTab}
                onSave={saveRecurringItem}
                onDelete={deleteRecurringItem}
                onEditingChange={setRecurringEditing}
              />
            ) : null}

            {activeSheet === "categories" && activeMember ? (
              <CategoryManagerCard
                categories={household.categories}
                categoryStyles={household.categoryStyles}
                onAdd={addCategory}
                onRename={renameCategory}
                onReorder={reorderCategories}
                onSetStyle={setCategoryStyle}
                onDelete={deleteCategory}
              />
            ) : null}

            {activeSheet === "goal" ? (
              <View style={styles.sheetStack}>
                <View style={styles.group}>
                  <View style={styles.formRow}>
                    <Text style={styles.formLabel}>Name</Text>
                    <TextInput
                      value={goalNameInput}
                      onChangeText={(t) => {
                        setGoalNameInput(t);
                        setGoalError(null);
                        setGoalSavedMsg(null);
                      }}
                      placeholder="Joint Yearly Savings"
                      placeholderTextColor={COLORS.inkMuted}
                      style={styles.formTextInput}
                      maxLength={60}
                      accessibilityLabel="Joint yearly savings goal name"
                    />
                  </View>
                  <View style={styles.insetSeparator} />
                  <View style={styles.formRow}>
                    <Text style={styles.formLabel}>
                      Yearly target ({household.currencyCode})
                    </Text>
                    <View style={styles.moneyWrap}>
                      <Text style={styles.moneyPrefix}>$</Text>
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
                        style={styles.moneyInput}
                        accessibilityLabel={`Joint yearly savings target in ${household.currencyCode}`}
                      />
                    </View>
                  </View>
                </View>

                <View style={styles.section}>
                  <SlidingSegmentedControl
                    options={[
                      { key: "auto", label: "Automatic" },
                      { key: "manual", label: "Manual" },
                    ]}
                    selectedKey={goalAutoTrack ? "auto" : "manual"}
                    onSelect={(next) => {
                      setGoalAutoTrack(next === "auto");
                      setGoalError(null);
                      setGoalSavedMsg(null);
                    }}
                  />

                  {!goalAutoTrack ? (
                    <View style={styles.groupSpaced}>
                      <View style={styles.formRow}>
                        <Text style={styles.formLabel}>
                          Saved so far ({household.currencyCode})
                        </Text>
                        <View style={styles.moneyWrap}>
                          <Text style={styles.moneyPrefix}>$</Text>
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
                            style={styles.moneyInput}
                            accessibilityLabel={`Amount saved this year in ${household.currencyCode}`}
                          />
                        </View>
                      </View>
                    </View>
                  ) : null}

                  <Text style={styles.footnote}>
                    {goalAutoTrack
                      ? !ytdGoalPreview.hasIncomeConfigured
                        ? `Add monthly income under Income & bills to calculate ${formatYtdPeriodLabel(currentYear, currentMonthNum)} automatically.`
                        : `Shared across the household. ${formatYtdPeriodLabel(currentYear, currentMonthNum)} is ${ytdGoalPreview.ytdNetSavingsCents < 0 ? "−" : "+"}${formatCents(Math.abs(ytdGoalPreview.ytdNetSavingsCents), household.currencyCode)} from income minus fixed bills and logged spending.`
                      : "Shared across the household using the saved amount entered above."}
                  </Text>
                </View>

                {goalError ? (
                  <View style={styles.errorBanner} accessibilityRole="alert">
                    <Ionicons
                      name="alert-circle-outline"
                      size={16}
                      color={COLORS.danger}
                    />
                    <Text style={styles.errorText}>{goalError}</Text>
                  </View>
                ) : goalSavedMsg ? (
                  <View style={styles.statusBanner} accessibilityRole="status">
                    <Ionicons
                      name="checkmark-circle-outline"
                      size={16}
                      color={COLORS.success}
                    />
                    <Text style={styles.statusText}>{goalSavedMsg}</Text>
                  </View>
                ) : null}
              </View>
            ) : null}

            {activeSheet === "wallet" ? (
              <View style={styles.sheetStack}>
                <View style={styles.section}>
                  <View style={styles.group}>
                    <View style={styles.summaryBlock}>
                      <View style={styles.summaryTitleRow}>
                        <View
                          style={[
                            styles.statusDot,
                            {
                              backgroundColor: walletConnection.verifiedLive
                                ? COLORS.success
                                : walletConnection.markedReady
                                  ? COLORS.warning
                                  : COLORS.inkMuted,
                            },
                          ]}
                        />
                        <Text style={styles.summaryTitle}>
                          {walletConnection.verifiedLive
                            ? "Connected"
                            : walletConnection.markedReady
                              ? "Waiting for first tap"
                              : "Not connected"}
                        </Text>
                      </View>
                      <Text style={styles.summaryBody}>
                        {walletConnection.verifiedLive
                          ? `${walletConnection.shortcutTxCount} Apple Pay tap${walletConnection.shortcutTxCount === 1 ? "" : "s"} logged${lastTapLabel ? ` · last tap ${lastTapLabel}` : ""}.`
                          : "Automatically send in-person Apple Pay taps to your private To Sort inbox with an iPhone Shortcut."}
                      </Text>
                    </View>
                    <View style={styles.insetSeparator} />
                    <Pressable
                      onPress={() =>
                        transitionFromSheet(openWalletConnectModal)
                      }
                      style={({ pressed }) => [
                        styles.textActionRow,
                        pressed && styles.rowPressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel="Open Apple Pay setup guide"
                    >
                      <Text style={styles.textActionLabel}>
                        {walletConnection.verifiedLive
                          ? "Manage setup"
                          : "Set up Apple Pay"}
                      </Text>
                    </Pressable>
                  </View>
                  <Text style={styles.footnote}>
                    iPhone Shortcuts only runs on physical contactless taps. Use
                    + on Home for online purchases.
                  </Text>
                </View>

                <View style={styles.group}>
                  <Pressable
                    onPress={() => setWalletAdvancedOpen((prev) => !prev)}
                    style={({ pressed }) => [
                      styles.disclosureRow,
                      pressed && styles.rowPressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: walletAdvancedOpen }}
                  >
                    <Text style={styles.formLabel}>Advanced details</Text>
                    <Ionicons
                      name={walletAdvancedOpen ? "chevron-up" : "chevron-down"}
                      size={17}
                      color={COLORS.inkSubtle}
                    />
                  </Pressable>

                  {walletAdvancedOpen ? (
                    <>
                      <View style={styles.insetSeparator} />
                      <Pressable
                        onPress={() => void copy("url", ingestWebhookUrl)}
                        style={({ pressed }) => [
                          styles.copyRow,
                          pressed && styles.rowPressed,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel="Copy webhook URL"
                      >
                        <View style={styles.copyHeader}>
                          <Text style={styles.copyTitle}>Webhook URL</Text>
                          <Text style={styles.copyAction}>
                            {copiedField === "url" ? "Copied" : "Copy"}
                          </Text>
                        </View>
                        <Text style={styles.copyValue} numberOfLines={2}>
                          {ingestWebhookUrl}
                        </Text>
                      </Pressable>

                      <View style={styles.insetSeparator} />
                      <Pressable
                        onPress={() =>
                          void copy("json", SHORTCUT_JSON_TEMPLATE)
                        }
                        style={({ pressed }) => [
                          styles.copyRow,
                          pressed && styles.rowPressed,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel="Copy payload template"
                      >
                        <View style={styles.copyHeader}>
                          <Text style={styles.copyTitle}>Payload template</Text>
                          <Text style={styles.copyAction}>
                            {copiedField === "json" ? "Copied" : "Copy"}
                          </Text>
                        </View>
                        <Text style={styles.copyValue}>
                          {SHORTCUT_JSON_TEMPLATE}
                        </Text>
                      </Pressable>
                    </>
                  ) : null}
                </View>
              </View>
            ) : null}

            {activeSheet === "updates" ? (
              <View style={styles.sheetStack}>
                <View style={styles.section}>
                  <View style={styles.group}>
                    <View style={styles.formRow}>
                      <Text style={styles.formLabel}>Current version</Text>
                      <Text style={styles.staticValue}>{installedSummary}</Text>
                    </View>
                    <View style={styles.insetSeparator} />
                    <View style={styles.formRow}>
                      <Text style={styles.formLabel}>Automatic updates</Text>
                      <Switch
                        value={otaPrefs.autoUpdate}
                        onValueChange={(val) => {
                          void Haptics.selectionAsync().catch(() => undefined);
                          void setOtaAutoUpdate(val);
                        }}
                        trackColor={{
                          false: COLORS.separator,
                          true: COLORS.success,
                        }}
                        thumbColor={COLORS.white}
                        accessibilityLabel="Download app updates automatically"
                      />
                    </View>
                    <View style={styles.insetSeparator} />
                    {otaPendingReload ? (
                      <>
                        <Pressable
                          onPress={() => void reloadOtaNow()}
                          style={({ pressed }) => [
                            styles.textActionRow,
                            pressed && styles.rowPressed,
                          ]}
                          accessibilityRole="button"
                          accessibilityLabel="Restart to apply downloaded update"
                        >
                          <Text style={styles.textActionLabelStrong}>
                            Restart to apply v{otaPendingReload.version}
                          </Text>
                        </Pressable>
                        <View style={styles.insetSeparator} />
                        <Pressable
                          onPress={() =>
                            transitionFromSheet(() => openOtaModal(true))
                          }
                          style={({ pressed }) => [
                            styles.textActionRow,
                            pressed && styles.rowPressed,
                          ]}
                          accessibilityRole="button"
                        >
                          <Text style={styles.textActionLabel}>
                            Update details
                          </Text>
                        </Pressable>
                      </>
                    ) : (
                      <Pressable
                        onPress={() =>
                          transitionFromSheet(() => openOtaModal(true))
                        }
                        style={({ pressed }) => [
                          styles.textActionRow,
                          pressed && styles.rowPressed,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel="Check for app updates"
                      >
                        {otaChecking || otaDownloading ? (
                          <View style={styles.inlineSpinnerRow}>
                            <ActivityIndicator
                              size="small"
                              color={COLORS.primary}
                            />
                            <Text style={styles.staticValue}>
                              {otaDownloading
                                ? `Downloading… ${Math.round(otaProgress?.percent ?? 0)}%`
                                : "Checking…"}
                            </Text>
                          </View>
                        ) : (
                          <Text style={styles.textActionLabel}>
                            Check for updates
                          </Text>
                        )}
                      </Pressable>
                    )}
                  </View>
                  <Text style={styles.footnote}>
                    Downloads updates in the background and applies them the
                    next time you reopen the app.
                  </Text>
                </View>

                {otaState.rollback ? (
                  <View style={styles.warnBanner} accessibilityRole="alert">
                    <Ionicons
                      name="information-circle-outline"
                      size={17}
                      color={COLORS.warning}
                    />
                    <Text style={styles.warnText}>
                      Returned to the previous working version after v
                      {otaState.rollback.version} could not start.
                    </Text>
                  </View>
                ) : null}

                {otaState.activeOta ? (
                  <View style={styles.group}>
                    <Pressable
                      onPress={handleRevertOtaPress}
                      style={({ pressed }) => [
                        styles.textActionRow,
                        pressed && styles.rowPressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel="Revert to originally installed version"
                    >
                      <Text style={styles.destructiveRowLabel}>
                        Revert to original version
                      </Text>
                    </Pressable>
                  </View>
                ) : null}

                <View style={styles.section}>
                  <View style={styles.group}>
                    <Pressable
                      onPress={() => setUpdatesAdvancedOpen((prev) => !prev)}
                      style={({ pressed }) => [
                        styles.disclosureRow,
                        pressed && styles.rowPressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityState={{ expanded: updatesAdvancedOpen }}
                    >
                      <Text style={styles.formLabel}>Advanced details</Text>
                      <Ionicons
                        name={
                          updatesAdvancedOpen ? "chevron-up" : "chevron-down"
                        }
                        size={17}
                        color={COLORS.inkSubtle}
                      />
                    </Pressable>

                    {updatesAdvancedOpen ? (
                      <>
                        <View style={styles.insetSeparator} />
                        <Pressable
                          onPress={() =>
                            void copy("source", FLARESTORE_SOURCE_URL)
                          }
                          style={({ pressed }) => [
                            styles.copyRow,
                            pressed && styles.rowPressed,
                          ]}
                          accessibilityRole="button"
                          accessibilityLabel="Copy app source URL"
                        >
                          <View style={styles.copyHeader}>
                            <Text style={styles.copyTitle}>App source URL</Text>
                            <Text style={styles.copyAction}>
                              {copiedField === "source" ? "Copied" : "Copy"}
                            </Text>
                          </View>
                          <Text style={styles.copyValue} numberOfLines={2}>
                            {FLARESTORE_SOURCE_URL}
                          </Text>
                        </Pressable>
                      </>
                    ) : null}
                  </View>
                  {updatesAdvancedOpen ? (
                    <Text style={styles.footnote}>
                      Reinstalling via FlareStore, SideStore, or AltStore is
                      only needed when native iOS capabilities change (
                      {GITHUB_REPO}).
                    </Text>
                  ) : null}
                </View>
              </View>
            ) : null}
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  content: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: 48,
    gap: SPACING.xxl,
    maxWidth: 680,
    width: "100%",
    alignSelf: "center",
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.xs,
    marginBottom: -SPACING.sm,
  },
  title: {
    fontSize: 30,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.7,
  },
  demoPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceSubtle,
  },
  demoPillText: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  section: {
    gap: SPACING.sm,
  },
  group: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    overflow: "hidden",
  },
  groupSpaced: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    overflow: "hidden",
    marginTop: SPACING.xs,
  },
  profileRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingHorizontal: SPACING.lg,
    paddingVertical: 14,
    minHeight: 68,
  },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  avatarText: {
    color: COLORS.white,
    fontSize: 17,
    fontWeight: "600",
  },
  profileMeta: {
    flex: 1,
    gap: 2,
  },
  profileName: {
    fontSize: 17,
    fontWeight: "600",
    color: COLORS.ink,
    letterSpacing: -0.2,
  },
  profileEmail: {
    fontSize: 14,
    color: COLORS.inkMuted,
  },
  demoMemberRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: SPACING.lg,
    minHeight: 50,
  },
  avatarSmall: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    marginRight: SPACING.md,
    flexShrink: 0,
  },
  avatarSmallText: {
    color: COLORS.white,
    fontSize: 13,
    fontWeight: "600",
  },
  indexRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: SPACING.lg,
    minHeight: 50,
  },
  rowIconWrap: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
    marginRight: SPACING.md,
    flexShrink: 0,
  },
  rowLabel: {
    flex: 1,
    fontSize: 16,
    fontWeight: "400",
    color: COLORS.ink,
    marginRight: SPACING.sm,
  },
  rowLabelAccent: {
    color: COLORS.primaryText,
    fontWeight: "500",
  },
  rowValueWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    maxWidth: "48%",
    justifyContent: "flex-end",
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    flexShrink: 0,
  },
  rowValue: {
    fontSize: 15,
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  rowValueAccent: {
    color: COLORS.primaryText,
    fontWeight: "500",
  },
  chevron: {
    marginLeft: 6,
    flexShrink: 0,
  },
  rowSeparator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
    marginLeft: 56,
  },
  insetSeparator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
    marginLeft: SPACING.lg,
  },
  rowPressed: {
    backgroundColor: COLORS.surfaceMuted,
  },
  pressed: {
    opacity: 0.65,
  },
  disabled: {
    opacity: 0.4,
  },
  footnote: {
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.inkMuted,
    paddingHorizontal: SPACING.lg,
  },
  signOutSection: {
    marginTop: SPACING.xs,
  },
  signOutRow: {
    minHeight: 50,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: SPACING.lg,
  },
  signOutText: {
    fontSize: 16,
    fontWeight: "400",
    color: COLORS.danger,
  },
  versionFooter: {
    fontSize: 12.5,
    color: COLORS.inkMuted,
    textAlign: "center",
    marginTop: -SPACING.sm,
    fontVariant: ["tabular-nums"],
  },
  sheetRoot: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.md,
    minHeight: 56,
    backgroundColor: COLORS.bg,
  },
  sheetHeaderSideLeft: {
    minWidth: 72,
    alignItems: "flex-start",
  },
  sheetHeaderSideRight: {
    minWidth: 72,
    alignItems: "flex-end",
  },
  sheetNavBtn: {
    minHeight: 44,
    paddingHorizontal: SPACING.xs,
    justifyContent: "center",
  },
  sheetTitle: {
    flex: 1,
    textAlign: "center",
    fontSize: 17,
    fontWeight: "600",
    color: COLORS.ink,
    letterSpacing: -0.2,
  },
  sheetNavAction: {
    fontSize: 16,
    color: COLORS.primaryText,
  },
  sheetNavDone: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  sheetBody: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: 48,
    maxWidth: 680,
    width: "100%",
    alignSelf: "center",
  },
  sheetBodyCompactTop: {
    paddingTop: SPACING.xs + 2,
  },
  sheetStack: {
    gap: SPACING.xl,
  },
  budgetRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: SPACING.lg,
    minHeight: 52,
  },
  catBadge: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    marginRight: SPACING.md,
    flexShrink: 0,
  },
  moneyWrap: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    minWidth: 96,
  },
  moneyPrefix: {
    fontSize: 16,
    color: COLORS.inkMuted,
    marginRight: 2,
  },
  moneyInput: {
    minWidth: 72,
    maxWidth: 132,
    minHeight: 44,
    fontSize: 16,
    color: COLORS.ink,
    textAlign: "right",
    fontVariant: ["tabular-nums"],
  },
  moneyInputDirty: {
    color: COLORS.primaryText,
    fontWeight: "600",
  },
  moneyInputInvalid: {
    color: COLORS.danger,
    fontWeight: "600",
  },
  totalRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.lg,
    minHeight: 48,
  },
  totalRowLabel: {
    fontSize: 15,
    color: COLORS.inkMuted,
  },
  totalRowValue: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  formRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.md,
    paddingHorizontal: SPACING.lg,
    minHeight: 50,
  },
  formLabel: {
    fontSize: 16,
    color: COLORS.ink,
  },
  formTextInput: {
    flex: 1,
    minHeight: 44,
    fontSize: 16,
    color: COLORS.ink,
    textAlign: "right",
  },
  staticValue: {
    fontSize: 15,
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  summaryBlock: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: 14,
    gap: 5,
  },
  summaryTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  summaryTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.ink,
  },
  summaryBody: {
    fontSize: 14,
    lineHeight: 20,
    color: COLORS.inkMuted,
  },
  textActionRow: {
    paddingHorizontal: SPACING.lg,
    minHeight: 50,
    justifyContent: "center",
  },
  textActionLabel: {
    fontSize: 16,
    color: COLORS.primaryText,
  },
  textActionLabelStrong: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  destructiveRowLabel: {
    fontSize: 16,
    color: COLORS.danger,
  },
  inlineSpinnerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  disclosureRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.lg,
    minHeight: 50,
  },
  copyRow: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: 12,
    gap: 4,
  },
  copyHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  copyTitle: {
    fontSize: 14,
    fontWeight: "500",
    color: COLORS.ink,
  },
  copyAction: {
    fontSize: 14,
    fontWeight: "500",
    color: COLORS.primaryText,
  },
  copyValue: {
    fontSize: 12.5,
    lineHeight: 17,
    color: COLORS.inkMuted,
  },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    backgroundColor: COLORS.dangerSoft,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    fontWeight: "500",
    color: COLORS.danger,
    lineHeight: 18,
  },
  statusBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    backgroundColor: COLORS.successSoft,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  statusText: {
    flex: 1,
    fontSize: 13,
    fontWeight: "500",
    color: COLORS.success,
    lineHeight: 18,
  },
  warnBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: SPACING.sm,
    backgroundColor: COLORS.warningSoft,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  warnText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.warning,
  },
});
