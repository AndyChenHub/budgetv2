import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import { useBudget } from "../../context/BudgetContext";
import { COLORS } from "../../theme";

export default function TabsLayout() {
  const { inboxCount } = useBudget();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: COLORS.primary,
        tabBarInactiveTintColor: COLORS.inkMuted,
        tabBarStyle: {
          backgroundColor: COLORS.surface,
          borderTopColor: COLORS.border,
          height: 84,
          paddingTop: 8,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: "600",
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Inbox",
          tabBarBadge: inboxCount > 0 ? inboxCount : undefined,
          tabBarBadgeStyle: { backgroundColor: COLORS.primary, color: COLORS.white },
          tabBarIcon: ({ color, size }) => (
            <Ionicons
              name="file-tray-outline"
              size={size}
              color={typeof color === "string" ? color : COLORS.inkMuted}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="ledger"
        options={{
          title: "Ledger",
          tabBarIcon: ({ color, size }) => (
            <Ionicons
              name="list-outline"
              size={size}
              color={typeof color === "string" ? color : COLORS.inkMuted}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="summary"
        options={{
          title: "Summary",
          tabBarIcon: ({ color, size }) => (
            <Ionicons
              name="pie-chart-outline"
              size={size}
              color={typeof color === "string" ? color : COLORS.inkMuted}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: "Settings",
          tabBarIcon: ({ color, size }) => (
            <Ionicons
              name="settings-outline"
              size={size}
              color={typeof color === "string" ? color : COLORS.inkMuted}
            />
          ),
        }}
      />
    </Tabs>
  );
}
