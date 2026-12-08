import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthScreen } from "../components/AuthScreen";
import { BudgetProvider, useBudget } from "../context/BudgetContext";

function RootNavigator() {
  const { mode, authStatus, loading, error, activeMember, memberLinkStatus } =
    useBudget();

  if (mode === "supabase") {
    if (authStatus === "loading") {
      return <AuthScreen key="loading-auth" variant="loading" />;
    }
    if (authStatus === "signed_out") {
      return <AuthScreen key="sign_in" variant="sign_in" />;
    }
    if (loading && !activeMember) {
      return <AuthScreen key="loading-data" variant="loading" />;
    }
    if (!activeMember && error) {
      return <AuthScreen key="load_error" variant="load_error" />;
    }
    if (memberLinkStatus === "unlinked") {
      return <AuthScreen key="unlinked" variant="unlinked" />;
    }
  }

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="(tabs)" />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <BudgetProvider>
        <StatusBar style="dark" />
        <RootNavigator />
      </BudgetProvider>
    </SafeAreaProvider>
  );
}
