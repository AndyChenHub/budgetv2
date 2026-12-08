import { Fragment } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import {
  formatCompactCents,
  formatMonthLabel,
  type MonthlyTrendPoint,
} from "../lib/summary";
import { COLORS, RADIUS, SHADOWS, SPACING } from "../theme";

interface MonthlyTrendChartProps {
  points: ReadonlyArray<MonthlyTrendPoint>;
  selectedMonth: string;
  onSelectMonth: (monthKey: string) => void;
}

const CHART_HEIGHT = 128;

function getSkippedMonthCount(prevKey: string, currKey: string): number {
  const [py, pm] = prevKey.split("-").map(Number);
  const [cy, cm] = currKey.split("-").map(Number);
  if (!py || !pm || !cy || !cm) return 0;
  return Math.max(0, (cy - py) * 12 + (cm - pm) - 1);
}

/**
 * Pure React Native vertical bar chart comparing historical monthly spend.
 * Tapping any bar selects that month across the Summary screen.
 */
export function MonthlyTrendChart({
  points,
  selectedMonth,
  onSelectMonth,
}: MonthlyTrendChartProps) {
  if (points.length === 0) return null;

  const budgetCents = points[0]?.budgetCents ?? 0;
  const maxActual = Math.max(0, ...points.map((p) => Math.max(0, p.totalCents)));
  const showBudgetLine =
    budgetCents > 0 && maxActual >= Math.round(budgetCents * 0.45);
  const maxSpend = Math.max(
    100,
    showBudgetLine ? budgetCents : 0,
    maxActual > 0 ? Math.round(maxActual * 1.1) : 100,
  );
  const budgetLineBottom =
    showBudgetLine
      ? Math.round((budgetCents / maxSpend) * CHART_HEIGHT)
      : null;
  const scrollable = points.length > 6;

  const bars = (
    <View style={[styles.barsWrap, !scrollable && styles.barsFit]}>
      {budgetLineBottom !== null && budgetLineBottom > 4 ? (
        <View
          pointerEvents="none"
          style={[styles.budgetLine, { bottom: 24 + budgetLineBottom }]}
        />
      ) : null}

      {points.map((pt, idx) => {
        const prevPt = idx > 0 ? points[idx - 1] : null;
        const skippedMonths = prevPt
          ? getSkippedMonthCount(prevPt.monthKey, pt.monthKey)
          : 0;
        const selected = pt.monthKey === selectedMonth;
        const posCents = Math.max(0, pt.totalCents);
        const barH =
          posCents === 0
            ? 4
            : Math.max(12, Math.round((posCents / maxSpend) * CHART_HEIGHT));
        const fillColor = selected
          ? pt.isOverBudget
            ? COLORS.dangerMark
            : COLORS.tint
          : pt.isOverBudget
            ? "#F5B8BC"
            : COLORS.separator;

        return (
          <Fragment key={pt.monthKey}>
            {skippedMonths > 0 ? (
              <View
                style={styles.gapCol}
                accessible
                accessibilityLabel={`${skippedMonths} empty month${skippedMonths === 1 ? "" : "s"} omitted`}
              >
                <View style={styles.gapLine} />
                <Text style={styles.gapLabel} numberOfLines={1}>
                  {skippedMonths}m
                </Text>
              </View>
            ) : null}
            <Pressable
              onPress={() => onSelectMonth(pt.monthKey)}
              style={[styles.col, scrollable ? styles.colFixed : styles.colFlex]}
              accessibilityRole="button"
              aria-pressed={selected}
              accessibilityState={{ selected }}
              accessibilityLabel={`${formatMonthLabel(pt.monthKey)}: ${formatCompactCents(pt.totalCents)}`}
            >
              <View style={styles.trackArea}>
                <Text
                  style={[styles.valLabel, selected && styles.valLabelActive]}
                  numberOfLines={1}
                >
                  {pt.totalCents === 0 ? "—" : formatCompactCents(pt.totalCents)}
                </Text>
                <View
                  style={[
                    styles.bar,
                    { height: barH, backgroundColor: fillColor },
                    selected && styles.barSelected,
                  ]}
                />
              </View>
              <Text
                style={[styles.monthLabel, selected && styles.monthLabelActive]}
                numberOfLines={1}
              >
                {pt.shortLabel}
              </Text>
            </Pressable>
          </Fragment>
        );
      })}
    </View>
  );

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>Monthly Trend</Text>
          <Text style={styles.sub}>
            Tap any month to inspect · {points.length} month
            {points.length === 1 ? "" : "s"}
          </Text>
        </View>
        {budgetCents > 0 ? (
          <View style={styles.legend}>
            {showBudgetLine ? <View style={styles.legendDash} /> : null}
            <Text style={styles.legendText}>
              Cap {formatCompactCents(budgetCents)}
            </Text>
          </View>
        ) : null}
      </View>

      {scrollable ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
        >
          {bars}
        </ScrollView>
      ) : (
        bars
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    padding: SPACING.lg,
    gap: SPACING.md,
    ...SHADOWS.card,
  },
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.2,
  },
  sub: {
    fontSize: 12,
    color: COLORS.inkMuted,
    marginTop: 2,
  },
  legend: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: COLORS.surfaceSubtle,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  legendDash: {
    width: 10,
    height: 2,
    backgroundColor: COLORS.inkMuted,
    borderRadius: 1,
  },
  legendText: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
  scrollContent: {
    paddingRight: SPACING.xs,
  },
  barsWrap: {
    flexDirection: "row",
    alignItems: "flex-end",
    position: "relative",
    paddingTop: 4,
    gap: 6,
  },
  barsFit: {
    width: "100%",
  },
  budgetLine: {
    position: "absolute",
    left: 0,
    right: 0,
    borderTopWidth: 1,
    borderStyle: "dashed",
    borderColor: COLORS.inkSubtle,
    opacity: 0.7,
    zIndex: 1,
  },
  col: {
    alignItems: "center",
    gap: 6,
    zIndex: 2,
  },
  colFlex: {
    flex: 1,
  },
  colFixed: {
    width: 52,
  },
  gapCol: {
    width: 24,
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 6,
    zIndex: 2,
  },
  gapLine: {
    height: CHART_HEIGHT * 0.55,
    width: 0,
    borderLeftWidth: 1,
    borderStyle: "dashed",
    borderColor: COLORS.separator,
    marginBottom: 4,
  },
  gapLabel: {
    fontSize: 11,
    fontWeight: "500",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
    minHeight: 18,
  },
  valLabel: {
    fontSize: 11,
    fontWeight: "500",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
    minHeight: 15,
  },
  valLabelActive: {
    color: COLORS.ink,
    fontWeight: "700",
  },
  trackArea: {
    height: CHART_HEIGHT + 20,
    justifyContent: "flex-end",
    alignItems: "center",
    width: "100%",
    gap: 4,
  },
  bar: {
    width: "68%",
    maxWidth: 34,
    minWidth: 18,
    borderTopLeftRadius: 7,
    borderTopRightRadius: 7,
    borderBottomLeftRadius: 3,
    borderBottomRightRadius: 3,
  },
  barSelected: {
    width: "76%",
    maxWidth: 38,
  },
  monthLabel: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.inkMuted,
    minHeight: 18,
  },
  monthLabelActive: {
    color: COLORS.primaryText,
    fontWeight: "700",
  },
});
