import { Ionicons } from "@expo/vector-icons";
import { formatCents, type BudgetTransaction } from "@budget-app/shared";
import { useMemo, useState } from "react";
import {
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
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
import { formatMonthLabel, getAvailableMonths } from "../../lib/summary";
import { COLORS, RADIUS, SPACING } from "../../theme";

export default function LedgerScreen() {
  const {
    household,
    members,
    transactions,
    refreshing,
    refresh,
    createManual,
    editLogged,
    deleteTransaction,
    retrySync,
  } = useBudget();

  const currentMonth = getCurrentMonthKey();
  const months = useMemo(
    () => getAvailableMonths(transactions, currentMonth),
    [transactions, currentMonth],
  );
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonth);
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [query, setQuery] = useState("");
  const [editorVisible, setEditorVisible] = useState(false);
  const [editorMode, setEditorMode] = useState<EditorMode>("edit");
  const [selectedTx, setSelectedTx] = useState<BudgetTransaction | null>(null);

  const memberMap = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return transactions.filter((t) => {
      if (t.status !== "logged") return false;
      if (!t.txDate.startsWith(selectedMonth)) return false;
      if (selectedCategory !== "All" && t.categoryType !== selectedCategory) {
        return false;
      }
      if (q.length > 0) {
        const matchDesc = t.description.toLowerCase().includes(q);
        const matchCat = (t.categoryType ?? "").toLowerCase().includes(q);
        return matchDesc || matchCat;
      }
      return true;
    });
  }, [transactions, selectedMonth, selectedCategory, query]);

  const monthIdx = Math.max(0, months.indexOf(selectedMonth));

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.header}>
        <View>
          <Text style={styles.eyebrow}>Sheet · {household.sheetConfig.tabName}</Text>
          <Text style={styles.title}>Ledger</Text>
        </View>
        <Pressable
          onPress={() => {
            setSelectedTx(null);
            setEditorMode("create");
            setEditorVisible(true);
          }}
          style={styles.addBtn}
          accessibilityRole="button"
          accessibilityLabel="Add expense"
        >
          <Ionicons name="add" size={20} color={COLORS.white} />
          <Text style={styles.addBtnText}>Add</Text>
        </Pressable>
      </View>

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
              monthIdx >= months.length - 1 ? COLORS.border : COLORS.inkSecondary
            }
          />
        </Pressable>
        <Text style={styles.monthLabel}>{formatMonthLabel(selectedMonth)}</Text>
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

      <View style={styles.searchWrap}>
        <Ionicons name="search-outline" size={18} color={COLORS.inkMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search merchant or type..."
          placeholderTextColor={COLORS.inkMuted}
          style={styles.searchInput}
          clearButtonMode="while-editing"
        />
      </View>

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
            >
              <Text style={[styles.chipText, active && styles.chipTextActive]}>
                {cat}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor={COLORS.primary}
          />
        }
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>No logged expenses</Text>
            <Text style={styles.emptyBody}>
              Approve transactions from Inbox or tap Add to log an expense.
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          const payer = memberMap.get(item.memberId);
          const isRefund = item.amountCents < 0;
          return (
            <Pressable
              onPress={() => {
                setSelectedTx(item);
                setEditorMode("edit");
                setEditorVisible(true);
              }}
              style={styles.row}
              accessibilityRole="button"
            >
              <View style={styles.rowTop}>
                <View style={styles.rowLeft}>
                  <View
                    style={[
                      styles.avatarDot,
                      { backgroundColor: payer?.avatarColor ?? COLORS.inkMuted },
                    ]}
                  />
                  <Text style={styles.desc} numberOfLines={1}>
                    {item.description}
                  </Text>
                </View>
                <Text
                  style={[styles.amount, isRefund && styles.amountRefund]}
                >
                  {formatCents(item.amountCents, household.currencyCode)}
                </Text>
              </View>

              <View style={styles.rowBottom}>
                <Text style={styles.meta} numberOfLines={1}>
                  {item.txDate} · {item.categoryType ?? "UNCATEGORISED"}
                  {isRefund ? " · Refund" : ""} ·{" "}
                  {payer?.displayName ?? "Member"}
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

      <TransactionEditorModal
        visible={editorVisible}
        mode={editorMode}
        transaction={selectedTx}
        categories={household.categories}
        currencyCode={household.currencyCode}
        onClose={() => setEditorVisible(false)}
        onSubmit={async (values) => {
          if (editorMode === "edit" && selectedTx) {
            await editLogged(selectedTx, values);
          } else {
            await createManual(values);
          }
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
  },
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
  addBtnText: { color: COLORS.white, fontSize: 14, fontWeight: "700" },
  monthBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.xs,
  },
  monthArrow: { padding: SPACING.sm },
  monthLabel: { fontSize: 16, fontWeight: "700", color: COLORS.ink },
  searchWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.xs,
    paddingHorizontal: 12,
    minHeight: 42,
  },
  searchInput: { flex: 1, fontSize: 15, color: COLORS.ink },
  chipsScroll: { flexGrow: 0, marginVertical: SPACING.md },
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
  chipText: { fontSize: 13, fontWeight: "600", color: COLORS.inkSecondary },
  chipTextActive: { color: COLORS.primaryText },
  listContent: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: 32,
    gap: SPACING.sm,
  },
  row: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: SPACING.sm,
  },
  rowTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.md,
  },
  rowLeft: { flexDirection: "row", alignItems: "center", gap: SPACING.sm, flex: 1 },
  avatarDot: { width: 9, height: 9, borderRadius: 4.5 },
  desc: { fontSize: 15, fontWeight: "700", color: COLORS.ink, flex: 1 },
  amount: {
    fontSize: 15,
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
  empty: { alignItems: "center", paddingVertical: 56, gap: SPACING.xs },
  emptyTitle: { fontSize: 17, fontWeight: "700", color: COLORS.ink },
  emptyBody: { fontSize: 14, color: COLORS.inkMuted, textAlign: "center" },
});
