import { Ionicons } from "@expo/vector-icons";
import {
  centsToDecimalNumber,
  formatCents,
  parseCurrencyToCents,
  type BudgetTransaction,
} from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Modal,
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
import { RecentTransactionsCard } from "../../components/RecentTransactionsCard";
import { SyncBadge } from "../../components/SyncBadge";
import {
  TransactionEditorModal,
  type EditorMode,
} from "../../components/TransactionEditorModal";
import { TransactionRow } from "../../components/TransactionRow";
import { useBudget } from "../../context/BudgetContext";
import { formatCategoryLabel, getCategoryVisual } from "../../lib/categories";
import { getCurrentMonthKey, getLocalTodayIso } from "../../lib/id";
import { computeSavingsGoalProgress } from "../../lib/savingsGoal";
import {
  buildContinuousMonthRange,
  computeMonthOverMonthDelta,
  computeMonthlySummary,
  formatCompactCents,
  formatMonthLabel,
  formatMonthShortLabel,
  getAvailableMonths,
} from "../../lib/summary";
import {
  getMemberAvailableMonths,
  getMemberMonthTabLabel,
  groupTransactionsByDate,
  sortRecentTransactions,
} from "../../lib/transactions";
import {
  COLORS,
  RADIUS,
  SHADOWS,
  SPACING,
  splitFormattedCurrency,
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
    myTransactions,
    myUnsortedCount,
    queuedMutations,
    refresh,
    createManual,
    approveInbox,
    dismissInbox,
    editLogged,
    deleteTransaction,
    retrySync,
    pullingSheets,
    pullFromSheets,
    reopenTriageDeck,
    savingsGoal,
    updateSavingsGoal,
    simulateApplePayTap,
  } = useBudget();

  const todayIso = getLocalTodayIso();
  const currentMonth = getCurrentMonthKey();
  const [scope, setScope] = useState<"me" | "all">("me");

  const dataMonths = useMemo(
    () =>
      scope === "all"
        ? getAvailableMonths(transactions, currentMonth)
        : getMemberAvailableMonths(
            myTransactions,
            activeMember?.id ?? null,
            currentMonth,
          ),
    [scope, transactions, myTransactions, activeMember?.id, currentMonth],
  );

  const monthRange = useMemo(
    () => buildContinuousMonthRange(dataMonths, currentMonth),
    [dataMonths, currentMonth],
  );
  const months = monthRange.monthsDesc;

  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [drawerCategory, setDrawerCategory] = useState<string | null>(null); // "ALL" or category key
  const [drawerQuery, setDrawerQuery] = useState("");
  const [editorVisible, setEditorVisible] = useState(false);
  const [editorMode, setEditorMode] = useState<EditorMode>("create");
  const [selectedTx, setSelectedTx] = useState<BudgetTransaction | null>(null);

  // Savings goal editor state
  const [goalModalOpen, setGoalModalOpen] = useState(false);
  const [goalNameInput, setGoalNameInput] = useState("");
  const [goalTargetInput, setGoalTargetInput] = useState("");
  const [goalAutoTrack, setGoalAutoTrack] = useState(true);
  const [goalSavedInput, setGoalSavedInput] = useState("");
  const [goalError, setGoalError] = useState<string | null>(null);
  const [savingGoal, setSavingGoal] = useState(false);

  const [toast, setToast] = useState<{ text: string; tone: "ok" | "err" } | null>(
    null,
  );
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setEditorVisible(false);
    setSelectedTx(null);
    setDrawerCategory(null);
  }, [activeMember?.id]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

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

  const targetTabLabel = useMemo(
    () =>
      getMemberMonthTabLabel(
        household.sheetConfig,
        effectiveMonth,
        activeMember?.sheetCode,
      ),
    [household.sheetConfig, effectiveMonth, activeMember?.sheetCode],
  );

  const summary = useMemo(
    () =>
      computeMonthlySummary(
        scope === "all" ? transactions : myTransactions,
        members,
        effectiveMonth,
        {
          categories: household.categories,
          memberId: scope === "all" ? null : (activeMember?.id ?? null),
        },
      ),
    [
      scope,
      transactions,
      myTransactions,
      members,
      effectiveMonth,
      household.categories,
      activeMember?.id,
    ],
  );

  const prevSummary = useMemo(
    () =>
      prevMonthKey
        ? computeMonthlySummary(
            scope === "all" ? transactions : myTransactions,
            members,
            prevMonthKey,
            {
              categories: household.categories,
              memberId: scope === "all" ? null : (activeMember?.id ?? null),
            },
          )
        : null,
    [
      scope,
      transactions,
      myTransactions,
      members,
      prevMonthKey,
      household.categories,
      activeMember?.id,
    ],
  );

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
          const vis = getCategoryVisual(row.category);
          return {
            key: row.category,
            label: vis.label,
            valueCents: row.totalCents,
            percent: row.percent,
            color: vis.color,
          };
        }),
    [summary.byCategory],
  );

  const topLegend = donutSlices.slice(0, 3);
  const extraSliceCount = Math.max(0, donutSlices.length - topLegend.length);
  const positiveSpendSum = useMemo(
    () => donutSlices.reduce((sum, s) => sum + s.valueCents, 0),
    [donutSlices],
  );

  const goalProgress = useMemo(
    () =>
      computeSavingsGoalProgress(
        savingsGoal,
        summary.totalBudgetCents,
        summary.totalCents,
      ),
    [savingsGoal, summary.totalBudgetCents, summary.totalCents],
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

  // Personal logged transactions for the selected month (strictly scoped to activeMember).
  const myMonthLogged = useMemo(
    () =>
      sortRecentTransactions(
        myTransactions.filter(
          (t) => t.status === "logged" && t.txDate.startsWith(effectiveMonth),
        ),
      ),
    [myTransactions, effectiveMonth],
  );

  const myFailedMonthRows = useMemo(
    () => myMonthLogged.filter((t) => t.syncStatus === "failed"),
    [myMonthLogged],
  );

  const drawerItems = useMemo(() => {
    if (!drawerCategory) return [];
    const q = drawerQuery.trim().toLowerCase();
    return myMonthLogged.filter((tx) => {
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
  }, [drawerCategory, drawerQuery, myMonthLogged]);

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

  function openGoalEditor() {
    setGoalNameInput(savingsGoal.name);
    setGoalTargetInput(
      centsToDecimalNumber(savingsGoal.targetCents).toFixed(2),
    );
    setGoalAutoTrack(savingsGoal.savedOverrideCents === null);
    setGoalSavedInput(
      savingsGoal.savedOverrideCents !== null
        ? centsToDecimalNumber(savingsGoal.savedOverrideCents).toFixed(2)
        : centsToDecimalNumber(goalProgress.savedCents).toFixed(2),
    );
    setGoalError(null);
    setGoalModalOpen(true);
  }

  async function saveGoal() {
    if (savingGoal) return;
    setGoalError(null);
    let targetCents: number;
    try {
      targetCents = parseCurrencyToCents(goalTargetInput);
    } catch {
      setGoalError("Enter a valid positive target amount.");
      return;
    }
    if (targetCents < 100) {
      setGoalError("Target amount must be at least $1.00.");
      return;
    }

    let savedOverrideCents: number | null = null;
    if (!goalAutoTrack) {
      const trimmed = goalSavedInput.trim();
      const normalized = trimmed.replace(/[$,\s]/g, "");
      if (normalized === "" || /^0+(?:\.0+)?$/.test(normalized)) {
        savedOverrideCents = 0;
      } else {
        try {
          savedOverrideCents = parseCurrencyToCents(trimmed);
        } catch {
          setGoalError("Enter 0 or a valid positive saved amount.");
          return;
        }
      }
    }

    setSavingGoal(true);
    try {
      await updateSavingsGoal({
        name: goalNameInput.trim() || "Monthly Savings Goal",
        targetCents,
        savedOverrideCents,
      });
      setGoalModalOpen(false);
      showToast("Savings goal updated");
    } catch {
      setGoalError("Could not save goal. Please try again.");
    } finally {
      setSavingGoal(false);
    }
  }

  async function handlePullSheets() {
    if (pullingSheets) return;
    try {
      const res = await pullFromSheets();
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
      const changed = res.inserted + res.restored + res.removed;
      showToast(
        changed > 0
          ? `Synced ${res.months.length} month(s) · +${res.inserted + res.restored} imported`
          : `All ${res.tabsScanned} Sheet tab(s) up to date`,
      );
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : "Could not pull from Google Sheets.",
        "err",
      );
    }
  }

  async function handleSimulateCard() {
    if (!simulateApplePayTap) return;
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
      () => undefined,
    );
    await simulateApplePayTap();
    reopenTriageDeck();
  }

  const hasBudget = summary.totalBudgetCents > 0;
  const isOver = hasBudget && summary.leftToSpendCents < 0;
  const budgetUsedPct = hasBudget
    ? Math.min(
        100,
        Math.max(
          summary.totalCents > 0 ? 4 : 0,
          Math.round((summary.totalCents / summary.totalBudgetCents) * 100),
        ),
      )
    : positiveSpendSum > 0
      ? 100
      : 0;
  const balanceDisplay = hasBudget
    ? isOver
      ? `−${formatCents(Math.abs(summary.leftToSpendCents), household.currencyCode)}`
      : formatCents(summary.leftToSpendCents, household.currencyCode)
    : formatCents(summary.totalCents, household.currencyCode);
  const balanceParts = splitFormattedCurrency(balanceDisplay);

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      {/* Native iOS Large Title Navigation Header */}
      <View style={styles.topHeader}>
        <View style={styles.identityInline}>
          <Text style={styles.title} numberOfLines={1}>
            {activeMember?.displayName ?? "Home"}
          </Text>
          {mode === "demo" ? (
            <View style={styles.demoTag}>
              <Text style={styles.demoTagText}>Demo</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.headerActions}>
          <Pressable
            onPress={() => void handlePullSheets()}
            disabled={pullingSheets}
            hitSlop={4}
            style={({ pressed }) => [
              styles.iconBtn,
              pressed && styles.iconBtnPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Pull historical months from Google Sheets"
          >
            {pullingSheets ? (
              <ActivityIndicator size="small" color={COLORS.tint} />
            ) : (
              <Ionicons
                name="cloud-download-outline"
                size={19}
                color={COLORS.primaryText}
              />
            )}
          </Pressable>

          <Pressable
            onPress={openQuickAdd}
            hitSlop={4}
            style={({ pressed }) => [
              styles.addCircleBtn,
              pressed && styles.pressedOpacity,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Add transaction"
          >
            <Ionicons name="add" size={22} color={COLORS.white} />
          </Pressable>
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
        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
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
              style={styles.warnBanner}
              accessibilityRole="button"
            >
              <Ionicons name="alert-circle" size={15} color={COLORS.warning} />
              <Text style={styles.warnText}>{conflictNotice}</Text>
              <Ionicons name="close" size={14} color={COLORS.warning} />
            </Pressable>
          ) : null}

          {queuedMutations.length > 0 ? (
            <View style={styles.infoBanner}>
              <Ionicons
                name="cloud-offline-outline"
                size={14}
                color={COLORS.info}
              />
              <Text style={styles.infoText}>
                {queuedMutations.length} offline edit
                {queuedMutations.length === 1 ? "" : "s"} queued — pull to sync
              </Text>
            </View>
          ) : null}

          {error ? (
            <View style={styles.errBanner} accessibilityRole="alert">
              <Text style={styles.errText}>{error}</Text>
            </View>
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

          {/* 1. COMPACT BALANCE CARD */}
          <View style={styles.balanceCard}>
            <View style={styles.balanceTopRow}>
              <Text style={styles.balanceLabel}>
                {hasBudget
                  ? isOver
                    ? "Over Monthly Budget"
                    : "Available Balance"
                  : "Monthly Spend"}
              </Text>
              <View style={styles.scopeToggle} accessibilityRole="tablist">
                <Pressable
                  onPress={() => setScope("me")}
                  hitSlop={{ top: 9, bottom: 9, left: 2, right: 2 }}
                  style={[
                    styles.scopeBtn,
                    scope === "me" && styles.scopeBtnActive,
                  ]}
                  accessibilityRole="tab"
                  aria-selected={scope === "me"}
                  accessibilityState={{ selected: scope === "me" }}
                >
                  <Text
                    style={[
                      styles.scopeText,
                      scope === "me" && styles.scopeTextActive,
                    ]}
                  >
                    You
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setScope("all")}
                  hitSlop={{ top: 9, bottom: 9, left: 2, right: 2 }}
                  style={[
                    styles.scopeBtn,
                    scope === "all" && styles.scopeBtnActive,
                  ]}
                  accessibilityRole="tab"
                  aria-selected={scope === "all"}
                  accessibilityState={{ selected: scope === "all" }}
                >
                  <Text
                    style={[
                      styles.scopeText,
                      scope === "all" && styles.scopeTextActive,
                    ]}
                  >
                    All
                  </Text>
                </Pressable>
              </View>
            </View>

            <View style={styles.balanceValueRow}>
              <Text
                style={[styles.balanceValue, isOver && styles.balanceOverValue]}
              >
                {balanceParts.whole}
                {balanceParts.cents ? (
                  <Text
                    style={[
                      styles.balanceCents,
                      isOver && styles.balanceOverValue,
                    ]}
                  >
                    {balanceParts.cents}
                  </Text>
                ) : null}
              </Text>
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
                        ? COLORS.success
                        : momDelta.direction === "up"
                          ? COLORS.danger
                          : COLORS.inkSecondary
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
                      ? "Flat"
                      : `${momDelta.percentChange}% vs ${formatMonthShortLabel(prevMonthKey)}`}
                  </Text>
                </View>
              ) : null}
            </View>

            {/* Multi-segment category spending capacity bar */}
            <View style={styles.capacityTrack}>
              {positiveSpendSum > 0 && budgetUsedPct > 0 ? (
                <View
                  style={[styles.capacityFill, { width: `${budgetUsedPct}%` }]}
                >
                  {donutSlices.map((slice) => (
                    <View
                      key={slice.key}
                      style={[
                        styles.capacitySeg,
                        {
                          flexGrow: Math.max(slice.valueCents, 1),
                          backgroundColor: isOver
                            ? COLORS.dangerMark
                            : slice.color,
                        },
                      ]}
                    />
                  ))}
                </View>
              ) : null}
            </View>

            <View style={styles.balanceMetrics}>
              <View style={styles.metricItem}>
                <Text style={styles.metricLabel}>Budget</Text>
                <Text style={styles.metricVal}>
                  {formatCents(
                    summary.totalBudgetCents,
                    household.currencyCode,
                  )}
                </Text>
              </View>
              <View style={styles.metricItem}>
                <Text style={styles.metricLabel}>Spent</Text>
                <Text style={styles.metricVal}>
                  {formatCents(summary.totalCents, household.currencyCode)}
                </Text>
              </View>
              <View style={styles.metricItemRight}>
                <Text style={styles.metricLabel}>Sheet</Text>
                <Text style={styles.metricVal} numberOfLines={1}>
                  {scope === "all"
                    ? formatMonthShortLabel(effectiveMonth, {
                        includeYear: true,
                      })
                    : targetTabLabel}
                </Text>
              </View>
            </View>
          </View>

          {/* Compact pending-cards prompt when launch deck was skipped */}
          {myUnsortedCount > 0 ? (
            <Pressable
              onPress={reopenTriageDeck}
              style={({ pressed }) => [
                styles.pendingStrip,
                pressed && styles.rowPressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`Sort ${myUnsortedCount} pending transactions`}
            >
              <View style={styles.pendingStripLeft}>
                <View style={styles.pendingDot} />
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
            </Pressable>
          ) : null}

          {/* 2 & 3. MONTHLY SPENDING DONUT + DOCKED SAVINGS GOAL */}
          <View style={styles.overviewModule}>
            <View style={styles.overviewTop}>
              <View style={styles.cardHeader}>
                <View>
                  <Text style={styles.cardTitle}>Monthly Spending</Text>
                  <Text style={styles.cardSub}>
                    {summary.transactionCount} transaction
                    {summary.transactionCount === 1 ? "" : "s"}
                  </Text>
                </View>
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
              </View>

              <View style={styles.donutBody}>
                <DonutChart
                  slices={donutSlices}
                  size={104}
                  strokeWidth={14}
                  centerValue={formatCompactCents(summary.totalCents)}
                  centerLabel="spent"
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
                      <Pressable
                        onPress={() => void handlePullSheets()}
                        disabled={pullingSheets}
                        style={styles.pullMiniBtn}
                        accessibilityRole="button"
                      >
                        <Text style={styles.pullMiniText}>
                          {pullingSheets ? "Syncing…" : "Pull sheets"}
                        </Text>
                      </Pressable>
                    </View>
                  ) : (
                    <>
                      {topLegend.map((item) => (
                        <Pressable
                          key={item.key}
                          onPress={() => {
                            setDrawerQuery("");
                            setDrawerCategory(item.key);
                          }}
                          style={styles.legendRow}
                          accessibilityRole="button"
                          accessibilityLabel={`Inspect ${item.label} transactions`}
                        >
                          <View
                            style={[
                              styles.legendDot,
                              { backgroundColor: item.color },
                            ]}
                          />
                          <Text style={styles.legendName} numberOfLines={1}>
                            {item.label}
                          </Text>
                          <Text style={styles.legendPct}>{item.percent}%</Text>
                          <Text style={styles.legendAmt}>
                            {formatCompactCents(item.valueCents)}
                          </Text>
                        </Pressable>
                      ))}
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

            {/* Docked Savings Goal progress bar directly beneath the donut chart */}
            <Pressable
              onPress={openGoalEditor}
              style={({ pressed }) => [
                styles.goalDock,
                pressed && styles.goalDockPressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`Edit ${goalProgress.name}: ${goalProgress.percent}% complete`}
            >
              <View style={styles.goalTop}>
                <Text style={styles.goalDockTitle} numberOfLines={1}>
                  {goalProgress.name}
                </Text>
                <View style={styles.goalPctWrap}>
                  <Text
                    style={[
                      styles.goalPctText,
                      goalProgress.isComplete && styles.goalPctTextDone,
                    ]}
                  >
                    {Math.min(goalProgress.percent, 100)}%
                  </Text>
                  <Ionicons
                    name="chevron-forward"
                    size={12}
                    color={COLORS.inkSubtle}
                  />
                </View>
              </View>

              <View style={styles.goalTrack}>
                <View
                  style={[
                    styles.goalFill,
                    {
                      width: `${Math.min(
                        Math.max(
                          goalProgress.percent,
                          goalProgress.savedCents > 0 ? 3 : 0,
                        ),
                        100,
                      )}%`,
                      backgroundColor: goalProgress.isComplete
                        ? COLORS.successMark
                        : COLORS.tint,
                    },
                  ]}
                />
              </View>

              <View style={styles.goalFoot}>
                <Text style={styles.goalSaved}>
                  {formatCents(goalProgress.savedCents, household.currencyCode)}{" "}
                  <Text style={styles.goalFootMuted}>saved</Text>
                </Text>
                <Text style={styles.goalFootMuted}>
                  {goalProgress.isComplete
                    ? `Goal reached (${formatCents(goalProgress.targetCents, household.currencyCode)})`
                    : `${formatCents(goalProgress.remainingCents, household.currencyCode)} left of ${formatCents(goalProgress.targetCents, household.currencyCode)}`}
                </Text>
              </View>
            </Pressable>
          </View>

          {/* Inline failed-sync alert (sibling Retry button — zero nested <button>s!) */}
          {myFailedMonthRows.map((tx) => (
            <View key={tx.id} style={styles.failedCard}>
              <Pressable
                onPress={() => openEdit(tx)}
                style={styles.failedInfo}
                accessibilityRole="button"
                accessibilityLabel={`Edit failed sync transaction ${tx.description}`}
              >
                <Ionicons
                  name="warning-outline"
                  size={16}
                  color={COLORS.danger}
                />
                <View style={styles.failedTextCol}>
                  <Text style={styles.failedTitle} numberOfLines={1}>
                    {tx.description} ·{" "}
                    {formatCents(tx.amountCents, household.currencyCode)}
                  </Text>
                  <Text style={styles.failedSub} numberOfLines={1}>
                    {tx.syncError ?? "Google Sheets sync failed"}
                  </Text>
                </View>
              </Pressable>
              <SyncBadge status="failed" onRetry={() => void retrySync(tx.id)} />
            </View>
          ))}

          {/* 4. RECENT TRANSACTIONS (clean minimalist feed with View All) */}
          <RecentTransactionsCard
            items={myMonthLogged}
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
                style={({ pressed }) => [pressed && styles.pressedOpacity]}
                accessibilityRole="button"
                accessibilityLabel="View all monthly transactions"
              >
                <Text style={styles.sectionAction}>
                  All ({myMonthLogged.length})
                </Text>
              </Pressable>
            </View>

            <View style={styles.catGroupCard}>
              {orderedCategories.map((row, idx) => {
                const vis = getCategoryVisual(row.category);
                const isLast = idx === orderedCategories.length - 1;
                const barWidth =
                  row.budgetPercent !== null
                    ? Math.min(row.budgetPercent, 100)
                    : row.percent;
                const isHigh =
                  row.isOverBudget ||
                  (row.budgetPercent !== null && row.budgetPercent >= 85);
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
                        <View style={styles.catTrack}>
                          {barWidth > 0 ? (
                            <View
                              style={[
                                styles.catFill,
                                {
                                  width: `${Math.max(barWidth, 3)}%`,
                                  backgroundColor: isHigh
                                    ? COLORS.dangerMark
                                    : vis.color,
                                },
                              ]}
                            />
                          ) : null}
                        </View>
                      </View>

                      <View style={styles.catRight}>
                        <Text
                          style={[
                            styles.catAmt,
                            row.totalCents === 0 && styles.catAmtZero,
                            isCredit && styles.catAmtCredit,
                          ]}
                        >
                          {isCredit
                            ? `+${formatCents(Math.abs(row.totalCents), household.currencyCode)}`
                            : formatCents(row.totalCents, household.currencyCode)}
                        </Text>
                        <Text
                          style={[styles.catSubAmt, isHigh && styles.catSubOver]}
                        >
                          {row.budgetCents > 0
                            ? `of ${formatCompactCents(row.budgetCents)}`
                            : row.totalCents > 0
                              ? `${row.percent}%`
                              : "—"}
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
            <Pressable
              onPress={() => void handleSimulateCard()}
              style={({ pressed }) => [
                styles.demoSwipeBtn,
                pressed && styles.rowPressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Simulate an Apple Pay transaction and open sorting deck"
            >
              <Ionicons
                name="layers-outline"
                size={16}
                color={COLORS.primaryText}
              />
              <Text style={styles.demoSwipeText}>Simulate Apple Pay tap</Text>
            </Pressable>
          ) : null}
        </ScrollView>
      )}

      {/* Category / All Transactions Drill-Down Sheet */}
      <Modal
        visible={drawerCategory !== null}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setDrawerCategory(null)}
      >
        <SafeAreaView style={styles.drawerRoot}>
          <View style={styles.drawerHeader}>
            <Pressable
              onPress={() => setDrawerCategory(null)}
              hitSlop={10}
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
              <Text style={styles.drawerSub}>
                {formatMonthLabel(effectiveMonth)} · {activeMember?.displayName}
              </Text>
            </View>
            <Pressable
              onPress={() => {
                setDrawerCategory(null);
                openQuickAdd();
              }}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Add transaction"
            >
              <Ionicons name="add" size={24} color={COLORS.primary} />
            </Pressable>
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
                hitSlop={8}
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

          {scope === "all" ? (
            <Text style={styles.drawerPrivacyNote}>
              Showing your own entries ({activeMember?.displayName}). Other
              household members&apos; totals stay aggregated in Summary.
            </Text>
          ) : null}

          <ScrollView contentContainerStyle={styles.drawerScroll}>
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
                  {group.data.map((item, idx) => (
                    <TransactionRow
                      key={item.id}
                      item={item}
                      currencyCode={household.currencyCode}
                      onSort={(t) => {
                        setDrawerCategory(null);
                        setSelectedTx(t);
                        setEditorMode("approve");
                        setEditorVisible(true);
                      }}
                      onEdit={(t) => {
                        setDrawerCategory(null);
                        openEdit(t);
                      }}
                      onRetrySync={(id) => void retrySync(id)}
                      grouped
                      isFirst={idx === 0}
                      isLast={idx === group.data.length - 1}
                    />
                  ))}
                </View>
              ))
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* Edit Savings Goal Modal */}
      <Modal
        visible={goalModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setGoalModalOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Savings Goal</Text>
            <Text style={styles.modalSub}>
              Customize your goal name and monthly target ({household.currencyCode}).
            </Text>
            {goalError ? (
              <Text style={styles.modalError} accessibilityRole="alert">
                {goalError}
              </Text>
            ) : null}

            <View style={styles.modalField}>
              <Text style={styles.modalLabel}>Goal Name</Text>
              <TextInput
                value={goalNameInput}
                onChangeText={setGoalNameInput}
                placeholder="e.g. Emergency Fund, Holiday"
                placeholderTextColor={COLORS.inkMuted}
                style={styles.modalTextInput}
                maxLength={60}
                accessibilityLabel="Goal name"
              />
            </View>

            <View style={styles.modalField}>
              <Text style={styles.modalLabel}>
                Target Amount ({household.currencyCode})
              </Text>
              <TextInput
                value={goalTargetInput}
                onChangeText={setGoalTargetInput}
                keyboardType="decimal-pad"
                placeholder="1000.00"
                placeholderTextColor={COLORS.inkMuted}
                style={styles.modalNumInput}
                accessibilityLabel={`Target amount in ${household.currencyCode}`}
              />
            </View>

            <View style={styles.goalModeRow} accessibilityRole="radiogroup">
              <Pressable
                onPress={() => setGoalAutoTrack(true)}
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
                  Auto (unspent)
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setGoalAutoTrack(false)}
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

            {!goalAutoTrack ? (
              <View style={styles.modalField}>
                <Text style={styles.modalLabel}>
                  Amount Saved ({household.currencyCode})
                </Text>
                <TextInput
                  value={goalSavedInput}
                  onChangeText={setGoalSavedInput}
                  keyboardType="decimal-pad"
                  placeholder="0.00"
                  placeholderTextColor={COLORS.inkMuted}
                  style={styles.modalNumInput}
                  accessibilityLabel={`Amount saved in ${household.currencyCode}`}
                />
              </View>
            ) : null}

            <View style={styles.modalActions}>
              <Pressable
                onPress={() => setGoalModalOpen(false)}
                disabled={savingGoal}
                style={styles.modalCancelBtn}
                accessibilityRole="button"
                accessibilityState={{ disabled: savingGoal }}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => void saveGoal()}
                disabled={savingGoal}
                style={[styles.modalSaveBtn, savingGoal && { opacity: 0.6 }]}
                accessibilityRole="button"
                accessibilityState={{ disabled: savingGoal }}
              >
                <Text style={styles.modalSaveText}>
                  {savingGoal ? "Saving…" : "Save Goal"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Transaction Create / Edit / Read-Only Sheet Modal */}
      <TransactionEditorModal
        visible={editorVisible}
        mode={editorMode}
        transaction={selectedTx}
        categories={household.categories}
        currencyCode={household.currencyCode}
        onClose={() => setEditorVisible(false)}
        onSubmit={async (values) => {
          if (editorMode === "approve" && selectedTx) {
            await approveInbox(selectedTx, values);
            showToast(`Logged to ${formatCategoryLabel(values.categoryType)}`);
          } else if (editorMode === "edit" && selectedTx) {
            await editLogged(selectedTx, values);
            showToast("Updated & queued Sheet sync");
          } else {
            await createManual(values);
            showToast("Logged & syncing to Sheet");
          }
          await Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success,
          ).catch(() => undefined);
        }}
        onDismissInbox={async (tx) => {
          await dismissInbox(tx);
          showToast(`Ignored "${tx.description}"`);
        }}
        onDelete={async (tx) => {
          await deleteTransaction(tx);
          showToast("Deleted & cleared in Sheet");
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
  demoTag: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.border,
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
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: COLORS.surface,
    alignItems: "center",
    justifyContent: "center",
    ...SHADOWS.pill,
  },
  iconBtnPressed: { backgroundColor: COLORS.surfaceSubtle },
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
  toastErr: { backgroundColor: COLORS.dangerSoft },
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
    padding: 11,
    borderRadius: RADIUS.md,
  },
  warnText: { flex: 1, fontSize: 12.5, color: COLORS.warning, fontWeight: "600" },
  infoBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: COLORS.infoSoft,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
  },
  infoText: { fontSize: 12, color: COLORS.info, fontWeight: "600" },
  errBanner: {
    backgroundColor: COLORS.dangerSoft,
    padding: 11,
    borderRadius: RADIUS.md,
  },
  errText: { fontSize: 12.5, color: COLORS.danger, fontWeight: "600" },

  // 1. Compact White Balance Card (iOS grouped elevation)
  balanceCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.card,
    paddingHorizontal: 18,
    paddingVertical: 14,
    gap: 6,
    ...SHADOWS.card,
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
    color: COLORS.inkMuted,
    letterSpacing: -0.1,
  },
  scopeToggle: {
    flexDirection: "row",
    backgroundColor: COLORS.surfaceSubtle,
    borderRadius: RADIUS.sm,
    padding: 2,
  },
  scopeBtn: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 7,
    minHeight: 26,
    justifyContent: "center",
  },
  scopeBtnActive: {
    backgroundColor: COLORS.surface,
    ...SHADOWS.pill,
  },
  scopeText: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.inkMuted,
  },
  scopeTextActive: {
    color: COLORS.ink,
  },
  balanceValueRow: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: SPACING.sm,
    flexWrap: "wrap",
    marginTop: 2,
  },
  balanceValue: {
    fontSize: 36,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -1.3,
    fontVariant: ["tabular-nums"],
  },
  balanceCents: {
    fontSize: 22,
    fontWeight: "500",
    color: COLORS.inkMuted,
    letterSpacing: -0.35,
  },
  balanceOverValue: {
    color: COLORS.danger,
  },
  momPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  momPillDown: { backgroundColor: COLORS.successSoft },
  momPillUp: { backgroundColor: COLORS.dangerSoft },
  momPillFlat: { backgroundColor: COLORS.surfaceSubtle },
  momText: {
    fontSize: 11.5,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  momDown: { color: COLORS.success },
  momUp: { color: COLORS.danger },
  momFlat: { color: COLORS.inkSecondary },
  capacityTrack: {
    height: 7,
    borderRadius: 3.5,
    backgroundColor: COLORS.surfaceSubtle,
    overflow: "hidden",
    marginTop: 4,
  },
  capacityFill: {
    flexDirection: "row",
    height: 7,
    gap: 1.5,
    borderRadius: 3.5,
    overflow: "hidden",
  },
  capacitySeg: {
    height: 7,
  },
  balanceMetrics: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 4,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.divider,
    gap: SPACING.md,
  },
  metricItem: { flex: 1, gap: 2 },
  metricItemRight: { alignItems: "flex-end", gap: 2 },
  metricLabel: {
    fontSize: 12,
    fontWeight: "400",
    color: COLORS.inkMuted,
  },
  metricVal: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.inkPrimary,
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
    gap: 9,
    flex: 1,
  },
  pendingDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: COLORS.tint,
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

  // Unified Spending + Docked Savings Overview Module
  overviewModule: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    overflow: "hidden",
    ...SHADOWS.card,
  },
  overviewTop: {
    paddingHorizontal: 18,
    paddingTop: 13,
    paddingBottom: 11,
    gap: 10,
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
  cardTitle: {
    fontSize: 17,
    fontWeight: "600",
    color: COLORS.ink,
    letterSpacing: -0.25,
  },
  cardSub: {
    fontSize: 12.5,
    color: COLORS.inkMuted,
    marginTop: 1,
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

  // 2. Compact Donut Chart
  donutBody: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  legendCol: {
    flex: 1,
    gap: 0,
  },
  legendRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    minHeight: 44,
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
  pullMiniBtn: {
    backgroundColor: COLORS.primarySoft,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
  },
  pullMiniText: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.primaryText,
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
  goalTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: COLORS.border,
    overflow: "hidden",
  },
  goalFill: {
    height: 6,
    borderRadius: 3,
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

  // Failed sync alert card
  failedCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: COLORS.dangerBorder,
    borderRadius: RADIUS.lg,
    paddingHorizontal: 13,
    paddingVertical: 10,
  },
  failedInfo: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
  },
  failedTextCol: { flex: 1, gap: 1 },
  failedTitle: { fontSize: 13, fontWeight: "600", color: COLORS.ink },
  failedSub: { fontSize: 11.5, color: COLORS.danger, fontWeight: "500" },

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
  catTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: COLORS.surfaceSubtle,
    overflow: "hidden",
  },
  catFill: {
    height: 4,
    borderRadius: 2,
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
  drawerDone: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.primaryText,
    minWidth: 48,
  },
  drawerTitleBlock: { flex: 1, alignItems: "center" },
  drawerTitle: { fontSize: 17, fontWeight: "600", color: COLORS.ink },
  drawerSub: { fontSize: 12, color: COLORS.inkMuted },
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

  // Savings Goal Modal
  modalBackdrop: {
    flex: 1,
    backgroundColor: COLORS.scrim,
    alignItems: "center",
    justifyContent: "center",
    padding: SPACING.xl,
  },
  modalCard: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    padding: SPACING.xl,
    gap: SPACING.md,
    ...SHADOWS.elevated,
  },
  modalTitle: { fontSize: 18, fontWeight: "700", color: COLORS.ink },
  modalSub: { fontSize: 13.5, color: COLORS.inkMuted, lineHeight: 19 },
  modalError: { fontSize: 13, color: COLORS.danger, fontWeight: "500" },
  modalField: { gap: 6 },
  modalLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  modalTextInput: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 16,
    color: COLORS.ink,
    backgroundColor: COLORS.surfaceMuted,
    minHeight: 44,
  },
  modalNumInput: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 20,
    fontWeight: "600",
    color: COLORS.ink,
    backgroundColor: COLORS.surfaceMuted,
    fontVariant: ["tabular-nums"],
    minHeight: 48,
  },
  goalModeRow: {
    flexDirection: "row",
    backgroundColor: COLORS.surfaceSubtle,
    borderRadius: RADIUS.md,
    padding: 3,
  },
  goalModeBtn: {
    flex: 1,
    minHeight: 36,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: RADIUS.sm,
  },
  goalModeBtnActive: {
    backgroundColor: COLORS.surface,
    ...SHADOWS.pill,
  },
  goalModeText: {
    fontSize: 13,
    fontWeight: "500",
    color: COLORS.inkMuted,
  },
  goalModeTextActive: {
    color: COLORS.ink,
    fontWeight: "600",
  },
  modalActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: SPACING.sm,
    marginTop: 2,
  },
  modalCancelBtn: {
    paddingHorizontal: 14,
    minHeight: 44,
    justifyContent: "center",
    borderRadius: RADIUS.md,
  },
  modalCancelText: {
    fontSize: 15,
    fontWeight: "500",
    color: COLORS.inkSecondary,
  },
  modalSaveBtn: {
    backgroundColor: COLORS.primary,
    paddingHorizontal: 18,
    minHeight: 44,
    justifyContent: "center",
    borderRadius: RADIUS.md,
  },
  modalSaveText: { fontSize: 15, fontWeight: "600", color: COLORS.white },
});
