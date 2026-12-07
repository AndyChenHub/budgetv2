import { Ionicons } from "@expo/vector-icons";
import { formatCents } from "@budget-app/shared";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useBudget } from "../../context/BudgetContext";
import { getCurrentMonthKey } from "../../lib/id";
import {
  computeMonthlySummary,
  formatMonthLabel,
  getAvailableMonths,
} from "../../lib/summary";
import { COLORS, RADIUS, SPACING } from "../../theme";

export default function SummaryScreen() {
  const { household, members, transactions, inboxCount } = useBudget();
  const currentMonth = getCurrentMonthKey();
  const months = useMemo(
    () => getAvailableMonths(transactions, currentMonth),
    [transactions, currentMonth],
  );
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const monthIdx = Math.max(0, months.indexOf(selectedMonth));

  const summary = useMemo(
    () => computeMonthlySummary(transactions, members, selectedMonth),
    [transactions, members, selectedMonth],
  );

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
          >
            <Ionicons
              name="chevron-forward"
              size={20}
              color={monthIdx <= 0 ? COLORS.border : COLORS.inkSecondary}
            />
          </Pressable>
        </View>

        <View style={styles.heroCard}>
          <Text style={styles.heroLabel}>Total logged spend</Text>
          <Text style={styles.heroValue}>
            {formatCents(summary.totalCents, household.currencyCode)}
          </Text>
          <Text style={styles.heroSub}>
            {summary.transactionCount} transaction
            {summary.transactionCount === 1 ? "" : "s"}
            {inboxCount > 0 ? ` · ${inboxCount} unsorted in Inbox` : ""}
          </Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>By Type</Text>
          {summary.byCategory.length === 0 ? (
            <Text style={styles.emptyText}>No logged expenses this month.</Text>
          ) : (
            summary.byCategory.map((row) => (
              <View key={row.category} style={styles.barRow}>
                <View style={styles.barTop}>
                  <Text style={styles.barName}>
                    {row.category}{" "}
                    <Text style={styles.barCount}>({row.count})</Text>
                  </Text>
                  <Text style={styles.barAmount}>
                    {formatCents(row.totalCents, household.currencyCode)} ·{" "}
                    {row.percent}%
                  </Text>
                </View>
                <View style={styles.track}>
                  <View
                    style={[
                      styles.fill,
                      { width: `${Math.max(row.percent, 2)}%` },
                    ]}
                  />
                </View>
              </View>
            ))
          )}
        </View>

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
                      {row.displayName}{" "}
                      <Text style={styles.barCount}>({row.count})</Text>
                    </Text>
                  </View>
                  <Text style={styles.barAmount}>
                    {formatCents(row.totalCents, household.currencyCode)} ·{" "}
                    {row.percent}%
                  </Text>
                </View>
                <View style={styles.track}>
                  <View
                    style={[
                      styles.fill,
                      {
                        width: `${Math.max(row.percent, 2)}%`,
                        backgroundColor: row.avatarColor,
                      },
                    ]}
                  />
                </View>
              </View>
            ))
          )}
        </View>
      </ScrollView>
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
  heroCard: {
    backgroundColor: COLORS.ink,
    borderRadius: RADIUS.lg,
    padding: SPACING.xl,
    gap: SPACING.xs,
  },
  heroLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: "#94A3B8",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  heroValue: {
    fontSize: 36,
    fontWeight: "800",
    color: COLORS.white,
    fontVariant: ["tabular-nums"],
  },
  heroSub: { fontSize: 13, color: "#CBD5E1" },
  section: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: SPACING.md,
  },
  sectionTitle: { fontSize: 16, fontWeight: "700", color: COLORS.ink },
  emptyText: { fontSize: 14, color: COLORS.inkMuted },
  barRow: { gap: 6 },
  barTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  memberNameRow: { flexDirection: "row", alignItems: "center", gap: SPACING.sm },
  dot: { width: 9, height: 9, borderRadius: 4.5 },
  barName: { fontSize: 14, fontWeight: "600", color: COLORS.ink },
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
});
