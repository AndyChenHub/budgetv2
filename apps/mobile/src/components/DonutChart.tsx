import { memo, useCallback, useEffect, useMemo, useRef } from "react";
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
} from "react-native";
import {
  buildDonutLayout,
  findDonutSliceAtAngle,
  type DonutSliceInput,
} from "../lib/donut";
import { COLORS, MOTION } from "../theme";
import { useReducedMotion } from "./Motion";

export const OTHER_SLICE_KEY = "__donut_other__";
const MAX_UNAGGREGATED_SLICES = 8;
const MAX_LEAD_SLICES = 7;

interface DonutChartProps {
  slices: ReadonlyArray<DonutSliceInput>;
  size?: number;
  strokeWidth?: number;
  centerValue: string;
  centerLabel?: string;
  /** Currently focused slice key (dims sibling arcs and highlights center readout). */
  activeKey?: string | null;
  /** Optional accent dot tint displayed next to `centerLabel` when a slice is focused. */
  accentColor?: string;
  /** Called when the user taps a colored arc segment directly on the donut ring. */
  onSelectSlice?: (sliceKey: string) => void;
  /** Called when the user taps the center cutout while a slice is focused. */
  onClearActive?: () => void;
  trackColor?: string;
  centerBg?: string;
}

/**
 * Pure React Native multi-segment circular donut chart using antialiased
 * half-plane clipped border rings with crisp GPU data-change bloom and
 * interactive slice-focus dimming (zero extra native dependencies).
 */
export const DonutChart = memo(function DonutChart({
  slices,
  size = 124,
  strokeWidth = 16,
  centerValue,
  centerLabel = "spent",
  activeKey = null,
  accentColor,
  onSelectSlice,
  onClearActive,
  trackColor = COLORS.surfaceSubtle,
  centerBg = COLORS.surface,
}: DonutChartProps) {
  const reducedMotion = useReducedMotion();
  const half = size / 2;
  const innerSize = Math.max(24, size - strokeWidth * 2);

  // Cap drawn segments at top 7 plus an aggregated "Other" arc when > 8 positive slices exist.
  const displaySlices = useMemo<ReadonlyArray<DonutSliceInput>>(() => {
    const positive = slices.filter(
      (s) => Number.isFinite(s.valueCents) && s.valueCents > 0,
    );
    if (positive.length <= MAX_UNAGGREGATED_SLICES) return positive;
    const sorted = [...positive].sort((a, b) => b.valueCents - a.valueCents);
    const head = sorted.slice(0, MAX_LEAD_SLICES);
    const otherCents = sorted
      .slice(MAX_LEAD_SLICES)
      .reduce((sum, s) => sum + s.valueCents, 0);
    return [
      ...head,
      {
        key: OTHER_SLICE_KEY,
        label: "Other",
        valueCents: otherCents,
        color: COLORS.inkSubtle,
      },
    ];
  }, [slices]);

  const effectiveActiveKey = useMemo(() => {
    if (activeKey === null) return null;
    if (displaySlices.some((s) => s.key === activeKey)) return activeKey;
    const hasAggregatedOther = displaySlices.some(
      (s) => s.key === OTHER_SLICE_KEY,
    );
    if (
      hasAggregatedOther &&
      slices.some((s) => s.key === activeKey && s.valueCents > 0)
    ) {
      return OTHER_SLICE_KEY;
    }
    return activeKey;
  }, [activeKey, displaySlices, slices]);

  const layout = useMemo(
    () => buildDonutLayout(displaySlices, { gapDeg: 2.2 }),
    [displaySlices],
  );

  const signature = useMemo(
    () => displaySlices.map((s) => `${s.key}:${s.valueCents}`).join("|"),
    [displaySlices],
  );

  const bloomScale = useRef(new Animated.Value(1)).current;
  const bloomRotate = useRef(new Animated.Value(0)).current;
  const focusPulse = useRef(new Animated.Value(1)).current;
  const combinedScale = useMemo(
    () => Animated.multiply(bloomScale, focusPulse),
    [bloomScale, focusPulse],
  );
  const didMountDataRef = useRef(false);
  const prevActiveRef = useRef<string | null>(activeKey);

  useEffect(() => {
    if (!didMountDataRef.current) {
      didMountDataRef.current = true;
      return;
    }
    if (reducedMotion) {
      bloomScale.setValue(1);
      bloomRotate.setValue(0);
      return;
    }
    bloomScale.setValue(0.93);
    bloomRotate.setValue(-10);
    Animated.parallel([
      Animated.spring(bloomScale, {
        toValue: 1,
        tension: MOTION.pillTension,
        friction: 22,
        useNativeDriver: true,
      }),
      Animated.timing(bloomRotate, {
        toValue: 0,
        duration: MOTION.donutDuration,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [signature, reducedMotion, bloomScale, bloomRotate]);

  useEffect(() => {
    if (prevActiveRef.current === activeKey) return;
    prevActiveRef.current = activeKey;
    if (reducedMotion) {
      focusPulse.setValue(1);
      return;
    }
    focusPulse.setValue(0.965);
    Animated.spring(focusPulse, {
      toValue: 1,
      tension: MOTION.pressTension,
      friction: 20,
      useNativeDriver: true,
    }).start();
  }, [activeKey, reducedMotion, focusPulse]);

  const rotateDeg = useMemo(
    () =>
      bloomRotate.interpolate({
        inputRange: [-15, 0],
        outputRange: ["-15deg", "0deg"],
      }),
    [bloomRotate],
  );

  const chartAccessibilityLabel = useMemo(() => {
    const positive = slices.filter(
      (s) => Number.isFinite(s.valueCents) && s.valueCents > 0,
    );
    const total = positive.reduce((sum, s) => sum + s.valueCents, 0);
    const topParts = [...positive]
      .sort((a, b) => b.valueCents - a.valueCents)
      .slice(0, 4)
      .map((s) => {
        const pct = total > 0 ? Math.round((s.valueCents / total) * 100) : 0;
        return `${s.label} ${pct}%`;
      });
    const detail =
      topParts.length > 0 ? `. Top categories: ${topParts.join(", ")}` : "";
    return `Monthly spending donut chart: ${centerValue} ${centerLabel}${detail}`;
  }, [slices, centerValue, centerLabel]);

  const isLarge = size >= 120;
  const singleSliceKey = displaySlices[0]?.key ?? null;
  const singleDimmed =
    effectiveActiveKey !== null &&
    singleSliceKey !== null &&
    effectiveActiveKey !== singleSliceKey;

  const centerContent = (
    <>
      <Text
        style={[
          styles.centerValue,
          isLarge && styles.centerValueLarge,
          centerValue.length > 6 &&
            (isLarge ? styles.centerValueLargeCompact : styles.centerValueSmall),
        ]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.7}
      >
        {centerValue}
      </Text>
      {centerLabel ? (
        <View style={styles.centerLabelRow}>
          {accentColor ? (
            <View
              style={[styles.centerDot, { backgroundColor: accentColor }]}
            />
          ) : null}
          <Text
            style={[styles.centerLabel, accentColor && styles.centerLabelActive]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.72}
          >
            {centerLabel}
          </Text>
        </View>
      ) : null}
    </>
  );

  const isInteractiveCenter = activeKey !== null && Boolean(onClearActive);
  const canTapRing = Boolean(onSelectSlice) && displaySlices.length > 0;

  const handleRingPress = useCallback(
    (event: GestureResponderEvent) => {
      if (!onSelectSlice || displaySlices.length === 0) return;
      let x = event.nativeEvent.locationX;
      let y = event.nativeEvent.locationY;
      if (Platform.OS === "web") {
        const webEvt = event.nativeEvent as unknown as {
          clientX?: number;
          clientY?: number;
        };
        const target = event.currentTarget as unknown as {
          getBoundingClientRect?: () => { left: number; top: number };
        } | null;
        if (
          typeof webEvt.clientX === "number" &&
          typeof webEvt.clientY === "number" &&
          target &&
          typeof target.getBoundingClientRect === "function"
        ) {
          const rect = target.getBoundingClientRect();
          x = webEvt.clientX - rect.left;
          y = webEvt.clientY - rect.top;
        }
      }
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const dx = x - half;
      const dy = y - half;
      const dist = Math.hypot(dx, dy);
      const innerRadius = innerSize / 2;
      if (dist < innerRadius - 4) {
        if (activeKey !== null && onClearActive) onClearActive();
        return;
      }
      if (dist > half + 12) return;
      const angleDeg = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
      const hit = findDonutSliceAtAngle(displaySlices, angleDeg);
      if (hit) {
        onSelectSlice(hit.key);
      }
    },
    [onSelectSlice, displaySlices, half, innerSize, activeKey, onClearActive],
  );

  return (
    <View
      style={[styles.root, { width: size, height: size }]}
      accessibilityRole={isInteractiveCenter || canTapRing ? undefined : "image"}
      accessibilityLabel={chartAccessibilityLabel}
    >
      <Pressable
        onPress={canTapRing ? handleRingPress : undefined}
        disabled={!canTapRing}
        hitSlop={6}
        style={[styles.ringHitLayer, { width: size, height: size, borderRadius: half }]}
        accessibilityRole={canTapRing ? "button" : undefined}
        accessibilityLabel={canTapRing ? chartAccessibilityLabel : undefined}
        accessibilityHint={
          canTapRing ? "Tap any colored slice to see its dollar total and share" : undefined
        }
      >
      <Animated.View
        pointerEvents="none"
        style={[
          styles.ringStage,
          {
            width: size,
            height: size,
            transform: [{ scale: combinedScale }, { rotate: rotateDeg }],
          },
        ]}
      >
        {/* Base neutral track ring */}
        <View
          style={[
            styles.ring,
            {
              width: size,
              height: size,
              borderRadius: half,
              borderWidth: strokeWidth,
              borderColor: trackColor,
            },
          ]}
        />

        {layout.singleFullColor ? (
          <View
            style={[
              styles.ring,
              {
                width: size,
                height: size,
                borderRadius: half,
                borderWidth: strokeWidth,
                borderColor: layout.singleFullColor,
                opacity: singleDimmed ? 0.24 : 1,
              },
            ]}
          />
        ) : (
          layout.arcs.map((arc) => {
            const dimmed =
              effectiveActiveKey !== null && arc.sliceKey !== effectiveActiveKey;
            return (
              <View
                key={arc.id}
                style={[
                  styles.layer,
                  {
                    width: size,
                    height: size,
                    opacity: dimmed ? 0.24 : 1,
                    transform: [{ rotate: `${arc.startDeg}deg` }],
                  },
                ]}
              >
                {/* Right half mask: [0deg .. 180deg] */}
                <View
                  style={[
                    styles.clipHalf,
                    { left: half, width: half, height: size },
                  ]}
                >
                  {/* Rotating full frame centered on (half, half) */}
                  <View
                    style={[
                      styles.layer,
                      {
                        left: -half,
                        width: size,
                        height: size,
                        transform: [{ rotate: `${arc.sweepDeg}deg` }],
                      },
                    ]}
                  >
                    {/* Left semicircle source: [180deg .. 360deg] -> rotated +sweepDeg */}
                    <View
                      style={[
                        styles.clipHalf,
                        { left: 0, width: half, height: size },
                      ]}
                    >
                      <View
                        style={[
                          styles.ring,
                          {
                            width: size,
                            height: size,
                            borderRadius: half,
                            borderWidth: strokeWidth,
                            borderColor: arc.color,
                          },
                        ]}
                      />
                    </View>
                  </View>
                </View>
              </View>
            );
          })
        )}
      </Animated.View>
      </Pressable>

      {/* Clean circular center cutout with crisp value (tap to reset focused slice) */}
      {activeKey !== null && onClearActive ? (
        <Pressable
          onPress={onClearActive}
          style={({ pressed }) => [
            styles.centerCutout,
            {
              width: innerSize,
              height: innerSize,
              borderRadius: innerSize / 2,
              backgroundColor: centerBg,
            },
            pressed && styles.centerPressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel={`${centerLabel}: ${centerValue}`}
          accessibilityHint="Shows total monthly spend"
        >
          {centerContent}
        </Pressable>
      ) : (
        <View
          style={[
            styles.centerCutout,
            {
              width: innerSize,
              height: innerSize,
              borderRadius: innerSize / 2,
              backgroundColor: centerBg,
            },
          ]}
        >
          {centerContent}
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
    flexShrink: 0,
  },
  ringHitLayer: {
    position: "absolute",
    top: 0,
    left: 0,
  },
  ringStage: {
    position: "absolute",
    top: 0,
    left: 0,
  },
  layer: {
    position: "absolute",
    top: 0,
    left: 0,
  },
  clipHalf: {
    position: "absolute",
    top: 0,
    overflow: "hidden",
  },
  ring: {
    position: "absolute",
    top: 0,
    left: 0,
    backgroundColor: "transparent",
  },
  centerCutout: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 7,
  },
  centerPressed: {
    opacity: 0.72,
  },
  centerValue: {
    fontSize: 16,
    fontWeight: "700",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
    letterSpacing: -0.45,
  },
  centerValueLarge: {
    fontSize: 18,
    letterSpacing: -0.5,
  },
  centerValueSmall: {
    fontSize: 13,
  },
  centerValueLargeCompact: {
    fontSize: 14.5,
  },
  centerLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    marginTop: 2,
    maxWidth: "100%",
  },
  centerDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  centerLabel: {
    fontSize: 11,
    fontWeight: "500",
    color: COLORS.inkMuted,
  },
  centerLabelActive: {
    color: COLORS.inkPrimary,
    fontWeight: "600",
  },
});
