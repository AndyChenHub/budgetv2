import { formatCents } from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from "react";
import {
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import {
  formatCompactCents,
  formatMonthLabel,
  getMemberSummaryColors,
  type MonthlyTrendPoint,
} from "../lib/summary";
import { COLORS, MOTION, RADIUS, SHADOWS, SPACING } from "../theme";
import { Ionicons } from "./Icon";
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
  /** Stacked multi-member color split mode (used in the combined `All` / `Together` view). */
  stackedByMember?: boolean;
  /** Optional AA light-surface bar accent when focused on one member or Together. */
  accentColor?: string;
  mutedAccentColor?: string;
  /** Legend chips shown under the subtitle in combined mode (use AA `.color` tokens). */
  legendMembers?: ReadonlyArray<TrendLegendMember>;
  /** Household display currency prefix (defaults to `"$"`). */
  currencySymbol?: string;
  /** ISO currency code used for exact quick-info amounts (defaults to `"AUD"`). */
  currencyCode?: string;
  /** Optional 4-digit calendar year label displayed in the header (e.g. `"2026"`). */
  yearLabel?: string;
}

const CHART_HEIGHT = 148;
const COL_MIN_WIDTH = 62;
const GAP_COL_WIDTH = 24;
const BAR_GAP = 6;
const SCROLL_EDGE_EPSILON = 6;

function formatCompactWithSymbol(
  amountCents: number,
  currencySymbol: string,
): string {
  const formatted = formatCompactCents(amountCents);
  return currencySymbol === "$"
    ? formatted
    : formatted.replace("$", currencySymbol);
}

function getSkippedMonthCount(prevKey: string, currKey: string): number {
  const [py, pm] = prevKey.split("-").map(Number);
  const [cy, cm] = currKey.split("-").map(Number);
  if (!py || !pm || !cy || !cm) return 0;
  return Math.max(0, (cy - py) * 12 + (cm - pm) - 1);
}

interface AnimatedTrendColumnProps {
  point: MonthlyTrendPoint;
  barH: number;
  isNetCredit: boolean;
  fillColor: string;
  stackedByMember: boolean;
  selected: boolean;
  focusedMemberId: string | null;
  scrollable: boolean;
  reducedMotion: boolean;
  currencySymbol: string;
  onSelect: (monthKey: string, memberId?: string | null) => void;
  onMeasure?: (monthKey: string, x: number, width: number) => void;
}

const AnimatedTrendColumn = memo(function AnimatedTrendColumn({
  point,
  barH,
  isNetCredit,
  fillColor,
  stackedByMember,
  selected,
  focusedMemberId,
  scrollable,
  reducedMotion,
  currencySymbol,
  onSelect,
  onMeasure,
}: AnimatedTrendColumnProps) {
  const growAnim = useRef(new Animated.Value(1)).current;
  const pressScale = useRef(new Animated.Value(1)).current;
  const pillScale = useRef(new Animated.Value(1)).current;
  const prevBarHRef = useRef(barH);
  const prevSelectedRef = useRef(selected);

  useEffect(() => {
    const prev = prevBarHRef.current;
    prevBarHRef.current = barH;
    if (reducedMotion || prev === barH || barH <= 6) {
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

  const translateY = useMemo(
    () =>
      growAnim.interpolate({
        inputRange: [0, 1, 1.5],
        outputRange: [barH / 2, 0, -barH / 4],
      }),
    [growAnim, barH],
  );

  const setPressed = useCallback(
    (isDown: boolean) => {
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
    },
    [reducedMotion, pressScale],
  );

  const labelText =
    point.totalCents === 0
      ? "—"
      : isNetCredit
        ? `+${formatCompactWithSymbol(Math.abs(point.totalCents), currencySymbol)}`
        : formatCompactWithSymbol(point.totalCents, currencySymbol);

  const positiveSlices = useMemo(
    () =>
      stackedByMember && point.totalCents > 0
        ? point.byMember.filter((s) => s.totalCents > 0)
        : [],
    [stackedByMember, point.totalCents, point.byMember],
  );
  const renderStacked = point.totalCents > 0 && barH > 6 && positiveSlices.length > 0;
  const showOverRule = point.totalCents > 0 && barH > 6 && point.isOverBudget;

  const accessibilityLabel = useMemo(() => {
    const amountDesc =
      point.totalCents === 0
        ? "no spending"
        : isNetCredit
          ? `net credit ${labelText}`
          : labelText;
    const parts = [`${formatMonthLabel(point.monthKey)}: ${amountDesc}`];
    if (point.isOverBudget) {
      parts.push("over budget");
    }
    if (renderStacked) {
      for (const slice of positiveSlices) {
        parts.push(
          `${slice.displayName} ${formatCompactWithSymbol(slice.totalCents, currencySymbol)}`,
        );
      }
    }
    return parts.join(", ");
  }, [
    point.monthKey,
    point.totalCents,
    point.isOverBudget,
    isNetCredit,
    labelText,
    renderStacked,
    positiveSlices,
    currencySymbol,
  ]);

  return (
    <Pressable
      onPress={() => {
        if (!selected) {
          void Haptics.selectionAsync().catch(() => undefined);
        }
        onSelect(point.monthKey, null);
      }}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      onLayout={
        onMeasure
          ? (e) =>
              onMeasure(
                point.monthKey,
                e.nativeEvent.layout.x,
                e.nativeEvent.layout.width,
              )
          : undefined
      }
      style={[styles.col, scrollable ? styles.colFixed : styles.colFlex]}
      accessibilityRole="button"
      aria-pressed={selected}
      accessibilityState={{ selected }}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint="Selects this month's breakdown"
    >
      <Animated.View
        style={[styles.colInner, { transform: [{ scale: pressScale }] }]}
      >
        {selected ? (
          <Animated.View
            style={[
              styles.valPill,
              point.isOverBudget && styles.valPillOver,
              isNetCredit && styles.valPillCredit,
              { transform: [{ scale: pillScale }] },
            ]}
          >
            <Text style={styles.valPillText} numberOfLines={1}>
              {labelText}
            </Text>
          </Animated.View>
        ) : (
          <Text
            style={[styles.valLabel, isNetCredit && styles.valLabelCredit]}
            numberOfLines={1}
          >
            {labelText}
          </Text>
        )}
        <Animated.View
          style={[
            styles.bar,
            point.totalCents === 0 && styles.barStub,
            isNetCredit && styles.barCreditStub,
            styles.barClipped,
            renderStacked && styles.barStacked,
            {
              height: barH,
              backgroundColor: renderStacked ? undefined : fillColor,
              transform: [{ translateY }, { scaleY: growAnim }],
            },
            selected && styles.barSelected,
          ]}
        >
          {renderStacked
            ? positiveSlices.map((slice, sIdx) => {
                const pal = getMemberSummaryColors(slice);
                const isMemberDimmed =
                  selected &&
                  focusedMemberId !== null &&
                  focusedMemberId !== slice.memberId;
                return (
                  <Pressable
                    key={slice.memberId}
                    onPress={(e) => {
                      e.stopPropagation();
                      void Haptics.selectionAsync().catch(() => undefined);
                      onSelect(point.monthKey, slice.memberId);
                    }}
                    accessible={false}
                    style={[
                      styles.stackSeg,
                      {
                        flexGrow: Math.max(slice.totalCents, 1),
                        backgroundColor: pal.color,
                        opacity: isMemberDimmed ? 0.34 : 1,
                      },
                      sIdx > 0 && styles.stackSegGap,
                    ]}
                  />
                );
              })
            : null}
          {showOverRule ? (
            <View style={styles.stackOverRule} pointerEvents="none" />
          ) : null}
        </Animated.View>
      </Animated.View>
    </Pressable>
  );
});

/**
 * Pure React Native vertical bar chart comparing historical monthly spend with
 * baseline-anchored GPU springs, haptic selection, WCAG AA member-colored
 * stacked bars in combined views, Dynamic Type-safe cap line anchoring, and an
 * obsidian floating pill readout on the active month.
 */
export const MonthlyTrendChart = memo(function MonthlyTrendChart({
  points,
  selectedMonth,
  onSelectMonth,
  stackedByMember = false,
  accentColor,
  legendMembers,
  currencySymbol = "$",
  currencyCode = "AUD",
  yearLabel,
}: MonthlyTrendChartProps) {
  const reducedMotion = useReducedMotion();
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const colLayoutsRef = useRef<Record<string, { x: number; width: number }>>({});
  const contentWidthRef = useRef(0);
  const didInitialScrollRef = useRef(false);
  const layoutRafRef = useRef<number | null>(null);

  const [containerWidth, setContainerWidth] = useState(0);
  const [contentWidth, setContentWidth] = useState(0);
  const [scrollOffset, setScrollOffset] = useState(0);
  const [focusedMemberId, setFocusedMemberId] = useState<string | null>(null);

  useEffect(() => {
    didInitialScrollRef.current = false;
    colLayoutsRef.current = {};
  }, [yearLabel]);

  const handleSelectColumn = useCallback(
    (monthKey: string, memberId?: string | null) => {
      if (memberId) {
        setFocusedMemberId((prev) =>
          monthKey === selectedMonth && prev === memberId ? null : memberId,
        );
      } else {
        setFocusedMemberId(null);
      }
      onSelectMonth(monthKey);
    },
    [onSelectMonth, selectedMonth],
  );

  const skippedByIndex = useMemo(
    () =>
      points.map((pt, idx) =>
        idx > 0 ? getSkippedMonthCount(points[idx - 1]!.monthKey, pt.monthKey) : 0,
      ),
    [points],
  );

  const estimatedWidth = useMemo(() => {
    const gapCount = skippedByIndex.reduce(
      (count, skipped) => (skipped > 0 ? count + 1 : count),
      0,
    );
    const totalItems = points.length + gapCount;
    return (
      points.length * COL_MIN_WIDTH +
      gapCount * GAP_COL_WIDTH +
      Math.max(0, totalItems - 1) * BAR_GAP +
      SPACING.xs
    );
  }, [points.length, skippedByIndex]);

  const scrollable =
    containerWidth > 0
      ? estimatedWidth > containerWidth
      : estimatedWidth > 320;

  const scrollToMonth = useCallback(
    (monthKey: string, animated: boolean) => {
      if (!scrollable || containerWidth <= 0) return;
      const rect = colLayoutsRef.current[monthKey];
      if (!rect) return;
      const targetX = rect.x + rect.width / 2 - containerWidth / 2;
      const maxX = Math.max(0, contentWidthRef.current - containerWidth);
      const clampedX = Math.max(0, Math.min(targetX, maxX));
      scrollRef.current?.scrollTo({ x: clampedX, animated });
    },
    [scrollable, containerWidth],
  );

  useEffect(() => {
    if (!scrollable) {
      didInitialScrollRef.current = false;
      setScrollOffset(0);
      return;
    }
    const rafId = requestAnimationFrame(() => {
      const rect = colLayoutsRef.current[selectedMonth];
      if (rect && containerWidth > 0) {
        const shouldAnimate = didInitialScrollRef.current && !reducedMotion;
        didInitialScrollRef.current = true;
        scrollToMonth(selectedMonth, shouldAnimate);
      } else if (!didInitialScrollRef.current) {
        scrollRef.current?.scrollToEnd({ animated: false });
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [
    scrollable,
    selectedMonth,
    points.length,
    containerWidth,
    reducedMotion,
    scrollToMonth,
  ]);

  useEffect(() => {
    return () => {
      if (layoutRafRef.current !== null) {
        cancelAnimationFrame(layoutRafRef.current);
        layoutRafRef.current = null;
      }
    };
  }, []);

  const handleColumnMeasure = useCallback(
    (monthKey: string, x: number, width: number) => {
      colLayoutsRef.current[monthKey] = { x, width };
      if (
        monthKey === selectedMonth &&
        scrollable &&
        containerWidth > 0 &&
        contentWidthRef.current > 0 &&
        !didInitialScrollRef.current
      ) {
        if (layoutRafRef.current !== null) {
          cancelAnimationFrame(layoutRafRef.current);
        }
        layoutRafRef.current = requestAnimationFrame(() => {
          layoutRafRef.current = null;
          didInitialScrollRef.current = true;
          scrollToMonth(monthKey, false);
        });
      }
    },
    [selectedMonth, scrollable, containerWidth, scrollToMonth],
  );

  const handleScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      setScrollOffset(e.nativeEvent.contentOffset.x);
    },
    [],
  );

  const handleContentSizeChange = useCallback(
    (w: number) => {
      contentWidthRef.current = w;
      setContentWidth(w);
      if (scrollable && containerWidth > 0 && !didInitialScrollRef.current) {
        if (colLayoutsRef.current[selectedMonth]) {
          didInitialScrollRef.current = true;
          scrollToMonth(selectedMonth, false);
        } else {
          scrollRef.current?.scrollToEnd({ animated: false });
        }
      }
    },
    [scrollable, containerWidth, selectedMonth, scrollToMonth],
  );

  const handleLabelPress = useCallback(
    (monthKey: string, selected: boolean) => {
      if (!selected) {
        void Haptics.selectionAsync().catch(() => undefined);
      }
      onSelectMonth(monthKey);
    },
    [onSelectMonth],
  );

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
  const activeFill = accentColor ?? COLORS.primary;
  const yearPositiveSum = points.reduce(
    (sum, p) => (p.totalCents > 0 ? sum + p.totalCents : sum),
    0,
  );
  const selectedIsNetCredit = (selectedPoint?.totalCents ?? 0) < 0;
  const selectedYearSharePct =
    selectedPoint && selectedPoint.totalCents > 0 && yearPositiveSum > 0
      ? Math.round((selectedPoint.totalCents / yearPositiveSum) * 100)
      : 0;
  const selectedBudgetPct =
    selectedPoint && selectedPoint.budgetCents > 0 && selectedPoint.totalCents > 0
      ? Math.round((selectedPoint.totalCents / selectedPoint.budgetCents) * 100)
      : selectedPoint && selectedPoint.budgetCents > 0
        ? 0
        : null;
  const selectedPositiveMembers =
    stackedByMember && selectedPoint && selectedPoint.totalCents > 0
      ? selectedPoint.byMember.filter((s) => s.totalCents > 0)
      : [];
  const selectedMemberPositiveSum = selectedPositiveMembers.reduce(
    (sum, s) => sum + s.totalCents,
    0,
  );
  const effectiveFocusedMemberId =
    focusedMemberId &&
    selectedPositiveMembers.some((s) => s.memberId === focusedMemberId)
      ? focusedMemberId
      : null;

  const canScrollLeft = scrollable && scrollOffset > SCROLL_EDGE_EPSILON;
  const canScrollRight =
    scrollable &&
    containerWidth > 0 &&
    contentWidth > containerWidth + SCROLL_EDGE_EPSILON &&
    scrollOffset + containerWidth < contentWidth - SCROLL_EDGE_EPSILON;

  const chartBody = (
    <View style={[styles.chartInner, !scrollable && styles.barsFit]}>
      {/* Bar plot stage sits above the sibling month label row so budgetLine stays exact under Dynamic Type. */}
      <View style={styles.barStage}>
        <View style={styles.budgetLineFrame} pointerEvents="none">
          {budgetLineBottom !== null && budgetLineBottom > 4 ? (
            <View style={[styles.budgetLine, { bottom: budgetLineBottom }]} />
          ) : null}
        </View>

        {points.map((pt, idx) => {
          const skippedMonths = skippedByIndex[idx] ?? 0;
          const selected = pt.monthKey === selectedMonth;
          const isNetCredit = pt.totalCents < 0;
          const posCents = Math.max(0, pt.totalCents);
          const barH = isNetCredit
            ? 6
            : posCents === 0
              ? 4
              : Math.max(14, Math.round((posCents / maxSpend) * CHART_HEIGHT));
          const fillColor =
            posCents === 0 && !isNetCredit
              ? COLORS.border
              : isNetCredit
                ? COLORS.successMark
                : activeFill;

          return (
            <Fragment key={pt.monthKey}>
              {skippedMonths > 0 ? (
                <View
                  style={styles.gapPlotCol}
                  accessible
                  accessibilityLabel={`${skippedMonths} empty month${skippedMonths === 1 ? "" : "s"} omitted`}
                >
                  <View style={styles.gapLine} />
                </View>
              ) : null}
              <AnimatedTrendColumn
                point={pt}
                barH={barH}
                isNetCredit={isNetCredit}
                fillColor={fillColor}
                stackedByMember={stackedByMember}
                selected={selected}
                focusedMemberId={effectiveFocusedMemberId}
                scrollable={scrollable}
                reducedMotion={reducedMotion}
                currencySymbol={currencySymbol}
                onSelect={handleSelectColumn}
                onMeasure={handleColumnMeasure}
              />
            </Fragment>
          );
        })}
      </View>

      <View
        style={styles.labelsRow}
        importantForAccessibility="no-hide-descendants"
      >
        {points.map((pt, idx) => {
          const skippedMonths = skippedByIndex[idx] ?? 0;
          const selected = pt.monthKey === selectedMonth;
          return (
            <Fragment key={pt.monthKey}>
              {skippedMonths > 0 ? (
                <View style={styles.gapLabelCol}>
                  <Text style={styles.gapLabel} numberOfLines={1}>
                    {skippedMonths}m
                  </Text>
                </View>
              ) : null}
              <Pressable
                onPress={() => handleLabelPress(pt.monthKey, selected)}
                accessible={false}
                style={[
                  scrollable ? styles.colFixed : styles.colFlex,
                  styles.labelCell,
                ]}
              >
                <Text
                  style={[styles.monthLabel, selected && styles.monthLabelActive]}
                  numberOfLines={1}
                >
                  {pt.shortLabel}
                </Text>
                {selected ? <View style={styles.monthLabelDot} /> : null}
              </Pressable>
            </Fragment>
          );
        })}
      </View>
    </View>
  );

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Text style={styles.title} accessibilityRole="header">
            {yearLabel ? `Monthly Trend · ${yearLabel}` : "Monthly Trend"}
          </Text>
          <Text style={styles.sub}>
            Tap any bar to see exact total &amp; %
          </Text>
        </View>
        {budgetCents > 0 ? (
          <View style={styles.legend}>
            {showBudgetLine ? <View style={styles.legendDash} /> : null}
            <Text style={styles.legendText}>
              {showBudgetLine ? "Cap " : "Zoomed · Cap "}
              {formatCompactWithSymbol(budgetCents, currencySymbol)}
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

      <View
        style={styles.plotHost}
        onLayout={(e) => {
          const next = Math.floor(e.nativeEvent.layout.width);
          if (next > 0 && next !== containerWidth) {
            setContainerWidth(next);
          }
        }}
      >
        {scrollable ? (
          <ScrollView
            ref={scrollRef}
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.scrollContent}
            onScroll={handleScroll}
            scrollEventThrottle={16}
            onContentSizeChange={handleContentSizeChange}
          >
            {chartBody}
          </ScrollView>
        ) : (
          chartBody
        )}

        {canScrollLeft ? (
          <View
            pointerEvents="none"
            importantForAccessibility="no-hide-descendants"
            style={[styles.edgeCue, styles.edgeCueLeft]}
          >
            <Ionicons
              name="chevron-back"
              size={14}
              color={COLORS.inkSecondary}
            />
          </View>
        ) : null}
        {canScrollRight ? (
          <View
            pointerEvents="none"
            importantForAccessibility="no-hide-descendants"
            style={[styles.edgeCue, styles.edgeCueRight]}
          >
            <Ionicons
              name="chevron-forward"
              size={14}
              color={COLORS.inkSecondary}
            />
          </View>
        ) : null}
      </View>

      {selectedPoint ? (
        <View style={styles.readoutCard} accessibilityLiveRegion="polite">
          <View style={styles.readoutTop}>
            <View style={styles.readoutTitleRow}>
              {!stackedByMember && selectedPoint.totalCents !== 0 ? (
                <View
                  style={[
                    styles.memberLegendDot,
                    {
                      backgroundColor: selectedIsNetCredit
                        ? COLORS.successMark
                        : activeFill,
                    },
                  ]}
                />
              ) : null}
              <Text style={styles.readoutMonth} numberOfLines={1}>
                {formatMonthLabel(selectedPoint.monthKey)}
              </Text>
            </View>
            <Text
              style={[
                styles.readoutAmount,
                selectedPoint.isOverBudget && styles.readoutAmountOver,
                selectedIsNetCredit && styles.readoutAmountCredit,
              ]}
              numberOfLines={1}
            >
              {selectedIsNetCredit
                ? `+${formatCents(Math.abs(selectedPoint.totalCents), currencyCode)}`
                : formatCents(selectedPoint.totalCents, currencyCode)}
            </Text>
          </View>
          <View style={styles.readoutMetaRow}>
            <Text style={styles.readoutMeta} numberOfLines={1}>
              {selectedPoint.count === 0
                ? "No logged spend"
                : selectedIsNetCredit
                  ? `Net credit · ${selectedPoint.count} entr${selectedPoint.count === 1 ? "y" : "ies"}`
                  : `${selectedYearSharePct}% of ${yearLabel ?? "shown"} spend · ${selectedPoint.count} entr${selectedPoint.count === 1 ? "y" : "ies"}`}
            </Text>
            {selectedBudgetPct !== null ? (
              <Text
                style={[
                  styles.readoutBadge,
                  selectedPoint.isOverBudget && styles.readoutBadgeOver,
                ]}
                numberOfLines={1}
              >
                {selectedPoint.isOverBudget
                  ? `${selectedBudgetPct}% · Over ${formatCents(selectedPoint.totalCents - selectedPoint.budgetCents, currencyCode)}`
                  : `${selectedBudgetPct}% of cap`}
              </Text>
            ) : null}
          </View>
          {selectedPositiveMembers.length > 0 ? (
            <View style={styles.readoutMembersRow}>
              {selectedPositiveMembers.map((slice) => {
                const pal = getMemberSummaryColors(slice);
                const sharePct =
                  selectedMemberPositiveSum > 0
                    ? Math.round(
                        (slice.totalCents / selectedMemberPositiveSum) * 100,
                      )
                    : 0;
                const isFocused = effectiveFocusedMemberId === slice.memberId;
                return (
                  <Pressable
                    key={slice.memberId}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      setFocusedMemberId((prev) =>
                        prev === slice.memberId ? null : slice.memberId,
                      );
                    }}
                    style={[
                      styles.readoutMemberChip,
                      isFocused && {
                        borderColor: pal.color,
                        backgroundColor: pal.softBg,
                      },
                    ]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isFocused }}
                    accessibilityLabel={`${slice.displayName}: ${formatCents(slice.totalCents, currencyCode)}, ${sharePct}% of month spend`}
                  >
                    <View
                      style={[
                        styles.memberLegendDot,
                        { backgroundColor: pal.color },
                      ]}
                    />
                    <Text style={styles.readoutMemberName} numberOfLines={1}>
                      {slice.displayName}
                    </Text>
                    <Text
                      style={[styles.readoutMemberVal, { color: pal.color }]}
                      numberOfLines={1}
                    >
                      {formatCents(slice.totalCents, currencyCode)} · {sharePct}%
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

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
  plotHost: {
    position: "relative",
    width: "100%",
  },
  scrollContent: {
    paddingRight: SPACING.xs,
  },
  chartInner: {
    paddingTop: 4,
  },
  barsFit: {
    width: "100%",
  },
  barStage: {
    flexDirection: "row",
    alignItems: "flex-end",
    position: "relative",
    minHeight: CHART_HEIGHT + 28,
    paddingTop: 28,
    gap: BAR_GAP,
  },
  budgetLineFrame: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: CHART_HEIGHT,
    zIndex: 1,
  },
  budgetLine: {
    position: "absolute",
    left: 0,
    right: 0,
    borderTopWidth: 1,
    borderStyle: "dashed",
    borderColor: COLORS.inkSubtle,
    opacity: 0.72,
  },
  col: {
    zIndex: 2,
    justifyContent: "flex-end",
  },
  colInner: {
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 6,
    width: "100%",
  },
  colFlex: {
    flex: 1,
    minWidth: 0,
  },
  colFixed: {
    width: COL_MIN_WIDTH,
  },
  gapPlotCol: {
    width: GAP_COL_WIDTH,
    height: CHART_HEIGHT,
    alignItems: "center",
    justifyContent: "flex-end",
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
  labelsRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: BAR_GAP,
    marginTop: 6,
  },
  gapLabelCol: {
    width: GAP_COL_WIDTH,
    alignItems: "center",
  },
  gapLabel: {
    fontSize: 11,
    fontWeight: "500",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  labelCell: {
    alignItems: "center",
    paddingVertical: 1,
  },
  valLabel: {
    fontSize: 11,
    fontWeight: "500",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
    lineHeight: 20,
  },
  valLabelCredit: {
    color: COLORS.success,
    fontWeight: "600",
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
  valPillCredit: {
    backgroundColor: COLORS.success,
  },
  valPillText: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.obsidianInk,
    fontVariant: ["tabular-nums"],
    letterSpacing: -0.1,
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
  barClipped: {
    overflow: "hidden",
    position: "relative",
  },
  barStacked: {
    flexDirection: "column-reverse",
  },
  stackSeg: {
    width: "100%",
  },
  stackSegGap: {
    borderBottomWidth: 1.5,
    borderBottomColor: COLORS.surface,
  },
  stackOverRule: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 4,
    backgroundColor: COLORS.dangerMark,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.surface,
  },
  barStub: {
    borderRadius: 2,
  },
  barCreditStub: {
    borderRadius: 3,
  },
  barSelected: {
    width: "80%",
    maxWidth: 42,
  },
  monthLabel: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  monthLabelActive: {
    color: COLORS.ink,
    fontWeight: "700",
  },
  monthLabelDot: {
    width: 12,
    height: 2.5,
    borderRadius: 1.25,
    backgroundColor: COLORS.ink,
    marginTop: 3,
  },
  readoutCard: {
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    gap: 5,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.border,
  },
  readoutTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  readoutTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  readoutMonth: {
    fontSize: 13.5,
    fontWeight: "700",
    color: COLORS.ink,
  },
  readoutAmount: {
    fontSize: 14.5,
    fontWeight: "700",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  readoutAmountOver: {
    color: COLORS.danger,
  },
  readoutAmountCredit: {
    color: COLORS.success,
  },
  readoutMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 6,
  },
  readoutMeta: {
    fontSize: 12,
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  readoutBadge: {
    fontSize: 11.5,
    fontWeight: "600",
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
  readoutBadgeOver: {
    color: COLORS.danger,
  },
  readoutMembersRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 2,
  },
  readoutMemberChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  readoutMemberName: {
    fontSize: 11.5,
    fontWeight: "600",
    color: COLORS.inkPrimary,
  },
  readoutMemberVal: {
    fontSize: 11.5,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  edgeCue: {
    position: "absolute",
    top: Math.round(CHART_HEIGHT / 2) + 12,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: COLORS.scrollEdgeLight,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 5,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.border,
  },
  edgeCueLeft: {
    left: 0,
  },
  edgeCueRight: {
    right: 0,
  },
});
