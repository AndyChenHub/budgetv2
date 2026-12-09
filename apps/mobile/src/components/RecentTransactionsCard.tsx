import {
  formatCents,
  type BudgetTransaction,
  type CategoryStyle,
  type Member,
} from "@budget-app/shared";
import { memo, useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { getCategoryVisual } from "../lib/categories";
import { getMemberSummaryColors, isIncomeTransaction } from "../lib/summary";
import {
  formatMerchantDisplayName,
  formatRecentTransactionTimestamp,
} from "../lib/transactions";
import {
  COLORS,
  RADIUS,
  SHADOWS,
  SPACING,
  buildUniqueMemberLabels,
} from "../theme";
import { Ionicons } from "./Icon";
import { SpringPressable } from "./Motion";

interface RecentTransactionsCardProps {
  /** Logged transactions for the active Home scope, already sorted newest-first. */
  items: ReadonlyArray<BudgetTransaction>;
  members?: ReadonlyArray<Member>;
  categoryStyles?: Record<string, CategoryStyle>;
  showPayer?: boolean;
  showScopeBadge?: boolean;
  heading?: string;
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
 * crisp white rounded container with circular icon badges, merchant over
 * category and timestamp, right-aligned signed amounts, and inset iOS hairline separators.
 */
export const RecentTransactionsCard = memo(function RecentTransactionsCard({
  items,
  members = [],
  categoryStyles,
  showPayer = false,
  showScopeBadge = false,
  heading = "Recent Transactions",
  currencyCode,
  todayIso,
  maxItems = 5,
  monthLabel,
  onPressItem,
  onViewAll,
}: RecentTransactionsCardProps) {
  const visible = items.slice(0, Math.max(1, maxItems));
  const memberLookup = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members],
  );
  const memberLabels = useMemo(
    () => buildUniqueMemberLabels(members),
    [members],
  );

  return (
    <View style={styles.section}>
      <View style={styles.header}>
        <Text
          style={styles.heading}
          accessibilityRole="header"
          numberOfLines={1}
        >
          {heading}
        </Text>
        {items.length > 0 ? (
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
        ) : null}
      </View>

      <View style={styles.cardShadow}>
      <View style={styles.card}>
        {visible.length === 0 ? (
          <View style={styles.empty}>
            <View style={styles.emptyCircle}>
              <Ionicons
                name="receipt-outline"
                size={19}
                color={COLORS.inkSubtle}
                importantForAccessibility="no"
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
            const isRefund = tx.amountCents < 0;
            const formatted = isRefund
              ? `+${formatCents(Math.abs(tx.amountCents), currencyCode)}`
              : `−${formatCents(tx.amountCents, currencyCode)}`;
            const vis = getCategoryVisual(tx.categoryType, categoryStyles);
            const displayMerchant = formatMerchantDisplayName(tx.description);
            const payer = showPayer ? memberLookup.get(tx.memberId) : undefined;
            const payerLabel = payer
              ? (memberLabels.get(payer.id) ?? payer.displayName)
              : null;
            const payerColor = payer ? getMemberSummaryColors(payer).color : null;
            const isIncome = isIncomeTransaction(tx);
            const subtitle = [
              isIncome ? "Income" : vis.shortLabel,
              payerLabel,
              showScopeBadge && tx.budgetScope === "together" ? "Together" : null,
              isRefund && !isIncome ? "Refund" : null,
              formatRecentTransactionTimestamp(tx, todayIso),
            ]
              .filter(Boolean)
              .join(" · ");
            const isLast = idx === visible.length - 1;

            return (
              <View key={tx.id}>
                <SpringPressable
                  onPress={() => onPressItem(tx)}
                  scaleTo={0.985}
                  haptic="selection"
                  contentStyle={styles.row}
                  accessibilityRole="button"
                  accessibilityLabel={`${displayMerchant}, ${subtitle}, ${formatted}`}
                >
                  <View
                    style={[styles.iconCircle, { backgroundColor: vis.bg }]}
                  >
                    <Ionicons
                      name={vis.icon}
                      size={20}
                      color={vis.color}
                      importantForAccessibility="no"
                    />
                  </View>

                  <View style={styles.mid}>
                    <Text style={styles.title} numberOfLines={1}>
                      {displayMerchant}
                    </Text>
                    <View style={styles.subRow}>
                      {payer && payerColor ? (
                        <View
                          style={[styles.payerDot, { backgroundColor: payerColor }]}
                        />
                      ) : null}
                      <Text style={styles.subtitle} numberOfLines={1}>
                        {subtitle}
                      </Text>
                    </View>
                  </View>

                  <Text
                    style={[styles.amount, isRefund && styles.amountCredit]}
                    numberOfLines={1}
                  >
                    {formatted}
                  </Text>
                </SpringPressable>
                {!isLast ? <View style={styles.insetDivider} /> : null}
              </View>
            );
          })
        )}
      </View>
      </View>
    </View>
  );
});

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
    flex: 1,
    minWidth: 0,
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
    fontWeight: "600",
    color: COLORS.primary,
  },
  pressedLink: {
    opacity: 0.55,
  },
  cardShadow: {
    borderRadius: RADIUS.xl,
    ...SHADOWS.card,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 15,
    gap: 13,
    minHeight: 58,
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
  payerDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  subtitle: {
    flexShrink: 1,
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
