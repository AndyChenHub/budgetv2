import * as Haptics from "expo-haptics";
import { Fragment, useEffect, useRef, type ComponentRef } from "react";
import {
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  formatCompactCents,
  formatMonthLabel,
  getMemberSummaryColors,
  type MonthlyTrendPoint,
} from "../lib/summary";
import { COLORS, MOTION, RADIUS, SHADOWS, SPACING } from "../theme";
import { useReducedMotion } from "./Motion";

export interface TrendLegendMember {
  memberId: string;
  displayName: string;
  color: string;
}

interface MonthlyTrendChartProps {
  points: ReadonlyArray<MonthlyTrendPoint>;
  selectedMonth: string;
  onSelectMonth: (monthKey: string) => void;
  /** Stacked multi-member color split mode (used in the combined `All` view). */
  stackedByMember?: boolean;
  /** Optional scoped bar colors when focused on one member or Together. */
  accentColor?: string;
  mutedAccentColor?: string;
  /** Legend chips shown under the subtitle in combined `All` mode. */
  legendMembers?: ReadonlyArray<TrendLegendMember>;
}

const CHART_HEIGHT = 148;

function getSkippedMonthCount(prevKey: string, currKey: string): number {
  const [py, pm] = prevKey.split("-").map(Number);
  const [cy, cm] = currKey.split("-").map(Number);
  if (!py || !pm || !cy || !cm) return 0;
  return Math.max(0, (cy - py) * 12 + (cm - pm) - 1);
}

interface AnimatedTrendColumnProps {
  point: MonthlyTrendPoint;
  barH: number;
  fillColor: string;
  stackedByMember: boolean;
  selected: boolean;
  scrollable: boolean;
  reducedMotion: boolean;
  onSelect: (monthKey: string) => void;
}

function AnimatedTrendColumn({
  point,
  barH,
  fillColor,
  stackedByMember,
  selected,
  scrollable,
  reducedMotion,
  onSelect,
}: AnimatedTrendColumnProps) {
  const growAnim = useRef(new Animated.Value(1)).current;
  const pressScale = useRef(new Animated.Value(1)).current;
  const pillScale = useRef(new Animated.Value(1)).current;
  const prevBarHRef = useRef(barH);
  const prevSelectedRef = useRef(selected);

  useEffect(() => {
    const prev = prevBarHRef.current;
    prevBarHRef.current = barH;
    if (reducedMotion || prev === barH || barH <= 4) {
      growAnim.setValue(1);
      return;
    }
    const startRatio = Math.max(0.32, Math.min(1.45, prev / barH));
    growAnim.setValue(startRatio);
    Animated.spring(growAnim, {
      toValue: 1,
      tension: MOTION.pillTension,
      friction: MOTION.pillFriction,
      useNativeDriver: true,
    }).start();
  }, [barH, reducedMotion, growAnim]);

  useEffect(() => {
    const wasSelected = prevSelectedRef.current;
    prevSelectedRef.current = selected;
    if (!wasSelected && selected && !reducedMotion) {
      pillScale.setValue(0.86);
      Animated.spring(pillScale, {
        toValue: 1,
        tension: MOTION.pressTension,
        friction: 19,
        useNativeDriver: true,
      }).start();
    } else {
      pillScale.setValue(1);
    }
  }, [selected, reducedMotion, pillScale]);

  const translateY = growAnim.interpolate({
    inputRange: [0, 1, 1.5],
    outputRange: [barH / 2, 0, -barH / 4],
  });

  function setPressed(isDown: boolean) {
    if (reducedMotion) {
      pressScale.setValue(1);
      return;
    }
    Animated.spring(pressScale, {
      toValue: isDown ? 0.94 : 1,
      tension: MOTION.pressTension,
      friction: MOTION.pressFriction,
      useNativeDriver: true,
    }).start();
  }

  const labelText =
    point.totalCents === 0
      ? "—"
      : point.totalCents < 0
        ? `+${formatCompactCents(Math.abs(point.totalCents))}`
        : formatCompactCents(point.totalCents);
  const positiveSlices = stackedByMember
    ? point.byMember.filter((s) => s.totalCents > 0)
    : [];
  const renderStacked = barH > 4 && positiveSlices.length > 0;

  return (
    <Pressable
      onPress={() => {
        if (!selected) {
          void Haptics.selectionAsync().catch(() => undefined);
        }
        onSelect(point.monthKey);
      }}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={[styles.col, scrollable ? styles.colFixed : styles.colFlex]}
      accessibilityRole="button"
      aria-pressed={selected}
      accessibilityState={{ selected }}
      accessibilityLabel={`${formatMonthLabel(point.monthKey)}: ${labelText === "—" ? "no spending" : labelText}`}
    >
      <Animated.View
        style={[styles.colInner, { transform: [{ scale: pressScale }] }]}
      >
        <View style={styles.trackArea}>
          {selected ? (
            <Animated.View
              style={[
                styles.valPill,
                point.isOverBudget && styles.valPillOver,
                { transform: [{ scale: pillScale }] },
              ]}
            >
              <Text style={styles.valPillText} numberOfLines={1}>
                {labelText}
              </Text>
            </Animated.View>
          ) : (
            <Text style={styles.valLabel} numberOfLines={1}>
              {labelText}
            </Text>
          )}
          <Animated.View
            style={[
              styles.bar,
              barH <= 4 && styles.barStub,
              renderStacked && styles.barStacked,
              {
                height: barH,
                backgroundColor: renderStacked ? "transparent" : fillColor,
                transform: [{ translateY }, { scaleY: growAnim }],
              },
              selected && styles.barSelected,
            ]}
          >
            {renderStacked
              ? // Render reversed inside column-reverse so member ordering stays grounded consistently at the bottom.
                positiveSlices.map((slice, sIdx) => {
                  const pal = getMemberSummaryColors(slice);
                  const segColor = selected ? pal.vivid : pal.muted;
                  return (
                    <View
                      key={slice.memberId}
                      style={[
                        styles.stackSeg,
                        {
                          flexGrow: Math.max(slice.totalCents, 1),
                          backgroundColor: segColor,
                        },
                        sIdx > 0 && styles.stackSegGap,
                      ]}
                    />
                  );
                })
              : null}
          </Animated.View>
        </View>
        <Text
          style={[styles.monthLabel, selected && styles.monthLabelActive]}
          numberOfLines={1}
        >
          {point.shortLabel}
        </Text>
      </Animated.View>
    </Pressable>
  );
}

/**
 * Pure React Native vertical bar chart comparing historical monthly spend with
 * baseline-anchored GPU springs, haptic selection, member-colored stacked bars
 * in the combined `All` view, and an obsidian floating pill readout on the
 * active month.
 */
export function MonthlyTrendChart({
  points,
  selectedMonth,
  onSelectMonth,
  stackedByMember = false,
  accentColor,
  mutedAccentColor,
  legendMembers,
}: MonthlyTrendChartProps) {
  const reducedMotion = useReducedMotion();
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const didAutoScrollRef = useRef(false);
  const scrollable = points.length > 5;

  useEffect(() => {
    if (!scrollable) {
      didAutoScrollRef.current = false;
      return;
    }
    if (!didAutoScrollRef.current) {
      didAutoScrollRef.current = true;
      requestAnimationFrame(() => {
        scrollRef.current?.scrollToEnd({ animated: false });
      });
    }
  }, [scrollable, points.length]);

  if (points.length === 0) return null;

  const selectedPoint =
    points.find((p) => p.monthKey === selectedMonth) ??
    points[points.length - 1];
  const budgetCents = selectedPoint?.budgetCents ?? 0;
  const maxActual = Math.max(0, ...points.map((p) => Math.max(0, p.totalCents)));
  const showBudgetLine =
    budgetCents > 0 && maxActual >= Math.round(budgetCents * 0.45);
  const maxSpend = Math.max(
    100,
    showBudgetLine ? budgetCents : 0,
    maxActual > 0 ? Math.round(maxActual * 1.1) : 100,
  );
  const budgetLineBottom = showBudgetLine
    ? Math.round((budgetCents / maxSpend) * CHART_HEIGHT)
    : null;
  const activeFill = accentColor ?? COLORS.tint;
  const inactiveFill = mutedAccentColor ?? COLORS.chartBarMuted;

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
            : Math.max(14, Math.round((posCents / maxSpend) * CHART_HEIGHT));
        const fillColor = pt.isOverBudget
          ? selected
            ? COLORS.dangerMark
            : COLORS.chartBarOverMuted
          : selected
            ? activeFill
            : inactiveFill;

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
            <AnimatedTrendColumn
              point={pt}
              barH={barH}
              fillColor={fillColor}
              stackedByMember={stackedByMember}
              selected={selected}
              scrollable={scrollable}
              reducedMotion={reducedMotion}
              onSelect={onSelectMonth}
            />
          </Fragment>
        );
      })}
    </View>
  );

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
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

      {stackedByMember && legendMembers && legendMembers.length > 0 ? (
        <View style={styles.memberLegendRow}>
          {legendMembers.map((m) => (
            <View key={m.memberId} style={styles.memberLegendItem}>
              <View
                style={[styles.memberLegendDot, { backgroundColor: m.color }]}
              />
              <Text style={styles.memberLegendText}>{m.displayName}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {scrollable ? (
        <ScrollView
          ref={scrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
          onContentSizeChange={() => {
            if (!didAutoScrollRef.current) {
              didAutoScrollRef.current = true;
              scrollRef.current?.scrollToEnd({ animated: false });
            }
          }}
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
  headerLeft: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 17,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.25,
  },
  sub: {
    fontSize: 12,
    color: COLORS.inkMuted,
    marginTop: 2,
    fontVariant: ["tabular-nums"],
  },
  legend: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: COLORS.surfaceSubtle,
    paddingHorizontal: 9,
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
  memberLegendRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 12,
    marginTop: -6,
  },
  memberLegendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  memberLegendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  memberLegendText: {
    fontSize: 11.5,
    fontWeight: "600",
    color: COLORS.inkSecondary,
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
    opacity: 0.72,
    zIndex: 1,
  },
  col: {
    zIndex: 2,
  },
  colInner: {
    alignItems: "center",
    gap: 6,
    width: "100%",
  },
  colFlex: {
    flex: 1,
  },
  colFixed: {
    width: 62,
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
    minHeight: 20,
    lineHeight: 20,
  },
  valPill: {
    backgroundColor: COLORS.obsidian,
    paddingHorizontal: 7,
    minHeight: 20,
    borderRadius: RADIUS.pill,
    alignItems: "center",
    justifyContent: "center",
    maxWidth: "100%",
  },
  valPillOver: {
    backgroundColor: COLORS.danger,
  },
  valPillText: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.obsidianInk,
    fontVariant: ["tabular-nums"],
    letterSpacing: -0.1,
  },
  trackArea: {
    height: CHART_HEIGHT + 28,
    justifyContent: "flex-end",
    alignItems: "center",
    width: "100%",
    gap: 6,
  },
  bar: {
    width: "70%",
    maxWidth: 38,
    minWidth: 20,
    borderTopLeftRadius: 10,
    borderTopRightRadius: 10,
    borderBottomLeftRadius: 4,
    borderBottomRightRadius: 4,
  },
  barStacked: {
    flexDirection: "column-reverse",
    overflow: "hidden",
  },
  stackSeg: {
    width: "100%",
  },
  stackSegGap: {
    borderBottomWidth: 1.5,
    borderBottomColor: COLORS.surface,
  },
  barStub: {
    borderRadius: 2,
  },
  barSelected: {
    width: "80%",
    maxWidth: 42,
  },
  monthLabel: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.inkMuted,
    minHeight: 18,
    fontVariant: ["tabular-nums"],
  },
  monthLabelActive: {
    color: COLORS.ink,
    fontWeight: "700",
  },
});
