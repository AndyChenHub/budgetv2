import type { BudgetScope, BudgetTransaction } from "@budget-app/shared";
import * as Crypto from "expo-crypto";
import * as Haptics from "expo-haptics";
import { Stack, usePathname } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useMemo, useRef, useState } from "react";
import { Platform } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppleWalletConnectModal } from "../components/AppleWalletConnectModal";
import { AuthScreen } from "../components/AuthScreen";
import { BudgetSetupWizard } from "../components/BudgetSetupWizard";
import { GithubUpdaterModal } from "../components/GithubUpdaterModal";
import { OtaUpdateBanner } from "../components/OtaUpdateBanner";
import { TransactionEditorModal } from "../components/TransactionEditorModal";
import { TriageDeckScreen } from "../components/TriageDeckScreen";
import { BudgetProvider, useBudget } from "../context/BudgetContext";
import { OtaUpdateProvider } from "../context/OtaUpdateContext";
import { getLocalTodayIso, installCryptoRandomProvider } from "../lib/id";
import { installOtaAssetSourceFix } from "../lib/otaAssets";
import { sortRecentTransactions } from "../lib/transactions";

// React Native Hermes omits Web Crypto globals (`globalThis.crypto`) by default.
// Wire `expo-crypto` (iOS SecRandomCopyBytes / NSUUID) before any mutations run;
// skip Web where `expo-crypto` delegates back to `globalThis.crypto`.
if (Platform.OS !== "web") {
  installCryptoRandomProvider({
    randomUUID: () => Crypto.randomUUID(),
    getRandomValues: (array) => Crypto.getRandomValues(array),
    sha256Hex: (input) =>
      Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, input),
  });
}

// Keep bundled fonts (Ionicons.ttf) and static PNGs resolving inside the `.ipa`
// main bundle when booting a downloaded Hermes `.hbc` from Application Support.
if (Platform.OS === "ios") {
  installOtaAssetSourceFix();
}

function RootNavigator() {
  const {
    mode,
    authStatus,
    loading,
    error,
    ingestWebhookUrl,
    household,
    members,
    activeMember,
    memberLinkStatus,
    transactions,
    myTransactions,
    recurringItems,
    queuedMutations,
    syncingQueue,
    triageGateDismissed,
    triageSessionStats,
    dismissTriageGate,
    reopenTriageDeck,
    recordTriageClassified,
    approveInbox,
    dismissInbox,
    addCategory,
    deleteCategory,
    saveRecurringItem,
    deleteRecurringItem,
    setCategoryBudget,
    setSharedCategoryBudget,
    updateSavingsGoal,
    setupWizardOpen,
    closeSetupWizard,
    completeSetup,
    refresh,
    walletConnection,
    walletPrefsLoaded,
    walletModalOpen,
    openWalletConnectModal,
    closeWalletConnectModal,
    rotateMyIngestToken,
    sendWalletTestTap,
    simulateApplePayTap,
  } = useBudget();

  const pathname = usePathname();
  const [editingTx, setEditingTx] = useState<BudgetTransaction | null>(null);
  const [editingScope, setEditingScope] = useState<BudgetScope>("personal");
  const autoPromptedKeyRef = useRef<string | null>(null);
  const deckHandoffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (deckHandoffTimerRef.current) {
        clearTimeout(deckHandoffTimerRef.current);
      }
    };
  }, []);

  const pendingItems = useMemo(
    () =>
      sortRecentTransactions(
        myTransactions.filter((t) => t.status === "inbox"),
      ),
    [myTransactions],
  );

  // One-time guided budgeting setup shown once per member until completed/skipped,
  // or whenever reopened manually from Settings / the yearly goal card.
  const needsInitialSetup =
    !loading &&
    activeMember !== null &&
    mode === "supabase" &&
    !activeMember.setupCompletedAt;
  const showSetupWizard =
    !loading && activeMember !== null && (setupWizardOpen || needsInitialSetup);

  // Launch screen after sign-in (or Demo launch): sequential card deck starting
  // with the most recent pending transaction before showing the budgeting tabs.
  const showTriageGate =
    !loading &&
    !showSetupWizard &&
    activeMember !== null &&
    !triageGateDismissed &&
    (pendingItems.length > 0 || triageSessionStats.count > 0);

  // First-run Apple Wallet setup popup: automatically shown once when the user
  // enters the dashboard with zero Shortcut taps received and no prior dismissal.
  useEffect(() => {
    if (!activeMember) {
      autoPromptedKeyRef.current = null;
      return;
    }
    if (
      loading ||
      showSetupWizard ||
      showTriageGate ||
      !walletPrefsLoaded ||
      !walletConnection.shouldAutoPrompt
    ) {
      return;
    }
    if (mode === "supabase" && authStatus !== "signed_in") return;
    const key = `${mode}:${activeMember.id}`;
    if (autoPromptedKeyRef.current === key) return;
    const timer = setTimeout(() => {
      autoPromptedKeyRef.current = key;
      openWalletConnectModal();
    }, 520);
    return () => clearTimeout(timer);
  }, [
    loading,
    activeMember,
    showSetupWizard,
    showTriageGate,
    walletPrefsLoaded,
    walletConnection.shouldAutoPrompt,
    mode,
    authStatus,
    openWalletConnectModal,
  ]);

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

  if (showSetupWizard && activeMember) {
    return (
      <BudgetSetupWizard
        household={household}
        members={members}
        activeMember={activeMember}
        transactions={transactions}
        recurringItems={recurringItems}
        isRerun={!needsInitialSetup}
        walletConnected={walletConnection.verifiedLive}
        onAddCategory={addCategory}
        onDeleteCategory={deleteCategory}
        onSaveRecurringItem={saveRecurringItem}
        onDeleteRecurringItem={deleteRecurringItem}
        onSetCategoryBudget={setCategoryBudget}
        onSetSharedCategoryBudget={setSharedCategoryBudget}
        onUpdateSavingsGoal={updateSavingsGoal}
        onComplete={completeSetup}
        onClose={closeSetupWizard}
      />
    );
  }

  if (showTriageGate) {
    return (
      <>
        <TriageDeckScreen
          isDemo={mode === "demo"}
          pendingItems={pendingItems}
          categories={household.categories}
          categoryStyles={household.categoryStyles}
          currencyCode={household.currencyCode}
          todayIso={getLocalTodayIso()}
          classifiedThisSession={triageSessionStats.count}
          classifiedTotalCents={triageSessionStats.totalCents}
          queuedCount={queuedMutations.length}
          syncingQueue={syncingQueue}
          onApprove={async (tx, category, budgetScope, signedAmountCents) => {
            await approveInbox(tx, {
              txDate: tx.txDate,
              description: tx.description,
              categoryType: category,
              amountCents: signedAmountCents,
              budgetScope,
            });
            recordTriageClassified(signedAmountCents);
            void Haptics.notificationAsync(
              Haptics.NotificationFeedbackType.Success,
            ).catch(() => undefined);
          }}
          onDismiss={async (tx) => {
            await dismissInbox(tx);
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
              () => undefined,
            );
          }}
          onEditDetails={(tx, draftScope, signedAmountCents) => {
            setEditingScope(draftScope ?? tx.budgetScope ?? "personal");
            setEditingTx(
              typeof signedAmountCents === "number"
                ? { ...tx, amountCents: signedAmountCents }
                : tx,
            );
          }}
          onProceedToHome={dismissTriageGate}
          onSimulateTap={simulateApplePayTap}
        />

        <TransactionEditorModal
          visible={editingTx !== null}
          mode="approve"
          transaction={editingTx}
          categories={household.categories}
          currencyCode={household.currencyCode}
          personalLabel={activeMember?.displayName}
          defaultBudgetScope={editingScope}
          onClose={() => setEditingTx(null)}
          onSubmit={async (values) => {
            if (!editingTx) return;
            await approveInbox(editingTx, values);
            recordTriageClassified(values.amountCents);
            void Haptics.notificationAsync(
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
    <>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="import-statement" />
      </Stack>

      <OtaUpdateBanner
        suppressed={
          walletModalOpen ||
          editingTx !== null ||
          pathname === "/import-statement"
        }
      />

      <GithubUpdaterModal />

      <AppleWalletConnectModal
        visible={walletModalOpen && activeMember !== null}
        mode={mode}
        memberName={activeMember?.displayName ?? "your account"}
        webhookUrl={ingestWebhookUrl}
        connection={walletConnection}
        onClose={closeWalletConnectModal}
        onRotateToken={rotateMyIngestToken}
        onSendTestTap={sendWalletTestTap}
        onRefreshTransactions={refresh}
        onOpenSortingDeck={() => {
          if (Platform.OS === "ios") {
            if (deckHandoffTimerRef.current) {
              clearTimeout(deckHandoffTimerRef.current);
            }
            deckHandoffTimerRef.current = setTimeout(() => {
              reopenTriageDeck();
            }, 260);
          } else {
            reopenTriageDeck();
          }
        }}
      />
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <OtaUpdateProvider>
        <BudgetProvider>
          <StatusBar style="dark" />
          <RootNavigator />
        </BudgetProvider>
      </OtaUpdateProvider>
    </SafeAreaProvider>
  );
}
