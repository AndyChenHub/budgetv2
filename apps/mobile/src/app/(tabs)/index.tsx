import { Ionicons } from "@expo/vector-icons";
import {
  formatCents,
  type BudgetTransaction,
} from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { DonutChart } from "../../components/DonutChart";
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
  matchesBudgetViewScope,
} from "../../lib/summary";
import {
  canChangeBudgetScope,
  canEditTransaction,
  groupTransactionsByDate,
  sortRecentTransactions,
} from "../../lib/transactions";
import {
  COLORS,
  RADIUS,
  SHADOWS,
  SPACING,
  buildUniqueMemberLabels,
  getCurrencySymbol,
} from "../../theme";

export default function FinanceDashboardScreen() {
  const router = useRouter();
  const {
    mode,
    loading,
    refreshing,
    error,
    conflictNotice,
    clearConflictNotice,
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

  const reducedMotion = useReducedMotion();
  const scrollY = useRef(new Animated.Value(0)).current;
  const simulatingCardRef = useRef(false);
  const currencySymbol = useMemo(
    () => getCurrencySymbol(household.currencyCode),
    [household.currencyCode],
  );
  const todayIso = getLocalTodayIso();
  const currentMonth = getCurrentMonthKey();
  const [scope, setScope] = useState<string>("me");
  const [focusedSliceKey, setFocusedSliceKey] = useState<string | null>(null);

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
  const isViewingPartner =
    scopedMember !== null &&
    activeMember !== null &&
    scopedMember.id !== activeMember.id;
  const scopeLabel =
    effectiveScopeKey === "together"
      ? "Together"
      : (scopedMember?.displayName ?? activeMember?.displayName ?? "Personal");
  const scopeAccent =
    effectiveScopeKey === "together"
      ? TOGETHER_ACCENT
      : scopedMember
        ? getMemberSummaryColors(scopedMember)
        : null;

  const dataMonths = useMemo(() => {
    const scopedTxs = transactions.filter((t) =>
      matchesBudgetViewScope(t, effectiveScopeKey),
    );
    return getAvailableMonths(scopedTxs, currentMonth);
  }, [transactions, effectiveScopeKey, currentMonth]);

  const monthRange = useMemo(
    () => buildContinuousMonthRange(dataMonths, currentMonth),
    [dataMonths, currentMonth],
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
    setScope(activeMember?.id ?? "together");
    pendingDrawerActionRef.current = null;
    pendingYearlyActionRef.current = null;
  }, [activeMember?.id]);

  useEffect(() => {
    setFocusedSliceKey(null);
  }, [selectedMonth, scope]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (drawerTimerRef.current) clearTimeout(drawerTimerRef.current);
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

  function transitionDrawerToEditor(mode: EditorMode, tx: BudgetTransaction | null) {
    if (Platform.OS === "ios") {
      pendingDrawerActionRef.current = { mode, tx };
      setDrawerCategory(null);
      if (drawerTimerRef.current) clearTimeout(drawerTimerRef.current);
      drawerTimerRef.current = setTimeout(flushPendingDrawerAction, 320);
    } else {
      setDrawerCategory(null);
      setSelectedTx(tx);
      setEditorMode(mode);
      setEditorVisible(true);
    }
  }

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
    monthlyCashflow.activeExpenseCount > 0;

  const momDelta = useMemo(
    () =>
      prevSummary
        ? computeMonthOverMonthDelta(summary.totalCents, prevSummary.totalCents)
        : null,
    [summary.totalCents, prevSummary],
  );

  const donutSlices = useMemo(
    () =>
      summary.byCategory
        .filter((r) => r.totalCents > 0)
        .sort((a, b) => b.totalCents - a.totalCents)
        .map((row) => {
          const vis = getCategoryVisual(row.category, household.categoryStyles);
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
    [summary.byCategory, household.categoryStyles],
  );

  const topLegend = donutSlices.slice(0, 4);
  const extraSliceCount = Math.max(0, donutSlices.length - topLegend.length);
  const focusedSlice = useMemo(
    () =>
      focusedSliceKey
        ? (donutSlices.find((s) => s.key === focusedSliceKey) ?? null)
        : null,
    [donutSlices, focusedSliceKey],
  );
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

  // Ordered categories: active spend first (descending), then zero-spend in configured order.
  const orderedCategories = useMemo(() => {
    const active = summary.byCategory
      .filter((r) => r.totalCents !== 0 || r.count > 0)
      .sort((a, b) => b.totalCents - a.totalCents);
    const inactive = summary.byCategory.filter(
      (r) => r.totalCents === 0 && r.count === 0,
    );
    return [...active, ...inactive];
  }, [summary.byCategory]);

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
    const q = drawerQuery.trim().toLowerCase();
    return scopedMonthLogged.filter((tx) => {
      if (drawerCategory !== "ALL") {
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
  }, [drawerCategory, drawerQuery, scopedMonthLogged]);

  const drawerDayGroups = useMemo(
    () => groupTransactionsByDate(drawerItems, todayIso),
    [drawerItems, todayIso],
  );

  function openQuickAdd() {
    setSelectedTx(null);
    setEditorMode("create");
    setEditorVisible(true);
  }

  function openEdit(tx: BudgetTransaction) {
    setSelectedTx(tx);
    setEditorMode("edit");
    setEditorVisible(true);
  }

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

  const demoTagOpacity = scrollY.interpolate({
    inputRange: [60, 110],
    outputRange: [1, 0],
    extrapolate: "clamp",
  });
  const headerChipOpacity = scrollY.interpolate({
    inputRange: [80, 140],
    outputRange: [0, 1],
    extrapolate: "clamp",
  });
  const headerChipTranslateY = scrollY.interpolate({
    inputRange: [80, 140],
    outputRange: [6, 0],
    extrapolate: "clamp",
  });
  const heroScale = scrollY.interpolate({
    inputRange: [0, 140],
    outputRange: [1, 0.975],
    extrapolate: "clamp",
  });
  const heroTranslateY = scrollY.interpolate({
    inputRange: [0, 140],
    outputRange: [0, -6],
    extrapolate: "clamp",
  });
  const heroOpacity = scrollY.interpolate({
    inputRange: [0, 140],
    outputRange: [1, 0.94],
    extrapolate: "clamp",
  });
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
          <Text style={styles.title} numberOfLines={1}>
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
          <SpringPressable
            onPress={openQuickAdd}
            hitSlop={4}
            scaleTo={0.91}
            haptic="light"
            contentStyle={styles.addCircleBtn}
            accessibilityRole="button"
            accessibilityLabel="Add transaction"
          >
            <Ionicons name="add" size={22} color={COLORS.white} />
          </SpringPressable>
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
              <Ionicons name="alert-circle" size={15} color={COLORS.warning} />
              <Text style={styles.warnText}>{conflictNotice}</Text>
              <Ionicons name="close" size={14} color={COLORS.warning} />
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
            dataMonths={dataMonths}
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
            <View
              style={[
                styles.balanceCard,
                scopeAccent && {
                  borderTopWidth: 2,
                  borderTopColor: scopeAccent.vivid,
                },
              ]}
            >
              <View style={styles.balanceBody}>
                <View style={styles.balanceTopRow}>
                  <View style={styles.balanceLabelRow}>
                    {scopeAccent ? (
                      <View
                        style={[
                          styles.scopeHeroDot,
                          { backgroundColor: scopeAccent.vivid },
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
                  ]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.72}
                />

                <View style={styles.balanceMetaRow}>
                  {momDelta && prevMonthKey ? (
                    <View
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
                      >
                        {momDelta.direction === "flat"
                          ? `Same vs ${formatMonthShortLabel(prevMonthKey)}`
                          : `${momDelta.percentChange}% vs ${formatMonthShortLabel(prevMonthKey)}`}
                      </Text>
                    </View>
                  ) : (
                    <Text style={styles.heroMetaMuted}>
                      {summary.transactionCount} transaction
                      {summary.transactionCount === 1 ? "" : "s"} logged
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

                {/* Multi-segment category spending capacity bar */}
                <AnimatedBar
                  progress={positiveSpendSum > 0 ? budgetUsedPct / 100 : 0}
                  height={10}
                  borderRadius={5}
                  trackColor={COLORS.obsidianTrack}
                  style={styles.capacityBarWrap}
                >
                  {positiveSpendSum > 0 ? (
                    <View style={styles.capacitySegRow}>
                      {donutSlices.map((slice) => (
                        <View
                          key={slice.key}
                          style={[
                            styles.capacitySeg,
                            {
                              flexGrow: Math.max(slice.valueCents, 1),
                              backgroundColor: isOver
                                ? COLORS.obsidianDanger
                                : slice.darkColor,
                            },
                          ]}
                        />
                      ))}
                    </View>
                  ) : null}
                </AnimatedBar>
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
                    {summary.totalCents < 0 ? "Net credit" : "Spent"}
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
              onPress={() => router.push("/(tabs)/settings")}
              style={({ pressed }) => [
                styles.cashflowStrip,
                pressed && styles.pressedOpacity,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Manage recurring monthly income and expenses in Settings"
            >
              {monthlyCashflow.recurringIncomeCents > 0 ? (
                <View style={styles.cashflowCell}>
                  <Text style={styles.cashflowLabel}>Income</Text>
                  <Text
                    style={[styles.cashflowVal, styles.cashflowPositive]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.78}
                  >
                    +{formatCompactCents(monthlyCashflow.recurringIncomeCents)}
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
              {monthlyCashflow.recurringIncomeCents > 0 ? (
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

          {/* Compact pending-cards prompt when launch deck was skipped */}
          {myUnsortedCount > 0 ? (
            <SpringPressable
              onPress={() => reopenTriageDeck()}
              scaleTo={0.985}
              haptic="selection"
              contentStyle={styles.pendingStrip}
              accessibilityRole="button"
              accessibilityLabel={`Sort ${myUnsortedCount} pending transactions`}
            >
              <View style={styles.pendingStripLeft}>
                <PulsingDot color={COLORS.tint} size={8} />
                <Text style={styles.pendingStripText}>
                  {myUnsortedCount} pending transaction
                  {myUnsortedCount === 1 ? "" : "s"} to sort
                </Text>
              </View>
              <View style={styles.pendingCtaWrap}>
                <Text style={styles.pendingStripCta}>Sort</Text>
                <Ionicons
                  name="chevron-forward"
                  size={14}
                  color={COLORS.primaryText}
                />
              </View>
            </SpringPressable>
          ) : null}

          {/* Compact Apple Wallet connect prompt shown until first Shortcut tap is verified */}
          {!walletConnection.verifiedLive ? (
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
                />
              </View>
            </SpringPressable>
          ) : null}

          {/* 2 & 3. MONTHLY SPENDING DONUT + DOCKED SAVINGS GOAL */}
          <View style={styles.overviewModule}>
            <View style={styles.overviewTop}>
              <View style={styles.cardHeader}>
                <View style={styles.cardHeaderLeft}>
                  <Text style={styles.cardTitle}>Monthly Spending</Text>
                  <Text style={styles.cardSub}>
                    {focusedSlice
                      ? `${focusedSlice.label} · ${focusedSlice.percent}% of spend`
                      : `${summary.transactionCount} transaction${summary.transactionCount === 1 ? "" : "s"}`}
                  </Text>
                </View>
                {focusedSlice ? (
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
                    />
                  </Pressable>
                )}
              </View>

              <View style={styles.donutBody}>
                <DonutChart
                  slices={donutSlices}
                  size={124}
                  strokeWidth={16}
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
                        ? "net credit"
                        : "spent"
                  }
                  activeKey={focusedSlice?.key ?? null}
                  accentColor={focusedSlice?.color}
                  onClearActive={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setFocusedSliceKey(null);
                  }}
                />

                <View style={styles.legendCol}>
                  {topLegend.length === 0 ? (
                    <View style={styles.legendEmpty}>
                      <Text style={styles.legendEmptyText}>
                        No logged spend in{" "}
                        {formatMonthShortLabel(effectiveMonth, {
                          includeYear: true,
                        })}
                        .
                      </Text>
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
                            hitSlop={{ top: 5, bottom: 5 }}
                            onPress={() => {
                              void Haptics.selectionAsync().catch(
                                () => undefined,
                              );
                              if (isFocused) {
                                setDrawerQuery("");
                                setDrawerCategory(item.key);
                              } else {
                                setFocusedSliceKey(item.key);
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
                        <Text style={styles.legendMore}>
                          +{extraSliceCount} more categor
                          {extraSliceCount === 1 ? "y" : "ies"}
                        </Text>
                      ) : null}
                    </>
                  )}
                </View>
              </View>
            </View>

            {/* Docked Joint Yearly Savings Goal progress bar (opens monthly drill-down) */}
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                setYearlyModalOpen(true);
              }}
              style={({ pressed }) => [
                styles.goalDock,
                pressed && styles.goalDockPressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`View ${goalProgress.name} monthly breakdown: ${goalProgress.percent}% complete`}
            >
              <View style={styles.goalTop}>
                <Text style={styles.goalDockTitle} numberOfLines={1}>
                  {goalProgress.name} · {goalProgress.periodLabel}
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
                    size={12}
                    color={COLORS.inkSubtle}
                  />
                </View>
              </View>

              <AnimatedBar
                progress={goalFillFraction}
                height={8}
                borderRadius={4}
                trackColor={COLORS.border}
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
          </View>

          {/* 4. RECENT TRANSACTIONS (clean minimalist feed with View All) */}
          <RecentTransactionsCard
            items={scopedMonthLogged}
            members={members}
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
            onViewAll={() => {
              setDrawerQuery("");
              setDrawerCategory("ALL");
            }}
          />

          {/* 5. EXPENSE CATEGORIES (inset-grouped list) */}
          <View style={styles.sectionBlock}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Categories</Text>
              <Pressable
                onPress={() => {
                  setDrawerQuery("");
                  setDrawerCategory("ALL");
                }}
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
            </View>

            <View style={styles.catGroupCard}>
              {orderedCategories.map((row, idx) => {
                const vis = getCategoryVisual(row.category);
                const isLast = idx === orderedCategories.length - 1;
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
                        <Ionicons name={vis.icon} size={18} color={vis.color} />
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
                            row.isOverBudget
                              ? COLORS.dangerMark
                              : isNearCap
                                ? COLORS.warning
                                : vis.color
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
                                ? "Credit"
                                : `${currencySymbol}0`}
                        </Text>
                      </View>

                      <Ionicons
                        name="chevron-forward"
                        size={15}
                        color={COLORS.inkSubtle}
                      />
                    </Pressable>
                    {!isLast ? <View style={styles.catInsetDivider} /> : null}
                  </View>
                );
              })}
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
        <SafeAreaView style={styles.drawerRoot}>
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
              <Text style={styles.drawerTitle} numberOfLines={1}>
                {drawerCategory === "ALL"
                  ? "All Transactions"
                  : formatCategoryLabel(drawerCategory)}
              </Text>
              <Text style={styles.drawerSub} numberOfLines={1}>
                {formatMonthLabel(effectiveMonth)} · {scopeLabel}
                {isViewingPartner ? " (view only)" : ""}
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
                <Ionicons name="add" size={24} color={COLORS.primary} />
              </Pressable>
            ) : (
              <View style={styles.drawerHeaderBtnRight} />
            )}
          </View>

          <View style={styles.drawerSearchWrap}>
            <Ionicons name="search-outline" size={16} color={COLORS.inkMuted} />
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

          <ScrollView
            contentContainerStyle={styles.drawerScroll}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
          >
            {drawerDayGroups.length === 0 ? (
              <View style={styles.drawerEmpty}>
                <Ionicons
                  name="receipt-outline"
                  size={28}
                  color={COLORS.inkSubtle}
                />
                <Text style={styles.drawerEmptyTitle}>No entries yet</Text>
                <Text style={styles.drawerEmptySub}>
                  No logged entries match this filter in{" "}
                  {formatMonthLabel(effectiveMonth)}.
                </Text>
              </View>
            ) : (
              drawerDayGroups.map((group) => (
                <View key={group.key} style={styles.dayGroup}>
                  <View style={styles.dayHeader}>
                    <Text style={styles.dayTitle}>{group.title}</Text>
                    <Text style={styles.dayTotal}>
                      {group.totalCents < 0
                        ? `+${formatCents(Math.abs(group.totalCents), household.currencyCode)}`
                        : formatCents(group.totalCents, household.currencyCode)}
                    </Text>
                  </View>
                  {group.data.map((item, idx) => {
                    const payer =
                      effectiveScopeKey === "together"
                        ? memberLookup.get(item.memberId)
                        : undefined;
                    return (
                      <TransactionRow
                        key={item.id}
                        item={item}
                        currencyCode={household.currencyCode}
                        payerName={payer?.displayName ?? null}
                        payerColor={
                          payer ? getMemberSummaryColors(payer).color : null
                        }
                        onSort={(t) => transitionDrawerToEditor("approve", t)}
                        onEdit={(t) => transitionDrawerToEditor("edit", t)}
                        grouped
                        isFirst={idx === 0}
                        isLast={idx === group.data.length - 1}
                      />
                    );
                  })}
                </View>
              ))
            )}
          </ScrollView>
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
        currencyCode={household.currencyCode}
        defaultBudgetScope={
          effectiveScopeKey === "together" ? "together" : "personal"
        }
        personalLabel={
          selectedTx
            ? (memberLookup.get(selectedTx.memberId)?.displayName ??
              activeMember?.displayName)
            : activeMember?.displayName
        }
        ownerName={
          selectedTx
            ? (memberLookup.get(selectedTx.memberId)?.displayName ?? null)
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
        onClose={() => setEditorVisible(false)}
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
    maxWidth: 600,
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
    maxWidth: 568,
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
    maxWidth: 600,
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
    borderTopColor: COLORS.obsidianRimTop,
    overflow: "hidden",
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
  },
  capacitySegRow: {
    flex: 1,
    flexDirection: "row",
    height: 10,
    gap: 2,
  },
  capacitySeg: {
    height: 10,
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
    paddingTop: 12,
    paddingBottom: 9,
    gap: 8,
  },
  sectionBlock: {
    marginTop: 8,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    paddingHorizontal: 4,
    marginBottom: 8,
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.4,
  },
  sectionAction: {
    fontSize: 14.5,
    fontWeight: "500",
    color: COLORS.primaryText,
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
    gap: 1,
  },
  legendRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    minHeight: 33,
    paddingHorizontal: 6,
    marginHorizontal: -6,
    borderRadius: RADIUS.sm,
  },
  legendRowFocused: {
    backgroundColor: COLORS.surfaceSubtle,
  },
  legendRowDimmed: {
    opacity: 0.45,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    flexShrink: 0,
  },
  legendName: {
    flex: 1,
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
    width: 32,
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
  legendMore: {
    fontSize: 11.5,
    color: COLORS.inkMuted,
    fontWeight: "500",
    paddingLeft: 15,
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

  // 3. Docked Savings Goal Row
  goalDock: {
    backgroundColor: COLORS.surfaceTinted,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.divider,
    paddingHorizontal: 18,
    paddingVertical: 10,
    gap: 6,
  },
  goalDockPressed: {
    backgroundColor: COLORS.surfaceMuted,
  },
  goalDockTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.inkPrimary,
    flex: 1,
    letterSpacing: -0.1,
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
  dayGroup: { marginBottom: SPACING.sm },
  dayHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: SPACING.md,
    paddingBottom: 6,
    paddingHorizontal: 4,
  },
  dayTitle: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  dayTotal: {
    fontSize: 12.5,
    fontWeight: "600",
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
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
