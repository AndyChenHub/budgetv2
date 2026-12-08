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

  const topLegend = donutSlices.slice(0, 4);
  const extraSliceCount = Math.max(0, donutSlices.length - topLegend.length);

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
  const balanceDisplay = hasBudget
    ? isOver
      ? `−${formatCents(Math.abs(summary.leftToSpendCents), household.currencyCode)}`
      : formatCents(summary.leftToSpendCents, household.currencyCode)
    : formatCents(summary.totalCents, household.currencyCode);
  const balanceParts = splitFormattedCurrency(balanceDisplay);
  const avatarInitial = (activeMember?.displayName ?? "B")
    .slice(0, 1)
    .toUpperCase();

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      {/* Quiet Single-Line Top Navigation */}
      <View style={styles.topHeader}>
        <View style={styles.identity}>
          <View
            style={[
              styles.avatar,
              { backgroundColor: activeMember?.avatarColor ?? COLORS.primary },
            ]}
          >
            <Text style={styles.avatarText}>{avatarInitial}</Text>
          </View>
          <View style={styles.identityInline}>
            <Text style={styles.title} numberOfLines={1}>
              {activeMember?.displayName ?? "Dashboard"}
            </Text>
            {mode === "demo" ? (
              <View style={styles.demoTag}>
                <Text style={styles.demoTagText}>Demo</Text>
              </View>
            ) : null}
          </View>
        </View>

        <View style={styles.headerActions}>
          {myUnsortedCount > 0 ? (
            <Pressable
              onPress={reopenTriageDeck}
              style={({ pressed }) => [
                styles.triageChip,
                pressed && styles.pressedOpacity,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`Classify ${myUnsortedCount} pending transaction cards`}
            >
              <Ionicons name="layers-outline" size={14} color={COLORS.white} />
              <Text style={styles.triageChipText}>{myUnsortedCount}</Text>
            </Pressable>
          ) : null}

          <Pressable
            onPress={() => void handlePullSheets()}
            disabled={pullingSheets}
            style={({ pressed }) => [
              styles.iconBtn,
              pressed && styles.iconBtnPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Pull historical months from Google Sheets"
          >
            {pullingSheets ? (
              <ActivityIndicator size="small" color={COLORS.primary} />
            ) : (
              <Ionicons
                name="cloud-download-outline"
                size={18}
                color={COLORS.primary}
              />
            )}
          </Pressable>

          <Pressable
            onPress={openQuickAdd}
            style={({ pressed }) => [
              styles.addBtn,
              pressed && styles.pressedOpacity,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Add transaction"
          >
            <Ionicons name="add" size={17} color={COLORS.white} />
            <Text style={styles.addBtnText}>Add</Text>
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

          {/* 1. HERO BALANCE SURFACE (Deep Harbor Teal — the single bold anchor) */}
          <View style={styles.balanceCard}>
            <View style={styles.balanceTopRow}>
              <Text style={styles.balanceEyebrow}>
                {hasBudget
                  ? isOver
                    ? "Over monthly budget"
                    : "Available balance"
                  : "Monthly spend"}
              </Text>
              <View style={styles.scopeToggle} accessibilityRole="tablist">
                <Pressable
                  onPress={() => setScope("me")}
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
                <View style={styles.momPill}>
                  <Ionicons
                    name={
                      momDelta.direction === "down"
                        ? "trending-down"
                        : momDelta.direction === "up"
                          ? "trending-up"
                          : "remove"
                    }
                    size={11}
                    color={
                      momDelta.direction === "down"
                        ? COLORS.heroPositive
                        : momDelta.direction === "up"
                          ? COLORS.heroNegative
                          : COLORS.heroSub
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
                      ? `Flat`
                      : `${momDelta.percentChange}% vs ${formatMonthShortLabel(prevMonthKey)}`}
                  </Text>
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

          {/* Compact pending-cards prompt if user skipped the Tinder deck */}
          {myUnsortedCount > 0 ? (
            <Pressable
              onPress={reopenTriageDeck}
              style={({ pressed }) => [
                styles.pendingStrip,
                pressed && styles.pressedOpacity,
              ]}
              accessibilityRole="button"
            >
              <View style={styles.pendingStripLeft}>
                <View style={styles.pendingCoralDot} />
                <Text style={styles.pendingStripText}>
                  {myUnsortedCount} pending transaction
                  {myUnsortedCount === 1 ? "" : "s"} to sort
                </Text>
              </View>
              <Text style={styles.pendingStripCta}>Sort</Text>
            </Pressable>
          ) : null}

          {/* 2 & 3. UNIFIED SPENDING DONUT + DOCKED SAVINGS GOAL MODULE */}
          <View style={styles.overviewModule}>
            <View style={styles.overviewTop}>
              <View style={styles.cardHeader}>
                <View>
                  <Text style={styles.cardTitle}>Monthly spending</Text>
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
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.coralLink,
                    pressed && styles.pressedOpacity,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="View historical spending trends"
                >
                  <Text style={styles.coralLinkText}>Trends</Text>
                  <Ionicons
                    name="chevron-forward"
                    size={13}
                    color={COLORS.coralDark}
                  />
                </Pressable>
              </View>

              <View style={styles.donutBody}>
                <DonutChart
                  slices={donutSlices}
                  size={106}
                  strokeWidth={15}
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
                        ? COLORS.primary
                        : COLORS.coral,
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

          {/* 5. EXPENSE CATEGORIES (calm inset grouped list with distinct radius) */}
          <View style={styles.sectionBlock}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Expense categories</Text>
              <Pressable
                onPress={() => {
                  setDrawerQuery("");
                  setDrawerCategory("ALL");
                }}
                hitSlop={8}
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
            <View style={styles.catList}>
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
                  <Pressable
                    key={row.category}
                    onPress={() => {
                      setDrawerQuery("");
                      setDrawerCategory(row.category);
                    }}
                    style={({ pressed }) => [
                      styles.catRow,
                      !isLast && styles.catRowBorder,
                      pressed && styles.catRowPressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={`${vis.label}: ${formatCents(row.totalCents, household.currencyCode)}`}
                  >
                    <View
                      style={[styles.catIcon, { backgroundColor: vis.bg }]}
                    >
                      <Ionicons name={vis.icon} size={17} color={vis.color} />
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
                                  ? COLORS.coral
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
                      size={14}
                      color={COLORS.inkSubtle}
                    />
                  </Pressable>
                );
              })}
            </View>
            </View>
          </View>

          {simulateApplePayTap ? (
            <Pressable
              onPress={() => void handleSimulateCard()}
              style={styles.demoSwipeBtn}
              accessibilityRole="button"
            >
              <Ionicons
                name="layers-outline"
                size={15}
                color={COLORS.primaryText}
              />
              <Text style={styles.demoSwipeText}>
                Simulate Apple Pay card &amp; open Tinder review
              </Text>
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
              placeholderTextColor={COLORS.inkSubtle}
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
                placeholderTextColor={COLORS.inkSubtle}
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
                placeholderTextColor={COLORS.inkSubtle}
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
                  placeholderTextColor={COLORS.inkSubtle}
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
    paddingBottom: SPACING.sm,
    gap: SPACING.sm,
    maxWidth: 600,
    width: "100%",
    alignSelf: "center",
  },
  identity: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flex: 1,
  },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: COLORS.white, fontSize: 14, fontWeight: "600" },
  identityInline: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 21,
    fontWeight: "600",
    color: COLORS.ink,
    letterSpacing: -0.45,
    flexShrink: 1,
  },
  demoTag: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceSubtle,
  },
  demoTagText: {
    fontSize: 10.5,
    fontWeight: "600",
    color: COLORS.inkMuted,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  triageChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: COLORS.coral,
    paddingHorizontal: 10,
    height: 34,
    borderRadius: RADIUS.pill,
    ...SHADOWS.pill,
  },
  triageChipText: {
    color: COLORS.white,
    fontSize: 12,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: "center",
    justifyContent: "center",
    ...SHADOWS.pill,
  },
  iconBtnPressed: { backgroundColor: COLORS.surfaceSubtle },
  addBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.primary,
    paddingHorizontal: 12,
    height: 34,
    borderRadius: RADIUS.pill,
    gap: 3,
    ...SHADOWS.pill,
  },
  addBtnText: { color: COLORS.white, fontSize: 13, fontWeight: "700" },
  pressedOpacity: { opacity: 0.85 },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginHorizontal: SPACING.lg,
    marginBottom: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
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
  toastText: { flex: 1, fontSize: 12, fontWeight: "700" },
  toastTextOk: { color: COLORS.primaryText },
  toastTextErr: { color: COLORS.danger },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  content: {
    paddingHorizontal: SPACING.lg,
    paddingTop: 2,
    paddingBottom: 28,
    gap: 12,
    maxWidth: 600,
    width: "100%",
    alignSelf: "center",
  },
  warnBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.warningSoft,
    padding: 10,
    borderRadius: RADIUS.md,
  },
  warnText: { flex: 1, fontSize: 12, color: COLORS.warning, fontWeight: "600" },
  infoBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: COLORS.infoSoft,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: RADIUS.md,
  },
  infoText: { fontSize: 11, color: COLORS.info, fontWeight: "600" },
  errBanner: {
    backgroundColor: COLORS.dangerSoft,
    padding: 10,
    borderRadius: RADIUS.md,
  },
  errText: { fontSize: 12, color: COLORS.danger, fontWeight: "600" },

  // 1. Deep Harbor Teal Hero Balance Surface (architectural, zero decorative orbs)
  balanceCard: {
    backgroundColor: COLORS.heroBg,
    borderRadius: RADIUS.hero,
    paddingHorizontal: 20,
    paddingVertical: 17,
    gap: 6,
    ...SHADOWS.elevated,
  },
  balanceTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  balanceEyebrow: {
    fontSize: 13,
    fontWeight: "500",
    color: COLORS.heroMuted,
    letterSpacing: -0.1,
  },
  scopeToggle: {
    flexDirection: "row",
    backgroundColor: COLORS.heroSurface,
    borderRadius: RADIUS.pill,
    padding: 2,
  },
  scopeBtn: {
    paddingHorizontal: 11,
    paddingVertical: 3.5,
    borderRadius: RADIUS.pill,
  },
  scopeBtnActive: {
    backgroundColor: COLORS.white,
  },
  scopeText: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.heroSub,
  },
  scopeTextActive: {
    color: COLORS.heroBg,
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
    fontSize: 38,
    fontWeight: "600",
    color: COLORS.white,
    letterSpacing: -1.35,
    fontVariant: ["tabular-nums"],
  },
  balanceCents: {
    fontSize: 23,
    fontWeight: "500",
    color: "rgba(255, 255, 255, 0.64)",
    letterSpacing: -0.4,
  },
  balanceOverValue: {
    color: COLORS.heroNegative,
  },
  momPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(255, 255, 255, 0.09)",
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  momText: {
    fontSize: 11,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  momDown: { color: COLORS.heroPositive },
  momUp: { color: COLORS.heroNegative },
  momFlat: { color: COLORS.heroSub },
  balanceMetrics: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 10,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(255, 255, 255, 0.16)",
    gap: SPACING.md,
  },
  metricItem: { flex: 1, gap: 2 },
  metricItemRight: { alignItems: "flex-end", gap: 2 },
  metricLabel: {
    fontSize: 11,
    fontWeight: "400",
    color: COLORS.heroMuted,
  },
  metricVal: {
    fontSize: 13.5,
    fontWeight: "600",
    color: COLORS.white,
    fontVariant: ["tabular-nums"],
  },

  // Pending strip when Tinder deck skipped
  pendingStrip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: COLORS.coralSoft,
    borderWidth: 1,
    borderColor: COLORS.coralBorder,
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
    gap: SPACING.sm,
  },
  pendingStripLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
  },
  pendingCoralDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: COLORS.coral,
  },
  pendingStripText: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.coralDark,
    flex: 1,
  },
  pendingStripCta: {
    fontSize: 12,
    fontWeight: "800",
    color: COLORS.coral,
  },

  // Unified Spending + Docked Savings Overview Module (tier-2 radius: 20)
  overviewModule: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    borderColor: COLORS.divider,
    overflow: "hidden",
    ...SHADOWS.card,
  },
  overviewTop: {
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 15,
    gap: 13,
  },
  sectionBlock: {
    gap: 8,
    paddingTop: 4,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    paddingHorizontal: 2,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: "600",
    color: COLORS.ink,
    letterSpacing: -0.35,
  },
  sectionAction: {
    fontSize: 13.5,
    fontWeight: "500",
    color: COLORS.inkMuted,
  },
  catGroupCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    paddingHorizontal: 15,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: COLORS.divider,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.ink,
    letterSpacing: -0.25,
  },
  cardSub: {
    fontSize: 12,
    color: COLORS.inkMuted,
    marginTop: 1,
  },
  coralLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    paddingVertical: 4,
    paddingLeft: 6,
  },
  coralLinkText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.coralDark,
  },

  // 2. Compact Donut Chart Card
  donutBody: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  legendCol: {
    flex: 1,
    gap: 7,
  },
  legendRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    flexShrink: 0,
  },
  legendName: {
    flex: 1,
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.ink,
  },
  legendPct: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
    width: 30,
    textAlign: "right",
  },
  legendAmt: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
    minWidth: 42,
    textAlign: "right",
  },
  legendMore: {
    fontSize: 11,
    color: COLORS.inkMuted,
    fontWeight: "600",
    paddingLeft: 15,
  },
  legendEmpty: {
    gap: 8,
    alignItems: "flex-start",
  },
  legendEmptyText: {
    fontSize: 12,
    color: COLORS.inkMuted,
    lineHeight: 17,
  },
  pullMiniBtn: {
    backgroundColor: COLORS.primarySoft,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
  },
  pullMiniText: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.primaryText,
  },

  // 3. Docked Savings Goal Band (directly beneath Donut inside Overview module)
  goalDock: {
    backgroundColor: COLORS.surfaceTinted,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.border,
    paddingHorizontal: 18,
    paddingVertical: 12,
    gap: 7,
  },
  goalDockPressed: {
    backgroundColor: COLORS.surfaceMuted,
  },
  goalDockTitle: {
    fontSize: 13.5,
    fontWeight: "600",
    color: COLORS.ink,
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
    fontSize: 12.5,
    fontWeight: "600",
    color: COLORS.coralDark,
    fontVariant: ["tabular-nums"],
  },
  goalPctTextDone: {
    color: COLORS.primaryText,
  },
  goalTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: COLORS.surfaceSubtle,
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
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  goalFootMuted: {
    fontSize: 11.5,
    fontWeight: "400",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },

  // Failed sync alert card (sibling Retry button)
  failedCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: "#F5C2C2",
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  failedInfo: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
  },
  failedTextCol: { flex: 1, gap: 1 },
  failedTitle: { fontSize: 12, fontWeight: "700", color: COLORS.ink },
  failedSub: { fontSize: 11, color: COLORS.danger, fontWeight: "500" },

  // 4. Expense Categories List
  allBtn: {
    backgroundColor: COLORS.surfaceSubtle,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  allBtnText: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
  catList: {
    marginTop: -2,
  },
  catRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    paddingVertical: 9,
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
    fontSize: 14,
    fontWeight: "700",
    color: COLORS.ink,
  },
  catCount: {
    fontSize: 10,
    fontWeight: "700",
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
    fontSize: 14,
    fontWeight: "800",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  catAmtZero: {
    color: COLORS.inkSubtle,
    fontWeight: "600",
  },
  catAmtCredit: {
    color: COLORS.success,
  },
  catSubAmt: {
    fontSize: 10,
    fontWeight: "600",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  catSubOver: {
    color: COLORS.coralDark,
    fontWeight: "700",
  },

  demoSwipeBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    backgroundColor: COLORS.primarySoft,
    borderWidth: 1,
    borderColor: COLORS.primaryBorder,
    borderRadius: RADIUS.pill,
    paddingVertical: 10,
    paddingHorizontal: 16,
    marginTop: 2,
  },
  demoSwipeText: {
    fontSize: 12,
    fontWeight: "700",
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
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  drawerDone: {
    fontSize: 15,
    fontWeight: "700",
    color: COLORS.primary,
    minWidth: 46,
  },
  drawerTitleBlock: { flex: 1, alignItems: "center" },
  drawerTitle: { fontSize: 16, fontWeight: "800", color: COLORS.ink },
  drawerSub: { fontSize: 11, color: COLORS.inkMuted },
  drawerSearchWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    minHeight: 40,
  },
  drawerSearchInput: { flex: 1, fontSize: 15, color: COLORS.ink },
  drawerPrivacyNote: {
    fontSize: 11,
    color: COLORS.inkMuted,
    paddingHorizontal: SPACING.lg,
    paddingTop: 8,
  },
  drawerScroll: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: 36,
  },
  dayGroup: { marginBottom: SPACING.xs },
  dayHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: SPACING.md,
    paddingBottom: 6,
    paddingHorizontal: 4,
  },
  dayTitle: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.inkMuted,
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  dayTotal: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
  drawerEmpty: {
    alignItems: "center",
    paddingVertical: 64,
    gap: 8,
  },
  drawerEmptyTitle: { fontSize: 16, fontWeight: "700", color: COLORS.ink },
  drawerEmptySub: {
    fontSize: 13,
    color: COLORS.inkMuted,
    textAlign: "center",
    maxWidth: 260,
  },

  // Savings Goal Modal
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(18, 36, 39, 0.48)",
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
  modalTitle: { fontSize: 18, fontWeight: "800", color: COLORS.ink },
  modalSub: { fontSize: 13, color: COLORS.inkSecondary },
  modalError: { fontSize: 12, color: COLORS.danger, fontWeight: "600" },
  modalField: { gap: 5 },
  modalLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.inkMuted,
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  modalTextInput: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: COLORS.ink,
    backgroundColor: COLORS.surfaceMuted,
  },
  modalNumInput: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 20,
    fontWeight: "700",
    color: COLORS.ink,
    backgroundColor: COLORS.surfaceMuted,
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
    paddingVertical: 8,
    alignItems: "center",
    borderRadius: RADIUS.sm,
  },
  goalModeBtnActive: {
    backgroundColor: COLORS.surface,
    ...SHADOWS.pill,
  },
  goalModeText: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.inkMuted,
  },
  goalModeTextActive: {
    color: COLORS.primary,
    fontWeight: "700",
  },
  modalActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: SPACING.sm,
    marginTop: 2,
  },
  modalCancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
  },
  modalCancelText: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  modalSaveBtn: {
    backgroundColor: COLORS.primary,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
  },
  modalSaveText: { fontSize: 14, fontWeight: "700", color: COLORS.white },
});
