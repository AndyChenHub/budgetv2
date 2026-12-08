import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import { Platform, StyleSheet } from "react-native";
import { useBudget } from "../../context/BudgetContext";
import { COLORS } from "../../theme";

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
            <Ionicons
              name={focused ? "wallet" : "wallet-outline"}
              size={23}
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
            <Ionicons
              name={focused ? "stats-chart" : "stats-chart-outline"}
              size={22}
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
            <Ionicons
              name={focused ? "settings" : "settings-outline"}
              size={22}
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
