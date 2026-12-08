import { Ionicons } from "@expo/vector-icons";
import {
  centsToDecimalNumber,
  formatCents,
  parseCurrencyToCents,
} from "@budget-app/shared";
import { useEffect, useMemo, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useBudget } from "../../context/BudgetContext";
import { getCurrentMonthKey } from "../../lib/id";
import {
  computeMonthlySummary,
  formatMonthLabel,
  getAvailableMonths,
} from "../../lib/summary";
import {
  countAllUnsorted,
  countUnsortedForMember,
} from "../../lib/transactions";
import { COLORS, RADIUS, SPACING } from "../../theme";

export default function SummaryScreen() {
  const {
    household,
    members,
    activeMember,
    transactions,
    setCategoryBudget,
  } = useBudget();

  const currentMonth = getCurrentMonthKey();
  const months = useMemo(
    () => getAvailableMonths(transactions, currentMonth),
    [transactions, currentMonth],
  );
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [memberScope, setMemberScope] = useState<string>("all");
  const [editingCategory, setEditingCategory] = useState<string | null>(null);
  const [budgetInput, setBudgetInput] = useState("");
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [savingBudget, setSavingBudget] = useState(false);

  useEffect(() => {
    setEditingCategory(null);
  }, [activeMember?.id, memberScope]);

  const effectiveMonth = months.includes(selectedMonth)
    ? selectedMonth
    : currentMonth;
  const monthIdx = Math.max(0, months.indexOf(effectiveMonth));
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

  const scopedUnsortedCount = useMemo(
    () =>
      scopedMember
        ? countUnsortedForMember(transactions, scopedMember.id)
        : countAllUnsorted(transactions),
    [transactions, scopedMember],
  );

  const canEditBudget =
    activeMember !== null &&
    (scopedMember === null || scopedMember.id === activeMember.id);
  const budgetEditTarget = canEditBudget ? activeMember : null;

  function openBudgetEditor(category: string) {
    if (!budgetEditTarget) return;
    const currentCents = budgetEditTarget.categoryBudgets?.[category] ?? 0;
    setEditingCategory(category);
    setBudgetInput(
      currentCents > 0 ? centsToDecimalNumber(currentCents).toFixed(2) : "0",
    );
    setBudgetError(null);
  }

  async function saveBudget() {
    if (!budgetEditTarget || !editingCategory) return;
    setBudgetError(null);
    const trimmed = budgetInput.trim();
    let cents = 0;
    if (trimmed !== "" && trimmed !== "0" && trimmed !== "0.00" && trimmed !== "$0") {
      try {
        cents = parseCurrencyToCents(trimmed);
      } catch (err) {
        setBudgetError(
          err instanceof Error ? err.message : "Enter 0 or a valid positive amount.",
        );
        return;
      }
    }
    setSavingBudget(true);
    try {
      await setCategoryBudget(budgetEditTarget.id, editingCategory, cents);
      setEditingCategory(null);
    } catch (err) {
      setBudgetError(
        err instanceof Error ? err.message : "Failed to save budget cap.",
      );
    } finally {
      setSavingBudget(false);
    }
  }

  const hasAnyBudget = summary.totalBudgetCents > 0;
  const overallOver = hasAnyBudget && summary.leftToSpendCents < 0;

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View>
          <Text style={styles.eyebrow}>{household.name}</Text>
          <Text style={styles.title}>Summary</Text>
        </View>

        <View style={styles.monthBar}>
          <Pressable
            onPress={() => {
              const older = months[monthIdx + 1];
              if (older) setSelectedMonth(older);
            }}
            disabled={monthIdx >= months.length - 1}
            style={styles.monthArrow}
            accessibilityRole="button"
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
          <Text style={styles.monthLabel}>{formatMonthLabel(effectiveMonth)}</Text>
          <Pressable
            onPress={() => {
              const newer = months[monthIdx - 1];
              if (newer) setSelectedMonth(newer);
            }}
            disabled={monthIdx <= 0}
            style={styles.monthArrow}
            accessibilityRole="button"
            accessibilityLabel="Next month"
          >
            <Ionicons
              name="chevron-forward"
              size={20}
              color={monthIdx <= 0 ? COLORS.border : COLORS.inkSecondary}
            />
          </Pressable>
        </View>

        <View style={styles.segmented} accessibilityRole="tablist">
          <Pressable
            onPress={() => setMemberScope("all")}
            style={[styles.segBtn, memberScope === "all" && styles.segBtnActive]}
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
                style={[styles.segBtn, active && styles.segBtnActive]}
                accessibilityRole="tab"
                aria-selected={active}
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.segText, active && styles.segTextActive]}>
                  {m.displayName}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.heroCard}>
          <Text style={styles.heroLabel}>
            {scopedMember ? `${scopedMember.displayName} · Actual spend` : "Household · Actual spend"}
          </Text>
          <Text style={styles.heroValue}>
            {formatCents(summary.totalCents, household.currencyCode)}
          </Text>
          <Text style={styles.heroSub}>
            {summary.transactionCount} transaction
            {summary.transactionCount === 1 ? "" : "s"}
            {summary.refundTotalCents < 0
              ? ` · incl. ${formatCents(summary.refundTotalCents, household.currencyCode)} refunds`
              : ""}
            {scopedUnsortedCount > 0 ? ` · ${scopedUnsortedCount} unsorted` : ""}
          </Text>

          {hasAnyBudget ? (
            <View style={styles.heroStatsRow}>
              <View style={styles.heroStat}>
                <Text style={styles.heroStatLabel}>Budget</Text>
                <Text style={styles.heroStatValue}>
                  {formatCents(summary.totalBudgetCents, household.currencyCode)}
                </Text>
              </View>
              <View style={styles.heroStatDivider} />
              <View style={styles.heroStat}>
                <Text style={styles.heroStatLabel}>
                  {overallOver ? "Over budget" : "Left to spend"}
                </Text>
                <Text
                  style={[
                    styles.heroStatValue,
                    overallOver ? styles.heroOver : styles.heroUnder,
                  ]}
                >
                  {formatCents(
                    overallOver
                      ? Math.abs(summary.leftToSpendCents)
                      : summary.leftToSpendCents,
                    household.currencyCode,
                  )}
                </Text>
              </View>
            </View>
          ) : null}
        </View>

        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Category Budgets</Text>
            <Text style={styles.sectionHint}>
              {canEditBudget
                ? scopedMember
                  ? "Tap row to edit cap"
                  : `Tap to edit ${activeMember.displayName}'s cap`
                : scopedMember
                  ? `${scopedMember.displayName}'s caps · view only`
                  : ""}
            </Text>
          </View>

          {summary.byCategory.map((row) => {
            const barWidth =
              row.budgetPercent !== null
                ? Math.min(row.budgetPercent, 100)
                : row.percent;
            const showBar = barWidth > 0;

            return (
              <Pressable
                key={row.category}
                onPress={
                  canEditBudget ? () => openBudgetEditor(row.category) : undefined
                }
                disabled={!canEditBudget}
                style={styles.catRow}
                accessibilityRole={canEditBudget ? "button" : undefined}
                accessibilityLabel={
                  canEditBudget
                    ? `Edit ${row.category} monthly budget`
                    : `${row.category} monthly budget`
                }
              >
                <View style={styles.barTop}>
                  <Text style={styles.barName}>
                    {row.category}{" "}
                    {row.count > 0 ? (
                      <Text style={styles.barCount}>({row.count})</Text>
                    ) : null}
                  </Text>
                  <Text style={styles.barAmount}>
                    {formatCents(row.totalCents, household.currencyCode)}
                    {row.budgetCents > 0
                      ? ` / ${formatCents(row.budgetCents, household.currencyCode)}`
                      : ""}
                  </Text>
                </View>
                <View style={styles.track}>
                  {showBar ? (
                    <View
                      style={[
                        styles.fill,
                        row.isOverBudget && styles.fillOver,
                        { width: `${Math.max(barWidth, 2)}%` },
                      ]}
                    />
                  ) : null}
                </View>
                <View style={styles.catFoot}>
                  <Text style={styles.catFootMuted}>
                    {row.budgetCents > 0
                      ? `${row.budgetPercent ?? 0}% of budget`
                      : "No budget cap set"}
                  </Text>
                  {row.budgetCents > 0 || row.totalCents !== 0 ? (
                    <Text
                      style={[
                        styles.catLeft,
                        row.isOverBudget
                          ? styles.catLeftOver
                          : row.leftToSpendCents >= 0 && row.budgetCents > 0
                            ? styles.catLeftOk
                            : styles.catFootMuted,
                      ]}
                    >
                      {row.budgetCents > 0
                        ? row.leftToSpendCents >= 0
                          ? `Left ${formatCents(row.leftToSpendCents, household.currencyCode)}`
                          : `Over ${formatCents(Math.abs(row.leftToSpendCents), household.currencyCode)}`
                        : row.totalCents < 0
                          ? "Net credit"
                          : `${row.percent}% of spend`}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </View>

        {memberScope === "all" ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>By Member</Text>
            {summary.byMember.length === 0 ? (
              <Text style={styles.emptyText}>No member activity yet.</Text>
            ) : (
              summary.byMember.map((row) => (
                <View key={row.memberId} style={styles.barRow}>
                  <View style={styles.barTop}>
                    <View style={styles.memberNameRow}>
                      <View
                        style={[styles.dot, { backgroundColor: row.avatarColor }]}
                      />
                      <Text style={styles.barName}>
                        {row.displayName}
                        {row.sheetCode ? ` (${row.sheetCode})` : ""}{" "}
                        <Text style={styles.barCount}>({row.count})</Text>
                      </Text>
                    </View>
                    <Text style={styles.barAmount}>
                      {formatCents(row.totalCents, household.currencyCode)}
                      {row.budgetCents > 0
                        ? ` / ${formatCents(row.budgetCents, household.currencyCode)}`
                        : ` · ${row.percent}%`}
                    </Text>
                  </View>
                  <View style={styles.track}>
                    <View
                      style={[
                        styles.fill,
                        {
                          width: `${Math.min(
                            Math.max(
                              row.budgetCents > 0
                                ? Math.round((row.totalCents / row.budgetCents) * 100)
                                : row.percent,
                              row.totalCents > 0 ? 2 : 0,
                            ),
                            100,
                          )}%`,
                          backgroundColor:
                            row.budgetCents > 0 && row.totalCents > row.budgetCents
                              ? COLORS.danger
                              : row.avatarColor,
                        },
                      ]}
                    />
                  </View>
                </View>
              ))
            )}
          </View>
        ) : null}
      </ScrollView>

      <Modal
        visible={editingCategory !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setEditingCategory(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {budgetEditTarget?.displayName} · {editingCategory}
            </Text>
            <Text style={styles.modalSub}>
              Monthly budget cap ({household.currencyCode}). Enter 0 for no cap.
            </Text>
            {budgetError ? (
              <Text style={styles.modalError}>{budgetError}</Text>
            ) : null}
            <TextInput
              value={budgetInput}
              onChangeText={setBudgetInput}
              keyboardType="decimal-pad"
              placeholder="0.00"
              placeholderTextColor={COLORS.inkMuted}
              style={styles.modalInput}
              autoFocus
            />
            <View style={styles.modalActions}>
              <Pressable
                onPress={() => setEditingCategory(null)}
                style={styles.modalCancelBtn}
                accessibilityRole="button"
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => void saveBudget()}
                disabled={savingBudget}
                style={styles.modalSaveBtn}
                accessibilityRole="button"
              >
                <Text style={styles.modalSaveText}>
                  {savingBudget ? "Saving..." : "Save"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: SPACING.lg, gap: SPACING.lg, paddingBottom: 40 },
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
  monthBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  monthArrow: { padding: SPACING.sm },
  monthLabel: { fontSize: 16, fontWeight: "700", color: COLORS.ink },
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
  },
  segText: { fontSize: 13, fontWeight: "600", color: COLORS.inkMuted },
  segTextActive: { color: COLORS.ink, fontWeight: "700" },
  heroCard: {
    backgroundColor: COLORS.ink,
    borderRadius: RADIUS.lg,
    padding: SPACING.xl,
    gap: SPACING.xs,
  },
  heroLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: "#94A3B8",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  heroValue: {
    fontSize: 34,
    fontWeight: "800",
    color: COLORS.white,
    fontVariant: ["tabular-nums"],
  },
  heroSub: { fontSize: 13, color: "#CBD5E1" },
  heroStatsRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: SPACING.md,
    paddingTop: SPACING.md,
    borderTopWidth: 1,
    borderTopColor: "#1E293B",
  },
  heroStat: { flex: 1, gap: 2 },
  heroStatDivider: {
    width: 1,
    height: 30,
    backgroundColor: "#1E293B",
    marginHorizontal: SPACING.md,
  },
  heroStatLabel: { fontSize: 11, color: "#94A3B8", textTransform: "uppercase" },
  heroStatValue: {
    fontSize: 16,
    fontWeight: "700",
    color: COLORS.white,
    fontVariant: ["tabular-nums"],
  },
  heroUnder: { color: "#4ADE80" },
  heroOver: { color: "#FB7185" },
  section: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: SPACING.md,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  sectionTitle: { fontSize: 16, fontWeight: "700", color: COLORS.ink },
  sectionHint: {
    fontSize: 11,
    color: COLORS.inkMuted,
    fontWeight: "500",
    flexShrink: 1,
    textAlign: "right",
  },
  emptyText: { fontSize: 14, color: COLORS.inkMuted },
  catRow: { gap: 5, paddingVertical: 2 },
  barRow: { gap: 6 },
  barTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  memberNameRow: { flexDirection: "row", alignItems: "center", gap: SPACING.sm },
  dot: { width: 9, height: 9, borderRadius: 4.5 },
  barName: { fontSize: 13, fontWeight: "700", color: COLORS.ink },
  barCount: { color: COLORS.inkMuted, fontWeight: "400" },
  barAmount: {
    fontSize: 13,
    fontWeight: "700",
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
  track: {
    height: 8,
    borderRadius: 4,
    backgroundColor: COLORS.surfaceSubtle,
    overflow: "hidden",
  },
  fill: {
    height: 8,
    borderRadius: 4,
    backgroundColor: COLORS.primary,
  },
  fillOver: { backgroundColor: COLORS.danger },
  catFoot: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  catFootMuted: { fontSize: 11, color: COLORS.inkMuted },
  catLeft: { fontSize: 11, fontWeight: "700", fontVariant: ["tabular-nums"] },
  catLeftOk: { color: COLORS.success },
  catLeftOver: { color: COLORS.danger },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.45)",
    alignItems: "center",
    justifyContent: "center",
    padding: SPACING.xl,
  },
  modalCard: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.xl,
    gap: SPACING.md,
  },
  modalTitle: { fontSize: 17, fontWeight: "800", color: COLORS.ink },
  modalSub: { fontSize: 13, color: COLORS.inkSecondary },
  modalError: { fontSize: 13, color: COLORS.danger, fontWeight: "600" },
  modalInput: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 22,
    fontWeight: "700",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  modalActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: SPACING.sm,
  },
  modalCancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
  },
  modalCancelText: { fontSize: 14, fontWeight: "600", color: COLORS.inkSecondary },
  modalSaveBtn: {
    backgroundColor: COLORS.primary,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
  },
  modalSaveText: { fontSize: 14, fontWeight: "700", color: COLORS.white },
});
