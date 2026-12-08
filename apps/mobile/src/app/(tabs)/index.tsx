import { Ionicons } from "@expo/vector-icons";
import { formatCents, type BudgetTransaction } from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { MonthStrip } from "../../components/MonthStrip";
import { QuickTriageCard } from "../../components/QuickTriageCard";
import {
  TransactionEditorModal,
  type EditorMode,
} from "../../components/TransactionEditorModal";
import { TransactionRow } from "../../components/TransactionRow";
import { useBudget } from "../../context/BudgetContext";
import { formatCategoryLabel, getCategoryVisual } from "../../lib/categories";
import { getCurrentMonthKey, getLocalTodayIso } from "../../lib/id";
import { computeMonthlySummary, formatMonthLabel } from "../../lib/summary";
import {
  filterMemberTransactions,
  getMemberAvailableMonths,
  getMemberMonthTabLabel,
  groupTransactionsByDate,
  type DateTransactionSection,
} from "../../lib/transactions";
import { COLORS, RADIUS, SHADOWS, SPACING } from "../../theme";

export default function HomeScreen() {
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
    myTransactions,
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
    simulateApplePayTap,
  } = useBudget();

  const todayIso = getLocalTodayIso();
  const currentMonth = getCurrentMonthKey();
  const months = useMemo(
    () =>
      getMemberAvailableMonths(
        myTransactions,
        activeMember?.id ?? null,
        currentMonth,
      ),
    [myTransactions, activeMember?.id, currentMonth],
  );

  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonth);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [query, setQuery] = useState("");
  const [editorVisible, setEditorVisible] = useState(false);
  const [editorMode, setEditorMode] = useState<EditorMode>("approve");
  const [selectedTx, setSelectedTx] = useState<BudgetTransaction | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "err" } | null>(
    null,
  );
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setEditorVisible(false);
    setSelectedTx(null);
  }, [activeMember?.id]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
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

  const targetTabLabel = useMemo(
    () =>
      getMemberMonthTabLabel(
        household.sheetConfig,
        effectiveMonth,
        activeMember?.sheetCode,
      ),
    [household.sheetConfig, effectiveMonth, activeMember?.sheetCode],
  );

  // Pending unsorted items across ALL months (so month rollovers never hide taps).
  const pendingItems = useMemo(
    () => myTransactions.filter((t) => t.status === "inbox"),
    [myTransactions],
  );

  const loggedView = useMemo(
    () =>
      filterMemberTransactions(myTransactions, {
        memberId: activeMember?.id ?? null,
        monthKey: effectiveMonth,
        statusFilter: "logged",
        category: selectedCategory,
        query,
      }),
    [myTransactions, activeMember?.id, effectiveMonth, selectedCategory, query],
  );

  const daySections = useMemo(
    () => groupTransactionsByDate(loggedView.logged, todayIso),
    [loggedView.logged, todayIso],
  );

  const myMonthSummary = useMemo(
    () =>
      computeMonthlySummary(myTransactions, members, effectiveMonth, {
        categories: household.categories,
        memberId: activeMember?.id ?? null,
      }),
    [myTransactions, members, effectiveMonth, household.categories, activeMember?.id],
  );

  const hasActiveFilters =
    query.trim().length > 0 || selectedCategory !== "All";
  const hasBudget = myMonthSummary.totalBudgetCents > 0;
  const isOverBudget = hasBudget && myMonthSummary.leftToSpendCents < 0;
  const budgetPct = hasBudget
    ? Math.max(
        0,
        Math.round(
          (myMonthSummary.totalCents / myMonthSummary.totalBudgetCents) * 100,
        ),
      )
    : 0;
  const budgetFillColor = isOverBudget
    ? COLORS.heroNegative
    : budgetPct >= 85
      ? "#FBBF24"
      : COLORS.primaryBright;

  function openSort(tx: BudgetTransaction) {
    setSelectedTx(tx);
    setEditorMode("approve");
    setEditorVisible(true);
  }

  function openEdit(tx: BudgetTransaction) {
    setSelectedTx(tx);
    setEditorMode("edit");
    setEditorVisible(true);
  }

  function openQuickAdd() {
    setSelectedTx(null);
    setEditorMode("create");
    setEditorVisible(true);
  }

  function resetFilters() {
    setQuery("");
    setSelectedCategory("All");
  }

  async function handleQuickApprove(tx: BudgetTransaction, category: string) {
    await approveInbox(tx, {
      txDate: tx.txDate,
      description: tx.description,
      categoryType: category,
      amountCents: tx.amountCents,
    });
    await Haptics.notificationAsync(
      Haptics.NotificationFeedbackType.Success,
    ).catch(() => undefined);
    const tab = getMemberMonthTabLabel(
      household.sheetConfig,
      tx.txDate.slice(0, 7),
      activeMember?.sheetCode,
    );
    showToast(`Logged to ${formatCategoryLabel(category)} · ${tab}`);
  }

  async function handleQuickDismiss(tx: BudgetTransaction) {
    await dismissInbox(tx);
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
      () => undefined,
    );
    showToast(`Ignored "${tx.description}"`);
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
          ? `Sheets synced · ${res.inserted + res.restored} imported, ${res.months.length} month(s)`
          : `Sheets up to date · ${res.tabsScanned} tab(s) checked`,
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Could not pull from Google Sheets.",
        "err",
      );
    }
  }

  async function handleSimulateTap() {
    if (!simulateApplePayTap) return;
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
      () => undefined,
    );
    await simulateApplePayTap();
  }

  const avatarInitial = (activeMember?.displayName ?? "B")
    .slice(0, 1)
    .toUpperCase();

  const headerContent = (
    <View style={styles.feedHeader}>
      {conflictNotice ? (
        <Pressable
          onPress={clearConflictNotice}
          style={styles.conflictBanner}
          accessibilityRole="button"
        >
          <Ionicons name="alert-circle" size={17} color={COLORS.warning} />
          <Text style={styles.conflictText}>{conflictNotice}</Text>
          <Ionicons name="close" size={16} color={COLORS.warning} />
        </Pressable>
      ) : null}

      {queuedMutations.length > 0 ? (
        <View style={styles.queueBanner}>
          <Ionicons name="cloud-offline-outline" size={15} color={COLORS.info} />
          <Text style={styles.queueText}>
            {queuedMutations.length} offline edit
            {queuedMutations.length === 1 ? "" : "s"} queued — pull to sync
          </Text>
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorBanner} accessibilityRole="alert">
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      {/* STEP 1: Classify Pending Transactions First */}
      {pendingItems.length > 0 ? (
        <QuickTriageCard
          pendingItems={pendingItems}
          categories={household.categories}
          currencyCode={household.currencyCode}
          todayIso={todayIso}
          onQuickApprove={handleQuickApprove}
          onDismiss={handleQuickDismiss}
          onEditDetails={openSort}
        />
      ) : (
        <View style={styles.caughtUpBar}>
          <View style={styles.caughtUpLeft}>
            <Ionicons
              name="checkmark-circle"
              size={18}
              color={COLORS.success}
            />
            <Text style={styles.caughtUpText}>
              All caught up · No pending taps
            </Text>
          </View>
          {simulateApplePayTap ? (
            <Pressable
              onPress={() => void handleSimulateTap()}
              hitSlop={8}
              style={styles.simMiniBtn}
              accessibilityRole="button"
            >
              <Text style={styles.simMiniText}>+ Test tap</Text>
            </Pressable>
          ) : null}
        </View>
      )}

      {/* STEP 2: Monthly Spend & Budget At-a-Glance -> Summary */}
      <View style={styles.heroCard}>
        <View style={styles.heroTop}>
          <Text style={styles.heroEyebrow}>
            {formatMonthLabel(effectiveMonth)} · Your Spend
          </Text>
          <View style={styles.tabTag}>
            <Text style={styles.tabTagText}>{targetTabLabel}</Text>
          </View>
        </View>

        <Text style={styles.heroAmount}>
          {formatCents(myMonthSummary.totalCents, household.currencyCode)}
        </Text>

        <Text style={styles.heroSub}>
          {myMonthSummary.transactionCount} logged
          {myMonthSummary.refundTotalCents < 0
            ? ` · incl. ${formatCents(Math.abs(myMonthSummary.refundTotalCents), household.currencyCode)} refunds`
            : ""}
          {pendingItems.length > 0
            ? ` · ${pendingItems.length} pending above`
            : ""}
        </Text>

        {hasBudget ? (
          <View style={styles.heroBudgetBlock}>
            <View style={styles.heroTrack}>
              <View
                style={[
                  styles.heroFill,
                  {
                    width: `${Math.min(
                      Math.max(budgetPct, myMonthSummary.totalCents > 0 ? 2 : 0),
                      100,
                    )}%`,
                    backgroundColor: budgetFillColor,
                  },
                ]}
              />
            </View>
            <View style={styles.heroBudgetRow}>
              <Text style={styles.heroBudgetMuted}>
                {budgetPct}% of{" "}
                {formatCents(
                  myMonthSummary.totalBudgetCents,
                  household.currencyCode,
                )}{" "}
                budget
              </Text>
              <Text
                style={[
                  styles.heroBudgetRight,
                  isOverBudget ? styles.heroOver : styles.heroUnder,
                ]}
              >
                {isOverBudget
                  ? `Over ${formatCents(Math.abs(myMonthSummary.leftToSpendCents), household.currencyCode)}`
                  : `${formatCents(myMonthSummary.leftToSpendCents, household.currencyCode)} left`}
              </Text>
            </View>
          </View>
        ) : null}

        <Pressable
          onPress={() =>
            router.push({
              pathname: "/(tabs)/summary",
              params: { month: effectiveMonth },
            })
          }
          style={({ pressed }) => [
            styles.heroAction,
            pressed && styles.heroActionPressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Open full monthly summary and trends"
        >
          <Text style={styles.heroActionText}>
            View household summary &amp; trends
          </Text>
          <Ionicons name="arrow-forward" size={15} color={COLORS.white} />
        </Pressable>
      </View>

      {simulateApplePayTap && pendingItems.length > 0 ? (
        <Pressable
          onPress={() => void handleSimulateTap()}
          style={styles.simPill}
          accessibilityRole="button"
        >
          <Ionicons name="wallet-outline" size={15} color={COLORS.primaryText} />
          <Text style={styles.simPillText}>Simulate Apple Pay NFC Tap</Text>
          <Ionicons name="add-circle-outline" size={15} color={COLORS.primaryText} />
        </Pressable>
      ) : null}

      {/* STEP 3: 1-Tap Historical Month Switcher */}
      <View style={styles.monthStripWrap}>
        <MonthStrip
          months={months}
          selectedMonth={effectiveMonth}
          onSelect={setSelectedMonth}
          horizontalPadding={0}
        />
      </View>

      {/* STEP 4: Activity Header + Collapsible Search/Category Filters */}
      <View style={styles.activityHead}>
        <Text style={styles.activityTitle}>
          Activity · {loggedView.logged.length}
        </Text>
        <View style={styles.activityActions}>
          {hasActiveFilters ? (
            <Pressable
              onPress={resetFilters}
              style={styles.clearFilterBtn}
              accessibilityRole="button"
            >
              <Text style={styles.clearFilterText}>Reset</Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => setFiltersOpen((prev) => !prev)}
            style={[
              styles.filterToggle,
              (filtersOpen || hasActiveFilters) && styles.filterToggleActive,
            ]}
            accessibilityRole="button"
            aria-pressed={filtersOpen}
            accessibilityLabel="Toggle search and category filters"
          >
            <Ionicons
              name={filtersOpen ? "close" : "options-outline"}
              size={14}
              color={
                filtersOpen || hasActiveFilters
                  ? COLORS.primaryText
                  : COLORS.inkSecondary
              }
            />
            <Text
              style={[
                styles.filterToggleText,
                (filtersOpen || hasActiveFilters) &&
                  styles.filterToggleTextActive,
              ]}
            >
              {filtersOpen ? "Done" : hasActiveFilters ? "Filtered" : "Filter"}
            </Text>
          </Pressable>
        </View>
      </View>

      {filtersOpen || hasActiveFilters ? (
        <View style={styles.filterPanel}>
          <View style={styles.searchWrap}>
            <Ionicons name="search-outline" size={17} color={COLORS.inkMuted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search merchant or category…"
              placeholderTextColor={COLORS.inkSubtle}
              style={styles.searchInput}
              accessibilityLabel="Search transactions"
            />
            {query.length > 0 ? (
              <Pressable
                onPress={() => setQuery("")}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Clear search"
              >
                <Ionicons
                  name="close-circle"
                  size={17}
                  color={COLORS.inkMuted}
                />
              </Pressable>
            ) : null}
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipsRow}
          >
            {["All", ...household.categories].map((cat) => {
              const active = selectedCategory === cat;
              const vis = cat === "All" ? null : getCategoryVisual(cat);
              return (
                <Pressable
                  key={cat}
                  onPress={() => setSelectedCategory(cat)}
                  style={[
                    styles.chip,
                    active && {
                      backgroundColor: vis ? vis.bg : COLORS.primarySoft,
                      borderColor: vis ? vis.color : COLORS.primary,
                    },
                  ]}
                  accessibilityRole="button"
                  aria-pressed={active}
                  accessibilityState={{ selected: active }}
                >
                  {vis ? (
                    <Ionicons
                      name={vis.icon}
                      size={13}
                      color={active ? vis.color : COLORS.inkMuted}
                    />
                  ) : null}
                  <Text
                    style={[
                      styles.chipText,
                      active && {
                        color: vis ? vis.color : COLORS.primaryText,
                        fontWeight: "700",
                      },
                    ]}
                  >
                    {vis ? vis.label : "All"}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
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
          <View style={styles.identityText}>
            <Text style={styles.eyebrow} numberOfLines={1}>
              {household.name}
              {mode === "demo" ? " · Demo" : ""}
            </Text>
            <Text style={styles.title} numberOfLines={1}>
              {activeMember?.displayName ?? "Overview"}
            </Text>
          </View>
        </View>

        <View style={styles.headerActions}>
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
                size={19}
                color={COLORS.ink}
              />
            )}
          </Pressable>
          <Pressable
            onPress={openQuickAdd}
            style={({ pressed }) => [
              styles.addBtn,
              pressed && styles.addBtnPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Add transaction"
          >
            <Ionicons name="add" size={18} color={COLORS.white} />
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
            size={15}
            color={toast.tone === "err" ? COLORS.danger : COLORS.primary}
          />
          <Text
            style={[
              styles.toastText,
              toast.tone === "err" ? styles.toastTextErr : styles.toastTextOk,
            ]}
            numberOfLines={2}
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
        <SectionList<BudgetTransaction, DateTransactionSection>
          sections={daySections}
          keyExtractor={(item) => item.id}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={styles.listContent}
          ListHeaderComponent={headerContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void refresh()}
              tintColor={COLORS.primary}
            />
          }
          renderSectionHeader={({ section }) => (
            <View style={styles.dayHeader}>
              <Text style={styles.dayTitle}>{section.title}</Text>
              <Text
                style={[
                  styles.dayTotal,
                  section.totalCents < 0 && styles.dayTotalRefund,
                ]}
              >
                {section.totalCents < 0
                  ? `+${formatCents(Math.abs(section.totalCents), household.currencyCode)}`
                  : formatCents(section.totalCents, household.currencyCode)}
              </Text>
            </View>
          )}
          renderItem={({ item, index, section }) => (
            <TransactionRow
              item={item}
              currencyCode={household.currencyCode}
              onSort={openSort}
              onEdit={openEdit}
              onRetrySync={(id) => void retrySync(id)}
              grouped
              isFirst={index === 0}
              isLast={index === section.data.length - 1}
            />
          )}
          ListEmptyComponent={
            <View style={styles.emptyCard}>
              <View style={styles.emptyIcon}>
                <Ionicons
                  name={
                    hasActiveFilters
                      ? "search-outline"
                      : "document-text-outline"
                  }
                  size={24}
                  color={COLORS.primary}
                />
              </View>
              <Text style={styles.emptyTitle}>
                {hasActiveFilters
                  ? "No matching entries"
                  : `No entries in ${formatMonthLabel(effectiveMonth)}`}
              </Text>
              <Text style={styles.emptyBody}>
                {hasActiveFilters
                  ? "Try clearing your search or choosing another category."
                  : `Classify pending taps above, add an entry, or pull past months directly from Google Sheets.`}
              </Text>
              {hasActiveFilters ? (
                <Pressable
                  onPress={resetFilters}
                  style={styles.emptyBtn}
                  accessibilityRole="button"
                >
                  <Text style={styles.emptyBtnText}>Reset filters</Text>
                </Pressable>
              ) : (
                <Pressable
                  onPress={() => void handlePullSheets()}
                  disabled={pullingSheets}
                  style={styles.emptyBtn}
                  accessibilityRole="button"
                >
                  <Ionicons
                    name="cloud-download-outline"
                    size={15}
                    color={COLORS.primaryText}
                  />
                  <Text style={styles.emptyBtnText}>
                    {pullingSheets
                      ? "Pulling from Sheets…"
                      : "Pull from Google Sheets"}
                  </Text>
                </Pressable>
              )}
            </View>
          }
        />
      )}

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
            showToast(
              `Logged to ${formatCategoryLabel(values.categoryType)}`,
            );
          } else if (editorMode === "edit" && selectedTx) {
            await editLogged(selectedTx, values);
            showToast("Updated & queued Sheet sync");
          } else {
            await createManual(values);
            showToast("Expense logged & syncing");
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
          showToast("Deleted & queued Sheet clear");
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
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.md,
    gap: SPACING.md,
    maxWidth: 680,
    width: "100%",
    alignSelf: "center",
  },
  identity: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
    flex: 1,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    color: COLORS.white,
    fontSize: 17,
    fontWeight: "800",
  },
  identityText: {
    flex: 1,
    gap: 1,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.inkMuted,
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  title: {
    fontSize: 22,
    fontWeight: "800",
    color: COLORS.ink,
    letterSpacing: -0.4,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: "center",
    justifyContent: "center",
    ...SHADOWS.pill,
  },
  iconBtnPressed: {
    backgroundColor: COLORS.surfaceSubtle,
  },
  addBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.primary,
    paddingHorizontal: 14,
    height: 38,
    borderRadius: RADIUS.pill,
    gap: 4,
    ...SHADOWS.pill,
  },
  addBtnPressed: {
    opacity: 0.88,
  },
  addBtnText: {
    color: COLORS.white,
    fontSize: 14,
    fontWeight: "700",
  },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
    maxWidth: 648,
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
  },
  toastText: {
    flex: 1,
    fontSize: 12,
    fontWeight: "700",
  },
  toastTextOk: { color: COLORS.primaryText },
  toastTextErr: { color: COLORS.danger },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  listContent: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: 40,
    maxWidth: 680,
    width: "100%",
    alignSelf: "center",
  },
  feedHeader: {
    gap: SPACING.md,
    paddingBottom: SPACING.xs,
  },
  conflictBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    backgroundColor: COLORS.warningSoft,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
  },
  conflictText: {
    flex: 1,
    color: COLORS.warning,
    fontSize: 13,
    fontWeight: "600",
  },
  queueBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    backgroundColor: COLORS.infoSoft,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.md,
  },
  queueText: {
    color: COLORS.info,
    fontSize: 12,
    fontWeight: "600",
  },
  errorBanner: {
    backgroundColor: COLORS.dangerSoft,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
  },
  errorText: {
    color: COLORS.danger,
    fontSize: 13,
    fontWeight: "600",
  },
  caughtUpBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: SPACING.sm,
  },
  caughtUpLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
  },
  caughtUpText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  simMiniBtn: {
    backgroundColor: COLORS.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  simMiniText: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.primaryText,
  },
  heroCard: {
    backgroundColor: COLORS.heroBg,
    borderRadius: RADIUS.xl,
    padding: SPACING.xl,
    gap: 6,
    ...SHADOWS.elevated,
  },
  heroTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  heroEyebrow: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.heroMuted,
    flex: 1,
  },
  tabTag: {
    backgroundColor: COLORS.heroSurface,
    borderWidth: 1,
    borderColor: COLORS.heroBorder,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  tabTagText: {
    fontSize: 10,
    fontWeight: "700",
    color: COLORS.heroSub,
    letterSpacing: 0.3,
  },
  heroAmount: {
    fontSize: 36,
    fontWeight: "800",
    color: COLORS.white,
    letterSpacing: -0.8,
    fontVariant: ["tabular-nums"],
    marginTop: 2,
  },
  heroSub: {
    fontSize: 13,
    color: COLORS.heroSub,
  },
  heroBudgetBlock: {
    marginTop: SPACING.sm,
    gap: 7,
  },
  heroTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: COLORS.heroSurface,
    overflow: "hidden",
  },
  heroFill: {
    height: 6,
    borderRadius: 3,
  },
  heroBudgetRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  heroBudgetMuted: {
    fontSize: 12,
    color: COLORS.heroMuted,
    fontVariant: ["tabular-nums"],
  },
  heroBudgetRight: {
    fontSize: 12,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  heroUnder: { color: COLORS.heroPositive },
  heroOver: { color: COLORS.heroNegative },
  heroAction: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: SPACING.md,
    paddingTop: SPACING.md,
    borderTopWidth: 1,
    borderTopColor: COLORS.heroBorder,
  },
  heroActionPressed: {
    opacity: 0.75,
  },
  heroActionText: {
    fontSize: 13,
    fontWeight: "700",
    color: COLORS.white,
  },
  simPill: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    backgroundColor: COLORS.primarySoft,
    paddingVertical: 9,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.pill,
    alignSelf: "center",
  },
  simPillText: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.primaryText,
  },
  monthStripWrap: {
    marginTop: 2,
  },
  activityHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: SPACING.xs,
  },
  activityTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: COLORS.ink,
    letterSpacing: -0.2,
  },
  activityActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  clearFilterBtn: {
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  clearFilterText: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.primary,
  },
  filterToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  filterToggleActive: {
    backgroundColor: COLORS.primarySoft,
    borderColor: COLORS.primaryBorder,
  },
  filterToggleText: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  filterToggleTextActive: {
    color: COLORS.primaryText,
    fontWeight: "700",
  },
  filterPanel: {
    gap: SPACING.sm,
  },
  searchWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    minHeight: 42,
  },
  searchInput: { flex: 1, fontSize: 15, color: COLORS.ink },
  chipsRow: { gap: SPACING.sm, paddingVertical: 2 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  chipText: { fontSize: 12, fontWeight: "600", color: COLORS.inkSecondary },
  dayHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: SPACING.md,
    paddingBottom: 6,
    paddingHorizontal: 4,
  },
  dayTitle: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.inkMuted,
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  dayTotal: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
  dayTotalRefund: {
    color: COLORS.success,
  },
  emptyCard: {
    alignItems: "center",
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingVertical: 36,
    paddingHorizontal: SPACING.xl,
    marginTop: SPACING.sm,
    gap: SPACING.sm,
    ...SHADOWS.card,
  },
  emptyIcon: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: COLORS.primarySoft,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: COLORS.ink,
    textAlign: "center",
  },
  emptyBody: {
    fontSize: 13,
    color: COLORS.inkMuted,
    textAlign: "center",
    lineHeight: 19,
  },
  emptyBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: SPACING.xs,
    backgroundColor: COLORS.primarySoft,
    borderWidth: 1,
    borderColor: COLORS.primaryBorder,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: RADIUS.pill,
  },
  emptyBtnText: {
    color: COLORS.primaryText,
    fontSize: 13,
    fontWeight: "700",
  },
});
