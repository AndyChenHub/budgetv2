import { Ionicons } from "@expo/vector-icons";
import {
  formatCents,
  type BudgetTransaction,
} from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import { useLocalSearchParams, useRouter } from "expo-router";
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
import { TransactionEditorModal } from "../../components/TransactionEditorModal";
import { TransactionRow } from "../../components/TransactionRow";
import { useBudget } from "../../context/BudgetContext";
import { formatCategoryLabel, getCategoryVisual } from "../../lib/categories";
import { getCurrentMonthKey, getLocalTodayIso } from "../../lib/id";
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
  matchesBudgetViewScope,
} from "../../lib/summary";
import {
  canChangeBudgetScope,
  canEditTransaction,
  countUnsortedForMember,
  groupTransactionsByDate,
} from "../../lib/transactions";
import {
  COLORS,
  RADIUS,
  SHADOWS,
  SPACING,
  buildUniqueMemberLabels,
  getCurrencySymbol,
  splitFormattedCurrency,
} from "../../theme";

export default function SummaryScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ month?: string }>();
  const {
    mode,
    loading,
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
  const [detailCategory, setDetailCategory] = useState<string | null>(null);
  const [detailQuery, setDetailQuery] = useState("");
  const [editingTx, setEditingTx] = useState<BudgetTransaction | null>(null);
  const pendingEditTxRef = useRef<BudgetTransaction | null>(null);
  const pendingReturnCatRef = useRef<string | null>(null);
  const pendingOpenSettingsRef = useRef(false);
  const returnCategoryRef = useRef<string | null>(null);
  const modalTransitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "err" } | null>(
    null,
  );
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const requested = typeof params.month === "string" ? params.month : "";
    if (requested && months.includes(requested)) {
      setSelectedMonth(requested);
    }
  }, [params.month, months]);

  useEffect(() => {
    setDetailCategory(null);
    setDetailQuery("");
    setEditingTx(null);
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
  const monthIdx = Math.max(0, months.indexOf(effectiveMonth));
  const prevMonthKey = months[monthIdx + 1] ?? null;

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
      computeMonthlyTrend(transactions, members, dataMonths, {
        scopeKey: effectiveMemberScope,
        sharedCategoryBudgets: household.sharedCategoryBudgets,
        maxMonths: 12,
      }),
    [
      transactions,
      members,
      dataMonths,
      effectiveMemberScope,
      household.sharedCategoryBudgets,
    ],
  );

  const scopedUnsortedCount = useMemo(
    () =>
      activeMember &&
      (effectiveMemberScope === "all" ||
        effectiveMemberScope === activeMember.id)
        ? countUnsortedForMember(transactions, activeMember.id)
        : 0,
    [transactions, activeMember, effectiveMemberScope],
  );

  const positiveSpendCategories = useMemo(
    () => summary.byCategory.filter((r) => r.totalCents > 0),
    [summary.byCategory],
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
        displayName: m.displayName,
        color: getMemberSummaryColors(m).vivid,
      })),
    [members],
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
    const q = detailQuery.trim().toLowerCase();
    if (!q) return categoryDetail.visibleTransactions;
    return categoryDetail.visibleTransactions.filter((t) =>
      t.description.toLowerCase().includes(q),
    );
  }, [categoryDetail, detailQuery]);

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
      router.push("/(tabs)/settings");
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

  function openBudgetsInSettings() {
    returnCategoryRef.current = null;
    if (Platform.OS === "ios" && detailCategory !== null) {
      pendingOpenSettingsRef.current = true;
      setDetailCategory(null);
      if (modalTransitionTimerRef.current) {
        clearTimeout(modalTransitionTimerRef.current);
      }
      modalTransitionTimerRef.current = setTimeout(flushPendingEdit, 320);
      return;
    }
    setDetailCategory(null);
    router.push("/(tabs)/settings");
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
  const compactSpendLabel = `${heroIsCredit ? "+" : ""}${formatCompactCents(Math.abs(summary.totalCents))}`;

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

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.topHeader}>
        <View style={styles.titleCluster}>
          <Text style={styles.title} numberOfLines={1}>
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
                {compactSpendLabel}
              </Text>
            </Animated.View>
          </View>
        </View>
      </View>

      {toast ? (
        <View
          style={[
            styles.toast,
            styles.toastPinned,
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

        {queuedMutations.length > 0 ? (
          <Pressable
            onPress={() => {
              if (!syncingQueue) void flushOfflineQueue();
            }}
            disabled={syncingQueue}
            style={({ pressed }) => [
              styles.statusInfoBanner,
              pressed && !syncingQueue && styles.pressedFade,
            ]}
            accessibilityRole="button"
            accessibilityLabel={
              syncingQueue
                ? `Syncing ${queuedMutations.length} updates`
                : `Retry syncing ${queuedMutations.length} queued updates`
            }
          >
            <Ionicons
              name={syncingQueue ? "sync-outline" : "cloud-offline-outline"}
              size={14}
              color={COLORS.info}
            />
            <Text style={styles.statusInfoText}>
              {syncingQueue
                ? `Syncing ${queuedMutations.length} update${queuedMutations.length === 1 ? "" : "s"}…`
                : `${queuedMutations.length} update${queuedMutations.length === 1 ? "" : "s"} waiting — tap to retry`}
            </Text>
          </Pressable>
        ) : null}

        {error ? (
          <Pressable
            onPress={() => void refresh()}
            disabled={refreshing}
            style={({ pressed }) => [
              styles.statusErrBanner,
              pressed && styles.pressedFade,
            ]}
            accessibilityRole="button"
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

        <MonthStrip
          months={months}
          dataMonths={dataMonths}
          currentMonth={currentMonth}
          selectedMonth={effectiveMonth}
          onSelect={setSelectedMonth}
          horizontalPadding={0}
        />

        <SlidingSegmentedControl
          options={memberSegmentOptions}
          selectedKey={effectiveMemberScope}
          onSelect={setMemberScope}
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
              scopedMemberPalette && {
                borderTopWidth: 2,
                borderTopColor: scopedMemberPalette.vivid,
              },
            ]}
          >
            <View style={styles.obsidianHeroBody}>
              <View style={styles.heroTopRow}>
                <View style={styles.heroLabelRow}>
                  {scopedMemberPalette ? (
                    <View
                      style={[
                        styles.heroMemberDot,
                        { backgroundColor: scopedMemberPalette.vivid },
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
                {momDelta && prevMonthKey ? (
                  <View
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
                      {momDelta.direction === "flat"
                        ? `Same vs ${formatMonthShortLabel(prevMonthKey)}`
                        : `${momDelta.percentChange}% vs ${formatMonthShortLabel(prevMonthKey)}`}
                    </Text>
                  </View>
                ) : null}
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

              {hasAnyBudget || positiveSpendSum > 0 ? (
                <AnimatedBar
                  progress={heroBarFraction}
                  height={10}
                  borderRadius={5}
                  trackColor={COLORS.obsidianTrack}
                  fillColor={
                    scopedMemberPalette
                      ? scopedMemberPalette.vivid
                      : overallOver
                        ? COLORS.obsidianDanger
                        : COLORS.obsidianTint
                  }
                  style={styles.obsidianBarWrap}
                >
                  {isMultiMemberScope && positiveMemberTotals.length > 0 ? (
                    <View style={styles.obsidianSegRow}>
                      {positiveMemberTotals.map((mRow) => {
                        const pal = getMemberSummaryColors(mRow);
                        return (
                          <View
                            key={mRow.memberId}
                            style={[
                              styles.obsidianSeg,
                              {
                                flexGrow: Math.max(mRow.totalCents, 1),
                                backgroundColor: pal.vivid,
                              },
                            ]}
                          />
                        );
                      })}
                    </View>
                  ) : null}
                </AnimatedBar>
              ) : null}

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
                              { backgroundColor: pal.vivid },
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
                  +{formatCompactCents(monthlyCashflow.totalIncomeCents)}
                </Text>
              </View>
            ) : null}
            <View style={styles.cashflowCell}>
              <Text style={styles.cashflowLabel}>Fixed / mo</Text>
              <Text style={styles.cashflowVal}>
                −{formatCompactCents(monthlyCashflow.recurringExpenseCents)}
              </Text>
            </View>
            <View style={styles.cashflowCell}>
              <Text style={styles.cashflowLabel}>Total Out</Text>
              <Text style={styles.cashflowVal}>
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
                >
                  {monthlyCashflow.netCashflowCents >= 0 ? "+" : "−"}
                  {formatCompactCents(Math.abs(monthlyCashflow.netCashflowCents))}
                </Text>
              </View>
            ) : null}
          </Pressable>
        ) : null}

        {/* 2-UP QUICK HIGHLIGHT STRIP */}
        {summary.transactionCount > 0 ? (
          <View style={styles.highlightStrip}>
            {topCategoryRow ? (
              (() => {
                const topVis = getCategoryVisual(topCategoryRow.category);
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
                      {formatCompactCents(topCategoryRow.totalCents)} ·{" "}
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
                  ? `+${formatCompactCents(Math.abs(summary.refundTotalCents))} refunded`
                  : `${purchaseStats.expenseCount} purchase${purchaseStats.expenseCount === 1 ? "" : "s"}`}
              </Text>
            </View>
          </View>
        ) : null}

        {trendPoints.length > 1 ? (
          <MonthlyTrendChart
            points={trendPoints}
            selectedMonth={effectiveMonth}
            onSelectMonth={setSelectedMonth}
            stackedByMember={isMultiMemberScope}
            accentColor={scopedMemberPalette?.vivid}
            mutedAccentColor={scopedMemberPalette?.muted}
            legendMembers={isMultiMemberScope ? trendLegendMembers : undefined}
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
                Monthly trends build automatically
              </Text>
              <Text style={styles.historyPromptSub}>
                Log transactions across two or more months to compare spending
                trends side by side.
              </Text>
            </View>
          </View>
        )}

        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <View>
              <Text style={styles.sectionTitle}>Category Breakdown</Text>
              <Text style={styles.sectionSubHint}>Tap a category for details</Text>
            </View>
            <Pressable
              onPress={openBudgetsInSettings}
              hitSlop={10}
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
            <AnimatedBar
              progress={1}
              height={11}
              borderRadius={5.5}
              trackColor={COLORS.surfaceSubtle}
            >
              <View style={styles.mixSegRow}>
                {positiveSpendCategories.map((row) => {
                  const vis = getCategoryVisual(row.category);
                  return (
                    <View
                      key={row.category}
                      style={[
                        styles.mixSeg,
                        {
                          flexGrow: Math.max(row.totalCents, 1),
                          backgroundColor: vis.color,
                        },
                      ]}
                    />
                  );
                })}
              </View>
            </AnimatedBar>
          ) : null}

          <View style={styles.catList}>
            {summary.byCategory.map((row, idx) => {
              const vis = getCategoryVisual(row.category);
              const barWidth = row.isOverBudget
                ? 100
                : row.budgetPercent !== null
                  ? Math.min(row.budgetPercent, 100)
                  : row.percent;
              const showBar = barWidth > 0;
              const barColor = row.isOverBudget
                ? COLORS.dangerMark
                : row.budgetPercent !== null && row.budgetPercent >= 85
                  ? COLORS.warning
                  : vis.color;
              const positiveCatMembers = isMultiMemberScope
                ? row.byMember.filter((s) => s.totalCents > 0)
                : [];
              const nonZeroCatMembers = isMultiMemberScope
                ? row.byMember.filter((s) => s.totalCents !== 0)
                : [];
              const isLast = idx === summary.byCategory.length - 1;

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
                    >
                      {!row.isOverBudget && positiveCatMembers.length > 0 ? (
                        <View style={styles.catMemberSegRow}>
                          {positiveCatMembers.map((slice) => {
                            const pal = getMemberSummaryColors(slice);
                            return (
                              <View
                                key={slice.memberId}
                                style={[
                                  styles.catMemberSeg,
                                  {
                                    flexGrow: Math.max(slice.totalCents, 1),
                                    backgroundColor: pal.color,
                                  },
                                ]}
                              />
                            );
                          })}
                        </View>
                      ) : null}
                    </AnimatedBar>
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
                                {slice.displayName}{" "}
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
                            ? "$0 budget"
                            : "$0 cap"}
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
          </View>
        </View>

        {isMultiMemberScope ? (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>
                {isTogetherScope ? "Together Paid Split" : "Household Split"}
              </Text>
              <Text style={styles.sectionHint}>Tap member to focus</Text>
            </View>
            {orderedMemberTotals.length === 0 ? (
              <Text style={styles.emptyText}>No member activity yet.</Text>
            ) : (
              <>
                {positiveMemberTotals.length > 0 ? (
                  <View style={styles.combinedSplitWrap}>
                    <View style={styles.combinedSplitBar}>
                      {positiveMemberTotals.map((mRow) => {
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
                ) : null}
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
                        {row.displayName.slice(0, 1).toUpperCase()}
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
        {categoryDetail ? (
          <SafeAreaView style={styles.sheetRoot}>
            <View style={styles.sheetHeader}>
              <Pressable
                onPress={() => setDetailCategory(null)}
                hitSlop={10}
                style={styles.sheetHeaderBtn}
                accessibilityRole="button"
                accessibilityLabel="Close category breakdown"
              >
                <Text style={styles.sheetDoneText}>Done</Text>
              </Pressable>
              <View style={styles.sheetTitleBlock}>
                <Text style={styles.sheetTitle} numberOfLines={1}>
                  {formatCategoryLabel(categoryDetail.category)}
                </Text>
                <Text style={styles.sheetSubtitle} numberOfLines={1}>
                  {formatMonthLabel(effectiveMonth)} ·{" "}
                  {isTogetherScope
                    ? "Together"
                    : scopedMember
                      ? scopedMember.displayName
                      : "All Household"}
                </Text>
              </View>
              <Pressable
                onPress={openBudgetsInSettings}
                hitSlop={10}
                style={[styles.sheetHeaderBtn, styles.sheetHeaderBtnRight]}
                accessibilityRole="button"
                accessibilityLabel="Edit monthly budgets in Settings"
              >
                <Text style={styles.sheetActionText}>Caps</Text>
              </Pressable>
            </View>

            <ScrollView
              contentContainerStyle={styles.sheetContent}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {(() => {
                const vis = getCategoryVisual(categoryDetail.category);
                const hasCap = categoryDetail.budgetCents > 0;
                const pct = categoryDetail.budgetPercent ?? 0;
                const fillColor = categoryDetail.isOverBudget
                  ? COLORS.dangerMark
                  : hasCap && pct >= 85
                    ? COLORS.warning
                    : vis.color;
                const parts = splitFormattedCurrency(
                  formatCents(
                    Math.abs(categoryDetail.totalCents),
                    household.currencyCode,
                  ),
                );
                const isNetCredit = categoryDetail.totalCents < 0;

                return (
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
                      {categoryDetail.momDelta && prevMonthKey ? (
                        <View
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
                            {categoryDetail.momDelta.direction === "flat"
                              ? `Same vs ${formatMonthShortLabel(prevMonthKey)}`
                              : `${categoryDetail.momDelta.percentChange}% vs ${formatMonthShortLabel(prevMonthKey)}`}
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
                              {hasCap ? `${pct}%` : "No cap"}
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
                );
              })()}

              {isMultiMemberScope && categoryDetail.byMember.length > 0 ? (() => {
                const detailPositiveMembers = members
                  .map((m) =>
                    categoryDetail.byMember.find((r) => r.memberId === m.id),
                  )
                  .filter(
                    (r): r is NonNullable<typeof r> =>
                      Boolean(r) && r!.totalCents > 0,
                  );
                return (
                <View style={styles.section}>
                  <View style={styles.sectionHeader}>
                    <Text style={styles.sectionTitle}>Member Split</Text>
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
                    const isLast = idx === categoryDetail.byMember.length - 1;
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
                            {mRow.displayName.slice(0, 1).toUpperCase()}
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
                              style={[styles.barAmount, { color: pal.color }]}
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
                              mRow.isOverBudget ? COLORS.dangerMark : pal.color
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
                );
              })() : null}

                <View style={styles.detailTxSection}>
                  <View style={styles.detailTxHeader}>
                    <Text style={styles.sectionTitle}>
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

                  {detailDayGroups.length === 0 ? (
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
                    </View>
                  ) : (
                    detailDayGroups.map((group) => (
                      <View key={group.key} style={styles.dayGroup}>
                        <View style={styles.dayHeader}>
                          <Text style={styles.dayTitle}>{group.title}</Text>
                          <Text style={styles.dayTotal}>
                            {group.totalCents < 0
                              ? `+${formatCents(Math.abs(group.totalCents), household.currencyCode)}`
                              : formatCents(
                                  group.totalCents,
                                  household.currencyCode,
                                )}
                          </Text>
                        </View>
                        {group.data.map((item, idx) => {
                          const payer = isMultiMemberScope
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
                              showScopeBadge={effectiveMemberScope === "all"}
                              onSort={startEditFromBreakdown}
                              onEdit={startEditFromBreakdown}
                              grouped
                              isFirst={idx === 0}
                              isLast={idx === group.data.length - 1}
                            />
                          );
                        })}
                      </View>
                    ))
                  )}
                </View>
            </ScrollView>
          </SafeAreaView>
        ) : null}
      </Modal>

      <TransactionEditorModal
        visible={editingTx !== null}
        mode="edit"
        transaction={editingTx}
        categories={household.categories}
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
    maxWidth: 680,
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
    maxWidth: 680,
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
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
  },
  toastPinned: {
    marginHorizontal: SPACING.lg,
    marginBottom: 8,
    maxWidth: 648,
    width: "92%",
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
  obsidianBarWrap: {
    marginTop: SPACING.md,
  },
  obsidianSegRow: {
    flex: 1,
    flexDirection: "row",
    height: 10,
    gap: 2,
  },
  obsidianSeg: {
    height: 10,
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
  heroSub: { fontSize: 13, color: COLORS.inkMuted },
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
    flex: 1,
    flexDirection: "row",
    height: 11,
    gap: 2,
  },
  mixSeg: {
    height: 11,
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
  catFootMuted: { fontSize: 11, color: COLORS.inkMuted },
  catLeft: { fontSize: 11, fontWeight: "700", fontVariant: ["tabular-nums"] },
  catLeftOk: { color: COLORS.success },
  catLeftOver: { color: COLORS.danger },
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
    fontSize: 14,
    fontWeight: "700",
  },
  sheetRoot: { flex: 1, backgroundColor: COLORS.bg },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.lg,
    paddingVertical: 12,
    backgroundColor: COLORS.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.separator,
    gap: SPACING.sm,
  },
  sheetHeaderBtn: {
    minWidth: 56,
    minHeight: 44,
    justifyContent: "center",
  },
  sheetHeaderBtnRight: {
    alignItems: "flex-end",
  },
  sheetDoneText: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  sheetActionText: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  sheetTitleBlock: {
    flex: 1,
    alignItems: "center",
    gap: 1,
  },
  sheetTitle: {
    fontSize: 16.5,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.2,
  },
  sheetSubtitle: {
    fontSize: 12,
    color: COLORS.inkMuted,
    fontWeight: "500",
    fontVariant: ["tabular-nums"],
  },
  sheetContent: {
    padding: SPACING.lg,
    gap: SPACING.md,
    paddingBottom: 40,
    maxWidth: 680,
    width: "100%",
    alignSelf: "center",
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
  dayGroup: {
    gap: 0,
    marginTop: 4,
  },
  dayHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 6,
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
  catMemberSegRow: {
    flex: 1,
    flexDirection: "row",
    height: 7,
    gap: 1.5,
  },
  catMemberSeg: {
    height: 7,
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
    height: 11,
    borderRadius: 5.5,
    overflow: "hidden",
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
