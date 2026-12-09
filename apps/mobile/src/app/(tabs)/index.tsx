import {
  INCOME_CATEGORY,
  formatCents,
  type BudgetTransaction,
} from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import { useRouter, type Href } from "expo-router";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from "react";
import {
  ActivityIndicator,
  Animated,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { DonutChart, OTHER_SLICE_KEY } from "../../components/DonutChart";
import { Ionicons } from "../../components/Icon";
import { MonthStrip } from "../../components/MonthStrip";
import {
  AnimatedBar,
  AnimatedCurrencyText,
  PulsingDot,
  SlidingSegmentedControl,
  SpringPressable,
  useReducedMotion,
  type SegmentedOption,
} from "../../components/Motion";
import { RecentTransactionsCard } from "../../components/RecentTransactionsCard";
import {
  TransactionEditorModal,
  type EditorMode,
} from "../../components/TransactionEditorModal";
import { TransactionRow } from "../../components/TransactionRow";
import { YearlySavingsBreakdownModal } from "../../components/YearlySavingsBreakdownModal";
import { useBudget } from "../../context/BudgetContext";
import { formatCategoryLabel, getCategoryVisual } from "../../lib/categories";
import { getCurrentMonthKey, getLocalTodayIso } from "../../lib/id";
import { computeYearlySavingsGoalProgress } from "../../lib/savingsGoal";
import {
  TOGETHER_ACCENT,
  buildContinuousMonthRange,
  computeMonthOverMonthDelta,
  computeMonthlyCashflow,
  computeMonthlySummary,
  computeYearlyCashflow,
  formatCompactCents,
  formatMonthLabel,
  formatMonthShortLabel,
  getAvailableMonths,
  getMemberSummaryColors,
  isIncomeTransaction,
  matchesBudgetViewScope,
} from "../../lib/summary";
import {
  canChangeBudgetScope,
  canEditTransaction,
  groupTransactionsByDate,
  sortRecentTransactions,
  type DateTransactionSection,
} from "../../lib/transactions";
import {
  COLORS,
  LAYOUT,
  RADIUS,
  SHADOWS,
  SPACING,
  buildUniqueMemberLabels,
  getCurrencySymbol,
} from "../../theme";

interface DrawerDaySection extends DateTransactionSection {
  subtotalText: string;
}

function formatSignedNetSpend(cents: number, currencyCode: string): string {
  return cents < 0
    ? `+${formatCents(Math.abs(cents), currencyCode)}`
    : formatCents(cents, currencyCode);
}

export default function FinanceDashboardScreen() {
  const router = useRouter();
  const {
    mode,
    loading,
    refreshing,
    error,
    conflictNotice,
    clearConflictNotice,
    rejectedNotice,
    clearRejectedNotice,
    storageWarning,
    clearStorageWarning,
    categoryStyles,
    household,
    members,
    activeMember,
    transactions,
    recurringItems,
    myUnsortedCount,
    queuedMutations,
    syncingQueue,
    flushOfflineQueue,
    refresh,
    createManual,
    approveInbox,
    dismissInbox,
    editLogged,
    deleteTransaction,
    reopenTriageDeck,
    savingsGoal,
    openSetupWizard,
    walletConnection,
    openWalletConnectModal,
    simulateApplePayTap,
  } = useBudget();

  const { width: windowWidth } = useWindowDimensions();
  const donutSize = windowWidth > 0 && windowWidth < 385 ? 108 : 124;
  const donutStroke = donutSize < 120 ? 14 : 16;
  const reducedMotion = useReducedMotion();
  const scrollY = useRef(new Animated.Value(0)).current;
  const scrollViewRef = useRef<ComponentRef<typeof Animated.ScrollView> | null>(
    null,
  );
  const categoriesSectionYRef = useRef(0);
  const simulatingCardRef = useRef(false);
  const [showUnusedCategories, setShowUnusedCategories] = useState(false);
  const currencySymbol = useMemo(
    () => getCurrencySymbol(household.currencyCode),
    [household.currencyCode],
  );
  const todayIso = getLocalTodayIso();
  const currentMonth = getCurrentMonthKey();
  const [scope, setScope] = useState<string>("me");
  const [focusedSliceKey, setFocusedSliceKey] = useState<string | null>(null);
  const [focusSource, setFocusSource] = useState<"hero" | "donut" | null>(null);

  const memberLookup = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members],
  );

  // Ordered bucket pills: signed-in member (personal) first, partner(s) next, then Together.
  const orderedMembers = useMemo(() => {
    if (!activeMember) return members;
    return [
      activeMember,
      ...members.filter((m) => m.id !== activeMember.id),
    ];
  }, [members, activeMember]);

  const uniqueMemberLabels = useMemo(
    () => buildUniqueMemberLabels(orderedMembers),
    [orderedMembers],
  );

  const scopeOptions = useMemo<SegmentedOption[]>(
    () => [
      ...orderedMembers.map((m) => ({
        key: m.id,
        label: uniqueMemberLabels.get(m.id) ?? m.displayName,
      })),
      { key: "together", label: "Together" },
    ],
    [orderedMembers, uniqueMemberLabels],
  );

  const effectiveScopeKey = useMemo(() => {
    if (scope === "together") return "together";
    if (members.some((m) => m.id === scope)) return scope;
    return activeMember?.id ?? "together";
  }, [scope, members, activeMember?.id]);

  const scopedMember =
    effectiveScopeKey === "together"
      ? null
      : (memberLookup.get(effectiveScopeKey) ?? null);
  const isViewingOwnScope =
    scopedMember !== null &&
    activeMember !== null &&
    scopedMember.id === activeMember.id;
  const isViewingPartner =
    scopedMember !== null &&
    activeMember !== null &&
    scopedMember.id !== activeMember.id;
  const scopeLabel =
    effectiveScopeKey === "together"
      ? "Together"
      : scopedMember
        ? (uniqueMemberLabels.get(scopedMember.id) ?? scopedMember.displayName)
        : activeMember
          ? (uniqueMemberLabels.get(activeMember.id) ?? activeMember.displayName)
          : "Personal";
  const scopeAccent =
    effectiveScopeKey === "together"
      ? TOGETHER_ACCENT
      : scopedMember
        ? getMemberSummaryColors(scopedMember)
        : null;

  // Strictly months containing at least one logged entry for this scope (so an empty current month shows no data dot).
  const loggedDataMonths = useMemo(() => {
    const set = new Set<string>();
    for (const t of transactions) {
      if (
        t.status === "logged" &&
        t.txDate.length >= 7 &&
        matchesBudgetViewScope(t, effectiveScopeKey)
      ) {
        set.add(t.txDate.slice(0, 7));
      }
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [transactions, effectiveScopeKey]);

  const monthRange = useMemo(
    () => buildContinuousMonthRange(loggedDataMonths, currentMonth),
    [loggedDataMonths, currentMonth],
  );
  const months = monthRange.monthsDesc;

  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [yearlyModalOpen, setYearlyModalOpen] = useState(false);
  const [drawerCategory, setDrawerCategory] = useState<string | null>(null); // "ALL" or category key
  const [drawerQuery, setDrawerQuery] = useState("");
  const [editorVisible, setEditorVisible] = useState(false);
  const [editorMode, setEditorMode] = useState<EditorMode>("create");
  const [selectedTx, setSelectedTx] = useState<BudgetTransaction | null>(null);

  const [toast, setToast] = useState<{ text: string; tone: "ok" | "err" } | null>(
    null,
  );
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const drawerCategoryRef = useRef<string | null>(drawerCategory);
  drawerCategoryRef.current = drawerCategory;
  const drawerQueryRef = useRef(drawerQuery);
  drawerQueryRef.current = drawerQuery;
  const deferredDrawerQuery = useDeferredValue(drawerQuery);
  const returnDrawerRef = useRef<{ category: string; query: string } | null>(
    null,
  );
  const reopenDrawerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const pendingDrawerActionRef = useRef<{
    mode: EditorMode;
    tx: BudgetTransaction | null;
  } | null>(null);
  const drawerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingYearlyActionRef = useRef<(() => void) | null>(null);
  const yearlyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const allHouseholdYearsDesc = useMemo(() => {
    const monthsAll = getAvailableMonths(transactions, currentMonth);
    return buildContinuousMonthRange(monthsAll, currentMonth).yearsDesc;
  }, [transactions, currentMonth]);

  useEffect(() => {
    setEditorVisible(false);
    setSelectedTx(null);
    setDrawerCategory(null);
    setYearlyModalOpen(false);
    setFocusedSliceKey(null);
    setShowUnusedCategories(false);
    setScope(activeMember?.id ?? "together");
    pendingDrawerActionRef.current = null;
    returnDrawerRef.current = null;
    pendingYearlyActionRef.current = null;
  }, [activeMember?.id]);

  useEffect(() => {
    setFocusedSliceKey(null);
  }, [selectedMonth, scope]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (drawerTimerRef.current) clearTimeout(drawerTimerRef.current);
      if (reopenDrawerTimerRef.current) {
        clearTimeout(reopenDrawerTimerRef.current);
      }
      if (yearlyTimerRef.current) clearTimeout(yearlyTimerRef.current);
    };
  }, []);

  function flushPendingYearlyAction() {
    if (yearlyTimerRef.current) {
      clearTimeout(yearlyTimerRef.current);
      yearlyTimerRef.current = null;
    }
    const fn = pendingYearlyActionRef.current;
    if (!fn) return;
    pendingYearlyActionRef.current = null;
    fn();
  }

  function transitionFromYearlyModal(action: () => void) {
    if (Platform.OS === "ios") {
      pendingYearlyActionRef.current = action;
      setYearlyModalOpen(false);
      if (yearlyTimerRef.current) clearTimeout(yearlyTimerRef.current);
      yearlyTimerRef.current = setTimeout(flushPendingYearlyAction, 320);
    } else {
      setYearlyModalOpen(false);
      action();
    }
  }

  function flushPendingDrawerAction() {
    if (drawerTimerRef.current) {
      clearTimeout(drawerTimerRef.current);
      drawerTimerRef.current = null;
    }
    const action = pendingDrawerActionRef.current;
    if (!action) return;
    pendingDrawerActionRef.current = null;
    setSelectedTx(action.tx);
    setEditorMode(action.mode);
    setEditorVisible(true);
  }

  const restoreDrawerAfterEditor = useCallback(() => {
    if (reopenDrawerTimerRef.current) {
      clearTimeout(reopenDrawerTimerRef.current);
      reopenDrawerTimerRef.current = null;
    }
    const saved = returnDrawerRef.current;
    if (!saved) return;
    returnDrawerRef.current = null;
    setDrawerQuery(saved.query);
    setDrawerCategory(saved.category);
  }, []);

  const transitionDrawerToEditor = useCallback(
    (nextMode: EditorMode, tx: BudgetTransaction | null) => {
      if (drawerCategoryRef.current) {
        returnDrawerRef.current = {
          category: drawerCategoryRef.current,
          query: drawerQueryRef.current,
        };
      }
      if (Platform.OS === "ios") {
        pendingDrawerActionRef.current = { mode: nextMode, tx };
        setDrawerCategory(null);
        if (drawerTimerRef.current) clearTimeout(drawerTimerRef.current);
        drawerTimerRef.current = setTimeout(flushPendingDrawerAction, 320);
      } else {
        setDrawerCategory(null);
        setSelectedTx(tx);
        setEditorMode(nextMode);
        setEditorVisible(true);
      }
    },
    [],
  );

  function showToast(text: string, tone: "ok" | "err" = "ok") {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ text, tone });
    toastTimerRef.current = setTimeout(() => setToast(null), 3000);
  }

  const effectiveMonth = months.includes(selectedMonth)
    ? selectedMonth
    : currentMonth;
  const monthIdx = Math.max(0, months.indexOf(effectiveMonth));
  const prevMonthKey = months[monthIdx + 1] ?? null;

  const summary = useMemo(
    () =>
      computeMonthlySummary(transactions, members, effectiveMonth, {
        categories: household.categories,
        scopeKey: effectiveScopeKey,
        sharedCategoryBudgets: household.sharedCategoryBudgets,
      }),
    [
      transactions,
      members,
      effectiveMonth,
      household.categories,
      household.sharedCategoryBudgets,
      effectiveScopeKey,
    ],
  );

  const prevSummary = useMemo(
    () =>
      prevMonthKey
        ? computeMonthlySummary(transactions, members, prevMonthKey, {
            categories: household.categories,
            scopeKey: effectiveScopeKey,
            sharedCategoryBudgets: household.sharedCategoryBudgets,
          })
        : null,
    [
      transactions,
      members,
      prevMonthKey,
      household.categories,
      household.sharedCategoryBudgets,
      effectiveScopeKey,
    ],
  );

  const monthlyCashflow = useMemo(
    () =>
      computeMonthlyCashflow(
        transactions,
        recurringItems,
        effectiveMonth,
        effectiveScopeKey,
      ),
    [transactions, recurringItems, effectiveMonth, effectiveScopeKey],
  );

  const hasRecurringBaseline =
    monthlyCashflow.activeIncomeCount > 0 ||
    monthlyCashflow.activeExpenseCount > 0 ||
    monthlyCashflow.extraIncomeCount > 0;

  const momDelta = useMemo(
    () =>
      prevSummary
        ? computeMonthOverMonthDelta(summary.totalCents, prevSummary.totalCents)
        : null,
    [summary.totalCents, prevSummary],
  );

  const momDisplay = useMemo(() => {
    if (!momDelta || !prevMonthKey) return null;
    const prevShort = formatMonthShortLabel(prevMonthKey);
    const prevFull = formatMonthLabel(prevMonthKey);
    if (momDelta.direction === "flat") {
      return {
        text: `Same spend vs ${prevShort}`,
        a11y: `Spending unchanged compared to ${prevFull}`,
      };
    }
    const absPct = Math.abs(momDelta.percentChange);
    if (momDelta.direction === "up") {
      const pctLabel = absPct > 999 ? "> +999%" : `+${absPct}%`;
      return {
        text: `${pctLabel} spend vs ${prevShort}`,
        a11y: `Spending up ${absPct > 999 ? "more than 999" : absPct} percent compared to ${prevFull}`,
      };
    }
    const pctLabel = absPct > 999 ? "< −999%" : `−${absPct}%`;
    return {
      text: `${pctLabel} spend vs ${prevShort}`,
      a11y: `Spending down ${absPct > 999 ? "more than 999" : absPct} percent compared to ${prevFull}`,
    };
  }, [momDelta, prevMonthKey]);

  const extraIncomeCount = monthlyCashflow.extraIncomeCount;
  const spendCountLabel = `${summary.transactionCount} expense${summary.transactionCount === 1 ? "" : "s"}${extraIncomeCount > 0 ? ` · ${extraIncomeCount} income` : ""}`;

  // Sort donut slices descending by value so the top 4 legend rows always highlight highest spend.
  const donutSlices = useMemo(
    () =>
      summary.byCategory
        .filter((r) => r.totalCents > 0)
        .sort(
          (a, b) =>
            b.totalCents - a.totalCents || a.category.localeCompare(b.category),
        )
        .map((row) => {
          const vis = getCategoryVisual(row.category, categoryStyles);
          return {
            key: row.category,
            label: vis.label,
            shortLabel: vis.shortLabel,
            valueCents: row.totalCents,
            percent: row.percent,
            color: vis.color,
            darkColor: vis.darkColor,
          };
        }),
    [summary.byCategory, categoryStyles],
  );

  const topLegend = donutSlices.slice(0, 4);
  const extraSliceCount = Math.max(0, donutSlices.length - topLegend.length);
  const focusedSlice = useMemo(() => {
    if (!focusedSliceKey) return null;
    if (focusedSliceKey === OTHER_SLICE_KEY && donutSlices.length > 8) {
      const rest = donutSlices.slice(7);
      const valueCents = rest.reduce((s, r) => s + r.valueCents, 0);
      const total = donutSlices.reduce((s, r) => s + r.valueCents, 0);
      return {
        key: OTHER_SLICE_KEY,
        label: `Other (${rest.length})`,
        shortLabel: "Other",
        valueCents,
        percent: total > 0 ? Math.round((valueCents / total) * 100) : 0,
        color: COLORS.inkSubtle,
        darkColor: COLORS.inkSubtle,
      };
    }
    return donutSlices.find((s) => s.key === focusedSliceKey) ?? null;
  }, [donutSlices, focusedSliceKey]);
  const focusedCategoryRow = useMemo(
    () =>
      focusedSlice && focusedSlice.key !== OTHER_SLICE_KEY
        ? (summary.byCategory.find((r) => r.category === focusedSlice.key) ?? null)
        : null,
    [focusedSlice, summary.byCategory],
  );
  const handleToggleSliceFocus = useCallback(
    (sliceKey: string, source: "hero" | "donut") => {
      void Haptics.selectionAsync().catch(() => undefined);
      setFocusedSliceKey((prev) => {
        if (prev === sliceKey) {
          setFocusSource(null);
          return null;
        }
        setFocusSource(source);
        return sliceKey;
      });
    },
    [],
  );
  const handleClearSliceFocus = useCallback(() => {
    setFocusedSliceKey(null);
    setFocusSource(null);
  }, []);
  const positiveSpendSum = useMemo(
    () => donutSlices.reduce((sum, s) => sum + s.valueCents, 0),
    [donutSlices],
  );

  const effectiveYear = Number(effectiveMonth.slice(0, 4));
  const effectiveMonthNum = Number(effectiveMonth.slice(5, 7));

  const yearlyCashflow = useMemo(
    () =>
      computeYearlyCashflow(
        transactions,
        recurringItems,
        effectiveYear,
        effectiveMonthNum,
        "all",
      ),
    [transactions, recurringItems, effectiveYear, effectiveMonthNum],
  );

  const goalProgress = useMemo(
    () =>
      computeYearlySavingsGoalProgress(
        savingsGoal,
        yearlyCashflow.ytdNetSavingsCents,
        {
          year: effectiveYear,
          throughMonth: effectiveMonthNum,
          hasIncomeConfigured: yearlyCashflow.hasIncomeConfigured,
        },
      ),
    [
      savingsGoal,
      yearlyCashflow.ytdNetSavingsCents,
      yearlyCashflow.hasIncomeConfigured,
      effectiveYear,
      effectiveMonthNum,
    ],
  );

  // Render categories strictly in the household's configured custom order,
  // collapsing completely idle rows behind a quiet toggle whenever active rows exist.
  const orderedCategories = summary.byCategory;
  const activeCategories = useMemo(
    () =>
      orderedCategories.filter(
        (row) => !(row.totalCents === 0 && row.budgetCents === 0 && row.count === 0),
      ),
    [orderedCategories],
  );
  const hiddenIdleCount =
    activeCategories.length > 0
      ? orderedCategories.length - activeCategories.length
      : 0;
  const visibleCategories =
    showUnusedCategories || activeCategories.length === 0
      ? orderedCategories
      : activeCategories;

  // Logged transactions for the active scope (Personal for Andrew/Annie, or shared Together).
  const scopedMonthLogged = useMemo(
    () =>
      sortRecentTransactions(
        transactions.filter(
          (t) =>
            t.status === "logged" &&
            t.txDate.startsWith(effectiveMonth) &&
            matchesBudgetViewScope(t, effectiveScopeKey),
        ),
      ),
    [transactions, effectiveMonth, effectiveScopeKey],
  );

  const drawerItems = useMemo(() => {
    if (!drawerCategory) return [];
    const q = deferredDrawerQuery.trim().toLowerCase();
    return scopedMonthLogged.filter((tx) => {
      if (drawerCategory === INCOME_CATEGORY) {
        if (!isIncomeTransaction(tx)) return false;
      } else if (drawerCategory !== "ALL") {
        const cat = tx.categoryType?.trim() || "UNCATEGORISED";
        if (cat !== drawerCategory) return false;
      }
      if (q.length > 0) {
        return (
          tx.description.toLowerCase().includes(q) ||
          (tx.categoryType ?? "").toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [drawerCategory, deferredDrawerQuery, scopedMonthLogged]);

  const drawerDaySections = useMemo<DrawerDaySection[]>(() => {
    const groups = groupTransactionsByDate(drawerItems, todayIso);
    return groups.map((group) => {
      let expenseNetCents = 0;
      let expenseCount = 0;
      let incomeCents = 0;
      let incomeCount = 0;
      for (const tx of group.data) {
        if (isIncomeTransaction(tx)) {
          incomeCents += Math.abs(tx.amountCents);
          incomeCount += 1;
        } else {
          expenseNetCents += tx.amountCents;
          expenseCount += 1;
        }
      }
      let subtotalText: string;
      if (incomeCount > 0 && expenseCount > 0) {
        subtotalText = `Spend ${formatSignedNetSpend(expenseNetCents, household.currencyCode)} · +${formatCents(incomeCents, household.currencyCode)} income`;
      } else if (incomeCount > 0) {
        subtotalText = `+${formatCents(incomeCents, household.currencyCode)} income`;
      } else {
        subtotalText = formatSignedNetSpend(expenseNetCents, household.currencyCode);
      }
      return { ...group, subtotalText };
    });
  }, [drawerItems, todayIso, household.currencyCode]);

  const activeDrawerCategoryRow = useMemo(() => {
    if (
      !drawerCategory ||
      drawerCategory === "ALL" ||
      drawerCategory === INCOME_CATEGORY
    ) {
      return null;
    }
    return (
      summary.byCategory.find((row) => row.category === drawerCategory) ?? null
    );
  }, [drawerCategory, summary.byCategory]);

  const drawerSubtitle = useMemo(() => {
    const base = `${formatMonthLabel(effectiveMonth)} · ${scopeLabel}${isViewingPartner ? " (view only)" : ""}`;
    if (drawerCategory === INCOME_CATEGORY) {
      return `+${formatCents(monthlyCashflow.extraIncomeCents, household.currencyCode)} · ${base}`;
    }
    if (activeDrawerCategoryRow) {
      const amtStr = formatSignedNetSpend(
        activeDrawerCategoryRow.totalCents,
        household.currencyCode,
      );
      const capStr =
        activeDrawerCategoryRow.budgetCents > 0
          ? ` of ${formatCompactCents(activeDrawerCategoryRow.budgetCents)}`
          : "";
      return `${amtStr}${capStr} · ${base}`;
    }
    return base;
  }, [
    activeDrawerCategoryRow,
    drawerCategory,
    effectiveMonth,
    household.currencyCode,
    isViewingPartner,
    monthlyCashflow.extraIncomeCents,
    scopeLabel,
  ]);

  const openQuickAdd = useCallback(() => {
    returnDrawerRef.current = null;
    setSelectedTx(null);
    setEditorMode("create");
    setEditorVisible(true);
  }, []);

  const openEdit = useCallback((tx: BudgetTransaction) => {
    returnDrawerRef.current = null;
    setSelectedTx(tx);
    setEditorMode("edit");
    setEditorVisible(true);
  }, []);

  const openAllDrawer = useCallback(() => {
    setDrawerQuery("");
    setDrawerCategory("ALL");
  }, []);

  const handleDrawerSort = useCallback(
    (tx: BudgetTransaction) => transitionDrawerToEditor("approve", tx),
    [transitionDrawerToEditor],
  );

  const handleDrawerEdit = useCallback(
    (tx: BudgetTransaction) => transitionDrawerToEditor("edit", tx),
    [transitionDrawerToEditor],
  );

  const renderDrawerSectionHeader = useCallback(
    ({ section }: { section: DrawerDaySection }) => (
      <View style={styles.dayHeader}>
        <Text style={styles.dayTitle}>{section.title}</Text>
        <Text style={styles.dayTotal} numberOfLines={1}>
          {section.subtotalText}
        </Text>
      </View>
    ),
    [],
  );

  const renderDrawerItem = useCallback(
    ({
      item,
      index,
      section,
    }: {
      item: BudgetTransaction;
      index: number;
      section: DrawerDaySection;
    }) => {
      const payer =
        effectiveScopeKey === "together"
          ? memberLookup.get(item.memberId)
          : undefined;
      const payerLabel = payer
        ? (uniqueMemberLabels.get(payer.id) ?? payer.displayName)
        : null;
      return (
        <TransactionRow
          item={item}
          currencyCode={household.currencyCode}
          categoryStyles={categoryStyles}
          todayIso={todayIso}
          payerName={payerLabel}
          payerColor={payer ? getMemberSummaryColors(payer).color : null}
          onSort={handleDrawerSort}
          onEdit={handleDrawerEdit}
          grouped
          isFirst={index === 0}
          isLast={index === section.data.length - 1}
        />
      );
    },
    [
      categoryStyles,
      effectiveScopeKey,
      handleDrawerEdit,
      handleDrawerSort,
      household.currencyCode,
      memberLookup,
      todayIso,
      uniqueMemberLabels,
    ],
  );

  async function handleSimulateCard() {
    if (!simulateApplePayTap || simulatingCardRef.current) return;
    simulatingCardRef.current = true;
    try {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
        () => undefined,
      );
      await simulateApplePayTap();
      reopenTriageDeck();
    } finally {
      simulatingCardRef.current = false;
    }
  }

  const hasBudget = summary.totalBudgetCents > 0;
  const isOver = hasBudget && summary.leftToSpendCents < 0;
  const rawBudgetPct = hasBudget
    ? Math.max(
        0,
        Math.round((summary.totalCents / summary.totalBudgetCents) * 100),
      )
    : 0;
  const budgetUsedPct = hasBudget
    ? Math.min(100, Math.max(summary.totalCents > 0 ? 4 : 0, rawBudgetPct))
    : positiveSpendSum > 0
      ? 100
      : 0;
  const heroCents = hasBudget ? summary.leftToSpendCents : summary.totalCents;
  const heroIsCredit = !hasBudget && summary.totalCents < 0;
  const heroPrefix = isOver ? "−" : heroIsCredit ? "+" : "";
  const heroCentsAbs = Math.abs(heroCents);
  const compactHeroLabel = `${heroPrefix}${formatCompactCents(heroCentsAbs)}`;

  const {
    demoTagOpacity,
    headerChipOpacity,
    headerChipTranslateY,
    heroScale,
    heroTranslateY,
    heroOpacity,
  } = useMemo(
    () => ({
      demoTagOpacity: scrollY.interpolate({
        inputRange: [60, 110],
        outputRange: [1, 0],
        extrapolate: "clamp",
      }),
      headerChipOpacity: scrollY.interpolate({
        inputRange: [80, 140],
        outputRange: [0, 1],
        extrapolate: "clamp",
      }),
      headerChipTranslateY: scrollY.interpolate({
        inputRange: [80, 140],
        outputRange: [6, 0],
        extrapolate: "clamp",
      }),
      heroScale: scrollY.interpolate({
        inputRange: [0, 140],
        outputRange: [1, 0.975],
        extrapolate: "clamp",
      }),
      heroTranslateY: scrollY.interpolate({
        inputRange: [0, 140],
        outputRange: [0, -6],
        extrapolate: "clamp",
      }),
      heroOpacity: scrollY.interpolate({
        inputRange: [0, 140],
        outputRange: [1, 0.94],
        extrapolate: "clamp",
      }),
    }),
    [scrollY],
  );
  const handleScroll = useMemo(
    () =>
      Animated.event(
        [{ nativeEvent: { contentOffset: { y: scrollY } } }],
        { useNativeDriver: true },
      ),
    [scrollY],
  );

  const goalFillFraction =
    Math.min(
      Math.max(goalProgress.barPercent, goalProgress.savedCents > 0 ? 3 : 0),
      100,
    ) / 100;

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      {/* Native iOS Large Title Navigation Header */}
      <View style={styles.topHeader}>
        <View style={styles.identityInline}>
          <Text style={styles.title} accessibilityRole="header" numberOfLines={1}>
            {scopeLabel}
          </Text>
          <View style={styles.headerBadgeSlot} pointerEvents="none">
            {mode === "demo" ? (
              <Animated.View
                style={[styles.demoTag, { opacity: demoTagOpacity }]}
              >
                <Text style={styles.demoTagText}>Demo</Text>
              </Animated.View>
            ) : null}
            <Animated.View
              style={[
                styles.headerChip,
                mode === "demo" && styles.headerChipOverlay,
                isOver && styles.headerChipOver,
                {
                  opacity: headerChipOpacity,
                  transform: reducedMotion
                    ? []
                    : [{ translateY: headerChipTranslateY }],
                },
              ]}
            >
              <Text style={styles.headerChipText} numberOfLines={1}>
                {compactHeroLabel}
              </Text>
            </Animated.View>
          </View>
        </View>

        <View style={styles.headerActions}>
          {!isViewingPartner ? (
            <SpringPressable
              onPress={openQuickAdd}
              hitSlop={4}
              scaleTo={0.91}
              haptic="light"
              contentStyle={styles.addCircleBtn}
              accessibilityRole="button"
              accessibilityLabel="Add transaction"
            >
              <Ionicons
                name="add"
                size={22}
                color={COLORS.white}
                importantForAccessibility="no"
              />
            </SpringPressable>
          ) : null}
        </View>
      </View>

      {toast ? (
        <View
          style={[
            styles.toast,
            toast.tone === "err" ? styles.toastErr : styles.toastOk,
          ]}
          accessibilityRole="alert"
        >
          <Ionicons
            name={toast.tone === "err" ? "alert-circle" : "checkmark-circle"}
            size={14}
            color={toast.tone === "err" ? COLORS.danger : COLORS.primary}
          />
          <Text
            style={[
              styles.toastText,
              toast.tone === "err" ? styles.toastTextErr : styles.toastTextOk,
            ]}
            numberOfLines={1}
          >
            {toast.text}
          </Text>
        </View>
      ) : null}

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      ) : (
        <Animated.ScrollView
          ref={scrollViewRef}
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          onScroll={handleScroll}
          scrollEventThrottle={16}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void refresh()}
              tintColor={COLORS.primary}
            />
          }
        >
          {conflictNotice ? (
            <Pressable
              onPress={clearConflictNotice}
              style={({ pressed }) => [
                styles.warnBanner,
                pressed && styles.pressedOpacity,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`${conflictNotice}. Tap to dismiss.`}
            >
              <Ionicons
                name="alert-circle"
                size={15}
                color={COLORS.warning}
                importantForAccessibility="no"
              />
              <Text style={styles.warnText}>{conflictNotice}</Text>
              <Ionicons
                name="close"
                size={14}
                color={COLORS.warning}
                importantForAccessibility="no"
              />
            </Pressable>
          ) : null}

          {rejectedNotice ? (
            <Pressable
              onPress={clearRejectedNotice}
              style={({ pressed }) => [
                styles.errBanner,
                pressed && styles.pressedOpacity,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`${rejectedNotice}. Tap to dismiss.`}
            >
              <Ionicons
                name="alert-circle"
                size={15}
                color={COLORS.danger}
                importantForAccessibility="no"
              />
              <Text style={styles.errText}>{rejectedNotice}</Text>
              <Ionicons
                name="close"
                size={14}
                color={COLORS.danger}
                importantForAccessibility="no"
              />
            </Pressable>
          ) : null}

          {storageWarning ? (
            <Pressable
              onPress={clearStorageWarning}
              style={({ pressed }) => [
                styles.warnBanner,
                pressed && styles.pressedOpacity,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`${storageWarning}. Tap to dismiss.`}
            >
              <Ionicons
                name="warning-outline"
                size={15}
                color={COLORS.warning}
                importantForAccessibility="no"
              />
              <Text style={styles.warnText}>{storageWarning}</Text>
              <Ionicons
                name="close"
                size={14}
                color={COLORS.warning}
                importantForAccessibility="no"
              />
            </Pressable>
          ) : null}

          {queuedMutations.length > 0 ? (() => {
            const hasDeferred = queuedMutations.some((q) => q.attempts > 0);
            const activelySyncing = syncingQueue || !hasDeferred;
            const n = queuedMutations.length;
            return activelySyncing ? (
              <View style={styles.infoBanner}>
                <Ionicons
                  name="sync-outline"
                  size={14}
                  color={COLORS.info}
                />
                <Text style={styles.infoText}>
                  Syncing {n} update{n === 1 ? "" : "s"} in background…
                </Text>
              </View>
            ) : (
              <Pressable
                onPress={() => void flushOfflineQueue()}
                style={styles.infoBanner}
                accessibilityRole="button"
                accessibilityLabel={`Retry syncing ${n} queued updates`}
              >
                <Ionicons
                  name="cloud-offline-outline"
                  size={14}
                  color={COLORS.info}
                />
                <Text style={styles.infoText}>
                  {n} update{n === 1 ? "" : "s"} queued offline — tap to retry
                </Text>
              </Pressable>
            );
          })() : null}

          {error ? (
            <Pressable
              onPress={() => void refresh()}
              disabled={refreshing}
              style={({ pressed }) => [
                styles.errBanner,
                pressed && styles.pressedOpacity,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Could not load household updates. Tap to retry."
              accessibilityState={{ disabled: refreshing, busy: refreshing }}
            >
              <Ionicons
                name="alert-circle-outline"
                size={15}
                color={COLORS.danger}
              />
              <Text style={styles.errText}>
                Couldn&apos;t refresh data right now.
              </Text>
              <Text style={styles.errRetry}>
                {refreshing ? "Retrying…" : "Retry"}
              </Text>
            </Pressable>
          ) : null}

          {/* Historical Month & Year Selector (earliest data through this month) */}
          <MonthStrip
            months={months}
            dataMonths={loggedDataMonths}
            currentMonth={currentMonth}
            selectedMonth={effectiveMonth}
            onSelect={setSelectedMonth}
            horizontalPadding={0}
          />

          {/* Bucket switcher: Andrew (Personal) | Annie (Personal) | Together */}
          <SlidingSegmentedControl
            options={scopeOptions}
            selectedKey={effectiveScopeKey}
            onSelect={setScope}
          />

          {/* 1. OBSIDIAN HERO BALANCE SLAB */}
          <Animated.View
            style={[
              styles.obsidianShadowWrap,
              !reducedMotion && {
                opacity: heroOpacity,
                transform: [
                  { translateY: heroTranslateY },
                  { scale: heroScale },
                ],
              },
            ]}
          >
            <View style={styles.balanceCard}>
              <View
                style={[
                  styles.heroTopAccent,
                  {
                    backgroundColor: scopeAccent
                      ? scopeAccent.color
                      : COLORS.obsidianRimTop,
                  },
                ]}
              />
              <View style={styles.balanceBody}>
                <View style={styles.balanceTopRow}>
                  <View style={styles.balanceLabelRow}>
                    {scopeAccent ? (
                      <View
                        style={[
                          styles.scopeHeroDot,
                          { backgroundColor: scopeAccent.color },
                        ]}
                      />
                    ) : null}
                    <Text style={styles.balanceLabel} numberOfLines={1}>
                      {hasBudget
                        ? isOver
                          ? `${scopeLabel} · Over Budget`
                          : `${scopeLabel} · Left`
                        : `${scopeLabel} Spend`}
                    </Text>
                  </View>
                  {isViewingPartner ? (
                    <Text style={styles.viewOnlyHeroTag}>View only</Text>
                  ) : effectiveScopeKey === "together" ? (
                    <Text style={styles.sharedHeroTag}>Shared</Text>
                  ) : null}
                </View>

                <AnimatedCurrencyText
                  cents={heroCentsAbs}
                  currencyCode={household.currencyCode}
                  prefix={heroPrefix}
                  style={[
                    styles.balanceValue,
                    isOver && styles.balanceOverValue,
                    heroIsCredit && styles.balanceCreditValue,
                  ]}
                  centsStyle={[
                    styles.balanceCents,
                    isOver && styles.balanceOverCents,
                    heroIsCredit && styles.balanceCreditValue,
                    (isOver || heroIsCredit) && styles.balanceCentsSoft,
                  ]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.72}
                />

                <View style={styles.balanceMetaRow}>
                  {momDelta && momDisplay ? (
                    <View
                      accessible
                      accessibilityLabel={momDisplay.a11y}
                      style={[
                        styles.momPill,
                        momDelta.direction === "down"
                          ? styles.momPillDown
                          : momDelta.direction === "up"
                            ? styles.momPillUp
                            : styles.momPillFlat,
                      ]}
                    >
                      <Ionicons
                        name={
                          momDelta.direction === "down"
                            ? "trending-down"
                            : momDelta.direction === "up"
                              ? "trending-up"
                              : "remove"
                        }
                        size={12}
                        color={
                          momDelta.direction === "down"
                            ? COLORS.obsidianSuccess
                            : momDelta.direction === "up"
                              ? COLORS.obsidianDanger
                              : COLORS.obsidianInkSecondary
                        }
                        importantForAccessibility="no"
                      />
                      <Text
                        style={[
                          styles.momText,
                          momDelta.direction === "down"
                            ? styles.momDown
                            : momDelta.direction === "up"
                              ? styles.momUp
                              : styles.momFlat,
                        ]}
                        numberOfLines={1}
                      >
                        {momDisplay.text}
                      </Text>
                    </View>
                  ) : (
                    <Text style={styles.heroMetaMuted}>
                      {spendCountLabel} logged
                    </Text>
                  )}

                  {hasBudget ? (
                    <Text
                      style={[
                        styles.heroUsedPct,
                        isOver && styles.heroUsedPctOver,
                      ]}
                    >
                      {rawBudgetPct}% used
                    </Text>
                  ) : null}
                </View>

                {/* Multi-segment category spending capacity bar (unified canonical colors, tap any segment) */}
                <View style={styles.capacityBarWrap}>
                  <View style={styles.capacityBarTrack}>
                    {positiveSpendSum > 0 ? (
                      <View
                        style={[
                          styles.capacitySegRow,
                          {
                            width: `${Math.round(Math.max(0, Math.min(100, budgetUsedPct)) * 10) / 10}%`,
                          },
                        ]}
                      >
                        {donutSlices.map((slice, idx) => {
                          const isDimmed =
                            focusedSlice !== null &&
                            focusedSlice.key !== OTHER_SLICE_KEY &&
                            focusedSlice.key !== slice.key;
                          return (
                            <Pressable
                              key={slice.key}
                              onPress={() =>
                                handleToggleSliceFocus(slice.key, "hero")
                              }
                              hitSlop={{ top: 10, bottom: 10 }}
                              style={[
                                styles.capacitySeg,
                                idx === 0 && styles.segCapLeft,
                                idx === donutSlices.length - 1 &&
                                  styles.segCapRight,
                                {
                                  flexGrow: Math.max(slice.valueCents, 1),
                                  backgroundColor: slice.color,
                                  opacity: isDimmed ? 0.32 : 1,
                                },
                              ]}
                              accessibilityRole="button"
                              accessibilityLabel={`Inspect ${slice.label}: ${formatCents(slice.valueCents, household.currencyCode)}, ${slice.percent}% of spend`}
                            />
                          );
                        })}
                      </View>
                    ) : null}
                  </View>
                  {focusedSlice && focusSource === "hero" ? (
                    <Pressable
                      onPress={handleClearSliceFocus}
                      style={styles.heroSliceCallout}
                      accessibilityRole="button"
                      accessibilityLabel="Dismiss selected category readout"
                    >
                      <View style={styles.sliceCalloutLeft}>
                        <View
                          style={[
                            styles.legendDot,
                            { backgroundColor: focusedSlice.color },
                          ]}
                        />
                        <Text style={styles.heroSliceName} numberOfLines={1}>
                          {focusedSlice.label}
                        </Text>
                        <Text style={styles.heroSliceVal} numberOfLines={1}>
                          {formatCents(
                            focusedSlice.valueCents,
                            household.currencyCode,
                          )}{" "}
                          · {focusedSlice.percent}%
                          {focusedCategoryRow &&
                          focusedCategoryRow.budgetCents > 0
                            ? ` (${focusedCategoryRow.budgetPercent ?? 0}% cap)`
                            : ""}
                        </Text>
                      </View>
                      <Ionicons
                        name="close"
                        size={13}
                        color={COLORS.obsidianInkSecondary}
                      />
                    </Pressable>
                  ) : null}
                </View>
              </View>

              <View style={styles.balanceMetrics}>
                <View style={styles.metricItem}>
                  <Text style={styles.metricLabel}>Budget</Text>
                  <Text style={styles.metricVal} numberOfLines={1}>
                    {formatCents(
                      summary.totalBudgetCents,
                      household.currencyCode,
                    )}
                  </Text>
                </View>
                <View style={styles.metricDivider} />
                <View style={styles.metricItemCenter}>
                  <Text style={styles.metricLabel}>
                    {summary.totalCents < 0 ? "Net refund" : "Spent"}
                  </Text>
                  <Text style={styles.metricVal} numberOfLines={1}>
                    {summary.totalCents < 0
                      ? `+${formatCents(Math.abs(summary.totalCents), household.currencyCode)}`
                      : formatCents(summary.totalCents, household.currencyCode)}
                  </Text>
                </View>
                <View style={styles.metricDivider} />
                <View style={styles.metricItemRight}>
                  <Text style={styles.metricLabel}>Month</Text>
                  <Text style={styles.metricVal} numberOfLines={1}>
                    {formatMonthShortLabel(effectiveMonth, {
                      includeYear: true,
                    })}
                  </Text>
                </View>
              </View>
            </View>
          </Animated.View>

          {/* Monthly recurring baseline cashflow strip (auto-applied, configured in Settings) */}
          {hasRecurringBaseline ? (
            <Pressable
              onPress={() =>
                router.push({
                  pathname: "/(tabs)/settings",
                  params: { sheet: "recurring", tab: "income" },
                } as Href)
              }
              style={({ pressed }) => [
                styles.cashflowStrip,
                pressed && styles.pressedOpacity,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Manage recurring monthly income and expenses in Settings"
            >
              {monthlyCashflow.totalIncomeCents > 0 ? (
                <View style={styles.cashflowCell}>
                  <Text style={styles.cashflowLabel}>Income</Text>
                  <Text
                    style={[styles.cashflowVal, styles.cashflowPositive]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.78}
                  >
                    +{formatCompactCents(monthlyCashflow.totalIncomeCents)}
                  </Text>
                </View>
              ) : null}
              <View style={styles.cashflowCell}>
                <Text style={styles.cashflowLabel}>Fixed / mo</Text>
                <Text
                  style={styles.cashflowVal}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.78}
                >
                  −{formatCompactCents(monthlyCashflow.recurringExpenseCents)}
                </Text>
              </View>
              <View style={styles.cashflowCell}>
                <Text style={styles.cashflowLabel}>Total Out</Text>
                <Text
                  style={styles.cashflowVal}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.78}
                >
                  {monthlyCashflow.totalOutflowCents < 0 ? "+" : "−"}
                  {formatCompactCents(Math.abs(monthlyCashflow.totalOutflowCents))}
                </Text>
              </View>
              {monthlyCashflow.totalIncomeCents > 0 ? (
                <View style={styles.cashflowCellRight}>
                  <Text style={styles.cashflowLabel}>Net</Text>
                  <Text
                    style={[
                      styles.cashflowVal,
                      monthlyCashflow.netCashflowCents >= 0
                        ? styles.cashflowPositive
                        : styles.cashflowNegative,
                    ]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.78}
                  >
                    {monthlyCashflow.netCashflowCents >= 0 ? "+" : "−"}
                    {formatCompactCents(
                      Math.abs(monthlyCashflow.netCashflowCents),
                    )}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          ) : null}

          {/* Compact pending-cards prompt shown strictly on activeMember's own scope */}
          {isViewingOwnScope && myUnsortedCount > 0 ? (
            <SpringPressable
              onPress={() => reopenTriageDeck()}
              scaleTo={0.985}
              haptic="selection"
              contentStyle={styles.pendingStrip}
              accessibilityRole="button"
              accessibilityLabel={`Sort your ${myUnsortedCount} pending transactions`}
            >
              <View style={styles.pendingStripLeft}>
                <PulsingDot color={COLORS.tint} size={8} />
                <Text style={styles.pendingStripText}>
                  Your {myUnsortedCount} pending transaction
                  {myUnsortedCount === 1 ? "" : "s"} to sort
                </Text>
              </View>
              <View style={styles.pendingCtaWrap}>
                <Text style={styles.pendingStripCta}>Sort</Text>
                <Ionicons
                  name="chevron-forward"
                  size={14}
                  color={COLORS.primaryText}
                  importantForAccessibility="no"
                />
              </View>
            </SpringPressable>
          ) : null}

          {/* Compact Apple Wallet connect prompt shown strictly on activeMember's own scope */}
          {isViewingOwnScope && !walletConnection.verifiedLive ? (
            <SpringPressable
              onPress={openWalletConnectModal}
              scaleTo={0.985}
              haptic="selection"
              contentStyle={styles.walletStrip}
              accessibilityRole="button"
              accessibilityLabel="Connect Apple Wallet to automatically track transactions"
            >
              <View style={styles.walletStripLeft}>
                <View style={styles.walletStripIcon}>
                  <Ionicons
                    name="wallet-outline"
                    size={16}
                    color={COLORS.obsidianInk}
                    importantForAccessibility="no"
                  />
                </View>
                <View style={styles.walletStripCopy}>
                  <Text style={styles.walletStripTitle} numberOfLines={1}>
                    {walletConnection.markedReady
                      ? "Finish Apple Wallet test"
                      : "Connect Apple Wallet"}
                  </Text>
                  <Text style={styles.walletStripSub} numberOfLines={1}>
                    {walletConnection.markedReady
                      ? "Run your shortcut or send a test tap"
                      : "Auto-track contactless taps & alerts"}
                  </Text>
                </View>
              </View>
              <View style={styles.pendingCtaWrap}>
                <Text style={styles.pendingStripCta}>
                  {walletConnection.markedReady ? "Verify" : "Set up"}
                </Text>
                <Ionicons
                  name="chevron-forward"
                  size={14}
                  color={COLORS.primaryText}
                  importantForAccessibility="no"
                />
              </View>
            </SpringPressable>
          ) : null}

          {/* 2. MONTHLY SPENDING DONUT (scoped to active member / Together & selected month) */}
          <View style={styles.overviewModule}>
            <View style={styles.overviewTop}>
              <View style={styles.cardHeader}>
                <View style={styles.cardHeaderLeft}>
                  <Text style={styles.cardTitle} accessibilityRole="header">
                    Monthly Spending
                  </Text>
                  <Text style={styles.cardSub}>
                    {focusedSlice
                      ? `${focusedSlice.label} · ${formatCents(focusedSlice.valueCents, household.currencyCode)} · ${focusedSlice.percent}%`
                      : positiveSpendSum > 0
                        ? `${spendCountLabel} · Tap chart to inspect`
                        : spendCountLabel}
                  </Text>
                </View>
                {focusedSlice && focusedSlice.key !== OTHER_SLICE_KEY ? (
                  <Pressable
                    onPress={() => {
                      setDrawerQuery("");
                      setDrawerCategory(focusedSlice.key);
                    }}
                    hitSlop={10}
                    style={({ pressed }) => [
                      styles.focusViewPill,
                      pressed && styles.pressedOpacity,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={`Open ${focusedSlice.label} transactions`}
                  >
                    <Text style={styles.focusViewText}>View</Text>
                    <Ionicons
                      name="chevron-forward"
                      size={13}
                      color={COLORS.primaryText}
                      importantForAccessibility="no"
                    />
                  </Pressable>
                ) : (
                  <Pressable
                    onPress={() =>
                      router.push({
                        pathname: "/(tabs)/summary",
                        params: { month: effectiveMonth },
                      })
                    }
                    hitSlop={10}
                    style={({ pressed }) => [
                      styles.linkAction,
                      pressed && styles.pressedOpacity,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="View historical spending trends"
                  >
                    <Text style={styles.linkActionText}>Trends</Text>
                    <Ionicons
                      name="chevron-forward"
                      size={14}
                      color={COLORS.primaryText}
                      importantForAccessibility="no"
                    />
                  </Pressable>
                )}
              </View>

              <View style={styles.donutBody}>
                <DonutChart
                  slices={donutSlices}
                  size={donutSize}
                  strokeWidth={donutStroke}
                  centerValue={
                    focusedSlice
                      ? formatCompactCents(focusedSlice.valueCents)
                      : summary.totalCents < 0
                        ? `+${formatCompactCents(Math.abs(summary.totalCents))}`
                        : formatCompactCents(summary.totalCents)
                  }
                  centerLabel={
                    focusedSlice
                      ? focusedSlice.shortLabel
                      : summary.totalCents < 0
                        ? "net refund"
                        : "spent"
                  }
                  activeKey={focusedSlice?.key ?? null}
                  accentColor={focusedSlice?.color}
                  onSelectSlice={(key) => handleToggleSliceFocus(key, "donut")}
                  onClearActive={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    handleClearSliceFocus();
                  }}
                />

                <View style={styles.legendCol}>
                  {topLegend.length === 0 ? (
                    <View style={styles.legendEmpty}>
                      {summary.totalCents < 0 ? (
                        <>
                          <Text style={styles.legendEmptyText}>
                            Net refund of +
                            {formatCents(
                              Math.abs(summary.totalCents),
                              household.currencyCode,
                            )}
                          </Text>
                          <Pressable
                            onPress={openAllDrawer}
                            hitSlop={{ top: 8, bottom: 8, left: 4, right: 8 }}
                            style={({ pressed }) => pressed && styles.pressedOpacity}
                            accessibilityRole="button"
                            accessibilityLabel="View refund transactions"
                          >
                            <Text style={styles.legendMoreText}>View</Text>
                          </Pressable>
                        </>
                      ) : (
                        <Text style={styles.legendEmptyText}>
                          No logged spend in{" "}
                          {formatMonthShortLabel(effectiveMonth, {
                            includeYear: true,
                          })}
                          .
                        </Text>
                      )}
                    </View>
                  ) : (
                    <>
                      {topLegend.map((item) => {
                        const isFocused = focusedSlice?.key === item.key;
                        const isDimmed =
                          focusedSlice !== null && !isFocused;
                        return (
                          <Pressable
                            key={item.key}
                            hitSlop={{ top: 3, bottom: 3 }}
                            onPress={() => {
                              void Haptics.selectionAsync().catch(
                                () => undefined,
                              );
                              if (isFocused) {
                                setDrawerQuery("");
                                setDrawerCategory(item.key);
                              } else {
                                setFocusedSliceKey(item.key);
                                setFocusSource("donut");
                              }
                            }}
                            style={[
                              styles.legendRow,
                              isFocused && styles.legendRowFocused,
                              isDimmed && styles.legendRowDimmed,
                            ]}
                            accessibilityRole="button"
                            accessibilityState={{ selected: isFocused }}
                            accessibilityLabel={
                              isFocused
                                ? `Open ${item.label} transactions`
                                : `Focus ${item.label}: ${item.percent}%, ${formatCompactCents(item.valueCents)}`
                            }
                            accessibilityHint={
                              isFocused
                                ? "Opens transactions in this category"
                                : "Highlights this slice on the chart; activate again to view transactions"
                            }
                          >
                            <View
                              style={[
                                styles.legendDot,
                                { backgroundColor: item.color },
                              ]}
                            />
                            <Text
                              style={[
                                styles.legendName,
                                isFocused && styles.legendNameFocused,
                              ]}
                              numberOfLines={1}
                            >
                              {item.label}
                            </Text>
                            <Text style={styles.legendPct}>
                              {item.percent}%
                            </Text>
                            <Text style={styles.legendAmt}>
                              {formatCompactCents(item.valueCents)}
                            </Text>
                          </Pressable>
                        );
                      })}
                      {extraSliceCount > 0 ? (
                        <Pressable
                          onPress={() => {
                            void Haptics.selectionAsync().catch(() => undefined);
                            scrollViewRef.current?.scrollTo({
                              y: categoriesSectionYRef.current,
                              animated: !reducedMotion,
                            });
                          }}
                          hitSlop={{ top: 4, bottom: 4, left: 4, right: 8 }}
                          style={({ pressed }) => [
                            styles.legendMoreBtn,
                            pressed && styles.pressedOpacity,
                          ]}
                          accessibilityRole="button"
                          accessibilityLabel={`Jump to ${extraSliceCount} more spending ${extraSliceCount === 1 ? "category" : "categories"} below`}
                        >
                          <Text style={styles.legendMoreText}>
                            +{extraSliceCount} more
                          </Text>
                        </Pressable>
                      ) : null}
                    </>
                  )}
                </View>
              </View>
              {focusedSlice && focusSource !== "hero" ? (
                <View style={styles.donutCallout} accessibilityLiveRegion="polite">
                  <View style={styles.sliceCalloutLeft}>
                    <View
                      style={[
                        styles.legendDot,
                        { backgroundColor: focusedSlice.color },
                      ]}
                    />
                    <Text style={styles.donutCalloutName} numberOfLines={1}>
                      {focusedSlice.label}
                    </Text>
                    <Text style={styles.donutCalloutVal} numberOfLines={1}>
                      {formatCents(
                        focusedSlice.valueCents,
                        household.currencyCode,
                      )}{" "}
                      · {focusedSlice.percent}% of spend
                      {focusedCategoryRow && focusedCategoryRow.budgetCents > 0
                        ? ` · ${focusedCategoryRow.budgetPercent ?? 0}% cap`
                        : ""}
                    </Text>
                  </View>
                  <Pressable
                    onPress={handleClearSliceFocus}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel="Clear selected chart slice"
                  >
                    <Ionicons
                      name="close"
                      size={14}
                      color={COLORS.inkMuted}
                    />
                  </Pressable>
                </View>
              ) : null}
            </View>
          </View>

          {/* 3. HOUSEHOLD YEARLY SAVINGS GOAL (standalone inset card) */}
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              setYearlyModalOpen(true);
            }}
            style={({ pressed }) => [
              styles.goalCard,
              pressed && styles.goalDockPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Household ${effectiveYear} Goal, ${goalProgress.name}: ${goalProgress.percent}% complete. Opens monthly breakdown.`}
          >
            <View style={styles.goalTop}>
              <Text
                style={styles.goalDockTitle}
                accessibilityRole="header"
                numberOfLines={1}
              >
                Household · {effectiveYear} Goal
              </Text>
              <View style={styles.goalPctWrap}>
                <Text
                  style={[
                    styles.goalPctText,
                    goalProgress.isComplete && styles.goalPctTextDone,
                  ]}
                >
                  {goalProgress.percent}%
                </Text>
                <Ionicons
                  name="chevron-forward"
                  size={13}
                  color={COLORS.inkSubtle}
                  importantForAccessibility="no"
                />
              </View>
            </View>

            <AnimatedBar
              progress={goalFillFraction}
              height={8}
              borderRadius={4}
              trackColor={COLORS.surfaceSubtle}
              fillColor={
                goalProgress.isComplete ? COLORS.successMark : COLORS.tint
              }
            />

            <View style={styles.goalFoot}>
              {goalProgress.needsIncomeSetup ? (
                <>
                  <Text
                    style={[styles.goalFootMuted, styles.flexShrinkOne]}
                    numberOfLines={1}
                  >
                    Add monthly income to auto-track
                  </Text>
                  <Text style={styles.goalFootMuted} numberOfLines={1}>
                    Goal{" "}
                    {formatCents(
                      goalProgress.targetCents,
                      household.currencyCode,
                    )}
                  </Text>
                </>
              ) : goalProgress.deficitCents > 0 ? (
                <>
                  <Text
                    style={[
                      styles.goalSaved,
                      styles.cashflowNegative,
                      styles.flexShrinkOne,
                    ]}
                    numberOfLines={1}
                  >
                    −
                    {formatCents(
                      goalProgress.deficitCents,
                      household.currencyCode,
                    )}{" "}
                    <Text style={styles.goalFootMuted}>joint net</Text>
                  </Text>
                  <Text style={styles.goalFootMuted} numberOfLines={1}>
                    Target{" "}
                    {formatCents(
                      goalProgress.targetCents,
                      household.currencyCode,
                    )}
                  </Text>
                </>
              ) : (
                <>
                  <Text
                    style={[styles.goalSaved, styles.flexShrinkOne]}
                    numberOfLines={1}
                  >
                    {formatCents(
                      goalProgress.savedCents,
                      household.currencyCode,
                    )}{" "}
                    <Text style={styles.goalFootMuted}>
                      {goalProgress.isAutoFromCashflow
                        ? "joint saved"
                        : "saved"}
                    </Text>
                  </Text>
                  <Text
                    style={[styles.goalFootMuted, styles.flexShrinkOne]}
                    numberOfLines={1}
                  >
                    {goalProgress.isComplete
                      ? `Goal reached (${formatCents(goalProgress.targetCents, household.currencyCode)})`
                      : `${formatCents(goalProgress.remainingCents, household.currencyCode)} left`}
                  </Text>
                </>
              )}
            </View>
          </Pressable>

          {/* 4. RECENT TRANSACTIONS (clean minimalist feed with View All) */}
          <RecentTransactionsCard
            items={scopedMonthLogged}
            members={members}
            categoryStyles={categoryStyles}
            showPayer={effectiveScopeKey === "together"}
            heading={
              effectiveScopeKey === "together"
                ? "Together Transactions"
                : isViewingPartner
                  ? `${scopeLabel}'s Transactions`
                  : "Recent Transactions"
            }
            currencyCode={household.currencyCode}
            todayIso={todayIso}
            maxItems={5}
            monthLabel={formatMonthShortLabel(effectiveMonth, {
              includeYear: true,
            })}
            onPressItem={openEdit}
            onViewAll={openAllDrawer}
          />

          {/* 5. EXPENSE CATEGORIES (inset-grouped list preserving custom household order) */}
          <View
            style={styles.sectionBlock}
            onLayout={(e) => {
              categoriesSectionYRef.current = e.nativeEvent.layout.y;
            }}
          >
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle} accessibilityRole="header">
                Categories
              </Text>
              <View style={styles.sectionHeaderActions}>
                {extraIncomeCount > 0 ? (
                  <Pressable
                    onPress={() => {
                      setDrawerQuery("");
                      setDrawerCategory(INCOME_CATEGORY);
                    }}
                    hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                    style={({ pressed }) => [
                      styles.incomeFilterPill,
                      pressed && styles.pressedOpacity,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={`View ${extraIncomeCount} logged income ${extraIncomeCount === 1 ? "entry" : "entries"}`}
                  >
                    <Text style={styles.incomeFilterText}>
                      Income ({extraIncomeCount})
                    </Text>
                  </Pressable>
                ) : null}
                {scopedMonthLogged.length > 0 ? (
                  <Pressable
                    onPress={openAllDrawer}
                    hitSlop={10}
                    style={({ pressed }) => [
                      styles.sectionActionBtn,
                      pressed && styles.pressedOpacity,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="View all monthly transactions"
                  >
                    <Text style={styles.sectionAction}>
                      All ({scopedMonthLogged.length})
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>

            <View style={styles.catGroupCard}>
              {visibleCategories.map((row, idx) => {
                const vis = getCategoryVisual(row.category, categoryStyles);
                const isLast =
                  idx === visibleCategories.length - 1 && hiddenIdleCount === 0;
                const barWidth = row.isOverBudget
                  ? 100
                  : row.budgetPercent !== null
                    ? Math.min(row.budgetPercent, 100)
                    : row.percent;
                const isNearCap =
                  !row.isOverBudget &&
                  row.budgetPercent !== null &&
                  row.budgetPercent >= 85;
                const isCredit = row.totalCents < 0;

                return (
                  <View key={row.category}>
                    <Pressable
                      onPress={() => {
                        setDrawerQuery("");
                        setDrawerCategory(row.category);
                      }}
                      style={({ pressed }) => [
                        styles.catRow,
                        pressed && styles.rowPressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel={`${vis.label}: ${formatCents(row.totalCents, household.currencyCode)}`}
                    >
                      <View
                        style={[styles.catIcon, { backgroundColor: vis.bg }]}
                      >
                        <Ionicons
                          name={vis.icon}
                          size={18}
                          color={vis.color}
                          importantForAccessibility="no"
                        />
                      </View>

                      <View style={styles.catMid}>
                        <View style={styles.catLabelLine}>
                          <Text style={styles.catName} numberOfLines={1}>
                            {vis.label}
                          </Text>
                          {row.count > 0 ? (
                            <Text style={styles.catCount}>{row.count}</Text>
                          ) : null}
                        </View>
                        <AnimatedBar
                          progress={
                            barWidth > 0 ? Math.max(barWidth, 3) / 100 : 0
                          }
                          height={7}
                          borderRadius={3.5}
                          trackColor={COLORS.surfaceSubtle}
                          fillColor={
                            row.isOverBudget ? COLORS.dangerMark : vis.color
                          }
                        />
                      </View>

                      <View style={styles.catRight}>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.catAmt,
                            row.totalCents === 0 && styles.catAmtZero,
                            row.isOverBudget && styles.cashflowNegative,
                            isCredit && styles.catAmtCredit,
                          ]}
                        >
                          {isCredit
                            ? `+${formatCents(Math.abs(row.totalCents), household.currencyCode)}`
                            : formatCents(row.totalCents, household.currencyCode)}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.catSubAmt,
                            row.isOverBudget && styles.catSubOver,
                            isNearCap && styles.catSubWarn,
                          ]}
                        >
                          {row.isOverBudget
                            ? `Over ${formatCents(Math.abs(row.leftToSpendCents), household.currencyCode)}`
                            : row.budgetCents > 0
                              ? `of ${formatCompactCents(row.budgetCents)}`
                              : isCredit
                                ? "Refund"
                                : `${currencySymbol}0`}
                        </Text>
                      </View>

                      <Ionicons
                        name="chevron-forward"
                        size={15}
                        color={COLORS.inkSubtle}
                        importantForAccessibility="no"
                      />
                    </Pressable>
                    {!isLast ? <View style={styles.catInsetDivider} /> : null}
                  </View>
                );
              })}

              {hiddenIdleCount > 0 ? (
                <Pressable
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setShowUnusedCategories((prev) => !prev);
                  }}
                  style={({ pressed }) => [
                    styles.unusedToggleBtn,
                    pressed && styles.rowPressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showUnusedCategories }}
                  accessibilityLabel={
                    showUnusedCategories
                      ? "Hide unused categories"
                      : `Show ${hiddenIdleCount} unused ${hiddenIdleCount === 1 ? "category" : "categories"}`
                  }
                >
                  <Text style={styles.unusedToggleText}>
                    {showUnusedCategories
                      ? "Hide unused"
                      : `Show ${hiddenIdleCount} unused`}
                  </Text>
                  <Ionicons
                    name={showUnusedCategories ? "chevron-up" : "chevron-down"}
                    size={14}
                    color={COLORS.primaryText}
                    importantForAccessibility="no"
                  />
                </Pressable>
              ) : null}
            </View>
          </View>

          {simulateApplePayTap ? (
            <SpringPressable
              onPress={() => void handleSimulateCard()}
              scaleTo={0.98}
              haptic="light"
              contentStyle={styles.demoSwipeBtn}
              accessibilityRole="button"
              accessibilityLabel="Simulate an Apple Pay transaction and open sorting deck"
            >
              <Ionicons
                name="layers-outline"
                size={16}
                color={COLORS.primaryText}
              />
              <Text style={styles.demoSwipeText}>Simulate Apple Pay tap</Text>
            </SpringPressable>
          ) : null}
        </Animated.ScrollView>
      )}

      {/* Category / All Transactions Drill-Down Sheet */}
      <Modal
        visible={drawerCategory !== null}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setDrawerCategory(null)}
        onDismiss={flushPendingDrawerAction}
      >
        <SafeAreaView style={styles.drawerRoot} accessibilityViewIsModal>
          <View style={styles.drawerHeader}>
            <Pressable
              onPress={() => setDrawerCategory(null)}
              style={({ pressed }) => [
                styles.drawerHeaderBtn,
                pressed && styles.pressedOpacity,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Close transactions list"
            >
              <Text style={styles.drawerDone}>Done</Text>
            </Pressable>
            <View style={styles.drawerTitleBlock}>
              <Text
                style={styles.drawerTitle}
                accessibilityRole="header"
                numberOfLines={1}
              >
                {drawerCategory === "ALL"
                  ? "All Transactions"
                  : drawerCategory === INCOME_CATEGORY
                    ? "Income"
                    : formatCategoryLabel(drawerCategory)}
              </Text>
              <Text style={styles.drawerSub} numberOfLines={1}>
                {drawerSubtitle}
              </Text>
            </View>
            {!isViewingPartner ? (
              <Pressable
                onPress={() => transitionDrawerToEditor("create", null)}
                style={({ pressed }) => [
                  styles.drawerHeaderBtnRight,
                  pressed && styles.pressedOpacity,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Add transaction"
              >
                <Ionicons
                  name="add"
                  size={24}
                  color={COLORS.primary}
                  importantForAccessibility="no"
                />
              </Pressable>
            ) : (
              <View style={styles.drawerHeaderBtnRight} />
            )}
          </View>

          <View style={styles.drawerBodyWrap}>
            <View style={styles.drawerSearchWrap}>
              <Ionicons
                name="search-outline"
                size={16}
                color={COLORS.inkMuted}
                importantForAccessibility="no"
              />
              <TextInput
                value={drawerQuery}
                onChangeText={setDrawerQuery}
                placeholder="Search merchant…"
                placeholderTextColor={COLORS.inkMuted}
                style={styles.drawerSearchInput}
                accessibilityLabel="Search merchant"
              />
              {drawerQuery.length > 0 ? (
                <Pressable
                  onPress={() => setDrawerQuery("")}
                  hitSlop={14}
                  accessibilityRole="button"
                  accessibilityLabel="Clear search"
                >
                  <Ionicons
                    name="close-circle"
                    size={16}
                    color={COLORS.inkMuted}
                    importantForAccessibility="no"
                  />
                </Pressable>
              ) : null}
            </View>

            {isViewingPartner ? (
              <Text style={styles.drawerPrivacyNote}>
                Viewing {scopeLabel}&apos;s logged personal entries (read-only).
                Switch to Together to add or edit shared expenses.
              </Text>
            ) : null}

            <SectionList<BudgetTransaction, DrawerDaySection>
              sections={drawerDaySections}
              keyExtractor={(item) => item.id}
              renderSectionHeader={renderDrawerSectionHeader}
              renderItem={renderDrawerItem}
              stickySectionHeadersEnabled={false}
              initialNumToRender={20}
              contentContainerStyle={styles.drawerScroll}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="interactive"
              ListEmptyComponent={
                <View style={styles.drawerEmpty}>
                  <Ionicons
                    name={
                      deferredDrawerQuery.trim().length > 0
                        ? "search-outline"
                        : "receipt-outline"
                    }
                    size={28}
                    color={COLORS.inkSubtle}
                    importantForAccessibility="no"
                  />
                  <Text style={styles.drawerEmptyTitle}>
                    {deferredDrawerQuery.trim().length > 0
                      ? "No matching entries"
                      : "No entries yet"}
                  </Text>
                  <Text style={styles.drawerEmptySub}>
                    {deferredDrawerQuery.trim().length > 0
                      ? `Nothing matched "${deferredDrawerQuery.trim()}" in ${formatMonthLabel(effectiveMonth)}.`
                      : `No logged entries match this filter in ${formatMonthLabel(effectiveMonth)}.`}
                  </Text>
                  {deferredDrawerQuery.trim().length > 0 ? (
                    <Pressable
                      onPress={() => setDrawerQuery("")}
                      style={({ pressed }) => [
                        styles.clearSearchBtn,
                        pressed && styles.pressedOpacity,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel="Clear search filter"
                    >
                      <Text style={styles.clearSearchBtnText}>Clear search</Text>
                    </Pressable>
                  ) : null}
                </View>
              }
            />
          </View>
        </SafeAreaView>
      </Modal>

      {/* Joint Yearly Savings Multi-Level Drill-Down Sheet */}
      <YearlySavingsBreakdownModal
        visible={yearlyModalOpen}
        initialYear={effectiveYear}
        currentYear={Number(todayIso.slice(0, 4))}
        currentMonthNum={Number(todayIso.slice(5, 7))}
        availableYearsDesc={allHouseholdYearsDesc}
        todayIso={todayIso}
        household={household}
        members={members}
        activeMember={activeMember}
        transactions={transactions}
        recurringItems={recurringItems}
        savingsGoal={savingsGoal}
        onClose={() => setYearlyModalOpen(false)}
        onDismiss={flushPendingYearlyAction}
        onOpenSettings={() =>
          transitionFromYearlyModal(() => router.push("/(tabs)/settings"))
        }
        onOpenSetupWizard={() =>
          transitionFromYearlyModal(() => openSetupWizard())
        }
        onOpenMonthInSummary={(monthKey) =>
          transitionFromYearlyModal(() =>
            router.push({ pathname: "/(tabs)/summary", params: { month: monthKey } }),
          )
        }
        onEditTransaction={(tx) =>
          transitionFromYearlyModal(() => openEdit(tx))
        }
      />

      {/* Transaction Create / Edit / View Modal */}
      <TransactionEditorModal
        visible={editorVisible}
        mode={editorMode}
        transaction={selectedTx}
        categories={household.categories}
        categoryStyles={categoryStyles}
        currencyCode={household.currencyCode}
        defaultBudgetScope={
          effectiveScopeKey === "together" ? "together" : "personal"
        }
        personalLabel={
          selectedTx
            ? (uniqueMemberLabels.get(selectedTx.memberId) ??
              memberLookup.get(selectedTx.memberId)?.displayName ??
              activeMember?.displayName)
            : (activeMember
                ? (uniqueMemberLabels.get(activeMember.id) ??
                  activeMember.displayName)
                : undefined)
        }
        ownerName={
          selectedTx
            ? (uniqueMemberLabels.get(selectedTx.memberId) ??
              memberLookup.get(selectedTx.memberId)?.displayName ??
              null)
            : null
        }
        readOnly={
          editorMode === "edit" && selectedTx !== null
            ? !canEditTransaction(selectedTx, activeMember?.id)
            : false
        }
        canChangeScope={
          editorMode === "edit" && selectedTx !== null
            ? canChangeBudgetScope(selectedTx, activeMember?.id)
            : true
        }
        onClose={() => {
          setEditorVisible(false);
          if (returnDrawerRef.current) {
            if (Platform.OS === "ios") {
              if (reopenDrawerTimerRef.current) {
                clearTimeout(reopenDrawerTimerRef.current);
              }
              reopenDrawerTimerRef.current = setTimeout(
                restoreDrawerAfterEditor,
                360,
              );
            } else {
              restoreDrawerAfterEditor();
            }
          }
        }}
        onDismiss={restoreDrawerAfterEditor}
        onSubmit={async (values) => {
          if (editorMode === "approve" && selectedTx) {
            await approveInbox(selectedTx, values);
            showToast(`Logged to ${formatCategoryLabel(values.categoryType)}`);
          } else if (editorMode === "edit" && selectedTx) {
            await editLogged(selectedTx, values);
            showToast("Transaction updated");
          } else {
            await createManual(values);
            showToast("Transaction logged");
          }
          void Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success,
          ).catch(() => undefined);
        }}
        onDismissInbox={async (tx) => {
          await dismissInbox(tx);
          showToast(`Ignored "${tx.description}"`);
        }}
        onDelete={async (tx) => {
          await deleteTransaction(tx);
          showToast("Transaction deleted");
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  topHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xs + 2,
    paddingBottom: SPACING.xs,
    gap: SPACING.sm,
    maxWidth: LAYOUT.pageMaxWidth,
    width: "100%",
    alignSelf: "center",
    minHeight: 48,
  },
  identityInline: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 30,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.7,
    flexShrink: 1,
  },
  headerBadgeSlot: {
    position: "relative",
    justifyContent: "center",
    minHeight: 26,
    flexShrink: 0,
  },
  demoTag: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.border,
    alignSelf: "flex-start",
  },
  demoTagText: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexShrink: 0,
  },
  headerChip: {
    backgroundColor: COLORS.obsidian,
    paddingHorizontal: 10,
    minHeight: 26,
    borderRadius: RADIUS.pill,
    justifyContent: "center",
    alignItems: "center",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.obsidianRimTop,
  },
  headerChipOverlay: {
    position: "absolute",
    left: 0,
  },
  headerChipOver: {
    backgroundColor: COLORS.danger,
  },
  headerChipText: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.obsidianInk,
    fontVariant: ["tabular-nums"],
    letterSpacing: -0.2,
  },
  addCircleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
    ...SHADOWS.pill,
  },
  pressedOpacity: { opacity: 0.72 },
  rowPressed: { backgroundColor: COLORS.surfaceMuted },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginHorizontal: SPACING.lg,
    marginBottom: 8,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    maxWidth: LAYOUT.pageMaxWidth - SPACING.xxxl,
    alignSelf: "center",
    width: "92%",
  },
  toastOk: {
    backgroundColor: COLORS.primarySoft,
    borderWidth: 1,
    borderColor: COLORS.primaryBorder,
  },
  toastErr: {
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: COLORS.dangerBorder,
  },
  toastText: { flex: 1, fontSize: 12.5, fontWeight: "600" },
  toastTextOk: { color: COLORS.primaryText },
  toastTextErr: { color: COLORS.danger },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  content: {
    paddingHorizontal: SPACING.lg,
    paddingTop: 2,
    paddingBottom: 28,
    gap: 11,
    maxWidth: LAYOUT.pageMaxWidth,
    width: "100%",
    alignSelf: "center",
  },
  warnBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.warningSoft,
    paddingHorizontal: 12,
    paddingVertical: 11,
    minHeight: 44,
    borderRadius: RADIUS.md,
  },
  warnText: { flex: 1, fontSize: 12.5, color: COLORS.warning, fontWeight: "600" },
  infoBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: COLORS.infoSoft,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 44,
    borderRadius: RADIUS.md,
  },
  infoText: {
    fontSize: 12,
    color: COLORS.info,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  errBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: COLORS.dangerBorder,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 44,
    borderRadius: RADIUS.md,
  },
  errText: { flex: 1, fontSize: 12.5, color: COLORS.danger, fontWeight: "600" },
  errRetry: { fontSize: 12.5, color: COLORS.primaryText, fontWeight: "700" },
  flexShrinkOne: { flexShrink: 1 },
  sectionActionBtn: {
    minHeight: 44,
    justifyContent: "center",
    paddingLeft: 8,
    marginVertical: -10,
  },

  // 1. Obsidian Hero Balance Slab (Apple Card matte anodized surface)
  obsidianShadowWrap: {
    borderRadius: RADIUS.hero,
    ...SHADOWS.obsidian,
  },
  balanceCard: {
    backgroundColor: COLORS.obsidian,
    borderRadius: RADIUS.hero,
    borderWidth: 1,
    borderColor: COLORS.obsidianRim,
    overflow: "hidden",
  },
  heroTopAccent: {
    height: 2,
    width: "100%",
  },
  balanceBody: {
    paddingHorizontal: 20,
    paddingTop: 15,
    paddingBottom: 14,
    gap: 6,
  },
  balanceTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  balanceLabel: {
    fontSize: 14,
    fontWeight: "500",
    color: COLORS.obsidianInkMuted,
    letterSpacing: -0.1,
  },
  balanceValue: {
    fontSize: 48,
    lineHeight: 54,
    fontWeight: "700",
    color: COLORS.obsidianInk,
    letterSpacing: -1.8,
    fontVariant: ["tabular-nums"],
    marginTop: 2,
  },
  balanceCents: {
    fontSize: 26,
    fontWeight: "500",
    color: COLORS.obsidianInkMuted,
    letterSpacing: -0.4,
    fontVariant: ["tabular-nums"],
  },
  balanceOverValue: {
    color: COLORS.obsidianDanger,
  },
  balanceOverCents: {
    color: COLORS.obsidianDanger,
  },
  balanceCreditValue: {
    color: COLORS.obsidianSuccess,
  },
  balanceCentsSoft: {
    opacity: 0.72,
  },
  balanceMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    minHeight: 24,
  },
  heroMetaMuted: {
    fontSize: 12.5,
    fontWeight: "500",
    color: COLORS.obsidianInkMuted,
    fontVariant: ["tabular-nums"],
  },
  heroUsedPct: {
    fontSize: 12.5,
    fontWeight: "600",
    color: COLORS.obsidianInkSecondary,
    fontVariant: ["tabular-nums"],
  },
  heroUsedPctOver: {
    color: COLORS.obsidianDanger,
  },
  momPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  momPillDown: { backgroundColor: COLORS.obsidianSuccessSoft },
  momPillUp: { backgroundColor: COLORS.obsidianDangerSoft },
  momPillFlat: { backgroundColor: COLORS.obsidianPillTrack },
  momText: {
    fontSize: 11.5,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  momDown: { color: COLORS.obsidianSuccess },
  momUp: { color: COLORS.obsidianDanger },
  momFlat: { color: COLORS.obsidianInkSecondary },
  capacityBarWrap: {
    marginTop: 4,
    gap: 8,
  },
  capacityBarTrack: {
    width: "100%",
    height: 12,
    borderRadius: 6,
    backgroundColor: COLORS.obsidianTrack,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.obsidianRimTop,
    padding: 1,
    justifyContent: "center",
  },
  capacitySegRow: {
    flexDirection: "row",
    height: 10,
    gap: 2,
  },
  capacitySeg: {
    height: 10,
    minWidth: 6,
  },
  segCapLeft: {
    borderTopLeftRadius: 5,
    borderBottomLeftRadius: 5,
  },
  segCapRight: {
    borderTopRightRadius: 5,
    borderBottomRightRadius: 5,
  },
  heroSliceCallout: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    backgroundColor: COLORS.obsidianTrack,
    borderWidth: 1,
    borderColor: COLORS.obsidianRimTop,
    borderRadius: RADIUS.md,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  sliceCalloutLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  heroSliceName: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.obsidianInk,
    flexShrink: 1,
  },
  heroSliceVal: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.obsidianInkSecondary,
    fontVariant: ["tabular-nums"],
  },
  donutCallout: {
    marginTop: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  donutCalloutName: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.ink,
    flexShrink: 1,
  },
  donutCalloutVal: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
  balanceMetrics: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.obsidianRaised,
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.obsidianDivider,
  },
  metricItem: { flex: 1, gap: 2 },
  metricItemCenter: { flex: 1, alignItems: "center", gap: 2 },
  metricItemRight: { flex: 1, alignItems: "flex-end", gap: 2 },
  metricDivider: {
    width: StyleSheet.hairlineWidth,
    height: 28,
    backgroundColor: COLORS.obsidianDivider,
    marginHorizontal: SPACING.sm,
  },
  metricLabel: {
    fontSize: 11.5,
    fontWeight: "500",
    color: COLORS.obsidianInkMuted,
  },
  metricVal: {
    fontSize: 14.5,
    fontWeight: "600",
    color: COLORS.obsidianInk,
    fontVariant: ["tabular-nums"],
  },

  // Pending strip when launch deck skipped
  pendingStrip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: COLORS.surface,
    paddingHorizontal: 15,
    paddingVertical: 10,
    minHeight: 44,
    borderRadius: RADIUS.lg,
    gap: SPACING.sm,
    ...SHADOWS.card,
  },
  pendingStripLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flex: 1,
  },
  pendingStripText: {
    fontSize: 14,
    fontWeight: "500",
    color: COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
    flex: 1,
  },
  pendingCtaWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  pendingStripCta: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  walletStrip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: COLORS.surface,
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 54,
    borderRadius: RADIUS.lg,
    gap: SPACING.sm,
    ...SHADOWS.card,
  },
  walletStripLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    flex: 1,
    minWidth: 0,
  },
  walletStripIcon: {
    width: 32,
    height: 32,
    borderRadius: 9,
    backgroundColor: COLORS.obsidian,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  walletStripCopy: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  walletStripTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.ink,
    letterSpacing: -0.15,
  },
  walletStripSub: {
    fontSize: 12,
    color: COLORS.inkMuted,
  },

  // Unified Spending + Docked Savings Overview Module
  overviewModule: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    overflow: "hidden",
    ...SHADOWS.card,
  },
  overviewTop: {
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 14,
    gap: 10,
  },
  sectionBlock: {
    marginTop: 8,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 4,
    marginBottom: 8,
    gap: SPACING.sm,
  },
  sectionHeaderActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  incomeFilterPill: {
    backgroundColor: COLORS.successSoft,
    paddingHorizontal: 10,
    minHeight: 30,
    borderRadius: RADIUS.pill,
    justifyContent: "center",
    alignItems: "center",
  },
  incomeFilterText: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.success,
    fontVariant: ["tabular-nums"],
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.4,
  },
  sectionAction: {
    fontSize: 14.5,
    fontWeight: "600",
    color: COLORS.primary,
    fontVariant: ["tabular-nums"],
  },
  catGroupCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    overflow: "hidden",
    ...SHADOWS.card,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  cardHeaderLeft: {
    flex: 1,
    minWidth: 0,
  },
  cardTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.25,
  },
  cardSub: {
    fontSize: 12.5,
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
    marginTop: 1,
  },
  focusViewPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    backgroundColor: COLORS.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  focusViewText: {
    fontSize: 12.5,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  linkAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    paddingVertical: 4,
    paddingLeft: 6,
  },
  linkActionText: {
    fontSize: 14,
    fontWeight: "500",
    color: COLORS.primaryText,
  },

  // 2. Interactive Donut Chart
  donutBody: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  legendCol: {
    flex: 1,
    minWidth: 0,
    gap: 6,
  },
  legendRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 38,
    paddingHorizontal: 6,
    marginHorizontal: -6,
    borderRadius: RADIUS.sm,
  },
  legendRowFocused: {
    backgroundColor: COLORS.surfaceSubtle,
  },
  legendRowDimmed: {
    opacity: 0.65,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    flexShrink: 0,
  },
  legendName: {
    flex: 1,
    minWidth: 0,
    fontSize: 12.5,
    fontWeight: "500",
    color: COLORS.inkPrimary,
  },
  legendNameFocused: {
    color: COLORS.ink,
    fontWeight: "700",
  },
  legendPct: {
    fontSize: 12,
    fontWeight: "500",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
    minWidth: 38,
    textAlign: "right",
  },
  legendAmt: {
    fontSize: 12.5,
    fontWeight: "600",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
    minWidth: 42,
    textAlign: "right",
  },
  legendMoreBtn: {
    alignSelf: "flex-start",
    paddingLeft: 14,
    paddingVertical: 4,
    minHeight: 28,
    justifyContent: "center",
  },
  legendMoreText: {
    fontSize: 12,
    color: COLORS.primaryText,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  legendEmpty: {
    gap: 8,
    alignItems: "flex-start",
  },
  legendEmptyText: {
    fontSize: 13,
    color: COLORS.inkMuted,
    lineHeight: 18,
  },

  // 3. Dedicated Inset Household Yearly Savings Goal Card
  goalCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    paddingHorizontal: 18,
    paddingVertical: 14,
    gap: 8,
    ...SHADOWS.card,
  },
  goalDockPressed: {
    backgroundColor: COLORS.surfaceMuted,
  },
  goalDockTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.ink,
    flex: 1,
    letterSpacing: -0.2,
    fontVariant: ["tabular-nums"],
  },
  goalTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  goalPctWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  goalPctText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.primaryText,
    fontVariant: ["tabular-nums"],
  },
  goalPctTextDone: {
    color: COLORS.success,
  },
  goalFoot: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  goalSaved: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  goalFootMuted: {
    fontSize: 12,
    fontWeight: "400",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },

  // 5. Inset-grouped Expense Categories List
  catRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 11,
    paddingHorizontal: 15,
    minHeight: 56,
  },
  catInsetDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
    marginLeft: 63,
  },
  catIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  catMid: {
    flex: 1,
    gap: 5,
  },
  catLabelLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  catName: {
    flexShrink: 1,
    fontSize: 15,
    fontWeight: "500",
    color: COLORS.inkPrimary,
    letterSpacing: -0.15,
  },
  catCount: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.inkMuted,
    backgroundColor: COLORS.surfaceSubtle,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: RADIUS.pill,
    overflow: "hidden",
    fontVariant: ["tabular-nums"],
  },
  catRight: {
    alignItems: "flex-end",
    gap: 1,
  },
  catAmt: {
    fontSize: 14.5,
    fontWeight: "600",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  catAmtZero: {
    color: COLORS.inkMuted,
    fontWeight: "400",
  },
  catAmtCredit: {
    color: COLORS.success,
  },
  catSubAmt: {
    fontSize: 11,
    fontWeight: "400",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  catSubOver: {
    color: COLORS.danger,
    fontWeight: "600",
  },
  catSubWarn: {
    color: COLORS.warning,
    fontWeight: "600",
  },
  unusedToggleBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    minHeight: 44,
    paddingHorizontal: 16,
  },
  unusedToggleText: {
    fontSize: 13.5,
    fontWeight: "600",
    color: COLORS.primaryText,
    fontVariant: ["tabular-nums"],
  },

  demoSwipeBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    minHeight: 46,
    paddingHorizontal: 16,
    marginTop: 4,
    ...SHADOWS.pill,
  },
  demoSwipeText: {
    fontSize: 14,
    fontWeight: "500",
    color: COLORS.primaryText,
  },

  // Category / All Activity Drawer Modal
  drawerRoot: { flex: 1, backgroundColor: COLORS.bg },
  drawerBodyWrap: {
    flex: 1,
    width: "100%",
    maxWidth: LAYOUT.pageMaxWidth,
    alignSelf: "center",
  },
  drawerHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.lg,
    paddingVertical: 12,
    backgroundColor: COLORS.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.separator,
    minHeight: 54,
  },
  drawerHeaderBtn: {
    minHeight: 44,
    minWidth: 52,
    justifyContent: "center",
  },
  drawerHeaderBtnRight: {
    minHeight: 44,
    minWidth: 52,
    alignItems: "flex-end",
    justifyContent: "center",
  },
  drawerDone: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  drawerTitleBlock: { flex: 1, alignItems: "center", minWidth: 0 },
  drawerTitle: { fontSize: 17, fontWeight: "600", color: COLORS.ink },
  drawerSub: {
    fontSize: 12,
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  drawerSearchWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.md,
    backgroundColor: COLORS.surfaceSubtle,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    minHeight: 40,
  },
  drawerSearchInput: { flex: 1, fontSize: 16, color: COLORS.ink },
  drawerPrivacyNote: {
    fontSize: 12,
    color: COLORS.inkMuted,
    paddingHorizontal: SPACING.lg,
    paddingTop: 8,
    lineHeight: 17,
  },
  drawerScroll: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: 36,
  },
  dayHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    paddingTop: SPACING.md,
    paddingBottom: 6,
    paddingHorizontal: 4,
  },
  dayTitle: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
    flexShrink: 0,
  },
  dayTotal: {
    fontSize: 12.5,
    fontWeight: "600",
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
    flexShrink: 1,
    textAlign: "right",
  },
  clearSearchBtn: {
    marginTop: SPACING.sm,
    paddingHorizontal: 16,
    minHeight: 44,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.primarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  clearSearchBtnText: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  drawerEmpty: {
    alignItems: "center",
    paddingVertical: 64,
    gap: 8,
  },
  drawerEmptyTitle: { fontSize: 17, fontWeight: "600", color: COLORS.ink },
  drawerEmptySub: {
    fontSize: 14,
    color: COLORS.inkMuted,
    textAlign: "center",
    maxWidth: 260,
    lineHeight: 20,
  },
  balanceLabelRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  scopeHeroDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    flexShrink: 0,
  },
  viewOnlyHeroTag: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.obsidianInkSecondary,
    backgroundColor: COLORS.obsidianPillTrack,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    overflow: "hidden",
  },
  sharedHeroTag: {
    fontSize: 11,
    fontWeight: "700",
    color: TOGETHER_ACCENT.darkText,
    backgroundColor: TOGETHER_ACCENT.darkBg,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    overflow: "hidden",
  },
  cashflowStrip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 8,
    ...SHADOWS.card,
  },
  cashflowCell: {
    flex: 1,
    gap: 2,
  },
  cashflowCellRight: {
    flex: 1,
    alignItems: "flex-end",
    gap: 2,
  },
  cashflowLabel: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.inkMuted,
  },
  cashflowVal: {
    fontSize: 14,
    fontWeight: "700",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  cashflowPositive: {
    color: COLORS.success,
  },
  cashflowNegative: {
    color: COLORS.danger,
  },
});
