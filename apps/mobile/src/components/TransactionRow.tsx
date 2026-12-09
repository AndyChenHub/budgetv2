import { Ionicons } from "@expo/vector-icons";
import { formatCents, type BudgetTransaction } from "@budget-app/shared";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { getCategoryVisual } from "../lib/categories";
import { formatMerchantDisplayName } from "../lib/transactions";
import { COLORS, RADIUS, SPACING } from "../theme";

interface TransactionRowProps {
  item: BudgetTransaction;
  currencyCode: string;
  onSort: (tx: BudgetTransaction) => void;
  onEdit: (tx: BudgetTransaction) => void;
  payerName?: string | null;
  payerColor?: string | null;
  showScopeBadge?: boolean;
  /** Inset-grouped presentation inside a day card (draws subtle divider unless last). */
  grouped?: boolean;
  isFirst?: boolean;
  isLast?: boolean;
}

export function TransactionRow({
  item,
  currencyCode,
  onSort,
  onEdit,
  payerName,
  payerColor,
  showScopeBadge = false,
  grouped = false,
  isFirst = false,
  isLast = false,
}: TransactionRowProps) {
  const isRefund = item.amountCents < 0;
  const formattedAmount = isRefund
    ? `+${formatCents(Math.abs(item.amountCents), currencyCode)}`
    : `-${formatCents(item.amountCents, currencyCode)}`;
  const displayMerchant = formatMerchantDisplayName(item.description);
  const vis = getCategoryVisual(item.categoryType);

  const groupedShape = grouped
    ? [
        styles.groupedRow,
        isFirst && styles.groupedFirst,
        isLast && styles.groupedLast,
        !isLast && styles.groupedDivider,
      ]
    : [styles.standaloneRow];

  if (item.status === "inbox") {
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
          <Ionicons name="wallet-outline" size={18} color={COLORS.primary} />
        </View>
        <View style={styles.mid}>
          <Text style={styles.desc} numberOfLines={1}>
            {displayMerchant}
          </Text>
          <Text style={styles.meta} numberOfLines={1}>
            {item.txDate}
            {item.cardLabel ? ` · ${item.cardLabel}` : ""}
            {isRefund ? " · Refund" : ""}
          </Text>
        </View>
        <View style={styles.right}>
          <Text style={[styles.amount, isRefund && styles.amountRefund]}>
            {formattedAmount}
          </Text>
          <View style={styles.sortPill}>
            <Text style={styles.sortPillText}>Classify</Text>
            <Ionicons
              name="arrow-forward"
              size={11}
              color={COLORS.primaryText}
            />
          </View>
        </View>
      </Pressable>
    );
  }

  const metaParts = [
    vis.label,
    payerName || null,
    showScopeBadge && item.budgetScope === "together" ? "Together" : null,
    isRefund ? "Credit" : null,
  ].filter(Boolean);

  return (
    <Pressable
      onPress={() => onEdit(item)}
      style={({ pressed }) => [...groupedShape, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`Inspect ${displayMerchant} ${formattedAmount}`}
    >
      <View style={styles.rowInner}>
        <View style={[styles.iconCircle, { backgroundColor: vis.bg }]}>
          <Ionicons name={vis.icon} size={18} color={vis.color} />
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
          <Text style={[styles.amount, isRefund && styles.amountRefund]}>
            {formattedAmount}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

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
  groupedLast: {
    borderBottomLeftRadius: RADIUS.lg,
    borderBottomRightRadius: RADIUS.lg,
    marginBottom: SPACING.xs,
  },
  groupedDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.divider,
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
    backgroundColor: COLORS.primarySoft,
  },
  mid: {
    flex: 1,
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
    backgroundColor: COLORS.primarySoft,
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
