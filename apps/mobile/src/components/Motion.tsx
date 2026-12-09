import { formatCents } from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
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
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type PressableProps,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { COLORS, MOTION, RADIUS, SHADOWS, splitFormattedCurrency } from "../theme";
import { Ionicons } from "./Icon";

// Shared single-subscription external store for OS / browser Reduce Motion (PA15).
type Listener = () => void;

const reducedMotionListeners = new Set<Listener>();
let reducedMotionSnapshot = false;
let teardownReducedMotion: (() => void) | null = null;

function readInitialWebReducedMotion(): boolean {
  if (
    Platform.OS === "web" &&
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function"
  ) {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  return reducedMotionSnapshot;
}

function setReducedMotionSnapshot(next: boolean): void {
  if (next === reducedMotionSnapshot) return;
  reducedMotionSnapshot = next;
  for (const listener of reducedMotionListeners) {
    listener();
  }
}

function ensureReducedMotionSubscription(): void {
  if (teardownReducedMotion) return;
  let active = true;

  if (
    Platform.OS === "web" &&
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function"
  ) {
    reducedMotionSnapshot = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
  }

  if (typeof AccessibilityInfo?.isReduceMotionEnabled === "function") {
    AccessibilityInfo.isReduceMotionEnabled()
      .then((val) => {
        if (active) setReducedMotionSnapshot(Boolean(val));
      })
      .catch(() => undefined);
  }

  const nativeSub =
    typeof AccessibilityInfo?.addEventListener === "function"
      ? AccessibilityInfo.addEventListener("reduceMotionChanged", (val) => {
          setReducedMotionSnapshot(Boolean(val));
        })
      : null;

  let removeWebListener: (() => void) | null = null;
  if (
    Platform.OS === "web" &&
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function"
  ) {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = (e: MediaQueryListEvent) => {
      setReducedMotionSnapshot(e.matches);
    };
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onChange);
      removeWebListener = () => mq.removeEventListener("change", onChange);
    }
  }

  teardownReducedMotion = () => {
    active = false;
    nativeSub?.remove();
    removeWebListener?.();
    teardownReducedMotion = null;
  };
}

function subscribeReducedMotion(listener: Listener): () => void {
  ensureReducedMotionSubscription();
  reducedMotionListeners.add(listener);
  return () => {
    reducedMotionListeners.delete(listener);
    if (reducedMotionListeners.size === 0 && teardownReducedMotion) {
      teardownReducedMotion();
    }
  };
}

function getReducedMotionSnapshot(): boolean {
  return teardownReducedMotion
    ? reducedMotionSnapshot
    : readInitialWebReducedMotion();
}

function getReducedMotionServerSnapshot(): boolean {
  return false;
}

/**
 * Tracks iOS/Android `AccessibilityInfo.isReduceMotionEnabled()` and Web
 * `prefers-reduced-motion: reduce` through one shared lazy app-wide listener.
 */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    getReducedMotionServerSnapshot,
  );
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
 * (`useNativeDriver: true`). Disables scale travel when Reduce Motion is enabled
 * and always forwards `disabled` into `accessibilityState`.
 */
export function SpringPressable({
  children,
  style,
  contentStyle,
  scaleTo = 0.96,
  haptic = "none",
  disabled,
  accessibilityState,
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

  const mergedAccessibilityState = {
    disabled: Boolean(disabled),
    ...accessibilityState,
  };

  return (
    <Pressable
      {...rest}
      disabled={disabled}
      accessibilityState={mergedAccessibilityState}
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
  accessibilityLabel?: string;
}

/**
 * Quartic ease-out rolling integer-cent currency readout for hero figures.
 * Driven by the monotonic `requestAnimationFrame` timestamp, skips redundant
 * renders when rounded cents are unchanged, preserves a stable final-value
 * `accessibilityLabel` for VoiceOver, and updates immediately under Reduce Motion.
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
  accessibilityLabel,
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
      if (currentRef.current !== to) {
        currentRef.current = to;
      }
      setDisplayCents((prev) => (prev === to ? prev : to));
      return;
    }

    let startTime: number | null = null;
    const diff = to - from;

    const tick = (now: number) => {
      const stamp = typeof now === "number" && Number.isFinite(now) ? now : Date.now();
      if (startTime === null) {
        startTime = stamp;
      }
      const elapsed = Math.max(0, stamp - startTime);
      const t = Math.min(1, elapsed / durationMs);
      // Quartic ease-out mirrors Apple Wallet's crisp damped deceleration.
      const eased = 1 - Math.pow(1 - t, 4);
      const next = t >= 1 ? to : Math.round(from + diff * eased);
      if (next !== currentRef.current) {
        currentRef.current = next;
        setDisplayCents(next);
      }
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

  const finalFormatted = formatCents(cents, currencyCode);
  const displayFormatted =
    displayCents === cents ? finalFormatted : formatCents(displayCents, currencyCode);
  const parts = splitFormattedCurrency(displayFormatted);

  return (
    <Text
      style={style}
      numberOfLines={numberOfLines}
      adjustsFontSizeToFit={adjustsFontSizeToFit}
      minimumFontScale={minimumFontScale}
      accessibilityLabel={accessibilityLabel ?? `${prefix}${finalFormatted}`}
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

  const translateX = useMemo(
    () =>
      anim.interpolate({
        inputRange: [0, 1],
        outputRange: [-(trackWidth / 2), 0],
      }),
    [anim, trackWidth],
  );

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

interface SegmentRect {
  x: number;
  width: number;
}

interface SlidingSegmentedControlProps {
  options: ReadonlyArray<SegmentedOption>;
  selectedKey: string;
  onSelect: (key: string) => void;
  variant?: "light" | "obsidian";
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}

const REGULAR_HIT_SLOP = { top: 3, bottom: 3 } as const;
const COMPACT_HIT_SLOP = { top: 6, bottom: 6 } as const;

/**
 * Native-style segmented control with content-weighted sizing (preventing label
 * truncation like `"• Toget..."` at 375pt), crisp spring-gliding thumb physics
 * (`useNativeDriver: true`, instant under Reduce Motion), subtle overflow chevron
 * hints when scrollable, haptic feedback, and accessible `tablist`/`tab` roles.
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
  const [segLayouts, setSegLayouts] = useState<Record<string, SegmentRect>>({});
  const [scrollMetrics, setScrollMetrics] = useState({
    x: 0,
    viewportWidth: 0,
    contentWidth: 0,
  });

  const optionsSignature = useMemo(
    () => options.map((o) => `${o.key}:${o.label}`).join("|"),
    [options],
  );
  const prevSignatureRef = useRef(optionsSignature);
  const slideX = useRef(new Animated.Value(0)).current;
  const hasLaidOutRef = useRef(false);

  const selectedOption =
    options.find((o) => o.key === selectedKey) ?? options[0] ?? null;
  const activeRect = selectedOption ? segLayouts[selectedOption.key] : undefined;

  useEffect(() => {
    if (prevSignatureRef.current !== optionsSignature) {
      prevSignatureRef.current = optionsSignature;
      hasLaidOutRef.current = false;
      setSegLayouts({});
    }
  }, [optionsSignature]);

  useEffect(() => {
    if (!activeRect || activeRect.width <= 0) return;
    if (!hasLaidOutRef.current || reducedMotion) {
      hasLaidOutRef.current = true;
      slideX.setValue(activeRect.x);
      return;
    }
    Animated.spring(slideX, {
      toValue: activeRect.x,
      tension: MOTION.pillTension,
      friction: MOTION.pillFriction,
      useNativeDriver: true,
    }).start();
  }, [activeRect?.x, activeRect?.width, reducedMotion, slideX]);

  const handleOptionLayout = (key: string) => (e: LayoutChangeEvent) => {
    const { x, width } = e.nativeEvent.layout;
    if (width <= 0) return;
    setSegLayouts((prev) => {
      const existing = prev[key];
      if (
        existing &&
        Math.abs(existing.x - x) < 0.5 &&
        Math.abs(existing.width - width) < 0.5
      ) {
        return prev;
      }
      return { ...prev, [key]: { x, width } };
    });
  };

  const handleScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
    setScrollMetrics((prev) => {
      if (
        Math.abs(prev.x - contentOffset.x) < 1 &&
        Math.abs(prev.viewportWidth - layoutMeasurement.width) < 1 &&
        Math.abs(prev.contentWidth - contentSize.width) < 1
      ) {
        return prev;
      }
      return {
        x: contentOffset.x,
        viewportWidth: layoutMeasurement.width,
        contentWidth: contentSize.width,
      };
    });
  };

  const isObsidian = variant === "obsidian";
  const pad = compact ? 2 : 3;
  const segCount = Math.max(1, options.length);
  const scrollable = !compact && segCount > 4;
  const isNarrow = !compact && innerWidth > 0 && innerWidth < 360;

  if (scrollable) {
    const hasOverflow = scrollMetrics.contentWidth > scrollMetrics.viewportWidth + 4;
    const canScrollLeft = hasOverflow && scrollMetrics.x > 4;
    const canScrollRight =
      hasOverflow &&
      scrollMetrics.x + scrollMetrics.viewportWidth < scrollMetrics.contentWidth - 4;
    const indicatorBg = isObsidian
      ? styles.scrollEdgeObsidian
      : styles.scrollEdgeLight;
    const chevronColor = isObsidian ? COLORS.obsidianInkSecondary : COLORS.inkSecondary;

    return (
      <View
        style={[
          styles.segTrack,
          styles.segTrackScrollWrap,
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
          onScroll={handleScroll}
          scrollEventThrottle={16}
          onLayout={(e) => {
            const w = e.nativeEvent.layout.width;
            setScrollMetrics((prev) =>
              Math.abs(prev.viewportWidth - w) < 1
                ? prev
                : { ...prev, viewportWidth: w },
            );
          }}
          onContentSizeChange={(w) => {
            setScrollMetrics((prev) =>
              Math.abs(prev.contentWidth - w) < 1
                ? prev
                : { ...prev, contentWidth: w },
            );
          }}
        >
          {activeRect ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.segThumb,
                isObsidian ? styles.segThumbObsidian : styles.segThumbLight,
                {
                  width: activeRect.width,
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
                onLayout={handleOptionLayout(opt.key)}
                onPress={() => {
                  if (opt.key === selectedKey) return;
                  void Haptics.selectionAsync().catch(() => undefined);
                  onSelect(opt.key);
                }}
                hitSlop={REGULAR_HIT_SLOP}
                style={[
                  styles.segOptionScrollable,
                  !activeRect &&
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

        {canScrollLeft ? (
          <View
            pointerEvents="none"
            style={[styles.scrollEdgeIndicator, styles.scrollEdgeLeft, indicatorBg]}
          >
            <Ionicons name="chevron-back" size={13} color={chevronColor} />
          </View>
        ) : null}
        {canScrollRight ? (
          <View
            pointerEvents="none"
            style={[styles.scrollEdgeIndicator, styles.scrollEdgeRight, indicatorBg]}
          >
            <Ionicons name="chevron-forward" size={13} color={chevronColor} />
          </View>
        ) : null}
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
        style={styles.segInnerWrap}
        onLayout={(e) => {
          const w = e.nativeEvent.layout.width;
          if (w > 0 && Math.abs(w - innerWidth) > 0.5) {
            setInnerWidth(w);
          }
        }}
      >
        {activeRect ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.segThumb,
              isObsidian ? styles.segThumbObsidian : styles.segThumbLight,
              compact && styles.segThumbCompact,
              {
                width: activeRect.width,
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
              onLayout={handleOptionLayout(opt.key)}
              onPress={() => {
                if (opt.key === selectedKey) return;
                void Haptics.selectionAsync().catch(() => undefined);
                onSelect(opt.key);
              }}
              hitSlop={compact ? COMPACT_HIT_SLOP : REGULAR_HIT_SLOP}
              style={[
                styles.segOption,
                isNarrow && styles.segOptionNarrow,
                compact && styles.segOptionCompact,
                !activeRect &&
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
                  style={[
                    styles.segDot,
                    isNarrow && styles.segDotNarrow,
                    { backgroundColor: opt.dotColor },
                  ]}
                />
              ) : null}
              <Text
                numberOfLines={1}
                style={[
                  styles.segLabel,
                  isNarrow && styles.segLabelNarrow,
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

  const { haloScale, haloOpacity } = useMemo(
    () => ({
      haloScale: pulse.interpolate({
        inputRange: [0, 1],
        outputRange: [1, 2.3],
      }),
      haloOpacity: pulse.interpolate({
        inputRange: [0, 0.25, 1],
        outputRange: [0.45, 0.32, 0],
      }),
    }),
    [pulse],
  );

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
  segTrackScrollWrap: {
    position: "relative",
  },
  segTrackCompact: {
    borderRadius: RADIUS.sm + 1,
    alignSelf: "flex-start",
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
    position: "relative",
    gap: 2,
  },
  segOptionScrollable: {
    minHeight: 38,
    paddingHorizontal: 12,
    paddingVertical: 6,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
  },
  scrollEdgeIndicator: {
    position: "absolute",
    top: 3,
    bottom: 3,
    width: 22,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: RADIUS.sm,
  },
  scrollEdgeLeft: {
    left: 3,
  },
  scrollEdgeRight: {
    right: 3,
  },
  scrollEdgeLight: {
    backgroundColor: COLORS.scrollEdgeLight,
  },
  scrollEdgeObsidian: {
    backgroundColor: COLORS.scrollEdgeObsidian,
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
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: "auto",
    minHeight: 38,
    paddingHorizontal: 8,
    paddingVertical: 6,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
  },
  segOptionNarrow: {
    paddingHorizontal: 6,
    gap: 4,
  },
  segOptionCompact: {
    flexGrow: 0,
    flexShrink: 0,
    minWidth: 44,
    minHeight: 32,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  segDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  segDotNarrow: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  segLabel: {
    fontSize: 13,
    fontWeight: "600",
  },
  segLabelNarrow: {
    fontSize: 12.5,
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
