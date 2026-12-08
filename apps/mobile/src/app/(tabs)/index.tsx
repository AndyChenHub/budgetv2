import { Ionicons } from "@expo/vector-icons";
import { formatCents, type BudgetTransaction } from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useState } from "react";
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
import { SyncBadge } from "../../components/SyncBadge";
import {
  TransactionEditorModal,
  type EditorMode,
} from "../../components/TransactionEditorModal";
import { useBudget } from "../../context/BudgetContext";
import { getCurrentMonthKey } from "../../lib/id";
import { formatMonthLabel } from "../../lib/summary";
import {
  buildTransactionSections,
  filterMemberTransactions,
  getMemberAvailableMonths,
  getMemberMonthTabLabel,
  type TransactionFilter,
  type TransactionSection,
} from "../../lib/transactions";
import { COLORS, RADIUS, SPACING } from "../../theme";

export default function TransactionsScreen() {
  const {
    mode,
    loading,
    refreshing,
    error,
    conflictNotice,
    clearConflictNotice,
    household,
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
    simulateApplePayTap,
  } = useBudget();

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
  const [statusFilter, setStatusFilter] = useState<TransactionFilter>("all");
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [query, setQuery] = useState("");
  const [editorVisible, setEditorVisible] = useState(false);
  const [editorMode, setEditorMode] = useState<EditorMode>("approve");
  const [selectedTx, setSelectedTx] = useState<BudgetTransaction | null>(null);

  useEffect(() => {
    setEditorVisible(false);
    setSelectedTx(null);
  }, [activeMember?.id]);

  const effectiveMonth = months.includes(selectedMonth)
    ? selectedMonth
    : currentMonth;
  const monthIdx = Math.max(0, months.indexOf(effectiveMonth));

  const targetTabLabel = useMemo(
    () =>
      getMemberMonthTabLabel(
        household.sheetConfig,
        effectiveMonth,
        activeMember?.sheetCode,
      ),
    [household.sheetConfig, effectiveMonth, activeMember?.sheetCode],
  );

  const view = useMemo(
    () =>
      filterMemberTransactions(myTransactions, {
        memberId: activeMember?.id ?? null,
        monthKey: effectiveMonth,
        statusFilter,
        category: selectedCategory,
        query,
      }),
    [
      myTransactions,
      activeMember?.id,
      effectiveMonth,
      statusFilter,
      selectedCategory,
      query,
    ],
  );

  const sections = useMemo(() => buildTransactionSections(view), [view]);

  const hasActiveFilters =
    query.trim().length > 0 ||
    (statusFilter !== "unsorted" && selectedCategory !== "All");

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

  async function handleSimulateTap() {
    if (!simulateApplePayTap) return;
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
      () => undefined,
    );
    await simulateApplePayTap();
  }

  const eyebrowParts = [
    activeMember?.displayName ?? household.name,
    targetTabLabel,
    mode === "demo" ? "Demo" : null,
  ].filter(Boolean);

  const emptyCopy = hasActiveFilters
    ? {
        icon: "search-outline" as const,
        title: "No matching transactions",
        body: "Clear your search or category filter to see more entries.",
      }
    : statusFilter === "unsorted"
      ? {
          icon: "checkmark-done-outline" as const,
          title: "All caught up",
          body: `New Apple Pay taps from iOS Shortcuts land here to sort before syncing to "${targetTabLabel}".`,
        }
      : statusFilter === "logged"
        ? {
            icon: "receipt-outline" as const,
            title: "No logged transactions",
            body: `Sort pending taps or tap Add to log an expense to "${targetTabLabel}".`,
          }
        : {
            icon: "receipt-outline" as const,
            title: "No transactions yet",
            body: `Apple Pay taps appear here to sort, or tap Add to log an expense to "${targetTabLabel}".`,
          };

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.eyebrow} numberOfLines={1}>
            {eyebrowParts.join(" · ")}
          </Text>
          <Text style={styles.title}>Transactions</Text>
        </View>
        <Pressable
          onPress={openQuickAdd}
          style={styles.addBtn}
          accessibilityRole="button"
          accessibilityLabel="Add transaction"
        >
          <Ionicons name="add" size={20} color={COLORS.white} />
          <Text style={styles.addBtnText}>Add</Text>
        </Pressable>
      </View>

      {conflictNotice ? (
        <Pressable onPress={clearConflictNotice} style={styles.conflictBanner}>
          <Ionicons name="alert-circle" size={18} color={COLORS.warning} />
          <Text style={styles.conflictText}>{conflictNotice}</Text>
          <Ionicons name="close" size={16} color={COLORS.warning} />
        </Pressable>
      ) : null}

      {queuedMutations.length > 0 ? (
        <View style={styles.queueBanner}>
          <Ionicons name="cloud-offline-outline" size={16} color={COLORS.info} />
          <Text style={styles.queueText}>
            {queuedMutations.length} offline change
            {queuedMutations.length === 1 ? "" : "s"} queued — pull to sync
          </Text>
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      {statusFilter !== "unsorted" ? (
        <View style={styles.monthBar}>
          <Pressable
            onPress={() => {
              const older = months[monthIdx + 1];
              if (older) setSelectedMonth(older);
            }}
            disabled={monthIdx >= months.length - 1}
            style={styles.monthArrow}
            accessibilityLabel="Previous month"
          >
            <Ionicons
              name="chevron-back"
              size={20}
              color={
                monthIdx >= months.length - 1
                  ? COLORS.border
                  : COLORS.inkSecondary
              }
            />
          </Pressable>
          <Text style={styles.monthLabel}>
            {formatMonthLabel(effectiveMonth)}
          </Text>
          <Pressable
            onPress={() => {
              const newer = months[monthIdx - 1];
              if (newer) setSelectedMonth(newer);
            }}
            disabled={monthIdx <= 0}
            style={styles.monthArrow}
            accessibilityLabel="Next month"
          >
            <Ionicons
              name="chevron-forward"
              size={20}
              color={monthIdx <= 0 ? COLORS.border : COLORS.inkSecondary}
            />
          </Pressable>
        </View>
      ) : null}

      <View style={styles.controls}>
        <View style={styles.segmented} accessibilityRole="tablist">
          {(
            [
              { key: "all", label: "All" },
              {
                key: "unsorted",
                label:
                  view.allUnsortedCount > 0
                    ? `To Sort (${view.allUnsortedCount})`
                    : "To Sort",
              },
              { key: "logged", label: "Logged" },
            ] as const
          ).map((tab) => {
            const active = statusFilter === tab.key;
            return (
              <Pressable
                key={tab.key}
                onPress={() => setStatusFilter(tab.key)}
                style={[styles.segBtn, active && styles.segBtnActive]}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.segText, active && styles.segTextActive]}>
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.searchWrap}>
          <Ionicons name="search-outline" size={18} color={COLORS.inkMuted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={
              statusFilter === "unsorted"
                ? "Search merchant or card..."
                : "Search merchant or category..."
            }
            placeholderTextColor={COLORS.inkMuted}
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
                size={18}
                color={COLORS.inkMuted}
              />
            </Pressable>
          ) : null}
        </View>
      </View>

      {statusFilter !== "unsorted" ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.chipsScroll}
          contentContainerStyle={styles.chipsRow}
        >
          {["All", ...household.categories].map((cat) => {
            const active = selectedCategory === cat;
            return (
              <Pressable
                key={cat}
                onPress={() => setSelectedCategory(cat)}
                style={[styles.chip, active && styles.chipActive]}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
              >
                <Text
                  style={[styles.chipText, active && styles.chipTextActive]}
                >
                  {cat}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      ) : (
        <SectionList<BudgetTransaction, TransactionSection>
          sections={sections}
          keyExtractor={(item) => item.id}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void refresh()}
              tintColor={COLORS.primary}
            />
          }
          ListHeaderComponent={
            simulateApplePayTap ? (
              <Pressable
                onPress={() => void handleSimulateTap()}
                style={styles.simCard}
                accessibilityRole="button"
              >
                <View style={styles.simLeft}>
                  <Ionicons
                    name="wallet-outline"
                    size={18}
                    color={COLORS.primary}
                  />
                  <Text style={styles.simText}>
                    Simulate Apple Pay NFC Tap
                  </Text>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={16}
                  color={COLORS.primary}
                />
              </Pressable>
            ) : undefined
          }
          renderSectionHeader={({ section }) => (
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>
                {section.title} ({section.count})
              </Text>
              <Text
                style={[
                  styles.sectionTotal,
                  section.totalCents < 0 && styles.amountRefund,
                ]}
              >
                {formatCents(section.totalCents, household.currencyCode)}
              </Text>
            </View>
          )}
          ListEmptyComponent={
            <View style={styles.empty}>
              <View style={styles.emptyIcon}>
                <Ionicons
                  name={emptyCopy.icon}
                  size={28}
                  color={COLORS.primary}
                />
              </View>
              <Text style={styles.emptyTitle}>{emptyCopy.title}</Text>
              <Text style={styles.emptyBody}>{emptyCopy.body}</Text>
              {hasActiveFilters ? (
                <Pressable
                  onPress={resetFilters}
                  style={styles.resetBtn}
                  accessibilityRole="button"
                >
                  <Text style={styles.resetBtnText}>Reset filters</Text>
                </Pressable>
              ) : null}
            </View>
          }
          renderItem={({ item }) => {
            const isRefund = item.amountCents < 0;
            const isUnsorted = item.status === "inbox";

            if (isUnsorted) {
              return (
                <Pressable
                  onPress={() => openSort(item)}
                  style={[styles.row, styles.unsortedRow]}
                  accessibilityRole="button"
                  accessibilityLabel={`Sort ${item.description} ${formatCents(item.amountCents, household.currencyCode)}`}
                >
                  <View style={styles.rowTop}>
                    <Text style={styles.desc} numberOfLines={1}>
                      {item.description}
                    </Text>
                    <Text
                      style={[styles.amount, isRefund && styles.amountRefund]}
                    >
                      {formatCents(item.amountCents, household.currencyCode)}
                    </Text>
                  </View>

                  <View style={styles.rowBottom}>
                    <Text style={styles.meta} numberOfLines={1}>
                      {item.txDate}
                      {item.cardLabel ? ` · ${item.cardLabel}` : ""}
                      {isRefund ? " · Refund" : ""}
                    </Text>
                    <View style={styles.sortPill}>
                      <Text style={styles.sortPillText}>Sort</Text>
                      <Ionicons
                        name="arrow-forward"
                        size={12}
                        color={COLORS.primaryText}
                      />
                    </View>
                  </View>
                </Pressable>
              );
            }

            return (
              <Pressable
                onPress={() => openEdit(item)}
                style={styles.row}
                accessibilityRole="button"
                accessibilityLabel={`Edit ${item.description} ${formatCents(item.amountCents, household.currencyCode)}`}
              >
                <View style={styles.rowTop}>
                  <Text style={styles.desc} numberOfLines={1}>
                    {item.description}
                  </Text>
                  <Text
                    style={[styles.amount, isRefund && styles.amountRefund]}
                  >
                    {formatCents(item.amountCents, household.currencyCode)}
                  </Text>
                </View>

                <View style={styles.rowBottom}>
                  <Text style={styles.meta} numberOfLines={1}>
                    {item.txDate} · {item.categoryType ?? "UNCATEGORISED"}
                    {isRefund ? " · Refund" : ""}
                  </Text>
                  <SyncBadge
                    status={item.syncStatus}
                    onRetry={
                      item.syncStatus === "failed"
                        ? () => void retrySync(item.id)
                        : undefined
                    }
                  />
                </View>
              </Pressable>
            );
          }}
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
          } else if (editorMode === "edit" && selectedTx) {
            await editLogged(selectedTx, values);
          } else {
            await createManual(values);
          }
          await Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success,
          ).catch(() => undefined);
        }}
        onDismissInbox={async (tx) => {
          await dismissInbox(tx);
        }}
        onDelete={async (tx) => {
          await deleteTransaction(tx);
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  header: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.sm,
    gap: SPACING.md,
  },
  headerText: { flex: 1 },
  eyebrow: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.inkMuted,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  title: {
    fontSize: 30,
    fontWeight: "800",
    color: COLORS.ink,
    letterSpacing: -0.5,
  },
  addBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.primary,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: RADIUS.pill,
    gap: 4,
    minHeight: 40,
  },
  addBtnText: {
    color: COLORS.white,
    fontSize: 14,
    fontWeight: "700",
  },
  conflictBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    backgroundColor: COLORS.warningSoft,
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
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
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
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
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
  },
  errorText: {
    color: COLORS.danger,
    fontSize: 13,
    fontWeight: "500",
  },
  monthBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.xs,
  },
  monthArrow: { padding: SPACING.sm },
  monthLabel: { fontSize: 16, fontWeight: "700", color: COLORS.ink },
  controls: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.sm,
    gap: SPACING.sm,
  },
  segmented: {
    flexDirection: "row",
    backgroundColor: COLORS.surfaceSubtle,
    borderRadius: RADIUS.md,
    padding: 3,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 8,
    alignItems: "center",
    borderRadius: RADIUS.sm + 2,
  },
  segBtnActive: {
    backgroundColor: COLORS.surface,
    shadowColor: "#000",
    shadowOpacity: 0.06,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
  segText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkMuted,
  },
  segTextActive: {
    color: COLORS.ink,
    fontWeight: "700",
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
  chipsScroll: { flexGrow: 0, marginBottom: SPACING.sm },
  chipsRow: { paddingHorizontal: SPACING.lg, gap: SPACING.sm },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  chipActive: {
    backgroundColor: COLORS.primarySoft,
    borderColor: COLORS.primary,
  },
  chipText: { fontSize: 12, fontWeight: "600", color: COLORS.inkSecondary },
  chipTextActive: { color: COLORS.primaryText, fontWeight: "700" },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  listContent: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: 32,
  },
  simCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: COLORS.primarySoft,
    paddingHorizontal: SPACING.md,
    paddingVertical: 12,
    borderRadius: RADIUS.md,
    marginBottom: SPACING.sm,
  },
  simLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  simText: {
    color: COLORS.primaryText,
    fontSize: 14,
    fontWeight: "700",
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: SPACING.md,
    paddingBottom: SPACING.sm,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.inkSecondary,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  sectionTotal: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
  row: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: SPACING.sm,
    marginBottom: SPACING.sm,
  },
  unsortedRow: {
    borderLeftWidth: 3,
    borderLeftColor: COLORS.primary,
  },
  rowTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.md,
  },
  desc: { fontSize: 15, fontWeight: "700", color: COLORS.ink, flex: 1 },
  amount: {
    fontSize: 16,
    fontWeight: "800",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  amountRefund: {
    color: COLORS.success,
  },
  rowBottom: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  meta: {
    fontSize: 12,
    color: COLORS.inkMuted,
    flex: 1,
    fontVariant: ["tabular-nums"],
  },
  sortPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: COLORS.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  sortPillText: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.primaryText,
  },
  empty: {
    alignItems: "center",
    paddingVertical: 56,
    paddingHorizontal: SPACING.xl,
    gap: SPACING.sm,
  },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: COLORS.primarySoft,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: SPACING.xs,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: COLORS.ink,
  },
  emptyBody: {
    fontSize: 14,
    color: COLORS.inkMuted,
    textAlign: "center",
    lineHeight: 20,
  },
  resetBtn: {
    marginTop: SPACING.xs,
    backgroundColor: COLORS.primarySoft,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
  },
  resetBtnText: {
    color: COLORS.primaryText,
    fontSize: 13,
    fontWeight: "700",
  },
});
