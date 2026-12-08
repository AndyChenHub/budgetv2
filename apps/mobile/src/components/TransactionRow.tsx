import { Ionicons } from "@expo/vector-icons";
import { formatCents, type BudgetTransaction } from "@budget-app/shared";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { COLORS, RADIUS, SPACING } from "../theme";
import { SyncBadge } from "./SyncBadge";

interface TransactionRowProps {
  item: BudgetTransaction;
  currencyCode: string;
  onSort: (tx: BudgetTransaction) => void;
  onEdit: (tx: BudgetTransaction) => void;
  onRetrySync: (transactionId: string) => void;
}

export function TransactionRow({
  item,
  currencyCode,
  onSort,
  onEdit,
  onRetrySync,
}: TransactionRowProps) {
  const isRefund = item.amountCents < 0;
  const formattedAmount = formatCents(item.amountCents, currencyCode);

  if (item.status === "inbox") {
    return (
      <Pressable
        onPress={() => onSort(item)}
        style={[styles.row, styles.unsortedRow]}
        accessibilityRole="button"
        accessibilityLabel={`Sort ${item.description} ${formattedAmount}`}
      >
        <View style={styles.rowTop}>
          <Text style={styles.desc} numberOfLines={1}>
            {item.description}
          </Text>
          <Text style={[styles.amount, isRefund && styles.amountRefund]}>
            {formattedAmount}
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

  const metaLine = `${item.txDate} · ${item.categoryType ?? "UNCATEGORISED"}${
    isRefund ? " · Refund" : ""
  }`;

  // Keep the interactive retry SyncBadge as a sibling of the edit Pressable so
  // React Native Web never renders an invalid nested <button> inside <button>.
  if (item.syncStatus === "failed") {
    return (
      <View style={[styles.row, styles.failedRow]}>
        <Pressable
          onPress={() => onEdit(item)}
          style={styles.editArea}
          accessibilityRole="button"
          accessibilityLabel={`Edit ${item.description} ${formattedAmount}`}
        >
          <View style={styles.rowTop}>
            <Text style={styles.desc} numberOfLines={1}>
              {item.description}
            </Text>
            <Text style={[styles.amount, isRefund && styles.amountRefund]}>
              {formattedAmount}
            </Text>
          </View>
          <Text style={styles.meta} numberOfLines={1}>
            {metaLine}
          </Text>
        </Pressable>

        <View style={styles.retryRow}>
          <Text style={styles.retryErrorText} numberOfLines={1}>
            {item.syncError ?? "Google Sheets sync failed"}
          </Text>
          <SyncBadge
            status="failed"
            onRetry={() => onRetrySync(item.id)}
          />
        </View>
      </View>
    );
  }

  return (
    <Pressable
      onPress={() => onEdit(item)}
      style={styles.row}
      accessibilityRole="button"
      accessibilityLabel={`Edit ${item.description} ${formattedAmount}`}
    >
      <View style={styles.rowTop}>
        <Text style={styles.desc} numberOfLines={1}>
          {item.description}
        </Text>
        <Text style={[styles.amount, isRefund && styles.amountRefund]}>
          {formattedAmount}
        </Text>
      </View>

      <View style={styles.rowBottom}>
        <Text style={styles.meta} numberOfLines={1}>
          {metaLine}
        </Text>
        <SyncBadge status={item.syncStatus} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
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
  failedRow: {
    borderLeftWidth: 3,
    borderLeftColor: COLORS.danger,
  },
  editArea: {
    gap: 4,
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
  retryRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    paddingTop: SPACING.xs,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  retryErrorText: {
    flex: 1,
    fontSize: 11,
    color: COLORS.danger,
    fontWeight: "500",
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
});
