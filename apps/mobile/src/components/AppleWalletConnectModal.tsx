import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import * as Linking from "expo-linking";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import {
  ActivityIndicator,
  Alert,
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
import { COLORS, RADIUS, SHADOWS, SPACING } from "../theme";
import { AnimatedBar, PulsingDot, SpringPressable } from "./Motion";

type WizardStep = 0 | 1 | 2 | 3;

interface AppleWalletConnectModalProps {
  visible: boolean;
  mode: "demo" | "supabase";
  memberName: string;
  webhookUrl: string;
  connection: WalletConnectionStatus;
  onClose: (outcome?: "dismissed" | "completed") => Promise<void> | void;
  onRotateToken: () => Promise<{ token: string; rotatedAt: string }>;
  onSendTestTap: (token?: string) => Promise<
    | { ok: true; deduplicated: boolean; isDemo: boolean }
    | { ok: false; error: string }
  >;
  onRefreshTransactions: () => Promise<void>;
  onOpenSortingDeck: () => void;
}

const STEP_LABELS: ReadonlyArray<{ step: 1 | 2 | 3; label: string }> = [
  { step: 1, label: "Token" },
  { step: 2, label: "Shortcut" },
  { step: 3, label: "Verify" },
];

/**
 * Native iOS `pageSheet` onboarding popup that walks a household member through
 * connecting Apple Wallet (NFC Transaction Automation in Apple Shortcuts) and
 * Shortcuts alert banners to their private `ingest-apple-pay` webhook.
 *
 * Security note: plaintext `X-Ingest-Token` values live strictly inside local
 * component state while this sheet is open and are scrubbed immediately on close.
 */
export function AppleWalletConnectModal({
  visible,
  mode,
  memberName,
  webhookUrl,
  connection,
  onClose,
  onRotateToken,
  onSendTestTap,
  onRefreshTransactions,
  onOpenSortingDeck,
}: AppleWalletConnectModalProps) {
  const [step, setStep] = useState<WizardStep>(0);
  const [generatedToken, setGeneratedToken] = useState<string | null>(null);
  const [showPlainToken, setShowPlainToken] = useState(false);
  const [manualToken, setManualToken] = useState("");
  const [showManualInput, setShowManualInput] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [rotateError, setRotateError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [shortcutNotice, setShortcutNotice] = useState<string | null>(null);
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [includeTokenInPrompt, setIncludeTokenInPrompt] = useState(false);
  const [showWebhookFallback, setShowWebhookFallback] = useState(false);
  const [showWebhookEndpoint, setShowWebhookEndpoint] = useState(false);
  const [nativeShortcut, setNativeShortcut] = useState<WalletShortcutNativeStatus>(
    FALLBACK_WALLET_SHORTCUT_STATUS,
  );
  const [savingKeychain, setSavingKeychain] = useState(false);
  const [testing, setTesting] = useState(false);
  const [checkingIncoming, setCheckingIncoming] = useState(false);
  const [testFeedback, setTestFeedback] = useState<{
    tone: "ok" | "err" | "info";
    text: string;
  } | null>(null);
  const [baselineTapCount, setBaselineTapCount] = useState(
    connection.shortcutTxCount,
  );

  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);

  // Scrub ephemeral secret material & transient errors whenever the modal closes.
  useEffect(() => {
    if (!visible) {
      setStep(0);
      setGeneratedToken(null);
      setShowPlainToken(false);
      setManualToken("");
      setShowManualInput(false);
      setRotating(false);
      setRotateError(null);
      setCopiedKey(null);
      setShortcutNotice(null);
      setShowPromptPreview(false);
      setIncludeTokenInPrompt(false);
      setShowWebhookFallback(false);
      setShowWebhookEndpoint(false);
      setSavingKeychain(false);
      setTesting(false);
      setCheckingIncoming(false);
      setTestFeedback(null);
      return;
    }
    setBaselineTapCount(connection.shortcutTxCount);
    let active = true;
    void readWalletShortcutStatus().then((st) => {
      if (active) setNativeShortcut(st);
    });
    return () => {
      active = false;
    };
  }, [visible]);

  // Detect live incoming Apple Pay taps delivered while the user switches back from Shortcuts.
  useEffect(() => {
    if (!visible) return;
    if (connection.shortcutTxCount > baselineTapCount && testFeedback?.tone !== "ok") {
      void Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
      setTestFeedback({
        tone: "ok",
        text: "New Apple Wallet tap received and queued in your sorting deck.",
      });
    }
  }, [visible, connection.shortcutTxCount, baselineTapCount, testFeedback]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  function goToStep(next: WizardStep) {
    void Haptics.selectionAsync().catch(() => undefined);
    setStep(next);
    setShortcutNotice(null);
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  }

  async function copyText(key: string, value: string) {
    try {
      await Clipboard.setStringAsync(value);
      await Haptics.selectionAsync().catch(() => undefined);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      setCopiedKey(key);
      copyTimerRef.current = setTimeout(() => setCopiedKey(null), 2200);
    } catch {
      if (step === 1) {
        setRotateError("Could not copy to clipboard on this device.");
      } else {
        setShortcutNotice("Could not copy to clipboard on this device.");
      }
    }
  }

  async function executeRotateToken() {
    setRotating(true);
    setRotateError(null);
    setTestFeedback(null);
    try {
      const res = await onRotateToken();
      setGeneratedToken(res.token);
      setShowPlainToken(false);
      const updated = await readWalletShortcutStatus();
      setNativeShortcut(updated);
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
    } catch (err) {
      setRotateError(
        err instanceof Error
          ? err.message
          : "Could not generate a personal token. Please try again.",
      );
    } finally {
      setRotating(false);
    }
  }

  function handleGenerateTokenPress() {
    if (rotating) return;
    const mayReplaceExisting =
      mode === "supabase" &&
      (connection.verifiedLive ||
        connection.tokenRotatedAt !== null ||
        generatedToken !== null);

    if (!mayReplaceExisting) {
      void executeRotateToken();
      return;
    }

    const msg =
      "Generating a new X-Ingest-Token immediately replaces your previous one. You will need to paste the new token into your iPhone Shortcuts automation.";
    if (Platform.OS === "web") {
      const confirmFn = (globalThis as { confirm?: (m: string) => boolean })
        .confirm;
      if (typeof confirmFn !== "function" || confirmFn(`Replace token?\n\n${msg}`)) {
        void executeRotateToken();
      }
      return;
    }
    Alert.alert("Replace existing token?", msg, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Generate New Token",
        style: "destructive",
        onPress: () => void executeRotateToken(),
      },
    ]);
  }

  async function handleOpenShortcutsApp() {
    setShortcutNotice(null);
    if (Platform.OS === "web") {
      setShortcutNotice(
        "Open the built-in Shortcuts app directly on your iPhone, then tap Automation → + → Transaction.",
      );
      return;
    }
    try {
      await Linking.openURL(SHORTCUT_AUTOMATION_URL);
      return;
    } catch {
      // Fallback to root Shortcuts URL if iOS version ignores create-automation.
    }
    try {
      await Linking.openURL(SHORTCUT_FALLBACK_URL);
    } catch {
      setShortcutNotice(
        "Could not launch Shortcuts automatically. Open Apple's Shortcuts app from your Home Screen.",
      );
    }
  }

  async function handleSendTestTap() {
    if (testing) return;
    setTesting(true);
    setTestFeedback(null);
    try {
      const tokenToUse = (generatedToken ?? manualToken).trim();
      const res = await onSendTestTap(tokenToUse);
      if (res.ok) {
        await Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success,
        ).catch(() => undefined);
        setTestFeedback({
          tone: "ok",
          text: res.isDemo
            ? "Demo Apple Wallet tap queued in your sorting deck."
            : res.deduplicated
              ? "Webhook verified (duplicate test event ignored cleanly)."
              : "$0.01 test tap delivered! You can dismiss it in the sorting deck.",
        });
      } else {
        setTestFeedback({ tone: "err", text: res.error });
      }
    } finally {
      setTesting(false);
    }
  }

  async function handleCheckIncoming() {
    if (checkingIncoming) return;
    setCheckingIncoming(true);
    setTestFeedback(null);
    const before = connection.shortcutTxCount;
    try {
      await onRefreshTransactions();
      await Haptics.selectionAsync().catch(() => undefined);
      setTestFeedback({
        tone: "info",
        text:
          before > 0
            ? "Checked for new taps. Your latest Apple Wallet history is up to date."
            : "Checked for new taps. Run your Shortcut once (or tap a terminal) and it will appear here.",
      });
    } catch {
      setTestFeedback({
        tone: "err",
        text: "Could not refresh transactions right now.",
      });
    } finally {
      setCheckingIncoming(false);
    }
  }

  const activeToken = (generatedToken ?? manualToken).trim();
  const lastTapLabel = formatLastTapDate(connection.lastTapAt);
  const progressFraction = step === 0 ? 0 : step / 3;
  const statusPillLabel = connection.verifiedLive
    ? `Connected · ${connection.shortcutTxCount} tap${connection.shortcutTxCount === 1 ? "" : "s"}`
    : connection.markedReady || generatedToken !== null
      ? "Ready · Awaiting tap"
      : "Not connected";
  const hasNewTap =
    connection.shortcutTxCount > baselineTapCount ||
    testFeedback?.tone === "ok";

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={() => void onClose("dismissed")}
    >
      <SafeAreaView style={styles.root}>
        {/* Native pageSheet navigation header */}
        <View style={styles.header}>
          {step > 0 ? (
            <Pressable
              onPress={() => goToStep((step - 1) as WizardStep)}
              hitSlop={10}
              style={styles.headerBtn}
              accessibilityRole="button"
              accessibilityLabel="Previous setup step"
            >
              <Ionicons
                name="chevron-back"
                size={18}
                color={COLORS.primaryText}
              />
              <Text style={styles.headerBtnText}>Back</Text>
            </Pressable>
          ) : (
            <View style={styles.headerBtn} />
          )}

          <View style={styles.headerCenter}>
            <Text style={styles.headerTitle} numberOfLines={1}>
              {step === 0 ? "Apple Pay" : `Step ${step} of 3`}
            </Text>
          </View>

          <Pressable
            onPress={() =>
              void onClose(
                hasNewTap || connection.verifiedLive
                  ? "completed"
                  : "dismissed",
              )
            }
            hitSlop={10}
            style={[styles.headerBtn, styles.headerBtnRight]}
            accessibilityRole="button"
            accessibilityLabel="Close Apple Wallet setup"
          >
            <Text style={styles.headerBtnText}>Done</Text>
          </Pressable>
        </View>

        {step > 0 ? (
          <View style={styles.stepperBar}>
            <AnimatedBar
              progress={progressFraction}
              height={4}
              borderRadius={2}
              trackColor={COLORS.border}
              fillColor={COLORS.tint}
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
                    accessibilityState={{ selected: active }}
                  >
                    <View
                      style={[
                        styles.stepNumCircle,
                        active && styles.stepNumCircleActive,
                        done && styles.stepNumCircleDone,
                      ]}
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
        ) : null}

        <KeyboardAvoidingView
          style={styles.flexOne}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <ScrollView
            ref={scrollRef}
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {/* STAGE 0: INVITING OBSIDIAN POPUP HERO */}
            {step === 0 ? (
              <>
                <View style={styles.obsidianShadowWrap}>
                  <View style={styles.obsidianCard}>
                    <View style={styles.obsidianBody}>
                      <View style={styles.obsidianTopRow}>
                        <View style={styles.obsidianIconWell}>
                          <Ionicons
                            name="wallet"
                            size={24}
                            color={COLORS.obsidianInk}
                          />
                        </View>
                        <View
                          style={[
                            styles.statusPill,
                            connection.verifiedLive
                              ? styles.statusPillLive
                              : connection.markedReady
                                ? styles.statusPillReady
                                : styles.statusPillIdle,
                          ]}
                        >
                          {connection.verifiedLive ? (
                            <Ionicons
                              name="checkmark-circle"
                              size={12}
                              color={COLORS.obsidianSuccess}
                            />
                          ) : (
                            <PulsingDot
                              color={
                                connection.markedReady
                                  ? COLORS.obsidianTint
                                  : COLORS.obsidianInkMuted
                              }
                              size={6}
                            />
                          )}
                          <Text
                            style={[
                              styles.statusPillText,
                              connection.verifiedLive &&
                                styles.statusPillTextLive,
                            ]}
                          >
                            {statusPillLabel}
                          </Text>
                        </View>
                      </View>

                      <Text style={styles.heroTitle}>
                        Connect Apple Wallet
                      </Text>
                      <Text style={styles.heroSub}>
                        Automatically capture {memberName}&apos;s contactless
                        Apple Pay taps straight into your sorting deck with
                        instant banner alerts.
                      </Text>
                    </View>

                    <View style={styles.obsidianDeck}>
                      <View style={styles.deckItem}>
                        <Ionicons
                          name="wifi-outline"
                          size={15}
                          color={COLORS.obsidianInkSecondary}
                        />
                        <Text style={styles.deckLabel}>NFC taps</Text>
                      </View>
                      <View style={styles.deckDivider} />
                      <View style={styles.deckItem}>
                        <Ionicons
                          name="lock-closed-outline"
                          size={15}
                          color={COLORS.obsidianInkSecondary}
                        />
                        <Text style={styles.deckLabel}>Private token</Text>
                      </View>
                      <View style={styles.deckDivider} />
                      <View style={styles.deckItem}>
                        <Ionicons
                          name="notifications-outline"
                          size={15}
                          color={COLORS.obsidianInkSecondary}
                        />
                        <Text style={styles.deckLabel}>Tap alerts</Text>
                      </View>
                    </View>
                  </View>
                </View>

                <View style={styles.card}>
                  <Text style={styles.cardTitle}>How iOS tracking works</Text>
                  <View style={styles.benefitList}>
                    <View style={styles.benefitRow}>
                      <View
                        style={[
                          styles.benefitIcon,
                          { backgroundColor: COLORS.primarySoft },
                        ]}
                      >
                        <Ionicons
                          name="key-outline"
                          size={16}
                          color={COLORS.primaryText}
                        />
                      </View>
                      <View style={styles.benefitCopy}>
                        <Text style={styles.benefitTitle}>
                          1. Generate your personal key
                        </Text>
                        <Text style={styles.benefitSub}>
                          A private key saved securely on this phone so taps
                          route strictly to {memberName}&apos;s To Sort inbox.
                        </Text>
                      </View>
                    </View>

                    <View style={styles.insetDivider} />

                    <View style={styles.benefitRow}>
                      <View
                        style={[
                          styles.benefitIcon,
                          { backgroundColor: COLORS.successSoft },
                        ]}
                      >
                        <Ionicons
                          name="flash-outline"
                          size={16}
                          color={COLORS.success}
                        />
                      </View>
                      <View style={styles.benefitCopy}>
                        <Text style={styles.benefitTitle}>
                          2. Link Apple Shortcuts automation
                        </Text>
                        <Text style={styles.benefitSub}>
                          Takes ~45 seconds once — 1 Shortcuts action (or paste
                          our ready-made AI prompt).
                        </Text>
                      </View>
                    </View>

                    <View style={styles.insetDivider} />

                    <View style={styles.benefitRow}>
                      <View
                        style={[
                          styles.benefitIcon,
                          { backgroundColor: COLORS.surfaceSubtle },
                        ]}
                      >
                        <Ionicons
                          name="layers-outline"
                          size={16}
                          color={COLORS.inkSecondary}
                        />
                      </View>
                      <View style={styles.benefitCopy}>
                        <Text style={styles.benefitTitle}>
                          3. Swipe to sort in one tap
                        </Text>
                        <Text style={styles.benefitSub}>
                          Every tap waits in your card deck next time you open
                          the app and saves to your household budget.
                        </Text>
                      </View>
                    </View>
                  </View>
                </View>

                <View style={styles.infoNoteBox}>
                  <Ionicons
                    name="information-circle-outline"
                    size={16}
                    color={COLORS.info}
                  />
                  <Text style={styles.infoNoteText}>
                    iOS doesn&apos;t allow third-party apps to directly read
                    Apple Wallet or bank push notifications, so Apple Shortcuts
                    is the official private bridge. It triggers on physical NFC
                    taps (iPhone &amp; Watch); use + Quick Add for online
                    orders.
                  </Text>
                </View>

                {connection.verifiedLive && lastTapLabel ? (
                  <View style={styles.okBox}>
                    <Ionicons
                      name="checkmark-circle"
                      size={16}
                      color={COLORS.success}
                    />
                    <Text style={styles.okText}>
                      Verified live · {connection.shortcutTxCount} Apple Wallet
                      transaction
                      {connection.shortcutTxCount === 1 ? "" : "s"} received
                      (latest {lastTapLabel}).
                    </Text>
                  </View>
                ) : null}
              </>
            ) : null}

            {/* STEP 1: SELF-SERVE ONE-TIME KEY (+ OPTIONAL MANUAL ENDPOINT) */}
            {step === 1 ? (
              <>
                <View style={styles.card}>
                  <View style={styles.cardTitleRow}>
                    <Text style={styles.cardTitle}>Your personal key</Text>
                    {mode === "demo" ? (
                      <View style={styles.tagPill}>
                        <Text style={styles.tagPillText}>Demo preview</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.cardSub}>
                    {nativeShortcut.supported
                      ? `Links taps directly to ${memberName}'s private inbox and saves automatically to iPhone Keychain — you won't need to paste it anywhere for the built-in Shortcut.`
                      : `Links taps directly to ${memberName}'s private inbox. Stored encrypted on the server and shown only once here.`}
                  </Text>

                  {generatedToken ? (
                    <View style={styles.tokenRevealBox}>
                      <View style={styles.tokenTopRow}>
                        <Text style={styles.tokenStatusText}>
                          New token ready (shown once)
                        </Text>
                        <Pressable
                          onPress={() => setShowPlainToken((v) => !v)}
                          hitSlop={10}
                          accessibilityRole="button"
                          accessibilityLabel={
                            showPlainToken ? "Mask token" : "Reveal token"
                          }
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
                        <SpringPressable
                          onPress={() => void copyText("token", generatedToken)}
                          scaleTo={0.96}
                          haptic="selection"
                          style={styles.flexOne}
                          contentStyle={styles.copyTokenBtn}
                          accessibilityRole="button"
                          accessibilityLabel="Copy personal ingest token"
                        >
                          <Ionicons
                            name={
                              copiedKey === "token"
                                ? "checkmark"
                                : "copy-outline"
                            }
                            size={15}
                            color={COLORS.white}
                          />
                          <Text style={styles.copyTokenBtnText}>
                            {copiedKey === "token"
                              ? "Copied Token"
                              : "Copy Token"}
                          </Text>
                        </SpringPressable>
                        <Pressable
                          onPress={handleGenerateTokenPress}
                          disabled={rotating}
                          style={styles.rotateAgainBtn}
                          accessibilityRole="button"
                          accessibilityLabel="Regenerate personal token"
                        >
                          <Text style={styles.rotateAgainText}>Rotate</Text>
                        </Pressable>
                      </View>
                      <Text style={styles.tokenFootnote}>
                        {nativeShortcut.supported && nativeShortcut.configured
                          ? `Saved automatically in iPhone Keychain (${nativeShortcut.tokenHint}) for the built-in Log Apple Pay Tap action. Clears from this screen on close.`
                          : "Clears from this screen automatically when you close the popup. Paste it into Apple Shortcuts in the next step."}
                      </Text>
                    </View>
                  ) : (
                    <SpringPressable
                      onPress={handleGenerateTokenPress}
                      disabled={rotating}
                      scaleTo={0.97}
                      haptic="light"
                      contentStyle={[
                        styles.obsidianActionBtn,
                        rotating && styles.btnDisabled,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel="Generate personal X-Ingest-Token"
                    >
                      {rotating ? (
                        <ActivityIndicator
                          size="small"
                          color={COLORS.obsidianInk}
                        />
                      ) : (
                        <Ionicons
                          name="key"
                          size={16}
                          color={COLORS.obsidianInk}
                        />
                      )}
                      <Text style={styles.obsidianActionBtnText}>
                        {rotating
                          ? "Generating secure key…"
                          : connection.verifiedLive || connection.tokenRotatedAt
                            ? "Generate New Personal Token"
                            : "Generate Personal Token"}
                      </Text>
                    </SpringPressable>
                  )}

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
                    <Pressable
                      onPress={() => setShowManualInput((v) => !v)}
                      style={styles.expandToggle}
                      accessibilityRole="button"
                    >
                      <Text style={styles.expandToggleText}>
                        {showManualInput
                          ? "Hide existing token field"
                          : "Already have a token? Keep it & paste to test"}
                      </Text>
                      <Ionicons
                        name={showManualInput ? "chevron-up" : "chevron-down"}
                        size={14}
                        color={COLORS.primaryText}
                      />
                    </Pressable>
                  ) : null}

                  {showManualInput && !generatedToken ? (
                    <View style={styles.manualKeyBlock}>
                      <TextInput
                        value={manualToken}
                        onChangeText={setManualToken}
                        placeholder="Paste existing X-Ingest-Token…"
                        placeholderTextColor={COLORS.inkMuted}
                        secureTextEntry
                        autoCapitalize="none"
                        autoCorrect={false}
                        style={styles.tokenInput}
                        accessibilityLabel="Existing X-Ingest-Token"
                      />
                      {nativeShortcut.supported &&
                      mode === "supabase" &&
                      manualToken.trim().length > 0 ? (
                        <Pressable
                          disabled={savingKeychain}
                          onPress={() => {
                            setSavingKeychain(true);
                            setRotateError(null);
                            void saveWalletShortcutCredentials({
                              webhookUrl,
                              token: manualToken.trim(),
                              memberName,
                            })
                              .then((st) => {
                                setNativeShortcut(st);
                                void Haptics.notificationAsync(
                                  Haptics.NotificationFeedbackType.Success,
                                ).catch(() => undefined);
                              })
                              .catch((err) => {
                                setRotateError(
                                  err instanceof Error
                                    ? err.message
                                    : "Could not save token to Keychain.",
                                );
                              })
                              .finally(() => setSavingKeychain(false));
                          }}
                          style={[
                            styles.copyTokenBtn,
                            savingKeychain && styles.btnDisabled,
                          ]}
                          accessibilityRole="button"
                          accessibilityLabel="Save existing token to iPhone Keychain for native Shortcut action"
                        >
                          <Ionicons
                            name="lock-closed-outline"
                            size={15}
                            color={COLORS.white}
                          />
                          <Text style={styles.copyTokenBtnText}>
                            {savingKeychain
                              ? "Saving to Keychain…"
                              : "Save to Keychain for 1-Action Shortcut"}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : null}
                </View>

                <View style={styles.card}>
                  <Pressable
                    onPress={() => setShowWebhookEndpoint((v) => !v)}
                    style={styles.expandToggle}
                    accessibilityRole="button"
                    accessibilityState={{
                      expanded:
                        showWebhookEndpoint || !nativeShortcut.supported,
                    }}
                  >
                    <Text style={styles.cardTitle}>Manual webhook URL</Text>
                    <Ionicons
                      name={
                        showWebhookEndpoint || !nativeShortcut.supported
                          ? "chevron-up"
                          : "chevron-down"
                      }
                      size={17}
                      color={COLORS.inkSubtle}
                    />
                  </Pressable>
                  {showWebhookEndpoint || !nativeShortcut.supported ? (
                    <>
                      <Text style={styles.cardSub}>
                        Only needed if you set up a manual web-request Shortcut
                        instead of the built-in action.
                      </Text>
                      <Pressable
                        onPress={() => void copyText("url", webhookUrl)}
                        style={styles.copyBox}
                        accessibilityRole="button"
                        accessibilityLabel="Copy Apple Pay webhook URL"
                      >
                        <View style={styles.copyHeadRow}>
                          <Text
                            style={[
                              styles.copyLabel,
                              copiedKey === "url" && styles.copyLabelDone,
                            ]}
                          >
                            {copiedKey === "url"
                              ? "Copied Webhook URL"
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
                                ? COLORS.success
                                : COLORS.primaryText
                            }
                          />
                        </View>
                        <Text style={styles.mono} numberOfLines={2}>
                          {webhookUrl}
                        </Text>
                      </Pressable>
                    </>
                  ) : null}
                </View>
              </>
            ) : null}

            {/* STEP 2: APPLE SHORTCUTS + NOTIFICATION BANNER CHECKLIST */}
            {step === 2 ? (() => {
              const sharedIcloudUrl = getSharedShortcutIcloudUrl();
              const aiPrompt = buildShortcutAiPrompt({
                webhookUrl,
                token: activeToken,
                includeToken: includeTokenInPrompt,
              });
              const webhookExpanded =
                showWebhookFallback || !nativeShortcut.supported;
              return (
              <>
                {/* EASIEST: BUILT-IN NATIVE APPINTENT ACTION (ZERO URL, TOKEN, OR JSON) */}
                <View style={styles.card}>
                  <View style={styles.cardTitleRow}>
                    <Text style={styles.cardTitle}>
                      Built-In Shortcut Action
                    </Text>
                    <View
                      style={[
                        styles.tagPill,
                        nativeShortcut.configured && styles.tagPillOk,
                      ]}
                    >
                      <Text
                        style={[
                          styles.tagPillText,
                          nativeShortcut.configured && styles.tagPillTextOk,
                        ]}
                      >
                        {nativeShortcut.configured
                          ? `Keychain ${nativeShortcut.tokenHint}`
                          : nativeShortcut.supported
                            ? "No JSON needed"
                            : "v1.5.0+ IPA"}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.cardSub}>
                    Uses Budget App&apos;s native{" "}
                    <Text style={styles.bold}>Log Apple Pay Tap</Text> action —{" "}
                    <Text style={styles.bold}>
                      no URL, no token, no headers, and no JSON
                    </Text>{" "}
                    to type in Shortcuts.
                  </Text>

                  <View style={styles.recipeRow}>
                    <View style={styles.recipeBadge}>
                      <Text style={styles.recipeNum}>1</Text>
                    </View>
                    <Text style={styles.recipeText}>
                      Tap <Text style={styles.bold}>Automation → +</Text> →{" "}
                      <Text style={styles.bold}>Transaction</Text> (or{" "}
                      <Text style={styles.bold}>Wallet</Text>) → select your
                      cards → <Text style={styles.bold}>Run Immediately</Text> →{" "}
                      <Text style={styles.bold}>New Blank Automation</Text>.
                    </Text>
                  </View>

                  <View style={styles.recipeRow}>
                    <View style={styles.recipeBadge}>
                      <Text style={styles.recipeNum}>2</Text>
                    </View>
                    <Text style={styles.recipeText}>
                      Search <Text style={styles.bold}>Budget App</Text> and add{" "}
                      <Text style={styles.bold}>Log Apple Pay Tap</Text>.
                    </Text>
                  </View>

                  <View style={styles.recipeRow}>
                    <View style={styles.recipeBadge}>
                      <Text style={styles.recipeNum}>3</Text>
                    </View>
                    <Text style={styles.recipeText}>
                      Tap <Text style={styles.bold}>Amount</Text> →{" "}
                      <Text style={styles.codeInline}>
                        Shortcut Input → Amount
                      </Text>
                      , tap <Text style={styles.bold}>Merchant</Text> →{" "}
                      <Text style={styles.codeInline}>
                        Shortcut Input → Merchant
                      </Text>{" "}
                      (optional: expand for Card &amp; Name fallback). Tap{" "}
                      <Text style={styles.bold}>Done</Text>.
                    </Text>
                  </View>

                  <Text style={styles.playTipText}>
                    Skip the Play button inside Shortcuts — it has no payment
                    attached until you tap a real terminal. You can run a safe
                    test on Step 3 instead.
                  </Text>

                  {nativeShortcut.supported && !nativeShortcut.configured ? (
                    <Pressable
                      onPress={() => goToStep(1)}
                      style={styles.infoNoteBox}
                      accessibilityRole="button"
                      accessibilityLabel="Go back to Step 1 to generate your personal key"
                    >
                      <Ionicons
                        name="key-outline"
                        size={15}
                        color={COLORS.info}
                      />
                      <Text style={styles.infoNoteText}>
                        Tap here to generate your personal key on Step 1 so
                        background taps save automatically.
                      </Text>
                    </Pressable>
                  ) : null}

                  <SpringPressable
                    onPress={() => void handleOpenShortcutsApp()}
                    scaleTo={0.97}
                    haptic="light"
                    contentStyle={styles.obsidianActionBtn}
                    accessibilityRole="button"
                    accessibilityLabel="Open Apple Shortcuts app"
                  >
                    <Ionicons
                      name="open-outline"
                      size={17}
                      color={COLORS.obsidianInk}
                    />
                    <Text style={styles.obsidianActionBtnText}>
                      Open Apple Shortcuts
                    </Text>
                  </SpringPressable>

                  {sharedIcloudUrl ? (
                    <SpringPressable
                      onPress={() =>
                        void Linking.openURL(sharedIcloudUrl).catch(
                          () => undefined,
                        )
                      }
                      scaleTo={0.97}
                      haptic="light"
                      contentStyle={styles.copyTokenBtn}
                      accessibilityRole="button"
                      accessibilityLabel="Install ready-made Apple Shortcut from iCloud"
                    >
                      <Ionicons
                        name="download-outline"
                        size={17}
                        color={COLORS.white}
                      />
                      <Text style={styles.copyTokenBtnText}>
                        Install Ready-Made Shortcut (1 Tap)
                      </Text>
                    </SpringPressable>
                  ) : null}

                  {shortcutNotice ? (
                    <View style={styles.infoNoteBox}>
                      <Ionicons
                        name="information-circle-outline"
                        size={15}
                        color={COLORS.info}
                      />
                      <Text style={styles.infoNoteText}>{shortcutNotice}</Text>
                    </View>
                  ) : null}
                </View>

                {/* ALTERNATIVE: MANUAL WEBHOOK / AI PROMPT (WORKS EVEN IF APP EXPIRES) */}
                <View style={styles.card}>
                  <Pressable
                    onPress={() => setShowWebhookFallback((v) => !v)}
                    style={styles.expandToggle}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: webhookExpanded }}
                  >
                    <Text style={styles.cardTitle}>
                      Alternative: Webhook / AI Prompt
                    </Text>
                    <Ionicons
                      name={webhookExpanded ? "chevron-up" : "chevron-down"}
                      size={17}
                      color={COLORS.inkMuted}
                    />
                  </Pressable>
                  <Text style={styles.cardSub}>
                    Uses Apple&apos;s built-in{" "}
                    <Text style={styles.bold}>Get Contents of URL</Text> (2 JSON
                    fields, no Format Date) — works on older IPAs and keeps
                    logging even if a sideloaded app expires.
                  </Text>

                  {webhookExpanded ? (
                    <>
                      {/* Quick-copy chip bar for fast iPhone app-switching */}
                      <View style={styles.quickCopyRow}>
                        <Pressable
                          onPress={() => void copyText("q-url", webhookUrl)}
                          style={[
                            styles.quickChip,
                            copiedKey === "q-url" && styles.quickChipDone,
                          ]}
                          accessibilityRole="button"
                        >
                          <Ionicons
                            name={
                              copiedKey === "q-url"
                                ? "checkmark"
                                : "link-outline"
                            }
                            size={13}
                            color={
                              copiedKey === "q-url"
                                ? COLORS.success
                                : COLORS.primaryText
                            }
                          />
                          <Text
                            style={[
                              styles.quickChipText,
                              copiedKey === "q-url" && styles.quickChipTextDone,
                            ]}
                          >
                            {copiedKey === "q-url" ? "URL copied" : "Copy URL"}
                          </Text>
                        </Pressable>

                        {activeToken.length > 0 ? (
                          <Pressable
                            onPress={() => void copyText("q-tok", activeToken)}
                            style={[
                              styles.quickChip,
                              copiedKey === "q-tok" && styles.quickChipDone,
                            ]}
                            accessibilityRole="button"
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
                                ? "Token copied"
                                : "Copy Token"}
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
                              copiedKey === "q-hdr" && styles.quickChipTextDone,
                            ]}
                          >
                            {copiedKey === "q-hdr"
                              ? "Header copied"
                              : "X-Ingest-Token"}
                          </Text>
                        </Pressable>

                        <Pressable
                          onPress={() => void copyText("q-merch", "merchant")}
                          style={[
                            styles.quickChip,
                            copiedKey === "q-merch" && styles.quickChipDone,
                          ]}
                          accessibilityRole="button"
                        >
                          <Text
                            style={[
                              styles.quickChipText,
                              copiedKey === "q-merch" &&
                                styles.quickChipTextDone,
                            ]}
                          >
                            {copiedKey === "q-merch"
                              ? "merchant ✓"
                              : "merchant"}
                          </Text>
                        </Pressable>

                        <Pressable
                          onPress={() => void copyText("q-amt", "amount")}
                          style={[
                            styles.quickChip,
                            copiedKey === "q-amt" && styles.quickChipDone,
                          ]}
                          accessibilityRole="button"
                        >
                          <Text
                            style={[
                              styles.quickChipText,
                              copiedKey === "q-amt" && styles.quickChipTextDone,
                            ]}
                          >
                            {copiedKey === "q-amt" ? "amount ✓" : "amount"}
                          </Text>
                        </Pressable>
                      </View>

                      {activeToken.length > 0 ? (
                        <Pressable
                          onPress={() => setIncludeTokenInPrompt((v) => !v)}
                          style={styles.promptCheckRow}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: includeTokenInPrompt }}
                        >
                          <Ionicons
                            name={
                              includeTokenInPrompt
                                ? "checkbox"
                                : "square-outline"
                            }
                            size={18}
                            color={
                              includeTokenInPrompt
                                ? COLORS.primaryText
                                : COLORS.inkMuted
                            }
                          />
                          <Text style={styles.promptCheckText}>
                            Include my token in copied prompt (only for
                            on-device Apple Shortcuts; leave off for external
                            chatbots)
                          </Text>
                        </Pressable>
                      ) : null}

                      <View style={styles.tokenActionsRow}>
                        <SpringPressable
                          onPress={() => void copyText("ai-prompt", aiPrompt)}
                          scaleTo={0.96}
                          haptic="selection"
                          style={styles.flexOne}
                          contentStyle={styles.copyTokenBtn}
                          accessibilityRole="button"
                          accessibilityLabel="Copy AI prompt for Apple Shortcuts"
                        >
                          <Ionicons
                            name={
                              copiedKey === "ai-prompt"
                                ? "checkmark"
                                : "sparkles-outline"
                            }
                            size={15}
                            color={COLORS.white}
                          />
                          <Text style={styles.copyTokenBtnText}>
                            {copiedKey === "ai-prompt"
                              ? "Copied Prompt"
                              : "Copy Shortcut Prompt"}
                          </Text>
                        </SpringPressable>

                        <Pressable
                          onPress={() => setShowPromptPreview((v) => !v)}
                          style={styles.rotateAgainBtn}
                          accessibilityRole="button"
                        >
                          <Text style={styles.rotateAgainText}>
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

                      <Pressable
                        onPress={() =>
                          void copyText("json", SHORTCUT_JSON_TEMPLATE)
                        }
                        style={styles.copyBox}
                        accessibilityRole="button"
                        accessibilityLabel="Copy minimal JSON payload reference"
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
                              : "POST JSON · 2 required fields (card_label optional)"}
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
                                ? COLORS.success
                                : COLORS.primaryText
                            }
                          />
                        </View>
                        <Text style={styles.mono}>
                          {SHORTCUT_JSON_TEMPLATE}
                        </Text>
                      </Pressable>
                    </>
                  ) : null}
                </View>

                {/* Notifications & instant sort alert tip */}
                <View style={styles.card}>
                  <View style={styles.cardTitleRow}>
                    <View
                      style={[
                        styles.benefitIcon,
                        { backgroundColor: COLORS.primarySoft },
                      ]}
                    >
                      <Ionicons
                        name="notifications-outline"
                        size={16}
                        color={COLORS.primaryText}
                      />
                    </View>
                    <Text style={styles.cardTitle}>
                      Tap notifications &amp; quick sort
                    </Text>
                  </View>
                  <Text style={styles.cardSub}>
                    Leave <Text style={styles.bold}>Notify When Run</Text> on
                    inside your automation for an instant iOS banner after every
                    tap — or turn it off for silent background tracking.
                  </Text>
                  <Pressable
                    onPress={() => void copyText("scheme", APP_DEEP_LINK_URL)}
                    style={styles.schemeRow}
                    accessibilityRole="button"
                    accessibilityLabel="Copy budgetapp deep link URL"
                  >
                    <View style={styles.flexOne}>
                      <Text style={styles.schemeTitle}>
                        Optional: auto-open Budget App after tap
                      </Text>
                      <Text style={styles.schemeSub}>
                        Add action &ldquo;Open URLs&rdquo; →{" "}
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
              </>
              );
            })() : null}

            {/* STEP 3: LIVE VERIFICATION & TEST TAP */}
            {step === 3 ? (
              <>
                <View style={styles.card}>
                  <View style={styles.verifyHeader}>
                    <View
                      style={[
                        styles.verifyIcon,
                        hasNewTap || connection.verifiedLive
                          ? styles.verifyIconOk
                          : styles.verifyIconWait,
                      ]}
                    >
                      <Ionicons
                        name={
                          hasNewTap || connection.verifiedLive
                            ? "checkmark-circle"
                            : "radio-outline"
                        }
                        size={26}
                        color={
                          hasNewTap || connection.verifiedLive
                            ? COLORS.success
                            : COLORS.primaryText
                        }
                      />
                    </View>
                    <View style={styles.flexOne}>
                      <Text style={styles.cardTitle}>
                        {hasNewTap
                          ? "Apple Wallet connected!"
                          : connection.verifiedLive
                            ? "Connection active"
                            : "Test without spending money"}
                      </Text>
                      <Text style={styles.cardSub}>
                        {hasNewTap
                          ? "Your test transaction landed in your sorting deck."
                          : mode === "demo"
                            ? "Send a synthetic demo tap to preview the exact swipe-to-sort flow."
                            : "Send a throwaway $0.01 test event to confirm everything works end-to-end, or check after your next real Apple Pay tap."}
                      </Text>
                    </View>
                  </View>

                  {mode === "supabase" && activeToken.length === 0 ? (
                    <View style={styles.tokenPromptBlock}>
                      <Text style={styles.tokenPromptLabel}>
                        Paste your X-Ingest-Token (or generate one in Step 1) to
                        fire a test event from here:
                      </Text>
                      <TextInput
                        value={manualToken}
                        onChangeText={setManualToken}
                        placeholder="bg_…"
                        placeholderTextColor={COLORS.inkMuted}
                        secureTextEntry
                        autoCapitalize="none"
                        autoCorrect={false}
                        style={styles.tokenInput}
                        accessibilityLabel="X-Ingest-Token for test tap"
                      />
                    </View>
                  ) : null}

                  <SpringPressable
                    onPress={() => void handleSendTestTap()}
                    disabled={
                      testing ||
                      (mode === "supabase" && activeToken.length === 0)
                    }
                    scaleTo={0.97}
                    haptic="light"
                    contentStyle={[
                      styles.primaryBtn,
                      (testing ||
                        (mode === "supabase" && activeToken.length === 0)) &&
                        styles.btnDisabled,
                    ]}
                    accessibilityRole="button"
                  >
                    {testing ? (
                      <ActivityIndicator size="small" color={COLORS.white} />
                    ) : (
                      <Ionicons
                        name="paper-plane-outline"
                        size={17}
                        color={COLORS.white}
                      />
                    )}
                    <Text style={styles.primaryBtnText}>
                      {testing
                        ? "Sending test tap…"
                        : mode === "demo"
                          ? "Send Demo Test Tap"
                          : "Send $0.01 Test Tap"}
                    </Text>
                  </SpringPressable>

                  <Pressable
                    onPress={() => void handleCheckIncoming()}
                    disabled={checkingIncoming}
                    style={styles.secondaryBtn}
                    accessibilityRole="button"
                  >
                    {checkingIncoming ? (
                      <ActivityIndicator size="small" color={COLORS.primary} />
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
                        : "Check for incoming Shortcut tap"}
                    </Text>
                  </Pressable>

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
                            ? COLORS.success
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
              </>
            ) : null}
          </ScrollView>

          {/* Pinned iOS action footer so the primary CTA is always reachable without scrolling */}
          <View style={styles.stickyFooter}>
            <View style={styles.stickyFooterInner}>
              {step === 0 ? (
                <>
                  <SpringPressable
                    onPress={() => goToStep(1)}
                    scaleTo={0.97}
                    haptic="light"
                    contentStyle={styles.primaryBtn}
                    accessibilityRole="button"
                    accessibilityLabel={
                      connection.verifiedLive
                        ? "Manage or test Apple Wallet connection"
                        : "Start setting up Apple Wallet tracking"
                    }
                  >
                    <Text style={styles.primaryBtnText}>
                      {connection.verifiedLive
                        ? "Manage or Test Connection"
                        : "Connect Apple Wallet"}
                    </Text>
                    <Ionicons
                      name="arrow-forward"
                      size={17}
                      color={COLORS.white}
                    />
                  </SpringPressable>
                  <Pressable
                    onPress={() => void onClose("dismissed")}
                    style={styles.secondaryLinkBtn}
                    accessibilityRole="button"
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
                  scaleTo={0.97}
                  haptic="light"
                  contentStyle={styles.primaryBtn}
                  accessibilityRole="button"
                >
                  <Text style={styles.primaryBtnText}>
                    Continue to Apple Shortcuts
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
                  scaleTo={0.97}
                  haptic="light"
                  contentStyle={styles.primaryBtn}
                  accessibilityRole="button"
                >
                  <Text style={styles.primaryBtnText}>
                    Next: Verify Connection
                  </Text>
                  <Ionicons
                    name="arrow-forward"
                    size={17}
                    color={COLORS.white}
                  />
                </SpringPressable>
              ) : null}

              {step === 3 ? (
                <>
                  {hasNewTap ? (
                    <SpringPressable
                      onPress={() => {
                        void onClose("completed");
                        onOpenSortingDeck();
                      }}
                      scaleTo={0.97}
                      haptic="light"
                      contentStyle={styles.obsidianActionBtn}
                      accessibilityRole="button"
                    >
                      <Ionicons
                        name="layers-outline"
                        size={17}
                        color={COLORS.obsidianInk}
                      />
                      <Text style={styles.obsidianActionBtnText}>
                        Open Sorting Deck
                      </Text>
                    </SpringPressable>
                  ) : null}
                  <Pressable
                    onPress={() => void onClose("completed")}
                    style={styles.finishBtn}
                    accessibilityRole="button"
                  >
                    <Text style={styles.finishBtnText}>
                      {hasNewTap
                        ? "Back to Dashboard"
                        : "I've set up Shortcuts — Finish"}
                    </Text>
                  </Pressable>
                </>
              ) : null}
            </View>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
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
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.lg,
    paddingVertical: 10,
    backgroundColor: COLORS.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.divider,
    minHeight: 54,
  },
  headerBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    minWidth: 74,
    minHeight: 44,
  },
  headerBtnRight: {
    justifyContent: "flex-end",
  },
  headerBtnText: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  headerCenter: {
    flex: 1,
    alignItems: "center",
  },
  headerTitle: {
    fontSize: 16.5,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.2,
    fontVariant: ["tabular-nums"],
  },
  stepperBar: {
    backgroundColor: COLORS.surface,
    paddingHorizontal: SPACING.lg,
    paddingTop: 6,
    paddingBottom: 10,
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.divider,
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
    backgroundColor: COLORS.success,
  },
  stepNumText: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
  stepNumTextActive: {
    color: COLORS.white,
  },
  stepTabLabel: {
    fontSize: 12.5,
    fontWeight: "600",
    color: COLORS.inkMuted,
  },
  stepTabLabelActive: {
    color: COLORS.primaryText,
    fontWeight: "700",
  },
  content: {
    padding: SPACING.lg,
    gap: SPACING.md,
    paddingBottom: 24,
    maxWidth: 560,
    width: "100%",
    alignSelf: "center",
  },
  stickyFooter: {
    backgroundColor: COLORS.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.divider,
    paddingHorizontal: SPACING.lg,
    paddingTop: 12,
    paddingBottom: Platform.OS === "ios" ? 12 : 14,
  },
  stickyFooterInner: {
    gap: 6,
    maxWidth: 560,
    width: "100%",
    alignSelf: "center",
  },
  // Obsidian hero invite slab
  obsidianShadowWrap: {
    borderRadius: RADIUS.hero,
    ...SHADOWS.obsidian,
  },
  obsidianCard: {
    backgroundColor: COLORS.obsidian,
    borderRadius: RADIUS.hero,
    borderWidth: 1,
    borderColor: COLORS.obsidianRim,
    borderTopColor: COLORS.obsidianRimTop,
    overflow: "hidden",
  },
  obsidianBody: {
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 18,
    gap: 10,
  },
  obsidianTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  obsidianIconWell: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: COLORS.obsidianPillTrack,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.obsidianRimTop,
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
    backgroundColor: COLORS.obsidianSuccessSoft,
  },
  statusPillReady: {
    backgroundColor: COLORS.obsidianInfoSoft,
  },
  statusPillIdle: {
    backgroundColor: COLORS.obsidianPillTrack,
  },
  statusPillText: {
    fontSize: 11.5,
    fontWeight: "600",
    color: COLORS.obsidianInkSecondary,
    fontVariant: ["tabular-nums"],
  },
  statusPillTextLive: {
    color: COLORS.obsidianSuccess,
  },
  heroTitle: {
    fontSize: 27,
    lineHeight: 32,
    fontWeight: "700",
    color: COLORS.obsidianInk,
    letterSpacing: -0.7,
    marginTop: 4,
  },
  heroSub: {
    fontSize: 14.5,
    lineHeight: 20,
    color: COLORS.obsidianInkMuted,
  },
  obsidianDeck: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.obsidianRaised,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.obsidianDivider,
  },
  deckItem: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
  },
  deckDivider: {
    width: StyleSheet.hairlineWidth,
    height: 18,
    backgroundColor: COLORS.obsidianDivider,
  },
  deckLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.obsidianInkSecondary,
  },
  // Standard inset cards
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    padding: SPACING.lg,
    gap: 11,
    ...SHADOWS.card,
  },
  cardTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
  },
  cardTitle: {
    fontSize: 16.5,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.25,
    flex: 1,
  },
  cardSub: {
    fontSize: 13.5,
    lineHeight: 19,
    color: COLORS.inkSecondary,
  },
  tagPill: {
    backgroundColor: COLORS.border,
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
    marginTop: 2,
  },
  benefitRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
  },
  benefitIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    marginTop: 1,
  },
  benefitCopy: {
    flex: 1,
    gap: 2,
  },
  benefitTitle: {
    fontSize: 14.5,
    fontWeight: "600",
    color: COLORS.inkPrimary,
  },
  benefitSub: {
    fontSize: 12.5,
    lineHeight: 18,
    color: COLORS.inkMuted,
  },
  insetDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
    marginLeft: 44,
  },
  infoNoteBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    backgroundColor: COLORS.infoSoft,
    borderWidth: 1,
    borderColor: COLORS.primaryBorder,
    borderRadius: RADIUS.md,
    padding: 12,
  },
  infoNoteText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    color: COLORS.info,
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
    fontSize: 12.5,
    lineHeight: 18,
    color: COLORS.success,
    fontWeight: "600",
  },
  errBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: COLORS.dangerBorder,
    borderRadius: RADIUS.md,
    padding: 12,
  },
  errText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    color: COLORS.danger,
    fontWeight: "600",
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
    ...SHADOWS.pill,
  },
  primaryBtnText: {
    fontSize: 15.5,
    fontWeight: "600",
    color: COLORS.white,
    letterSpacing: -0.15,
  },
  obsidianActionBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: COLORS.primary,
    minHeight: 48,
    borderRadius: RADIUS.md + 2,
    paddingHorizontal: 18,
  },
  obsidianActionBtnText: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.white,
  },
  playTipText: {
    fontSize: 12.5,
    lineHeight: 18,
    color: COLORS.inkMuted,
    paddingLeft: 32,
  },
  secondaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    backgroundColor: COLORS.primarySoft,
    borderWidth: 1,
    borderColor: COLORS.primaryBorder,
    minHeight: 46,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  finishBtn: {
    minHeight: 46,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  finishBtnText: {
    fontSize: 14.5,
    fontWeight: "600",
    color: COLORS.inkPrimary,
  },
  secondaryLinkBtn: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryLinkText: {
    fontSize: 13.5,
    fontWeight: "500",
    color: COLORS.inkMuted,
  },
  btnDisabled: {
    opacity: 0.52,
  },
  copyBox: {
    backgroundColor: COLORS.bg,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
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
    fontSize: 12,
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
  tokenRevealBox: {
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.primaryBorder,
    borderRadius: RADIUS.md,
    padding: 13,
    gap: 10,
  },
  tokenTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  tokenStatusText: {
    fontSize: 12.5,
    fontWeight: "700",
    color: COLORS.success,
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
  copyTokenBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: COLORS.primary,
    minHeight: 44,
    borderRadius: RADIUS.sm + 1,
    paddingHorizontal: 14,
  },
  copyTokenBtnText: {
    fontSize: 13.5,
    fontWeight: "600",
    color: COLORS.white,
  },
  rotateAgainBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: RADIUS.sm + 1,
    backgroundColor: COLORS.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  rotateAgainText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  tokenFootnote: {
    fontSize: 11.5,
    lineHeight: 16,
    color: COLORS.inkMuted,
  },
  expandToggle: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    minHeight: 44,
  },
  expandToggleText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  tokenInput: {
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 11,
    minHeight: 46,
    fontSize: 16,
    color: COLORS.ink,
  },
  quickCopyRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 2,
  },
  quickChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: COLORS.primarySoft,
    borderWidth: 1,
    borderColor: COLORS.primaryBorder,
    paddingHorizontal: 12,
    minHeight: 44,
    borderRadius: RADIUS.pill,
  },
  quickChipDone: {
    backgroundColor: COLORS.successSoft,
    borderColor: COLORS.successSoft,
  },
  quickChipText: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  quickChipTextDone: {
    color: COLORS.success,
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
    backgroundColor: COLORS.obsidian,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
    flexShrink: 0,
  },
  recipeNum: {
    fontSize: 11.5,
    fontWeight: "700",
    color: COLORS.obsidianInk,
    fontVariant: ["tabular-nums"],
  },
  recipeText: {
    flex: 1,
    fontSize: 13.5,
    lineHeight: 19.5,
    color: COLORS.inkPrimary,
  },
  bold: {
    fontWeight: "700",
    color: COLORS.ink,
  },
  codeInline: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.inkPrimary,
    backgroundColor: COLORS.surfaceSubtle,
    fontFamily: Platform.select({
      ios: "Menlo",
      android: "monospace",
      default: "monospace",
    }),
  },
  schemeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: COLORS.bg,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 50,
  },
  schemeTitle: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkPrimary,
  },
  schemeSub: {
    fontSize: 12,
    color: COLORS.inkMuted,
    marginTop: 1,
  },
  schemeCopyText: {
    fontSize: 13,
    fontWeight: "700",
    color: COLORS.primaryText,
  },
  verifyHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
  },
  verifyIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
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
  tokenPromptBlock: {
    gap: 6,
  },
  tokenPromptLabel: {
    fontSize: 12.5,
    color: COLORS.inkSecondary,
    lineHeight: 17,
  },
  promptCheckRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    paddingVertical: 4,
  },
  promptCheckText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 16.5,
    color: COLORS.inkSecondary,
  },
  manualKeyBlock: {
    gap: SPACING.sm,
  },
  tagPillOk: {
    backgroundColor: COLORS.successSoft,
  },
  tagPillTextOk: {
    color: COLORS.success,
  },
});
