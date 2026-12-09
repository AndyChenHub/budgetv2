import * as Haptics from "expo-haptics";
import { Tabs } from "expo-router";
import { memo, useEffect, useMemo, useRef } from "react";
import { Animated, Platform, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons, type IoniconsName } from "../../components/Icon";
import { useReducedMotion } from "../../components/Motion";
import { useBudget } from "../../context/BudgetContext";
import { COLORS, MOTION, getTabBarMetrics } from "../../theme";

const AnimatedTabIcon = memo(function AnimatedTabIcon({
  name,
  size,
  color,
  focused,
}: {
  name: IoniconsName;
  size: number;
  color: string;
  focused: boolean;
}) {
  const reducedMotion = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const prevFocusedRef = useRef(focused);

  useEffect(() => {
    const wasFocused = prevFocusedRef.current;
    prevFocusedRef.current = focused;
    if (!wasFocused && focused && !reducedMotion) {
      scale.setValue(0.86);
      Animated.spring(scale, {
        toValue: 1,
        tension: MOTION.pressTension,
        friction: 15,
        useNativeDriver: true,
      }).start();
    } else if (reducedMotion) {
      scale.setValue(1);
    }
  }, [focused, reducedMotion, scale]);

  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ transform: [{ scale }] }}
    >
      <Ionicons
        name={name}
        size={size}
        color={color}
        importantForAccessibility="no"
      />
    </Animated.View>
  );
});

export default function TabsLayout() {
  const { myUnsortedCount } = useBudget();
  const insets = useSafeAreaInsets();
  const tabMetrics = useMemo(
    () => getTabBarMetrics(insets.bottom, Platform.OS),
    [insets.bottom],
  );
  const homeBadge =
    myUnsortedCount > 99
      ? "99+"
      : myUnsortedCount > 0
        ? myUnsortedCount
        : undefined;

  return (
    <Tabs
      screenListeners={{
        tabPress: () => {
          void Haptics.selectionAsync().catch(() => undefined);
        },
      }}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: COLORS.primary,
        tabBarInactiveTintColor: COLORS.inkMuted,
        tabBarStyle: {
          backgroundColor:
            Platform.OS === "ios" ? COLORS.tabBarIos : COLORS.surface,
          borderTopColor: COLORS.separator,
          borderTopWidth: StyleSheet.hairlineWidth,
          height: tabMetrics.height,
          paddingTop: tabMetrics.paddingTop,
          paddingBottom: tabMetrics.paddingBottom,
        },
        tabBarItemStyle: {
          justifyContent: "center",
          alignItems: "center",
        },
        tabBarIconStyle: {
          marginTop: 0,
          marginBottom: 2,
          height: 28,
          width: 48,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          lineHeight: 15,
          minHeight: 15,
          fontWeight: "500",
          letterSpacing: 0.05,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Home",
          tabBarBadge: homeBadge,
          tabBarBadgeStyle: {
            backgroundColor: COLORS.danger,
            color: COLORS.white,
            fontSize: 11,
            fontWeight: "600",
            fontVariant: ["tabular-nums"],
            minWidth: 18,
            height: 18,
            lineHeight: 16,
            paddingHorizontal: myUnsortedCount > 9 ? 4 : 0,
          },
          tabBarIcon: ({ color, focused }) => (
            <AnimatedTabIcon
              name={focused ? "wallet" : "wallet-outline"}
              size={23}
              focused={focused}
              color={
                focused
                  ? COLORS.tint
                  : typeof color === "string"
                    ? color
                    : COLORS.inkMuted
              }
            />
          ),
        }}
      />
      <Tabs.Screen
        name="summary"
        options={{
          title: "Summary",
          tabBarIcon: ({ color, focused }) => (
            <AnimatedTabIcon
              name={focused ? "stats-chart" : "stats-chart-outline"}
              size={22}
              focused={focused}
              color={
                focused
                  ? COLORS.tint
                  : typeof color === "string"
                    ? color
                    : COLORS.inkMuted
              }
            />
          ),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: "Settings",
          tabBarIcon: ({ color, focused }) => (
            <AnimatedTabIcon
              name={focused ? "settings" : "settings-outline"}
              size={22}
              focused={focused}
              color={
                focused
                  ? COLORS.tint
                  : typeof color === "string"
                    ? color
                    : COLORS.inkMuted
              }
            />
          ),
        }}
      />
    </Tabs>
  );
}
