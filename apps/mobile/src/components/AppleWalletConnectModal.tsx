import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import * as Linking from "expo-linking";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { confirmAction } from "../lib/confirm";
import {
  APP_DEEP_LINK_URL,
  SHORTCUT_AUTOMATION_URL,
  SHORTCUT_FALLBACK_URL,
  SHORTCUT_JSON_TEMPLATE,
  buildShortcutAiPrompt,
  formatLastTapDate,
  getSharedShortcutIcloudUrl,
  maskIngestToken,
  type WalletConnectionStatus,
} from "../lib/walletConnect";
import {
  FALLBACK_WALLET_SHORTCUT_STATUS,
  readWalletShortcutStatus,
  saveWalletShortcutCredentials,
  type WalletShortcutNativeStatus,
} from "../lib/walletShortcutNative";
import { COLORS, LAYOUT, RADIUS, SPACING } from "../theme";
import { Ionicons } from "./Icon";
import { AnimatedBar, PulsingDot, SpringPressable } from "./Motion";
import { SheetHeader } from "./SheetHeader";

type WizardStep = 0 | 1 | 2 | 3;

interface AppleWalletConnectModalProps {
  visible: boolean;
  mode: "demo" | "supabase";
  memberName: string;
  webhookUrl: string;
  connection: WalletConnectionStatus;
  keychainRevision?: number;
  onClose: (outcome?: "dismissed" | "completed") => Promise<void> | void;
  onRotateToken: () => Promise<{
    token: string;
    rotatedAt: string;
    keychainSaved?: boolean;
  }>;
  onSaveKeyToKeychain?: (token: string) => Promise<WalletShortcutNativeStatus>;
  onClearKeyFromKeychain?: () => Promise<boolean>;
  onSendTestTap: (token?: string) => Promise<
    | { ok: true; deduplicated: boolean; isDemo: boolean }
    | { ok: false; error: string }
  >;
  onRefreshTransactions: () => Promise<void>;
  onOpenSortingDeck: () => void;
}

const STEP_LABELS: ReadonlyArray<{ step: 1 | 2 | 3; label: string }> = [
  { step: 1, label: "Key" },
  { step: 2, label: "Shortcut" },
  { step: 3, label: "Verify" },
];

/**
 * Native iOS `pageSheet` wizard guiding a household member through connecting
 * Apple Pay (Transaction Automation in Apple Shortcuts) to their private
 * `To Sort` inbox.
 *
 * Security notes:
 * - Keychain access via `walletShortcutNative` is strictly write-only; saved
 *   keys are never read back into JS state.
 * - Ephemeral plaintext keys live only while this sheet stays open, are scrubbed
 *   on close, and async callbacks bail out whenever the open epoch advances.
 */
export function AppleWalletConnectModal({
  visible,
  mode,
  memberName,
  webhookUrl,
  connection,
  keychainRevision = 0,
  onClose,
  onRotateToken,
  onSaveKeyToKeychain,
  onClearKeyFromKeychain,
  onSendTestTap,
  onRefreshTransactions,
  onOpenSortingDeck,
}: AppleWalletConnectModalProps) {
  const [step, setStep] = useState<WizardStep>(0);
  const [generatedToken, setGeneratedToken] = useState<string | null>(null);
  const [tokenCopied, setTokenCopied] = useState(false);
  const [showPlainToken, setShowPlainToken] = useState(false);
  const [keychainSaveFailed, setKeychainSaveFailed] = useState(false);
  const [manualToken, setManualToken] = useState("");
  const [showManualInput, setShowManualInput] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [rotateError, setRotateError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [shortcutNotice, setShortcutNotice] = useState<string | null>(null);
  const [showTroubleshooting, setShowTroubleshooting] = useState(false);
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [includeTokenInPrompt, setIncludeTokenInPrompt] = useState(false);
  const [showServerTest, setShowServerTest] = useState(false);
  const [nativeShortcut, setNativeShortcut] =
    useState<WalletShortcutNativeStatus>(FALLBACK_WALLET_SHORTCUT_STATUS);
  const [savingKeychain, setSavingKeychain] = useState(false);
  const [clearingKeychain, setClearingKeychain] = useState(false);
  const [testing, setTesting] = useState(false);
  const [checkingIncoming, setCheckingIncoming] = useState(false);
  const [serverTestPassed, setServerTestPassed] = useState(false);
  const [testFeedback, setTestFeedback] = useState<{
    tone: "ok" | "err" | "info";
    text: string;
  } | null>(null);
  const [baselineTapCount, setBaselineTapCount] = useState(
    connection.shortcutTxCount,
  );

  const mountedRef = useRef(true);
  const openEpochRef = useRef(0);
  const testingRef = useRef(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const shortcutTxCountRef = useRef(connection.shortcutTxCount);
  shortcutTxCountRef.current = connection.shortcutTxCount;
  const baselineTapCountRef = useRef(baselineTapCount);
  baselineTapCountRef.current = baselineTapCount;

  const isStale = (epoch: number) =>
    !mountedRef.current || openEpochRef.current !== epoch;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      openEpochRef.current += 1;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Advance epoch and scrub all ephemeral secret state whenever the modal closes.
  useEffect(() => {
    if (!visible) {
      openEpochRef.current += 1;
      testingRef.current = false;
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      setStep(0);
      setGeneratedToken(null);
      setTokenCopied(false);
      setShowPlainToken(false);
      setKeychainSaveFailed(false);
      setManualToken("");
      setShowManualInput(false);
      setRotating(false);
      setRotateError(null);
      setCopiedKey(null);
      setShortcutNotice(null);
      setShowTroubleshooting(false);
      setShowPromptPreview(false);
      setIncludeTokenInPrompt(false);
      setShowServerTest(false);
      setSavingKeychain(false);
      setClearingKeychain(false);
      setTesting(false);
      setCheckingIncoming(false);
      setServerTestPassed(false);
      setTestFeedback(null);
      return;
    }

    const epoch = openEpochRef.current;
    setBaselineTapCount(shortcutTxCountRef.current);
    baselineTapCountRef.current = shortcutTxCountRef.current;
    void readWalletShortcutStatus()
      .then((st) => {
        if (!isStale(epoch)) setNativeShortcut(st);
      })
      .catch(() => undefined);
  }, [visible]);

  useEffect(() => {
    if (!visible || keychainRevision === 0) return;
    const epoch = openEpochRef.current;
    void readWalletShortcutStatus()
      .then((st) => {
        if (!isStale(epoch)) setNativeShortcut(st);
      })
      .catch(() => undefined);
  }, [visible, keychainRevision]);

  const liveTapReceived =
    !testing && connection.shortcutTxCount > baselineTapCount;

  // Detect live incoming Apple Pay taps delivered while returning from Shortcuts.
  useEffect(() => {
    if (!visible || testing || testingRef.current) return;
    if (liveTapReceived && testFeedback?.tone !== "ok") {
      void Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
      setTestFeedback({
        tone: "ok",
        text: "Apple Pay tap received and added to your private To Sort inbox.",
      });
    }
  }, [visible, testing, liveTapReceived, testFeedback?.tone]);

  function goToStep(next: WizardStep) {
    void Haptics.selectionAsync().catch(() => undefined);
    setStep(next);
    setShortcutNotice(null);
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  }

  async function handleRequestClose(
    outcome: "dismissed" | "completed",
  ): Promise<boolean> {
    const savedInKeychain =
      nativeShortcut.supported &&
      nativeShortcut.configured &&
      !keychainSaveFailed;
    if (generatedToken !== null && !tokenCopied && !savedInKeychain) {
      const confirmed = await confirmAction({
        title: "Close without copying key?",
        message:
          "This private connection key is only shown once and isn't saved in iPhone Keychain. If you close now, you'll need to replace it later.",
        confirmLabel: "Close anyway",
        cancelLabel: "Stay",
        destructive: true,
      });
      if (!confirmed || !mountedRef.current) return false;
    }
    void onClose(outcome);
    return true;
  }

  async function copyText(key: string, value: string) {
    const epoch = openEpochRef.current;
    try {
      await Clipboard.setStringAsync(value);
      if (isStale(epoch)) return;
      if (key === "token" || key === "q-tok") {
        setTokenCopied(true);
      }
      await Haptics.selectionAsync().catch(() => undefined);
      if (isStale(epoch)) return;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      setCopiedKey(key);
      copyTimerRef.current = setTimeout(() => {
        if (!isStale(epoch)) setCopiedKey(null);
      }, 2200);
    } catch {
      if (isStale(epoch)) return;
      if (step === 1) {
        setRotateError("Could not copy to clipboard on this device.");
      } else {
        setShortcutNotice("Could not copy to clipboard on this device.");
      }
    }
  }

  async function executeRotateToken() {
    if (rotating) return;
    const epoch = openEpochRef.current;
    const wasSupported = nativeShortcut.supported;
    setRotating(true);
    setRotateError(null);
    setKeychainSaveFailed(false);
    setTestFeedback(null);
    setServerTestPassed(false);
    try {
      const res = await onRotateToken();
      if (isStale(epoch)) return;
      setGeneratedToken(res.token);
      setTokenCopied(false);
      setShowPlainToken(false);
      const updated = await readWalletShortcutStatus();
      if (isStale(epoch)) return;
      setNativeShortcut(updated);
      if (res.keychainSaved === false && (wasSupported || updated.supported)) {
        setKeychainSaveFailed(true);
      }
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
    } catch (err) {
      if (isStale(epoch)) return;
      setRotateError(
        err instanceof Error
          ? err.message
          : "Could not create a private connection key. Please try again.",
      );
    } finally {
      if (!isStale(epoch)) setRotating(false);
    }
  }

  async function handleGenerateTokenPress() {
    if (rotating) return;
    const mayReplaceExisting =
      mode === "supabase" &&
      (connection.verifiedLive ||
        connection.tokenRotatedAt !== null ||
        nativeShortcut.configured ||
        generatedToken !== null);

    if (!mayReplaceExisting) {
      void executeRotateToken();
      return;
    }

    const confirmed = await confirmAction({
      title: "Replace private key?",
      message:
        "Creating a new private connection key immediately stops the previous one from working. If you use a manual Shortcut, you'll need to paste the new key there.",
      confirmLabel: "Replace key",
      cancelLabel: "Cancel",
      destructive: true,
    });
    if (confirmed && mountedRef.current) {
      void executeRotateToken();
    }
  }

  async function handleSaveManualToKeychain() {
    const trimmed = manualToken.trim();
    if (savingKeychain || !trimmed) return;
    const epoch = openEpochRef.current;
    setSavingKeychain(true);
    setRotateError(null);
    setKeychainSaveFailed(false);
    try {
      const st = onSaveKeyToKeychain
        ? await onSaveKeyToKeychain(trimmed)
        : await saveWalletShortcutCredentials({
            webhookUrl,
            token: trimmed,
            memberName,
          });
      if (isStale(epoch)) return;
      setNativeShortcut(st);
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
    } catch (err) {
      if (isStale(epoch)) return;
      setRotateError(
        err instanceof Error
          ? err.message
          : "Could not save your key to iPhone Keychain.",
      );
    } finally {
      if (!isStale(epoch)) setSavingKeychain(false);
    }
  }

  async function handleRemoveKeyFromKeychain() {
    if (clearingKeychain || !onClearKeyFromKeychain) return;
    const epoch = openEpochRef.current;
    const confirmed = await confirmAction({
      title: "Remove key from this iPhone?",
      message:
        "Background Apple Pay taps using the Log Apple Pay Tap Shortcut will stop logging from this iPhone until you save or create a key again.",
      confirmLabel: "Remove key",
      cancelLabel: "Cancel",
      destructive: true,
    });
    if (!confirmed || isStale(epoch)) return;
    setClearingKeychain(true);
    setShortcutNotice(null);
    try {
      await onClearKeyFromKeychain();
      const updated = await readWalletShortcutStatus();
      if (isStale(epoch)) return;
      setNativeShortcut(updated);
      setShortcutNotice("Removed private key from this iPhone's Keychain.");
    } catch {
      if (!isStale(epoch)) {
        setShortcutNotice("Could not remove key from iPhone Keychain.");
      }
    } finally {
      if (!isStale(epoch)) setClearingKeychain(false);
    }
  }

  async function handleOpenShortcutsApp() {
    const epoch = openEpochRef.current;
    setShortcutNotice(null);
    if (Platform.OS === "web") {
      setShortcutNotice(
        "Open the built-in Shortcuts app on your iPhone, then tap Automation → + → Transaction.",
      );
      return;
    }
    try {
      await Linking.openURL(SHORTCUT_AUTOMATION_URL);
      return;
    } catch {
      // Fallback to root Shortcuts URL if iOS ignores create-automation.
    }
    try {
      await Linking.openURL(SHORTCUT_FALLBACK_URL);
    } catch {
      if (!isStale(epoch)) {
        setShortcutNotice(
          "Could not open Shortcuts automatically. Open Apple's Shortcuts app from your Home Screen.",
        );
      }
    }
  }

  async function handleSendTestTap() {
    if (testingRef.current) return;
    const epoch = openEpochRef.current;
    testingRef.current = true;
    setTesting(true);
    setTestFeedback(null);
    try {
      const tokenToUse = (generatedToken ?? manualToken).trim();
      const res = await onSendTestTap(tokenToUse);
      if (isStale(epoch)) return;
      if (res.ok) {
        if (!res.deduplicated) {
          const nextBaseline = Math.max(
            baselineTapCountRef.current + (res.isDemo ? 1 : 0),
            shortcutTxCountRef.current,
          );
          baselineTapCountRef.current = nextBaseline;
          setBaselineTapCount(nextBaseline);
        }
        setServerTestPassed(true);
        setTestFeedback({
          tone: "info",
          text: res.isDemo
            ? "Demo tap added to To Sort. On a live account, pay once with Apple Pay to confirm your iPhone Shortcut."
            : "Account connection works — pay once with Apple Pay to confirm your iPhone Shortcut.",
        });
        void Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success,
        ).catch(() => undefined);
      } else {
        setTestFeedback({ tone: "err", text: res.error });
      }
    } catch (err) {
      if (isStale(epoch)) return;
      setTestFeedback({
        tone: "err",
        text:
          err instanceof Error
            ? err.message
            : "Could not run the server connection test right now.",
      });
    } finally {
      if (!isStale(epoch)) {
        testingRef.current = false;
        setTesting(false);
      }
    }
  }

  async function handleCheckIncoming() {
    if (checkingIncoming) return;
    const epoch = openEpochRef.current;
    setCheckingIncoming(true);
    setTestFeedback(null);
    const before = shortcutTxCountRef.current;
    try {
      await onRefreshTransactions();
      if (isStale(epoch)) return;
      const latestNative = await readWalletShortcutStatus();
      if (isStale(epoch)) return;
      setNativeShortcut(latestNative);
      await Haptics.selectionAsync().catch(() => undefined);
      if (isStale(epoch)) return;
      if (shortcutTxCountRef.current > baselineTapCountRef.current) {
        setTestFeedback({
          tone: "ok",
          text: "Apple Pay tap received and added to your private To Sort inbox.",
        });
        return;
      }
      setTestFeedback({
        tone: "info",
        text:
          before > 0
            ? "Checked for new taps. Your Apple Pay history is up to date."
            : "No new Apple Pay tap yet. Make one contactless purchase and check again.",
      });
    } catch {
      if (isStale(epoch)) return;
      setTestFeedback({
        tone: "err",
        text: "Could not refresh transactions right now.",
      });
    } finally {
      if (!isStale(epoch)) setCheckingIncoming(false);
    }
  }

  const activeToken = (generatedToken ?? manualToken).trim();
  const lastTapLabel = formatLastTapDate(connection.lastTapAt);
  const progressFraction = step === 0 ? 0 : step / 3;
  const hasExistingKey =
    connection.verifiedLive ||
    connection.tokenRotatedAt !== null ||
    nativeShortcut.configured;
  const hasAnyDeckItem = liveTapReceived || serverTestPassed;
  const isKeychainRevisit =
    mode === "supabase" && nativeShortcut.configured && generatedToken === null;

  const statusPillLabel =
    mode === "demo"
      ? "Demo preview"
      : connection.verifiedLive || liveTapReceived
        ? `Connected · ${connection.shortcutTxCount} tap${connection.shortcutTxCount === 1 ? "" : "s"}`
        : connection.markedReady ||
            nativeShortcut.configured ||
            generatedToken !== null
          ? "Ready · Awaiting tap"
          : "Not connected";

  const sharedIcloudUrl = step === 2 ? getSharedShortcutIcloudUrl() : null;
  const aiPrompt =
    step === 2
      ? buildShortcutAiPrompt({
          webhookUrl,
          token: activeToken,
          includeToken: includeTokenInPrompt,
        })
      : "";

  const canSendTest =
    !testing && (mode === "demo" || activeToken.length > 0);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={() => void handleRequestClose("dismissed")}
    >
      {visible ? (
        <SafeAreaView
          style={styles.root}
          edges={["top", "bottom"]}
          accessibilityViewIsModal
        >
          <SheetHeader
            variant="surface"
            title={step === 0 ? "Apple Pay" : `Step ${step} of 3`}
            leftAction={
              step > 0
                ? {
                    label: "Back",
                    onPress: () => goToStep((step - 1) as WizardStep),
                    accessibilityLabel: "Previous setup step",
                  }
                : undefined
            }
            rightAction={{
              label: "Done",
              onPress: () =>
                void handleRequestClose(
                  liveTapReceived || connection.verifiedLive
                    ? "completed"
                    : "dismissed",
                ),
              primary: true,
              accessibilityLabel: "Close Apple Pay setup",
            }}
          />

          {step > 0 ? (
            <View style={styles.stepperBar}>
              <View style={styles.stepperInner}>
                <AnimatedBar
                  progress={progressFraction}
                  height={3}
                  borderRadius={2}
                  trackColor={COLORS.border}
                  fillColor={COLORS.primary}
                />
                <View style={styles.stepTabsRow} accessibilityRole="tablist">
                  {STEP_LABELS.map((item) => {
                    const active = step === item.step;
                    const done = step > item.step;
                    return (
                      <Pressable
                        key={item.step}
                        onPress={() => goToStep(item.step)}
                        style={[
                          styles.stepTab,
                          active && styles.stepTabActive,
                        ]}
                        accessibilityRole="tab"
                        aria-selected={active}
                        accessibilityLabel={`Step ${item.step}: ${item.label}${done ? ", completed" : ""}`}
                        accessibilityState={{ selected: active }}
                      >
                        <View
                          style={[
                            styles.stepNumCircle,
                            active && styles.stepNumCircleActive,
                            done && styles.stepNumCircleDone,
                          ]}
                          accessibilityElementsHidden
                          importantForAccessibility="no"
                        >
                          {done ? (
                            <Ionicons
                              name="checkmark"
                              size={11}
                              color={COLORS.white}
                            />
                          ) : (
                            <Text
                              style={[
                                styles.stepNumText,
                                active && styles.stepNumTextActive,
                              ]}
                            >
                              {item.step}
                            </Text>
                          )}
                        </View>
                        <Text
                          style={[
                            styles.stepTabLabel,
                            active && styles.stepTabLabelActive,
                          ]}
                        >
                          {item.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            </View>
          ) : null}

          <KeyboardAvoidingView
            style={styles.flexOne}
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            keyboardVerticalOffset={Platform.OS === "ios" ? 16 : 0}
          >
            <ScrollView
              ref={scrollRef}
              contentContainerStyle={styles.content}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="interactive"
            >
              {/* STEP 0: CALM LIGHT STATUS OVERVIEW */}
              {step === 0 ? (
                <>
                  <View style={styles.statusCard}>
                    <View style={styles.statusTopRow}>
                      <View
                        style={styles.statusIconWell}
                        accessibilityElementsHidden
                        importantForAccessibility="no"
                      >
                        <Ionicons
                          name="wallet-outline"
                          size={22}
                          color={COLORS.inkPrimary}
                        />
                      </View>
                      <View
                        style={[
                          styles.statusPill,
                          mode !== "demo" &&
                          (connection.verifiedLive || liveTapReceived)
                            ? styles.statusPillLive
                            : mode !== "demo" &&
                                (connection.markedReady ||
                                  nativeShortcut.configured)
                              ? styles.statusPillReady
                              : styles.statusPillIdle,
                        ]}
                      >
                        {mode !== "demo" &&
                        (connection.verifiedLive || liveTapReceived) ? (
                          <Ionicons
                            name="checkmark-circle"
                            size={12}
                            color={COLORS.successMark}
                          />
                        ) : (
                          <PulsingDot
                            color={
                              mode !== "demo" &&
                              (connection.markedReady ||
                                nativeShortcut.configured)
                                ? COLORS.primary
                                : COLORS.inkMuted
                            }
                            size={6}
                          />
                        )}
                        <Text
                          style={[
                            styles.statusPillText,
                            mode !== "demo" &&
                            (connection.verifiedLive || liveTapReceived)
                              ? styles.statusPillTextLive
                              : mode !== "demo" &&
                                  (connection.markedReady ||
                                    nativeShortcut.configured)
                                ? styles.statusPillTextReady
                                : undefined,
                          ]}
                        >
                          {statusPillLabel}
                        </Text>
                      </View>
                    </View>

                    <Text style={styles.overviewTitle}>Connect Apple Pay</Text>
                    <Text style={styles.overviewSub}>
                      Send {memberName}&apos;s in-person contactless Apple Pay
                      taps straight to your private To Sort inbox using Apple
                      Shortcuts.
                    </Text>

                    <View style={styles.overviewDivider} />

                    <View style={styles.pillarsRow}>
                      <View style={styles.pillarItem}>
                        <Ionicons
                          name="card-outline"
                          size={15}
                          color={COLORS.inkSecondary}
                        />
                        <Text style={styles.pillarLabel}>In-person taps</Text>
                      </View>
                      <View style={styles.pillarSep} />
                      <View style={styles.pillarItem}>
                        <Ionicons
                          name="lock-closed-outline"
                          size={15}
                          color={COLORS.inkSecondary}
                        />
                        <Text style={styles.pillarLabel}>Private key</Text>
                      </View>
                      <View style={styles.pillarSep} />
                      <View style={styles.pillarItem}>
                        <Ionicons
                          name="notifications-outline"
                          size={15}
                          color={COLORS.inkSecondary}
                        />
                        <Text style={styles.pillarLabel}>Tap alerts</Text>
                      </View>
                    </View>
                  </View>

                  <View style={styles.card}>
                    <Text style={styles.cardTitle}>How it works</Text>
                    <View style={styles.benefitList}>
                      <View style={styles.benefitRow}>
                        <View
                          style={styles.benefitIcon}
                          accessibilityElementsHidden
                          importantForAccessibility="no"
                        >
                          <Ionicons
                            name="key-outline"
                            size={16}
                            color={COLORS.primaryText}
                          />
                        </View>
                        <View style={styles.benefitCopy}>
                          <Text style={styles.benefitTitle}>
                            Create your private connection key
                          </Text>
                          <Text style={styles.benefitSub}>
                            Routes taps strictly to {memberName}&apos;s private
                            To Sort inbox.
                          </Text>
                        </View>
                      </View>

                      <View style={styles.insetDivider} />

                      <View style={styles.benefitRow}>
                        <View
                          style={styles.benefitIcon}
                          accessibilityElementsHidden
                          importantForAccessibility="no"
                        >
                          <Ionicons
                            name="flash-outline"
                            size={16}
                            color={COLORS.inkSecondary}
                          />
                        </View>
                        <View style={styles.benefitCopy}>
                          <Text style={styles.benefitTitle}>
                            Add one Apple Shortcuts automation
                          </Text>
                          <Text style={styles.benefitSub}>
                            Takes under a minute using Budget App&apos;s
                            built-in Log Apple Pay Tap action.
                          </Text>
                        </View>
                      </View>

                      <View style={styles.insetDivider} />

                      <View style={styles.benefitRow}>
                        <View
                          style={styles.benefitIcon}
                          accessibilityElementsHidden
                          importantForAccessibility="no"
                        >
                          <Ionicons
                            name="layers-outline"
                            size={16}
                            color={COLORS.inkSecondary}
                          />
                        </View>
                        <View style={styles.benefitCopy}>
                          <Text style={styles.benefitTitle}>
                            Sort when it suits you
                          </Text>
                          <Text style={styles.benefitSub}>
                            Every tap stays private in To Sort until you mark it
                            Personal or Together.
                          </Text>
                        </View>
                      </View>
                    </View>
                  </View>

                  <Text style={styles.quietFootnote}>
                    Apple only lets apps capture physical contactless Apple Pay
                    taps (iPhone and Apple Watch) through Apple Shortcuts. For
                    online purchases, tap + on Home.
                  </Text>

                  {mode !== "demo" &&
                  connection.verifiedLive &&
                  lastTapLabel ? (
                    <View style={styles.okBox}>
                      <Ionicons
                        name="checkmark-circle"
                        size={16}
                        color={COLORS.successMark}
                      />
                      <Text style={styles.okText}>
                        {connection.shortcutTxCount} Apple Pay tap
                        {connection.shortcutTxCount === 1 ? "" : "s"} logged ·
                        last tap {lastTapLabel}.
                      </Text>
                    </View>
                  ) : null}
                </>
              ) : null}

              {/* STEP 1: PRIVATE CONNECTION KEY */}
              {step === 1 ? (
                <View style={styles.card}>
                  <View style={styles.cardTitleRow}>
                    <Text style={styles.cardTitle}>
                      Private connection key
                    </Text>
                    {mode === "demo" ? (
                      <View style={styles.tagPill}>
                        <Text style={styles.tagPillText}>Demo preview</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.cardSub}>
                    {nativeShortcut.supported
                      ? `Saves automatically in iPhone Keychain so Apple Pay taps go straight to ${memberName}'s private To Sort inbox without pasting anything.`
                      : `Routes Apple Pay taps straight to ${memberName}'s private To Sort inbox. Shown only once when created.`}
                  </Text>

                  {!generatedToken &&
                  nativeShortcut.configured &&
                  mode === "supabase" ? (
                    <View style={styles.okBox}>
                      <Ionicons
                        name="lock-closed"
                        size={15}
                        color={COLORS.successMark}
                      />
                      <Text style={styles.okText}>
                        A private key is already saved safely in iPhone Keychain
                        (write-only for security). Continue to Step 2, or
                        replace it below.
                      </Text>
                    </View>
                  ) : null}

                  {generatedToken ? (
                    <View style={styles.tokenRevealBox}>
                      <View style={styles.tokenTopRow}>
                        <Text style={styles.tokenStatusText}>
                          New key ready (shown once)
                        </Text>
                        <Pressable
                          onPress={() => setShowPlainToken((v) => !v)}
                          style={styles.eyeBtn}
                          accessibilityRole="button"
                          accessibilityLabel={
                            showPlainToken
                              ? "Hide private connection key"
                              : "Show private connection key"
                          }
                          accessibilityState={{ expanded: showPlainToken }}
                        >
                          <Ionicons
                            name={
                              showPlainToken ? "eye-off-outline" : "eye-outline"
                            }
                            size={18}
                            color={COLORS.inkSecondary}
                          />
                        </Pressable>
                      </View>
                      <Text style={styles.monoToken} selectable>
                        {showPlainToken
                          ? generatedToken
                          : maskIngestToken(generatedToken)}
                      </Text>
                      <View style={styles.tokenActionsRow}>
                        <Pressable
                          onPress={() => void copyText("token", generatedToken)}
                          style={({ pressed }) => [
                            styles.secondaryBtn,
                            styles.flexOne,
                            pressed && styles.pressed,
                          ]}
                          accessibilityRole="button"
                          accessibilityLabel="Copy private connection key"
                        >
                          <Ionicons
                            name={
                              copiedKey === "token"
                                ? "checkmark"
                                : "copy-outline"
                            }
                            size={15}
                            color={COLORS.primaryText}
                          />
                          <Text style={styles.secondaryBtnText}>
                            {copiedKey === "token" ? "Copied key" : "Copy key"}
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() => void handleGenerateTokenPress()}
                          disabled={rotating}
                          style={({ pressed }) => [
                            styles.neutralBtn,
                            pressed && !rotating && styles.pressed,
                            rotating && styles.btnDisabled,
                          ]}
                          accessibilityRole="button"
                          accessibilityLabel="Replace private connection key"
                          accessibilityState={{
                            disabled: rotating,
                            busy: rotating,
                          }}
                        >
                          <Text style={styles.neutralBtnText}>Replace key</Text>
                        </Pressable>
                      </View>
                      <Text style={styles.tokenFootnote}>
                        {nativeShortcut.supported &&
                        nativeShortcut.configured &&
                        !keychainSaveFailed
                          ? "Saved automatically in iPhone Keychain. This preview clears when you close this screen."
                          : "Copy and store this key before closing — it clears automatically when this screen closes."}
                      </Text>
                    </View>
                  ) : (
                    <Pressable
                      onPress={() => void handleGenerateTokenPress()}
                      disabled={rotating}
                      style={({ pressed }) => [
                        styles.secondaryBtn,
                        pressed && !rotating && styles.pressed,
                        rotating && styles.btnDisabled,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel={
                        hasExistingKey
                          ? "Replace private connection key"
                          : "Create private connection key"
                      }
                      accessibilityState={{
                        disabled: rotating,
                        busy: rotating,
                      }}
                    >
                      {rotating ? (
                        <ActivityIndicator
                          size="small"
                          color={COLORS.primaryText}
                        />
                      ) : (
                        <Ionicons
                          name="key-outline"
                          size={16}
                          color={COLORS.primaryText}
                        />
                      )}
                      <Text style={styles.secondaryBtnText}>
                        {rotating
                          ? "Creating key…"
                          : hasExistingKey
                            ? "Replace key"
                            : "Create private key"}
                      </Text>
                    </Pressable>
                  )}

                  {keychainSaveFailed ? (
                    <View style={styles.warnBox} accessibilityRole="alert">
                      <Ionicons
                        name="warning-outline"
                        size={16}
                        color={COLORS.warning}
                      />
                      <Text style={styles.warnText}>
                        Automatic saving to iPhone Keychain didn&apos;t succeed.
                        Copy your private key above so you can paste it manually
                        if needed.
                      </Text>
                    </View>
                  ) : null}

                  {rotateError ? (
                    <View style={styles.errBox} accessibilityRole="alert">
                      <Ionicons
                        name="alert-circle"
                        size={15}
                        color={COLORS.danger}
                      />
                      <Text style={styles.errText}>{rotateError}</Text>
                    </View>
                  ) : null}

                  {!generatedToken ? (
                    <>
                      <View style={styles.cardDivider} />
                      <Pressable
                        onPress={() => setShowManualInput((v) => !v)}
                        style={({ pressed }) => [
                          styles.disclosureBtn,
                          pressed && styles.pressed,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel="Already have a private key"
                        accessibilityState={{ expanded: showManualInput }}
                      >
                        <Text style={styles.disclosureTitle}>
                          Already have a key?
                        </Text>
                        <Ionicons
                          name={showManualInput ? "chevron-up" : "chevron-down"}
                          size={16}
                          color={COLORS.inkSubtle}
                        />
                      </Pressable>

                      {showManualInput ? (
                        <View style={styles.manualKeyBlock}>
                          <TextInput
                            value={manualToken}
                            onChangeText={setManualToken}
                            placeholder="Paste existing private key…"
                            placeholderTextColor={COLORS.inkMuted}
                            secureTextEntry
                            autoCapitalize="none"
                            autoCorrect={false}
                            style={styles.tokenInput}
                            accessibilityLabel="Existing private connection key"
                          />
                          {nativeShortcut.supported &&
                          mode === "supabase" &&
                          manualToken.trim().length > 0 ? (
                            <Pressable
                              disabled={savingKeychain}
                              onPress={() => void handleSaveManualToKeychain()}
                              style={({ pressed }) => [
                                styles.secondaryBtn,
                                pressed && !savingKeychain && styles.pressed,
                                savingKeychain && styles.btnDisabled,
                              ]}
                              accessibilityRole="button"
                              accessibilityLabel="Save existing private key to iPhone Keychain"
                              accessibilityState={{
                                disabled: savingKeychain,
                                busy: savingKeychain,
                              }}
                            >
                              {savingKeychain ? (
                                <ActivityIndicator
                                  size="small"
                                  color={COLORS.primaryText}
                                />
                              ) : (
                                <Ionicons
                                  name="lock-closed-outline"
                                  size={15}
                                  color={COLORS.primaryText}
                                />
                              )}
                              <Text style={styles.secondaryBtnText}>
                                {savingKeychain
                                  ? "Saving to Keychain…"
                                  : "Save key to iPhone Keychain"}
                              </Text>
                            </Pressable>
                          ) : null}
                        </View>
                      ) : null}
                    </>
                  ) : null}
                </View>
              ) : null}

              {/* STEP 2: APPLE SHORTCUTS AUTOMATION */}
              {step === 2 ? (
                <>
                  <View style={styles.card}>
                    <Text style={styles.cardTitle}>
                      Set up the iPhone Shortcut
                    </Text>
                    <Text style={styles.cardSub}>
                      Use Budget App&apos;s built-in{" "}
                      <Text style={styles.bold}>Log Apple Pay Tap</Text> action
                      so every contactless payment logs automatically.
                    </Text>

                    <View style={styles.recipeRow}>
                      <View
                        style={styles.recipeBadge}
                        accessibilityElementsHidden
                        importantForAccessibility="no"
                      >
                        <Text style={styles.recipeNum}>1</Text>
                      </View>
                      <Text style={styles.recipeText}>
                        In Shortcuts, tap{" "}
                        <Text style={styles.bold}>Automation → +</Text> →{" "}
                        <Text style={styles.bold}>Transaction</Text> (shown as
                        Wallet on older iOS), pick your cards, choose{" "}
                        <Text style={styles.bold}>Run Immediately</Text>, then{" "}
                        <Text style={styles.bold}>New Blank Automation</Text>.
                      </Text>
                    </View>

                    <View style={styles.recipeRow}>
                      <View
                        style={styles.recipeBadge}
                        accessibilityElementsHidden
                        importantForAccessibility="no"
                      >
                        <Text style={styles.recipeNum}>2</Text>
                      </View>
                      <Text style={styles.recipeText}>
                        Search <Text style={styles.bold}>Budget App</Text> and
                        add <Text style={styles.bold}>Log Apple Pay Tap</Text>.
                      </Text>
                    </View>

                    <View style={styles.recipeRow}>
                      <View
                        style={styles.recipeBadge}
                        accessibilityElementsHidden
                        importantForAccessibility="no"
                      >
                        <Text style={styles.recipeNum}>3</Text>
                      </View>
                      <Text style={styles.recipeText}>
                        Set <Text style={styles.bold}>Amount</Text> to{" "}
                        <Text style={styles.codeInline}>
                          Shortcut Input → Amount
                        </Text>{" "}
                        and <Text style={styles.bold}>Merchant</Text> to{" "}
                        <Text style={styles.codeInline}>
                          Shortcut Input → Merchant
                        </Text>
                        , then tap <Text style={styles.bold}>Done</Text>.
                      </Text>
                    </View>

                    <Text style={styles.playTipText}>
                      Skip the Play button inside Shortcuts — it has no payment
                      attached until you tap a card terminal.
                    </Text>

                    {nativeShortcut.supported && !nativeShortcut.configured ? (
                      <Pressable
                        onPress={() => goToStep(1)}
                        style={styles.infoNoteBox}
                        accessibilityRole="button"
                        accessibilityLabel="Go back to Step 1 to create your private connection key"
                      >
                        <Ionicons
                          name="key-outline"
                          size={15}
                          color={COLORS.info}
                        />
                        <Text style={styles.infoNoteText}>
                          Go back to Step 1 to create your private key so
                          background taps save to your account.
                        </Text>
                      </Pressable>
                    ) : null}

                    <Pressable
                      onPress={() => void handleOpenShortcutsApp()}
                      style={({ pressed }) => [
                        styles.secondaryBtn,
                        pressed && styles.pressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel="Open Apple Shortcuts app"
                    >
                      <Ionicons
                        name="open-outline"
                        size={16}
                        color={COLORS.primaryText}
                      />
                      <Text style={styles.secondaryBtnText}>
                        Open Apple Shortcuts
                      </Text>
                    </Pressable>

                    {sharedIcloudUrl ? (
                      <Pressable
                        onPress={() =>
                          void Linking.openURL(sharedIcloudUrl).catch(
                            () => undefined,
                          )
                        }
                        style={({ pressed }) => [
                          styles.neutralBtnFull,
                          pressed && styles.pressed,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel="Install ready-made Apple Shortcut from iCloud"
                      >
                        <Ionicons
                          name="download-outline"
                          size={16}
                          color={COLORS.inkPrimary}
                        />
                        <Text style={styles.neutralBtnFullText}>
                          Install ready-made Shortcut
                        </Text>
                      </Pressable>
                    ) : null}

                    {shortcutNotice ? (
                      <View style={styles.infoNoteBox}>
                        <Ionicons
                          name="information-circle-outline"
                          size={15}
                          color={COLORS.info}
                        />
                        <Text style={styles.infoNoteText}>
                          {shortcutNotice}
                        </Text>
                      </View>
                    ) : null}
                  </View>

                  <View style={styles.card}>
                    <Text style={styles.cardTitle}>Tap notifications</Text>
                    <Text style={styles.cardSub}>
                      Leave <Text style={styles.bold}>Notify When Run</Text>{" "}
                      turned on for an instant banner after each tap, or turn it
                      off for quiet background tracking.
                    </Text>
                    <Pressable
                      onPress={() => void copyText("scheme", APP_DEEP_LINK_URL)}
                      style={({ pressed }) => [
                        styles.schemeRow,
                        pressed && styles.pressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel="Copy link to open Budget App automatically after a tap"
                    >
                      <View style={styles.flexOne}>
                        <Text style={styles.schemeTitle}>
                          Auto-open Budget App after tap
                        </Text>
                        <Text style={styles.schemeSub}>
                          Optional &ldquo;Open URLs&rdquo; action:{" "}
                          <Text style={styles.codeInline}>
                            {APP_DEEP_LINK_URL}
                          </Text>
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.schemeCopyText,
                          copiedKey === "scheme" && styles.copyLabelDone,
                        ]}
                      >
                        {copiedKey === "scheme" ? "Copied" : "Copy"}
                      </Text>
                    </Pressable>
                  </View>

                  {/* Single bare progressive disclosure for manual/technical setup */}
                  <View style={styles.bareDisclosure}>
                    <Pressable
                      onPress={() => setShowTroubleshooting((v) => !v)}
                      style={({ pressed }) => [
                        styles.disclosureBtn,
                        pressed && styles.pressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel="Troubleshooting and manual setup"
                      accessibilityState={{ expanded: showTroubleshooting }}
                    >
                      <View style={styles.flexOne}>
                        <Text style={styles.disclosureTitle}>
                          Troubleshooting &amp; manual setup
                        </Text>
                        <Text style={styles.disclosureSub}>
                          Manual connection details, copyable fields, and a
                          guided prompt.
                        </Text>
                      </View>
                      <Ionicons
                        name={
                          showTroubleshooting ? "chevron-up" : "chevron-down"
                        }
                        size={17}
                        color={COLORS.inkSubtle}
                      />
                    </Pressable>

                    {showTroubleshooting ? (
                      <View style={styles.troubleshootingBody}>
                        {nativeShortcut.supported ? (
                          <View style={styles.keychainStatusBlock}>
                            <Text style={styles.tokenFootnote}>
                              Keychain status:{" "}
                              {nativeShortcut.configured
                                ? `Saved (${nativeShortcut.tokenHint}) · stays active even when signed out`
                                : "Not saved yet"}
                              {nativeShortcut.pendingTapCount > 0
                                ? ` · ${nativeShortcut.pendingTapCount} queued offline`
                                : ""}
                            </Text>
                            {mode === "supabase" &&
                            nativeShortcut.configured &&
                            onClearKeyFromKeychain ? (
                              <Pressable
                                onPress={() => void handleRemoveKeyFromKeychain()}
                                disabled={clearingKeychain}
                                style={({ pressed }) => [
                                  styles.dangerLinkBtn,
                                  pressed && !clearingKeychain && styles.pressed,
                                  clearingKeychain && styles.btnDisabled,
                                ]}
                                accessibilityRole="button"
                                accessibilityLabel="Remove private key from this iPhone"
                                accessibilityState={{
                                  disabled: clearingKeychain,
                                  busy: clearingKeychain,
                                }}
                              >
                                <Text style={styles.dangerLinkText}>
                                  {clearingKeychain
                                    ? "Removing key…"
                                    : "Remove key from this iPhone"}
                                </Text>
                              </Pressable>
                            ) : null}
                          </View>
                        ) : null}

                        <Pressable
                          onPress={() => void copyText("url", webhookUrl)}
                          style={({ pressed }) => [
                            styles.copyBox,
                            pressed && styles.pressed,
                          ]}
                          accessibilityRole="button"
                          accessibilityLabel="Copy webhook address"
                        >
                          <View style={styles.copyHeadRow}>
                            <Text
                              style={[
                                styles.copyLabel,
                                copiedKey === "url" && styles.copyLabelDone,
                              ]}
                            >
                              {copiedKey === "url"
                                ? "Copied webhook URL"
                                : "Webhook URL (tap to copy)"}
                            </Text>
                            <Ionicons
                              name={
                                copiedKey === "url"
                                  ? "checkmark-circle"
                                  : "copy-outline"
                              }
                              size={15}
                              color={
                                copiedKey === "url"
                                  ? COLORS.successMark
                                  : COLORS.primaryText
                              }
                            />
                          </View>
                          <Text style={styles.mono} numberOfLines={2}>
                            {webhookUrl}
                          </Text>
                        </Pressable>

                        <View style={styles.quickCopyRow}>
                          {activeToken.length > 0 ? (
                            <Pressable
                              onPress={() =>
                                void copyText("q-tok", activeToken)
                              }
                              style={[
                                styles.quickChip,
                                copiedKey === "q-tok" && styles.quickChipDone,
                              ]}
                              accessibilityRole="button"
                              accessibilityLabel="Copy private connection key"
                            >
                              <Ionicons
                                name={
                                  copiedKey === "q-tok"
                                    ? "checkmark"
                                    : "key-outline"
                                }
                                size={13}
                                color={
                                  copiedKey === "q-tok"
                                    ? COLORS.success
                                    : COLORS.primaryText
                                }
                              />
                              <Text
                                style={[
                                  styles.quickChipText,
                                  copiedKey === "q-tok" &&
                                    styles.quickChipTextDone,
                                ]}
                              >
                                {copiedKey === "q-tok"
                                  ? "Key copied"
                                  : "Copy key"}
                              </Text>
                            </Pressable>
                          ) : null}

                          <Pressable
                            onPress={() =>
                              void copyText("q-hdr", "X-Ingest-Token")
                            }
                            style={[
                              styles.quickChip,
                              copiedKey === "q-hdr" && styles.quickChipDone,
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel="Copy authentication header name"
                          >
                            <Ionicons
                              name={
                                copiedKey === "q-hdr"
                                  ? "checkmark"
                                  : "code-outline"
                              }
                              size={13}
                              color={
                                copiedKey === "q-hdr"
                                  ? COLORS.success
                                  : COLORS.primaryText
                              }
                            />
                            <Text
                              style={[
                                styles.quickChipText,
                                copiedKey === "q-hdr" &&
                                  styles.quickChipTextDone,
                              ]}
                            >
                              {copiedKey === "q-hdr"
                                ? "Header copied"
                                : "Header name"}
                            </Text>
                          </Pressable>

                          <Pressable
                            onPress={() => void copyText("q-merch", "merchant")}
                            style={[
                              styles.quickChip,
                              copiedKey === "q-merch" && styles.quickChipDone,
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel="Copy merchant field name"
                          >
                            <Text
                              style={[
                                styles.quickChipText,
                                copiedKey === "q-merch" &&
                                  styles.quickChipTextDone,
                              ]}
                            >
                              merchant
                            </Text>
                            {copiedKey === "q-merch" ? (
                              <Ionicons
                                name="checkmark"
                                size={12}
                                color={COLORS.success}
                              />
                            ) : null}
                          </Pressable>

                          <Pressable
                            onPress={() => void copyText("q-amt", "amount")}
                            style={[
                              styles.quickChip,
                              copiedKey === "q-amt" && styles.quickChipDone,
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel="Copy amount field name"
                          >
                            <Text
                              style={[
                                styles.quickChipText,
                                copiedKey === "q-amt" &&
                                  styles.quickChipTextDone,
                              ]}
                            >
                              amount
                            </Text>
                            {copiedKey === "q-amt" ? (
                              <Ionicons
                                name="checkmark"
                                size={12}
                                color={COLORS.success}
                              />
                            ) : null}
                          </Pressable>
                        </View>

                        <Pressable
                          onPress={() =>
                            void copyText("json", SHORTCUT_JSON_TEMPLATE)
                          }
                          style={({ pressed }) => [
                            styles.copyBox,
                            pressed && styles.pressed,
                          ]}
                          accessibilityRole="button"
                          accessibilityLabel="Copy JSON payload template"
                        >
                          <View style={styles.copyHeadRow}>
                            <Text
                              style={[
                                styles.copyLabel,
                                copiedKey === "json" && styles.copyLabelDone,
                              ]}
                            >
                              {copiedKey === "json"
                                ? "Copied JSON template"
                                : "JSON payload template"}
                            </Text>
                            <Ionicons
                              name={
                                copiedKey === "json"
                                  ? "checkmark-circle"
                                  : "copy-outline"
                              }
                              size={15}
                              color={
                                copiedKey === "json"
                                  ? COLORS.successMark
                                  : COLORS.primaryText
                              }
                            />
                          </View>
                          <Text style={styles.mono}>
                            {SHORTCUT_JSON_TEMPLATE}
                          </Text>
                        </Pressable>

                        {activeToken.length > 0 ? (
                          <Pressable
                            onPress={() => setIncludeTokenInPrompt((v) => !v)}
                            style={styles.promptCheckRow}
                            accessibilityRole="checkbox"
                            accessibilityLabel="Include my private key in the copied setup prompt"
                            accessibilityState={{
                              checked: includeTokenInPrompt,
                            }}
                          >
                            <Ionicons
                              name={
                                includeTokenInPrompt
                                  ? "checkbox"
                                  : "square-outline"
                              }
                              size={19}
                              color={
                                includeTokenInPrompt
                                  ? COLORS.primaryText
                                  : COLORS.inkMuted
                              }
                            />
                            <Text style={styles.promptCheckText}>
                              Include my private key in copied prompt (keep off
                              for external chatbots)
                            </Text>
                          </Pressable>
                        ) : null}

                        <View style={styles.tokenActionsRow}>
                          <Pressable
                            onPress={() => void copyText("ai-prompt", aiPrompt)}
                            style={({ pressed }) => [
                              styles.secondaryBtn,
                              styles.flexOne,
                              pressed && styles.pressed,
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel="Copy guided setup prompt for Apple Shortcuts"
                          >
                            <Ionicons
                              name={
                                copiedKey === "ai-prompt"
                                  ? "checkmark"
                                  : "copy-outline"
                              }
                              size={15}
                              color={COLORS.primaryText}
                            />
                            <Text style={styles.secondaryBtnText}>
                              {copiedKey === "ai-prompt"
                                ? "Copied prompt"
                                : "Copy setup prompt"}
                            </Text>
                          </Pressable>

                          <Pressable
                            onPress={() => setShowPromptPreview((v) => !v)}
                            style={({ pressed }) => [
                              styles.neutralBtn,
                              pressed && styles.pressed,
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel={
                              showPromptPreview
                                ? "Hide setup prompt preview"
                                : "Preview setup prompt"
                            }
                            accessibilityState={{ expanded: showPromptPreview }}
                          >
                            <Text style={styles.neutralBtnText}>
                              {showPromptPreview ? "Hide" : "Preview"}
                            </Text>
                          </Pressable>
                        </View>

                        {showPromptPreview ? (
                          <View style={styles.copyBox}>
                            <Text style={styles.mono} selectable>
                              {aiPrompt}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                </>
              ) : null}

              {/* STEP 3: HONEST VERIFICATION */}
              {step === 3 ? (
                <View style={styles.card}>
                  <View style={styles.verifyHeader}>
                    <View
                      style={[
                        styles.verifyIcon,
                        liveTapReceived || connection.verifiedLive
                          ? styles.verifyIconOk
                          : styles.verifyIconWait,
                      ]}
                      accessibilityElementsHidden
                      importantForAccessibility="no"
                    >
                      <Ionicons
                        name={
                          liveTapReceived || connection.verifiedLive
                            ? "checkmark-circle"
                            : isKeychainRevisit
                              ? "lock-closed-outline"
                              : "radio-outline"
                        }
                        size={24}
                        color={
                          liveTapReceived || connection.verifiedLive
                            ? COLORS.successMark
                            : COLORS.primaryText
                        }
                      />
                    </View>
                    <View style={styles.flexOne}>
                      <Text style={styles.cardTitle}>
                        {liveTapReceived
                          ? "Apple Pay connected!"
                          : serverTestPassed
                            ? "Account connection works"
                            : connection.verifiedLive
                              ? "Apple Pay is connected"
                              : isKeychainRevisit
                                ? "Key saved on this iPhone"
                                : "Confirm your Shortcut"}
                      </Text>
                      <Text style={styles.cardSub}>
                        {liveTapReceived
                          ? "Your Apple Pay purchase arrived in your private To Sort inbox."
                          : serverTestPassed
                            ? "Account connection works — pay once with Apple Pay to confirm your iPhone Shortcut."
                            : isKeychainRevisit
                              ? "Your private key is already saved safely in iPhone Keychain (write-only for security). Make one contactless Apple Pay purchase to confirm your Shortcut works."
                              : connection.verifiedLive
                                ? `${connection.shortcutTxCount} Apple Pay tap${connection.shortcutTxCount === 1 ? "" : "s"} logged${lastTapLabel ? ` · last tap ${lastTapLabel}` : ""}.`
                                : mode === "demo"
                                  ? "Send a demo tap to preview how Apple Pay entries arrive in To Sort."
                                  : "Make one contactless Apple Pay purchase, then check below — or run a $0.01 account connection test."}
                      </Text>
                    </View>
                  </View>

                  {mode === "demo" ? (
                    <Pressable
                      onPress={() => void handleSendTestTap()}
                      disabled={!canSendTest}
                      style={({ pressed }) => [
                        styles.secondaryBtn,
                        pressed && canSendTest && styles.pressed,
                        !canSendTest && styles.btnDisabled,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel="Send demo Apple Pay test tap"
                      accessibilityState={{
                        disabled: !canSendTest,
                        busy: testing,
                      }}
                    >
                      {testing ? (
                        <ActivityIndicator
                          size="small"
                          color={COLORS.primaryText}
                        />
                      ) : (
                        <Ionicons
                          name="paper-plane-outline"
                          size={16}
                          color={COLORS.primaryText}
                        />
                      )}
                      <Text style={styles.secondaryBtnText}>
                        {testing ? "Sending demo tap…" : "Send demo test tap"}
                      </Text>
                    </Pressable>
                  ) : (
                    <>
                      <Pressable
                        onPress={() => void handleCheckIncoming()}
                        disabled={checkingIncoming}
                        style={({ pressed }) => [
                          styles.secondaryBtn,
                          pressed && !checkingIncoming && styles.pressed,
                          checkingIncoming && styles.btnDisabled,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel="Check for incoming Apple Pay tap"
                        accessibilityState={{
                          disabled: checkingIncoming,
                          busy: checkingIncoming,
                        }}
                      >
                        {checkingIncoming ? (
                          <ActivityIndicator
                            size="small"
                            color={COLORS.primaryText}
                          />
                        ) : (
                          <Ionicons
                            name="refresh-outline"
                            size={16}
                            color={COLORS.primaryText}
                          />
                        )}
                        <Text style={styles.secondaryBtnText}>
                          {checkingIncoming
                            ? "Checking…"
                            : "Check for incoming tap"}
                        </Text>
                      </Pressable>

                      {generatedToken !== null ? (
                        <Pressable
                          onPress={() => void handleSendTestTap()}
                          disabled={!canSendTest}
                          style={({ pressed }) => [
                            styles.neutralBtnFull,
                            pressed && canSendTest && styles.pressed,
                            !canSendTest && styles.btnDisabled,
                          ]}
                          accessibilityRole="button"
                          accessibilityLabel="Send one-cent server connection test"
                          accessibilityState={{
                            disabled: !canSendTest,
                            busy: testing,
                          }}
                        >
                          {testing ? (
                            <ActivityIndicator
                              size="small"
                              color={COLORS.inkPrimary}
                            />
                          ) : (
                            <Ionicons
                              name="paper-plane-outline"
                              size={15}
                              color={COLORS.inkPrimary}
                            />
                          )}
                          <Text style={styles.neutralBtnFullText}>
                            {testing
                              ? "Testing connection…"
                              : "Run $0.01 server connection test"}
                          </Text>
                        </Pressable>
                      ) : (
                        <>
                          <View style={styles.cardDivider} />
                          <Pressable
                            onPress={() => setShowServerTest((v) => !v)}
                            style={({ pressed }) => [
                              styles.disclosureBtn,
                              pressed && styles.pressed,
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel="Run server connection test"
                            accessibilityState={{ expanded: showServerTest }}
                          >
                            <Text style={styles.disclosureTitle}>
                              Run server connection test
                            </Text>
                            <Ionicons
                              name={
                                showServerTest ? "chevron-up" : "chevron-down"
                              }
                              size={16}
                              color={COLORS.inkSubtle}
                            />
                          </Pressable>

                          {showServerTest ? (
                            <View style={styles.manualKeyBlock}>
                              <Text style={styles.tokenPromptLabel}>
                                Paste your private connection key to send a
                                throwaway $0.01 test directly to your account,
                                or replace your key on Step 1.
                              </Text>
                              <TextInput
                                value={manualToken}
                                onChangeText={setManualToken}
                                placeholder="Paste private key…"
                                placeholderTextColor={COLORS.inkMuted}
                                secureTextEntry
                                autoCapitalize="none"
                                autoCorrect={false}
                                style={styles.tokenInput}
                                accessibilityLabel="Private connection key for test tap"
                              />
                              <View style={styles.tokenActionsRow}>
                                <Pressable
                                  onPress={() => void handleSendTestTap()}
                                  disabled={!canSendTest}
                                  style={({ pressed }) => [
                                    styles.secondaryBtn,
                                    styles.flexOne,
                                    pressed && canSendTest && styles.pressed,
                                    !canSendTest && styles.btnDisabled,
                                  ]}
                                  accessibilityRole="button"
                                  accessibilityLabel="Send one-cent server connection test"
                                  accessibilityState={{
                                    disabled: !canSendTest,
                                    busy: testing,
                                  }}
                                >
                                  {testing ? (
                                    <ActivityIndicator
                                      size="small"
                                      color={COLORS.primaryText}
                                    />
                                  ) : (
                                    <Text style={styles.secondaryBtnText}>
                                      Send $0.01 test
                                    </Text>
                                  )}
                                </Pressable>
                                <Pressable
                                  onPress={() => goToStep(1)}
                                  style={({ pressed }) => [
                                    styles.neutralBtn,
                                    pressed && styles.pressed,
                                  ]}
                                  accessibilityRole="button"
                                  accessibilityLabel="Replace private connection key"
                                >
                                  <Text style={styles.neutralBtnText}>
                                    Replace key
                                  </Text>
                                </Pressable>
                              </View>
                            </View>
                          ) : null}
                        </>
                      )}
                    </>
                  )}

                  {mode !== "demo" && nativeShortcut.pendingTapCount > 0 ? (
                    <View style={styles.infoNoteBox} accessibilityRole="status">
                      <Ionicons
                        name="cloud-upload-outline"
                        size={16}
                        color={COLORS.info}
                      />
                      <Text style={styles.infoNoteText}>
                        {nativeShortcut.pendingTapCount} Apple Pay tap
                        {nativeShortcut.pendingTapCount === 1 ? "" : "s"} saved
                        on this iPhone waiting to sync. Tap Check for incoming
                        tap once online
                        {nativeShortcut.configured
                          ? "."
                          : " after saving your private key on Step 1."}
                      </Text>
                    </View>
                  ) : null}

                  {testFeedback ? (
                    <View
                      style={
                        testFeedback.tone === "ok"
                          ? styles.okBox
                          : testFeedback.tone === "err"
                            ? styles.errBox
                            : styles.infoNoteBox
                      }
                      accessibilityRole={
                        testFeedback.tone === "err" ? "alert" : "status"
                      }
                    >
                      <Ionicons
                        name={
                          testFeedback.tone === "ok"
                            ? "checkmark-circle"
                            : testFeedback.tone === "err"
                              ? "alert-circle"
                              : "information-circle-outline"
                        }
                        size={16}
                        color={
                          testFeedback.tone === "ok"
                            ? COLORS.successMark
                            : testFeedback.tone === "err"
                              ? COLORS.danger
                              : COLORS.info
                        }
                      />
                      <Text
                        style={
                          testFeedback.tone === "ok"
                            ? styles.okText
                            : testFeedback.tone === "err"
                              ? styles.errText
                              : styles.infoNoteText
                        }
                      >
                        {testFeedback.text}
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </ScrollView>

            {/* Single solid blue primary CTA per step, pinned in sticky footer */}
            <View style={styles.stickyFooter}>
              <View style={styles.stickyFooterInner}>
                {step === 0 ? (
                  <>
                    <SpringPressable
                      onPress={() => goToStep(1)}
                      scaleTo={0.98}
                      haptic="light"
                      contentStyle={styles.primaryBtn}
                      accessibilityRole="button"
                      accessibilityLabel={
                        connection.verifiedLive
                          ? "Manage Apple Pay setup"
                          : "Start setting up Apple Pay"
                      }
                    >
                      <Text style={styles.primaryBtnText}>
                        {connection.verifiedLive
                          ? "Manage setup"
                          : "Connect Apple Pay"}
                      </Text>
                      <Ionicons
                        name="arrow-forward"
                        size={17}
                        color={COLORS.white}
                      />
                    </SpringPressable>
                    <Pressable
                      onPress={() => void handleRequestClose("dismissed")}
                      style={({ pressed }) => [
                        styles.secondaryLinkBtn,
                        pressed && styles.pressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel="Not now, open from Settings anytime"
                    >
                      <Text style={styles.secondaryLinkText}>
                        Not now — open from Settings anytime
                      </Text>
                    </Pressable>
                  </>
                ) : null}

                {step === 1 ? (
                  <SpringPressable
                    onPress={() => goToStep(2)}
                    scaleTo={0.98}
                    haptic="light"
                    contentStyle={styles.primaryBtn}
                    accessibilityRole="button"
                    accessibilityLabel="Continue to Apple Shortcuts setup"
                  >
                    <Text style={styles.primaryBtnText}>
                      Continue to Shortcuts
                    </Text>
                    <Ionicons
                      name="arrow-forward"
                      size={17}
                      color={COLORS.white}
                    />
                  </SpringPressable>
                ) : null}

                {step === 2 ? (
                  <SpringPressable
                    onPress={() => goToStep(3)}
                    scaleTo={0.98}
                    haptic="light"
                    contentStyle={styles.primaryBtn}
                    accessibilityRole="button"
                    accessibilityLabel="Continue to verify connection"
                  >
                    <Text style={styles.primaryBtnText}>
                      Continue to verify
                    </Text>
                    <Ionicons
                      name="arrow-forward"
                      size={17}
                      color={COLORS.white}
                    />
                  </SpringPressable>
                ) : null}

                {step === 3 ? (
                  hasAnyDeckItem ? (
                    <>
                      <SpringPressable
                        onPress={() => {
                          void handleRequestClose(
                            liveTapReceived ? "completed" : "dismissed",
                          ).then((closed) => {
                            if (closed) onOpenSortingDeck();
                          });
                        }}
                        scaleTo={0.98}
                        haptic="light"
                        contentStyle={styles.primaryBtn}
                        accessibilityRole="button"
                        accessibilityLabel="Open To Sort inbox"
                      >
                        <Ionicons
                          name="layers-outline"
                          size={17}
                          color={COLORS.white}
                        />
                        <Text style={styles.primaryBtnText}>Open To Sort</Text>
                      </SpringPressable>
                      <Pressable
                        onPress={() => void handleRequestClose("completed")}
                        style={({ pressed }) => [
                          styles.secondaryLinkBtn,
                          pressed && styles.pressed,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel="Back to Home"
                      >
                        <Text style={styles.secondaryLinkText}>
                          Back to Home
                        </Text>
                      </Pressable>
                    </>
                  ) : (
                    <SpringPressable
                      onPress={() => void handleRequestClose("completed")}
                      scaleTo={0.98}
                      haptic="light"
                      contentStyle={styles.primaryBtn}
                      accessibilityRole="button"
                      accessibilityLabel={
                        connection.verifiedLive
                          ? "Back to Home"
                          : "Finish Apple Pay setup"
                      }
                    >
                      <Text style={styles.primaryBtnText}>
                        {connection.verifiedLive
                          ? "Back to Home"
                          : "Done — I've set up Shortcuts"}
                      </Text>
                    </SpringPressable>
                  )
                ) : null}
              </View>
            </View>
          </KeyboardAvoidingView>
        </SafeAreaView>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  flexOne: {
    flex: 1,
  },
  stepperBar: {
    backgroundColor: COLORS.surface,
    paddingHorizontal: SPACING.lg,
    paddingTop: 6,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.divider,
  },
  stepperInner: {
    maxWidth: LAYOUT.pageMaxWidth,
    width: "100%",
    alignSelf: "center",
    gap: 10,
  },
  stepTabsRow: {
    flexDirection: "row",
    gap: 8,
  },
  stepTab: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 44,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceMuted,
  },
  stepTabActive: {
    backgroundColor: COLORS.primarySoft,
    borderWidth: 1,
    borderColor: COLORS.primaryBorder,
  },
  stepNumCircle: {
    width: 19,
    height: 19,
    borderRadius: 9.5,
    backgroundColor: COLORS.border,
    alignItems: "center",
    justifyContent: "center",
  },
  stepNumCircleActive: {
    backgroundColor: COLORS.primary,
  },
  stepNumCircleDone: {
    backgroundColor: COLORS.successMark,
  },
  stepNumText: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
  stepNumTextActive: {
    color: COLORS.white,
  },
  stepTabLabel: {
    fontSize: 13,
    fontWeight: "500",
    color: COLORS.inkMuted,
  },
  stepTabLabelActive: {
    color: COLORS.primaryText,
    fontWeight: "600",
  },
  content: {
    padding: SPACING.lg,
    gap: SPACING.md,
    paddingBottom: 28,
    maxWidth: LAYOUT.pageMaxWidth,
    width: "100%",
    alignSelf: "center",
  },
  stickyFooter: {
    backgroundColor: COLORS.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.divider,
    paddingHorizontal: SPACING.lg,
    paddingTop: 12,
    paddingBottom: 12,
  },
  stickyFooterInner: {
    gap: 4,
    maxWidth: LAYOUT.pageMaxWidth,
    width: "100%",
    alignSelf: "center",
  },
  // Calm light inset-grouped status card (Step 0)
  statusCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.lg,
    gap: SPACING.sm + 2,
  },
  statusTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    flexWrap: "wrap",
  },
  statusIconWell: {
    width: 42,
    height: 42,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  statusPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  statusPillLive: {
    backgroundColor: COLORS.successSoft,
  },
  statusPillReady: {
    backgroundColor: COLORS.primarySoft,
  },
  statusPillIdle: {
    backgroundColor: COLORS.surfaceSubtle,
  },
  statusPillText: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
  statusPillTextLive: {
    color: COLORS.success,
  },
  statusPillTextReady: {
    color: COLORS.primaryText,
  },
  overviewTitle: {
    fontSize: 24,
    lineHeight: 29,
    fontWeight: "600",
    color: COLORS.ink,
    letterSpacing: -0.45,
    marginTop: 2,
  },
  overviewSub: {
    fontSize: 15,
    lineHeight: 21,
    color: COLORS.inkSecondary,
  },
  overviewDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
    marginTop: 4,
  },
  pillarsRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingTop: 4,
  },
  pillarItem: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
  },
  pillarSep: {
    width: StyleSheet.hairlineWidth,
    height: 16,
    backgroundColor: COLORS.divider,
  },
  pillarLabel: {
    fontSize: 12,
    fontWeight: "500",
    color: COLORS.inkSecondary,
  },
  // Flat inset-grouped content cards (zero stacked button shadows)
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  cardTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.ink,
    letterSpacing: -0.2,
    flex: 1,
  },
  cardSub: {
    fontSize: 14,
    lineHeight: 20,
    color: COLORS.inkSecondary,
  },
  cardDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
  },
  tagPill: {
    backgroundColor: COLORS.surfaceSubtle,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  tagPillText: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  benefitList: {
    gap: 10,
  },
  benefitRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
  },
  benefitIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    marginTop: 1,
  },
  benefitCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  benefitTitle: {
    fontSize: 15,
    fontWeight: "500",
    color: COLORS.ink,
  },
  benefitSub: {
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.inkMuted,
  },
  insetDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
    marginLeft: 44,
  },
  quietFootnote: {
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.inkMuted,
    paddingHorizontal: SPACING.xs,
  },
  bareDisclosure: {
    paddingHorizontal: SPACING.xs,
    gap: SPACING.sm,
  },
  disclosureBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    minHeight: 44,
  },
  disclosureTitle: {
    fontSize: 14.5,
    fontWeight: "500",
    color: COLORS.inkPrimary,
  },
  disclosureSub: {
    fontSize: 12.5,
    lineHeight: 17,
    color: COLORS.inkMuted,
    marginTop: 1,
  },
  troubleshootingBody: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  infoNoteBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    backgroundColor: COLORS.infoSoft,
    borderRadius: RADIUS.md,
    padding: 12,
  },
  infoNoteText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.info,
    fontWeight: "500",
  },
  warnBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    backgroundColor: COLORS.warningSoft,
    borderRadius: RADIUS.md,
    padding: 12,
  },
  warnText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.warning,
    fontWeight: "500",
  },
  okBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    backgroundColor: COLORS.successSoft,
    borderRadius: RADIUS.md,
    padding: 12,
  },
  okText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.success,
    fontWeight: "500",
  },
  errBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    backgroundColor: COLORS.dangerSoft,
    borderRadius: RADIUS.md,
    padding: 12,
  },
  errText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.danger,
    fontWeight: "500",
  },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: COLORS.primary,
    minHeight: 50,
    borderRadius: RADIUS.md + 2,
    paddingHorizontal: 18,
  },
  primaryBtnText: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.white,
    letterSpacing: -0.15,
  },
  secondaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    backgroundColor: COLORS.primarySoft,
    minHeight: 46,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
  },
  secondaryBtnText: {
    fontSize: 14.5,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  neutralBtn: {
    minHeight: 46,
    paddingHorizontal: 14,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  neutralBtnText: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  neutralBtnFull: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    minHeight: 46,
    paddingHorizontal: 14,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceMuted,
  },
  neutralBtnFullText: {
    fontSize: 14.5,
    fontWeight: "500",
    color: COLORS.inkPrimary,
  },
  secondaryLinkBtn: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryLinkText: {
    fontSize: 14,
    fontWeight: "500",
    color: COLORS.inkMuted,
  },
  keychainStatusBlock: {
    gap: 6,
  },
  dangerLinkBtn: {
    alignSelf: "flex-start",
    minHeight: 36,
    justifyContent: "center",
  },
  dangerLinkText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.danger,
  },
  pressed: {
    opacity: 0.72,
  },
  btnDisabled: {
    opacity: 0.48,
  },
  tokenRevealBox: {
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.md,
    padding: 13,
    gap: 10,
  },
  tokenTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 32,
  },
  tokenStatusText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.success,
  },
  eyeBtn: {
    width: 44,
    height: 44,
    marginRight: -10,
    marginVertical: -6,
    alignItems: "center",
    justifyContent: "center",
  },
  monoToken: {
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.ink,
    fontWeight: "600",
    fontFamily: Platform.select({
      ios: "Menlo",
      android: "monospace",
      default: "monospace",
    }),
  },
  tokenActionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  tokenFootnote: {
    fontSize: 12,
    lineHeight: 17,
    color: COLORS.inkMuted,
  },
  manualKeyBlock: {
    gap: SPACING.sm,
  },
  tokenPromptLabel: {
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.inkSecondary,
  },
  tokenInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.separator,
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 11,
    minHeight: 46,
    fontSize: 16,
    color: COLORS.ink,
  },
  copyBox: {
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.md,
    padding: 12,
    gap: 6,
  },
  copyHeadRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  copyLabel: {
    fontSize: 12.5,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  copyLabelDone: {
    color: COLORS.success,
  },
  mono: {
    fontSize: 12,
    lineHeight: 17,
    color: COLORS.inkPrimary,
    fontFamily: Platform.select({
      ios: "Menlo",
      android: "monospace",
      default: "monospace",
    }),
  },
  quickCopyRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  quickChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: COLORS.primarySoft,
    paddingHorizontal: 12,
    minHeight: 44,
    borderRadius: RADIUS.pill,
  },
  quickChipDone: {
    backgroundColor: COLORS.successSoft,
  },
  quickChipText: {
    fontSize: 12.5,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  quickChipTextDone: {
    color: COLORS.success,
  },
  promptCheckRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 44,
    paddingVertical: 6,
  },
  promptCheckText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.inkSecondary,
  },
  recipeRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  recipeBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: COLORS.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
    flexShrink: 0,
  },
  recipeNum: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  recipeText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
    color: COLORS.inkPrimary,
  },
  playTipText: {
    fontSize: 12.5,
    lineHeight: 18,
    color: COLORS.inkMuted,
    paddingLeft: 32,
  },
  bold: {
    fontWeight: "600",
    color: COLORS.ink,
  },
  codeInline: {
    fontSize: 12.5,
    fontWeight: "500",
    color: COLORS.inkPrimary,
    backgroundColor: COLORS.surfaceSubtle,
  },
  schemeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 50,
  },
  schemeTitle: {
    fontSize: 13.5,
    fontWeight: "500",
    color: COLORS.inkPrimary,
  },
  schemeSub: {
    fontSize: 12,
    color: COLORS.inkMuted,
    marginTop: 2,
  },
  schemeCopyText: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  verifyHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
  },
  verifyIcon: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  verifyIconOk: {
    backgroundColor: COLORS.successSoft,
  },
  verifyIconWait: {
    backgroundColor: COLORS.primarySoft,
  },
});
