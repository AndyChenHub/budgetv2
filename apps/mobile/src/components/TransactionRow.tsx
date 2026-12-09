import {
  formatCents,
  type BudgetTransaction,
  type CategoryStyle,
} from "@budget-app/shared";
import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { getCategoryVisual } from "../lib/categories";
import { getLocalTodayIso } from "../lib/id";
import { isIncomeTransaction } from "../lib/summary";
import {
  formatMerchantDisplayName,
  formatRecentTransactionTimestamp,
} from "../lib/transactions";
import { COLORS, RADIUS, SPACING } from "../theme";
import { Ionicons } from "./Icon";

interface TransactionRowProps {
  item: BudgetTransaction;
  currencyCode: string;
  onSort: (tx: BudgetTransaction) => void;
  onEdit: (tx: BudgetTransaction) => void;
  payerName?: string | null;
  payerColor?: string | null;
  showScopeBadge?: boolean;
  categoryStyles?: Record<string, CategoryStyle>;
  todayIso?: string;
  /** Inset-grouped presentation inside a day card (draws subtle divider unless last). */
  grouped?: boolean;
  isFirst?: boolean;
  isLast?: boolean;
}

export const TransactionRow = memo(function TransactionRow({
  item,
  currencyCode,
  onSort,
  onEdit,
  payerName,
  payerColor,
  showScopeBadge = false,
  categoryStyles,
  todayIso,
  grouped = false,
  isFirst = false,
  isLast = false,
}: TransactionRowProps) {
  const isRefund = item.amountCents < 0;
  const formattedAmount = isRefund
    ? `+${formatCents(Math.abs(item.amountCents), currencyCode)}`
    : `−${formatCents(item.amountCents, currencyCode)}`;
  const displayMerchant = formatMerchantDisplayName(item.description);
  const vis = getCategoryVisual(item.categoryType, categoryStyles);

  if (item.status === "inbox") {
    const inboxTime = formatRecentTransactionTimestamp(
      item,
      todayIso ?? getLocalTodayIso(),
    );
    return (
      <Pressable
        onPress={() => onSort(item)}
        style={({ pressed }) => [
          styles.standaloneRow,
          styles.unsortedRow,
          pressed && styles.pressed,
        ]}
        accessibilityRole="button"
        accessibilityLabel={`Sort ${displayMerchant} ${formattedAmount}`}
      >
        <View style={[styles.iconCircle, styles.inboxIcon]}>
          <Ionicons
            name="wallet-outline"
            size={18}
            color={COLORS.primary}
            importantForAccessibility="no"
          />
        </View>
        <View style={styles.mid}>
          <Text style={styles.desc} numberOfLines={1}>
            {displayMerchant}
          </Text>
          <Text style={styles.meta} numberOfLines={1}>
            {inboxTime}
            {item.cardLabel ? ` · ${item.cardLabel}` : ""}
            {isRefund ? " · Refund" : ""}
          </Text>
        </View>
        <View style={styles.right}>
          <Text
            style={[styles.amount, isRefund && styles.amountRefund]}
            numberOfLines={1}
          >
            {formattedAmount}
          </Text>
          <View style={styles.sortPill}>
            <Text style={styles.sortPillText}>Classify</Text>
            <Ionicons
              name="arrow-forward"
              size={11}
              color={COLORS.primaryText}
              importantForAccessibility="no"
            />
          </View>
        </View>
      </Pressable>
    );
  }

  const isIncome = isIncomeTransaction(item);
  const metaParts = [
    vis.label,
    payerName || null,
    showScopeBadge && item.budgetScope === "together" ? "Together" : null,
    isRefund && !isIncome ? "Refund" : null,
  ].filter(Boolean);

  return (
    <View style={[grouped && isFirst && styles.groupedFirstWrap, grouped && isLast && styles.groupedLastWrap]}>
      <Pressable
        onPress={() => onEdit(item)}
        style={({ pressed }) => [
          grouped
            ? [
                styles.groupedRow,
                isFirst && styles.groupedFirst,
                isLast && styles.groupedLast,
              ]
            : styles.standaloneRow,
          pressed && styles.pressed,
        ]}
        accessibilityRole="button"
        accessibilityLabel={`Inspect ${displayMerchant} ${formattedAmount}`}
      >
        <View style={styles.rowInner}>
          <View style={[styles.iconCircle, { backgroundColor: vis.bg }]}>
            <Ionicons
              name={vis.icon}
              size={18}
              color={vis.color}
              importantForAccessibility="no"
            />
          </View>
          <View style={styles.mid}>
            <Text style={styles.desc} numberOfLines={1}>
              {displayMerchant}
            </Text>
            <View style={styles.metaLine}>
              {payerName && payerColor ? (
                <View style={[styles.payerDot, { backgroundColor: payerColor }]} />
              ) : null}
              <Text style={styles.meta} numberOfLines={1}>
                {metaParts.join(" · ")}
              </Text>
            </View>
          </View>
          <View style={styles.right}>
            <Text
              style={[styles.amount, isRefund && styles.amountRefund]}
              numberOfLines={1}
            >
              {formattedAmount}
            </Text>
          </View>
        </View>
      </Pressable>
      {grouped && !isLast ? (
        <View style={styles.insetDividerBg}>
          <View style={styles.insetDivider} />
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  standaloneRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: SPACING.md,
    marginBottom: SPACING.sm,
  },
  groupedRow: {
    backgroundColor: COLORS.surface,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  groupedFirst: {
    borderTopLeftRadius: RADIUS.lg,
    borderTopRightRadius: RADIUS.lg,
  },
  groupedFirstWrap: {
    borderTopLeftRadius: RADIUS.lg,
    borderTopRightRadius: RADIUS.lg,
  },
  groupedLastWrap: {
    marginBottom: SPACING.xs,
  },
  groupedLast: {
    borderBottomLeftRadius: RADIUS.lg,
    borderBottomRightRadius: RADIUS.lg,
  },
  insetDividerBg: {
    backgroundColor: COLORS.surface,
  },
  insetDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
    marginLeft: 64,
  },
  pressed: {
    backgroundColor: COLORS.surfaceMuted,
  },
  rowInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
    flex: 1,
  },
  unsortedRow: {
    backgroundColor: COLORS.primarySoft,
    borderColor: COLORS.primaryBorder,
  },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  inboxIcon: {
    backgroundColor: COLORS.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.primaryBorder,
  },
  mid: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  desc: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.ink,
    letterSpacing: -0.1,
  },
  metaLine: {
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
  meta: {
    fontSize: 12,
    color: COLORS.inkMuted,
    flexShrink: 1,
    fontVariant: ["tabular-nums"],
  },
  right: {
    alignItems: "flex-end",
    gap: 3,
    flexShrink: 0,
  },
  amount: {
    fontSize: 15,
    fontWeight: "700",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
    letterSpacing: -0.2,
  },
  amountRefund: {
    color: COLORS.success,
  },
  sortPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: COLORS.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.primaryBorder,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  sortPillText: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.primaryText,
  },
});
