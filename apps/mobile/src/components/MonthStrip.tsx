import { Pressable, ScrollView, StyleSheet, Text } from "react-native";
import { formatMonthLabel, formatMonthShortLabel } from "../lib/summary";
import { COLORS, RADIUS, SHADOWS, SPACING } from "../theme";

interface MonthStripProps {
  months: ReadonlyArray<string>;
  selectedMonth: string;
  onSelect: (monthKey: string) => void;
  /** Optional horizontal padding to align with screen gutters. */
  horizontalPadding?: number;
}

/**
 * Horizontal pill strip for 1-tap navigation across current and imported
 * historical months (descending `YYYY-MM`).
 */
export function MonthStrip({
  months,
  selectedMonth,
  onSelect,
  horizontalPadding = SPACING.lg,
}: MonthStripProps) {
  const years = new Set(months.map((m) => m.slice(0, 4)));
  const multiYear = years.size > 1;
  const referenceYear = Number(months[0]?.slice(0, 4)) || undefined;

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.scroll}
      contentContainerStyle={[
        styles.row,
        { paddingHorizontal: horizontalPadding },
      ]}
      accessibilityRole="tablist"
    >
      {months.map((monthKey) => {
        const active = monthKey === selectedMonth;
        const label = formatMonthShortLabel(monthKey, {
          includeYear: multiYear || months.length > 6,
          referenceYear,
        });
        return (
          <Pressable
            key={monthKey}
            onPress={() => onSelect(monthKey)}
            style={({ pressed }) => [
              styles.pill,
              active && styles.pillActive,
              pressed && !active && styles.pillPressed,
            ]}
            accessibilityRole="tab"
            aria-selected={active}
            accessibilityState={{ selected: active }}
            accessibilityLabel={formatMonthLabel(monthKey)}
          >
            <Text style={[styles.text, active && styles.textActive]}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flexGrow: 0,
  },
  row: {
    gap: SPACING.sm,
    paddingVertical: 2,
  },
  pill: {
    paddingHorizontal: 13,
    paddingVertical: 6,
    minHeight: 32,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    justifyContent: "center",
    alignItems: "center",
  },
  pillPressed: {
    backgroundColor: COLORS.surfaceSubtle,
  },
  pillActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
    ...SHADOWS.pill,
  },
  text: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
  textActive: {
    color: COLORS.white,
    fontWeight: "700",
  },
});
