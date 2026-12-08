import { Pressable, StyleSheet, Text, View } from "react-native";
import type { SyncStatus } from "@budget-app/shared";
import { COLORS, RADIUS, SPACING } from "../theme";

interface SyncBadgeProps {
  status: SyncStatus;
  onRetry?: () => void;
  fromSheet?: boolean;
}

const BADGE_MAP: Record<
  SyncStatus,
  { label: string; bg: string; fg: string; dot: string }
> = {
  synced: {
    label: "Synced",
    bg: COLORS.successSoft,
    fg: COLORS.success,
    dot: COLORS.success,
  },
  pending: {
    label: "Queued",
    bg: COLORS.warningSoft,
    fg: COLORS.warning,
    dot: COLORS.warning,
  },
  processing: {
    label: "Syncing",
    bg: COLORS.infoSoft,
    fg: COLORS.info,
    dot: COLORS.info,
  },
  failed: {
    label: "Retry sync",
    bg: COLORS.dangerSoft,
    fg: COLORS.danger,
    dot: COLORS.danger,
  },
  not_synced: {
    label: "Pending",
    bg: COLORS.surfaceSubtle,
    fg: COLORS.inkMuted,
    dot: COLORS.inkMuted,
  },
};

export function SyncBadge({ status, onRetry, fromSheet }: SyncBadgeProps) {
  const cfg = fromSheet
    ? {
        label: "Sheet",
        bg: COLORS.surfaceSubtle,
        fg: COLORS.inkSecondary,
        dot: COLORS.primary,
      }
    : BADGE_MAP[status];

  const content = (
    <View style={[styles.badge, { backgroundColor: cfg.bg }]}>
      <View style={[styles.dot, { backgroundColor: cfg.dot }]} />
      <Text style={[styles.label, { color: cfg.fg }]}>{cfg.label}</Text>
    </View>
  );

  if (status === "failed" && onRetry) {
    return (
      <Pressable
        onPress={onRetry}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel="Retry Google Sheets sync"
      >
        {content}
      </Pressable>
    );
  }

  return content;
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: SPACING.sm,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    gap: 5,
    alignSelf: "flex-start",
  },
  dot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  label: {
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.15,
  },
});
