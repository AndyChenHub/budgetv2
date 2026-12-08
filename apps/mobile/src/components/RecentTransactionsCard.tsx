import { Ionicons } from "@expo/vector-icons";
import { formatCents, type BudgetTransaction } from "@budget-app/shared";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { getCategoryVisual } from "../lib/categories";
import {
  formatMerchantDisplayName,
  formatRecentTransactionTimestamp,
} from "../lib/transactions";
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
 * Inset-grouped Recent Transactions feed: section title + View All link above a
 * crisp white rounded container with neutral circular icon badges, merchant over
 * timestamp, right-aligned signed amounts, and inset iOS hairline separators.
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
    <View style={styles.section}>
      <View style={styles.header}>
        <Text style={styles.heading}>Recent Transactions</Text>
        <Pressable
          onPress={onViewAll}
          hitSlop={10}
          style={({ pressed }) => [
            styles.viewAllBtn,
            pressed && styles.pressedLink,
          ]}
          accessibilityRole="button"
          accessibilityLabel={`View all ${items.length} transactions`}
        >
          <Text style={styles.viewAll}>View All</Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        {visible.length === 0 ? (
          <View style={styles.empty}>
            <View style={styles.emptyCircle}>
              <Ionicons
                name="receipt-outline"
                size={19}
                color={COLORS.inkSubtle}
              />
            </View>
            <View style={styles.emptyCopy}>
              <Text style={styles.emptyTitle}>No transactions yet</Text>
              <Text style={styles.emptyText}>
                Logged purchases in {monthLabel} appear here.
              </Text>
            </View>
          </View>
        ) : (
          visible.map((tx, idx) => {
            const isCredit = tx.amountCents < 0;
            const formatted = isCredit
              ? `+${formatCents(Math.abs(tx.amountCents), currencyCode)}`
              : `-${formatCents(tx.amountCents, currencyCode)}`;
            const vis = getCategoryVisual(tx.categoryType);
            const displayMerchant = formatMerchantDisplayName(tx.description);
            const subtitle = formatRecentTransactionTimestamp(tx, todayIso);
            const isFailed = tx.syncStatus === "failed";
            const isSheet = tx.source === "sheet_import";
            const isLast = idx === visible.length - 1;

            return (
              <View key={tx.id}>
                <Pressable
                  onPress={() => onPressItem(tx)}
                  style={({ pressed }) => [
                    styles.row,
                    pressed && styles.rowPressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`${isSheet ? "View" : "Edit"} ${displayMerchant}, ${subtitle}, ${isCredit ? `refund ${formatted}` : formatted}`}
                >
                  <View style={styles.iconCircle}>
                    <Ionicons
                      name={vis.icon}
                      size={20}
                      color={isFailed ? COLORS.danger : vis.color}
                    />
                  </View>

                  <View style={styles.mid}>
                    <Text style={styles.title} numberOfLines={1}>
                      {displayMerchant}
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
                {!isLast ? <View style={styles.insetDivider} /> : null}
              </View>
            );
          })
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    marginTop: 4,
  },
  header: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    paddingHorizontal: 4,
    marginBottom: 7,
  },
  heading: {
    fontSize: 19,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.35,
  },
  viewAllBtn: {
    minHeight: 44,
    justifyContent: "center",
    paddingLeft: 10,
    marginVertical: -6,
  },
  viewAll: {
    fontSize: 14.5,
    fontWeight: "500",
    color: COLORS.inkMuted,
  },
  pressedLink: {
    opacity: 0.55,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    overflow: "hidden",
    ...SHADOWS.card,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 15,
    gap: 13,
    minHeight: 58,
  },
  rowPressed: {
    backgroundColor: COLORS.surfaceMuted,
  },
  insetDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
    marginLeft: 70,
  },
  iconCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: COLORS.bg,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  mid: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    fontSize: 15.5,
    fontWeight: "500",
    color: COLORS.inkPrimary,
    letterSpacing: -0.2,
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
    backgroundColor: COLORS.dangerMark,
  },
  subtitle: {
    fontSize: 13,
    fontWeight: "400",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  amount: {
    fontSize: 15.5,
    fontWeight: "600",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
    letterSpacing: -0.2,
    flexShrink: 0,
  },
  amountCredit: {
    color: COLORS.success,
  },
  empty: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
    paddingVertical: 18,
    paddingHorizontal: 16,
  },
  emptyCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: COLORS.bg,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyCopy: {
    flex: 1,
    gap: 2,
  },
  emptyTitle: {
    fontSize: 14.5,
    fontWeight: "600",
    color: COLORS.inkPrimary,
  },
  emptyText: {
    fontSize: 13,
    color: COLORS.inkMuted,
  },
});
