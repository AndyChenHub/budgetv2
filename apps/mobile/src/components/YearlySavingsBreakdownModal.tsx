import {
  formatCents,
  type BudgetTransaction,
  type Household,
  type Member,
  type RecurringItem,
  type YearlySavingsGoal,
} from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type MutableRefObject,
} from "react";
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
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
  isIncomeTransaction,
} from "../lib/summary";
import {
  canEditTransaction,
  formatMerchantDisplayName,
  formatRecentTransactionTimestamp,
  groupTransactionsByDate,
} from "../lib/transactions";
import {
  COLORS,
  LAYOUT,
  RADIUS,
  SHADOWS,
  SPACING,
  buildUniqueMemberLabels,
  getCurrencySymbol,
} from "../theme";
import { Ionicons } from "./Icon";
import { AnimatedBar, useReducedMotion } from "./Motion";
import { SheetHeader } from "./SheetHeader";
import { TransactionRow } from "./TransactionRow";

export type YearlySettingsTarget =
  | { sheet: "goal" }
  | { sheet: "recurring"; tab: "income" | "expense" };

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
  onOpenSettings: (target?: YearlySettingsTarget) => void;
  onOpenSetupWizard: () => void;
  onOpenMonthInSummary: (monthKey: string) => void;
  onEditTransaction: (tx: BudgetTransaction) => void;
}

type DrillRoute =
  | { level: "year" }
  | { level: "month"; monthKey: string }
  | { level: "category"; monthKey: string; category: string }
  | {
      level: "transaction";
      monthKey: string;
      category: string;
      txId: string;
      returnTo: "category" | "month";
    };

const SPARK_COL_WIDTH = 44;
const SPARK_PLOT_HEIGHT = 96;
const SCROLL_EDGE_EPSILON = 6;
const RECURRING_SETTINGS_NOTE =
  "Income and fixed bills reflect your current monthly recurring settings.";

function formatSignedCents(cents: number, currencyCode: string): string {
  if (cents > 0) return `+${formatCents(cents, currencyCode)}`;
  if (cents < 0) return `−${formatCents(Math.abs(cents), currencyCode)}`;
  return formatCents(0, currencyCode);
}

function formatCompactWithSymbol(
  amountCents: number,
  currencySymbol: string,
): string {
  const formatted = formatCompactCents(amountCents);
  return currencySymbol === "$"
    ? formatted
    : formatted.replace("$", currencySymbol);
}

/**
 * Multi-level drill-down sheet opened from the Joint Yearly Savings card on Home:
 *   1. Year Overview — joint goal progress, YTD summary, scrollable monthly bars,
 *      and month-by-month net savings with running YTD cumulative balance.
 *   2. Month Breakdown — net saved = monthly income − fixed recurring bills −
 *      logged spending by category (with red $0/over-budget flags & member splits).
 *   3. Category Transactions — category total/cap/split and virtualized day-grouped entries.
 *   4. Transaction Detail — full receipt readout with payer, bucket, card, date,
 *      and a single Edit action whenever the signed-in member has edit rights.
 *
 * Short-circuits rendering and all heavy domain calculations while `visible` is false.
 */
export function YearlySavingsBreakdownModal(
  props: YearlySavingsBreakdownModalProps,
) {
  const router = useRouter();
  const { visible, onClose, onDismiss } = props;
  const backHandlerRef = useRef<() => void>(onClose);
  const pendingSettingsTargetRef = useRef<YearlySettingsTarget | null>(null);
  const routeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const navigateToSettingsTarget = useCallback(
    (target: YearlySettingsTarget) => {
      const params =
        target.sheet === "recurring"
          ? { sheet: target.sheet, tab: target.tab }
          : { sheet: target.sheet };
      router.push({ pathname: "/(tabs)/settings", params } as never);
    },
    [router],
  );

  const flushPendingSettingsTarget = useCallback(() => {
    if (routeTimerRef.current) {
      clearTimeout(routeTimerRef.current);
      routeTimerRef.current = null;
    }
    const target = pendingSettingsTargetRef.current;
    if (!target) return;
    pendingSettingsTargetRef.current = null;
    navigateToSettingsTarget(target);
  }, [navigateToSettingsTarget]);

  const handleOpenSettingsTarget = useCallback(
    (target: YearlySettingsTarget) => {
      if (Platform.OS === "ios") {
        pendingSettingsTargetRef.current = target;
        onClose();
        if (routeTimerRef.current) clearTimeout(routeTimerRef.current);
        routeTimerRef.current = setTimeout(flushPendingSettingsTarget, 320);
      } else {
        onClose();
        navigateToSettingsTarget(target);
      }
    },
    [onClose, flushPendingSettingsTarget, navigateToSettingsTarget],
  );

  const handleModalDismiss = useCallback(() => {
    flushPendingSettingsTarget();
    onDismiss?.();
  }, [flushPendingSettingsTarget, onDismiss]);

  const handleRequestClose = useCallback(() => {
    if (visible) {
      backHandlerRef.current();
    } else {
      onClose();
    }
  }, [visible, onClose]);

  useEffect(() => {
    if (!visible) {
      backHandlerRef.current = onClose;
    } else {
      pendingSettingsTargetRef.current = null;
      if (routeTimerRef.current) {
        clearTimeout(routeTimerRef.current);
        routeTimerRef.current = null;
      }
    }
  }, [visible, onClose]);

  useEffect(() => {
    return () => {
      if (routeTimerRef.current) {
        clearTimeout(routeTimerRef.current);
        routeTimerRef.current = null;
      }
    };
  }, []);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={handleRequestClose}
      onDismiss={handleModalDismiss}
    >
      {visible ? (
        <YearlySavingsBreakdownContent
          {...props}
          backHandlerRef={backHandlerRef}
          onOpenSettingsTarget={handleOpenSettingsTarget}
        />
      ) : null}
    </Modal>
  );
}

interface YearlySavingsBreakdownContentProps
  extends YearlySavingsBreakdownModalProps {
  backHandlerRef: MutableRefObject<() => void>;
  onOpenSettingsTarget: (target: YearlySettingsTarget) => void;
}

function YearlySavingsBreakdownContent({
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
  onOpenSetupWizard,
  onOpenMonthInSummary,
  onEditTransaction,
  backHandlerRef,
  onOpenSettingsTarget,
}: YearlySavingsBreakdownContentProps) {
  const [year, setYear] = useState(initialYear);
  const [route, setRoute] = useState<DrillRoute>({ level: "year" });
  const [sparkViewportWidth, setSparkViewportWidth] = useState(0);
  const [sparkContentWidth, setSparkContentWidth] = useState(0);
  const [sparkScrollOffset, setSparkScrollOffset] = useState(0);
  const [selectedSparkMonthKey, setSelectedSparkMonthKey] = useState<
    string | null
  >(null);

  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const reducedMotion = useReducedMotion();
  const currency = household.currencyCode;
  const categoryStyles = household.categoryStyles;
  const currencySymbol = useMemo(() => getCurrencySymbol(currency), [currency]);
  const formatCompact = useCallback(
    (cents: number) => formatCompactWithSymbol(cents, currencySymbol),
    [currencySymbol],
  );

  useEffect(() => {
    setYear(initialYear);
    setRoute({ level: "year" });
  }, [initialYear]);

  useEffect(() => {
    setSparkScrollOffset(0);
    setSelectedSparkMonthKey(null);
  }, [year]);

  const years = useMemo(() => {
    const set = new Set<number>([currentYear, initialYear, ...availableYearsDesc]);
    return Array.from(set).sort((a, b) => b - a);
  }, [availableYearsDesc, currentYear, initialYear]);
  const yearIdx = Math.max(0, years.indexOf(year));
  const olderYear = years[yearIdx + 1] ?? null;
  const newerYear = yearIdx > 0 ? (years[yearIdx - 1] ?? null) : null;

  const throughMonth =
    year < currentYear ? 12 : year === currentYear ? currentMonthNum : 1;

  const memberLookup = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members],
  );
  const uniqueMemberLabels = useMemo(
    () => buildUniqueMemberLabels(members),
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
      income += r.totalIncomeCents;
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
  const hasIncomeConfigured =
    activeIncomeItems.length > 0 || yearTotals.income > 0;

  // Apply manual saved override strictly to the current year so prior years show calculated cashflow.
  const effectiveSavingsGoal = useMemo(
    () =>
      year === currentYear
        ? savingsGoal
        : { ...savingsGoal, savedOverrideCents: null },
    [year, currentYear, savingsGoal],
  );

  const goalProgress = useMemo(
    () =>
      computeYearlySavingsGoalProgress(effectiveSavingsGoal, yearTotals.net, {
        year,
        throughMonth,
        hasIncomeConfigured,
      }),
    [effectiveSavingsGoal, yearTotals.net, year, throughMonth, hasIncomeConfigured],
  );

  const { maxBarAbs, maxMonthNet, minMonthNet } = useMemo(() => {
    let maxAbs = 0;
    let maxNet = 0;
    let minNet = 0;
    for (const r of monthlyRowsAsc) {
      if (Math.abs(r.netSavingsCents) > maxAbs) {
        maxAbs = Math.abs(r.netSavingsCents);
      }
      if (r.netSavingsCents > maxNet) maxNet = r.netSavingsCents;
      if (r.netSavingsCents < minNet) minNet = r.netSavingsCents;
    }
    return { maxBarAbs: maxAbs, maxMonthNet: maxNet, minMonthNet: minNet };
  }, [monthlyRowsAsc]);
  const hasNegativeMonth = minMonthNet < 0;

  const sparkEstimatedWidth = monthlyRowsAsc.length * SPARK_COL_WIDTH;
  const sparkScrollable =
    sparkViewportWidth > 0
      ? sparkEstimatedWidth > sparkViewportWidth
      : monthlyRowsAsc.length > 6;
  const canSparkScrollLeft =
    sparkScrollable && sparkScrollOffset > SCROLL_EDGE_EPSILON;
  const canSparkScrollRight =
    sparkScrollable &&
    sparkViewportWidth > 0 &&
    Math.max(sparkContentWidth, sparkEstimatedWidth) >
      sparkViewportWidth + SCROLL_EDGE_EPSILON &&
    sparkScrollOffset + sparkViewportWidth <
      Math.max(sparkContentWidth, sparkEstimatedWidth) - SCROLL_EDGE_EPSILON;

  const handleSparkScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      setSparkScrollOffset(e.nativeEvent.contentOffset.x);
    },
    [],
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
      activeMonthKey && route.level === "month"
        ? computeMonthlySummary(transactions, members, activeMonthKey, {
            categories: household.categories,
            scopeKey: "all",
            sharedCategoryBudgets: household.sharedCategoryBudgets,
          })
        : null,
    [
      activeMonthKey,
      route.level,
      transactions,
      members,
      household.categories,
      household.sharedCategoryBudgets,
    ],
  );

  const monthExtraIncomeTxs = useMemo(() => {
    if (!activeMonthKey || route.level !== "month") return [];
    return transactions
      .filter(
        (t) =>
          t.status === "logged" &&
          t.txDate.startsWith(activeMonthKey) &&
          isIncomeTransaction(t),
      )
      .sort((a, b) => (a.txDate < b.txDate ? 1 : a.txDate > b.txDate ? -1 : 0));
  }, [activeMonthKey, route.level, transactions]);

  const orderedMonthCategories = useMemo(() => {
    if (!monthSummary) return [];
    return monthSummary.byCategory.filter(
      (r) => r.count > 0 || r.totalCents !== 0 || r.budgetCents > 0,
    );
  }, [monthSummary]);

  const activeCategoryDetail = useMemo(
    () =>
      route.level === "category"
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
        ? groupTransactionsByDate(
            activeCategoryDetail.visibleTransactions,
            todayIso,
          )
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

  const scrollTop = useCallback(() => {
    scrollRef.current?.scrollTo({ y: 0, animated: !reducedMotion });
  }, [reducedMotion]);

  const goBack = useCallback(() => {
    void Haptics.selectionAsync().catch(() => undefined);
    if (route.level === "transaction") {
      if (route.returnTo === "month") {
        setRoute({ level: "month", monthKey: route.monthKey });
      } else {
        setRoute({
          level: "category",
          monthKey: route.monthKey,
          category: route.category,
        });
      }
      scrollTop();
    } else if (route.level === "category") {
      setRoute({ level: "month", monthKey: route.monthKey });
      scrollTop();
    } else if (route.level === "month") {
      setRoute({ level: "year" });
      scrollTop();
    } else {
      onClose();
    }
  }, [route, onClose, scrollTop]);

  useEffect(() => {
    backHandlerRef.current = goBack;
  }, [backHandlerRef, goBack]);

  function openMonth(monthKey: string) {
    void Haptics.selectionAsync().catch(() => undefined);
    setRoute({ level: "month", monthKey });
    scrollTop();
  }

  function openCategory(monthKey: string, category: string) {
    void Haptics.selectionAsync().catch(() => undefined);
    setRoute({ level: "category", monthKey, category });
    scrollTop();
  }

  const openTransaction = useCallback(
    (
      monthKey: string,
      category: string,
      tx: BudgetTransaction,
      returnTo: "category" | "month",
    ) => {
      void Haptics.selectionAsync().catch(() => undefined);
      setRoute({ level: "transaction", monthKey, category, txId: tx.id, returnTo });
      scrollTop();
    },
    [scrollTop],
  );

  const headerTitle =
    route.level === "year"
      ? goalProgress.name
      : route.level === "month"
        ? formatMonthLabel(route.monthKey)
        : route.level === "category"
          ? formatCategoryLabel(route.category)
          : "Transaction";

  const backTargetLabel =
    route.level === "year"
      ? "Close"
      : route.level === "month"
        ? String(year)
        : route.level === "category"
          ? formatMonthShortLabel(route.monthKey)
          : route.returnTo === "month"
            ? formatMonthShortLabel(route.monthKey)
            : formatCategoryLabel(route.category);

  const headerRightAction =
    route.level === "year"
      ? {
          label: "Edit",
          onPress: () => onOpenSettingsTarget({ sheet: "goal" }),
          accessibilityLabel: "Edit yearly savings goal in Settings",
        }
      : route.level === "month"
        ? {
            label: "Summary",
            onPress: () => onOpenMonthInSummary(route.monthKey),
            accessibilityLabel: `Open ${formatMonthLabel(route.monthKey)} in Summary`,
          }
        : undefined;

  function renderRecurringGroup(
    title: string,
    items: ReadonlyArray<RecurringItem>,
    emptyText: string,
    kind: "income" | "expense",
  ) {
    const subtotal = items.reduce((s, i) => s + i.amountCents, 0);
    const target: YearlySettingsTarget = { sheet: "recurring", tab: kind };
    return (
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {title}
          </Text>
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
              onPress={() => onOpenSettingsTarget(target)}
              style={({ pressed }) => [
                styles.emptyActionRow,
                pressed && styles.pressedRow,
              ]}
              accessibilityRole="button"
              accessibilityLabel={emptyText}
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
              const ownerLabel = owner
                ? (uniqueMemberLabels.get(owner.id) ?? owner.displayName)
                : "Personal";
              const isTogether = item.budgetScope === "together";
              const accent = isTogether
                ? TOGETHER_ACCENT
                : owner
                  ? getMemberSummaryColors(owner)
                  : null;
              const isLast = idx === items.length - 1;
              return (
                <Pressable
                  key={item.id}
                  onPress={() => onOpenSettingsTarget(target)}
                  style={({ pressed }) => [
                    styles.recRow,
                    !isLast && styles.rowDivider,
                    pressed && styles.pressedRow,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Manage ${item.name}, ${kind === "income" ? "plus" : "minus"} ${formatCents(item.amountCents, currency)} in Settings`}
                  accessibilityHint="Opens recurring income and bills in Settings"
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
                      {isTogether ? "Together" : ownerLabel}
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
    );
  }

  const categoryHeaderElement =
    route.level === "category" && activeCategoryDetail
      ? (() => {
          const vis = getCategoryVisual(
            activeCategoryDetail.category,
            categoryStyles,
          );
          const isCredit = activeCategoryDetail.totalCents < 0;
          return (
            <View style={styles.catListHeaderWrap}>
              <View style={styles.catSummaryCard}>
                <View style={styles.catSummaryTop}>
                  <View style={[styles.catIcon, { backgroundColor: vis.bg }]}>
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
                      : ` · ${currencySymbol}0 budget`}
                </Text>
                {activeCategoryDetail.byMember.length > 0 ? (
                  <View style={styles.splitPillRow}>
                    {activeCategoryDetail.byMember
                      .filter((m) => m.count > 0)
                      .map((m) => {
                        const pal = getMemberSummaryColors(m);
                        const label =
                          uniqueMemberLabels.get(m.memberId) ?? m.displayName;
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
                              {label}{" "}
                              {m.totalCents < 0
                                ? `+${formatCents(Math.abs(m.totalCents), currency)}`
                                : formatCents(m.totalCents, currency)}
                            </Text>
                          </View>
                        );
                      })}
                  </View>
                ) : null}
              </View>
            </View>
          );
        })()
      : null;

  return (
    <SafeAreaView style={styles.safe} accessibilityViewIsModal>
      <SheetHeader
        title={headerTitle}
        leftAction={{
          label: route.level === "year" ? "Close" : "Back",
          onPress: goBack,
          accessibilityLabel:
            route.level === "year" ? "Close" : `Back to ${backTargetLabel}`,
        }}
        rightAction={headerRightAction}
      />

      {route.level === "category" ? (
        <SectionList
          sections={activeCategoryDetail ? categoryDayGroups : []}
          keyExtractor={(item) => item.id}
          initialNumToRender={20}
          stickySectionHeadersEnabled={false}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.sectionListScroll}
          ListHeaderComponent={categoryHeaderElement ?? undefined}
          ListEmptyComponent={
            <View style={styles.card}>
              <View style={styles.emptyBox}>
                <Text style={styles.emptyBoxText}>
                  {activeCategoryDetail
                    ? `No transactions in this category for ${formatMonthLabel(route.monthKey)}.`
                    : "This category breakdown is no longer available."}
                </Text>
              </View>
            </View>
          }
          renderSectionHeader={({ section }) => (
            <View style={styles.dayHeader}>
              <Text style={styles.dayTitle}>{section.title}</Text>
              <Text style={styles.dayTotal}>
                {section.totalCents < 0
                  ? `+${formatCents(Math.abs(section.totalCents), currency)}`
                  : formatCents(section.totalCents, currency)}
              </Text>
            </View>
          )}
          renderItem={({ item, index, section }) => {
            const payer = memberLookup.get(item.memberId);
            return (
              <TransactionRow
                item={item}
                currencyCode={currency}
                categoryStyles={categoryStyles}
                payerName={
                  payer
                    ? (uniqueMemberLabels.get(payer.id) ?? payer.displayName)
                    : null
                }
                payerColor={payer ? getMemberSummaryColors(payer).color : null}
                showScopeBadge
                onSort={(t) =>
                  openTransaction(route.monthKey, route.category, t, "category")
                }
                onEdit={(t) =>
                  openTransaction(route.monthKey, route.category, t, "category")
                }
                grouped
                isFirst={index === 0}
                isLast={index === section.data.length - 1}
              />
            );
          }}
        />
      ) : (
        <ScrollView
          ref={scrollRef}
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
                    hitSlop={5}
                    style={({ pressed }) => [
                      styles.yearNavBtn,
                      olderYear === null && styles.disabled,
                      pressed && olderYear !== null && styles.pressedFade,
                    ]}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: olderYear === null }}
                    accessibilityLabel="Previous year"
                  >
                    <Ionicons name="chevron-back" size={18} color={COLORS.ink} />
                  </Pressable>
                  <Text style={styles.yearLabel}>{year}</Text>
                  <Pressable
                    onPress={() => newerYear !== null && setYear(newerYear)}
                    disabled={newerYear === null}
                    hitSlop={5}
                    style={({ pressed }) => [
                      styles.yearNavBtn,
                      newerYear === null && styles.disabled,
                      pressed && newerYear !== null && styles.pressedFade,
                    ]}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: newerYear === null }}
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
                  <Text style={styles.heroMetaLabel}>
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

                <View style={styles.heroBarWrap}>
                  <AnimatedBar
                    progress={goalProgress.barPercent / 100}
                    height={8}
                    borderRadius={4}
                    trackColor={COLORS.obsidianTrack}
                    fillColor={
                      goalProgress.isComplete
                        ? COLORS.obsidianSuccess
                        : COLORS.obsidianTint
                    }
                  />
                </View>

                <View style={styles.heroMetrics}>
                  <View style={styles.heroMetricCell}>
                    <Text style={styles.heroMetricLabel}>Income</Text>
                    <Text
                      style={[styles.heroMetricVal, styles.obsidianPos]}
                      numberOfLines={1}
                    >
                      +{formatCompact(yearTotals.income)}
                    </Text>
                  </View>
                  <View style={styles.heroMetricDiv} />
                  <View style={styles.heroMetricCell}>
                    <Text style={styles.heroMetricLabel}>Fixed</Text>
                    <Text style={styles.heroMetricVal} numberOfLines={1}>
                      −{formatCompact(yearTotals.recurring)}
                    </Text>
                  </View>
                  <View style={styles.heroMetricDiv} />
                  <View style={styles.heroMetricCell}>
                    <Text style={styles.heroMetricLabel}>Spending</Text>
                    <Text style={styles.heroMetricVal} numberOfLines={1}>
                      {yearTotals.variable < 0 ? "+" : "−"}
                      {formatCompact(Math.abs(yearTotals.variable))}
                    </Text>
                  </View>
                </View>
              </View>

              {goalProgress.needsIncomeSetup ? (
                <Pressable
                  onPress={onOpenSetupWizard}
                  style={({ pressed }) => [
                    styles.setupPrompt,
                    pressed && styles.pressedFade,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Add monthly income in guided setup"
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

              {/* Chronological scrollable monthly savings spark-bars (44pt pitch, dynamic zero baseline) */}
              {monthlyRowsAsc.length > 0 && maxBarAbs > 0 ? (
                <View style={styles.card}>
                  <View style={styles.chartHead}>
                    <Text style={styles.chartTitle} accessibilityRole="header">
                      Monthly Net Savings ({year})
                    </Text>
                    <Text style={styles.chartHint}>Tap a bar</Text>
                  </View>
                  <View style={styles.sparkBody}>
                    <View
                      style={styles.sparkScaleCol}
                      importantForAccessibility="no-hide-descendants"
                    >
                      <Text style={[styles.sparkScaleLabel, styles.positiveText]}>
                        +
                        {formatCompact(
                          hasNegativeMonth ? maxBarAbs : maxMonthNet,
                        )}
                      </Text>
                      {hasNegativeMonth ? (
                        <>
                          <Text style={styles.sparkScaleLabel}>
                            {currencySymbol}0
                          </Text>
                          <Text
                            style={[styles.sparkScaleLabel, styles.negativeText]}
                          >
                            −{formatCompact(maxBarAbs)}
                          </Text>
                        </>
                      ) : (
                        <Text style={styles.sparkScaleLabel}>
                          {currencySymbol}0
                        </Text>
                      )}
                    </View>

                    <View
                      style={styles.sparkViewport}
                      onLayout={(e) => {
                        const next = Math.floor(e.nativeEvent.layout.width);
                        if (next > 0 && next !== sparkViewportWidth) {
                          setSparkViewportWidth(next);
                        }
                      }}
                    >
                      <ScrollView
                        horizontal
                        scrollEnabled={sparkScrollable}
                        showsHorizontalScrollIndicator={false}
                        onScroll={handleSparkScroll}
                        scrollEventThrottle={16}
                        onContentSizeChange={(w) => setSparkContentWidth(w)}
                        contentContainerStyle={
                          sparkScrollable
                            ? styles.barChartRowScroll
                            : styles.barChartRowFit
                        }
                      >
                        {monthlyRowsAsc.map((row) => {
                          const scaleDenominator = hasNegativeMonth
                            ? maxBarAbs
                            : maxMonthNet;
                          const heightPct =
                            scaleDenominator > 0 && row.netSavingsCents !== 0
                              ? Math.max(
                                  10,
                                  Math.round(
                                    (Math.abs(row.netSavingsCents) /
                                      scaleDenominator) *
                                      100,
                                  ),
                                )
                              : 0;
                          const isPos = row.netSavingsCents > 0;
                          const isNeg = row.netSavingsCents < 0;
                          const isSparkSelected =
                            selectedSparkMonthKey === row.monthKey;
                          return (
                            <Pressable
                              key={row.monthKey}
                              onPress={() => {
                                void Haptics.selectionAsync().catch(
                                  () => undefined,
                                );
                                if (isSparkSelected) {
                                  openMonth(row.monthKey);
                                } else {
                                  setSelectedSparkMonthKey(row.monthKey);
                                }
                              }}
                              style={({ pressed }) => [
                                styles.barCol,
                                sparkScrollable
                                  ? styles.barColFixed
                                  : styles.barColFlex,
                                pressed && styles.pressedFade,
                              ]}
                              accessibilityRole="button"
                              accessibilityState={{ selected: isSparkSelected }}
                              accessibilityLabel={`${row.label} ${year}: ${formatSignedCents(row.netSavingsCents, currency)}`}
                              accessibilityHint={
                                isSparkSelected
                                  ? "Opens this month's full savings breakdown"
                                  : "Previews exact amount and percentage; tap again to open"
                              }
                            >
                              <View style={styles.barPlotTrack}>
                                {hasNegativeMonth ? (
                                  <>
                                    <View style={styles.barHalfPos}>
                                      {isPos ? (
                                        <View
                                          style={[
                                            styles.barFillPos,
                                            { height: `${heightPct}%` },
                                          ]}
                                        />
                                      ) : null}
                                    </View>
                                    <View style={styles.zeroBaselineLine} />
                                    <View style={styles.barHalfNeg}>
                                      {isNeg ? (
                                        <View
                                          style={[
                                            styles.barFillNeg,
                                            { height: `${heightPct}%` },
                                          ]}
                                        />
                                      ) : null}
                                    </View>
                                  </>
                                ) : (
                                  <>
                                    <View style={styles.barFullPos}>
                                      {isPos ? (
                                        <View
                                          style={[
                                            styles.barFillPos,
                                            { height: `${heightPct}%` },
                                          ]}
                                        />
                                      ) : null}
                                    </View>
                                    <View style={styles.zeroBaselineLine} />
                                  </>
                                )}
                              </View>
                              <Text
                                style={[
                                  styles.barLabel,
                                  isSparkSelected && styles.barLabelActive,
                                ]}
                                numberOfLines={1}
                              >
                                {row.shortLabel}
                              </Text>
                              {isSparkSelected ? (
                                <View style={styles.barLabelDot} />
                              ) : null}
                            </Pressable>
                          );
                        })}
                      </ScrollView>

                      {canSparkScrollLeft ? (
                        <View
                          pointerEvents="none"
                          importantForAccessibility="no-hide-descendants"
                          style={[styles.sparkEdgeCue, styles.sparkEdgeCueLeft]}
                        >
                          <Ionicons
                            name="chevron-back"
                            size={13}
                            color={COLORS.inkSecondary}
                          />
                        </View>
                      ) : null}
                      {canSparkScrollRight ? (
                        <View
                          pointerEvents="none"
                          importantForAccessibility="no-hide-descendants"
                          style={[
                            styles.sparkEdgeCue,
                            styles.sparkEdgeCueRight,
                          ]}
                        >
                          <Ionicons
                            name="chevron-forward"
                            size={13}
                            color={COLORS.inkSecondary}
                          />
                        </View>
                      ) : null}
                    </View>
                  </View>
                  {selectedSparkMonthKey ? (() => {
                    const row = monthlyRowsAsc.find(
                      (r) => r.monthKey === selectedSparkMonthKey,
                    );
                    if (!row) return null;
                    const goalPct =
                      goalProgress.targetCents > 0
                        ? Math.round(
                            (row.netSavingsCents / goalProgress.targetCents) *
                              100,
                          )
                        : null;
                    const ratePct =
                      row.totalIncomeCents > 0
                        ? Math.round(
                            (row.netSavingsCents / row.totalIncomeCents) * 100,
                          )
                        : null;
                    return (
                      <View
                        style={styles.sparkCallout}
                        accessibilityLiveRegion="polite"
                      >
                        <View style={styles.sparkCalloutLeft}>
                          <View
                            style={[
                              styles.dot,
                              {
                                backgroundColor:
                                  row.netSavingsCents < 0
                                    ? COLORS.dangerMark
                                    : COLORS.successMark,
                              },
                            ]}
                          />
                          <View style={styles.sparkCalloutCopy}>
                            <Text style={styles.sparkCalloutTitle} numberOfLines={1}>
                              {row.label} {year} ·{" "}
                              {formatSignedCents(row.netSavingsCents, currency)}
                            </Text>
                            <Text style={styles.sparkCalloutSub} numberOfLines={1}>
                              {[
                                goalPct !== null
                                  ? `${goalPct >= 0 ? "" : "−"}${Math.abs(goalPct)}% of yearly goal`
                                  : null,
                                ratePct !== null ? `${ratePct}% saved` : null,
                              ]
                                .filter(Boolean)
                                .join(" · ") ||
                                `${row.transactionCount} transaction${row.transactionCount === 1 ? "" : "s"}`}
                            </Text>
                          </View>
                        </View>
                        <Pressable
                          onPress={() => openMonth(row.monthKey)}
                          hitSlop={8}
                          style={({ pressed }) => [
                            styles.sparkCalloutBtn,
                            pressed && styles.pressedRow,
                          ]}
                          accessibilityRole="button"
                          accessibilityLabel={`Open ${row.label} ${year} breakdown`}
                        >
                          <Text style={styles.sparkCalloutBtnText}>Open</Text>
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

              <View style={styles.section}>
                <View style={styles.sectionHeader}>
                  <Text style={styles.sectionTitle} accessibilityRole="header">
                    By Month
                  </Text>
                  <Text style={styles.sectionHint}>Tap to inspect</Text>
                </View>
                <View style={styles.card}>
                  {monthlyRowsDesc.map((row, idx) => {
                    const isLast = idx === monthlyRowsDesc.length - 1;
                    const isPos = row.netSavingsCents > 0;
                    const isNeg = row.netSavingsCents < 0;
                    const outflowStr = `Out ${row.totalOutflowCents < 0 ? "+" : "−"}${formatCompact(Math.abs(row.totalOutflowCents))}`;
                    const countStr = `${row.transactionCount} ${row.transactionCount === 1 ? "entry" : "entries"}`;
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
                              ? `In +${formatCompact(row.totalIncomeCents)} · ${outflowStr} · ${countStr}`
                              : `${outflowStr} · ${countStr}`}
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
                              {formatCompact(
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

              <Text style={styles.infoNote}>{RECURRING_SETTINGS_NOTE}</Text>
            </>
          ) : null}

          {/* LEVEL 2: SINGLE MONTH BREAKDOWN */}
          {route.level === "month" ? (
            activeMonthRow && monthSummary ? (
              <>
                <View style={styles.heroCard}>
                  <Text style={styles.heroMetaLabel}>Joint net saved</Text>
                  <Text
                    style={[
                      styles.heroBigValue,
                      activeMonthRow.netSavingsCents > 0 && styles.obsidianPos,
                      activeMonthRow.netSavingsCents < 0 &&
                        styles.heroBigDeficit,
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
                        adjustsFontSizeToFit
                        minimumFontScale={0.75}
                      >
                        +{formatCents(activeMonthRow.totalIncomeCents, currency)}
                      </Text>
                    </View>
                    <View style={styles.heroMetricDiv} />
                    <View style={styles.heroMetricCell}>
                      <Text style={styles.heroMetricLabel}>Fixed</Text>
                      <Text
                        style={styles.heroMetricVal}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.75}
                      >
                        −
                        {formatCents(
                          activeMonthRow.recurringExpenseCents,
                          currency,
                        )}
                      </Text>
                    </View>
                    <View style={styles.heroMetricDiv} />
                    <View style={styles.heroMetricCell}>
                      <Text style={styles.heroMetricLabel}>Spending</Text>
                      <Text
                        style={styles.heroMetricVal}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.75}
                      >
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
                  "No recurring income set — tap to add in Settings",
                  "income",
                )}

                {monthExtraIncomeTxs.length > 0 ? (
                  <View style={styles.section}>
                    <View style={styles.sectionHeader}>
                      <Text
                        style={styles.sectionTitle}
                        accessibilityRole="header"
                      >
                        Additional Income
                      </Text>
                      <Text style={[styles.sectionTotal, styles.positiveText]}>
                        +{formatCents(activeMonthRow.extraIncomeCents, currency)}
                      </Text>
                    </View>
                    <View style={styles.card}>
                      {monthExtraIncomeTxs.map((tx, idx) => {
                        const owner = memberLookup.get(tx.memberId);
                        const ownerLabel = owner
                          ? (uniqueMemberLabels.get(owner.id) ??
                            owner.displayName)
                          : "Personal";
                        const isTogether = tx.budgetScope === "together";
                        const accent = isTogether
                          ? TOGETHER_ACCENT
                          : owner
                            ? getMemberSummaryColors(owner)
                            : null;
                        const isLast = idx === monthExtraIncomeTxs.length - 1;
                        const merchant = formatMerchantDisplayName(
                          tx.description,
                        );
                        const formattedDate = formatRecentTransactionTimestamp(
                          tx,
                          todayIso,
                        );
                        return (
                          <Pressable
                            key={tx.id}
                            onPress={() =>
                              openTransaction(
                                route.monthKey,
                                tx.categoryType || "INCOME",
                                tx,
                                "month",
                              )
                            }
                            style={({ pressed }) => [
                              styles.recRow,
                              !isLast && styles.rowDivider,
                              pressed && styles.pressedRow,
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel={`Inspect ${merchant}, plus ${formatCents(Math.abs(tx.amountCents), currency)}, ${formattedDate}`}
                            accessibilityHint="Opens income entry details"
                          >
                            <View
                              style={[
                                styles.dot,
                                {
                                  backgroundColor:
                                    accent?.color ?? COLORS.success,
                                },
                              ]}
                            />
                            <View style={styles.recMid}>
                              <Text style={styles.recName} numberOfLines={1}>
                                {merchant}
                              </Text>
                              <Text style={styles.recMeta} numberOfLines={1}>
                                {isTogether ? "Together" : ownerLabel} ·{" "}
                                {formattedDate}
                              </Text>
                            </View>
                            <Text style={[styles.recAmt, styles.positiveText]}>
                              +{formatCents(Math.abs(tx.amountCents), currency)}
                            </Text>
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
                ) : null}

                {renderRecurringGroup(
                  "Fixed Monthly Bills",
                  activeExpenseItems,
                  "No fixed monthly bills set — tap to add in Settings",
                  "expense",
                )}

                <View style={styles.section}>
                  <View style={styles.sectionHeader}>
                    <Text style={styles.sectionTitle} accessibilityRole="header">
                      Logged Spending
                    </Text>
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
                          No logged spending in {formatMonthLabel(route.monthKey)}
                          .
                        </Text>
                      </View>
                    ) : (
                      orderedMonthCategories.map((row, idx) => {
                        const vis = getCategoryVisual(
                          row.category,
                          categoryStyles,
                        );
                        const isLast = idx === orderedMonthCategories.length - 1;
                        const isCredit = row.totalCents < 0;
                        const barPct = row.isOverBudget
                          ? 100
                          : row.budgetPercent !== null
                            ? Math.min(row.budgetPercent, 100)
                            : row.percent;
                        const barColor = row.isOverBudget
                          ? COLORS.dangerMark
                          : row.budgetPercent !== null &&
                              row.budgetPercent >= 85
                            ? COLORS.warning
                            : vis.color;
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
                              <AnimatedBar
                                progress={
                                  barPct > 0 ? Math.max(barPct, 3) / 100 : 0
                                }
                                height={6}
                                borderRadius={3}
                                trackColor={COLORS.surfaceSubtle}
                                fillColor={barColor}
                              />
                              <View style={styles.catFootLine}>
                                <Text
                                  style={styles.catFootMuted}
                                  numberOfLines={1}
                                >
                                  {row.byMember
                                    .filter((m) => m.totalCents !== 0)
                                    .map((m) => {
                                      const label =
                                        uniqueMemberLabels.get(m.memberId) ??
                                        m.displayName;
                                      const amt =
                                        m.totalCents < 0
                                          ? `+${formatCompact(Math.abs(m.totalCents))}`
                                          : formatCompact(m.totalCents);
                                      return `${label} ${amt}`;
                                    })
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
                                    of {formatCompact(row.budgetCents)}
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

                {route.monthKey !==
                `${String(currentYear).padStart(4, "0")}-${String(currentMonthNum).padStart(2, "0")}` ? (
                  <Text style={styles.infoNote}>{RECURRING_SETTINGS_NOTE}</Text>
                ) : null}
              </>
            ) : (
              <View style={styles.card}>
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyBoxText}>
                    This month breakdown is no longer available.
                  </Text>
                </View>
              </View>
            )
          ) : null}

          {/* LEVEL 4: TRANSACTION DETAIL READOUT */}
          {route.level === "transaction" ? (
            activeTx ? (
              (() => {
                const isCredit = activeTx.amountCents < 0;
                const isIncome = isIncomeTransaction(activeTx);
                const vis = getCategoryVisual(
                  activeTx.categoryType,
                  categoryStyles,
                );
                const payer = memberLookup.get(activeTx.memberId);
                const editable = canEditTransaction(activeTx, activeMember?.id);
                const isTogether = activeTx.budgetScope === "together";
                const rows: Array<{ label: string; value: string }> = [
                  {
                    label: "Type",
                    value: isIncome
                      ? "Additional Income"
                      : isCredit
                        ? "Credit / Refund"
                        : "Expense",
                  },
                  { label: "Category", value: vis.label },
                  {
                    label: "Budget",
                    value: isTogether
                      ? "Together (Shared)"
                      : `${payer?.displayName ?? "Personal"} (Personal)`,
                  },
                  {
                    label: isIncome ? "Logged by" : "Paid by",
                    value: payer?.displayName ?? "Household member",
                  },
                  {
                    label: "Date",
                    value: formatRecentTransactionTimestamp(activeTx, todayIso),
                  },
                  {
                    label: "Source",
                    value:
                      activeTx.source === "apple_pay_shortcut"
                        ? activeTx.cardLabel
                          ? `Apple Pay (${activeTx.cardLabel})`
                          : "Apple Pay"
                        : activeTx.source === "bank_statement"
                          ? activeTx.cardLabel
                            ? `Bank statement (${activeTx.cardLabel})`
                            : "Bank statement"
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
                        style={({ pressed }) => [
                          styles.editFullBtn,
                          pressed && styles.pressedFade,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel="Edit or delete transaction"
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
                        Personal entry logged by{" "}
                        {payer?.displayName ??
                          (members.length > 2
                            ? "one of your household members"
                            : "your partner")}{" "}
                        (view only).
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
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  pressedFade: {
    opacity: 0.65,
  },
  scroll: {
    padding: SPACING.lg,
    gap: SPACING.md,
    paddingBottom: 40,
    maxWidth: LAYOUT.pageMaxWidth,
    width: "100%",
    alignSelf: "center",
  },
  sectionListScroll: {
    padding: SPACING.lg,
    paddingBottom: 40,
    maxWidth: LAYOUT.pageMaxWidth,
    width: "100%",
    alignSelf: "center",
  },
  catListHeaderWrap: {
    marginBottom: SPACING.xs,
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
    ...SHADOWS.pill,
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
    borderRadius: RADIUS.hero,
    borderWidth: 1,
    borderColor: COLORS.obsidianRim,
    borderTopColor: COLORS.obsidianRimTop,
    padding: SPACING.lg,
    gap: 8,
    ...SHADOWS.obsidian,
  },
  heroTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  heroMetaLabel: {
    fontSize: 13,
    fontWeight: "500",
    color: COLORS.obsidianInkSecondary,
  },
  heroPctBadge: {
    fontSize: 13,
    fontWeight: "700",
    color: COLORS.obsidianInk,
    backgroundColor: COLORS.obsidianPillTrack,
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
    fontWeight: "700",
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
    fontVariant: ["tabular-nums"],
  },
  heroBarWrap: {
    marginTop: 4,
  },
  heroMetrics: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 10,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.obsidianDivider,
  },
  heroMetricCell: {
    flex: 1,
    gap: 2,
  },
  heroMetricDiv: {
    width: StyleSheet.hairlineWidth,
    height: 26,
    backgroundColor: COLORS.obsidianDivider,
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
    borderWidth: 1,
    borderColor: COLORS.primaryBorder,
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
    paddingBottom: 8,
  },
  chartTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  chartHint: {
    fontSize: 12,
    color: COLORS.inkMuted,
  },
  sparkBody: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingLeft: 12,
    paddingRight: 10,
    paddingTop: 4,
    paddingBottom: 14,
    gap: 6,
  },
  sparkScaleCol: {
    height: SPARK_PLOT_HEIGHT,
    justifyContent: "space-between",
    alignItems: "flex-end",
    paddingRight: 2,
    flexShrink: 0,
  },
  sparkScaleLabel: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  sparkViewport: {
    flex: 1,
    minWidth: 0,
    position: "relative",
  },
  barChartRowScroll: {
    flexDirection: "row",
    alignItems: "flex-start",
  },
  barChartRowFit: {
    flexDirection: "row",
    alignItems: "flex-start",
    width: "100%",
  },
  barCol: {
    alignItems: "center",
    gap: 6,
  },
  barColFixed: {
    width: SPARK_COL_WIDTH,
  },
  barColFlex: {
    flex: 1,
    minWidth: SPARK_COL_WIDTH,
  },
  barPlotTrack: {
    height: SPARK_PLOT_HEIGHT,
    width: "100%",
  },
  barFullPos: {
    flex: 1,
    width: "100%",
    justifyContent: "flex-end",
    alignItems: "center",
  },
  barHalfPos: {
    flex: 1,
    width: "100%",
    justifyContent: "flex-end",
    alignItems: "center",
  },
  barHalfNeg: {
    flex: 1,
    width: "100%",
    justifyContent: "flex-start",
    alignItems: "center",
  },
  zeroBaselineLine: {
    height: StyleSheet.hairlineWidth,
    width: "100%",
    backgroundColor: COLORS.separator,
  },
  barFillPos: {
    width: 18,
    backgroundColor: COLORS.successMark,
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
  },
  barFillNeg: {
    width: 18,
    backgroundColor: COLORS.dangerMark,
    borderBottomLeftRadius: 4,
    borderBottomRightRadius: 4,
  },
  barLabel: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.inkMuted,
  },
  barLabelActive: {
    color: COLORS.ink,
    fontWeight: "700",
  },
  barLabelDot: {
    width: 12,
    height: 2.5,
    borderRadius: 1.25,
    backgroundColor: COLORS.ink,
    marginTop: -2,
  },
  sparkCallout: {
    marginTop: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  sparkCalloutLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  sparkCalloutCopy: {
    flex: 1,
    minWidth: 0,
  },
  sparkCalloutTitle: {
    fontSize: 12.5,
    fontWeight: "700",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  sparkCalloutSub: {
    fontSize: 11.5,
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
    marginTop: 1,
  },
  sparkCalloutBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    flexShrink: 0,
  },
  sparkCalloutBtnText: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  sparkEdgeCue: {
    position: "absolute",
    top: Math.round(SPARK_PLOT_HEIGHT / 2) - 11,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: COLORS.scrollEdgeLight,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.border,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 4,
  },
  sparkEdgeCueLeft: {
    left: 0,
  },
  sparkEdgeCueRight: {
    right: 0,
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
    minHeight: 44,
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
    minHeight: 44,
  },
  dot: { width: 8, height: 8, borderRadius: 4, flexShrink: 0 },
  recMid: { flex: 1, gap: 1 },
  recName: { fontSize: 14.5, fontWeight: "600", color: COLORS.ink },
  recMeta: {
    fontSize: 12,
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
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
    minHeight: 44,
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
    minHeight: 44,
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
  catCount: {
    fontSize: 12,
    fontWeight: "500",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  catAmt: {
    fontSize: 14.5,
    fontWeight: "700",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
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
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.7,
    fontVariant: ["tabular-nums"],
    marginTop: 2,
  },
  catSummarySub: {
    fontSize: 13,
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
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
  dayHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 4,
    paddingTop: SPACING.md,
    paddingBottom: 6,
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
    fontWeight: "700",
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
    fontVariant: ["tabular-nums"],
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
