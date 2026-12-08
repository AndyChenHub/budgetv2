import type { BudgetTransaction } from "@budget-app/shared";
import * as Crypto from "expo-crypto";
import * as Haptics from "expo-haptics";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useMemo, useState } from "react";
import { Platform } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthScreen } from "../components/AuthScreen";
import { TransactionEditorModal } from "../components/TransactionEditorModal";
import { TriageDeckScreen } from "../components/TriageDeckScreen";
import { BudgetProvider, useBudget } from "../context/BudgetContext";
import { getLocalTodayIso, installCryptoRandomProvider } from "../lib/id";
import { sortRecentTransactions } from "../lib/transactions";

// React Native Hermes omits Web Crypto globals (`globalThis.crypto`) by default.
// Wire `expo-crypto` (iOS SecRandomCopyBytes / NSUUID) before any mutations run;
// skip Web where `expo-crypto` delegates back to `globalThis.crypto`.
if (Platform.OS !== "web") {
  installCryptoRandomProvider({
    randomUUID: () => Crypto.randomUUID(),
    getRandomValues: (array) => Crypto.getRandomValues(array),
  });
}

function RootNavigator() {
  const {
    mode,
    authStatus,
    loading,
    error,
    household,
    activeMember,
    memberLinkStatus,
    myTransactions,
    triageGateDismissed,
    triageSessionStats,
    dismissTriageGate,
    recordTriageClassified,
    approveInbox,
    dismissInbox,
    simulateApplePayTap,
  } = useBudget();

  const [editingTx, setEditingTx] = useState<BudgetTransaction | null>(null);

  const pendingItems = useMemo(
    () =>
      sortRecentTransactions(
        myTransactions.filter((t) => t.status === "inbox"),
      ),
    [myTransactions],
  );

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

  // Launch screen after sign-in (or Demo launch): sequential card deck starting
  // with the most recent pending transaction before showing the budgeting tabs.
  const showTriageGate =
    !loading &&
    activeMember !== null &&
    !triageGateDismissed &&
    (pendingItems.length > 0 || triageSessionStats.count > 0);

  if (showTriageGate) {
    return (
      <>
        <TriageDeckScreen
          isDemo={mode === "demo"}
          pendingItems={pendingItems}
          categories={household.categories}
          currencyCode={household.currencyCode}
          todayIso={getLocalTodayIso()}
          classifiedThisSession={triageSessionStats.count}
          classifiedTotalCents={triageSessionStats.totalCents}
          onApprove={async (tx, category) => {
            await approveInbox(tx, {
              txDate: tx.txDate,
              description: tx.description,
              categoryType: category,
              amountCents: tx.amountCents,
            });
            recordTriageClassified(tx.amountCents);
            await Haptics.notificationAsync(
              Haptics.NotificationFeedbackType.Success,
            ).catch(() => undefined);
          }}
          onDismiss={async (tx) => {
            await dismissInbox(tx);
            await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
              () => undefined,
            );
          }}
          onEditDetails={(tx) => setEditingTx(tx)}
          onProceedToHome={dismissTriageGate}
          onSimulateTap={simulateApplePayTap}
        />

        <TransactionEditorModal
          visible={editingTx !== null}
          mode="approve"
          transaction={editingTx}
          categories={household.categories}
          currencyCode={household.currencyCode}
          onClose={() => setEditingTx(null)}
          onSubmit={async (values) => {
            if (!editingTx) return;
            await approveInbox(editingTx, values);
            recordTriageClassified(values.amountCents);
            await Haptics.notificationAsync(
              Haptics.NotificationFeedbackType.Success,
            ).catch(() => undefined);
          }}
          onDismissInbox={async (tx) => {
            await dismissInbox(tx);
          }}
        />
      </>
    );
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
