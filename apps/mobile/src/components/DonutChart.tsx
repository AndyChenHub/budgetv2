import { useEffect, useMemo, useRef } from "react";
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { buildDonutLayout, type DonutSliceInput } from "../lib/donut";
import { COLORS, MOTION } from "../theme";
import { useReducedMotion } from "./Motion";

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
export function DonutChart({
  slices,
  size = 124,
  strokeWidth = 16,
  centerValue,
  centerLabel = "spent",
  activeKey = null,
  accentColor,
  onClearActive,
  trackColor = COLORS.surfaceSubtle,
  centerBg = COLORS.surface,
}: DonutChartProps) {
  const reducedMotion = useReducedMotion();
  const half = size / 2;
  const innerSize = Math.max(24, size - strokeWidth * 2);
  const layout = useMemo(
    () => buildDonutLayout(slices, { gapDeg: 2.2 }),
    [slices],
  );

  const signature = useMemo(
    () => slices.map((s) => `${s.key}:${s.valueCents}`).join("|"),
    [slices],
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

  const rotateDeg = bloomRotate.interpolate({
    inputRange: [-15, 0],
    outputRange: ["-15deg", "0deg"],
  });

  const isLarge = size >= 120;
  const singleSliceKey = slices.find((s) => s.valueCents > 0)?.key ?? null;
  const singleDimmed =
    activeKey !== null && singleSliceKey !== null && activeKey !== singleSliceKey;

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
          >
            {centerLabel}
          </Text>
        </View>
      ) : null}
    </>
  );

  const isInteractiveCenter = activeKey !== null && Boolean(onClearActive);

  return (
    <View
      style={[styles.root, { width: size, height: size }]}
      accessibilityRole={isInteractiveCenter ? undefined : "image"}
      accessibilityLabel={
        isInteractiveCenter
          ? undefined
          : `Monthly spending donut chart: ${centerValue} ${centerLabel}`
      }
    >
      <Animated.View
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
            const dimmed = activeKey !== null && arc.sliceKey !== activeKey;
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
          accessibilityLabel={`${centerLabel}: ${centerValue}. Double tap to show total monthly spend.`}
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
}

const styles = StyleSheet.create({
  root: {
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
    flexShrink: 0,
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
