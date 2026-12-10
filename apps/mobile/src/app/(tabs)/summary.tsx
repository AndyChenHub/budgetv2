import { Ionicons } from "../../components/Icon";
import {
  formatCents,
  type BudgetTransaction,
} from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Animated,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { MonthStrip } from "../../components/MonthStrip";
import { MonthlyTrendChart } from "../../components/MonthlyTrendChart";
import {
  AnimatedBar,
  AnimatedCurrencyText,
  PulsingDot,
  SlidingSegmentedControl,
  SpringPressable,
  useReducedMotion,
  type SegmentedOption,
} from "../../components/Motion";
import { SheetHeader } from "../../components/SheetHeader";
import { TransactionEditorModal } from "../../components/TransactionEditorModal";
import { TransactionRow } from "../../components/TransactionRow";
import { useBudget } from "../../context/BudgetContext";
import { formatCategoryLabel, getCategoryVisual } from "../../lib/categories";
import { getCurrentMonthKey, getLocalTodayIso } from "../../lib/id";
import { formatWholeOrExact } from "../../lib/moneyDraft";
import {
  TOGETHER_ACCENT,
  buildContinuousMonthRange,
  computeCategoryDetailBreakdown,
  computeMonthOverMonthDelta,
  computeMonthlyCashflow,
  computeMonthlySummary,
  computeMonthlyTrend,
  formatCompactCents,
  formatMonthLabel,
  formatMonthShortLabel,
  getAvailableMonths,
  getMemberSummaryColors,
  getYearMonthKeysDesc,
  matchesBudgetViewScope,
  pickDefaultMonthForYear,
  sortCategoriesBySpendDesc,
} from "../../lib/summary";
import {
  canChangeBudgetScope,
  canEditTransaction,
  groupTransactionsByDate,
} from "../../lib/transactions";
import {
  COLORS,
  LAYOUT,
  RADIUS,
  SHADOWS,
  SPACING,
  buildUniqueMemberLabels,
  getCurrencySymbol,
  splitFormattedCurrency,
} from "../../theme";

function formatCompactWithSymbol(
  amountCents: number,
  currencySymbol: string,
): string {
  const formatted = formatCompactCents(amountCents);
  return currencySymbol === "$"
    ? formatted
    : formatted.replace("$", currencySymbol);
}

/** Returns crisp 2-letter initials (preferring an explicit 2-character member code). */
function getMemberInitials(member: {
  displayName: string;
  memberCode?: string | null;
}): string {
  const code = (member.memberCode ?? "").trim().replace(/[^A-Za-z0-9]/g, "");
  if (code.length === 2) return code.toUpperCase();
  const words = member.displayName
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);
  if (words.length >= 2) {
    return `${words[0]![0]}${words[words.length - 1]![0]}`.toUpperCase();
  }
  const single = words[0] ?? "";
  if (single.length >= 2) return single.slice(0, 2).toUpperCase();
  if (code.length === 1) return code.toUpperCase();
  return single ? single.toUpperCase() : "?";
}

function formatMomSpendCopy(
  delta: { direction: "up" | "down" | "flat"; percentChange: number },
  prevMonthKey: string,
): { label: string; accessibilityLabel: string } {
  const shortPrev = formatMonthShortLabel(prevMonthKey);
  const fullPrev = formatMonthLabel(prevMonthKey);
  const absPct = Math.abs(delta.percentChange);
  if (delta.direction === "flat") {
    return {
      label: `Same spend vs ${shortPrev}`,
      accessibilityLabel: `Same spending compared to ${fullPrev}`,
    };
  }
  if (delta.direction === "up") {
    return {
      label: `+${absPct}% spend vs ${shortPrev}`,
      accessibilityLabel: `Spending up ${absPct} percent compared to ${fullPrev}`,
    };
  }
  return {
    label: `−${absPct}% spend vs ${shortPrev}`,
    accessibilityLabel: `Spending down ${absPct} percent compared to ${fullPrev}`,
  };
}

export default function SummaryScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ month?: string }>();
  const {
    mode,
    loading,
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
    refreshing,
    refresh,
    reopenTriageDeck,
    editLogged,
    deleteTransaction,
  } = useBudget();

  const currencySymbol = useMemo(
    () => getCurrencySymbol(household.currencyCode),
    [household.currencyCode],
  );
  const formatCompact = useCallback(
    (cents: number) => formatCompactWithSymbol(cents, currencySymbol),
    [currencySymbol],
  );

  const reducedMotion = useReducedMotion();
  const scrollY = useRef(new Animated.Value(0)).current;
  const todayIso = getLocalTodayIso();
  const currentMonth = getCurrentMonthKey();
  const dataMonths = useMemo(
    () => getAvailableMonths(transactions, currentMonth),
    [transactions, currentMonth],
  );
  const monthRange = useMemo(
    () => buildContinuousMonthRange(dataMonths, currentMonth),
    [dataMonths, currentMonth],
  );
  const months = monthRange.monthsDesc;
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [memberScope, setMemberScope] = useState<string>("all");
  const [showUnusedCategories, setShowUnusedCategories] = useState(false);
  const [focusedHeroBarKey, setFocusedHeroBarKey] = useState<string | null>(
    null,
  );
  const [focusedMixCategory, setFocusedMixCategory] = useState<string | null>(
    null,
  );
  const [focusedSplitMemberId, setFocusedSplitMemberId] = useState<
    string | null
  >(null);
  const [detailCategory, setDetailCategory] = useState<string | null>(null);
  const [detailQuery, setDetailQuery] = useState("");
  const deferredDetailQuery = useDeferredValue(detailQuery);
  const [editingTx, setEditingTx] = useState<BudgetTransaction | null>(null);
  const pendingEditTxRef = useRef<BudgetTransaction | null>(null);
  const pendingReturnCatRef = useRef<string | null>(null);
  const pendingOpenSettingsRef = useRef(false);
  const pendingSettingsScopeRef = useRef<"personal" | "together">("personal");
  const lastAppliedMonthParamRef = useRef<string | null>(null);
  const returnCategoryRef = useRef<string | null>(null);
  const modalTransitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "err" } | null>(
    null,
  );
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const requested =
      typeof params.month === "string" ? params.month.trim() : "";
    if (!requested) {
      lastAppliedMonthParamRef.current = null;
      return;
    }
    if (requested === lastAppliedMonthParamRef.current) return;
    if (months.includes(requested)) {
      lastAppliedMonthParamRef.current = requested;
      setSelectedMonth(requested);
      router.setParams({ month: undefined });
    }
  }, [params.month, months, router]);

  useEffect(() => {
    setDetailCategory(null);
    setDetailQuery("");
    setEditingTx(null);
    setShowUnusedCategories(false);
    setFocusedHeroBarKey(null);
    setFocusedMixCategory(null);
    setFocusedSplitMemberId(null);
    pendingEditTxRef.current = null;
    pendingReturnCatRef.current = null;
    pendingOpenSettingsRef.current = false;
    returnCategoryRef.current = null;
  }, [activeMember?.id]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (modalTransitionTimerRef.current) {
        clearTimeout(modalTransitionTimerRef.current);
      }
    };
  }, []);

  function showToast(text: string, tone: "ok" | "err" = "ok") {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ text, tone });
    toastTimerRef.current = setTimeout(() => setToast(null), 3200);
  }

  const effectiveMonth = months.includes(selectedMonth)
    ? selectedMonth
    : currentMonth;
  const currentYear = Number(currentMonth.slice(0, 4));
  const selectedYear = Number(effectiveMonth.slice(0, 4)) || currentYear;
  const availableYearsDesc = useMemo(() => {
    const set = new Set<number>([currentYear, selectedYear, ...monthRange.yearsDesc]);
    return Array.from(set).sort((a, b) => b - a);
  }, [currentYear, selectedYear, monthRange.yearsDesc]);
  const selectedYearIdx = Math.max(0, availableYearsDesc.indexOf(selectedYear));
  const olderYear = availableYearsDesc[selectedYearIdx + 1] ?? null;
  const newerYear =
    selectedYearIdx > 0 ? (availableYearsDesc[selectedYearIdx - 1] ?? null) : null;
  const yearPrefix = `${String(selectedYear).padStart(4, "0")}-`;
  const yearDataMonths = useMemo(
    () => dataMonths.filter((m) => m.startsWith(yearPrefix)),
    [dataMonths, yearPrefix],
  );
  const yearMonthsDesc = useMemo(
    () => getYearMonthKeysDesc(selectedYear, yearDataMonths, currentMonth),
    [selectedYear, yearDataMonths, currentMonth],
  );
  const yearAnchorMonth =
    selectedYear === currentYear
      ? currentMonth
      : (yearMonthsDesc[0] ?? `${yearPrefix}12`);
  const yearMonthIdx = Math.max(0, yearMonthsDesc.indexOf(effectiveMonth));
  const prevMonthKey = yearMonthsDesc[yearMonthIdx + 1] ?? null;

  const handleSelectYear = useCallback(
    (nextYear: number) => {
      void Haptics.selectionAsync().catch(() => undefined);
      setFocusedHeroBarKey(null);
      setFocusedMixCategory(null);
      setFocusedSplitMemberId(null);
      setSelectedMonth(pickDefaultMonthForYear(nextYear, dataMonths, currentMonth));
    },
    [dataMonths, currentMonth],
  );

  const handleSelectMonth = useCallback((monthKey: string) => {
    setFocusedHeroBarKey(null);
    setFocusedMixCategory(null);
    setFocusedSplitMemberId(null);
    setSelectedMonth(monthKey);
  }, []);

  const handleSelectScope = useCallback((scopeKey: string) => {
    setFocusedHeroBarKey(null);
    setFocusedMixCategory(null);
    setFocusedSplitMemberId(null);
    setMemberScope(scopeKey);
  }, []);

  const memberLookup = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members],
  );
  const effectiveMemberScope = useMemo(() => {
    if (memberScope === "all" || memberScope === "together") return memberScope;
    return memberLookup.has(memberScope) ? memberScope : "all";
  }, [memberScope, memberLookup]);
  const isTogetherScope = effectiveMemberScope === "together";
  const isMultiMemberScope = effectiveMemberScope === "all" || isTogetherScope;
  const scopedMember = isMultiMemberScope
    ? null
    : (memberLookup.get(effectiveMemberScope) ?? null);

  const summary = useMemo(
    () =>
      computeMonthlySummary(transactions, members, effectiveMonth, {
        categories: household.categories,
        scopeKey: effectiveMemberScope,
        sharedCategoryBudgets: household.sharedCategoryBudgets,
      }),
    [
      transactions,
      members,
      effectiveMonth,
      household.categories,
      household.sharedCategoryBudgets,
      effectiveMemberScope,
    ],
  );

  const prevSummary = useMemo(
    () =>
      prevMonthKey
        ? computeMonthlySummary(transactions, members, prevMonthKey, {
            categories: household.categories,
            scopeKey: effectiveMemberScope,
            sharedCategoryBudgets: household.sharedCategoryBudgets,
          })
        : null,
    [
      transactions,
      members,
      prevMonthKey,
      household.categories,
      household.sharedCategoryBudgets,
      effectiveMemberScope,
    ],
  );

  const monthlyCashflow = useMemo(
    () =>
      computeMonthlyCashflow(
        transactions,
        recurringItems,
        effectiveMonth,
        effectiveMemberScope,
      ),
    [transactions, recurringItems, effectiveMonth, effectiveMemberScope],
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

  const trendPoints = useMemo(
    () =>
      computeMonthlyTrend(transactions, members, yearMonthsDesc, {
        scopeKey: effectiveMemberScope,
        sharedCategoryBudgets: household.sharedCategoryBudgets,
        maxMonths: 12,
      }),
    [
      transactions,
      members,
      yearMonthsDesc,
      effectiveMemberScope,
      household.sharedCategoryBudgets,
    ],
  );
  const yearHasTrendData = useMemo(
    () => trendPoints.some((p) => p.count > 0 || p.totalCents !== 0),
    [trendPoints],
  );

  const scopedUnsortedCount =
    activeMember &&
    (effectiveMemberScope === "all" ||
      effectiveMemberScope === activeMember.id)
      ? myUnsortedCount
      : 0;

  const sortedCategories = useMemo(
    () => sortCategoriesBySpendDesc(summary.byCategory),
    [summary.byCategory],
  );

  const { activeCategories, idleCategories } = useMemo(() => {
    const active: typeof sortedCategories = [];
    const idle: typeof sortedCategories = [];
    for (const row of sortedCategories) {
      if (row.totalCents === 0 && row.count === 0 && row.budgetCents === 0) {
        idle.push(row);
      } else {
        active.push(row);
      }
    }
    return { activeCategories: active, idleCategories: idle };
  }, [sortedCategories]);

  const visibleCategories =
    activeCategories.length === 0 || showUnusedCategories
      ? sortedCategories
      : activeCategories;
  const canToggleUnusedCategories =
    activeCategories.length > 0 && idleCategories.length > 0;

  const sharedBudgetTotalCents = useMemo(
    () =>
      Object.values(household.sharedCategoryBudgets ?? {}).reduce(
        (sum, v) => (Number.isSafeInteger(v) && v > 0 ? sum + v : sum),
        0,
      ),
    [household.sharedCategoryBudgets],
  );

  const positiveSpendCategories = useMemo(
    () => sortedCategories.filter((r) => r.totalCents > 0),
    [sortedCategories],
  );
  const focusedMixRow = useMemo(
    () =>
      focusedMixCategory
        ? (positiveSpendCategories.find((r) => r.category === focusedMixCategory) ??
          null)
        : null,
    [focusedMixCategory, positiveSpendCategories],
  );
  const positiveSpendSum = useMemo(
    () => positiveSpendCategories.reduce((s, r) => s + r.totalCents, 0),
    [positiveSpendCategories],
  );
  const topCategoryRow = useMemo(
    () =>
      positiveSpendCategories.reduce<
        (typeof positiveSpendCategories)[number] | null
      >(
        (best, row) => (!best || row.totalCents > best.totalCents ? row : best),
        null,
      ),
    [positiveSpendCategories],
  );

  const purchaseStats = useMemo(() => {
    let expenseCount = 0;
    let grossExpenseCents = 0;
    for (const tx of transactions) {
      if (tx.status !== "logged" || !tx.txDate.startsWith(effectiveMonth)) {
        continue;
      }
      if (!matchesBudgetViewScope(tx, effectiveMemberScope)) continue;
      if (tx.amountCents > 0) {
        expenseCount += 1;
        grossExpenseCents += tx.amountCents;
      }
    }
    return {
      expenseCount,
      avgExpenseCents:
        expenseCount > 0 ? Math.round(grossExpenseCents / expenseCount) : 0,
    };
  }, [transactions, effectiveMonth, effectiveMemberScope]);

  const scopedMemberPalette = useMemo(
    () =>
      isTogetherScope
        ? TOGETHER_ACCENT
        : scopedMember
          ? getMemberSummaryColors(scopedMember)
          : null,
    [isTogetherScope, scopedMember],
  );

  const uniqueMemberLabels = useMemo(
    () => buildUniqueMemberLabels(members),
    [members],
  );

  const memberSegmentOptions = useMemo<ReadonlyArray<SegmentedOption>>(
    () => [
      { key: "all", label: "All" },
      { key: "together", label: "Together", dotColor: TOGETHER_ACCENT.color },
      ...members.map((m) => ({
        key: m.id,
        label: uniqueMemberLabels.get(m.id) ?? m.displayName,
        dotColor: getMemberSummaryColors(m).color,
      })),
    ],
    [members, uniqueMemberLabels],
  );

  const trendLegendMembers = useMemo(
    () =>
      members.map((m) => ({
        memberId: m.id,
        displayName: uniqueMemberLabels.get(m.id) ?? m.displayName,
        color: getMemberSummaryColors(m).color,
      })),
    [members, uniqueMemberLabels],
  );

  /** Member summary rows in stable household order. */
  const orderedMemberTotals = useMemo(() => {
    const byId = new Map(summary.byMember.map((r) => [r.memberId, r]));
    return members
      .map((m) => byId.get(m.id))
      .filter((r): r is NonNullable<typeof r> => Boolean(r));
  }, [members, summary.byMember]);

  const positiveMemberTotals = useMemo(
    () => orderedMemberTotals.filter((r) => r.totalCents > 0),
    [orderedMemberTotals],
  );
  const positiveMemberSum = useMemo(
    () => positiveMemberTotals.reduce((s, r) => s + r.totalCents, 0),
    [positiveMemberTotals],
  );

  const categoryDetail = useMemo(
    () =>
      detailCategory
        ? computeCategoryDetailBreakdown(
            transactions,
            members,
            effectiveMonth,
            detailCategory,
            {
              scopeKey: effectiveMemberScope,
              sharedCategoryBudgets: household.sharedCategoryBudgets,
              activeMemberId: activeMember?.id ?? null,
              previousMonthKey: prevMonthKey,
            },
          )
        : null,
    [
      detailCategory,
      transactions,
      members,
      effectiveMonth,
      effectiveMemberScope,
      household.sharedCategoryBudgets,
      activeMember?.id,
      prevMonthKey,
    ],
  );

  const filteredDetailTx = useMemo(() => {
    if (!categoryDetail) return [];
    const q = deferredDetailQuery.trim().toLowerCase();
    if (!q) return categoryDetail.visibleTransactions;
    return categoryDetail.visibleTransactions.filter((t) =>
      t.description.toLowerCase().includes(q),
    );
  }, [categoryDetail, deferredDetailQuery]);

  const detailDayGroups = useMemo(
    () => groupTransactionsByDate(filteredDetailTx, todayIso),
    [filteredDetailTx, todayIso],
  );

  function openCategoryBreakdown(category: string) {
    void Haptics.selectionAsync().catch(() => undefined);
    setDetailQuery("");
    setDetailCategory(category);
  }

  function flushPendingEdit() {
    if (modalTransitionTimerRef.current) {
      clearTimeout(modalTransitionTimerRef.current);
      modalTransitionTimerRef.current = null;
    }
    if (pendingOpenSettingsRef.current) {
      pendingOpenSettingsRef.current = false;
      router.push({
        pathname: "/(tabs)/settings",
        params: { sheet: "budgets", scope: pendingSettingsScopeRef.current },
      } as never);
      return;
    }
    const next = pendingEditTxRef.current;
    if (next) {
      pendingEditTxRef.current = null;
      setEditingTx(next);
    }
  }

  function flushPendingEditorReturn() {
    if (modalTransitionTimerRef.current) {
      clearTimeout(modalTransitionTimerRef.current);
      modalTransitionTimerRef.current = null;
    }
    const prevCat = pendingReturnCatRef.current;
    if (prevCat) {
      pendingReturnCatRef.current = null;
      setDetailCategory(prevCat);
    }
  }

  function startEditFromBreakdown(tx: BudgetTransaction) {
    returnCategoryRef.current = detailCategory;
    if (Platform.OS === "ios") {
      // Wait for iOS pageSheet dismissal before presenting the editor modal.
      pendingEditTxRef.current = tx;
      setDetailCategory(null);
      if (modalTransitionTimerRef.current) {
        clearTimeout(modalTransitionTimerRef.current);
      }
      modalTransitionTimerRef.current = setTimeout(flushPendingEdit, 320);
    } else {
      setDetailCategory(null);
      setEditingTx(tx);
    }
  }

  function handleCloseEditor() {
    setEditingTx(null);
    const prevCat = returnCategoryRef.current;
    returnCategoryRef.current = null;
    if (prevCat) {
      if (Platform.OS === "ios") {
        pendingReturnCatRef.current = prevCat;
        if (modalTransitionTimerRef.current) {
          clearTimeout(modalTransitionTimerRef.current);
        }
        modalTransitionTimerRef.current = setTimeout(
          flushPendingEditorReturn,
          320,
        );
      } else {
        setDetailCategory(prevCat);
      }
    }
  }

  const budgetScopeParam: "personal" | "together" = isTogetherScope
    ? "together"
    : "personal";

  function openBudgetsInSettings() {
    returnCategoryRef.current = null;
    if (Platform.OS === "ios" && detailCategory !== null) {
      pendingSettingsScopeRef.current = budgetScopeParam;
      pendingOpenSettingsRef.current = true;
      setDetailCategory(null);
      if (modalTransitionTimerRef.current) {
        clearTimeout(modalTransitionTimerRef.current);
      }
      modalTransitionTimerRef.current = setTimeout(flushPendingEdit, 320);
      return;
    }
    setDetailCategory(null);
    router.push({
      pathname: "/(tabs)/settings",
      params: { sheet: "budgets", scope: budgetScopeParam },
    } as never);
  }

  const hasAnyBudget = summary.totalBudgetCents > 0;
  const overallOver = hasAnyBudget && summary.leftToSpendCents < 0;
  const overallPct = hasAnyBudget
    ? Math.max(
        0,
        Math.round((summary.totalCents / summary.totalBudgetCents) * 100),
      )
    : 0;
  const heroIsCredit = summary.totalCents < 0;
  const heroBarFraction = hasAnyBudget
    ? Math.min(Math.max(overallPct, summary.totalCents > 0 ? 3 : 0), 100) / 100
    : positiveSpendSum > 0
      ? 1
      : 0;
  const scopeShortLabel = isTogetherScope
    ? "Together"
    : scopedMember
      ? (uniqueMemberLabels.get(scopedMember.id) ?? scopedMember.displayName)
      : "All";
  const headerChipLabel = hasAnyBudget
    ? overallOver
      ? `${scopeShortLabel} · ${formatCompact(Math.abs(summary.leftToSpendCents))} over`
      : `${scopeShortLabel} · ${formatCompact(summary.leftToSpendCents)} left`
    : `${scopeShortLabel} · ${heroIsCredit ? "+" : ""}${formatCompact(Math.abs(summary.totalCents))}`;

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

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.topHeader}>
        <View style={styles.titleCluster}>
          <Text style={styles.title} accessibilityRole="header" numberOfLines={1}>
            Summary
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
                overallOver && styles.headerChipOver,
                {
                  opacity: headerChipOpacity,
                  transform: reducedMotion
                    ? []
                    : [{ translateY: headerChipTranslateY }],
                },
              ]}
            >
              <Text style={styles.headerChipText} numberOfLines={1}>
                {headerChipLabel}
              </Text>
            </Animated.View>
          </View>
        </View>
      </View>

      {toast ? (
        <View style={styles.toastPinnedWrap}>
          <View
            style={[
              styles.toast,
              toast.tone === "err" ? styles.toastErr : styles.toastOk,
            ]}
            accessibilityRole="alert"
          >
            <Ionicons
              name={toast.tone === "err" ? "alert-circle" : "checkmark-circle"}
              size={15}
              color={toast.tone === "err" ? COLORS.danger : COLORS.primary}
            />
            <Text
              style={[
                styles.toastText,
                toast.tone === "err" ? styles.toastTextErr : styles.toastTextOk,
              ]}
            >
              {toast.text}
            </Text>
          </View>
        </View>
      ) : null}

      {loading && transactions.length === 0 ? (
        <View style={styles.loadingCenter}>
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
              styles.statusWarnBanner,
              pressed && styles.pressedFade,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`${conflictNotice}. Tap to dismiss.`}
          >
            <Ionicons name="alert-circle" size={15} color={COLORS.warning} />
            <Text style={styles.statusWarnText}>{conflictNotice}</Text>
            <Ionicons name="close" size={14} color={COLORS.warning} />
          </Pressable>
        ) : null}

        {rejectedNotice ? (
          <Pressable
            onPress={clearRejectedNotice}
            style={({ pressed }) => [
              styles.statusErrBanner,
              pressed && styles.pressedFade,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`${rejectedNotice}. Tap to dismiss.`}
          >
            <Ionicons name="close-circle" size={15} color={COLORS.danger} />
            <Text style={styles.statusErrText}>{rejectedNotice}</Text>
            <Ionicons name="close" size={14} color={COLORS.danger} />
          </Pressable>
        ) : null}

        {storageWarning ? (
          <Pressable
            onPress={clearStorageWarning}
            style={({ pressed }) => [
              styles.statusWarnBanner,
              pressed && styles.pressedFade,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`${storageWarning}. Tap to dismiss.`}
          >
            <Ionicons name="warning-outline" size={15} color={COLORS.warning} />
            <Text style={styles.statusWarnText}>{storageWarning}</Text>
            <Ionicons name="close" size={14} color={COLORS.warning} />
          </Pressable>
        ) : null}

        {queuedMutations.length > 0
          ? (() => {
              const hasDeferred = queuedMutations.some((q) => q.attempts > 0);
              const activelySyncing = syncingQueue || !hasDeferred;
              const n = queuedMutations.length;
              return activelySyncing ? (
                <View style={styles.statusInfoBanner}>
                  <Ionicons
                    name="sync-outline"
                    size={14}
                    color={COLORS.info}
                  />
                  <Text style={styles.statusInfoText}>
                    Syncing {n} update{n === 1 ? "" : "s"} in background…
                  </Text>
                </View>
              ) : (
                <Pressable
                  onPress={() => void flushOfflineQueue()}
                  style={({ pressed }) => [
                    styles.statusInfoBanner,
                    pressed && styles.pressedFade,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Retry syncing ${n} queued updates`}
                >
                  <Ionicons
                    name="cloud-offline-outline"
                    size={14}
                    color={COLORS.info}
                  />
                  <Text style={styles.statusInfoText}>
                    {n} update{n === 1 ? "" : "s"} queued offline — tap to retry
                  </Text>
                </Pressable>
              );
            })()
          : null}

        {error ? (
          <Pressable
            onPress={() => void refresh()}
            disabled={refreshing}
            style={({ pressed }) => [
              styles.statusErrBanner,
              pressed && styles.pressedFade,
            ]}
            accessibilityRole="button"
            accessibilityState={{ disabled: refreshing, busy: refreshing }}
            accessibilityLabel="Could not load summary data. Tap to retry."
          >
            <Ionicons
              name="alert-circle-outline"
              size={15}
              color={COLORS.danger}
            />
            <Text style={styles.statusErrText}>
              Couldn&apos;t refresh summary right now.
            </Text>
            <Text style={styles.statusRetryText}>
              {refreshing ? "Retrying…" : "Retry"}
            </Text>
          </Pressable>
        ) : null}

        <View style={styles.periodBarRow}>
          <View style={styles.monthStripFlex}>
            <MonthStrip
              months={yearMonthsDesc}
              dataMonths={yearDataMonths}
              currentMonth={yearAnchorMonth}
              selectedMonth={effectiveMonth}
              onSelect={handleSelectMonth}
              horizontalPadding={0}
              hideYearInLabel
            />
          </View>
          <View
            style={styles.yearStepper}
            accessibilityRole="adjustable"
            accessibilityLabel={`Summary year ${selectedYear}`}
          >
            <SpringPressable
              onPress={() => {
                if (olderYear !== null) handleSelectYear(olderYear);
              }}
              disabled={olderYear === null}
              hitSlop={6}
              scaleTo={0.89}
              haptic="selection"
              contentStyle={[
                styles.yearNavBtn,
                olderYear === null && styles.yearNavBtnDisabled,
              ]}
              accessibilityRole="button"
              accessibilityLabel={
                olderYear !== null
                  ? `Previous year, ${olderYear}`
                  : "No earlier year available"
              }
              accessibilityState={{ disabled: olderYear === null }}
            >
              <Ionicons
                name="chevron-back"
                size={14}
                color={olderYear !== null ? COLORS.inkSecondary : COLORS.inkSubtle}
                importantForAccessibility="no"
              />
            </SpringPressable>
            <Text style={styles.yearStepperText}>{selectedYear}</Text>
            <SpringPressable
              onPress={() => {
                if (newerYear !== null) handleSelectYear(newerYear);
              }}
              disabled={newerYear === null}
              hitSlop={6}
              scaleTo={0.89}
              haptic="selection"
              contentStyle={[
                styles.yearNavBtn,
                newerYear === null && styles.yearNavBtnDisabled,
              ]}
              accessibilityRole="button"
              accessibilityLabel={
                newerYear !== null
                  ? `Next year, ${newerYear}`
                  : "Already viewing latest year"
              }
              accessibilityState={{ disabled: newerYear === null }}
            >
              <Ionicons
                name="chevron-forward"
                size={14}
                color={newerYear !== null ? COLORS.inkSecondary : COLORS.inkSubtle}
                importantForAccessibility="no"
              />
            </SpringPressable>
          </View>
        </View>
        {selectedYear !== currentYear ? (
          <View style={styles.jumpCurrentYearRow}>
            <Text style={styles.jumpCurrentYearHint}>
              Viewing {selectedYear} budgets &amp; trends
            </Text>
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                handleSelectMonth(currentMonth);
              }}
              hitSlop={8}
              style={({ pressed }) => pressed && styles.pressedFade}
              accessibilityRole="button"
              accessibilityLabel={`Return to ${formatMonthLabel(currentMonth)}`}
            >
              <Text style={styles.jumpCurrentYearLink}>Back to {currentYear}</Text>
            </Pressable>
          </View>
        ) : null}

        <SlidingSegmentedControl
          options={memberSegmentOptions}
          selectedKey={effectiveMemberScope}
          onSelect={handleSelectScope}
          variant="light"
        />

        {myUnsortedCount > 0 ? (
          <SpringPressable
            onPress={() => {
              reopenTriageDeck();
              router.push("/(tabs)");
            }}
            scaleTo={0.985}
            haptic="selection"
            contentStyle={styles.pendingBanner}
            accessibilityRole="button"
            accessibilityLabel={`Sort your ${myUnsortedCount} pending transaction${myUnsortedCount === 1 ? "" : "s"}`}
          >
            <View style={styles.pendingLeft}>
              <PulsingDot color={COLORS.tint} size={8} />
              <Text style={styles.pendingText}>
                Your {myUnsortedCount} pending transaction
                {myUnsortedCount === 1 ? "" : "s"} to sort
              </Text>
            </View>
            <Ionicons
              name="chevron-forward"
              size={15}
              color={COLORS.primaryText}
            />
          </SpringPressable>
        ) : null}

        {/* OBSIDIAN HERO SPEND SLAB */}
        <Animated.View
          style={[
            styles.obsidianShadowWrap,
            !reducedMotion && {
              opacity: heroOpacity,
              transform: [{ translateY: heroTranslateY }, { scale: heroScale }],
            },
          ]}
        >
          <View
            style={[
              styles.obsidianHeroCard,
              scopedMemberPalette && styles.obsidianHeroCardScoped,
            ]}
          >
            {scopedMemberPalette ? (
              <View
                pointerEvents="none"
                style={[
                  styles.obsidianHeroAccentBar,
                  { backgroundColor: scopedMemberPalette.color },
                ]}
              />
            ) : null}
            <View style={styles.obsidianHeroBody}>
              <View style={styles.heroTopRow}>
                <View style={styles.heroLabelRow}>
                  {scopedMemberPalette ? (
                    <View
                      style={[
                        styles.heroMemberDot,
                        { backgroundColor: scopedMemberPalette.color },
                      ]}
                    />
                  ) : null}
                  <Text style={styles.obsidianHeroLabel}>
                    {isTogetherScope
                      ? "Together Spend"
                      : scopedMember
                        ? `${scopedMember.displayName}'s Personal`
                        : "All Household"}
                  </Text>
                </View>
                {momDelta && prevMonthKey
                  ? (() => {
                      const momCopy = formatMomSpendCopy(momDelta, prevMonthKey);
                      return (
                        <View
                          accessible
                          accessibilityLabel={momCopy.accessibilityLabel}
                          style={[
                            styles.deltaPill,
                            momDelta.direction === "down"
                              ? styles.obsidianDeltaDown
                              : momDelta.direction === "up"
                                ? styles.obsidianDeltaUp
                                : styles.obsidianDeltaFlat,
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
                              styles.deltaText,
                              momDelta.direction === "down"
                                ? styles.obsidianUnder
                                : momDelta.direction === "up"
                                  ? styles.obsidianOver
                                  : styles.obsidianFlatText,
                            ]}
                          >
                            {momCopy.label}
                          </Text>
                        </View>
                      );
                    })()
                  : null}
              </View>

              <AnimatedCurrencyText
                cents={Math.abs(summary.totalCents)}
                currencyCode={household.currencyCode}
                prefix={heroIsCredit ? "+" : ""}
                style={[
                  styles.obsidianHeroValue,
                  heroIsCredit && styles.obsidianUnder,
                ]}
                centsStyle={[
                  styles.obsidianHeroCents,
                  heroIsCredit && styles.obsidianUnder,
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.72}
              />

              <Text style={styles.obsidianHeroSub}>
                {summary.transactionCount} transaction
                {summary.transactionCount === 1 ? "" : "s"}
                {summary.refundTotalCents < 0
                  ? ` · ${formatCents(Math.abs(summary.refundTotalCents), household.currencyCode)} refunded`
                  : ""}
                {scopedUnsortedCount > 0
                  ? ` · ${scopedUnsortedCount} pending`
                  : ""}
              </Text>

              {hasAnyBudget || positiveSpendSum > 0 ? (() => {
                const fillPct = Math.round(
                  Math.max(0, Math.min(1, heroBarFraction)) * 1000,
                ) / 10;
                const focusedHeroMember =
                  isMultiMemberScope && focusedHeroBarKey
                    ? (positiveMemberTotals.find(
                        (m) => m.memberId === focusedHeroBarKey,
                      ) ?? null)
                    : null;
                const showSingleHeroCallout =
                  !isMultiMemberScope && focusedHeroBarKey === "__scope__";
                return (
                  <View style={styles.obsidianBarWrap}>
                    <View style={styles.obsidianBarTrack}>
                      {isMultiMemberScope && positiveMemberTotals.length > 0 ? (
                        <View
                          style={[
                            styles.obsidianSegRow,
                            { width: `${fillPct}%` },
                          ]}
                        >
                          {positiveMemberTotals.map((mRow, mIdx) => {
                            const pal = getMemberSummaryColors(mRow);
                            const isDimmed =
                              focusedHeroMember !== null &&
                              focusedHeroMember.memberId !== mRow.memberId;
                            const sharePct =
                              positiveMemberSum > 0
                                ? Math.round(
                                    (mRow.totalCents / positiveMemberSum) * 100,
                                  )
                                : 0;
                            return (
                              <Pressable
                                key={mRow.memberId}
                                onPress={() => {
                                  void Haptics.selectionAsync().catch(
                                    () => undefined,
                                  );
                                  setFocusedHeroBarKey((prev) =>
                                    prev === mRow.memberId ? null : mRow.memberId,
                                  );
                                }}
                                hitSlop={{ top: 10, bottom: 10 }}
                                style={[
                                  styles.obsidianSeg,
                                  mIdx === 0 && styles.segCapLeft,
                                  mIdx === positiveMemberTotals.length - 1 &&
                                    styles.segCapRight,
                                  {
                                    flexGrow: Math.max(mRow.totalCents, 1),
                                    backgroundColor: pal.color,
                                    opacity: isDimmed ? 0.34 : 1,
                                  },
                                ]}
                                accessibilityRole="button"
                                accessibilityLabel={`${mRow.displayName}: ${formatCents(mRow.totalCents, household.currencyCode)}, ${sharePct}% of spend`}
                              />
                            );
                          })}
                        </View>
                      ) : fillPct > 0 ? (
                        <Pressable
                          onPress={() => {
                            void Haptics.selectionAsync().catch(() => undefined);
                            setFocusedHeroBarKey((prev) =>
                              prev === "__scope__" ? null : "__scope__",
                            );
                          }}
                          hitSlop={{ top: 10, bottom: 10 }}
                          style={[
                            styles.obsidianSeg,
                            styles.segCapLeft,
                            styles.segCapRight,
                            {
                              width: `${fillPct}%`,
                              backgroundColor: scopedMemberPalette
                                ? scopedMemberPalette.color
                                : COLORS.primary,
                            },
                          ]}
                          accessibilityRole="button"
                          accessibilityLabel={`Inspect bar: ${formatCents(summary.totalCents, household.currencyCode)}${hasAnyBudget ? `, ${overallPct}% of budget` : ""}`}
                        />
                      ) : null}
                    </View>
                    {focusedHeroMember ? (() => {
                      const pal = getMemberSummaryColors(focusedHeroMember);
                      const sharePct =
                        positiveMemberSum > 0
                          ? Math.round(
                              (focusedHeroMember.totalCents / positiveMemberSum) *
                                100,
                            )
                          : 0;
                      const capPct =
                        focusedHeroMember.budgetCents > 0
                          ? Math.round(
                              (focusedHeroMember.totalCents /
                                focusedHeroMember.budgetCents) *
                                100,
                            )
                          : null;
                      return (
                        <Pressable
                          onPress={() => setFocusedHeroBarKey(null)}
                          style={styles.obsidianCallout}
                          accessibilityRole="button"
                          accessibilityLabel="Dismiss bar readout"
                        >
                          <View style={styles.calloutLeft}>
                            <View
                              style={[
                                styles.heroMemberDot,
                                { backgroundColor: pal.color },
                              ]}
                            />
                            <Text style={styles.obsidianCalloutLabel} numberOfLines={1}>
                              {focusedHeroMember.displayName}
                            </Text>
                            <Text style={styles.obsidianCalloutVal} numberOfLines={1}>
                              {formatCents(
                                focusedHeroMember.totalCents,
                                household.currencyCode,
                              )}{" "}
                              · {sharePct}%
                              {capPct !== null ? ` (${capPct}% of cap)` : ""}
                            </Text>
                          </View>
                          <Ionicons
                            name="close"
                            size={13}
                            color={COLORS.obsidianInkSecondary}
                          />
                        </Pressable>
                      );
                    })() : showSingleHeroCallout ? (
                      <Pressable
                        onPress={() => setFocusedHeroBarKey(null)}
                        style={styles.obsidianCallout}
                        accessibilityRole="button"
                        accessibilityLabel="Dismiss bar readout"
                      >
                        <View style={styles.calloutLeft}>
                          <View
                            style={[
                              styles.heroMemberDot,
                              {
                                backgroundColor: scopedMemberPalette
                                  ? scopedMemberPalette.color
                                  : COLORS.primary,
                              },
                            ]}
                          />
                          <Text style={styles.obsidianCalloutLabel} numberOfLines={1}>
                            {isTogetherScope
                              ? "Together"
                              : (scopedMember?.displayName ?? "All")}
                          </Text>
                          <Text style={styles.obsidianCalloutVal} numberOfLines={1}>
                            {formatCents(
                              summary.totalCents,
                              household.currencyCode,
                            )}
                            {hasAnyBudget ? ` · ${overallPct}% of cap` : ""}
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
                );
              })() : null}

              {isMultiMemberScope && orderedMemberTotals.length > 0 ? (
                <View style={styles.heroMemberStrip}>
                  {orderedMemberTotals.map((mRow) => {
                    const pal = getMemberSummaryColors(mRow);
                    const sharePct =
                      positiveMemberSum > 0 && mRow.totalCents > 0
                        ? Math.round(
                            (mRow.totalCents / positiveMemberSum) * 100,
                          )
                        : 0;
                    const isCredit = mRow.totalCents < 0;
                    return (
                      <SpringPressable
                        key={mRow.memberId}
                        onPress={() => setMemberScope(mRow.memberId)}
                        scaleTo={0.97}
                        haptic="selection"
                        style={styles.heroMemberPillSlot}
                        contentStyle={[
                          styles.heroMemberPill,
                          {
                            backgroundColor: pal.darkBg,
                            borderColor: pal.darkBorder,
                          },
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel={`Focus ${mRow.displayName}: ${formatCents(mRow.totalCents, household.currencyCode)} (${sharePct}%)`}
                      >
                        <View style={styles.heroMemberPillTop}>
                          <View
                            style={[
                              styles.heroMemberDot,
                              { backgroundColor: pal.color },
                            ]}
                          />
                          <Text
                            style={styles.heroMemberName}
                            numberOfLines={1}
                          >
                            {mRow.displayName}
                          </Text>
                          {sharePct > 0 ? (
                            <Text style={styles.heroMemberPct}>
                              {sharePct}%
                            </Text>
                          ) : null}
                        </View>
                        <Text
                          style={[
                            styles.heroMemberAmt,
                            { color: pal.darkText },
                          ]}
                          numberOfLines={1}
                        >
                          {isCredit ? "+" : ""}
                          {formatCents(
                            Math.abs(mRow.totalCents),
                            household.currencyCode,
                          )}
                        </Text>
                      </SpringPressable>
                    );
                  })}
                </View>
              ) : null}
            </View>

            {hasAnyBudget ? (
              <View style={styles.obsidianStatsRow}>
                <View style={styles.heroStat}>
                  <Text style={styles.obsidianStatLabel}>Budget</Text>
                  <Text style={styles.obsidianStatValue} numberOfLines={1}>
                    {formatCents(
                      summary.totalBudgetCents,
                      household.currencyCode,
                    )}
                  </Text>
                </View>
                <View style={styles.obsidianStatDivider} />
                <View style={styles.heroStatCenter}>
                  <Text style={styles.obsidianStatLabel}>Used</Text>
                  <Text style={styles.obsidianStatValue} numberOfLines={1}>
                    {overallPct}%
                  </Text>
                </View>
                <View style={styles.obsidianStatDivider} />
                <View style={styles.heroStatRight}>
                  <Text style={styles.obsidianStatLabel}>
                    {overallOver ? "Over" : "Left"}
                  </Text>
                  <Text
                    style={[
                      styles.obsidianStatValue,
                      overallOver ? styles.obsidianOver : styles.obsidianUnder,
                    ]}
                    numberOfLines={1}
                  >
                    {formatCents(
                      Math.abs(summary.leftToSpendCents),
                      household.currencyCode,
                    )}
                  </Text>
                </View>
              </View>
            ) : null}
          </View>
        </Animated.View>

        {/* RECURRING BASELINE CASHFLOW STRIP */}
        {hasRecurringBaseline ? (
          <Pressable
            onPress={() =>
              router.push({
                pathname: "/(tabs)/settings",
                params: { sheet: "recurring", tab: "income" },
              } as never)
            }
            style={({ pressed }) => [
              styles.cashflowStrip,
              pressed && { opacity: 0.78 },
            ]}
            accessibilityRole="button"
            accessibilityLabel="Manage recurring monthly income and expenses in Settings"
          >
            {monthlyCashflow.totalIncomeCents > 0 ? (
              <View style={styles.cashflowCell}>
                <Text style={styles.cashflowLabel}>Income</Text>
                <Text style={[styles.cashflowVal, styles.cashflowPositive]}>
                  +{formatCompact(monthlyCashflow.totalIncomeCents)}
                </Text>
              </View>
            ) : null}
            <View style={styles.cashflowCell}>
              <Text style={styles.cashflowLabel}>Fixed / mo</Text>
              <Text style={styles.cashflowVal}>
                −{formatCompact(monthlyCashflow.recurringExpenseCents)}
              </Text>
            </View>
            <View style={styles.cashflowCell}>
              <Text style={styles.cashflowLabel}>Total Out</Text>
              <Text style={styles.cashflowVal}>
                {monthlyCashflow.totalOutflowCents < 0 ? "+" : "−"}
                {formatCompact(Math.abs(monthlyCashflow.totalOutflowCents))}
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
                >
                  {monthlyCashflow.netCashflowCents >= 0 ? "+" : "−"}
                  {formatCompact(Math.abs(monthlyCashflow.netCashflowCents))}
                </Text>
              </View>
            ) : null}
          </Pressable>
        ) : null}

        {/* 2-UP QUICK HIGHLIGHT STRIP OR EMPTY-MONTH PROMPT */}
        {summary.transactionCount > 0 ? (
          <View style={styles.highlightStrip}>
            {topCategoryRow ? (
              (() => {
                const topVis = getCategoryVisual(
                  topCategoryRow.category,
                  categoryStyles,
                );
                return (
                  <SpringPressable
                    onPress={() =>
                      openCategoryBreakdown(topCategoryRow.category)
                    }
                    scaleTo={0.97}
                    haptic="selection"
                    style={styles.highlightSlot}
                    contentStyle={styles.highlightTile}
                    accessibilityRole="button"
                    accessibilityLabel={`Top category ${topVis.label}: ${formatCents(topCategoryRow.totalCents, household.currencyCode)}, ${topCategoryRow.percent}% of spend`}
                  >
                    <View style={styles.highlightTopRow}>
                      <View
                        style={[
                          styles.highlightIcon,
                          { backgroundColor: topVis.bg },
                        ]}
                      >
                        <Ionicons
                          name={topVis.icon}
                          size={14}
                          color={topVis.color}
                        />
                      </View>
                      <Text style={styles.highlightLabel} numberOfLines={1}>
                        Top category
                      </Text>
                      <Ionicons
                        name="chevron-forward"
                        size={13}
                        color={COLORS.inkSubtle}
                      />
                    </View>
                    <Text style={styles.highlightValue} numberOfLines={1}>
                      {topVis.label}
                    </Text>
                    <Text style={styles.highlightSub} numberOfLines={1}>
                      {formatCompact(topCategoryRow.totalCents)} ·{" "}
                      {topCategoryRow.percent}% of spend
                    </Text>
                  </SpringPressable>
                );
              })()
            ) : (
              <View style={[styles.highlightSlot, styles.highlightTile]}>
                <View style={styles.highlightTopRow}>
                  <View
                    style={[
                      styles.highlightIcon,
                      { backgroundColor: COLORS.successSoft },
                    ]}
                  >
                    <Ionicons
                      name="arrow-down-outline"
                      size={14}
                      color={COLORS.success}
                    />
                  </View>
                  <Text style={styles.highlightLabel} numberOfLines={1}>
                    Top category
                  </Text>
                </View>
                <Text style={styles.highlightValue} numberOfLines={1}>
                  Net credit
                </Text>
                <Text style={styles.highlightSub} numberOfLines={1}>
                  Refunds exceeded spend
                </Text>
              </View>
            )}

            <View style={[styles.highlightSlot, styles.highlightTile]}>
              <View style={styles.highlightTopRow}>
                <View
                  style={[
                    styles.highlightIcon,
                    { backgroundColor: COLORS.primarySoft },
                  ]}
                >
                  <Ionicons
                    name="receipt-outline"
                    size={14}
                    color={COLORS.primaryText}
                  />
                </View>
                <Text style={styles.highlightLabel} numberOfLines={1}>
                  Avg purchase
                </Text>
              </View>
              <Text style={styles.highlightValue} numberOfLines={1}>
                {purchaseStats.expenseCount > 0
                  ? formatCents(
                      purchaseStats.avgExpenseCents,
                      household.currencyCode,
                    )
                  : "—"}
              </Text>
              <Text
                style={[
                  styles.highlightSub,
                  summary.refundTotalCents < 0 && styles.highlightSubCredit,
                ]}
                numberOfLines={1}
              >
                {summary.refundTotalCents < 0
                  ? `+${formatCompact(Math.abs(summary.refundTotalCents))} refunded`
                  : `${purchaseStats.expenseCount} purchase${purchaseStats.expenseCount === 1 ? "" : "s"}`}
              </Text>
            </View>
          </View>
        ) : (
          <View style={styles.emptyMonthCard}>
            <View style={styles.emptyMonthIcon}>
              <Ionicons
                name="calendar-clear-outline"
                size={20}
                color={COLORS.primaryText}
              />
            </View>
            <Text style={styles.emptyMonthTitle}>
              No logged entries in {formatMonthLabel(effectiveMonth)}
            </Text>
            <Text style={styles.emptyMonthSub}>
              Add purchases from Home or import a bank statement to see your
              spending breakdown here.
            </Text>
            <Pressable
              onPress={() => router.push("/import-statement" as never)}
              style={({ pressed }) => [
                styles.emptyMonthBtn,
                pressed && styles.pressedFade,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Import bank statement"
            >
              <Ionicons
                name="document-text-outline"
                size={15}
                color={COLORS.primaryText}
              />
              <Text style={styles.emptyMonthBtnText}>Import statement</Text>
            </Pressable>
          </View>
        )}

        {yearHasTrendData ? (
          <MonthlyTrendChart
            points={trendPoints}
            selectedMonth={effectiveMonth}
            onSelectMonth={handleSelectMonth}
            stackedByMember={isMultiMemberScope}
            accentColor={scopedMemberPalette?.color}
            legendMembers={isMultiMemberScope ? trendLegendMembers : undefined}
            currencySymbol={currencySymbol}
            currencyCode={household.currencyCode}
            yearLabel={String(selectedYear)}
          />
        ) : (
          <View style={styles.historyPrompt}>
            <View style={styles.historyPromptIcon}>
              <Ionicons
                name="bar-chart-outline"
                size={20}
                color={COLORS.primary}
              />
            </View>
            <View style={styles.historyPromptBody}>
              <Text style={styles.historyPromptTitle}>
                No monthly trend in {selectedYear} yet
              </Text>
              <Text style={styles.historyPromptSub}>
                Log transactions in {selectedYear} to track spending across the
                year.
              </Text>
            </View>
          </View>
        )}

        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <View>
              <Text style={styles.sectionTitle} accessibilityRole="header">
                Category Breakdown
              </Text>
              <Text style={styles.sectionSubHint}>
                Highest spend first · Tap bar or row
              </Text>
            </View>
            <Pressable
              onPress={openBudgetsInSettings}
              hitSlop={{ top: 6, bottom: 6, left: 8, right: 8 }}
              style={({ pressed }) => [
                styles.settingsLinkBtn,
                pressed && styles.catRowPressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Manage monthly budgets in Settings"
            >
              <Text style={styles.settingsLinkText}>Budgets</Text>
              <Ionicons
                name="settings-outline"
                size={13}
                color={COLORS.primaryText}
              />
            </Pressable>
          </View>

          {positiveSpendSum > 0 ? (
            <View style={styles.mixWrap}>
              <View style={styles.mixTrack}>
                <View style={styles.mixSegRow}>
                  {positiveSpendCategories.map((row, idx) => {
                    const vis = getCategoryVisual(row.category, categoryStyles);
                    const isDimmed =
                      focusedMixRow !== null &&
                      focusedMixRow.category !== row.category;
                    return (
                      <Pressable
                        key={row.category}
                        onPress={() => {
                          void Haptics.selectionAsync().catch(() => undefined);
                          setFocusedMixCategory((prev) =>
                            prev === row.category ? null : row.category,
                          );
                        }}
                        hitSlop={{ top: 10, bottom: 10 }}
                        style={[
                          styles.mixSeg,
                          idx === 0 && styles.segCapLeft,
                          idx === positiveSpendCategories.length - 1 &&
                            styles.segCapRight,
                          {
                            flexGrow: Math.max(row.totalCents, 1),
                            backgroundColor: vis.color,
                            opacity: isDimmed ? 0.3 : 1,
                          },
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel={`${vis.label}: ${formatCents(row.totalCents, household.currencyCode)}, ${row.percent}% of spend`}
                      />
                    );
                  })}
                </View>
              </View>
              {focusedMixRow ? (() => {
                const vis = getCategoryVisual(
                  focusedMixRow.category,
                  categoryStyles,
                );
                return (
                  <View style={styles.lightCallout} accessibilityLiveRegion="polite">
                    <View style={styles.calloutLeft}>
                      <View
                        style={[
                          styles.catMemberSplitDot,
                          { backgroundColor: vis.color },
                        ]}
                      />
                      <Text style={styles.lightCalloutLabel} numberOfLines={1}>
                        {vis.label}
                      </Text>
                      <Text style={styles.lightCalloutVal} numberOfLines={1}>
                        {formatCents(
                          focusedMixRow.totalCents,
                          household.currencyCode,
                        )}{" "}
                        · {focusedMixRow.percent}%
                        {focusedMixRow.budgetCents > 0
                          ? ` (${focusedMixRow.budgetPercent ?? 0}% cap)`
                          : focusedMixRow.isOverBudget
                            ? ` (over ${currencySymbol}0)`
                            : ""}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => openCategoryBreakdown(focusedMixRow.category)}
                      hitSlop={8}
                      style={({ pressed }) => [
                        styles.calloutAction,
                        pressed && styles.pressedFade,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel={`Open ${vis.label} details`}
                    >
                      <Text style={styles.calloutActionText}>Details</Text>
                      <Ionicons
                        name="chevron-forward"
                        size={12}
                        color={COLORS.primaryText}
                      />
                    </Pressable>
                  </View>
                );
              })() : null}
            </View>
          ) : null}

          <View style={styles.catList}>
            {visibleCategories.map((row, idx) => {
              const vis = getCategoryVisual(row.category, categoryStyles);
              const barWidth = row.isOverBudget
                ? 100
                : row.budgetPercent !== null
                  ? Math.min(row.budgetPercent, 100)
                  : row.percent;
              const showBar = barWidth > 0;
              const barColor = row.isOverBudget ? COLORS.dangerMark : vis.color;
              const nonZeroCatMembers = isMultiMemberScope
                ? row.byMember.filter((s) => s.totalCents !== 0)
                : [];
              const isLast =
                idx === visibleCategories.length - 1 &&
                !canToggleUnusedCategories;

              return (
                <Pressable
                  key={row.category}
                  onPress={() => openCategoryBreakdown(row.category)}
                  style={({ pressed }) => [
                    styles.catRow,
                    !isLast && styles.catRowBorder,
                    pressed && styles.catRowPressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`View ${vis.label} breakdown: ${formatCents(row.totalCents, household.currencyCode)}`}
                >
                  <View style={[styles.catIcon, { backgroundColor: vis.bg }]}>
                    <Ionicons name={vis.icon} size={17} color={vis.color} />
                  </View>
                  <View style={styles.catMain}>
                    <View style={styles.barTop}>
                      <Text style={styles.barName} numberOfLines={1}>
                        {vis.label}{" "}
                        {row.count > 0 ? (
                          <Text style={styles.barCount}>· {row.count}</Text>
                        ) : null}
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.barAmount,
                          row.isOverBudget && styles.cashflowNegative,
                          row.totalCents < 0 && styles.cashflowPositive,
                        ]}
                      >
                        {row.totalCents < 0
                          ? `+${formatCents(Math.abs(row.totalCents), household.currencyCode)}`
                          : formatCents(row.totalCents, household.currencyCode)}
                        {row.budgetCents > 0 ? (
                          <Text style={styles.barBudgetCap}>
                            {" "}
                            /{" "}
                            {formatCents(
                              row.budgetCents,
                              household.currencyCode,
                            )}
                          </Text>
                        ) : row.isOverBudget ? (
                          <Text style={styles.barBudgetCap}>
                            {" "}
                            / {currencySymbol}0
                          </Text>
                        ) : null}
                      </Text>
                    </View>
                    <AnimatedBar
                      progress={showBar ? Math.max(barWidth, 2) / 100 : 0}
                      height={7}
                      borderRadius={3.5}
                      trackColor={COLORS.surfaceSubtle}
                      fillColor={barColor}
                    />
                    {nonZeroCatMembers.length > 0 ? (
                      <View style={styles.catMemberSplitRow}>
                        {nonZeroCatMembers.map((slice) => {
                          const pal = getMemberSummaryColors(slice);
                          const isCred = slice.totalCents < 0;
                          return (
                            <View
                              key={slice.memberId}
                              style={styles.catMemberSplitItem}
                            >
                              <View
                                style={[
                                  styles.catMemberSplitDot,
                                  { backgroundColor: pal.color },
                                ]}
                              />
                              <Text
                                style={[
                                  styles.catMemberSplitText,
                                  { color: pal.color },
                                ]}
                                numberOfLines={1}
                              >
                                {uniqueMemberLabels.get(slice.memberId) ??
                                  slice.displayName}{" "}
                                {isCred ? "+" : ""}
                                {formatCents(
                                  Math.abs(slice.totalCents),
                                  household.currencyCode,
                                )}
                              </Text>
                            </View>
                          );
                        })}
                      </View>
                    ) : null}
                    <View style={styles.catFoot}>
                      <Text style={styles.catFootMuted}>
                        {row.budgetCents > 0
                          ? `${row.budgetPercent ?? 0}% of cap`
                          : row.isOverBudget
                            ? `${currencySymbol}0 budget`
                            : `${currencySymbol}0 cap`}
                      </Text>
                      {row.budgetCents > 0 || row.isOverBudget || row.totalCents < 0 ? (
                        <Text
                          style={[
                            styles.catLeft,
                            row.isOverBudget
                              ? styles.catLeftOver
                              : row.budgetCents > 0 && row.leftToSpendCents >= 0
                                ? styles.catLeftOk
                                : styles.catFootMuted,
                          ]}
                        >
                          {row.isOverBudget
                            ? `Over ${formatCents(Math.abs(row.leftToSpendCents), household.currencyCode)}`
                            : row.budgetCents > 0
                              ? `${formatCents(row.leftToSpendCents, household.currencyCode)} left`
                              : "Net credit"}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                  <Ionicons
                    name="chevron-forward"
                    size={16}
                    color={COLORS.inkSubtle}
                  />
                </Pressable>
              );
            })}
            {canToggleUnusedCategories ? (
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setShowUnusedCategories((prev) => !prev);
                }}
                style={({ pressed }) => [
                  styles.unusedToggleBtn,
                  pressed && styles.pressedFade,
                ]}
                accessibilityRole="button"
                accessibilityState={{ expanded: showUnusedCategories }}
                accessibilityLabel={
                  showUnusedCategories
                    ? `Hide ${idleCategories.length} unused categories`
                    : `Show ${idleCategories.length} unused categories`
                }
              >
                <Text style={styles.unusedToggleText}>
                  {showUnusedCategories
                    ? `Hide ${idleCategories.length} unused`
                    : `Show ${idleCategories.length} unused`}
                </Text>
                <Ionicons
                  name={showUnusedCategories ? "chevron-up" : "chevron-down"}
                  size={14}
                  color={COLORS.inkMuted}
                />
              </Pressable>
            ) : null}
          </View>
        </View>

        {isMultiMemberScope ? (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle} accessibilityRole="header">
                {isTogetherScope ? "Together Paid Split" : "Household Split"}
              </Text>
              <Text style={styles.sectionHint}>Tap member to focus</Text>
            </View>
            {orderedMemberTotals.length === 0 ? (
              <Text style={styles.emptyText}>No member activity yet.</Text>
            ) : (
              <>
                {positiveMemberTotals.length > 0 ? (() => {
                  const focusedSplitRow = focusedSplitMemberId
                    ? (positiveMemberTotals.find(
                        (m) => m.memberId === focusedSplitMemberId,
                      ) ?? null)
                    : null;
                  return (
                    <View style={styles.combinedSplitWrap}>
                      <View style={styles.combinedSplitBar}>
                        {positiveMemberTotals.map((mRow, mIdx) => {
                          const pal = getMemberSummaryColors(mRow);
                          const isDimmed =
                            focusedSplitRow !== null &&
                            focusedSplitRow.memberId !== mRow.memberId;
                          const sharePct =
                            positiveMemberSum > 0
                              ? Math.round(
                                  (mRow.totalCents / positiveMemberSum) * 100,
                                )
                              : 0;
                          return (
                            <Pressable
                              key={mRow.memberId}
                              onPress={() => {
                                void Haptics.selectionAsync().catch(
                                  () => undefined,
                                );
                                setFocusedSplitMemberId((prev) =>
                                  prev === mRow.memberId ? null : mRow.memberId,
                                );
                              }}
                              hitSlop={{ top: 10, bottom: 10 }}
                              style={[
                                styles.combinedSplitSeg,
                                mIdx === 0 && styles.segCapLeft,
                                mIdx === positiveMemberTotals.length - 1 &&
                                  styles.segCapRight,
                                {
                                  flexGrow: Math.max(mRow.totalCents, 1),
                                  backgroundColor: pal.color,
                                  opacity: isDimmed ? 0.3 : 1,
                                },
                              ]}
                              accessibilityRole="button"
                              accessibilityLabel={`${mRow.displayName}: ${formatCents(mRow.totalCents, household.currencyCode)}, ${sharePct}% of spend`}
                            />
                          );
                        })}
                      </View>
                      {focusedSplitRow ? (() => {
                        const pal = getMemberSummaryColors(focusedSplitRow);
                        const sharePct =
                          positiveMemberSum > 0
                            ? Math.round(
                                (focusedSplitRow.totalCents / positiveMemberSum) *
                                  100,
                              )
                            : 0;
                        const capPct =
                          focusedSplitRow.budgetCents > 0
                            ? Math.round(
                                (focusedSplitRow.totalCents /
                                  focusedSplitRow.budgetCents) *
                                  100,
                              )
                            : null;
                        return (
                          <View
                            style={styles.lightCallout}
                            accessibilityLiveRegion="polite"
                          >
                            <View style={styles.calloutLeft}>
                              <View
                                style={[
                                  styles.catMemberSplitDot,
                                  { backgroundColor: pal.color },
                                ]}
                              />
                              <Text
                                style={styles.lightCalloutLabel}
                                numberOfLines={1}
                              >
                                {focusedSplitRow.displayName}
                              </Text>
                              <Text
                                style={styles.lightCalloutVal}
                                numberOfLines={1}
                              >
                                {formatCents(
                                  focusedSplitRow.totalCents,
                                  household.currencyCode,
                                )}{" "}
                                · {sharePct}%
                                {capPct !== null ? ` (${capPct}% cap)` : ""}
                              </Text>
                            </View>
                            <Pressable
                              onPress={() => {
                                void Haptics.selectionAsync().catch(
                                  () => undefined,
                                );
                                handleSelectScope(focusedSplitRow.memberId);
                              }}
                              hitSlop={8}
                              style={({ pressed }) => [
                                styles.calloutAction,
                                pressed && styles.pressedFade,
                              ]}
                              accessibilityRole="button"
                              accessibilityLabel={`Focus ${focusedSplitRow.displayName}`}
                            >
                              <Text style={styles.calloutActionText}>Focus</Text>
                              <Ionicons
                                name="chevron-forward"
                                size={12}
                                color={COLORS.primaryText}
                              />
                            </Pressable>
                          </View>
                        );
                      })() : null}
                    <View style={styles.combinedSplitLegend}>
                      {positiveMemberTotals.map((mRow) => {
                        const pal = getMemberSummaryColors(mRow);
                        const sharePct =
                          positiveMemberSum > 0
                            ? Math.round(
                                (mRow.totalCents / positiveMemberSum) * 100,
                              )
                            : 0;
                        return (
                          <View
                            key={mRow.memberId}
                            style={styles.catMemberSplitItem}
                          >
                            <View
                              style={[
                                styles.catMemberSplitDot,
                                { backgroundColor: pal.color },
                              ]}
                            />
                            <Text
                              style={[
                                styles.combinedSplitLegendText,
                                { color: pal.color },
                              ]}
                            >
                              {mRow.displayName} · {sharePct}%
                            </Text>
                          </View>
                        );
                      })}
                    </View>
                  </View>
                  );
                })() : null}
                {orderedMemberTotals.map((row) => {
                const pal = getMemberSummaryColors(row);
                const over =
                  row.budgetCents > 0 && row.totalCents > row.budgetCents;
                const fillPct =
                  row.budgetCents > 0
                    ? Math.round((row.totalCents / row.budgetCents) * 100)
                    : row.percent;
                return (
                  <Pressable
                    key={row.memberId}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      setMemberScope(row.memberId);
                    }}
                    style={({ pressed }) => [
                      styles.memberRow,
                      pressed && styles.catRowPressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={`Filter summary to ${row.displayName}`}
                  >
                    <View
                      style={[
                        styles.memberAvatar,
                        { backgroundColor: pal.color },
                      ]}
                    >
                      <Text style={styles.memberAvatarText}>
                        {getMemberInitials(row)}
                      </Text>
                    </View>
                    <View style={styles.catMain}>
                      <View style={styles.barTop}>
                        <Text style={styles.barName} numberOfLines={1}>
                          {row.displayName}{" "}
                          <Text style={styles.barCount}>
                            {row.memberCode ? `${row.memberCode} · ` : ""}
                            {row.count}
                          </Text>
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={[styles.barAmount, { color: pal.color }]}
                        >
                          {row.totalCents < 0
                            ? `+${formatCents(Math.abs(row.totalCents), household.currencyCode)}`
                            : formatCents(row.totalCents, household.currencyCode)}
                          {row.budgetCents > 0 ? (
                            <Text style={styles.barBudgetCap}>
                              {" "}
                              /{" "}
                              {formatCents(
                                row.budgetCents,
                                household.currencyCode,
                              )}
                            </Text>
                          ) : (
                            <Text style={styles.barBudgetCap}>
                              {" "}
                              · {row.percent}%
                            </Text>
                          )}
                        </Text>
                      </View>
                      <AnimatedBar
                        progress={
                          Math.min(
                            Math.max(fillPct, row.totalCents > 0 ? 2 : 0),
                            100,
                          ) / 100
                        }
                        height={7}
                        borderRadius={3.5}
                        trackColor={COLORS.surfaceSubtle}
                        fillColor={over ? COLORS.dangerMark : pal.color}
                      />
                    </View>
                    <Ionicons
                      name="chevron-forward"
                      size={16}
                      color={COLORS.inkSubtle}
                    />
                  </Pressable>
                );
              })}
                {!isTogetherScope && sharedBudgetTotalCents > 0 ? (() => {
                  const memberBudgetParts = orderedMemberTotals
                    .filter((m) => m.budgetCents > 0)
                    .map((m) =>
                      formatWholeOrExact(m.budgetCents, household.currencyCode),
                    );
                  const togetherPart = formatWholeOrExact(
                    sharedBudgetTotalCents,
                    household.currencyCode,
                  );
                  const totalPart = formatWholeOrExact(
                    summary.totalBudgetCents,
                    household.currencyCode,
                  );
                  return (
                    <Text style={styles.splitBudgetNote}>
                      Includes shared Together budget ({togetherPart}):{" "}
                      {[...memberBudgetParts, togetherPart].join(" + ")} ={" "}
                      {totalPart}
                    </Text>
                  );
                })() : null}
              </>
            )}
          </View>
        ) : null}
      </Animated.ScrollView>
      )}

      {/* Category Breakdown Drill-Down Sheet */}
      <Modal
        visible={detailCategory !== null}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setDetailCategory(null)}
        onDismiss={flushPendingEdit}
      >
        {categoryDetail
          ? (() => {
              const vis = getCategoryVisual(
                categoryDetail.category,
                categoryStyles,
              );
              const hasCap = categoryDetail.budgetCents > 0;
              const pct = categoryDetail.budgetPercent ?? 0;
              const fillColor = categoryDetail.isOverBudget
                ? COLORS.dangerMark
                : vis.color;
              const parts = splitFormattedCurrency(
                formatCents(
                  Math.abs(categoryDetail.totalCents),
                  household.currencyCode,
                ),
              );
              const isNetCredit = categoryDetail.totalCents < 0;
              const scopeContextLabel = isTogetherScope
                ? "Together"
                : scopedMember
                  ? scopedMember.displayName
                  : "All Household";
              const detailPositiveMembers = isMultiMemberScope
                ? members
                    .map((m) =>
                      categoryDetail.byMember.find((r) => r.memberId === m.id),
                    )
                    .filter(
                      (r): r is NonNullable<typeof r> =>
                        r !== undefined && r.totalCents > 0,
                    )
                : [];
              const detailMomCopy =
                categoryDetail.momDelta && prevMonthKey
                  ? formatMomSpendCopy(categoryDetail.momDelta, prevMonthKey)
                  : null;

              const detailListHeader = (
                <View style={styles.sheetListHeader}>
                  <View style={styles.heroCard}>
                    <View style={styles.heroTopRow}>
                      <View style={styles.detailHeroBadgeRow}>
                        <View
                          style={[
                            styles.detailCatIcon,
                            { backgroundColor: vis.bg },
                          ]}
                        >
                          <Ionicons
                            name={vis.icon}
                            size={18}
                            color={vis.color}
                          />
                        </View>
                        <Text style={styles.heroLabel}>
                          {categoryDetail.shareOfMonthPercent > 0
                            ? `${categoryDetail.shareOfMonthPercent}% of monthly spend`
                            : isNetCredit
                              ? "Net refund / credit"
                              : "No spend this month"}
                        </Text>
                      </View>
                      {categoryDetail.momDelta && detailMomCopy ? (
                        <View
                          accessible
                          accessibilityLabel={detailMomCopy.accessibilityLabel}
                          style={[
                            styles.deltaPill,
                            categoryDetail.momDelta.direction === "down"
                              ? styles.deltaDown
                              : categoryDetail.momDelta.direction === "up"
                                ? styles.deltaUp
                                : styles.deltaFlat,
                          ]}
                        >
                          <Ionicons
                            name={
                              categoryDetail.momDelta.direction === "down"
                                ? "trending-down"
                                : categoryDetail.momDelta.direction === "up"
                                  ? "trending-up"
                                  : "remove"
                            }
                            size={12}
                            color={
                              categoryDetail.momDelta.direction === "down"
                                ? COLORS.success
                                : categoryDetail.momDelta.direction === "up"
                                  ? COLORS.danger
                                  : COLORS.inkSecondary
                            }
                          />
                          <Text
                            style={[
                              styles.deltaText,
                              categoryDetail.momDelta.direction === "down"
                                ? styles.heroUnder
                                : categoryDetail.momDelta.direction === "up"
                                  ? styles.heroOver
                                  : styles.deltaFlatText,
                            ]}
                          >
                            {detailMomCopy.label}
                          </Text>
                        </View>
                      ) : null}
                    </View>

                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.7}
                      style={[
                        styles.heroValue,
                        categoryDetail.isOverBudget && styles.heroOver,
                        isNetCredit && styles.heroUnder,
                      ]}
                    >
                      {isNetCredit ? "+" : ""}
                      {parts.whole}
                      {parts.cents ? (
                        <Text
                          style={[
                            styles.heroCents,
                            isNetCredit && styles.heroUnder,
                          ]}
                        >
                          {parts.cents}
                        </Text>
                      ) : null}
                    </Text>

                    <Text style={styles.heroSub}>
                      {categoryDetail.count} transaction
                      {categoryDetail.count === 1 ? "" : "s"}
                      {categoryDetail.expenseCount > 0
                        ? ` · avg ${formatCents(categoryDetail.averageExpenseCents, household.currencyCode)}`
                        : ""}
                      {categoryDetail.refundTotalCents < 0
                        ? ` · ${formatCents(Math.abs(categoryDetail.refundTotalCents), household.currencyCode)} refunded`
                        : ""}
                    </Text>

                    {hasCap || categoryDetail.isOverBudget ? (
                      <>
                        <AnimatedBar
                          progress={
                            categoryDetail.isOverBudget
                              ? 1
                              : Math.min(
                                  Math.max(
                                    pct,
                                    categoryDetail.totalCents > 0 ? 2 : 0,
                                  ),
                                  100,
                                ) / 100
                          }
                          height={9}
                          borderRadius={4.5}
                          trackColor={COLORS.surfaceSubtle}
                          fillColor={fillColor}
                          style={styles.detailHeroBarWrap}
                        />

                        <View style={styles.heroStatsRow}>
                          <View style={styles.heroStat}>
                            <Text style={styles.heroStatLabel}>Budget</Text>
                            <Text style={styles.heroStatValue} numberOfLines={1}>
                              {formatCents(
                                categoryDetail.budgetCents,
                                household.currencyCode,
                              )}
                            </Text>
                          </View>
                          <View style={styles.heroStatDivider} />
                          <View style={[styles.heroStat, styles.heroStatCenter]}>
                            <Text style={styles.heroStatLabel}>Used</Text>
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.heroStatValue,
                                categoryDetail.isOverBudget && styles.heroOver,
                              ]}
                            >
                              {hasCap ? `${pct}%` : `${currencySymbol}0 cap`}
                            </Text>
                          </View>
                          <View style={styles.heroStatDivider} />
                          <View style={[styles.heroStat, styles.heroStatRight]}>
                            <Text style={styles.heroStatLabel}>
                              {categoryDetail.isOverBudget ? "Over" : "Left"}
                            </Text>
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.heroStatValue,
                                categoryDetail.isOverBudget
                                  ? styles.heroOver
                                  : styles.heroUnder,
                              ]}
                            >
                              {formatCents(
                                Math.abs(categoryDetail.leftToSpendCents),
                                household.currencyCode,
                              )}
                            </Text>
                          </View>
                        </View>
                      </>
                    ) : null}

                    {!hasCap ? (
                      <Pressable
                        onPress={openBudgetsInSettings}
                        style={({ pressed }) => [
                          styles.setCapLinkRow,
                          pressed && styles.pressedFade,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel="Update zero monthly budget cap in Settings"
                      >
                        <Text style={styles.setCapLinkText}>
                          {currencySymbol}0 monthly cap — update in Settings
                        </Text>
                        <Ionicons
                          name="chevron-forward"
                          size={14}
                          color={COLORS.primaryText}
                        />
                      </Pressable>
                    ) : null}

                    {categoryDetail.refundCount > 0 &&
                    categoryDetail.expenseCount > 0 ? (
                      <View style={styles.grossRefundStrip}>
                        <Text style={styles.grossRefundText}>
                          Purchases ({categoryDetail.expenseCount}):{" "}
                          {formatCents(
                            categoryDetail.grossSpendCents,
                            household.currencyCode,
                          )}
                        </Text>
                        <Text style={styles.grossRefundCredit}>
                          Refunds ({categoryDetail.refundCount}): +
                          {formatCents(
                            Math.abs(categoryDetail.refundTotalCents),
                            household.currencyCode,
                          )}
                        </Text>
                      </View>
                    ) : null}
                  </View>

                  {isMultiMemberScope && categoryDetail.byMember.length > 0 ? (
                    <View style={styles.section}>
                      <View style={styles.sectionHeader}>
                        <Text
                          style={styles.sectionTitle}
                          accessibilityRole="header"
                        >
                          Member Split
                        </Text>
                        <Text style={styles.sectionHint}>
                          {formatCategoryLabel(categoryDetail.category)}
                        </Text>
                      </View>
                      {detailPositiveMembers.length > 0 ? (
                        <View style={styles.combinedSplitBarSm}>
                          {detailPositiveMembers.map((mRow) => {
                            const pal = getMemberSummaryColors(mRow);
                            return (
                              <View
                                key={mRow.memberId}
                                style={[
                                  styles.combinedSplitSeg,
                                  {
                                    flexGrow: Math.max(mRow.totalCents, 1),
                                    backgroundColor: pal.color,
                                  },
                                ]}
                              />
                            );
                          })}
                        </View>
                      ) : null}
                      {categoryDetail.byMember.map((mRow, idx) => {
                        const pal = getMemberSummaryColors(mRow);
                        const fillPct =
                          mRow.budgetPercent !== null
                            ? Math.min(mRow.budgetPercent, 100)
                            : mRow.sharePercent;
                        const isLast =
                          idx === categoryDetail.byMember.length - 1;
                        return (
                          <View
                            key={mRow.memberId}
                            style={[
                              styles.detailMemberRow,
                              !isLast && styles.catRowBorder,
                            ]}
                          >
                            <View
                              style={[
                                styles.memberAvatar,
                                { backgroundColor: pal.color },
                              ]}
                            >
                              <Text style={styles.memberAvatarText}>
                                {getMemberInitials(mRow)}
                              </Text>
                            </View>
                            <View style={styles.catMain}>
                              <View style={styles.barTop}>
                                <Text style={styles.barName} numberOfLines={1}>
                                  {mRow.displayName}{" "}
                                  <Text style={styles.barCount}>
                                    · {mRow.count}
                                  </Text>
                                </Text>
                                <Text
                                  numberOfLines={1}
                                  style={[
                                    styles.barAmount,
                                    { color: pal.color },
                                  ]}
                                >
                                  {mRow.totalCents < 0
                                    ? `+${formatCents(Math.abs(mRow.totalCents), household.currencyCode)}`
                                    : formatCents(
                                        mRow.totalCents,
                                        household.currencyCode,
                                      )}
                                  {mRow.budgetCents > 0 ? (
                                    <Text style={styles.barBudgetCap}>
                                      {" "}
                                      /{" "}
                                      {formatCents(
                                        mRow.budgetCents,
                                        household.currencyCode,
                                      )}
                                    </Text>
                                  ) : mRow.sharePercent > 0 ? (
                                    <Text style={styles.barBudgetCap}>
                                      {" "}
                                      · {mRow.sharePercent}%
                                    </Text>
                                  ) : null}
                                </Text>
                              </View>
                              <AnimatedBar
                                progress={
                                  fillPct > 0 ? Math.max(fillPct, 2) / 100 : 0
                                }
                                height={7}
                                borderRadius={3.5}
                                trackColor={COLORS.surfaceSubtle}
                                fillColor={
                                  mRow.isOverBudget
                                    ? COLORS.dangerMark
                                    : pal.color
                                }
                              />
                              <View style={styles.catFoot}>
                                <Text style={styles.catFootMuted}>
                                  {mRow.sharePercent > 0
                                    ? `${mRow.sharePercent}% of category`
                                    : mRow.totalCents < 0
                                      ? "Net credit"
                                      : "No spend"}
                                </Text>
                                {mRow.budgetCents > 0 ? (
                                  <Text
                                    style={[
                                      styles.catLeft,
                                      mRow.isOverBudget
                                        ? styles.catLeftOver
                                        : styles.catLeftOk,
                                    ]}
                                  >
                                    {mRow.leftToSpendCents >= 0
                                      ? `${formatCents(mRow.leftToSpendCents, household.currencyCode)} left`
                                      : `Over ${formatCents(Math.abs(mRow.leftToSpendCents), household.currencyCode)}`}
                                  </Text>
                                ) : null}
                              </View>
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  ) : null}

                  <View style={styles.detailTxSection}>
                    <View style={styles.detailTxHeader}>
                      <Text
                        style={styles.sectionTitle}
                        accessibilityRole="header"
                      >
                        Transactions ({categoryDetail.visibleTransactions.length})
                      </Text>
                      {categoryDetail.visibleTransactions.length > 0 ? (
                        <Text style={styles.sectionHint}>
                          {scopedMember && scopedMember.id !== activeMember?.id
                            ? "Tap row to inspect"
                            : effectiveMemberScope === "all"
                              ? "Tap your entries to edit"
                              : "Tap row to edit"}
                        </Text>
                      ) : null}
                    </View>

                    {categoryDetail.visibleTransactions.length >= 6 ? (
                      <View style={styles.searchWrap}>
                        <Ionicons
                          name="search-outline"
                          size={16}
                          color={COLORS.inkMuted}
                        />
                        <TextInput
                          value={detailQuery}
                          onChangeText={setDetailQuery}
                          placeholder="Search merchant…"
                          placeholderTextColor={COLORS.inkMuted}
                          style={styles.searchInput}
                          accessibilityLabel="Search merchant in category"
                        />
                        {detailQuery.length > 0 ? (
                          <Pressable
                            onPress={() => setDetailQuery("")}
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
                    ) : null}
                  </View>
                </View>
              );

              return (
                <SafeAreaView style={styles.sheetRoot} accessibilityViewIsModal>
                  <KeyboardAvoidingView
                    style={styles.sheetFlex}
                    behavior={Platform.OS === "ios" ? "padding" : undefined}
                    keyboardVerticalOffset={Platform.OS === "ios" ? 16 : 0}
                  >
                    <SheetHeader
                      title={formatCategoryLabel(categoryDetail.category)}
                      leftAction={{
                        label: "Close",
                        onPress: () => setDetailCategory(null),
                        accessibilityLabel: "Close category breakdown",
                      }}
                      rightAction={{
                        label: "Budgets",
                        onPress: openBudgetsInSettings,
                        accessibilityLabel: "Edit monthly budgets in Settings",
                      }}
                      showBorder={false}
                    />
                    <View style={styles.sheetContextBar}>
                      <Text style={styles.sheetSubtitle} numberOfLines={1}>
                        {formatMonthLabel(effectiveMonth)} · {scopeContextLabel}
                      </Text>
                    </View>

                    <SectionList
                      sections={detailDayGroups}
                      keyExtractor={(item) => item.id}
                      initialNumToRender={20}
                      stickySectionHeadersEnabled={false}
                      showsVerticalScrollIndicator={false}
                      keyboardDismissMode="interactive"
                      keyboardShouldPersistTaps="handled"
                      contentContainerStyle={styles.sheetListContent}
                      ListHeaderComponent={detailListHeader}
                      ListEmptyComponent={
                        <View style={styles.emptyDetailCard}>
                          <Ionicons
                            name="receipt-outline"
                            size={24}
                            color={COLORS.inkSubtle}
                          />
                          <Text style={styles.emptyDetailText}>
                            {detailQuery.trim().length > 0
                              ? "No transactions match your search."
                              : `No logged ${formatCategoryLabel(categoryDetail.category).toLowerCase()} entries in ${formatMonthLabel(effectiveMonth)}.`}
                          </Text>
                          {detailQuery.trim().length > 0 ? (
                            <Pressable
                              onPress={() => setDetailQuery("")}
                              style={({ pressed }) => [
                                styles.clearSearchBtn,
                                pressed && styles.pressedFade,
                              ]}
                              accessibilityRole="button"
                              accessibilityLabel="Clear search"
                            >
                              <Text style={styles.clearSearchBtnText}>
                                Clear search
                              </Text>
                            </Pressable>
                          ) : null}
                        </View>
                      }
                      renderSectionHeader={({ section }) => (
                        <View style={styles.dayHeader}>
                          <Text style={styles.dayTitle}>{section.title}</Text>
                          <Text style={styles.dayTotal}>
                            {section.totalCents < 0
                              ? `+${formatCents(Math.abs(section.totalCents), household.currencyCode)}`
                              : formatCents(
                                  section.totalCents,
                                  household.currencyCode,
                                )}
                          </Text>
                        </View>
                      )}
                      renderItem={({ item, index, section }) => {
                        const payer = isMultiMemberScope
                          ? memberLookup.get(item.memberId)
                          : undefined;
                        return (
                          <TransactionRow
                            item={item}
                            currencyCode={household.currencyCode}
                            categoryStyles={categoryStyles}
                            payerName={payer?.displayName ?? null}
                            payerColor={
                              payer ? getMemberSummaryColors(payer).color : null
                            }
                            showScopeBadge={effectiveMemberScope === "all"}
                            onSort={startEditFromBreakdown}
                            onEdit={startEditFromBreakdown}
                            grouped
                            isFirst={index === 0}
                            isLast={index === section.data.length - 1}
                          />
                        );
                      }}
                    />
                  </KeyboardAvoidingView>
                </SafeAreaView>
              );
            })()
          : null}
      </Modal>

      <TransactionEditorModal
        visible={editingTx !== null}
        mode="edit"
        transaction={editingTx}
        categories={household.categories}
        categoryStyles={categoryStyles}
        currencyCode={household.currencyCode}
        personalLabel={
          editingTx
            ? (memberLookup.get(editingTx.memberId)?.displayName ??
              activeMember?.displayName)
            : activeMember?.displayName
        }
        ownerName={
          editingTx
            ? (memberLookup.get(editingTx.memberId)?.displayName ?? null)
            : null
        }
        readOnly={
          editingTx !== null
            ? !canEditTransaction(editingTx, activeMember?.id)
            : false
        }
        canChangeScope={
          editingTx !== null
            ? canChangeBudgetScope(editingTx, activeMember?.id)
            : true
        }
        onClose={handleCloseEditor}
        onDismiss={flushPendingEditorReturn}
        onSubmit={async (values) => {
          if (!editingTx) return;
          await editLogged(editingTx, values);
          void Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success,
          ).catch(() => undefined);
          showToast("Transaction updated");
        }}
        onDelete={async (tx) => {
          await deleteTransaction(tx);
          void Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success,
          ).catch(() => undefined);
          showToast("Transaction deleted");
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  content: {
    paddingHorizontal: SPACING.lg,
    paddingTop: 2,
    gap: SPACING.md,
    paddingBottom: 36,
    maxWidth: LAYOUT.pageMaxWidth,
    width: "100%",
    alignSelf: "center",
  },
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
  titleCluster: {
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
    flexShrink: 0,
  },
  headerBadgeSlot: {
    position: "relative",
    justifyContent: "center",
    minHeight: 26,
    flex: 1,
    minWidth: 0,
    alignItems: "flex-start",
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
  headerChip: {
    backgroundColor: COLORS.obsidian,
    paddingHorizontal: 10,
    minHeight: 26,
    maxWidth: "100%",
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
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
  },
  toastPinnedWrap: {
    paddingHorizontal: SPACING.lg,
    marginBottom: 8,
    maxWidth: LAYOUT.pageMaxWidth,
    width: "100%",
    alignSelf: "center",
  },
  loadingCenter: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  statusWarnBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.warningSoft,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 44,
    borderRadius: RADIUS.md,
  },
  statusWarnText: {
    flex: 1,
    fontSize: 12.5,
    color: COLORS.warning,
    fontWeight: "600",
  },
  statusInfoBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: COLORS.infoSoft,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 44,
    borderRadius: RADIUS.md,
  },
  statusInfoText: {
    flex: 1,
    fontSize: 12,
    color: COLORS.info,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  statusErrBanner: {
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
  statusErrText: {
    flex: 1,
    fontSize: 12.5,
    color: COLORS.danger,
    fontWeight: "600",
  },
  statusRetryText: {
    fontSize: 12.5,
    color: COLORS.primaryText,
    fontWeight: "700",
  },
  pressedFade: {
    opacity: 0.68,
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
  toastText: { flex: 1, fontSize: 12, fontWeight: "700" },
  toastTextOk: { color: COLORS.primaryText },
  toastTextErr: { color: COLORS.danger },
  pendingBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: COLORS.surface,
    paddingHorizontal: 15,
    paddingVertical: 12,
    minHeight: 46,
    borderRadius: RADIUS.lg,
    gap: SPACING.sm,
    ...SHADOWS.card,
  },
  pendingLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flex: 1,
  },
  pendingText: {
    fontSize: 14,
    fontWeight: "500",
    color: COLORS.inkPrimary,
    flex: 1,
    fontVariant: ["tabular-nums"],
  },
  // Obsidian Flagship Spend Card (matte anodized surface)
  obsidianShadowWrap: {
    borderRadius: RADIUS.hero,
    ...SHADOWS.obsidian,
  },
  obsidianHeroCard: {
    backgroundColor: COLORS.obsidian,
    borderRadius: RADIUS.hero,
    borderWidth: 1,
    borderColor: COLORS.obsidianRim,
    borderTopColor: COLORS.obsidianRimTop,
    overflow: "hidden",
  },
  obsidianHeroCardScoped: {
    borderTopColor: COLORS.obsidianRim,
  },
  obsidianHeroAccentBar: {
    height: 2,
    width: "100%",
  },
  obsidianHeroBody: {
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 15,
    gap: 6,
  },
  obsidianHeroLabel: {
    fontSize: 14,
    fontWeight: "500",
    color: COLORS.obsidianInkMuted,
  },
  obsidianDeltaDown: { backgroundColor: COLORS.obsidianSuccessSoft },
  obsidianDeltaUp: { backgroundColor: COLORS.obsidianDangerSoft },
  obsidianDeltaFlat: { backgroundColor: COLORS.obsidianPillTrack },
  obsidianUnder: { color: COLORS.obsidianSuccess },
  obsidianOver: { color: COLORS.obsidianDanger },
  obsidianFlatText: { color: COLORS.obsidianInkSecondary },
  obsidianHeroValue: {
    fontSize: 50,
    lineHeight: 56,
    fontWeight: "700",
    color: COLORS.obsidianInk,
    letterSpacing: -1.9,
    fontVariant: ["tabular-nums"],
    marginTop: 4,
  },
  obsidianHeroCents: {
    fontSize: 27,
    fontWeight: "500",
    color: COLORS.obsidianInkMuted,
    letterSpacing: -0.45,
  },
  obsidianHeroSub: {
    fontSize: 13,
    color: COLORS.obsidianInkMuted,
    fontVariant: ["tabular-nums"],
  },
  periodBarRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  monthStripFlex: {
    flex: 1,
    minWidth: 0,
  },
  yearStepper: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.border,
    paddingHorizontal: 3,
    minHeight: 34,
    gap: 2,
    flexShrink: 0,
  },
  yearNavBtn: {
    width: 26,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  yearNavBtnDisabled: {
    opacity: 0.35,
  },
  yearStepperText: {
    fontSize: 13,
    fontWeight: "700",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
    paddingHorizontal: 2,
  },
  jumpCurrentYearRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: -6,
    paddingHorizontal: 2,
  },
  jumpCurrentYearHint: {
    fontSize: 12,
    color: COLORS.inkMuted,
  },
  jumpCurrentYearLink: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  obsidianBarWrap: {
    marginTop: SPACING.md,
    gap: 8,
  },
  obsidianBarTrack: {
    width: "100%",
    height: 12,
    borderRadius: 6,
    backgroundColor: COLORS.obsidianTrack,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.obsidianRimTop,
    padding: 1,
    overflow: "visible",
    justifyContent: "center",
  },
  obsidianSegRow: {
    flexDirection: "row",
    height: 10,
    gap: 2,
  },
  obsidianSeg: {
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
  obsidianCallout: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    backgroundColor: COLORS.obsidianTrack,
    borderWidth: 1,
    borderColor: COLORS.obsidianRimTop,
    borderRadius: RADIUS.md,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  calloutLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  obsidianCalloutLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.obsidianInk,
    flexShrink: 1,
  },
  obsidianCalloutVal: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.obsidianInkSecondary,
    fontVariant: ["tabular-nums"],
  },
  mixWrap: {
    gap: 8,
  },
  mixTrack: {
    width: "100%",
    height: 12,
    borderRadius: 6,
    backgroundColor: COLORS.surfaceSubtle,
    justifyContent: "center",
  },
  lightCallout: {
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
  lightCalloutLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.ink,
    flexShrink: 1,
  },
  lightCalloutVal: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
  calloutAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    flexShrink: 0,
  },
  calloutActionText: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  obsidianStatsRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.obsidianRaised,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.obsidianDivider,
  },
  obsidianStatDivider: {
    width: StyleSheet.hairlineWidth,
    height: 28,
    backgroundColor: COLORS.obsidianDivider,
    marginHorizontal: SPACING.sm,
  },
  obsidianStatLabel: {
    fontSize: 11.5,
    fontWeight: "500",
    color: COLORS.obsidianInkMuted,
  },
  obsidianStatValue: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.obsidianInk,
    fontVariant: ["tabular-nums"],
  },
  heroStatCenter: {
    flex: 1,
    alignItems: "center",
    gap: 2,
  },
  heroStatRight: {
    flex: 1,
    alignItems: "flex-end",
    gap: 2,
  },
  // 2-up Quick Highlight Strip
  highlightStrip: {
    flexDirection: "row",
    gap: 10,
  },
  highlightSlot: {
    flex: 1,
    minWidth: 0,
  },
  highlightTile: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 5,
    ...SHADOWS.card,
  },
  highlightTopRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  highlightIcon: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  highlightLabel: {
    flex: 1,
    fontSize: 12,
    fontWeight: "500",
    color: COLORS.inkMuted,
  },
  highlightValue: {
    fontSize: 16.5,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.3,
    fontVariant: ["tabular-nums"],
    marginTop: 1,
  },
  highlightSub: {
    fontSize: 12,
    fontWeight: "500",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  highlightSubCredit: {
    color: COLORS.success,
    fontWeight: "600",
  },
  heroCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.card,
    padding: SPACING.xl,
    gap: 6,
    ...SHADOWS.card,
  },
  heroTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    flexWrap: "wrap",
  },
  heroLabel: {
    fontSize: 14,
    fontWeight: "500",
    color: COLORS.inkMuted,
  },
  deltaPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  deltaDown: { backgroundColor: COLORS.successSoft },
  deltaUp: { backgroundColor: COLORS.dangerSoft },
  deltaFlat: { backgroundColor: COLORS.surfaceSubtle },
  deltaText: {
    fontSize: 11.5,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  deltaFlatText: { color: COLORS.inkSecondary },
  heroValue: {
    fontSize: 40,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -1.4,
    fontVariant: ["tabular-nums"],
    marginTop: 2,
  },
  heroCents: {
    fontSize: 24,
    fontWeight: "500",
    color: COLORS.inkMuted,
    letterSpacing: -0.4,
  },
  heroSub: {
    fontSize: 13,
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  detailHeroBarWrap: {
    marginTop: SPACING.md,
  },
  heroStatsRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: SPACING.md,
    paddingTop: SPACING.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.divider,
  },
  heroStat: { flex: 1, gap: 2 },
  heroStatDivider: {
    width: StyleSheet.hairlineWidth,
    height: 28,
    backgroundColor: COLORS.divider,
    marginHorizontal: SPACING.sm,
  },
  heroStatLabel: {
    fontSize: 12,
    fontWeight: "400",
    color: COLORS.inkMuted,
  },
  heroStatValue: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  heroUnder: { color: COLORS.success },
  heroOver: { color: COLORS.danger },
  historyPrompt: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    padding: SPACING.lg,
    ...SHADOWS.card,
  },
  historyPromptIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: COLORS.primarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  historyPromptBody: { flex: 1, gap: 2 },
  historyPromptTitle: { fontSize: 14, fontWeight: "700", color: COLORS.ink },
  historyPromptSub: { fontSize: 12, color: COLORS.inkMuted, lineHeight: 17 },
  section: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    padding: SPACING.lg,
    gap: SPACING.md,
    ...SHADOWS.card,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.2,
  },
  sectionHint: {
    fontSize: 11,
    color: COLORS.inkMuted,
    fontWeight: "600",
    textAlign: "right",
  },
  sectionSubHint: {
    fontSize: 12,
    color: COLORS.inkMuted,
    marginTop: 1,
  },
  settingsLinkBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    minHeight: 32,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.primarySoft,
  },
  settingsLinkText: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  mixSegRow: {
    flexDirection: "row",
    height: 12,
    gap: 2,
  },
  mixSeg: {
    flexBasis: 0,
    height: 12,
    minWidth: 6,
  },
  catList: {
    marginTop: 2,
  },
  emptyText: { fontSize: 14, color: COLORS.inkMuted },
  catRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
    paddingVertical: 11,
  },
  catRowBorder: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.divider,
  },
  catRowPressed: {
    opacity: 0.7,
  },
  catIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  catMain: {
    flex: 1,
    gap: 5,
  },
  barTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  barName: { fontSize: 14, fontWeight: "700", color: COLORS.ink, flex: 1 },
  barCount: { color: COLORS.inkMuted, fontWeight: "500", fontSize: 12 },
  barAmount: {
    fontSize: 13,
    fontWeight: "700",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  barBudgetCap: {
    fontWeight: "500",
    color: COLORS.inkMuted,
  },
  catFoot: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  catFootMuted: {
    fontSize: 11,
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  catLeft: { fontSize: 11, fontWeight: "700", fontVariant: ["tabular-nums"] },
  catLeftOk: { color: COLORS.success },
  catLeftOver: { color: COLORS.danger },
  unusedToggleBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    minHeight: 44,
    paddingTop: 6,
  },
  unusedToggleText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  splitBudgetNote: {
    fontSize: 12,
    color: COLORS.inkMuted,
    lineHeight: 17,
    paddingTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.divider,
    fontVariant: ["tabular-nums"],
  },
  emptyMonthCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.xl,
    alignItems: "center",
    gap: 8,
    ...SHADOWS.card,
  },
  emptyMonthIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: COLORS.primarySoft,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 2,
  },
  emptyMonthTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: COLORS.ink,
    textAlign: "center",
    letterSpacing: -0.2,
  },
  emptyMonthSub: {
    fontSize: 13,
    color: COLORS.inkMuted,
    textAlign: "center",
    lineHeight: 18,
  },
  emptyMonthBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginTop: 4,
    paddingHorizontal: 16,
    minHeight: 44,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.primarySoft,
  },
  emptyMonthBtnText: {
    fontSize: 13.5,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  memberRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
    paddingVertical: 6,
  },
  memberAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  memberAvatarText: {
    color: COLORS.white,
    fontSize: 12.5,
    fontWeight: "700",
    letterSpacing: 0.2,
  },
  sheetRoot: { flex: 1, backgroundColor: COLORS.bg },
  sheetFlex: { flex: 1 },
  sheetContextBar: {
    backgroundColor: COLORS.surface,
    paddingHorizontal: SPACING.lg,
    paddingBottom: 9,
    marginTop: -6,
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.border,
  },
  sheetSubtitle: {
    fontSize: 12,
    color: COLORS.inkMuted,
    fontWeight: "500",
    fontVariant: ["tabular-nums"],
  },
  sheetListContent: {
    padding: SPACING.lg,
    paddingBottom: 40,
    maxWidth: LAYOUT.pageMaxWidth,
    width: "100%",
    alignSelf: "center",
  },
  sheetListHeader: {
    gap: SPACING.md,
    marginBottom: SPACING.xs,
  },
  clearSearchBtn: {
    marginTop: 4,
    paddingHorizontal: 14,
    minHeight: 44,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.primarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  clearSearchBtnText: {
    fontSize: 13.5,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  detailHeroBadgeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexShrink: 1,
  },
  detailCatIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  setCapLinkRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: SPACING.sm,
    paddingTop: SPACING.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.divider,
    minHeight: 44,
  },
  setCapLinkText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  grossRefundStrip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 8,
    marginTop: SPACING.sm,
    paddingTop: SPACING.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.divider,
  },
  grossRefundText: {
    fontSize: 12,
    color: COLORS.inkSecondary,
    fontWeight: "500",
    fontVariant: ["tabular-nums"],
  },
  grossRefundCredit: {
    fontSize: 12,
    color: COLORS.success,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  detailMemberRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
    paddingVertical: 10,
  },
  detailTxSection: {
    gap: SPACING.sm,
    marginTop: 2,
  },
  detailTxHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 4,
  },
  searchWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.surfaceSubtle,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    minHeight: 42,
  },
  searchInput: {
    flex: 1,
    fontSize: 16,
    color: COLORS.ink,
    paddingVertical: 8,
  },
  emptyDetailCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    paddingVertical: 28,
    paddingHorizontal: SPACING.lg,
    alignItems: "center",
    gap: 8,
    ...SHADOWS.card,
  },
  emptyDetailText: {
    fontSize: 13.5,
    color: COLORS.inkMuted,
    textAlign: "center",
    lineHeight: 19,
  },
  dayHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 6,
    paddingTop: SPACING.md,
    paddingBottom: 6,
  },
  dayTitle: {
    fontSize: 12.5,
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
  heroLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  heroMemberDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    flexShrink: 0,
  },
  heroMemberStrip: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 10,
  },
  heroMemberPillSlot: {
    flex: 1,
    minWidth: 126,
  },
  heroMemberPill: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 8,
    gap: 3,
  },
  heroMemberPillTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  heroMemberName: {
    flex: 1,
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.obsidianInkSecondary,
  },
  heroMemberPct: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.obsidianInkMuted,
    fontVariant: ["tabular-nums"],
  },
  heroMemberAmt: {
    fontSize: 15.5,
    fontWeight: "700",
    letterSpacing: -0.25,
    fontVariant: ["tabular-nums"],
  },
  catMemberSplitRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 10,
    marginTop: 2,
  },
  catMemberSplitItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  catMemberSplitDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  catMemberSplitText: {
    fontSize: 11,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  combinedSplitWrap: {
    gap: 6,
    marginBottom: 4,
  },
  combinedSplitBar: {
    flexDirection: "row",
    height: 12,
    borderRadius: 6,
    backgroundColor: COLORS.surfaceSubtle,
    gap: 2,
  },
  combinedSplitBarSm: {
    flexDirection: "row",
    height: 9,
    borderRadius: 4.5,
    overflow: "hidden",
    backgroundColor: COLORS.surfaceSubtle,
    gap: 2,
    marginBottom: 4,
  },
  combinedSplitSeg: {
    height: "100%",
  },
  combinedSplitLegend: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  combinedSplitLegendText: {
    fontSize: 12,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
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
