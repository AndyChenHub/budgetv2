import { formatCents } from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type PressableProps,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { COLORS, MOTION, RADIUS, SHADOWS, splitFormattedCurrency } from "../theme";

/**
 * Tracks iOS/Android `AccessibilityInfo.isReduceMotionEnabled()` and Web
 * `prefers-reduced-motion: reduce` so motion honors system preferences everywhere.
 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (
      Platform.OS === "web" &&
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function"
    ) {
      return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    }
    return false;
  });

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((val) => {
        if (mounted) setReduced(Boolean(val));
      })
      .catch(() => undefined);

    const sub = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      (val) => {
        setReduced(Boolean(val));
      },
    );

    if (
      Platform.OS === "web" &&
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function"
    ) {
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
      setReduced(mq.matches);
      if (typeof mq.addEventListener === "function") {
        mq.addEventListener("change", onChange);
        return () => {
          mounted = false;
          sub.remove();
          mq.removeEventListener("change", onChange);
        };
      }
    }

    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);

  return reduced;
}

interface SpringPressableProps extends Omit<PressableProps, "style"> {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  scaleTo?: number;
  haptic?: "none" | "selection" | "light";
}

/**
 * Tactile native press container that compresses smoothly on a damped iOS spring
 * (`useNativeDriver: true`). Disables scale travel when Reduce Motion is enabled.
 */
export function SpringPressable({
  children,
  style,
  contentStyle,
  scaleTo = 0.96,
  haptic = "none",
  disabled,
  onPress,
  onPressIn,
  onPressOut,
  ...rest
}: SpringPressableProps) {
  const reducedMotion = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;

  function animateTo(target: number) {
    if (reducedMotion) {
      scale.setValue(1);
      return;
    }
    Animated.spring(scale, {
      toValue: target,
      tension: MOTION.pressTension,
      friction: MOTION.pressFriction,
      useNativeDriver: true,
    }).start();
  }

  return (
    <Pressable
      {...rest}
      disabled={disabled}
      style={style}
      onPressIn={(e) => {
        if (!disabled) animateTo(scaleTo);
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        animateTo(1);
        onPressOut?.(e);
      }}
      onPress={(e) => {
        if (haptic === "selection") {
          void Haptics.selectionAsync().catch(() => undefined);
        } else if (haptic === "light") {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
            () => undefined,
          );
        }
        onPress?.(e);
      }}
    >
      <Animated.View style={[contentStyle, { transform: [{ scale }] }]}>
        {children}
      </Animated.View>
    </Pressable>
  );
}

interface AnimatedCurrencyTextProps {
  /** Signed or unsigned integer cents (strict minor-unit arithmetic). */
  cents: number;
  currencyCode: string;
  prefix?: string;
  style?: StyleProp<TextStyle>;
  centsStyle?: StyleProp<TextStyle>;
  durationMs?: number;
  numberOfLines?: number;
  adjustsFontSizeToFit?: boolean;
  minimumFontScale?: number;
}

/**
 * Exponential ease-out rolling integer-cent currency readout for hero figures.
 * Always settles to the exact integer `cents` value; updates immediately under
 * Reduce Motion. Never uses floating-point values for storage.
 */
export function AnimatedCurrencyText({
  cents,
  currencyCode,
  prefix = "",
  style,
  centsStyle,
  durationMs = MOTION.counterDuration,
  numberOfLines,
  adjustsFontSizeToFit,
  minimumFontScale,
}: AnimatedCurrencyTextProps) {
  const reducedMotion = useReducedMotion();
  const [displayCents, setDisplayCents] = useState(cents);
  const currentRef = useRef(cents);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const from = currentRef.current;
    const to = cents;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (reducedMotion || from === to || durationMs <= 0) {
      currentRef.current = to;
      setDisplayCents(to);
      return;
    }

    const start = Date.now();
    const diff = to - from;

    const tick = () => {
      const elapsed = Date.now() - start;
      const t = Math.min(1, elapsed / durationMs);
      // Quartic ease-out mirrors Apple Wallet's crisp damped deceleration.
      const eased = 1 - Math.pow(1 - t, 4);
      const next = t >= 1 ? to : Math.round(from + diff * eased);
      currentRef.current = next;
      setDisplayCents(next);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [cents, durationMs, reducedMotion]);

  const parts = splitFormattedCurrency(
    formatCents(displayCents, currencyCode),
  );

  return (
    <Text
      style={style}
      numberOfLines={numberOfLines}
      adjustsFontSizeToFit={adjustsFontSizeToFit}
      minimumFontScale={minimumFontScale}
    >
      {prefix}
      {parts.whole}
      {parts.cents ? <Text style={centsStyle}>{parts.cents}</Text> : null}
    </Text>
  );
}

interface AnimatedBarProps {
  /** Normalized fill fraction `0..1`. */
  progress: number;
  height: number;
  borderRadius?: number;
  trackColor: string;
  fillColor?: string;
  /** Optional custom fill children (e.g. multi-segment category bar). */
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  durationMs?: number;
  delayMs?: number;
}

/**
 * Left-anchored horizontal progress bar driven strictly by GPU `transform`
 * (`scaleX` + `translateX`, `useNativeDriver: true`) for 60fps transitions.
 */
export function AnimatedBar({
  progress,
  height,
  borderRadius = height / 2,
  trackColor,
  fillColor,
  children,
  style,
  durationMs = MOTION.barDuration,
  delayMs = 0,
}: AnimatedBarProps) {
  const clamped = Math.max(0, Math.min(1, progress));
  const reducedMotion = useReducedMotion();
  const [trackWidth, setTrackWidth] = useState(0);
  const anim = useRef(new Animated.Value(clamped)).current;
  const didMountRef = useRef(false);

  useEffect(() => {
    if (reducedMotion) {
      anim.setValue(clamped);
      didMountRef.current = true;
      return;
    }
    if (!didMountRef.current) {
      didMountRef.current = true;
      anim.setValue(clamped);
      return;
    }
    Animated.timing(anim, {
      toValue: clamped,
      duration: durationMs,
      delay: delayMs,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [clamped, durationMs, delayMs, reducedMotion, anim]);

  const handleLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0 && Math.abs(w - trackWidth) > 0.5) {
      setTrackWidth(w);
    }
  };

  const half = trackWidth / 2;
  const translateX = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [-half, 0],
  });

  return (
    <View
      onLayout={handleLayout}
      style={[
        styles.barTrack,
        { height, borderRadius, backgroundColor: trackColor },
        style,
      ]}
    >
      {clamped > 0 || trackWidth > 0 ? (
        trackWidth > 0 ? (
          <Animated.View
            style={[
              styles.barFill,
              {
                width: trackWidth,
                height,
                borderRadius,
                backgroundColor: children ? "transparent" : fillColor,
                transform: [{ translateX }, { scaleX: anim }],
              },
            ]}
          >
            {children}
          </Animated.View>
        ) : (
          <View
            style={[
              styles.barFill,
              {
                width: `${clamped * 100}%`,
                height,
                borderRadius,
                backgroundColor: children ? "transparent" : fillColor,
              },
            ]}
          >
            {children}
          </View>
        )
      ) : null}
    </View>
  );
}

export interface SegmentedOption {
  key: string;
  label: string;
  dotColor?: string;
}

interface SlidingSegmentedControlProps {
  options: ReadonlyArray<SegmentedOption>;
  selectedKey: string;
  onSelect: (key: string) => void;
  variant?: "light" | "obsidian";
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Native-style segmented control with a spring-gliding active thumb
 * (`useNativeDriver: true`), haptic feedback, and accessible `tablist`/`tab` roles.
 */
export function SlidingSegmentedControl({
  options,
  selectedKey,
  onSelect,
  variant = "light",
  compact = false,
  style,
}: SlidingSegmentedControlProps) {
  const reducedMotion = useReducedMotion();
  const [innerWidth, setInnerWidth] = useState(0);
  const selectedIdx = Math.max(
    0,
    options.findIndex((o) => o.key === selectedKey),
  );
  const segCount = Math.max(1, options.length);
  const segWidth = innerWidth > 0 ? innerWidth / segCount : 0;

  const slideX = useRef(new Animated.Value(0)).current;
  const hasLaidOutRef = useRef(false);

  useEffect(() => {
    if (segWidth <= 0) return;
    const target = selectedIdx * segWidth;
    if (!hasLaidOutRef.current || reducedMotion) {
      hasLaidOutRef.current = true;
      slideX.setValue(target);
      return;
    }
    Animated.spring(slideX, {
      toValue: target,
      tension: MOTION.pillTension,
      friction: MOTION.pillFriction,
      useNativeDriver: true,
    }).start();
  }, [selectedIdx, segWidth, reducedMotion, slideX]);

  const isObsidian = variant === "obsidian";
  const pad = compact ? 2 : 3;
  const scrollable = !compact && segCount > 4;

  if (scrollable) {
    return (
      <View
        style={[
          styles.segTrack,
          isObsidian ? styles.segTrackObsidian : styles.segTrackLight,
          { padding: pad },
          style,
        ]}
        accessibilityRole="tablist"
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.segScrollContent}
        >
          {options.map((opt) => {
            const active = opt.key === selectedKey;
            return (
              <Pressable
                key={opt.key}
                onPress={() => {
                  if (opt.key === selectedKey) return;
                  void Haptics.selectionAsync().catch(() => undefined);
                  onSelect(opt.key);
                }}
                hitSlop={{ top: 4, bottom: 4 }}
                style={[
                  styles.segOptionScrollable,
                  active &&
                    (isObsidian
                      ? styles.segThumbFallbackObsidian
                      : styles.segThumbFallbackLight),
                ]}
                accessibilityRole="tab"
                accessibilityLabel={opt.label}
                aria-selected={active}
                accessibilityState={{ selected: active }}
              >
                {opt.dotColor ? (
                  <View
                    style={[styles.segDot, { backgroundColor: opt.dotColor }]}
                  />
                ) : null}
                <Text
                  numberOfLines={1}
                  style={[
                    styles.segLabel,
                    isObsidian ? styles.segLabelObsidian : styles.segLabelLight,
                    active &&
                      (isObsidian
                        ? styles.segLabelObsidianActive
                        : styles.segLabelLightActive),
                  ]}
                >
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    );
  }

  return (
    <View
      style={[
        styles.segTrack,
        isObsidian ? styles.segTrackObsidian : styles.segTrackLight,
        compact && styles.segTrackCompact,
        { padding: pad },
        style,
      ]}
      accessibilityRole="tablist"
    >
      <View
        style={[
          styles.segInnerWrap,
          compact && { width: segCount * 50 },
        ]}
        onLayout={(e) => {
          const w = e.nativeEvent.layout.width;
          if (w > 0 && Math.abs(w - innerWidth) > 0.5) {
            setInnerWidth(w);
          }
        }}
      >
        {segWidth > 0 ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.segThumb,
              isObsidian ? styles.segThumbObsidian : styles.segThumbLight,
              compact && styles.segThumbCompact,
              {
                width: segWidth,
                transform: [{ translateX: slideX }],
              },
            ]}
          />
        ) : null}

        {options.map((opt) => {
          const active = opt.key === selectedKey;
          return (
            <Pressable
              key={opt.key}
              onPress={() => {
                if (opt.key === selectedKey) return;
                void Haptics.selectionAsync().catch(() => undefined);
                onSelect(opt.key);
              }}
              hitSlop={compact ? { top: 8, bottom: 8 } : { top: 4, bottom: 4 }}
              style={[
                styles.segOption,
                compact && styles.segOptionCompact,
                segWidth === 0 &&
                  active &&
                  (isObsidian
                    ? styles.segThumbFallbackObsidian
                    : styles.segThumbFallbackLight),
              ]}
              accessibilityRole="tab"
              accessibilityLabel={opt.label}
              aria-selected={active}
              accessibilityState={{ selected: active }}
            >
              {opt.dotColor ? (
                <View
                  style={[styles.segDot, { backgroundColor: opt.dotColor }]}
                />
              ) : null}
              <Text
                numberOfLines={1}
                style={[
                  styles.segLabel,
                  compact && styles.segLabelCompact,
                  isObsidian ? styles.segLabelObsidian : styles.segLabelLight,
                  active &&
                    (isObsidian
                      ? styles.segLabelObsidianActive
                      : styles.segLabelLightActive),
                ]}
              >
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** Gentle pulsing status beacon for pending Apple Pay items (static under Reduce Motion). */
export function PulsingDot({
  color = COLORS.tint,
  size = 8,
}: {
  color?: string;
  size?: number;
}) {
  const reducedMotion = useReducedMotion();
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reducedMotion) {
      pulse.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 1300,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.delay(900),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 0,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, reducedMotion]);

  const haloScale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 2.3],
  });
  const haloOpacity = pulse.interpolate({
    inputRange: [0, 0.25, 1],
    outputRange: [0.45, 0.32, 0],
  });

  return (
    <View
      style={{
        width: size,
        height: size,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {!reducedMotion ? (
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: color,
            opacity: haloOpacity,
            transform: [{ scale: haloScale }],
          }}
        />
      ) : null}
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: color,
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  barTrack: {
    overflow: "hidden",
    width: "100%",
  },
  barFill: {
    flexDirection: "row",
    overflow: "hidden",
  },
  segTrack: {
    borderRadius: RADIUS.md,
  },
  segTrackCompact: {
    borderRadius: RADIUS.sm + 1,
  },
  segTrackLight: {
    backgroundColor: COLORS.surfaceSubtle,
  },
  segTrackObsidian: {
    backgroundColor: COLORS.obsidianPillTrack,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.obsidianRim,
  },
  segInnerWrap: {
    flexDirection: "row",
    alignItems: "center",
    position: "relative",
  },
  segScrollContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  segOptionScrollable: {
    minHeight: 36,
    paddingHorizontal: 13,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  segThumb: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    borderRadius: RADIUS.sm,
  },
  segThumbCompact: {
    borderRadius: RADIUS.xs + 1,
  },
  segThumbLight: {
    backgroundColor: COLORS.surface,
    ...SHADOWS.pill,
  },
  segThumbObsidian: {
    backgroundColor: COLORS.white,
  },
  segThumbFallbackLight: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.sm,
    ...SHADOWS.pill,
  },
  segThumbFallbackObsidian: {
    backgroundColor: COLORS.white,
    borderRadius: RADIUS.xs + 1,
  },
  segOption: {
    flex: 1,
    minHeight: 36,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  segOptionCompact: {
    flex: 1,
    minWidth: 46,
    minHeight: 28,
    paddingHorizontal: 8,
  },
  segDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  segLabel: {
    fontSize: 13,
    fontWeight: "600",
  },
  segLabelCompact: {
    fontSize: 12.5,
  },
  segLabelLight: {
    color: COLORS.inkMuted,
  },
  segLabelLightActive: {
    color: COLORS.ink,
    fontWeight: "700",
  },
  segLabelObsidian: {
    color: COLORS.obsidianInkSecondary,
  },
  segLabelObsidianActive: {
    color: COLORS.obsidian,
    fontWeight: "700",
  },
});
