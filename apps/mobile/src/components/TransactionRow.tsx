import { Ionicons } from "@expo/vector-icons";
import { formatCents, type BudgetTransaction } from "@budget-app/shared";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { getCategoryVisual } from "../lib/categories";
import { formatMerchantDisplayName } from "../lib/transactions";
import { COLORS, RADIUS, SPACING } from "../theme";
import { SyncBadge } from "./SyncBadge";

interface TransactionRowProps {
  item: BudgetTransaction;
  currencyCode: string;
  onSort: (tx: BudgetTransaction) => void;
  onEdit: (tx: BudgetTransaction) => void;
  onRetrySync: (transactionId: string) => void;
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
  onRetrySync,
  grouped = false,
  isFirst = false,
  isLast = false,
}: TransactionRowProps) {
  const isRefund = item.amountCents < 0;
  const isFromSheet = item.source === "sheet_import";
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
    isRefund ? "Refund" : null,
    isFromSheet
      ? item.cardLabel
        ? `Sheet · ${item.cardLabel}`
        : "From Sheet"
      : item.syncStatus === "pending" || item.syncStatus === "processing"
        ? null
        : null,
  ].filter(Boolean);

  // Keep the interactive retry SyncBadge as a sibling of the edit Pressable so
  // React Native Web never renders an invalid nested <button> inside <button>.
  if (item.syncStatus === "failed") {
    return (
      <View style={[...groupedShape, styles.failedWrap]}>
        <Pressable
          onPress={() => onEdit(item)}
          style={({ pressed }) => [styles.rowInner, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={`Edit ${displayMerchant} ${formattedAmount}`}
        >
          <View style={[styles.iconCircle, { backgroundColor: COLORS.dangerSoft }]}>
            <Ionicons name={vis.icon} size={18} color={COLORS.danger} />
          </View>
          <View style={styles.mid}>
            <Text style={styles.desc} numberOfLines={1}>
              {displayMerchant}
            </Text>
            <Text style={styles.meta} numberOfLines={1}>
              {metaParts.join(" · ")}
            </Text>
          </View>
          <View style={styles.right}>
            <Text style={[styles.amount, isRefund && styles.amountRefund]}>
              {formattedAmount}
            </Text>
          </View>
        </Pressable>

        <View style={styles.retryStrip}>
          <Text style={styles.retryErrorText} numberOfLines={1}>
            {item.syncError ?? "Google Sheets sync failed"}
          </Text>
          <SyncBadge status="failed" onRetry={() => onRetrySync(item.id)} />
        </View>
      </View>
    );
  }

  const showStatusBadge =
    item.syncStatus === "pending" ||
    item.syncStatus === "processing" ||
    (!isFromSheet && item.syncStatus === "not_synced");

  return (
    <Pressable
      onPress={() => onEdit(item)}
      style={({ pressed }) => [...groupedShape, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`${isFromSheet ? "View" : "Edit"} ${displayMerchant} ${formattedAmount}`}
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
            <Text style={styles.meta} numberOfLines={1}>
              {metaParts.join(" · ")}
            </Text>
            {isFromSheet ? (
              <Ionicons
                name="document-text-outline"
                size={11}
                color={COLORS.inkSubtle}
              />
            ) : item.syncStatus === "synced" ? (
              <Ionicons
                name="checkmark-circle"
                size={13}
                color={COLORS.tint}
              />
            ) : null}
          </View>
        </View>
        <View style={styles.right}>
          <Text style={[styles.amount, isRefund && styles.amountRefund]}>
            {formattedAmount}
          </Text>
          {showStatusBadge ? <SyncBadge status={item.syncStatus} /> : null}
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
  failedWrap: {
    gap: SPACING.sm,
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
    gap: 4,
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
  retryStrip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    backgroundColor: COLORS.dangerSoft,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
  },
  retryErrorText: {
    flex: 1,
    fontSize: 11,
    color: COLORS.danger,
    fontWeight: "600",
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
