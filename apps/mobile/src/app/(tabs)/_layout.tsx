import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import { useEffect, useRef, type ComponentProps } from "react";
import { Animated, Platform, StyleSheet } from "react-native";
import { useReducedMotion } from "../../components/Motion";
import { useBudget } from "../../context/BudgetContext";
import { COLORS, MOTION } from "../../theme";

type IoniconName = ComponentProps<typeof Ionicons>["name"];

function AnimatedTabIcon({
  name,
  size,
  color,
  focused,
}: {
  name: IoniconName;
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
    <Animated.View style={{ transform: [{ scale }] }}>
      <Ionicons name={name} size={size} color={color} />
    </Animated.View>
  );
}

export default function TabsLayout() {
  const { myUnsortedCount } = useBudget();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: COLORS.primary,
        tabBarInactiveTintColor: COLORS.inkMuted,
        tabBarStyle: {
          backgroundColor:
            Platform.OS === "ios"
              ? "rgba(255, 255, 255, 0.94)"
              : COLORS.surface,
          borderTopColor: COLORS.separator,
          borderTopWidth: StyleSheet.hairlineWidth,
          height: Platform.OS === "ios" ? 86 : 68,
          paddingTop: 6,
          paddingBottom: Platform.OS === "ios" ? 24 : 8,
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
          tabBarBadge: myUnsortedCount > 0 ? myUnsortedCount : undefined,
          tabBarBadgeStyle: {
            backgroundColor: COLORS.danger,
            color: COLORS.white,
            fontSize: 11,
            fontWeight: "600",
            minWidth: 18,
            height: 18,
            lineHeight: 16,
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
