import {
  formatCents,
  type BudgetScope,
  type RecurringItemKind,
} from "@budget-app/shared";
import Constants from "expo-constants";
import * as Haptics from "expo-haptics";
import { useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CategoryManagerCard } from "../../components/CategoryManagerCard";
import { Ionicons, type IoniconsName } from "../../components/Icon";
import { SlidingSegmentedControl } from "../../components/Motion";
import { NumericKeyboardDoneBar } from "../../components/NumericKeyboardDoneBar";
import {
  RecurringItemsCard,
  type RecurringEditorHeaderState,
} from "../../components/RecurringItemsCard";
import { SheetHeader } from "../../components/SheetHeader";
import { useBudget } from "../../context/BudgetContext";
import { useOtaUpdate } from "../../context/OtaUpdateContext";
import { getCategoryVisual } from "../../lib/categories";
import { confirmAction } from "../../lib/confirm";
import { getLocalTodayIso } from "../../lib/id";
import {
  centsToDraft,
  formatWholeOrExact,
  parseNonNegativeCents,
} from "../../lib/moneyDraft";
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
import { COLORS, LAYOUT, RADIUS, SPACING, getCurrencySymbol } from "../../theme";

type SettingsSheet = "budgets" | "recurring" | "categories" | "goal";

const SETTINGS_NUMERIC_ACCESSORY_ID = "settings-numeric-done";
const APP_VERSION = Constants.expoConfig?.version ?? "0.1.0";

const SHEET_TITLES: Record<SettingsSheet, string> = {
  budgets: "Monthly budgets",
  recurring: "Income & bills",
  categories: "Categories",
  goal: "Yearly savings goal",
};

function buildBudgetDraftMap(
  categories: ReadonlyArray<string>,
  source: Readonly<Record<string, number>>,
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const cat of categories) {
    next[cat] = centsToDraft(source[cat] ?? 0);
  }
  return next;
}

/**
 * Derives unique 2-letter uppercase avatar initials for household members
 * (e.g. "Annie Qi" -> "AQ", "Andrew Chen" -> "AC"; colliding single-word
 * names disambiguate using a subsequent distinct character instead of repeating "A"/"A").
 */
function buildUniqueMemberInitials(
  members: ReadonlyArray<{ id: string; displayName: string }>,
): Map<string, string> {
  const result = new Map<string, string>();
  const used = new Set<string>();

  for (const member of members) {
    const cleaned = member.displayName.trim();
    const parts = cleaned.split(/\s+/).filter(Boolean);
    const first = parts[0] ?? "";
    const last = parts.length >= 2 ? (parts[parts.length - 1] ?? "") : "";
    let candidate = "";

    if (first && last) {
      candidate = `${first[0]}${last[0]}`.toUpperCase();
    } else if (first.length >= 2) {
      candidate = first.slice(0, 2).toUpperCase();
    } else if (first.length === 1) {
      candidate = first.toUpperCase();
    } else {
      candidate = "?";
    }

    if (used.has(candidate)) {
      const letters = cleaned.replace(/\s+/g, "").toUpperCase();
      let found: string | null = null;
      if (letters.length >= 2) {
        for (let i = 1; i < letters.length; i += 1) {
          const alt = `${letters[0]}${letters[i]}`;
          if (!used.has(alt)) {
            found = alt;
            break;
          }
        }
      }
      if (found) candidate = found;
    }

    used.add(candidate);
    result.set(member.id, candidate);
  }

  return result;
}

/** Integer-only compact formatter (e.g. `$6k`, `$2.4k`) for paired row hints. */
function formatCompactWhole(absCents: number, currencyCode: string): string {
  if (!Number.isSafeInteger(absCents) || absCents < 100_000) {
    return formatWholeOrExact(absCents, currencyCode);
  }
  const symbol = getCurrencySymbol(currencyCode);
  const roundedTenths = Math.trunc((absCents + 5_000) / 10_000);
  const wholeK = Math.trunc(roundedTenths / 10);
  const tenth = roundedTenths % 10;
  return tenth === 0 ? `${symbol}${wholeK}k` : `${symbol}${wholeK}.${tenth}k`;
}

interface IndexRowProps {
  icon: IoniconsName;
  label: string;
  value?: string;
  valueTone?: "muted" | "accent";
  labelTone?: "default" | "accent";
  statusDotColor?: string;
  onPress?: () => void;
  disabled?: boolean;
  busy?: boolean;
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
  disabled = false,
  busy = false,
  showChevron = Boolean(onPress),
  accessibilityLabel,
}: IndexRowProps) {
  const isDisabled = disabled || busy;
  const resolvedLabel =
    accessibilityLabel ?? (value ? `${label}, ${value}` : label);

  const inner = (
    <>
      <View
        style={styles.rowIconWrap}
        accessibilityElementsHidden
        importantForAccessibility="no"
      >
        <Ionicons
          name={icon}
          size={17}
          color={
            labelTone === "accent" ? COLORS.primaryText : COLORS.inkSecondary
          }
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
              accessibilityElementsHidden
              importantForAccessibility="no"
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
          accessibilityElementsHidden
          importantForAccessibility="no"
        />
      ) : null}
    </>
  );

  if (!onPress) {
    return (
      <View
        style={styles.indexRow}
        accessible
        accessibilityLabel={resolvedLabel}
      >
        {inner}
      </View>
    );
  }

  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      style={({ pressed }) => [
        styles.indexRow,
        pressed && !isDisabled && styles.rowPressed,
        isDisabled && !busy && styles.disabled,
      ]}
      accessibilityRole="button"
      accessibilityLabel={resolvedLabel}
      accessibilityState={{ disabled: isDisabled, busy }}
    >
      {inner}
    </Pressable>
  );
}

export default function SettingsScreen() {
  const router = useRouter();
  const searchParams = useLocalSearchParams<{
    sheet?: string;
    tab?: string;
    scope?: string;
  }>();
  const {
    mode,
    authUser,
    signOut,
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
    downloading: otaDownloading,
    reloading: otaReloading,
    progress: otaProgress,
    checkResult: otaCheckResult,
    pendingReload: otaPendingReload,
    runningOta,
    openModal: openOtaModal,
    reloadNow: reloadOtaNow,
  } = useOtaUpdate();

  const [activeSheet, setActiveSheet] = useState<SettingsSheet | null>(null);
  const [recurringInitialTab, setRecurringInitialTab] =
    useState<RecurringItemKind>("expense");
  const [recurringEditorHeader, setRecurringEditorHeader] =
    useState<RecurringEditorHeaderState | null>(null);

  const [budgetScopeTab, setBudgetScopeTab] = useState<BudgetScope>("personal");
  const [personalBudgetDrafts, setPersonalBudgetDrafts] = useState<
    Record<string, string>
  >({});
  const [togetherBudgetDrafts, setTogetherBudgetDrafts] = useState<
    Record<string, string>
  >({});
  const [savingBudgets, setSavingBudgets] = useState(false);
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [budgetSavedMsg, setBudgetSavedMsg] = useState<string | null>(null);

  const [goalNameInput, setGoalNameInput] = useState(savingsGoal.name);
  const [goalTargetInput, setGoalTargetInput] = useState(
    centsToDraft(savingsGoal.targetCents),
  );
  const [goalAutoTrack, setGoalAutoTrack] = useState(
    savingsGoal.savedOverrideCents === null,
  );
  const [goalSavedInput, setGoalSavedInput] = useState(
    savingsGoal.savedOverrideCents !== null
      ? centsToDraft(savingsGoal.savedOverrideCents)
      : "",
  );
  const [savingGoal, setSavingGoal] = useState(false);
  const [goalError, setGoalError] = useState<string | null>(null);
  const [goalSavedMsg, setGoalSavedMsg] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const mountedRef = useRef(true);
  const savingBudgetsRef = useRef(false);
  const savingGoalRef = useRef(false);
  const signingOutRef = useRef(false);
  const dirtyPersonalKeysRef = useRef<Set<string>>(new Set());
  const dirtyTogetherKeysRef = useRef<Set<string>>(new Set());
  const budgetsMemberIdRef = useRef<string | null>(null);
  const budgetToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const goalToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (budgetToastTimerRef.current) clearTimeout(budgetToastTimerRef.current);
      if (goalToastTimerRef.current) clearTimeout(goalToastTimerRef.current);
    };
  }, []);

  const personalBudgetSource = useMemo<Record<string, number>>(
    () => activeMember?.categoryBudgets ?? {},
    [activeMember],
  );
  const togetherBudgetSource = useMemo<Record<string, number>>(
    () => household.sharedCategoryBudgets ?? {},
    [household.sharedCategoryBudgets],
  );
  const currencySymbol = useMemo(
    () => getCurrencySymbol(household.currencyCode),
    [household.currencyCode],
  );

  const openBudgetsSheet = useCallback(
    (initialScope?: BudgetScope) => {
      if (!activeMember) return;
      dirtyPersonalKeysRef.current.clear();
      dirtyTogetherKeysRef.current.clear();
      budgetsMemberIdRef.current = activeMember.id;
      setPersonalBudgetDrafts(
        buildBudgetDraftMap(household.categories, personalBudgetSource),
      );
      setTogetherBudgetDrafts(
        buildBudgetDraftMap(household.categories, togetherBudgetSource),
      );
      if (initialScope) {
        setBudgetScopeTab(initialScope);
      }
      setBudgetError(null);
      setBudgetSavedMsg(null);
      setRecurringEditorHeader(null);
      setActiveSheet("budgets");
    },
    [
      activeMember,
      household.categories,
      personalBudgetSource,
      togetherBudgetSource,
    ],
  );

  const openGoalSheet = useCallback(() => {
    setGoalNameInput(savingsGoal.name);
    setGoalTargetInput(centsToDraft(savingsGoal.targetCents));
    setGoalAutoTrack(savingsGoal.savedOverrideCents === null);
    setGoalSavedInput(
      savingsGoal.savedOverrideCents !== null
        ? centsToDraft(savingsGoal.savedOverrideCents)
        : "",
    );
    setGoalError(null);
    setGoalSavedMsg(null);
    setRecurringEditorHeader(null);
    setActiveSheet("goal");
  }, [savingsGoal]);

  const openSimpleSheet = useCallback((sheet: "recurring" | "categories") => {
    setRecurringEditorHeader(null);
    setActiveSheet(sheet);
  }, []);

  const closeSheet = useCallback(() => {
    setRecurringEditorHeader(null);
    dirtyPersonalKeysRef.current.clear();
    dirtyTogetherKeysRef.current.clear();
    setBudgetError(null);
    setBudgetSavedMsg(null);
    setGoalError(null);
    setGoalSavedMsg(null);
    setActiveSheet(null);
  }, []);

  // Reconcile newly added categories or untouched rows during background Realtime updates
  // without ever overwriting dirty user drafts or clearing validation/save errors.
  useEffect(() => {
    if (activeSheet !== "budgets" || savingBudgetsRef.current) return;

    const currentMemberId = activeMember?.id ?? null;
    if (currentMemberId !== budgetsMemberIdRef.current) {
      budgetsMemberIdRef.current = currentMemberId;
      dirtyPersonalKeysRef.current.clear();
      setPersonalBudgetDrafts(
        buildBudgetDraftMap(household.categories, personalBudgetSource),
      );
    } else {
      setPersonalBudgetDrafts((prev) => {
        let changed = false;
        const next: Record<string, string> = {};
        for (const cat of household.categories) {
          if (dirtyPersonalKeysRef.current.has(cat) && cat in prev) {
            next[cat] = prev[cat]!;
          } else {
            const fresh = centsToDraft(personalBudgetSource[cat] ?? 0);
            next[cat] = fresh;
            if (prev[cat] !== fresh) changed = true;
          }
        }
        if (Object.keys(prev).length !== household.categories.length) {
          changed = true;
        }
        return changed ? next : prev;
      });
    }

    setTogetherBudgetDrafts((prev) => {
      let changed = false;
      const next: Record<string, string> = {};
      for (const cat of household.categories) {
        if (dirtyTogetherKeysRef.current.has(cat) && cat in prev) {
          next[cat] = prev[cat]!;
        } else {
          const fresh = centsToDraft(togetherBudgetSource[cat] ?? 0);
          next[cat] = fresh;
          if (prev[cat] !== fresh) changed = true;
        }
      }
      if (Object.keys(prev).length !== household.categories.length) {
        changed = true;
      }
      return changed ? next : prev;
    });
  }, [
    activeSheet,
    activeMember?.id,
    household.categories,
    personalBudgetSource,
    togetherBudgetSource,
    savingBudgets,
  ]);

  const deepLinkActionsRef = useRef({
    openBudgetsSheet,
    openGoalSheet,
    openSimpleSheet,
    openWalletConnectModal,
    openOtaModal,
    otaPendingReload,
    hasActiveMember: Boolean(activeMember),
  });
  deepLinkActionsRef.current = {
    openBudgetsSheet,
    openGoalSheet,
    openSimpleSheet,
    openWalletConnectModal,
    openOtaModal,
    otaPendingReload,
    hasActiveMember: Boolean(activeMember),
  };

  useEffect(() => {
    const sheet = searchParams.sheet;
    if (!sheet) return;
    const actions = deepLinkActionsRef.current;

    if (sheet === "recurring") {
      if (actions.hasActiveMember) {
        setRecurringInitialTab(
          searchParams.tab === "income" ? "income" : "expense",
        );
        actions.openSimpleSheet("recurring");
      }
      router.setParams({ sheet: undefined, tab: undefined, scope: undefined });
    } else if (sheet === "categories") {
      if (actions.hasActiveMember) {
        actions.openSimpleSheet("categories");
      }
      router.setParams({ sheet: undefined, tab: undefined, scope: undefined });
    } else if (sheet === "budgets") {
      if (actions.hasActiveMember) {
        const scopeParam: BudgetScope | undefined =
          searchParams.scope === "together"
            ? "together"
            : searchParams.scope === "personal"
              ? "personal"
              : undefined;
        actions.openBudgetsSheet(scopeParam);
      }
      router.setParams({ sheet: undefined, tab: undefined, scope: undefined });
    } else if (sheet === "goal") {
      actions.openGoalSheet();
      router.setParams({ sheet: undefined, tab: undefined, scope: undefined });
    } else if (sheet === "wallet") {
      if (actions.hasActiveMember) {
        actions.openWalletConnectModal();
      }
      router.setParams({ sheet: undefined, tab: undefined, scope: undefined });
    } else if (sheet === "updates") {
      actions.openOtaModal(Platform.OS !== "web" && !actions.otaPendingReload);
      router.setParams({ sheet: undefined, tab: undefined, scope: undefined });
    }
  }, [searchParams.sheet, searchParams.tab, searchParams.scope, router]);

  const activeBudgetDrafts =
    budgetScopeTab === "together" ? togetherBudgetDrafts : personalBudgetDrafts;
  const activeBudgetSource =
    budgetScopeTab === "together" ? togetherBudgetSource : personalBudgetSource;

  const {
    activeDraftTotalCents,
    dirtyPersonalCount,
    dirtyTogetherCount,
    dirtyBudgetCount,
    householdSavedTotalCents,
  } = useMemo(() => {
    let personalTotal = 0;
    let togetherTotal = 0;
    let dirtyPersonal = 0;
    let dirtyTogether = 0;

    for (const cat of household.categories) {
      const savedPersonal = personalBudgetSource[cat] ?? 0;
      const parsedPersonal = parseNonNegativeCents(
        personalBudgetDrafts[cat] ?? "",
      );
      if (dirtyPersonalKeysRef.current.has(cat)) {
        if (parsedPersonal === null) {
          dirtyPersonal += 1;
          personalTotal += savedPersonal;
        } else {
          personalTotal += parsedPersonal;
          if (parsedPersonal !== savedPersonal) dirtyPersonal += 1;
        }
      } else {
        personalTotal += parsedPersonal ?? savedPersonal;
      }

      const savedTogether = togetherBudgetSource[cat] ?? 0;
      const parsedTogether = parseNonNegativeCents(
        togetherBudgetDrafts[cat] ?? "",
      );
      if (dirtyTogetherKeysRef.current.has(cat)) {
        if (parsedTogether === null) {
          dirtyTogether += 1;
          togetherTotal += savedTogether;
        } else {
          togetherTotal += parsedTogether;
          if (parsedTogether !== savedTogether) dirtyTogether += 1;
        }
      } else {
        togetherTotal += parsedTogether ?? savedTogether;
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
    for (const rawCap of Object.values(togetherBudgetSource)) {
      if (Number.isSafeInteger(rawCap) && rawCap > 0) {
        hhTotal += rawCap;
      }
    }

    return {
      activeDraftTotalCents:
        budgetScopeTab === "together" ? togetherTotal : personalTotal,
      dirtyPersonalCount: dirtyPersonal,
      dirtyTogetherCount: dirtyTogether,
      dirtyBudgetCount: dirtyPersonal + dirtyTogether,
      householdSavedTotalCents: hhTotal,
    };
  }, [
    household.categories,
    personalBudgetSource,
    togetherBudgetSource,
    personalBudgetDrafts,
    togetherBudgetDrafts,
    budgetScopeTab,
    members,
  ]);

  const memberInitials = useMemo(
    () => buildUniqueMemberInitials(members),
    [members],
  );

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
    const targetParsed = parseNonNegativeCents(goalTargetInput);
    if (targetParsed !== savingsGoal.targetCents) return true;
    const savedAuto = savingsGoal.savedOverrideCents === null;
    if (goalAutoTrack !== savedAuto) return true;
    if (!goalAutoTrack) {
      const overrideParsed = parseNonNegativeCents(goalSavedInput);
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

  async function handleRequestCloseSheet() {
    if (savingBudgetsRef.current || savingGoalRef.current) return;
    if (activeSheet === "recurring" && recurringEditorHeader) {
      recurringEditorHeader.onCancel();
      return;
    }
    if (activeSheet === "budgets" && dirtyBudgetCount > 0) {
      const confirmed = await confirmAction({
        title: "Discard budget changes?",
        message: `You have ${dirtyBudgetCount} unsaved budget ${dirtyBudgetCount === 1 ? "change" : "changes"}.`,
        confirmLabel: "Discard",
        cancelLabel: "Keep editing",
        destructive: true,
      });
      if (!confirmed || !mountedRef.current) return;
    } else if (activeSheet === "goal" && goalIsDirty) {
      const confirmed = await confirmAction({
        title: "Discard goal changes?",
        message: "Your changes to the yearly savings goal haven't been saved.",
        confirmLabel: "Discard",
        cancelLabel: "Keep editing",
        destructive: true,
      });
      if (!confirmed || !mountedRef.current) return;
    }
    closeSheet();
  }

  async function handleSaveAllBudgets() {
    if (!activeMember || savingBudgetsRef.current) return;
    setBudgetError(null);
    setBudgetSavedMsg(null);

    const updates: Array<{
      scope: BudgetScope;
      category: string;
      cents: number;
    }> = [];

    const scopeOrder: BudgetScope[] =
      budgetScopeTab === "together"
        ? ["together", "personal"]
        : ["personal", "together"];

    for (const scope of scopeOrder) {
      const drafts =
        scope === "together" ? togetherBudgetDrafts : personalBudgetDrafts;
      const source =
        scope === "together" ? togetherBudgetSource : personalBudgetSource;
      const dirtyKeys =
        scope === "together"
          ? dirtyTogetherKeysRef.current
          : dirtyPersonalKeysRef.current;

      for (const cat of household.categories) {
        if (!dirtyKeys.has(cat)) continue;
        const vis = getCategoryVisual(cat, household.categoryStyles);
        const raw = drafts[cat] ?? "";
        const parsed = parseNonNegativeCents(raw);
        if (parsed === null) {
          setBudgetScopeTab(scope);
          const scopeLabel =
            scope === "together" ? "Together" : activeMember.displayName;
          setBudgetError(
            `Enter 0 or a valid ${scopeLabel} amount for ${vis.label}.`,
          );
          return;
        }
        const saved = source[cat] ?? 0;
        if (parsed !== saved) {
          updates.push({ scope, category: cat, cents: parsed });
        }
      }
    }

    if (updates.length === 0) {
      dirtyPersonalKeysRef.current.clear();
      dirtyTogetherKeysRef.current.clear();
      return;
    }

    const memberId = activeMember.id;
    savingBudgetsRef.current = true;
    setSavingBudgets(true);
    let savedPersonalCount = 0;
    let savedTogetherCount = 0;

    try {
      // Save sequentially so each RPC merges cleanly on the latest JSONB state.
      for (const item of updates) {
        if (item.scope === "together") {
          await setSharedCategoryBudget(item.category, item.cents);
          dirtyTogetherKeysRef.current.delete(item.category);
          savedTogetherCount += 1;
          if (mountedRef.current) {
            const normalized = centsToDraft(item.cents);
            setTogetherBudgetDrafts((prev) => ({
              ...prev,
              [item.category]: normalized,
            }));
          }
        } else {
          await setCategoryBudget(memberId, item.category, item.cents);
          dirtyPersonalKeysRef.current.delete(item.category);
          savedPersonalCount += 1;
          if (mountedRef.current) {
            const normalized = centsToDraft(item.cents);
            setPersonalBudgetDrafts((prev) => ({
              ...prev,
              [item.category]: normalized,
            }));
          }
        }
      }

      if (!mountedRef.current) return;
      dirtyPersonalKeysRef.current.clear();
      dirtyTogetherKeysRef.current.clear();
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
      if (budgetToastTimerRef.current) {
        clearTimeout(budgetToastTimerRef.current);
      }
      const totalSaved = savedPersonalCount + savedTogetherCount;
      const summaryMsg =
        savedPersonalCount > 0 && savedTogetherCount > 0
          ? `Saved ${totalSaved} budgets across ${activeMember.displayName} and Together.`
          : savedTogetherCount > 0
            ? `Saved ${savedTogetherCount} Together budget${savedTogetherCount === 1 ? "" : "s"}.`
            : `Saved ${savedPersonalCount} personal budget${savedPersonalCount === 1 ? "" : "s"}.`;
      setBudgetSavedMsg(summaryMsg);
      budgetToastTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setBudgetSavedMsg(null);
      }, 2800);
    } catch (err) {
      if (!mountedRef.current) return;
      setBudgetError(
        err instanceof Error ? err.message : "Could not save monthly budgets.",
      );
    } finally {
      savingBudgetsRef.current = false;
      if (mountedRef.current) setSavingBudgets(false);
    }
  }

  async function handleSaveGoal() {
    if (savingGoalRef.current) return;
    setGoalError(null);
    setGoalSavedMsg(null);

    const targetCents = parseNonNegativeCents(goalTargetInput);
    if (targetCents === null || targetCents < MIN_GOAL_CENTS) {
      setGoalError(
        `Enter a yearly target of at least ${currencySymbol}1.00.`,
      );
      return;
    }

    let savedOverrideCents: number | null = null;
    if (!goalAutoTrack) {
      const parsedOverride = parseNonNegativeCents(goalSavedInput);
      if (parsedOverride === null) {
        setGoalError("Enter 0 or a valid saved amount.");
        return;
      }
      savedOverrideCents = parsedOverride;
    }

    const cleanName = goalNameInput.trim() || DEFAULT_YEARLY_SAVINGS_GOAL.name;
    savingGoalRef.current = true;
    setSavingGoal(true);
    try {
      await updateSavingsGoal({
        name: cleanName,
        targetCents,
        savedOverrideCents,
        scope: "all",
      });
      if (!mountedRef.current) return;
      setGoalNameInput(cleanName);
      setGoalTargetInput(centsToDraft(targetCents));
      setGoalSavedInput(
        savedOverrideCents !== null ? centsToDraft(savedOverrideCents) : "",
      );
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
      if (goalToastTimerRef.current) clearTimeout(goalToastTimerRef.current);
      setGoalSavedMsg("Saved yearly goal.");
      goalToastTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setGoalSavedMsg(null);
      }, 2800);
    } catch (err) {
      if (!mountedRef.current) return;
      setGoalError(
        err instanceof Error ? err.message : "Could not save yearly goal.",
      );
    } finally {
      savingGoalRef.current = false;
      if (mountedRef.current) setSavingGoal(false);
    }
  }

  async function executeSignOut() {
    if (signingOutRef.current) return;
    signingOutRef.current = true;
    setSigningOut(true);
    try {
      await signOut();
    } finally {
      signingOutRef.current = false;
      if (mountedRef.current) setSigningOut(false);
    }
  }

  async function handleSignOutPress() {
    if (signingOutRef.current) return;
    const count = queuedMutations.length;
    const noun = count === 1 ? "change" : "changes";
    const message =
      count > 0
        ? `You have ${count} unsynced ${noun}. ${count === 1 ? "It stays" : "They stay"} saved on this phone and will sync next time you sign in. Your Apple Pay Shortcut will also keep logging new taps while you're signed out.`
        : "You'll need to sign back in to view and sort your household budget. Your Apple Pay Shortcut will keep logging new taps to your private To Sort inbox in the background.";
    const confirmed = await confirmAction({
      title: "Sign out?",
      message,
      confirmLabel: "Sign Out",
      cancelLabel: "Cancel",
      destructive: true,
    });
    if (confirmed && mountedRef.current) {
      void executeSignOut();
    }
  }

  const currentVersionShort =
    runningOta?.version ?? (otaState.bundledVersion || APP_VERSION);

  const budgetsRowValue =
    householdSavedTotalCents > 0
      ? `${formatWholeOrExact(householdSavedTotalCents, household.currencyCode)}/mo`
      : "Not set";

  const isDemo = mode === "demo";
  const walletRowValue = isDemo
    ? "Demo mode"
    : walletConnection.verifiedLive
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
  const syncRowValue = isDemo
    ? "Demo mode"
    : queuedCount === 0
      ? "Synced"
      : syncingQueue
        ? `Syncing ${queuedCount}…`
        : `${queuedCount} waiting · Retry`;

  const personalAccent = activeMember
    ? getMemberSummaryColors(activeMember).color
    : COLORS.primary;
  const otherMembersPhrase =
    members.length > 2 ? "your household members" : "your partner";

  const planningRows: Array<IndexRowProps & { key: string }> = [
    ...(activeMember
      ? [
          {
            key: "setup",
            icon: "compass-outline" as IoniconsName,
            label: "Guided setup",
            onPress: openSetupWizard,
          },
          {
            key: "recurring",
            icon: "repeat-outline" as IoniconsName,
            label: "Income & bills",
            value: recurringSummaryLabel,
            onPress: () => openSimpleSheet("recurring"),
          },
          {
            key: "budgets",
            icon: "pie-chart-outline" as IoniconsName,
            label: "Monthly budgets",
            value: budgetsRowValue,
            onPress: () => openBudgetsSheet(),
          },
        ]
      : []),
    {
      key: "goal",
      icon: "flag-outline",
      label: "Yearly savings goal",
      value: formatWholeOrExact(savingsGoal.targetCents, household.currencyCode),
      onPress: openGoalSheet,
    },
  ];

  const ledgerRows: Array<IndexRowProps & { key: string }> = activeMember
    ? [
        {
          key: "categories",
          icon: "pricetags-outline",
          label: "Categories",
          value: String(household.categories.length),
          onPress: () => openSimpleSheet("categories"),
        },
        {
          key: "import-statement",
          icon: "document-text-outline",
          label: "Import bank statement",
          onPress: () => router.push("/import-statement" as Href),
        },
      ]
    : [];

  const appRows: Array<IndexRowProps & { key: string }> = [
    {
      key: "wallet",
      icon: "wallet-outline",
      label: "Apple Pay",
      value: walletRowValue,
      statusDotColor:
        !isDemo && walletConnection.verifiedLive
          ? COLORS.successMark
          : undefined,
      disabled: !activeMember,
      onPress: openWalletConnectModal,
    },
    {
      key: "updates",
      icon: "arrow-down-circle-outline",
      label: "App updates",
      value: updatesRowValue,
      valueTone: updatesValueAccent ? "accent" : "muted",
      onPress: () => openOtaModal(Platform.OS !== "web" && !otaPendingReload),
    },
    ...(otaPendingReload
      ? [
          {
            key: "reload-ota",
            icon: "refresh-outline" as IoniconsName,
            label: `Restart to apply v${otaPendingReload.version}`,
            labelTone: "accent" as const,
            showChevron: false,
            busy: otaReloading,
            onPress: () => void reloadOtaNow(),
          },
        ]
      : []),
    {
      key: "sync",
      icon: isDemo
        ? "cloud-outline"
        : queuedCount === 0
          ? "cloud-done-outline"
          : "cloud-upload-outline",
      label: "Sync",
      value: syncRowValue,
      valueTone:
        !isDemo && queuedCount > 0 && !syncingQueue ? "accent" : "muted",
      showChevron: false,
      busy: !isDemo && syncingQueue,
      onPress:
        !isDemo && queuedCount > 0 && !syncingQueue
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
          <Text style={styles.title} accessibilityRole="header">
            Settings
          </Text>
          {isDemo ? (
            <View style={styles.demoPill}>
              <Text style={styles.demoPillText}>Demo</Text>
            </View>
          ) : null}
        </View>

        {!isDemo ? (
          <>
            {activeMember ? (
              <View style={styles.group}>
                <View style={styles.profileRow}>
                  <View
                    style={[
                      styles.avatar,
                      { backgroundColor: personalAccent },
                    ]}
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                  >
                    <Text style={styles.avatarText}>
                      {memberInitials.get(activeMember.id) ?? "?"}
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
            ) : null}

            <View style={styles.section}>
              <Text style={styles.sectionHeader}>Household</Text>
              <View style={styles.group}>
                <View
                  style={styles.indexRow}
                  accessible
                  accessibilityLabel={`${household.name}, currency ${household.currencyCode}`}
                >
                  <Text style={styles.householdName} numberOfLines={1}>
                    {household.name}
                  </Text>
                  <Text style={styles.rowValue}>{household.currencyCode}</Text>
                </View>
                {members.map((member) => {
                  const isYou = activeMember?.id === member.id;
                  const memberColor = getMemberSummaryColors(member).color;
                  return (
                    <View key={member.id}>
                      <View style={styles.insetSeparator} />
                      <View
                        style={styles.memberRow}
                        accessible
                        accessibilityLabel={
                          isYou
                            ? `${member.displayName}, you`
                            : member.displayName
                        }
                      >
                        <View
                          style={[
                            styles.avatarSmall,
                            { backgroundColor: memberColor },
                          ]}
                          accessibilityElementsHidden
                          importantForAccessibility="no"
                        >
                          <Text style={styles.avatarSmallText}>
                            {memberInitials.get(member.id) ?? "?"}
                          </Text>
                        </View>
                        <Text style={styles.rowLabel} numberOfLines={1}>
                          {member.displayName}
                        </Text>
                        {isYou ? <Text style={styles.rowValue}>You</Text> : null}
                      </View>
                    </View>
                  );
                })}
              </View>
              <Text style={styles.footnote}>
                Your To Sort inbox is private. Personal history is view-only for{" "}
                {otherMembersPhrase}; Together is shared.
              </Text>
            </View>
          </>
        ) : (
          <View style={styles.section}>
            <Text style={styles.sectionHeader}>Profile</Text>
            <View
              style={styles.group}
              accessibilityRole="radiogroup"
              accessibilityLabel="Demo household profile"
            >
              {members.map((m, idx) => {
                const selected = activeMember?.id === m.id;
                const isLast = idx === members.length - 1;
                const memberColor = getMemberSummaryColors(m).color;
                return (
                  <View key={m.id}>
                    <Pressable
                      onPress={() => void setActiveMemberId(m.id)}
                      style={({ pressed }) => [
                        styles.memberRow,
                        pressed && styles.rowPressed,
                      ]}
                      accessibilityRole="radio"
                      aria-checked={selected}
                      accessibilityLabel={m.displayName}
                      accessibilityState={{ checked: selected }}
                    >
                      <View
                        style={[
                          styles.avatarSmall,
                          { backgroundColor: memberColor },
                        ]}
                        accessibilityElementsHidden
                        importantForAccessibility="no"
                      >
                        <Text style={styles.avatarSmallText}>
                          {memberInitials.get(m.id) ?? "?"}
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
                          accessibilityElementsHidden
                          importantForAccessibility="no"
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

        <View style={styles.section}>
          <Text style={styles.sectionHeader}>Planning</Text>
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
        </View>

        {ledgerRows.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionHeader}>Ledger</Text>
            <View style={styles.group}>
              {ledgerRows.map(({ key, ...rowProps }, idx) => (
                <View key={key}>
                  <IndexRow {...rowProps} />
                  {idx < ledgerRows.length - 1 ? (
                    <View style={styles.rowSeparator} />
                  ) : null}
                </View>
              ))}
            </View>
          </View>
        ) : null}

        <View style={styles.section}>
          <Text style={styles.sectionHeader}>App</Text>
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
        </View>

        {!isDemo ? (
          <View style={styles.group}>
            <Pressable
              onPress={() => void handleSignOutPress()}
              disabled={signingOut}
              style={({ pressed }) => [
                styles.signOutRow,
                pressed && !signingOut && styles.rowPressed,
                signingOut && styles.disabled,
              ]}
              accessibilityRole="button"
              accessibilityLabel={signingOut ? "Signing out" : "Sign out"}
              accessibilityState={{ disabled: signingOut, busy: signingOut }}
            >
              <Text style={styles.signOutText}>
                {signingOut ? "Signing out…" : "Sign Out"}
              </Text>
            </Pressable>
          </View>
        ) : null}

        <Text style={styles.versionFooter}>Version {currentVersionShort}</Text>
      </ScrollView>

      <Modal
        visible={activeSheet !== null}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => void handleRequestCloseSheet()}
      >
        {activeSheet !== null ? (
          <SafeAreaView
            style={styles.sheetRoot}
            edges={["top", "bottom"]}
            accessibilityViewIsModal
          >
            {activeSheet === "recurring" && recurringEditorHeader ? (
              <SheetHeader
                variant="grouped"
                showBorder={false}
                title={recurringEditorHeader.title}
                leftAction={{
                  label: "Cancel",
                  onPress: recurringEditorHeader.onCancel,
                  disabled: recurringEditorHeader.saving,
                  accessibilityLabel: "Cancel editing recurring item",
                }}
                rightAction={{
                  label: recurringEditorHeader.saving ? "Saving…" : "Save",
                  onPress: recurringEditorHeader.onSave,
                  busy: recurringEditorHeader.saving,
                  primary: true,
                  accessibilityLabel: "Save recurring item",
                }}
              />
            ) : showBudgetsSave ? (
              <SheetHeader
                variant="grouped"
                showBorder={false}
                title={SHEET_TITLES.budgets}
                leftAction={{
                  label: "Cancel",
                  onPress: () => void handleRequestCloseSheet(),
                  disabled: savingBudgets,
                  accessibilityLabel: "Cancel budget changes",
                }}
                rightAction={{
                  label: savingBudgets ? "Saving…" : "Save",
                  onPress: () => void handleSaveAllBudgets(),
                  busy: savingBudgets,
                  primary: true,
                  accessibilityLabel: "Save monthly budgets",
                }}
              />
            ) : showGoalSave ? (
              <SheetHeader
                variant="grouped"
                showBorder={false}
                title={SHEET_TITLES.goal}
                leftAction={{
                  label: "Cancel",
                  onPress: () => void handleRequestCloseSheet(),
                  disabled: savingGoal,
                  accessibilityLabel: "Cancel goal changes",
                }}
                rightAction={{
                  label: savingGoal ? "Saving…" : "Save",
                  onPress: () => void handleSaveGoal(),
                  busy: savingGoal,
                  primary: true,
                  accessibilityLabel: "Save yearly savings goal",
                }}
              />
            ) : (
              <SheetHeader
                variant="grouped"
                showBorder={false}
                title={SHEET_TITLES[activeSheet]}
                rightAction={{
                  label: "Done",
                  onPress: closeSheet,
                  primary: true,
                  accessibilityLabel: "Done",
                }}
              />
            )}

            <KeyboardAvoidingView
              style={styles.flexOne}
              behavior={Platform.OS === "ios" ? "padding" : undefined}
              keyboardVerticalOffset={Platform.OS === "ios" ? 16 : 0}
            >
              <ScrollView
                contentContainerStyle={styles.sheetBody}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="interactive"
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
                      }}
                    />

                    {budgetError ? (
                      <View
                        style={styles.errorBanner}
                        accessibilityRole="alert"
                      >
                        <Ionicons
                          name="alert-circle-outline"
                          size={16}
                          color={COLORS.danger}
                        />
                        <Text style={styles.errorText}>{budgetError}</Text>
                      </View>
                    ) : budgetSavedMsg ? (
                      <View
                        style={styles.statusBanner}
                        accessibilityRole="status"
                      >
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
                          const vis = getCategoryVisual(
                            cat,
                            household.categoryStyles,
                          );
                          const isLast = idx === household.categories.length - 1;
                          const rawVal = activeBudgetDrafts[cat] ?? "";
                          const savedCents = activeBudgetSource[cat] ?? 0;
                          const parsedVal = parseNonNegativeCents(rawVal);
                          const isTouched =
                            budgetScopeTab === "together"
                              ? dirtyTogetherKeysRef.current.has(cat)
                              : dirtyPersonalKeysRef.current.has(cat);
                          const isInvalid = parsedVal === null;
                          const isDirty =
                            isTouched &&
                            (isInvalid || parsedVal !== savedCents);

                          return (
                            <View key={cat}>
                              <View style={styles.budgetRow}>
                                <View
                                  style={[
                                    styles.catBadge,
                                    { backgroundColor: vis.bg },
                                  ]}
                                  accessibilityElementsHidden
                                  importantForAccessibility="no"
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
                                  <Text style={styles.moneyPrefix}>
                                    {currencySymbol}
                                  </Text>
                                  <TextInput
                                    value={rawVal}
                                    onChangeText={(text) => {
                                      if (budgetScopeTab === "together") {
                                        dirtyTogetherKeysRef.current.add(cat);
                                        setTogetherBudgetDrafts((prev) => ({
                                          ...prev,
                                          [cat]: text,
                                        }));
                                      } else {
                                        dirtyPersonalKeysRef.current.add(cat);
                                        setPersonalBudgetDrafts((prev) => ({
                                          ...prev,
                                          [cat]: text,
                                        }));
                                      }
                                      setBudgetError(null);
                                      setBudgetSavedMsg(null);
                                    }}
                                    editable={!savingBudgets}
                                    placeholder="0"
                                    placeholderTextColor={COLORS.inkMuted}
                                    keyboardType="decimal-pad"
                                    inputAccessoryViewID={
                                      Platform.OS === "ios"
                                        ? SETTINGS_NUMERIC_ACCESSORY_ID
                                        : undefined
                                    }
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
                              activeDraftTotalCents,
                              household.currencyCode,
                            )}
                            /mo
                          </Text>
                        </View>
                      </View>

                      {dirtyPersonalCount > 0 && dirtyTogetherCount > 0 ? (
                        <Text style={styles.footnote}>
                          Tap Save to update both {activeMember.displayName} and
                          Together budgets together.
                        </Text>
                      ) : null}

                      <Text style={styles.footnote}>
                        Categories left at {currencySymbol}0 turn red as soon as
                        anything is spent.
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
                    categoryStyles={household.categoryStyles}
                    currencyCode={household.currencyCode}
                    initialTab={recurringInitialTab}
                    onSave={saveRecurringItem}
                    onDelete={deleteRecurringItem}
                    onEditorHeaderChange={setRecurringEditorHeader}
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
                          editable={!savingGoal}
                          placeholder="Yearly Savings Goal"
                          placeholderTextColor={COLORS.inkMuted}
                          style={styles.formTextInput}
                          maxLength={60}
                          accessibilityLabel="Yearly savings goal name"
                        />
                      </View>
                      <View style={styles.insetSeparator} />
                      <View style={styles.formRow}>
                        <Text style={styles.formLabel}>
                          Yearly target ({household.currencyCode})
                        </Text>
                        <View style={styles.moneyWrap}>
                          <Text style={styles.moneyPrefix}>
                            {currencySymbol}
                          </Text>
                          <TextInput
                            value={goalTargetInput}
                            onChangeText={(t) => {
                              setGoalTargetInput(t);
                              setGoalError(null);
                              setGoalSavedMsg(null);
                            }}
                            editable={!savingGoal}
                            placeholder="12000"
                            placeholderTextColor={COLORS.inkMuted}
                            keyboardType="decimal-pad"
                            inputAccessoryViewID={
                              Platform.OS === "ios"
                                ? SETTINGS_NUMERIC_ACCESSORY_ID
                                : undefined
                            }
                            style={styles.moneyInput}
                            accessibilityLabel={`Yearly savings target in ${household.currencyCode}`}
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
                              <Text style={styles.moneyPrefix}>
                                {currencySymbol}
                              </Text>
                              <TextInput
                                value={goalSavedInput}
                                onChangeText={(t) => {
                                  setGoalSavedInput(t);
                                  setGoalError(null);
                                  setGoalSavedMsg(null);
                                }}
                                editable={!savingGoal}
                                placeholder="0"
                                placeholderTextColor={COLORS.inkMuted}
                                keyboardType="decimal-pad"
                                inputAccessoryViewID={
                                  Platform.OS === "ios"
                                    ? SETTINGS_NUMERIC_ACCESSORY_ID
                                    : undefined
                                }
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
                      <View
                        style={styles.errorBanner}
                        accessibilityRole="alert"
                      >
                        <Ionicons
                          name="alert-circle-outline"
                          size={16}
                          color={COLORS.danger}
                        />
                        <Text style={styles.errorText}>{goalError}</Text>
                      </View>
                    ) : goalSavedMsg ? (
                      <View
                        style={styles.statusBanner}
                        accessibilityRole="status"
                      >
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
              </ScrollView>
              {activeSheet === "budgets" || activeSheet === "goal" ? (
                <NumericKeyboardDoneBar nativeID={SETTINGS_NUMERIC_ACCESSORY_ID} />
              ) : null}
            </KeyboardAvoidingView>
          </SafeAreaView>
        ) : null}
      </Modal>
    </SafeAreaView>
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
  content: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: 48,
    gap: SPACING.xl,
    maxWidth: LAYOUT.pageMaxWidth,
    width: "100%",
    alignSelf: "center",
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-start",
    gap: 10,
    paddingHorizontal: SPACING.xs,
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
  sectionHeader: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "500",
    letterSpacing: 0.45,
    textTransform: "uppercase",
    color: COLORS.inkMuted,
    paddingHorizontal: SPACING.lg,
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
    fontSize: 15,
    fontWeight: "600",
    letterSpacing: 0.2,
  },
  profileMeta: {
    flex: 1,
    minWidth: 0,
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
  householdName: {
    flex: 1,
    minWidth: 0,
    fontSize: 16,
    fontWeight: "500",
    color: COLORS.ink,
    marginRight: SPACING.sm,
  },
  memberRow: {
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
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.2,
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
    minWidth: 0,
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
  disabled: {
    opacity: 0.42,
  },
  footnote: {
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.inkMuted,
    paddingHorizontal: SPACING.lg,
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
    marginTop: -SPACING.xs,
    fontVariant: ["tabular-nums"],
  },
  sheetRoot: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  sheetBody: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: 48,
    maxWidth: LAYOUT.pageMaxWidth,
    width: "100%",
    alignSelf: "center",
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
    minWidth: 0,
    minHeight: 44,
    fontSize: 16,
    color: COLORS.ink,
    textAlign: "right",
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
});
