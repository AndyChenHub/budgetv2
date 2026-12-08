import type { BudgetTransaction } from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useMemo, useState } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthScreen } from "../components/AuthScreen";
import { TransactionEditorModal } from "../components/TransactionEditorModal";
import { TriageDeckScreen } from "../components/TriageDeckScreen";
import { BudgetProvider, useBudget } from "../context/BudgetContext";
import { getLocalTodayIso } from "../lib/id";
import { COLORS } from "../theme";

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
    () => myTransactions.filter((t) => t.status === "inbox"),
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

  // First screen after sign-in (or Demo launch): Tinder-style card stack to classify
  // pending transactions before proceeding to the Finance Dashboard home screen.
  const showTriageGate =
    !loading &&
    activeMember !== null &&
    !triageGateDismissed &&
    (pendingItems.length > 0 || triageSessionStats.count > 0);

  if (showTriageGate) {
    return (
      <>
        <TriageDeckScreen
          memberName={activeMember.displayName}
          memberColor={activeMember.avatarColor || COLORS.primary}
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
