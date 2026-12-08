import { Ionicons } from "@expo/vector-icons";
import { formatCents, type BudgetTransaction } from "@budget-app/shared";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { getCategoryVisual } from "../lib/categories";
import { formatFriendlyDateLabel } from "../lib/transactions";
import { COLORS, RADIUS, SHADOWS, SPACING } from "../theme";

interface QuickTriageCardProps {
  pendingItems: ReadonlyArray<BudgetTransaction>;
  categories: ReadonlyArray<string>;
  currencyCode: string;
  todayIso: string;
  onQuickApprove: (tx: BudgetTransaction, category: string) => Promise<void>;
  onDismiss: (tx: BudgetTransaction) => Promise<void>;
  onEditDetails: (tx: BudgetTransaction) => void;
}

/**
 * Rapid 1-tap classification deck for pending Apple Pay / unsorted transactions.
 * Tapping any category immediately approves, logs, and queues the row for Google
 * Sheets sync, then advances straight to the next pending item.
 */
export function QuickTriageCard({
  pendingItems,
  categories,
  currencyCode,
  todayIso,
  onQuickApprove,
  onDismiss,
  onEditDetails,
}: QuickTriageCardProps) {
  const [cursor, setCursor] = useState(0);
  const [busyCategory, setBusyCategory] = useState<string | null>(null);
  const [dismissing, setDismissing] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (pendingItems.length === 0) {
      setCursor(0);
      return;
    }
    if (cursor >= pendingItems.length) {
      setCursor(pendingItems.length - 1);
    }
  }, [pendingItems.length, cursor]);

  if (pendingItems.length === 0) {
    return null;
  }

  const safeIndex = Math.min(cursor, pendingItems.length - 1);
  const current = pendingItems[safeIndex]!;
  const isRefund = current.amountCents < 0;
  const formattedAmount = formatCents(current.amountCents, currencyCode);
  const friendlyDate = formatFriendlyDateLabel(current.txDate, todayIso);
  const busy = busyCategory !== null || dismissing;
  const totalPendingCents = pendingItems.reduce((s, t) => s + t.amountCents, 0);

  async function handlePickCategory(cat: string) {
    if (busy) return;
    setLocalError(null);
    setBusyCategory(cat);
    try {
      await onQuickApprove(current, cat);
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : "Could not save classification.",
      );
    } finally {
      setBusyCategory(null);
    }
  }

  async function handleDismiss() {
    if (busy) return;
    setLocalError(null);
    setDismissing(true);
    try {
      await onDismiss(current);
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : "Could not ignore tap.",
      );
    } finally {
      setDismissing(false);
    }
  }

  return (
    <View style={styles.card}>
      <View style={styles.topBar}>
        <View style={styles.badgeRow}>
          <View style={styles.pulseDot} />
          <Text style={styles.badgeLabel}>
            Classify Pending · {safeIndex + 1} of {pendingItems.length}
          </Text>
        </View>

        {pendingItems.length > 1 ? (
          <View style={styles.navArrows}>
            <Pressable
              onPress={() => {
                setLocalError(null);
                setCursor((prev) =>
                  prev === 0 ? pendingItems.length - 1 : prev - 1,
                );
              }}
              disabled={busy}
              hitSlop={8}
              style={styles.arrowBtn}
              accessibilityRole="button"
              accessibilityLabel="Previous pending transaction"
            >
              <Ionicons
                name="chevron-back"
                size={16}
                color={COLORS.inkSecondary}
              />
            </Pressable>
            <Pressable
              onPress={() => {
                setLocalError(null);
                setCursor((prev) => (prev + 1) % pendingItems.length);
              }}
              disabled={busy}
              hitSlop={8}
              style={styles.arrowBtn}
              accessibilityRole="button"
              accessibilityLabel="Next pending transaction"
            >
              <Ionicons
                name="chevron-forward"
                size={16}
                color={COLORS.inkSecondary}
              />
            </Pressable>
          </View>
        ) : (
          <Text style={styles.queueSum}>
            {formatCents(totalPendingCents, currencyCode)} total
          </Text>
        )}
      </View>

      <View style={styles.txBody}>
        <View style={styles.txInfo}>
          <Text style={styles.merchant} numberOfLines={2}>
            {current.description}
          </Text>
          <View style={styles.metaRow}>
            <Ionicons
              name={
                current.source === "apple_pay_shortcut"
                  ? "wallet-outline"
                  : "create-outline"
              }
              size={13}
              color={COLORS.inkMuted}
            />
            <Text style={styles.metaText} numberOfLines={1}>
              {friendlyDate}
              {current.cardLabel ? ` · ${current.cardLabel}` : ""}
              {isRefund ? " · Refund" : ""}
            </Text>
          </View>
        </View>
        <Text style={[styles.amount, isRefund && styles.amountRefund]}>
          {formattedAmount}
        </Text>
      </View>

      {localError ? (
        <View style={styles.errorStrip} accessibilityRole="alert">
          <Ionicons name="alert-circle" size={14} color={COLORS.danger} />
          <Text style={styles.errorText}>{localError}</Text>
        </View>
      ) : null}

      <Text style={styles.promptLabel}>Tap a category to log &amp; sync</Text>

      <View style={styles.grid}>
        {categories.map((cat) => {
          const vis = getCategoryVisual(cat);
          const isThisBusy = busyCategory === cat;
          return (
            <Pressable
              key={cat}
              onPress={() => void handlePickCategory(cat)}
              disabled={busy}
              style={({ pressed }) => [
                styles.catTile,
                pressed && !busy && {
                  backgroundColor: vis.bg,
                  borderColor: vis.color,
                },
                isThisBusy && {
                  backgroundColor: vis.bg,
                  borderColor: vis.color,
                },
                busy && !isThisBusy && styles.tileDimmed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`Classify as ${vis.label}`}
            >
              <View style={[styles.catIconWrap, { backgroundColor: vis.bg }]}>
                {isThisBusy ? (
                  <ActivityIndicator size="small" color={vis.color} />
                ) : (
                  <Ionicons name={vis.icon} size={17} color={vis.color} />
                )}
              </View>
              <Text style={styles.catLabel} numberOfLines={1}>
                {vis.shortLabel}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.footer}>
        <Pressable
          onPress={() => onEditDetails(current)}
          disabled={busy}
          style={styles.footerBtn}
          accessibilityRole="button"
          accessibilityLabel="Edit pending transaction details"
        >
          <Ionicons
            name="create-outline"
            size={15}
            color={COLORS.inkSecondary}
          />
          <Text style={styles.footerBtnText}>Edit details</Text>
        </Pressable>

        <View style={styles.footerDivider} />

        <Pressable
          onPress={() => void handleDismiss()}
          disabled={busy}
          style={styles.footerBtn}
          accessibilityRole="button"
          accessibilityLabel="Ignore pending transaction"
        >
          {dismissing ? (
            <ActivityIndicator size="small" color={COLORS.inkMuted} />
          ) : (
            <Ionicons
              name="eye-off-outline"
              size={15}
              color={COLORS.inkMuted}
            />
          )}
          <Text style={styles.footerBtnMuted}>
            {dismissing ? "Ignoring…" : "Ignore tap"}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    padding: SPACING.lg,
    borderWidth: 1.5,
    borderColor: COLORS.primaryBorder,
    gap: SPACING.md,
    ...SHADOWS.elevated,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  badgeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    backgroundColor: COLORS.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  pulseDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: COLORS.primary,
  },
  badgeLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.primaryText,
    letterSpacing: 0.2,
    textTransform: "uppercase",
    fontVariant: ["tabular-nums"],
  },
  queueSum: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  navArrows: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  arrowBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: COLORS.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  txBody: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: SPACING.md,
    paddingTop: 2,
  },
  txInfo: {
    flex: 1,
    gap: 4,
  },
  merchant: {
    fontSize: 19,
    fontWeight: "800",
    color: COLORS.ink,
    letterSpacing: -0.3,
    lineHeight: 24,
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  metaText: {
    fontSize: 13,
    color: COLORS.inkMuted,
    fontWeight: "500",
    flex: 1,
  },
  amount: {
    fontSize: 23,
    fontWeight: "800",
    color: COLORS.ink,
    letterSpacing: -0.4,
    fontVariant: ["tabular-nums"],
  },
  amountRefund: {
    color: COLORS.success,
  },
  errorStrip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: COLORS.dangerSoft,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.sm,
  },
  errorText: {
    flex: 1,
    fontSize: 12,
    color: COLORS.danger,
    fontWeight: "600",
  },
  promptLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.inkMuted,
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  catTile: {
    width: "23%",
    flexGrow: 1,
    minWidth: 62,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 9,
    paddingHorizontal: 4,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceMuted,
    gap: 5,
    minHeight: 64,
  },
  tileDimmed: {
    opacity: 0.45,
  },
  catIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  catLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.ink,
    textAlign: "center",
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    borderTopWidth: 1,
    borderTopColor: COLORS.divider,
    paddingTop: SPACING.sm,
    marginTop: 2,
  },
  footerBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 8,
    minHeight: 38,
  },
  footerDivider: {
    width: 1,
    height: 18,
    backgroundColor: COLORS.divider,
  },
  footerBtnText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  footerBtnMuted: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkMuted,
  },
});
