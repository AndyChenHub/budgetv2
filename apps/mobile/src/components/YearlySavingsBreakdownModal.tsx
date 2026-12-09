import { Ionicons } from "@expo/vector-icons";
import {
  formatCents,
  type BudgetTransaction,
  type Household,
  type Member,
  type RecurringItem,
  type YearlySavingsGoal,
} from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { formatCategoryLabel, getCategoryVisual } from "../lib/categories";
import { computeYearlySavingsGoalProgress } from "../lib/savingsGoal";
import {
  TOGETHER_ACCENT,
  computeCategoryDetailBreakdown,
  computeMonthlySummary,
  computeYearlyMonthlySavings,
  formatCompactCents,
  formatMonthLabel,
  formatMonthShortLabel,
  getMemberSummaryColors,
} from "../lib/summary";
import {
  canEditTransaction,
  formatMerchantDisplayName,
  formatRecentTransactionTimestamp,
  groupTransactionsByDate,
} from "../lib/transactions";
import { COLORS, RADIUS, SHADOWS, SPACING } from "../theme";
import { TransactionRow } from "./TransactionRow";

interface YearlySavingsBreakdownModalProps {
  visible: boolean;
  initialYear: number;
  currentYear: number;
  currentMonthNum: number;
  availableYearsDesc: ReadonlyArray<number>;
  todayIso: string;
  household: Household;
  members: ReadonlyArray<Member>;
  activeMember: Member | null;
  transactions: ReadonlyArray<BudgetTransaction>;
  recurringItems: ReadonlyArray<RecurringItem>;
  savingsGoal: YearlySavingsGoal;
  onClose: () => void;
  onDismiss?: () => void;
  onOpenSettings: () => void;
  onOpenSetupWizard: () => void;
  onOpenMonthInSummary: (monthKey: string) => void;
  onEditTransaction: (tx: BudgetTransaction) => void;
}

type DrillRoute =
  | { level: "year" }
  | { level: "month"; monthKey: string }
  | { level: "category"; monthKey: string; category: string }
  | { level: "transaction"; monthKey: string; category: string; txId: string };

function formatSignedCents(cents: number, currencyCode: string): string {
  if (cents > 0) return `+${formatCents(cents, currencyCode)}`;
  if (cents < 0) return `−${formatCents(Math.abs(cents), currencyCode)}`;
  return formatCents(0, currencyCode);
}

/**
 * Multi-level drill-down sheet opened from the Joint Yearly Savings card on Home:
 *   1. Year Overview — joint goal progress, YTD summary, clickable monthly bars,
 *      and month-by-month net savings with running YTD cumulative balance.
 *   2. Month Breakdown — net saved = monthly income − fixed recurring bills −
 *      logged spending by category (with red $0/over-budget flags & member splits).
 *   3. Category Transactions — category total/cap/split and day-grouped entries.
 *   4. Transaction Detail — full receipt readout with payer, bucket, card, date,
 *      and an Edit action whenever the signed-in member has edit rights.
 */
export function YearlySavingsBreakdownModal({
  visible,
  initialYear,
  currentYear,
  currentMonthNum,
  availableYearsDesc,
  todayIso,
  household,
  members,
  activeMember,
  transactions,
  recurringItems,
  savingsGoal,
  onClose,
  onDismiss,
  onOpenSettings,
  onOpenSetupWizard,
  onOpenMonthInSummary,
  onEditTransaction,
}: YearlySavingsBreakdownModalProps) {
  const [year, setYear] = useState(initialYear);
  const [route, setRoute] = useState<DrillRoute>({ level: "year" });

  useEffect(() => {
    if (!visible) return;
    setYear(initialYear);
    setRoute({ level: "year" });
  }, [visible, initialYear]);

  const years = useMemo(() => {
    const set = new Set<number>([currentYear, initialYear, ...availableYearsDesc]);
    return Array.from(set).sort((a, b) => b - a);
  }, [availableYearsDesc, currentYear, initialYear]);
  const yearIdx = Math.max(0, years.indexOf(year));
  const olderYear = years[yearIdx + 1] ?? null;
  const newerYear = yearIdx > 0 ? (years[yearIdx - 1] ?? null) : null;

  const throughMonth = year < currentYear ? 12 : year === currentYear ? currentMonthNum : 1;
  const currency = household.currencyCode;

  const memberLookup = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members],
  );

  const activeIncomeItems = useMemo(
    () => recurringItems.filter((i) => i.isActive && i.kind === "income"),
    [recurringItems],
  );
  const activeExpenseItems = useMemo(
    () => recurringItems.filter((i) => i.isActive && i.kind === "expense"),
    [recurringItems],
  );
  const hasIncomeConfigured = activeIncomeItems.length > 0;

  const monthlyRowsAsc = useMemo(
    () =>
      computeYearlyMonthlySavings(
        transactions,
        recurringItems,
        year,
        throughMonth,
        "all",
      ),
    [transactions, recurringItems, year, throughMonth],
  );

  const monthlyRowsDesc = useMemo(
    () => [...monthlyRowsAsc].reverse(),
    [monthlyRowsAsc],
  );

  const yearTotals = useMemo(() => {
    let income = 0;
    let recurring = 0;
    let variable = 0;
    for (const r of monthlyRowsAsc) {
      income += r.recurringIncomeCents;
      recurring += r.recurringExpenseCents;
      variable += r.variableSpentCents;
    }
    return {
      income,
      recurring,
      variable,
      net: income - recurring - variable,
    };
  }, [monthlyRowsAsc]);

  const goalProgress = useMemo(
    () =>
      computeYearlySavingsGoalProgress(savingsGoal, yearTotals.net, {
        year,
        throughMonth,
        hasIncomeConfigured,
      }),
    [savingsGoal, yearTotals.net, year, throughMonth, hasIncomeConfigured],
  );

  const maxBarAbs = useMemo(
    () =>
      monthlyRowsAsc.reduce(
        (max, r) => Math.max(max, Math.abs(r.netSavingsCents)),
        0,
      ),
    [monthlyRowsAsc],
  );

  const activeMonthKey = route.level === "year" ? null : route.monthKey;
  const activeMonthRow = useMemo(
    () =>
      activeMonthKey
        ? (monthlyRowsAsc.find((r) => r.monthKey === activeMonthKey) ?? null)
        : null,
    [monthlyRowsAsc, activeMonthKey],
  );

  const monthSummary = useMemo(
    () =>
      activeMonthKey
        ? computeMonthlySummary(transactions, members, activeMonthKey, {
            categories: household.categories,
            scopeKey: "all",
            sharedCategoryBudgets: household.sharedCategoryBudgets,
          })
        : null,
    [
      activeMonthKey,
      transactions,
      members,
      household.categories,
      household.sharedCategoryBudgets,
    ],
  );

  const orderedMonthCategories = useMemo(() => {
    if (!monthSummary) return [];
    const active = monthSummary.byCategory
      .filter((r) => r.count > 0 || r.totalCents !== 0)
      .sort((a, b) => b.totalCents - a.totalCents);
    const inactiveWithCap = monthSummary.byCategory.filter(
      (r) => r.count === 0 && r.totalCents === 0 && r.budgetCents > 0,
    );
    return [...active, ...inactiveWithCap];
  }, [monthSummary]);

  const activeCategoryDetail = useMemo(
    () =>
      route.level === "category" || route.level === "transaction"
        ? computeCategoryDetailBreakdown(
            transactions,
            members,
            route.monthKey,
            route.category,
            {
              scopeKey: "all",
              sharedCategoryBudgets: household.sharedCategoryBudgets,
              activeMemberId: activeMember?.id ?? null,
            },
          )
        : null,
    [
      route,
      transactions,
      members,
      household.sharedCategoryBudgets,
      activeMember?.id,
    ],
  );

  const categoryDayGroups = useMemo(
    () =>
      activeCategoryDetail
        ? groupTransactionsByDate(activeCategoryDetail.visibleTransactions, todayIso)
        : [],
    [activeCategoryDetail, todayIso],
  );

  const activeTx = useMemo(
    () =>
      route.level === "transaction"
        ? (transactions.find((t) => t.id === route.txId) ?? null)
        : null,
    [route, transactions],
  );

  function goBack() {
    void Haptics.selectionAsync().catch(() => undefined);
    if (route.level === "transaction") {
      setRoute({
        level: "category",
        monthKey: route.monthKey,
        category: route.category,
      });
    } else if (route.level === "category") {
      setRoute({ level: "month", monthKey: route.monthKey });
    } else if (route.level === "month") {
      setRoute({ level: "year" });
    } else {
      onClose();
    }
  }

  function openMonth(monthKey: string) {
    void Haptics.selectionAsync().catch(() => undefined);
    setRoute({ level: "month", monthKey });
  }

  function openCategory(monthKey: string, category: string) {
    void Haptics.selectionAsync().catch(() => undefined);
    setRoute({ level: "category", monthKey, category });
  }

  function openTransaction(monthKey: string, category: string, tx: BudgetTransaction) {
    void Haptics.selectionAsync().catch(() => undefined);
    setRoute({ level: "transaction", monthKey, category, txId: tx.id });
  }

  const headerTitle =
    route.level === "year"
      ? goalProgress.name
      : route.level === "month"
        ? formatMonthLabel(route.monthKey)
        : route.level === "category"
          ? formatCategoryLabel(route.category)
          : "Transaction";

  const backLabel =
    route.level === "year"
      ? "Close"
      : route.level === "month"
        ? String(year)
        : route.level === "category"
          ? formatMonthShortLabel(route.monthKey)
          : formatCategoryLabel(route.category);

  function renderRecurringGroup(
    title: string,
    items: ReadonlyArray<RecurringItem>,
    emptyText: string,
    kind: "income" | "expense",
  ) {
    const subtotal = items.reduce((s, i) => s + i.amountCents, 0);
    return (
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>{title}</Text>
          <Text
            style={[
              styles.sectionTotal,
              kind === "income" && styles.positiveText,
            ]}
          >
            {kind === "income" ? "+" : "−"}
            {formatCents(subtotal, currency)}
          </Text>
        </View>
        <View style={styles.card}>
          {items.length === 0 ? (
            <Pressable
              onPress={kind === "income" ? onOpenSetupWizard : onOpenSettings}
              style={styles.emptyActionRow}
              accessibilityRole="button"
            >
              <Text style={styles.emptyActionText}>{emptyText}</Text>
              <Ionicons
                name="chevron-forward"
                size={15}
                color={COLORS.primary}
              />
            </Pressable>
          ) : (
            items.map((item, idx) => {
              const owner = memberLookup.get(item.memberId);
              const isTogether = item.budgetScope === "together";
              const accent = isTogether
                ? TOGETHER_ACCENT
                : owner
                  ? getMemberSummaryColors(owner)
                  : null;
              const isLast = idx === items.length - 1;
              return (
                <View
                  key={item.id}
                  style={[styles.recRow, !isLast && styles.rowDivider]}
                >
                  <View
                    style={[
                      styles.dot,
                      { backgroundColor: accent?.color ?? COLORS.inkMuted },
                    ]}
                  />
                  <View style={styles.recMid}>
                    <Text style={styles.recName} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Text style={styles.recMeta} numberOfLines={1}>
                      {isTogether ? "Together" : (owner?.displayName ?? "Personal")}
                      {item.categoryType
                        ? ` · ${formatCategoryLabel(item.categoryType)}`
                        : ""}
                    </Text>
                  </View>
                  <Text
                    style={[
                      styles.recAmt,
                      kind === "income" && styles.positiveText,
                    ]}
                  >
                    {kind === "income" ? "+" : "−"}
                    {formatCents(item.amountCents, currency)}
                  </Text>
                </View>
              );
            })
          )}
        </View>
      </View>
    );
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={goBack}
      onDismiss={onDismiss}
    >
      <SafeAreaView style={styles.safe}>
        <View style={styles.header}>
          <Pressable
            onPress={goBack}
            hitSlop={10}
            style={styles.headerSideLeft}
            accessibilityRole="button"
            accessibilityLabel={route.level === "year" ? "Close" : `Back to ${backLabel}`}
          >
            {route.level !== "year" ? (
              <Ionicons name="chevron-back" size={19} color={COLORS.primary} />
            ) : null}
            <Text style={styles.headerLink} numberOfLines={1}>
              {backLabel}
            </Text>
          </Pressable>

          <Text style={styles.headerTitle} numberOfLines={1}>
            {headerTitle}
          </Text>

          <View style={styles.headerSideRight}>
            {route.level === "year" ? (
              <Pressable
                onPress={onOpenSettings}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Edit yearly savings goal in Settings"
              >
                <Text style={styles.headerLink}>Edit</Text>
              </Pressable>
            ) : route.level === "month" ? (
              <Pressable
                onPress={() => onOpenMonthInSummary(route.monthKey)}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={`Open ${formatMonthLabel(route.monthKey)} in Summary`}
              >
                <Text style={styles.headerLink}>Summary</Text>
              </Pressable>
            ) : route.level === "transaction" &&
              activeTx &&
              canEditTransaction(activeTx, activeMember?.id) ? (
              <Pressable
                onPress={() => onEditTransaction(activeTx)}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Edit transaction"
              >
                <Text style={styles.headerLinkBold}>Edit</Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        <ScrollView
          contentContainerStyle={styles.scroll}
          showsVerticalScrollIndicator={false}
        >
          {/* LEVEL 1: YEAR OVERVIEW & MONTHLY LIST */}
          {route.level === "year" ? (
            <>
              {years.length > 1 ? (
                <View style={styles.yearBar}>
                  <Pressable
                    onPress={() => olderYear !== null && setYear(olderYear)}
                    disabled={olderYear === null}
                    hitSlop={10}
                    style={[
                      styles.yearNavBtn,
                      olderYear === null && styles.disabled,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="Previous year"
                  >
                    <Ionicons name="chevron-back" size={18} color={COLORS.ink} />
                  </Pressable>
                  <Text style={styles.yearLabel}>{year}</Text>
                  <Pressable
                    onPress={() => newerYear !== null && setYear(newerYear)}
                    disabled={newerYear === null}
                    hitSlop={10}
                    style={[
                      styles.yearNavBtn,
                      newerYear === null && styles.disabled,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="Next year"
                  >
                    <Ionicons
                      name="chevron-forward"
                      size={18}
                      color={COLORS.ink}
                    />
                  </Pressable>
                </View>
              ) : null}

              <View style={styles.heroCard}>
                <View style={styles.heroTopRow}>
                  <Text style={styles.heroEyebrow}>
                    Joint · {goalProgress.periodLabel}
                  </Text>
                  <Text
                    style={[
                      styles.heroPctBadge,
                      goalProgress.isComplete && styles.heroPctDone,
                    ]}
                  >
                    {goalProgress.percent}%
                  </Text>
                </View>

                <Text
                  style={[
                    styles.heroBigValue,
                    goalProgress.deficitCents > 0 && styles.heroBigDeficit,
                  ]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                >
                  {goalProgress.needsIncomeSetup
                    ? formatCents(0, currency)
                    : goalProgress.deficitCents > 0
                      ? `−${formatCents(goalProgress.deficitCents, currency)}`
                      : formatCents(goalProgress.savedCents, currency)}
                </Text>

                <Text style={styles.heroSub}>
                  {goalProgress.needsIncomeSetup
                    ? `Target ${formatCents(goalProgress.targetCents, currency)} · Add monthly income to auto-track`
                    : goalProgress.isComplete
                      ? `Goal reached (${formatCents(goalProgress.targetCents, currency)})`
                      : `${formatCents(goalProgress.remainingCents, currency)} remaining of ${formatCents(goalProgress.targetCents, currency)} goal`}
                </Text>

                <View style={styles.heroTrack}>
                  <View
                    style={[
                      styles.heroFill,
                      {
                        width: `${goalProgress.barPercent}%`,
                        backgroundColor: goalProgress.isComplete
                          ? COLORS.obsidianSuccess
                          : COLORS.tint,
                      },
                    ]}
                  />
                </View>

                <View style={styles.heroMetrics}>
                  <View style={styles.heroMetricCell}>
                    <Text style={styles.heroMetricLabel}>Income</Text>
                    <Text
                      style={[styles.heroMetricVal, styles.obsidianPos]}
                      numberOfLines={1}
                    >
                      +{formatCompactCents(yearTotals.income)}
                    </Text>
                  </View>
                  <View style={styles.heroMetricDiv} />
                  <View style={styles.heroMetricCell}>
                    <Text style={styles.heroMetricLabel}>Fixed</Text>
                    <Text style={styles.heroMetricVal} numberOfLines={1}>
                      −{formatCompactCents(yearTotals.recurring)}
                    </Text>
                  </View>
                  <View style={styles.heroMetricDiv} />
                  <View style={styles.heroMetricCell}>
                    <Text style={styles.heroMetricLabel}>Spending</Text>
                    <Text style={styles.heroMetricVal} numberOfLines={1}>
                      {yearTotals.variable < 0 ? "+" : "−"}
                      {formatCompactCents(Math.abs(yearTotals.variable))}
                    </Text>
                  </View>
                </View>
              </View>

              {goalProgress.needsIncomeSetup ? (
                <Pressable
                  onPress={onOpenSetupWizard}
                  style={styles.setupPrompt}
                  accessibilityRole="button"
                >
                  <Ionicons
                    name="sparkles-outline"
                    size={17}
                    color={COLORS.primary}
                  />
                  <View style={styles.setupPromptCopy}>
                    <Text style={styles.setupPromptTitle}>
                      Add monthly income
                    </Text>
                    <Text style={styles.setupPromptSub}>
                      Monthly net savings show spending only until you add
                      recurring income.
                    </Text>
                  </View>
                  <Ionicons
                    name="chevron-forward"
                    size={16}
                    color={COLORS.primary}
                  />
                </Pressable>
              ) : null}

              {!goalProgress.isAutoFromCashflow ? (
                <Text style={styles.infoNote}>
                  Headline reflects your custom saved override (
                  {formatCents(goalProgress.savedCents, currency)}). The months
                  below show actual income minus fixed bills and logged spending.
                </Text>
              ) : null}

              {/* Chronological clickable monthly savings spark-bars */}
              {monthlyRowsAsc.length > 0 && maxBarAbs > 0 ? (
                <View style={styles.card}>
                  <View style={styles.chartHead}>
                    <Text style={styles.chartTitle}>
                      Monthly Net Savings ({year})
                    </Text>
                    <Text style={styles.chartHint}>Tap a bar</Text>
                  </View>
                  <View style={styles.barChartRow}>
                    {monthlyRowsAsc.map((row) => {
                      const heightPct =
                        maxBarAbs > 0
                          ? Math.max(
                              row.netSavingsCents === 0 ? 4 : 12,
                              Math.round(
                                (Math.abs(row.netSavingsCents) / maxBarAbs) * 100,
                              ),
                            )
                          : 4;
                      const isPos = row.netSavingsCents >= 0;
                      return (
                        <Pressable
                          key={row.monthKey}
                          onPress={() => openMonth(row.monthKey)}
                          style={styles.barCol}
                          accessibilityRole="button"
                          accessibilityLabel={`${row.label} ${year}: ${formatSignedCents(row.netSavingsCents, currency)}`}
                        >
                          <View style={styles.barTrack}>
                            <View
                              style={[
                                styles.barFill,
                                {
                                  height: `${heightPct}%`,
                                  backgroundColor:
                                    row.netSavingsCents === 0
                                      ? COLORS.border
                                      : isPos
                                        ? COLORS.successMark
                                        : COLORS.dangerMark,
                                },
                              ]}
                            />
                          </View>
                          <Text style={styles.barLabel}>
                            {row.shortLabel.slice(0, 1)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              <View style={styles.section}>
                <View style={styles.sectionHeader}>
                  <Text style={styles.sectionTitle}>By Month</Text>
                  <Text style={styles.sectionHint}>Tap to inspect</Text>
                </View>
                <View style={styles.card}>
                  {monthlyRowsDesc.map((row, idx) => {
                    const isLast = idx === monthlyRowsDesc.length - 1;
                    const isPos = row.netSavingsCents > 0;
                    const isNeg = row.netSavingsCents < 0;
                    return (
                      <Pressable
                        key={row.monthKey}
                        onPress={() => openMonth(row.monthKey)}
                        style={({ pressed }) => [
                          styles.monthRow,
                          !isLast && styles.rowDivider,
                          pressed && styles.pressedRow,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel={`Open ${row.label} ${year} breakdown: ${formatSignedCents(row.netSavingsCents, currency)}`}
                      >
                        <View style={styles.monthMid}>
                          <Text style={styles.monthName}>{row.label}</Text>
                          <Text style={styles.monthSub} numberOfLines={1}>
                            {hasIncomeConfigured
                              ? `In +${formatCompactCents(row.recurringIncomeCents)} · Out −${formatCompactCents(Math.max(0, row.totalOutflowCents))}`
                              : `Out ${row.totalOutflowCents < 0 ? "+" : "−"}${formatCompactCents(Math.abs(row.totalOutflowCents))}`}
                            {` · ${row.transactionCount} tx`}
                          </Text>
                        </View>
                        <View style={styles.monthRight}>
                          <Text
                            style={[
                              styles.monthNet,
                              isPos && styles.positiveText,
                              isNeg && styles.negativeText,
                            ]}
                          >
                            {formatSignedCents(row.netSavingsCents, currency)}
                          </Text>
                          {hasIncomeConfigured ? (
                            <Text style={styles.monthYtd}>
                              YTD{" "}
                              {row.cumulativeSavingsCents < 0 ? "−" : "+"}
                              {formatCompactCents(
                                Math.abs(row.cumulativeSavingsCents),
                              )}
                            </Text>
                          ) : null}
                        </View>
                        <Ionicons
                          name="chevron-forward"
                          size={15}
                          color={COLORS.inkSubtle}
                        />
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            </>
          ) : null}

          {/* LEVEL 2: SINGLE MONTH BREAKDOWN */}
          {route.level === "month" && activeMonthRow && monthSummary ? (
            <>
              <View style={styles.heroCard}>
                <Text style={styles.heroEyebrow}>Joint Net Saved</Text>
                <Text
                  style={[
                    styles.heroBigValue,
                    activeMonthRow.netSavingsCents > 0 && styles.obsidianPos,
                    activeMonthRow.netSavingsCents < 0 && styles.heroBigDeficit,
                  ]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                >
                  {formatSignedCents(activeMonthRow.netSavingsCents, currency)}
                </Text>
                <Text style={styles.heroSub}>
                  {activeMonthRow.transactionCount} logged transaction
                  {activeMonthRow.transactionCount === 1 ? "" : "s"} · Running{" "}
                  {year} YTD{" "}
                  {formatSignedCents(
                    activeMonthRow.cumulativeSavingsCents,
                    currency,
                  )}
                </Text>

                <View style={styles.heroMetrics}>
                  <View style={styles.heroMetricCell}>
                    <Text style={styles.heroMetricLabel}>Income</Text>
                    <Text
                      style={[styles.heroMetricVal, styles.obsidianPos]}
                      numberOfLines={1}
                    >
                      +{formatCents(activeMonthRow.recurringIncomeCents, currency)}
                    </Text>
                  </View>
                  <View style={styles.heroMetricDiv} />
                  <View style={styles.heroMetricCell}>
                    <Text style={styles.heroMetricLabel}>Fixed</Text>
                    <Text style={styles.heroMetricVal} numberOfLines={1}>
                      −{formatCents(activeMonthRow.recurringExpenseCents, currency)}
                    </Text>
                  </View>
                  <View style={styles.heroMetricDiv} />
                  <View style={styles.heroMetricCell}>
                    <Text style={styles.heroMetricLabel}>Spending</Text>
                    <Text style={styles.heroMetricVal} numberOfLines={1}>
                      {activeMonthRow.variableSpentCents < 0 ? "+" : "−"}
                      {formatCents(
                        Math.abs(activeMonthRow.variableSpentCents),
                        currency,
                      )}
                    </Text>
                  </View>
                </View>
              </View>

              {renderRecurringGroup(
                "Monthly Income",
                activeIncomeItems,
                "No recurring income set — tap to add",
                "income",
              )}

              {renderRecurringGroup(
                "Fixed Monthly Bills",
                activeExpenseItems,
                "No fixed monthly bills set — tap to add in Settings",
                "expense",
              )}

              <View style={styles.section}>
                <View style={styles.sectionHeader}>
                  <Text style={styles.sectionTitle}>Logged Spending</Text>
                  <Text style={styles.sectionTotal}>
                    {activeMonthRow.variableSpentCents < 0 ? "+" : "−"}
                    {formatCents(
                      Math.abs(activeMonthRow.variableSpentCents),
                      currency,
                    )}
                  </Text>
                </View>
                <View style={styles.card}>
                  {orderedMonthCategories.length === 0 ? (
                    <View style={styles.emptyBox}>
                      <Text style={styles.emptyBoxText}>
                        No logged spending in {formatMonthLabel(route.monthKey)}.
                      </Text>
                    </View>
                  ) : (
                    orderedMonthCategories.map((row, idx) => {
                      const vis = getCategoryVisual(row.category);
                      const isLast = idx === orderedMonthCategories.length - 1;
                      const isCredit = row.totalCents < 0;
                      const barPct = row.isOverBudget
                        ? 100
                        : row.budgetPercent !== null
                          ? Math.min(row.budgetPercent, 100)
                          : row.percent;
                      return (
                        <Pressable
                          key={row.category}
                          onPress={() =>
                            openCategory(route.monthKey, row.category)
                          }
                          style={({ pressed }) => [
                            styles.catRow,
                            !isLast && styles.rowDivider,
                            pressed && styles.pressedRow,
                          ]}
                          accessibilityRole="button"
                          accessibilityLabel={`Inspect ${vis.label} in ${formatMonthLabel(route.monthKey)}`}
                        >
                          <View
                            style={[
                              styles.catIcon,
                              { backgroundColor: vis.bg },
                            ]}
                          >
                            <Ionicons
                              name={vis.icon}
                              size={17}
                              color={vis.color}
                            />
                          </View>
                          <View style={styles.catMid}>
                            <View style={styles.catTopLine}>
                              <Text style={styles.catName} numberOfLines={1}>
                                {vis.label}{" "}
                                {row.count > 0 ? (
                                  <Text style={styles.catCount}>
                                    · {row.count}
                                  </Text>
                                ) : null}
                              </Text>
                              <Text
                                style={[
                                  styles.catAmt,
                                  row.isOverBudget && styles.negativeText,
                                  isCredit && styles.positiveText,
                                ]}
                              >
                                {isCredit
                                  ? `+${formatCents(Math.abs(row.totalCents), currency)}`
                                  : formatCents(row.totalCents, currency)}
                              </Text>
                            </View>
                            <View style={styles.catBarTrack}>
                              <View
                                style={[
                                  styles.catBarFill,
                                  {
                                    width: `${barPct > 0 ? Math.max(barPct, 3) : 0}%`,
                                    backgroundColor: row.isOverBudget
                                      ? COLORS.danger
                                      : vis.color,
                                  },
                                ]}
                              />
                            </View>
                            <View style={styles.catFootLine}>
                              <Text style={styles.catFootMuted} numberOfLines={1}>
                                {row.byMember
                                  .filter((m) => m.totalCents !== 0)
                                  .map(
                                    (m) =>
                                      `${m.displayName.split(/\s+/)[0]} ${formatCompactCents(m.totalCents)}`,
                                  )
                                  .join(" · ") || "No spend"}
                              </Text>
                              {row.isOverBudget ? (
                                <Text style={styles.catOverText}>
                                  Over{" "}
                                  {formatCents(
                                    Math.abs(row.leftToSpendCents),
                                    currency,
                                  )}
                                </Text>
                              ) : row.budgetCents > 0 ? (
                                <Text style={styles.catFootMuted}>
                                  of {formatCompactCents(row.budgetCents)}
                                </Text>
                              ) : null}
                            </View>
                          </View>
                          <Ionicons
                            name="chevron-forward"
                            size={15}
                            color={COLORS.inkSubtle}
                          />
                        </Pressable>
                      );
                    })
                  )}
                </View>
              </View>
            </>
          ) : null}

          {/* LEVEL 3: CATEGORY TRANSACTIONS FOR SELECTED MONTH */}
          {route.level === "category" && activeCategoryDetail ? (
            <>
              {(() => {
                const vis = getCategoryVisual(activeCategoryDetail.category);
                const isCredit = activeCategoryDetail.totalCents < 0;
                return (
                  <View style={styles.catSummaryCard}>
                    <View style={styles.catSummaryTop}>
                      <View
                        style={[styles.catIcon, { backgroundColor: vis.bg }]}
                      >
                        <Ionicons name={vis.icon} size={18} color={vis.color} />
                      </View>
                      <Text style={styles.catSummaryMonth}>
                        {formatMonthLabel(route.monthKey)}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.catSummaryAmt,
                        activeCategoryDetail.isOverBudget && styles.negativeText,
                        isCredit && styles.positiveText,
                      ]}
                    >
                      {isCredit
                        ? `+${formatCents(Math.abs(activeCategoryDetail.totalCents), currency)}`
                        : formatCents(activeCategoryDetail.totalCents, currency)}
                    </Text>
                    <Text style={styles.catSummarySub}>
                      {activeCategoryDetail.count} transaction
                      {activeCategoryDetail.count === 1 ? "" : "s"}
                      {activeCategoryDetail.isOverBudget
                        ? ` · Over ${formatCents(Math.abs(activeCategoryDetail.leftToSpendCents), currency)} (budget ${formatCents(activeCategoryDetail.budgetCents, currency)})`
                        : activeCategoryDetail.budgetCents > 0
                          ? ` · ${formatCents(activeCategoryDetail.leftToSpendCents, currency)} left of ${formatCents(activeCategoryDetail.budgetCents, currency)}`
                          : " · $0 budget"}
                    </Text>
                    {activeCategoryDetail.byMember.length > 0 ? (
                      <View style={styles.splitPillRow}>
                        {activeCategoryDetail.byMember
                          .filter((m) => m.count > 0)
                          .map((m) => {
                            const pal = getMemberSummaryColors(m);
                            return (
                              <View
                                key={m.memberId}
                                style={[
                                  styles.splitPill,
                                  { backgroundColor: pal.softBg },
                                ]}
                              >
                                <View
                                  style={[
                                    styles.dot,
                                    { backgroundColor: pal.color },
                                  ]}
                                />
                                <Text
                                  style={[
                                    styles.splitPillText,
                                    { color: pal.color },
                                  ]}
                                >
                                  {m.displayName}{" "}
                                  {formatCents(m.totalCents, currency)}
                                </Text>
                              </View>
                            );
                          })}
                      </View>
                    ) : null}
                  </View>
                );
              })()}

              {categoryDayGroups.length === 0 ? (
                <View style={styles.card}>
                  <View style={styles.emptyBox}>
                    <Text style={styles.emptyBoxText}>
                      No transactions in this category for{" "}
                      {formatMonthLabel(route.monthKey)}.
                    </Text>
                  </View>
                </View>
              ) : (
                categoryDayGroups.map((group) => (
                  <View key={group.key} style={styles.dayGroup}>
                    <View style={styles.dayHeader}>
                      <Text style={styles.dayTitle}>{group.title}</Text>
                      <Text style={styles.dayTotal}>
                        {group.totalCents < 0
                          ? `+${formatCents(Math.abs(group.totalCents), currency)}`
                          : formatCents(group.totalCents, currency)}
                      </Text>
                    </View>
                    {group.data.map((item, idx) => {
                      const payer = memberLookup.get(item.memberId);
                      return (
                        <TransactionRow
                          key={item.id}
                          item={item}
                          currencyCode={currency}
                          payerName={payer?.displayName ?? null}
                          payerColor={
                            payer ? getMemberSummaryColors(payer).color : null
                          }
                          showScopeBadge
                          onSort={(t) =>
                            openTransaction(route.monthKey, route.category, t)
                          }
                          onEdit={(t) =>
                            openTransaction(route.monthKey, route.category, t)
                          }
                          grouped
                          isFirst={idx === 0}
                          isLast={idx === group.data.length - 1}
                        />
                      );
                    })}
                  </View>
                ))
              )}
            </>
          ) : null}

          {/* LEVEL 4: TRANSACTION DETAIL READOUT */}
          {route.level === "transaction" ? (
            activeTx ? (
              (() => {
                const isCredit = activeTx.amountCents < 0;
                const vis = getCategoryVisual(activeTx.categoryType);
                const payer = memberLookup.get(activeTx.memberId);
                const editable = canEditTransaction(activeTx, activeMember?.id);
                const isTogether = activeTx.budgetScope === "together";
                const rows: Array<{ label: string; value: string }> = [
                  {
                    label: "Type",
                    value: isCredit ? "Credit / Refund" : "Expense",
                  },
                  { label: "Category", value: vis.label },
                  {
                    label: "Budget",
                    value: isTogether
                      ? "Together (Shared)"
                      : `${payer?.displayName ?? "Personal"} (Personal)`,
                  },
                  {
                    label: "Paid by",
                    value: payer?.displayName ?? "Household member",
                  },
                  {
                    label: "Date",
                    value: `${activeTx.txDate} · ${formatRecentTransactionTimestamp(activeTx, todayIso)}`,
                  },
                  {
                    label: "Source",
                    value:
                      activeTx.source === "apple_pay_shortcut"
                        ? activeTx.cardLabel
                          ? `Apple Pay (${activeTx.cardLabel})`
                          : "Apple Pay"
                        : "Manual entry",
                  },
                ];
                return (
                  <>
                    <View style={styles.txHeroCard}>
                      <View
                        style={[styles.txHeroIcon, { backgroundColor: vis.bg }]}
                      >
                        <Ionicons name={vis.icon} size={24} color={vis.color} />
                      </View>
                      <Text
                        style={[
                          styles.txHeroAmt,
                          isCredit && styles.positiveText,
                        ]}
                      >
                        {isCredit
                          ? `+${formatCents(Math.abs(activeTx.amountCents), currency)}`
                          : `−${formatCents(activeTx.amountCents, currency)}`}
                      </Text>
                      <Text style={styles.txHeroTitle}>
                        {formatMerchantDisplayName(activeTx.description)}
                      </Text>
                    </View>

                    <View style={styles.card}>
                      {rows.map((r, idx) => (
                        <View
                          key={r.label}
                          style={[
                            styles.detailRow,
                            idx < rows.length - 1 && styles.rowDivider,
                          ]}
                        >
                          <Text style={styles.detailLabel}>{r.label}</Text>
                          <Text style={styles.detailValue}>{r.value}</Text>
                        </View>
                      ))}
                    </View>

                    {editable ? (
                      <Pressable
                        onPress={() => onEditTransaction(activeTx)}
                        style={styles.editFullBtn}
                        accessibilityRole="button"
                      >
                        <Ionicons
                          name="create-outline"
                          size={17}
                          color={COLORS.white}
                        />
                        <Text style={styles.editFullBtnText}>
                          Edit or Delete Entry
                        </Text>
                      </Pressable>
                    ) : (
                      <Text style={styles.infoNote}>
                        Personal entry logged by {payer?.displayName ?? "your partner"} (view only).
                      </Text>
                    )}
                  </>
                );
              })()
            ) : (
              <View style={styles.card}>
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyBoxText}>
                    This transaction is no longer available.
                  </Text>
                </View>
              </View>
            )
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.md,
    paddingVertical: 13,
    backgroundColor: COLORS.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.divider,
    gap: 8,
  },
  headerSideLeft: {
    flexDirection: "row",
    alignItems: "center",
    minWidth: 74,
    maxWidth: 112,
  },
  headerSideRight: {
    minWidth: 74,
    alignItems: "flex-end",
  },
  headerTitle: {
    flex: 1,
    textAlign: "center",
    fontSize: 16,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.2,
  },
  headerLink: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.primary,
  },
  headerLinkBold: {
    fontSize: 15,
    fontWeight: "700",
    color: COLORS.primary,
  },
  scroll: {
    padding: SPACING.lg,
    gap: SPACING.md,
    paddingBottom: 40,
  },
  yearBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 20,
  },
  yearNavBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.surface,
    alignItems: "center",
    justifyContent: "center",
    ...SHADOWS.card,
  },
  disabled: { opacity: 0.3 },
  yearLabel: {
    fontSize: 17,
    fontWeight: "700",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  heroCard: {
    backgroundColor: COLORS.obsidian,
    borderRadius: RADIUS.xl,
    padding: SPACING.lg,
    gap: 8,
    ...SHADOWS.card,
  },
  heroTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  heroEyebrow: {
    fontSize: 12.5,
    fontWeight: "600",
    color: COLORS.obsidianInkSecondary,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  heroPctBadge: {
    fontSize: 13,
    fontWeight: "800",
    color: COLORS.obsidianInk,
    backgroundColor: "rgba(255,255,255,0.12)",
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    overflow: "hidden",
    fontVariant: ["tabular-nums"],
  },
  heroPctDone: {
    color: COLORS.obsidianSuccess,
  },
  heroBigValue: {
    fontSize: 36,
    fontWeight: "800",
    color: COLORS.obsidianInk,
    letterSpacing: -1,
    fontVariant: ["tabular-nums"],
  },
  heroBigDeficit: {
    color: COLORS.obsidianDanger,
  },
  obsidianPos: {
    color: COLORS.obsidianSuccess,
  },
  heroSub: {
    fontSize: 13,
    color: COLORS.obsidianInkSecondary,
    lineHeight: 18,
  },
  heroTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: COLORS.obsidianTrack,
    overflow: "hidden",
    marginTop: 4,
  },
  heroFill: {
    height: "100%",
    borderRadius: 4,
  },
  heroMetrics: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 10,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(255,255,255,0.14)",
  },
  heroMetricCell: {
    flex: 1,
    gap: 2,
  },
  heroMetricDiv: {
    width: StyleSheet.hairlineWidth,
    height: 26,
    backgroundColor: "rgba(255,255,255,0.14)",
    marginHorizontal: 8,
  },
  heroMetricLabel: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.obsidianInkSecondary,
  },
  heroMetricVal: {
    fontSize: 13.5,
    fontWeight: "700",
    color: COLORS.obsidianInk,
    fontVariant: ["tabular-nums"],
  },
  setupPrompt: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: COLORS.primarySoft,
    borderRadius: RADIUS.lg,
    padding: 13,
  },
  setupPromptCopy: { flex: 1, gap: 2 },
  setupPromptTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: COLORS.primaryText,
  },
  setupPromptSub: {
    fontSize: 12,
    color: COLORS.inkSecondary,
    lineHeight: 16,
  },
  infoNote: {
    fontSize: 12.5,
    color: COLORS.inkMuted,
    lineHeight: 17,
    paddingHorizontal: 4,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    overflow: "hidden",
    ...SHADOWS.card,
  },
  chartHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 6,
  },
  chartTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: COLORS.ink,
  },
  chartHint: {
    fontSize: 12,
    color: COLORS.inkMuted,
  },
  barChartRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 14,
    gap: 5,
    height: 112,
  },
  barCol: {
    flex: 1,
    alignItems: "center",
    gap: 6,
    height: "100%",
  },
  barTrack: {
    flex: 1,
    width: "100%",
    maxWidth: 18,
    justifyContent: "flex-end",
    alignItems: "center",
    backgroundColor: COLORS.surfaceSubtle,
    borderRadius: 5,
    overflow: "hidden",
  },
  barFill: {
    width: "100%",
    borderRadius: 5,
  },
  barLabel: {
    fontSize: 10.5,
    fontWeight: "600",
    color: COLORS.inkMuted,
  },
  section: { gap: 7 },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    paddingHorizontal: 4,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.2,
  },
  sectionHint: {
    fontSize: 12.5,
    color: COLORS.inkMuted,
  },
  sectionTotal: {
    fontSize: 14,
    fontWeight: "700",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  rowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.divider,
  },
  pressedRow: {
    backgroundColor: COLORS.surfaceMuted,
  },
  monthRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 15,
    paddingVertical: 13,
  },
  monthMid: { flex: 1, gap: 2 },
  monthName: {
    fontSize: 15.5,
    fontWeight: "600",
    color: COLORS.ink,
  },
  monthSub: {
    fontSize: 12.5,
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  monthRight: {
    alignItems: "flex-end",
    gap: 2,
  },
  monthNet: {
    fontSize: 15,
    fontWeight: "700",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  monthYtd: {
    fontSize: 11.5,
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  positiveText: { color: COLORS.success },
  negativeText: { color: COLORS.danger },
  recRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 15,
    paddingVertical: 12,
  },
  dot: { width: 8, height: 8, borderRadius: 4, flexShrink: 0 },
  recMid: { flex: 1, gap: 1 },
  recName: { fontSize: 14.5, fontWeight: "600", color: COLORS.ink },
  recMeta: { fontSize: 12, color: COLORS.inkMuted },
  recAmt: {
    fontSize: 14.5,
    fontWeight: "700",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  emptyActionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 15,
    paddingVertical: 14,
  },
  emptyActionText: {
    fontSize: 13.5,
    fontWeight: "600",
    color: COLORS.primary,
  },
  emptyBox: {
    paddingHorizontal: 16,
    paddingVertical: 22,
    alignItems: "center",
  },
  emptyBoxText: {
    fontSize: 13.5,
    color: COLORS.inkMuted,
    textAlign: "center",
  },
  catRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  catIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  catMid: { flex: 1, gap: 5 },
  catTopLine: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 8,
  },
  catName: { flex: 1, fontSize: 14.5, fontWeight: "600", color: COLORS.ink },
  catCount: { fontSize: 12, fontWeight: "500", color: COLORS.inkMuted },
  catAmt: {
    fontSize: 14.5,
    fontWeight: "700",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  catBarTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: COLORS.surfaceSubtle,
    overflow: "hidden",
  },
  catBarFill: { height: "100%", borderRadius: 3 },
  catFootLine: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  catFootMuted: {
    fontSize: 11.5,
    color: COLORS.inkMuted,
    flexShrink: 1,
    fontVariant: ["tabular-nums"],
  },
  catOverText: {
    fontSize: 11.5,
    fontWeight: "700",
    color: COLORS.danger,
    fontVariant: ["tabular-nums"],
  },
  catSummaryCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    padding: SPACING.lg,
    gap: 6,
    ...SHADOWS.card,
  },
  catSummaryTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  catSummaryMonth: {
    fontSize: 13.5,
    fontWeight: "600",
    color: COLORS.inkMuted,
  },
  catSummaryAmt: {
    fontSize: 32,
    fontWeight: "800",
    color: COLORS.ink,
    letterSpacing: -0.7,
    fontVariant: ["tabular-nums"],
    marginTop: 2,
  },
  catSummarySub: {
    fontSize: 13,
    color: COLORS.inkMuted,
  },
  splitPillRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 6,
  },
  splitPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  splitPillText: {
    fontSize: 12.5,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  dayGroup: { gap: 0 },
  dayHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 4,
    paddingTop: 6,
    paddingBottom: 6,
  },
  dayTitle: { fontSize: 13, fontWeight: "600", color: COLORS.inkMuted },
  dayTotal: {
    fontSize: 12.5,
    fontWeight: "600",
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
  txHeroCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    padding: SPACING.xl,
    alignItems: "center",
    gap: 8,
    ...SHADOWS.card,
  },
  txHeroIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
  },
  txHeroAmt: {
    fontSize: 34,
    fontWeight: "800",
    color: COLORS.ink,
    letterSpacing: -0.8,
    fontVariant: ["tabular-nums"],
  },
  txHeroTitle: {
    fontSize: 17,
    fontWeight: "600",
    color: COLORS.inkSecondary,
    textAlign: "center",
  },
  detailRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 15,
    paddingVertical: 13,
    gap: 12,
  },
  detailLabel: {
    fontSize: 14,
    color: COLORS.inkMuted,
  },
  detailValue: {
    flex: 1,
    textAlign: "right",
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.ink,
  },
  editFullBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: COLORS.primary,
    borderRadius: RADIUS.md,
    minHeight: 50,
  },
  editFullBtnText: {
    fontSize: 15.5,
    fontWeight: "700",
    color: COLORS.white,
  },
});
