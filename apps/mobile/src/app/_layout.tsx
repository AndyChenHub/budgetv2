import type { BudgetScope, BudgetTransaction } from "@budget-app/shared";
import * as Crypto from "expo-crypto";
import * as Haptics from "expo-haptics";
import { Stack, usePathname, type ErrorBoundaryProps } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { AppleWalletConnectModal } from "../components/AppleWalletConnectModal";
import { AuthScreen } from "../components/AuthScreen";
import { BudgetSetupWizard } from "../components/BudgetSetupWizard";
import { GithubUpdaterModal } from "../components/GithubUpdaterModal";
import { Ionicons } from "../components/Icon";
import { OtaUpdateBanner } from "../components/OtaUpdateBanner";
import { TransactionEditorModal } from "../components/TransactionEditorModal";
import { TriageDeckScreen } from "../components/TriageDeckScreen";
import { BudgetProvider, useBudget } from "../context/BudgetContext";
import { OtaUpdateProvider } from "../context/OtaUpdateContext";
import { getLocalTodayIso, installCryptoRandomProvider } from "../lib/id";
import { installOtaAssetSourceFix } from "../lib/otaAssets";
import { sortRecentTransactions } from "../lib/transactions";
import { COLORS, LAYOUT, RADIUS, SHADOWS, SPACING } from "../theme";

export function ErrorBoundary({ retry }: ErrorBoundaryProps) {
  return (
    <SafeAreaProvider>
      <SafeAreaView style={errorStyles.safe}>
        <View style={errorStyles.card} accessibilityRole="alert">
          <View style={errorStyles.iconWrap}>
            <Ionicons
              name="alert-circle-outline"
              size={28}
              color={COLORS.danger}
              importantForAccessibility="no"
            />
          </View>
          <Text style={errorStyles.title} accessibilityRole="header">
            Something went wrong
          </Text>
          <Text style={errorStyles.body}>
            An unexpected error interrupted this screen. Your saved household
            budget data is safe.
          </Text>
          <Pressable
            onPress={() => void retry()}
            style={({ pressed }) => [
              errorStyles.retryBtn,
              pressed && errorStyles.retryBtnPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Try again"
          >
            <Text style={errorStyles.retryText}>Try Again</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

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
    conflictNotice,
    clearConflictNotice,
    rejectedNotice,
    clearRejectedNotice,
    storageWarning,
    clearStorageWarning,
    categoryStyles,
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
    flushOfflineQueue,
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
    saveWalletKeyToKeychain,
    clearWalletKeyFromKeychain,
    walletKeychainRevision,
    sendWalletTestTap,
    simulateApplePayTap,
  } = useBudget();

  const pathname = usePathname();
  const [editingTx, setEditingTx] = useState<BudgetTransaction | null>(null);
  const [editingScope, setEditingScope] = useState<BudgetScope>("personal");
  const [editingSuggestedCategory, setEditingSuggestedCategory] = useState<
    string | null
  >(null);
  const autoPromptedKeyRef = useRef<string | null>(null);
  const deckHandoffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleClearEditing = useCallback(() => {
    setEditingTx(null);
    setEditingSuggestedCategory(null);
  }, []);

  const handleClearRejected = useCallback(() => {
    if (rejectedNotice) clearRejectedNotice();
    if (storageWarning) clearStorageWarning();
  }, [rejectedNotice, storageWarning, clearRejectedNotice, clearStorageWarning]);

  const handleRetryQueue = useCallback(() => {
    void flushOfflineQueue();
  }, [flushOfflineQueue]);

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

  const isAuthBlocked =
    mode === "supabase" &&
    (authStatus === "loading" ||
      authStatus === "signed_out" ||
      (loading && !activeMember) ||
      (!activeMember && Boolean(error)) ||
      memberLinkStatus === "unlinked");

  // One-time guided budgeting setup shown once per member until completed/skipped,
  // or whenever reopened manually from Settings / the yearly goal card.
  const needsInitialSetup =
    !isAuthBlocked &&
    !loading &&
    activeMember !== null &&
    mode === "supabase" &&
    !activeMember.setupCompletedAt;
  const showSetupWizard =
    !isAuthBlocked &&
    !loading &&
    activeMember !== null &&
    (setupWizardOpen || needsInitialSetup);

  // Launch screen after sign-in (or Demo launch): sequential card deck starting
  // with the most recent pending transaction before showing the budgeting tabs.
  // Stays mounted while an inbox card is open in the detail editor so Realtime
  // updates never dismiss edits abruptly mid-session.
  const showTriageGate =
    !isAuthBlocked &&
    !loading &&
    !showSetupWizard &&
    activeMember !== null &&
    !triageGateDismissed &&
    (pendingItems.length > 0 ||
      triageSessionStats.count > 0 ||
      editingTx !== null);

  // Always release any lingering triage edit snapshot once we leave the gate so
  // `OtaUpdateBanner` cannot remain suppressed on the tabs navigator.
  useEffect(() => {
    if (!showTriageGate && editingTx !== null) {
      setEditingTx(null);
      setEditingSuggestedCategory(null);
    }
  }, [showTriageGate, editingTx]);

  const editingRealtimeNotice = useMemo(() => {
    if (!editingTx) return null;
    const latest = myTransactions.find((t) => t.id === editingTx.id);
    if (!latest || latest.status !== "inbox") {
      return "This pending transaction was already sorted or removed on another device.";
    }
    if (latest.version !== editingTx.version) {
      return "This pending transaction was updated elsewhere. Review details before saving.";
    }
    return null;
  }, [editingTx, myTransactions]);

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
          categoryStyles={categoryStyles}
          currencyCode={household.currencyCode}
          todayIso={getLocalTodayIso()}
          classifiedThisSession={triageSessionStats.count}
          classifiedTotalCents={triageSessionStats.totalCents}
          queuedCount={queuedMutations.length}
          syncingQueue={syncingQueue}
          conflictNotice={conflictNotice}
          onClearConflict={clearConflictNotice}
          rejectedNotice={rejectedNotice ?? storageWarning}
          onClearRejected={handleClearRejected}
          onRetryQueue={handleRetryQueue}
          onApprove={async (tx, category, budgetScope, signedAmountCents) => {
            await approveInbox(tx, {
              txDate: tx.txDate,
              description: tx.description,
              categoryType: category,
              amountCents: signedAmountCents,
              budgetScope,
            });
            recordTriageClassified(signedAmountCents);
          }}
          onDismiss={async (tx) => {
            await dismissInbox(tx);
          }}
          onEditDetails={(
            tx,
            draftScope,
            signedAmountCents,
            suggestedCategory,
          ) => {
            setEditingScope(draftScope ?? tx.budgetScope ?? "personal");
            setEditingSuggestedCategory(suggestedCategory ?? null);
            setEditingTx(
              typeof signedAmountCents === "number"
                ? { ...tx, amountCents: signedAmountCents }
                : tx,
            );
          }}
          onProceedToHome={() => {
            handleClearEditing();
            dismissTriageGate();
          }}
          onSimulateTap={simulateApplePayTap}
        />

        <TransactionEditorModal
          visible={editingTx !== null}
          mode="approve"
          transaction={editingTx}
          categories={household.categories}
          categoryStyles={categoryStyles}
          currencyCode={household.currencyCode}
          personalLabel={activeMember?.displayName}
          defaultBudgetScope={editingScope}
          defaultCategoryType={editingSuggestedCategory}
          externalNotice={editingRealtimeNotice}
          onClose={handleClearEditing}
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
        keychainRevision={walletKeychainRevision}
        onClose={closeWalletConnectModal}
        onRotateToken={rotateMyIngestToken}
        onSaveKeyToKeychain={saveWalletKeyToKeychain}
        onClearKeyFromKeychain={clearWalletKeyFromKeychain}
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

const errorStyles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: COLORS.bg,
    alignItems: "center",
    justifyContent: "center",
    padding: SPACING.xl,
  },
  card: {
    width: "100%",
    maxWidth: Math.min(420, LAYOUT.pageMaxWidth),
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.card,
    padding: SPACING.xxl,
    alignItems: "center",
    gap: SPACING.md,
    ...SHADOWS.card,
  },
  iconWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: COLORS.dangerSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    fontSize: 20,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.35,
    textAlign: "center",
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
    color: COLORS.inkSecondary,
    textAlign: "center",
  },
  retryBtn: {
    width: "100%",
    minHeight: 50,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
    marginTop: SPACING.xs,
  },
  retryBtnPressed: {
    opacity: 0.78,
  },
  retryText: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.white,
  },
});
