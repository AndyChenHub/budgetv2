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
import { TransactionEditorModal } from "../../components/TransactionEditorModal";
import { TransactionRow } from "../../components/TransactionRow";
import { useBudget } from "../../context/BudgetContext";
import { formatCategoryLabel, getCategoryVisual } from "../../lib/categories";
import { getCurrentMonthKey, getLocalTodayIso } from "../../lib/id";
import {
  buildContinuousMonthRange,
  computeCategoryDetailBreakdown,
  computeMonthOverMonthDelta,
  computeMonthlySummary,
  computeMonthlyTrend,
  formatMonthLabel,
  formatMonthShortLabel,
  getAvailableMonths,
} from "../../lib/summary";
import {
  countAllUnsorted,
  countUnsortedForMember,
  groupTransactionsByDate,
} from "../../lib/transactions";
import {
  COLORS,
  RADIUS,
  SHADOWS,
  SPACING,
  splitFormattedCurrency,
} from "../../theme";

export default function SummaryScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ month?: string }>();
  const {
    mode,
    household,
    members,
    activeMember,
    transactions,
    myUnsortedCount,
    refreshing,
    refresh,
    pullingSheets,
    pullFromSheets,
    reopenTriageDeck,
    editLogged,
    deleteTransaction,
    retrySync,
  } = useBudget();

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

  const scopedMember =
    memberScope === "all"
      ? null
      : members.find((m) => m.id === memberScope) ?? null;

  const summary = useMemo(
    () =>
      computeMonthlySummary(transactions, members, effectiveMonth, {
        categories: household.categories,
        memberId: scopedMember?.id ?? null,
      }),
    [transactions, members, effectiveMonth, household.categories, scopedMember],
  );

  const prevSummary = useMemo(
    () =>
      prevMonthKey
        ? computeMonthlySummary(transactions, members, prevMonthKey, {
            categories: household.categories,
            memberId: scopedMember?.id ?? null,
          })
        : null,
    [transactions, members, prevMonthKey, household.categories, scopedMember],
  );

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
        memberId: scopedMember?.id ?? null,
        maxMonths: 12,
      }),
    [transactions, members, dataMonths, scopedMember],
  );

  const scopedUnsortedCount = useMemo(
    () =>
      scopedMember
        ? countUnsortedForMember(transactions, scopedMember.id)
        : countAllUnsorted(transactions),
    [transactions, scopedMember],
  );

  const positiveSpendCategories = useMemo(
    () => summary.byCategory.filter((r) => r.totalCents > 0),
    [summary.byCategory],
  );
  const positiveSpendSum = useMemo(
    () => positiveSpendCategories.reduce((s, r) => s + r.totalCents, 0),
    [positiveSpendCategories],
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
              scopedMemberId: scopedMember?.id ?? null,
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
      scopedMember?.id,
      activeMember?.id,
      prevMonthKey,
    ],
  );

  const filteredDetailOwnTx = useMemo(() => {
    if (!categoryDetail) return [];
    const q = detailQuery.trim().toLowerCase();
    if (!q) return categoryDetail.ownTransactions;
    return categoryDetail.ownTransactions.filter((t) =>
      t.description.toLowerCase().includes(q),
    );
  }, [categoryDetail, detailQuery]);

  const detailDayGroups = useMemo(
    () => groupTransactionsByDate(filteredDetailOwnTx, todayIso),
    [filteredDetailOwnTx, todayIso],
  );

  function openCategoryBreakdown(category: string) {
    setDetailQuery("");
    setDetailCategory(category);
  }

  function flushPendingEdit() {
    if (modalTransitionTimerRef.current) {
      clearTimeout(modalTransitionTimerRef.current);
      modalTransitionTimerRef.current = null;
    }
    const next = pendingEditTxRef.current;
    if (next) {
      pendingEditTxRef.current = null;
      setEditingTx(next);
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
        if (modalTransitionTimerRef.current) {
          clearTimeout(modalTransitionTimerRef.current);
        }
        modalTransitionTimerRef.current = setTimeout(() => {
          setDetailCategory(prevCat);
        }, 280);
      } else {
        setDetailCategory(prevCat);
      }
    }
  }

  function openBudgetsInSettings() {
    setDetailCategory(null);
    returnCategoryRef.current = null;
    router.push("/(tabs)/settings");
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
          ? `Synced ${res.months.length} month(s) · ${res.inserted + res.restored} imported`
          : `All ${res.tabsScanned} Sheet tab(s) already up to date`,
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Could not pull from Google Sheets.",
        "err",
      );
    }
  }

  const hasAnyBudget = summary.totalBudgetCents > 0;
  const overallOver = hasAnyBudget && summary.leftToSpendCents < 0;
  const overallPct = hasAnyBudget
    ? Math.max(
        0,
        Math.round((summary.totalCents / summary.totalBudgetCents) * 100),
      )
    : 0;
  const overallFillColor = overallOver ? COLORS.dangerMark : COLORS.tint;

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.topHeader}>
        <View style={styles.titleCluster}>
          <Text style={styles.title}>Summary</Text>
          {mode === "demo" ? (
            <View style={styles.demoTag}>
              <Text style={styles.demoTagText}>Demo</Text>
            </View>
          ) : null}
        </View>
        <Pressable
          onPress={() => void handlePullSheets()}
          disabled={pullingSheets}
          hitSlop={4}
          style={({ pressed }) => [
            styles.syncPill,
            pressed && styles.syncPillPressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Pull historical data from Google Sheets"
        >
          {pullingSheets ? (
            <ActivityIndicator size="small" color={COLORS.primary} />
          ) : (
            <Ionicons
              name="cloud-download-outline"
              size={15}
              color={COLORS.primaryText}
            />
          )}
          <Text style={styles.syncPillText}>
            {pullingSheets ? "Syncing…" : "Pull sheets"}
          </Text>
        </Pressable>
      </View>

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

        <MonthStrip
          months={months}
          dataMonths={dataMonths}
          currentMonth={currentMonth}
          selectedMonth={effectiveMonth}
          onSelect={setSelectedMonth}
          horizontalPadding={0}
        />

        <View style={styles.segmented} accessibilityRole="tablist">
          <Pressable
            onPress={() => setMemberScope("all")}
            hitSlop={{ top: 3, bottom: 3 }}
            style={[
              styles.segBtn,
              memberScope === "all" && styles.segBtnActive,
            ]}
            accessibilityRole="tab"
            aria-selected={memberScope === "all"}
            accessibilityState={{ selected: memberScope === "all" }}
          >
            <Text
              style={[
                styles.segText,
                memberScope === "all" && styles.segTextActive,
              ]}
            >
              Everyone
            </Text>
          </Pressable>
          {members.map((m) => {
            const active = memberScope === m.id;
            return (
              <Pressable
                key={m.id}
                onPress={() => setMemberScope(m.id)}
                hitSlop={{ top: 3, bottom: 3 }}
                style={[styles.segBtn, active && styles.segBtnActive]}
                accessibilityRole="tab"
                aria-selected={active}
                accessibilityState={{ selected: active }}
              >
                <View style={styles.segInner}>
                  <View
                    style={[styles.segDot, { backgroundColor: m.avatarColor }]}
                  />
                  <Text
                    style={[styles.segText, active && styles.segTextActive]}
                  >
                    {m.displayName}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>

        {myUnsortedCount > 0 ? (
          <Pressable
            onPress={() => {
              reopenTriageDeck();
              router.push("/(tabs)");
            }}
            style={styles.pendingBanner}
            accessibilityRole="button"
          >
            <View style={styles.pendingLeft}>
              <View style={styles.pendingDot} />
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
          </Pressable>
        ) : null}

        <View style={styles.heroCard}>
          <View style={styles.heroTopRow}>
            <Text style={styles.heroLabel}>
              {scopedMember ? `${scopedMember.displayName}'s Spend` : "Household Spend"}
            </Text>
            {momDelta && prevMonthKey ? (
              <View
                style={[
                  styles.deltaPill,
                  momDelta.direction === "down"
                    ? styles.deltaDown
                    : momDelta.direction === "up"
                      ? styles.deltaUp
                      : styles.deltaFlat,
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
                    styles.deltaText,
                    momDelta.direction === "down"
                      ? styles.heroUnder
                      : momDelta.direction === "up"
                        ? styles.heroOver
                        : styles.deltaFlatText,
                  ]}
                >
                  {momDelta.direction === "flat"
                    ? `Same vs ${formatMonthShortLabel(prevMonthKey)}`
                    : `${momDelta.percentChange}% vs ${formatMonthShortLabel(prevMonthKey)}`}
                </Text>
              </View>
            ) : null}
          </View>

          <Text style={styles.heroValue}>
            {(() => {
              const parts = splitFormattedCurrency(
                formatCents(summary.totalCents, household.currencyCode),
              );
              return (
                <>
                  {parts.whole}
                  {parts.cents ? (
                    <Text style={styles.heroCents}>{parts.cents}</Text>
                  ) : null}
                </>
              );
            })()}
          </Text>
          <Text style={styles.heroSub}>
            {summary.transactionCount} transaction
            {summary.transactionCount === 1 ? "" : "s"}
            {summary.refundTotalCents < 0
              ? `, includes ${formatCents(Math.abs(summary.refundTotalCents), household.currencyCode)} refunded`
              : ""}
            {scopedUnsortedCount > 0 ? `, ${scopedUnsortedCount} pending` : ""}
          </Text>

          {hasAnyBudget ? (
            <>
              <View style={styles.heroTrack}>
                <View
                  style={[
                    styles.heroFill,
                    {
                      width: `${Math.min(
                        Math.max(overallPct, summary.totalCents > 0 ? 2 : 0),
                        100,
                      )}%`,
                      backgroundColor: overallFillColor,
                    },
                  ]}
                />
              </View>

              <View style={styles.heroStatsRow}>
                <View style={styles.heroStat}>
                  <Text style={styles.heroStatLabel}>Budget</Text>
                  <Text style={styles.heroStatValue}>
                    {formatCents(
                      summary.totalBudgetCents,
                      household.currencyCode,
                    )}
                  </Text>
                </View>
                <View style={styles.heroStatDivider} />
                <View style={styles.heroStat}>
                  <Text style={styles.heroStatLabel}>Used</Text>
                  <Text style={styles.heroStatValue}>{overallPct}%</Text>
                </View>
                <View style={styles.heroStatDivider} />
                <View style={styles.heroStat}>
                  <Text style={styles.heroStatLabel}>
                    {overallOver ? "Over" : "Left"}
                  </Text>
                  <Text
                    style={[
                      styles.heroStatValue,
                      overallOver ? styles.heroOver : styles.heroUnder,
                    ]}
                  >
                    {formatCents(
                      Math.abs(summary.leftToSpendCents),
                      household.currencyCode,
                    )}
                  </Text>
                </View>
              </View>
            </>
          ) : null}
        </View>

        {trendPoints.length > 1 ? (
          <MonthlyTrendChart
            points={trendPoints}
            selectedMonth={effectiveMonth}
            onSelectMonth={setSelectedMonth}
          />
        ) : (
          <Pressable
            onPress={() => void handlePullSheets()}
            disabled={pullingSheets}
            style={styles.historyPrompt}
            accessibilityRole="button"
          >
            <View style={styles.historyPromptIcon}>
              <Ionicons
                name="bar-chart-outline"
                size={20}
                color={COLORS.primary}
              />
            </View>
            <View style={styles.historyPromptBody}>
              <Text style={styles.historyPromptTitle}>
                Unlock historical month trends
              </Text>
              <Text style={styles.historyPromptSub}>
                Pull past tabs from Google Sheets to compare spending across all
                months.
              </Text>
            </View>
            <Ionicons
              name="chevron-forward"
              size={18}
              color={COLORS.inkMuted}
            />
          </Pressable>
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
            <View style={styles.mixBar}>
              {positiveSpendCategories.map((row) => {
                const vis = getCategoryVisual(row.category);
                const share = (row.totalCents / positiveSpendSum) * 100;
                return (
                  <View
                    key={row.category}
                    style={[
                      styles.mixSeg,
                      { flexGrow: Math.max(share, 1), backgroundColor: vis.color },
                    ]}
                  />
                );
              })}
            </View>
          ) : null}

          <View style={styles.catList}>
            {summary.byCategory.map((row, idx) => {
              const vis = getCategoryVisual(row.category);
              const barWidth =
                row.budgetPercent !== null
                  ? Math.min(row.budgetPercent, 100)
                  : row.percent;
              const showBar = barWidth > 0;
              const barColor = row.isOverBudget
                ? COLORS.danger
                : row.budgetPercent !== null && row.budgetPercent >= 85
                  ? COLORS.warning
                  : vis.color;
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
                      <Text style={styles.barAmount}>
                        {formatCents(row.totalCents, household.currencyCode)}
                        {row.budgetCents > 0 ? (
                          <Text style={styles.barBudgetCap}>
                            {" "}
                            /{" "}
                            {formatCents(
                              row.budgetCents,
                              household.currencyCode,
                            )}
                          </Text>
                        ) : null}
                      </Text>
                    </View>
                    <View style={styles.track}>
                      {showBar ? (
                        <View
                          style={[
                            styles.fill,
                            {
                              width: `${Math.max(barWidth, 2)}%`,
                              backgroundColor: barColor,
                            },
                          ]}
                        />
                      ) : null}
                    </View>
                    <View style={styles.catFoot}>
                      <Text style={styles.catFootMuted}>
                        {row.budgetCents > 0
                          ? `${row.budgetPercent ?? 0}% of cap`
                          : row.totalCents > 0
                            ? `${row.percent}% of spend`
                            : "No cap set"}
                      </Text>
                      {row.budgetCents > 0 || row.totalCents < 0 ? (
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
                          {row.budgetCents > 0
                            ? row.leftToSpendCents >= 0
                              ? `${formatCents(row.leftToSpendCents, household.currencyCode)} left`
                              : `Over ${formatCents(Math.abs(row.leftToSpendCents), household.currencyCode)}`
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

        {memberScope === "all" ? (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Household Split</Text>
              <Text style={styles.sectionHint}>Tap member to focus</Text>
            </View>
            {summary.byMember.length === 0 ? (
              <Text style={styles.emptyText}>No member activity yet.</Text>
            ) : (
              summary.byMember.map((row) => {
                const over =
                  row.budgetCents > 0 && row.totalCents > row.budgetCents;
                const fillPct =
                  row.budgetCents > 0
                    ? Math.round((row.totalCents / row.budgetCents) * 100)
                    : row.percent;
                return (
                  <Pressable
                    key={row.memberId}
                    onPress={() => setMemberScope(row.memberId)}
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
                        { backgroundColor: row.avatarColor },
                      ]}
                    >
                      <Text style={styles.memberAvatarText}>
                        {row.displayName.slice(0, 1).toUpperCase()}
                      </Text>
                    </View>
                    <View style={styles.catMain}>
                      <View style={styles.barTop}>
                        <Text style={styles.barName}>
                          {row.displayName}{" "}
                          <Text style={styles.barCount}>
                            {row.sheetCode ? `${row.sheetCode} · ` : ""}
                            {row.count}
                          </Text>
                        </Text>
                        <Text style={styles.barAmount}>
                          {formatCents(row.totalCents, household.currencyCode)}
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
                      <View style={styles.track}>
                        <View
                          style={[
                            styles.fill,
                            {
                              width: `${Math.min(
                                Math.max(fillPct, row.totalCents > 0 ? 2 : 0),
                                100,
                              )}%`,
                              backgroundColor: over
                                ? COLORS.danger
                                : row.avatarColor,
                            },
                          ]}
                        />
                      </View>
                    </View>
                    <Ionicons
                      name="chevron-forward"
                      size={16}
                      color={COLORS.inkSubtle}
                    />
                  </Pressable>
                );
              })
            )}
          </View>
        ) : null}
      </ScrollView>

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
                  {scopedMember ? scopedMember.displayName : "Everyone"}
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
                      style={[
                        styles.heroValue,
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

                    {hasCap ? (
                      <>
                        <View style={styles.heroTrack}>
                          <View
                            style={[
                              styles.heroFill,
                              {
                                width: `${Math.min(
                                  Math.max(
                                    pct,
                                    categoryDetail.totalCents > 0 ? 2 : 0,
                                  ),
                                  100,
                                )}%`,
                                backgroundColor: fillColor,
                              },
                            ]}
                          />
                        </View>

                        <View style={styles.heroStatsRow}>
                          <View style={styles.heroStat}>
                            <Text style={styles.heroStatLabel}>Budget</Text>
                            <Text style={styles.heroStatValue}>
                              {formatCents(
                                categoryDetail.budgetCents,
                                household.currencyCode,
                              )}
                            </Text>
                          </View>
                          <View style={styles.heroStatDivider} />
                          <View style={styles.heroStat}>
                            <Text style={styles.heroStatLabel}>Used</Text>
                            <Text style={styles.heroStatValue}>{pct}%</Text>
                          </View>
                          <View style={styles.heroStatDivider} />
                          <View style={styles.heroStat}>
                            <Text style={styles.heroStatLabel}>
                              {categoryDetail.isOverBudget ? "Over" : "Left"}
                            </Text>
                            <Text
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
                    ) : (
                      <Pressable
                        onPress={openBudgetsInSettings}
                        style={styles.setCapLinkRow}
                        accessibilityRole="button"
                      >
                        <Text style={styles.setCapLinkText}>
                          No monthly cap set — configure in Settings
                        </Text>
                        <Ionicons
                          name="chevron-forward"
                          size={14}
                          color={COLORS.primaryText}
                        />
                      </Pressable>
                    )}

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

              {memberScope === "all" && categoryDetail.byMember.length > 0 ? (
                <View style={styles.section}>
                  <View style={styles.sectionHeader}>
                    <Text style={styles.sectionTitle}>Member Split</Text>
                    <Text style={styles.sectionHint}>
                      {formatCategoryLabel(categoryDetail.category)}
                    </Text>
                  </View>
                  {categoryDetail.byMember.map((mRow, idx) => {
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
                            { backgroundColor: mRow.avatarColor },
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
                            <Text style={styles.barAmount}>
                              {formatCents(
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
                          <View style={styles.track}>
                            {fillPct > 0 ? (
                              <View
                                style={[
                                  styles.fill,
                                  {
                                    width: `${Math.max(fillPct, 2)}%`,
                                    backgroundColor: mRow.isOverBudget
                                      ? COLORS.danger
                                      : mRow.avatarColor,
                                  },
                                ]}
                              />
                            ) : null}
                          </View>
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

              {scopedMember && scopedMember.id !== activeMember?.id ? (
                <View style={styles.privacyCard}>
                  <Ionicons
                    name="lock-closed-outline"
                    size={18}
                    color={COLORS.inkSecondary}
                  />
                  <Text style={styles.privacyCardText}>
                    {scopedMember.displayName}&apos;s individual transactions
                    stay private on their account. Category totals and budget
                    progress are shared here.
                  </Text>
                </View>
              ) : (
                <View style={styles.detailTxSection}>
                  <View style={styles.detailTxHeader}>
                    <Text style={styles.sectionTitle}>
                      Your Transactions ({categoryDetail.ownTransactions.length})
                    </Text>
                    {categoryDetail.ownTransactions.length > 0 ? (
                      <Text style={styles.sectionHint}>Tap row to edit</Text>
                    ) : null}
                  </View>

                  {categoryDetail.otherMembersTxCount > 0 ? (
                    <Text style={styles.privacyNote}>
                      Showing your own entries ({activeMember?.displayName}).{" "}
                      {categoryDetail.otherMembersTxCount} item
                      {categoryDetail.otherMembersTxCount === 1 ? "" : "s"} from{" "}
                      {categoryDetail.otherMemberNames.join(", ")} stay private
                      and are reflected in the totals above.
                    </Text>
                  ) : null}

                  {categoryDetail.ownTransactions.length >= 6 ? (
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
                          : `You have no logged ${formatCategoryLabel(categoryDetail.category).toLowerCase()} entries in ${formatMonthLabel(effectiveMonth)}.`}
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
                        {group.data.map((item, idx) => (
                          <TransactionRow
                            key={item.id}
                            item={item}
                            currencyCode={household.currencyCode}
                            onSort={startEditFromBreakdown}
                            onEdit={startEditFromBreakdown}
                            onRetrySync={(id) => void retrySync(id)}
                            grouped
                            isFirst={idx === 0}
                            isLast={idx === group.data.length - 1}
                          />
                        ))}
                      </View>
                    ))
                  )}
                </View>
              )}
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
        onClose={handleCloseEditor}
        onSubmit={async (values) => {
          if (!editingTx) return;
          await editLogged(editingTx, values);
          await Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success,
          ).catch(() => undefined);
          showToast("Updated & queued Sheet sync");
        }}
        onDelete={async (tx) => {
          await deleteTransaction(tx);
          await Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success,
          ).catch(() => undefined);
          showToast("Deleted & queued Sheet clear");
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
    gap: SPACING.md,
    maxWidth: 680,
    width: "100%",
    alignSelf: "center",
    minHeight: 48,
  },
  titleCluster: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexShrink: 1,
  },
  title: {
    fontSize: 30,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.7,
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
  syncPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: COLORS.surface,
    paddingHorizontal: 13,
    minHeight: 36,
    borderRadius: RADIUS.pill,
    ...SHADOWS.pill,
  },
  syncPillPressed: { backgroundColor: COLORS.surfaceSubtle },
  syncPillText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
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
  segmented: {
    flexDirection: "row",
    backgroundColor: COLORS.surfaceSubtle,
    borderRadius: RADIUS.md,
    padding: 3,
  },
  segBtn: {
    flex: 1,
    minHeight: 38,
    paddingVertical: 8,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: RADIUS.sm,
  },
  segBtnActive: {
    backgroundColor: COLORS.surface,
    ...SHADOWS.pill,
  },
  segInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  segDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  segText: { fontSize: 13, fontWeight: "600", color: COLORS.inkMuted },
  segTextActive: { color: COLORS.ink, fontWeight: "700" },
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
    gap: 9,
    flex: 1,
  },
  pendingDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: COLORS.tint,
  },
  pendingText: {
    fontSize: 14,
    fontWeight: "500",
    color: COLORS.inkPrimary,
    flex: 1,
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
  heroTrack: {
    height: 7,
    borderRadius: 3.5,
    backgroundColor: COLORS.surfaceSubtle,
    overflow: "hidden",
    marginTop: SPACING.md,
  },
  heroFill: {
    height: 7,
    borderRadius: 3.5,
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
  mixBar: {
    flexDirection: "row",
    height: 9,
    borderRadius: 4.5,
    overflow: "hidden",
    gap: 2,
    backgroundColor: COLORS.surfaceSubtle,
  },
  mixSeg: {
    height: 9,
    borderRadius: 2,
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
  track: {
    height: 6,
    borderRadius: 3,
    backgroundColor: COLORS.surfaceSubtle,
    overflow: "hidden",
  },
  fill: {
    height: 6,
    borderRadius: 3,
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
    fontWeight: "800",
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
    borderBottomColor: COLORS.divider,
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
    minHeight: 40,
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
  privacyCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: SPACING.sm,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.lg,
    ...SHADOWS.card,
  },
  privacyCardText: {
    flex: 1,
    fontSize: 13,
    color: COLORS.inkSecondary,
    lineHeight: 19,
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
  privacyNote: {
    fontSize: 12,
    color: COLORS.inkMuted,
    lineHeight: 17,
    paddingHorizontal: 4,
  },
  searchWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    minHeight: 42,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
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
  },
  dayTotal: {
    fontSize: 12.5,
    fontWeight: "600",
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
});
