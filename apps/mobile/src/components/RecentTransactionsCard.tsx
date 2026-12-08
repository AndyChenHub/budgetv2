import { Ionicons } from "@expo/vector-icons";
import { formatCents, type BudgetTransaction } from "@budget-app/shared";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { getCategoryVisual } from "../lib/categories";
import { formatRecentTransactionTimestamp } from "../lib/transactions";
import { COLORS, RADIUS, SHADOWS, SPACING } from "../theme";

interface RecentTransactionsCardProps {
  /** Personal logged transactions already sorted newest-first (strictly scoped to `activeMember`). */
  items: ReadonlyArray<BudgetTransaction>;
  currencyCode: string;
  todayIso: string;
  /** Maximum rows shown inline before tapping `View All` (default 5). */
  maxItems?: number;
  /** Friendly month string used in the empty state. */
  monthLabel: string;
  onPressItem: (tx: BudgetTransaction) => void;
  onViewAll: () => void;
}

/**
 * Clean, airy Recent Transactions list styled after minimalist fintech feeds:
 * bold `"Recent Transactions"` header + subtle `"View All"` link, soft circular
 * icon badge, merchant + `"Today, 09:42"` subtitle, and right-aligned signed
 * tabular amount (`-$59.99` expenses, `$187.50` refunds/credits).
 */
export function RecentTransactionsCard({
  items,
  currencyCode,
  todayIso,
  maxItems = 5,
  monthLabel,
  onPressItem,
  onViewAll,
}: RecentTransactionsCardProps) {
  const visible = items.slice(0, Math.max(1, maxItems));

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.heading}>Recent Transactions</Text>
        <Pressable
          onPress={onViewAll}
          hitSlop={8}
          style={({ pressed }) => [pressed && styles.pressedLink]}
          accessibilityRole="button"
          accessibilityLabel={`View all ${items.length} transactions`}
        >
          <Text style={styles.viewAll}>View All</Text>
        </Pressable>
      </View>

      {visible.length === 0 ? (
        <View style={styles.empty}>
          <View style={styles.emptyCircle}>
            <Ionicons
              name="receipt-outline"
              size={18}
              color={COLORS.inkSubtle}
            />
          </View>
          <Text style={styles.emptyText}>
            No logged transactions in {monthLabel}
          </Text>
        </View>
      ) : (
        <View style={styles.list}>
          {visible.map((tx) => {
            const isCredit = tx.amountCents < 0;
            const formatted = isCredit
              ? formatCents(Math.abs(tx.amountCents), currencyCode)
              : `-${formatCents(tx.amountCents, currencyCode)}`;
            const vis = getCategoryVisual(tx.categoryType);
            const subtitle = formatRecentTransactionTimestamp(tx, todayIso);
            const isFailed = tx.syncStatus === "failed";
            const isSheet = tx.source === "sheet_import";

            return (
              <Pressable
                key={tx.id}
                onPress={() => onPressItem(tx)}
                style={({ pressed }) => [
                  styles.row,
                  pressed && styles.rowPressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel={`${isSheet ? "View" : "Edit"} ${tx.description}, ${subtitle}, ${isCredit ? `refund ${formatted}` : formatted}`}
              >
                <View style={styles.iconCircle}>
                  <Ionicons
                    name={vis.icon}
                    size={19}
                    color={isFailed ? COLORS.danger : vis.color}
                  />
                </View>

                <View style={styles.mid}>
                  <Text style={styles.title} numberOfLines={1}>
                    {tx.description}
                  </Text>
                  <View style={styles.subRow}>
                    {isFailed ? <View style={styles.failedDot} /> : null}
                    <Text style={styles.subtitle} numberOfLines={1}>
                      {subtitle}
                    </Text>
                  </View>
                </View>

                <Text
                  style={[styles.amount, isCredit && styles.amountCredit]}
                  numberOfLines={1}
                >
                  {formatted}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOWS.card,
  },
  header: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  heading: {
    fontSize: 18,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.35,
  },
  viewAll: {
    fontSize: 13.5,
    fontWeight: "500",
    color: COLORS.inkMuted,
  },
  pressedLink: {
    opacity: 0.6,
  },
  list: {
    gap: 2,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    marginHorizontal: -6,
    paddingHorizontal: 6,
    borderRadius: RADIUS.md,
    gap: 13,
  },
  rowPressed: {
    backgroundColor: COLORS.surfaceMuted,
  },
  iconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "#F2EFEA",
    alignItems: "center",
    justifyContent: "center",
  },
  mid: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    fontSize: 15,
    fontWeight: "500",
    color: COLORS.ink,
    letterSpacing: -0.15,
  },
  subRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  failedDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: COLORS.danger,
  },
  subtitle: {
    fontSize: 12.5,
    fontWeight: "400",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  amount: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
    letterSpacing: -0.15,
  },
  amountCredit: {
    color: COLORS.primaryText,
  },
  empty: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm + 2,
    paddingVertical: 14,
  },
  emptyCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "#F2EFEA",
    alignItems: "center",
    justifyContent: "center",
  },
  emptyText: {
    fontSize: 13,
    color: COLORS.inkMuted,
  },
});
