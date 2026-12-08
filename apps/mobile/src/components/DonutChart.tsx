import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { buildDonutLayout, type DonutSliceInput } from "../lib/donut";
import { COLORS } from "../theme";

interface DonutChartProps {
  slices: ReadonlyArray<DonutSliceInput>;
  size?: number;
  strokeWidth?: number;
  centerValue: string;
  centerLabel?: string;
  trackColor?: string;
  centerBg?: string;
}

/**
 * Pure React Native multi-segment circular donut chart using antialiased
 * half-plane clipped border rings (works identically on iOS, Android, and Web
 * with zero extra native dependencies).
 */
export function DonutChart({
  slices,
  size = 118,
  strokeWidth = 17,
  centerValue,
  centerLabel = "spent",
  trackColor = COLORS.surfaceSubtle,
  centerBg = COLORS.surface,
}: DonutChartProps) {
  const half = size / 2;
  const innerSize = Math.max(24, size - strokeWidth * 2);
  const layout = useMemo(
    () => buildDonutLayout(slices, { gapDeg: 2.2 }),
    [slices],
  );

  return (
    <View
      style={[styles.root, { width: size, height: size }]}
      accessibilityRole="image"
      accessibilityLabel={`Monthly spending donut chart: ${centerValue} ${centerLabel}`}
    >
      {/* Base warm-cream track ring */}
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
            },
          ]}
        />
      ) : (
        layout.arcs.map((arc) => (
          <View
            key={arc.id}
            style={[
              styles.layer,
              {
                width: size,
                height: size,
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
        ))
      )}

      {/* Clean circular center cutout with crisp value */}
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
        <Text
          style={[styles.centerValue, centerValue.length > 6 && styles.centerValueSmall]}
          numberOfLines={1}
        >
          {centerValue}
        </Text>
        {centerLabel ? (
          <Text style={styles.centerLabel} numberOfLines={1}>
            {centerLabel}
          </Text>
        ) : null}
      </View>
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
    paddingHorizontal: 6,
  },
  centerValue: {
    fontSize: 16,
    fontWeight: "800",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
    letterSpacing: -0.4,
  },
  centerValueSmall: {
    fontSize: 13,
  },
  centerLabel: {
    fontSize: 10,
    fontWeight: "600",
    color: COLORS.inkMuted,
    textTransform: "uppercase",
    letterSpacing: 0.4,
    marginTop: 1,
  },
});
