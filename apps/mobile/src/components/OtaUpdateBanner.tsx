import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useOtaUpdate } from "../context/OtaUpdateContext";
import { formatShortSha } from "../lib/otaUpdate";
import { COLORS, MOTION, RADIUS, SHADOWS, SPACING } from "../theme";
import { useReducedMotion } from "./Motion";

interface OtaUpdateBannerProps {
  /** Suppress floating pill when a full-screen flow or modal is covering the UI. */
  suppressed?: boolean;
}

/**
 * Compact floating Obsidian pill shown once a verified GitHub OTA update has
 * finished downloading in the background (or when a native `.ipa` upgrade is required).
 * Uses sibling `<Pressable>` elements (never nested) to preserve accessibility on iOS & Web.
 */
export function OtaUpdateBanner({ suppressed = false }: OtaUpdateBannerProps) {
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const {
    pendingReload,
    checkResult,
    bannerDismissed,
    modalOpen,
    reloading,
    reloadNow,
    openModal,
    dismissBanner,
  } = useOtaUpdate();

  const isNativeRequired =
    !pendingReload && checkResult?.status === "native_update_required";
  const visible =
    !suppressed &&
    !modalOpen &&
    !bannerDismissed &&
    (pendingReload !== null || isNativeRequired);

  const [rendered, setRendered] = useState(visible);
  const anim = useRef(new Animated.Value(visible ? 1 : 0)).current;

  useEffect(() => {
    if (visible) {
      setRendered(true);
    }
    if (reducedMotion) {
      anim.setValue(visible ? 1 : 0);
      if (!visible) setRendered(false);
      return;
    }
    Animated.spring(anim, {
      toValue: visible ? 1 : 0,
      tension: MOTION.pillTension,
      friction: MOTION.pillFriction,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished && !visible) setRendered(false);
    });
  }, [visible, reducedMotion, anim]);

  if (!rendered) return null;

  const translateY = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [20, 0],
  });

  // Sit gently above the bottom tab bar so top header controls (like + Quick Add) stay unobstructed.
  const bottomOffset = (Platform.OS === "ios" ? 96 : 78) + (insets.bottom > 34 ? insets.bottom - 24 : 0);
  const pendingVer = pendingReload?.version?.trim() ?? "";
  const nativeVer =
    checkResult?.status === "native_update_required"
      ? checkResult.manifest.version.trim()
      : "";
  const label = pendingReload
    ? pendingVer
      ? `Update v${pendingVer} ready`
      : "Update ready"
    : nativeVer
      ? `Reinstall v${nativeVer} required`
      : "App reinstall required";
  const sub = pendingReload
    ? `${formatShortSha(pendingReload.sha)} · Applies next launch`
    : "Tap for install options";

  return (
    <View
      style={[styles.host, { bottom: bottomOffset }]}
      pointerEvents="box-none"
      accessibilityLiveRegion="polite"
    >
      <Animated.View
        style={[
          styles.pill,
          {
            opacity: anim,
            transform: [{ translateY }],
          },
        ]}
      >
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            openModal(false);
          }}
          hitSlop={{ top: 4, bottom: 4 }}
          style={({ pressed }) => [
            styles.infoArea,
            pressed && styles.btnPressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel={`${label}. View update details.`}
        >
          <View
            style={[
              styles.dot,
              isNativeRequired ? styles.dotAmber : styles.dotGreen,
            ]}
          />
          <View style={styles.textCol}>
            <Text style={styles.title} numberOfLines={1}>
              {label}
            </Text>
            <Text style={styles.sub} numberOfLines={1}>
              {sub}
            </Text>
          </View>
        </Pressable>

        {pendingReload ? (
          <Pressable
            onPress={() => {
              void Haptics.notificationAsync(
                Haptics.NotificationFeedbackType.Success,
              ).catch(() => undefined);
              void reloadNow();
            }}
            disabled={reloading}
            hitSlop={{ top: 4, bottom: 4 }}
            style={({ pressed }) => [
              styles.reloadBtn,
              pressed && styles.btnPressed,
              reloading && styles.btnDisabled,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Restart app to apply update now"
          >
            {reloading ? (
              <ActivityIndicator size="small" color={COLORS.white} />
            ) : (
              <>
                <Ionicons name="refresh" size={13} color={COLORS.white} />
                <Text style={styles.reloadText}>Restart</Text>
              </>
            )}
          </Pressable>
        ) : (
          <Pressable
            onPress={() => openModal(false)}
            hitSlop={{ top: 4, bottom: 4 }}
            style={({ pressed }) => [
              styles.ipaBtn,
              pressed && styles.btnPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="View app update options"
          >
            <Text style={styles.reloadText}>View</Text>
          </Pressable>
        )}

        <Pressable
          onPress={dismissBanner}
          disabled={reloading}
          style={({ pressed }) => [
            styles.closeBtn,
            pressed && styles.btnPressed,
            reloading && styles.btnDisabled,
          ]}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel="Dismiss update notice"
        >
          <Ionicons name="close" size={16} color={COLORS.obsidianInkMuted} />
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: "absolute",
    left: SPACING.md,
    right: SPACING.md,
    alignItems: "center",
    zIndex: 50,
    ...(Platform.OS === "web" ? { pointerEvents: "box-none" as const } : {}),
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.obsidian,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.obsidianRim,
    borderTopColor: COLORS.obsidianRimTop,
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 6,
    gap: 8,
    maxWidth: 420,
    width: "100%",
    minHeight: 50,
    ...SHADOWS.obsidian,
  },
  infoArea: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 38,
    paddingRight: 2,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    flexShrink: 0,
  },
  dotGreen: {
    backgroundColor: COLORS.obsidianSuccess,
  },
  dotAmber: {
    backgroundColor: COLORS.obsidianWarning,
  },
  textCol: {
    flex: 1,
    gap: 1,
  },
  title: {
    fontSize: 13.5,
    fontWeight: "700",
    color: COLORS.obsidianInk,
    letterSpacing: -0.2,
    fontVariant: ["tabular-nums"],
  },
  sub: {
    fontSize: 11,
    fontWeight: "500",
    color: COLORS.obsidianInkMuted,
    fontVariant: ["tabular-nums"],
  },
  reloadBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    backgroundColor: COLORS.primary,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 13,
    minHeight: 36,
    minWidth: 76,
  },
  ipaBtn: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.warning,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 13,
    minHeight: 36,
    minWidth: 60,
  },
  reloadText: {
    fontSize: 12.5,
    fontWeight: "700",
    color: COLORS.white,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  btnPressed: {
    opacity: 0.78,
  },
  btnDisabled: {
    opacity: 0.55,
  },
});
