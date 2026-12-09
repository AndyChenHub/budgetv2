import { Ionicons } from "@expo/vector-icons";
import {
  formatCents,
  type BudgetScope,
  type BudgetTransaction,
  type CategoryStyle,
} from "@budget-app/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  Easing,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  getCategoryVisual,
  suggestCategoryForMerchant,
} from "../lib/categories";
import {
  formatMerchantDisplayName,
  formatRecentTransactionTimestamp,
} from "../lib/transactions";
import { TOGETHER_ACCENT } from "../lib/summary";
import { COLORS, RADIUS, SHADOWS, SPACING } from "../theme";
import { AnimatedBar, useReducedMotion } from "./Motion";

interface TriageDeckScreenProps {
  isDemo: boolean;
  /** Pending inbox transactions already sorted newest-first. */
  pendingItems: ReadonlyArray<BudgetTransaction>;
  categories: ReadonlyArray<string>;
  categoryStyles?: Record<string, CategoryStyle>;
  currencyCode: string;
  todayIso: string;
  classifiedThisSession: number;
  classifiedTotalCents: number;
  queuedCount?: number;
  syncingQueue?: boolean;
  onApprove: (
    tx: BudgetTransaction,
    category: string,
    budgetScope: BudgetScope,
    signedAmountCents: number,
  ) => Promise<void>;
  onDismiss: (tx: BudgetTransaction) => Promise<void>;
  onEditDetails: (
    tx: BudgetTransaction,
    draftScope?: BudgetScope,
    signedAmountCents?: number,
  ) => void;
  onProceedToHome: () => void;
  onSimulateTap?: (() => Promise<void>) | null;
}

interface ExitingCardState {
  tx: BudgetTransaction;
  category: string;
  kind: "approve" | "ignore";
  label: string;
  startX: number;
  startY: number;
}

const SWIPE_THRESHOLD = 88;
const FLY_OUT_MS = 185;
const USE_NATIVE_CARD_DRIVER = Platform.OS !== "web";

/**
 * Full-screen sequential transaction card deck presented on launch whenever
 * pending inbox items are waiting to be categorized (ordered newest-first).
 *
 * - Tap any of the 8 category chips to classify and advance in one tap.
 * - Swipe right (or tap checkmark) to log under the suggested category.
 * - Swipe left (or tap close) to dismiss/ignore the pending tap.
 * - Tap edit to adjust amount, merchant, date, or refund flag.
 */
export function TriageDeckScreen({
  isDemo,
  pendingItems,
  categories,
  categoryStyles,
  currencyCode,
  todayIso,
  classifiedThisSession,
  classifiedTotalCents,
  queuedCount = 0,
  syncingQueue = false,
  onApprove,
  onDismiss,
  onEditDetails,
  onProceedToHome,
  onSimulateTap,
}: TriageDeckScreenProps) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const screenW = Math.min(windowWidth || 390, 440);
  const compactHeight = windowHeight > 0 && windowHeight < 720;

  const reduceMotion = useReducedMotion();
  const [exitingCard, setExitingCard] = useState<ExitingCardState | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedScope, setSelectedScope] = useState<BudgetScope>("personal");
  const [isCreditDraft, setIsCreditDraft] = useState(false);
  const [simulating, setSimulating] = useState(false);

  const pan = useRef(new Animated.ValueXY()).current;
  const panOffsetRef = useRef({ x: 0, y: 0 });
  const exitAnim = useRef(new Animated.Value(0)).current;
  const exitSeqRef = useRef(0);
  const committedIdsRef = useRef<Set<string>>(new Set());
  const simulatingRef = useRef(false);
  const topCard = pendingItems[0] ?? null;
  const secondCard = pendingItems[1] ?? null;
  const thirdCard = pendingItems[2] ?? null;

  const suggestedCategory = useMemo(
    () =>
      topCard
        ? suggestCategoryForMerchant(topCard.description, categories)
        : (categories[0] ?? "UNCATEGORISED"),
    [topCard, categories],
  );
  const suggestedVis = getCategoryVisual(suggestedCategory, categoryStyles);
  const secondVis = useMemo(
    () =>
      secondCard
        ? getCategoryVisual(
            suggestCategoryForMerchant(secondCard.description, categories),
            categoryStyles,
          )
        : null,
    [secondCard, categories, categoryStyles],
  );

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pan.stopAnimation();
      exitAnim.stopAnimation();
    };
  }, [pan, exitAnim]);

  useEffect(() => {
    const activeIds = new Set(pendingItems.map((item) => item.id));
    for (const id of committedIdsRef.current) {
      if (!activeIds.has(id)) {
        committedIdsRef.current.delete(id);
      }
    }
  }, [pendingItems]);

  useEffect(() => {
    pan.setValue({ x: 0, y: 0 });
    panOffsetRef.current = { x: 0, y: 0 };
    setSelectedScope("personal");
    setIsCreditDraft((topCard?.amountCents ?? 0) < 0);
    setErrorMsg(null);
  }, [topCard?.id, topCard?.amountCents, pan]);

  const totalSessionDeck = Math.max(
    1,
    classifiedThisSession + pendingItems.length,
  );
  const currentCardNumber = topCard
    ? classifiedThisSession + 1
    : totalSessionDeck;
  const targetProgress = topCard
    ? Math.min(1, currentCardNumber / totalSessionDeck)
    : 1;

  const handleSimulatePress = useCallback(() => {
    if (!onSimulateTap || simulatingRef.current) return;
    simulatingRef.current = true;
    setSimulating(true);
    void onSimulateTap().finally(() => {
      simulatingRef.current = false;
      if (mountedRef.current) setSimulating(false);
    });
  }, [onSimulateTap]);

  const topCardRef = useRef(topCard);
  topCardRef.current = topCard;
  const dragCardIdRef = useRef<string | null>(null);
  const suggestedRef = useRef(suggestedCategory);
  suggestedRef.current = suggestedCategory;
  const screenWRef = useRef(screenW);
  screenWRef.current = screenW;
  const reduceMotionRef = useRef(reduceMotion);
  reduceMotionRef.current = reduceMotion;
  const selectedScopeRef = useRef<BudgetScope>(selectedScope);
  selectedScopeRef.current = selectedScope;
  const isCreditDraftRef = useRef<boolean>(isCreditDraft);
  isCreditDraftRef.current = isCreditDraft;

  const launchExitOverlay = useCallback(
    (
      tx: BudgetTransaction,
      category: string,
      kind: "approve" | "ignore",
      label: string,
      startX: number,
      startY: number,
    ) => {
      if (reduceMotionRef.current) {
        setExitingCard(null);
        return;
      }
      const seq = ++exitSeqRef.current;
      exitAnim.stopAnimation();
      exitAnim.setValue(0);
      setExitingCard({ tx, category, kind, label, startX, startY });
      Animated.timing(exitAnim, {
        toValue: 1,
        duration: FLY_OUT_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: USE_NATIVE_CARD_DRIVER,
      }).start(({ finished }) => {
        if (finished && mountedRef.current && exitSeqRef.current === seq) {
          setExitingCard(null);
        }
      });
    },
    [exitAnim],
  );

  const flyAndApprove = useCallback(
    (category: string) => {
      const tx = topCardRef.current;
      if (!tx || committedIdsRef.current.has(tx.id)) return;
      committedIdsRef.current.add(tx.id);
      const vis = getCategoryVisual(category);
      const chosenScope = selectedScopeRef.current;
      const absCents = Math.abs(tx.amountCents);
      const signedCents = isCreditDraftRef.current ? -absCents : absCents;
      const exitLabel =
        chosenScope === "together" ? `${vis.shortLabel} · Shared` : vis.shortLabel;
      const { x: startX, y: startY } = panOffsetRef.current;
      pan.stopAnimation();
      pan.setValue({ x: 0, y: 0 });
      panOffsetRef.current = { x: 0, y: 0 };
      setErrorMsg(null);
      launchExitOverlay(
        { ...tx, amountCents: signedCents, budgetScope: chosenScope },
        category,
        "approve",
        exitLabel,
        startX,
        startY,
      );

      void Promise.resolve()
        .then(() => onApprove(tx, category, chosenScope, signedCents))
        .catch((err) => {
          committedIdsRef.current.delete(tx.id);
          if (!mountedRef.current) return;
          setExitingCard((cur) => (cur?.tx.id === tx.id ? null : cur));
          setErrorMsg(
            err instanceof Error
              ? err.message
              : "Could not categorize transaction. Try again.",
          );
        });
    },
    [launchExitOverlay, onApprove, pan],
  );

  const flyAndDismiss = useCallback(() => {
    const tx = topCardRef.current;
    if (!tx || committedIdsRef.current.has(tx.id)) return;
    committedIdsRef.current.add(tx.id);
    const { x: startX, y: startY } = panOffsetRef.current;
    pan.stopAnimation();
    pan.setValue({ x: 0, y: 0 });
    panOffsetRef.current = { x: 0, y: 0 };
    setErrorMsg(null);
    launchExitOverlay(
      tx,
      suggestedRef.current,
      "ignore",
      "Ignored",
      startX,
      startY,
    );

    void Promise.resolve()
      .then(() => onDismiss(tx))
      .catch((err) => {
        committedIdsRef.current.delete(tx.id);
        if (!mountedRef.current) return;
        setExitingCard((cur) => (cur?.tx.id === tx.id ? null : cur));
        setErrorMsg(
          err instanceof Error
            ? err.message
            : "Could not ignore transaction. Try again.",
        );
      });
  }, [launchExitOverlay, onDismiss, pan]);

  const flyAndApproveRef = useRef(flyAndApprove);
  flyAndApproveRef.current = flyAndApprove;
  const flyAndDismissRef = useRef(flyAndDismiss);
  flyAndDismissRef.current = flyAndDismiss;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) =>
          topCardRef.current !== null &&
          !committedIdsRef.current.has(topCardRef.current.id) &&
          Math.abs(g.dx) > 10 &&
          Math.abs(g.dx) > Math.abs(g.dy),
        onPanResponderGrant: () => {
          dragCardIdRef.current = topCardRef.current?.id ?? null;
        },
        onPanResponderMove: (_, g) => {
          const nextY = g.dy * 0.2;
          panOffsetRef.current = { x: g.dx, y: nextY };
          pan.setValue({ x: g.dx, y: nextY });
        },
        onPanResponderRelease: (_, g) => {
          const sameCard =
            dragCardIdRef.current !== null &&
            topCardRef.current?.id === dragCardIdRef.current;
          dragCardIdRef.current = null;
          if (!sameCard) {
            pan.setValue({ x: 0, y: 0 });
            panOffsetRef.current = { x: 0, y: 0 };
            return;
          }
          if (g.dx > SWIPE_THRESHOLD) {
            flyAndApproveRef.current(suggestedRef.current);
          } else if (g.dx < -SWIPE_THRESHOLD) {
            flyAndDismissRef.current();
          } else if (reduceMotionRef.current) {
            pan.setValue({ x: 0, y: 0 });
            panOffsetRef.current = { x: 0, y: 0 };
          } else {
            panOffsetRef.current = { x: 0, y: 0 };
            Animated.spring(pan, {
              toValue: { x: 0, y: 0 },
              friction: 7,
              tension: 92,
              useNativeDriver: USE_NATIVE_CARD_DRIVER,
            }).start();
          }
        },
        onPanResponderTerminate: () => {
          dragCardIdRef.current = null;
          panOffsetRef.current = { x: 0, y: 0 };
          if (reduceMotionRef.current) {
            pan.setValue({ x: 0, y: 0 });
          } else {
            Animated.spring(pan, {
              toValue: { x: 0, y: 0 },
              friction: 7,
              tension: 92,
              useNativeDriver: USE_NATIVE_CARD_DRIVER,
            }).start();
          }
        },
      }),
    [pan],
  );

  const rotate = pan.x.interpolate({
    inputRange: [-screenW, 0, screenW],
    outputRange: ["-11deg", "0deg", "11deg"],
    extrapolate: "clamp",
  });
  const rightStampOpacity = pan.x.interpolate({
    inputRange: [24, SWIPE_THRESHOLD],
    outputRange: [0, 1],
    extrapolate: "clamp",
  });
  const leftStampOpacity = pan.x.interpolate({
    inputRange: [-SWIPE_THRESHOLD, -24],
    outputRange: [1, 0],
    extrapolate: "clamp",
  });
  // Scale horizontally only so vertical translateY produces a clean, honest 14pt peek below frontCard.
  const nextCardScaleX = pan.x.interpolate({
    inputRange: [-screenW * 0.65, 0, screenW * 0.65],
    outputRange: [1, 0.935, 1],
    extrapolate: "clamp",
  });
  const nextCardTranslateY = pan.x.interpolate({
    inputRange: [-screenW * 0.65, 0, screenW * 0.65],
    outputRange: [0, 14, 0],
    extrapolate: "clamp",
  });
  const nextCardOpacity = pan.x.interpolate({
    inputRange: [-screenW * 0.65, 0, screenW * 0.65],
    outputRange: [1, 0.82, 1],
    extrapolate: "clamp",
  });

  // Chunk categories into explicit 4-column rows padded so the last row never stretches.
  const categoryRows = useMemo(() => {
    const rows: Array<Array<string | null>> = [];
    for (let i = 0; i < categories.length; i += 4) {
      const slice: Array<string | null> = categories.slice(i, i + 4);
      while (slice.length < 4) slice.push(null);
      rows.push(slice);
    }
    return rows;
  }, [categories]);

  // Completion confirmation once the final pending card finishes.
  if (!topCard) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.container}>
          <View style={styles.topSection}>
            <View style={styles.topBar}>
              <View style={styles.titleCluster}>
                <Text style={styles.title}>All sorted</Text>
                {isDemo ? (
                  <View style={styles.demoTag}>
                    <Text style={styles.demoTagText}>Demo</Text>
                  </View>
                ) : null}
                {queuedCount > 0 ? (
                  <View style={styles.queuePill}>
                    <Ionicons
                      name={syncingQueue ? "sync-outline" : "cloud-offline-outline"}
                      size={11}
                      color={COLORS.info}
                    />
                    <Text style={styles.queuePillText}>
                      {syncingQueue
                        ? `Syncing ${queuedCount}`
                        : `${queuedCount} queued`}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Pressable
                onPress={onProceedToHome}
                style={({ pressed }) => [
                  styles.skipBtn,
                  pressed && styles.pressedFade,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Done and open Home"
              >
                <Text style={styles.skipText}>Done</Text>
              </Pressable>
            </View>
            <View
              accessibilityRole="progressbar"
              accessibilityLabel="Sorting progress"
              accessibilityValue={{ min: 0, max: 1, now: 1 }}
            >
              <AnimatedBar
                progress={1}
                height={4}
                borderRadius={RADIUS.pill}
                trackColor={COLORS.border}
                fillColor={COLORS.tint}
                durationMs={210}
              />
            </View>
          </View>

          <View style={styles.doneWrap}>
            <View style={styles.doneCard}>
              <View style={styles.doneIconCircle}>
                <Ionicons name="checkmark" size={28} color={COLORS.white} />
              </View>
              <Text style={styles.doneTitle}>All caught up</Text>
              <Text style={styles.doneBody}>
                {classifiedThisSession > 0
                  ? `${classifiedThisSession} transaction${classifiedThisSession === 1 ? "" : "s"} (${formatCents(classifiedTotalCents, currencyCode)}) categorized and saved.`
                  : "No pending transactions waiting to sort."}
              </Text>

              <Pressable
                onPress={onProceedToHome}
                style={({ pressed }) => [
                  styles.donePrimaryBtn,
                  pressed && styles.pressedFade,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Continue to budgeting dashboard"
              >
                <Text style={styles.donePrimaryText}>Open Home</Text>
              </Pressable>

              {onSimulateTap ? (
                <Pressable
                  onPress={handleSimulatePress}
                  disabled={simulating}
                  style={({ pressed }) => [
                    styles.doneSecondaryBtn,
                    (pressed || simulating) && styles.pressedFade,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Simulate another Apple Pay transaction"
                >
                  <Text style={styles.doneSecondaryText}>
                    {simulating ? "Adding demo tap…" : "Simulate another tap"}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  const isRefund = isCreditDraft;
  const formattedAmt = isRefund
    ? `+${formatCents(Math.abs(topCard.amountCents), currencyCode)}`
    : formatCents(Math.abs(topCard.amountCents), currencyCode);
  const metaTime = formatRecentTransactionTimestamp(topCard, todayIso);
  const sourceLabel = topCard.cardLabel?.trim() || "Apple Pay";
  const secondMetaTime = secondCard
    ? formatRecentTransactionTimestamp(secondCard, todayIso)
    : "";

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.container}>
        {/* Top-grouped header, progress rail, and transaction card stack */}
        <View style={styles.upperGroup}>
          <View style={styles.topSection}>
          <View style={styles.topBar}>
            <View style={styles.titleCluster}>
              <Text style={styles.title} numberOfLines={1}>
                Sort ({currentCardNumber} of {totalSessionDeck})
              </Text>
              {isDemo ? (
                <View style={styles.demoTag}>
                  <Text style={styles.demoTagText}>Demo</Text>
                </View>
              ) : null}
              {queuedCount > 0 ? (
                <View style={styles.queuePill}>
                  <Ionicons
                    name={syncingQueue ? "sync-outline" : "cloud-offline-outline"}
                    size={11}
                    color={COLORS.info}
                  />
                  <Text style={styles.queuePillText}>
                    {syncingQueue
                      ? `Syncing ${queuedCount}`
                      : `${queuedCount} queued`}
                  </Text>
                </View>
              ) : null}
            </View>

            <Pressable
              onPress={onProceedToHome}
              style={({ pressed }) => [
                styles.skipBtn,
                pressed && styles.pressedFade,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Skip sorting and open Home"
            >
              <Text style={styles.skipText}>Skip</Text>
            </Pressable>
          </View>

          <View
            accessibilityRole="progressbar"
            accessibilityLabel="Sorting progress"
            aria-valuemin={0}
            aria-valuemax={totalSessionDeck}
            aria-valuenow={currentCardNumber}
            accessibilityValue={{
              min: 0,
              max: totalSessionDeck,
              now: currentCardNumber,
            }}
          >
            <AnimatedBar
              progress={targetProgress}
              height={4}
              borderRadius={RADIUS.pill}
              trackColor={COLORS.border}
              fillColor={COLORS.tint}
              durationMs={210}
            />
          </View>
        </View>

        {/* Centered Transaction Card Stack (newest first) */}
        <View
          style={[
            styles.cardStage,
            compactHeight && styles.cardStageCompact,
          ]}
        >
          {thirdCard ? (
            <View
              pointerEvents="none"
              style={[styles.cardBase, styles.backCardThird]}
            />
          ) : null}

          {secondCard && secondVis ? (
            <Animated.View
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={[
                styles.cardBase,
                styles.backCardSecond,
                {
                  opacity: nextCardOpacity,
                  transform: [
                    { translateY: nextCardTranslateY },
                    { scaleX: nextCardScaleX },
                  ],
                },
              ]}
            >
              <View
                style={[styles.iconCircle, { backgroundColor: secondVis.bg }]}
              >
                <Ionicons
                  name={secondVis.icon}
                  size={24}
                  color={secondVis.color}
                />
              </View>
              <Text style={styles.backAmount} numberOfLines={1}>
                {secondCard.amountCents < 0
                  ? `+${formatCents(Math.abs(secondCard.amountCents), currencyCode)}`
                  : formatCents(secondCard.amountCents, currencyCode)}
              </Text>
              <Text style={styles.backMerchant} numberOfLines={1}>
                {formatMerchantDisplayName(secondCard.description)}
              </Text>
              <Text style={styles.metaText} numberOfLines={1}>
                {secondCard.cardLabel?.trim() || "Apple Pay"} · {secondMetaTime}
              </Text>
            </Animated.View>
          ) : null}

          <Animated.View
            {...panResponder.panHandlers}
            style={[
              styles.cardBase,
              styles.frontCard,
              {
                transform: [
                  { translateX: pan.x },
                  { translateY: pan.y },
                  { rotate: reduceMotion ? "0deg" : rotate },
                ],
              },
            ]}
          >
            {/* Dynamic gesture confirmation stamps (visible only during drag/exit) */}
            <Animated.View
              pointerEvents="none"
              style={[
                styles.stamp,
                styles.stampApprove,
                {
                  opacity: rightStampOpacity,
                },
              ]}
            >
              <Text style={styles.stampApproveText}>
                {selectedScope === "together"
                  ? `${suggestedVis.shortLabel} · Shared`
                  : suggestedVis.shortLabel}
              </Text>
            </Animated.View>

            <Animated.View
              pointerEvents="none"
              style={[
                styles.stamp,
                styles.stampIgnore,
                {
                  opacity: leftStampOpacity,
                },
              ]}
            >
              <Text style={styles.stampIgnoreText}>Ignore</Text>
            </Animated.View>

            <View
              style={[
                styles.iconCircle,
                { backgroundColor: suggestedVis.bg },
              ]}
            >
              <Ionicons
                name={suggestedVis.icon}
                size={24}
                color={suggestedVis.color}
              />
            </View>

            <Text
              style={[
                styles.amount,
                formattedAmt.length > 8 && styles.amountLong,
                isRefund && styles.refundText,
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.65}
            >
              {formattedAmt}
            </Text>

            <Text style={styles.merchant} numberOfLines={2}>
              {formatMerchantDisplayName(topCard.description)}
            </Text>

            <Text style={styles.metaText} numberOfLines={1}>
              {sourceLabel} · {metaTime}
              {selectedScope === "together" ? " · Together" : ""}
              {isRefund ? " · Credit" : ""}
            </Text>
          </Animated.View>

          {/* Non-blocking native fly-out overlay so the next card is interactive at 0ms */}
          {exitingCard ? (() => {
            const exitIsRefund = exitingCard.tx.amountCents < 0;
            const exitAmt = exitIsRefund
              ? `+${formatCents(Math.abs(exitingCard.tx.amountCents), currencyCode)}`
              : formatCents(exitingCard.tx.amountCents, currencyCode);
            const exitVis = getCategoryVisual(exitingCard.category);
            const dir = exitingCard.kind === "approve" ? 1 : -1;
            const targetX = dir * screenW * 1.25;
            const exitTranslateX = exitAnim.interpolate({
              inputRange: [0, 1],
              outputRange: [exitingCard.startX, targetX],
            });
            const exitTranslateY = exitAnim.interpolate({
              inputRange: [0, 1],
              outputRange: [exitingCard.startY, 22],
            });
            const exitRotate = exitAnim.interpolate({
              inputRange: [0, 1],
              outputRange: [
                `${Math.max(-11, Math.min(11, (exitingCard.startX / screenW) * 11)).toFixed(2)}deg`,
                dir > 0 ? "11deg" : "-11deg",
              ],
            });
            const exitOpacity = exitAnim.interpolate({
              inputRange: [0, 0.72, 1],
              outputRange: [1, 0.92, 0],
            });
            return (
              <Animated.View
                key={`exit-${exitingCard.tx.id}`}
                pointerEvents="none"
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={[
                  styles.cardBase,
                  styles.frontCard,
                  styles.exitingCard,
                  {
                    opacity: exitOpacity,
                    transform: [
                      { translateX: exitTranslateX },
                      { translateY: exitTranslateY },
                      { rotate: exitRotate },
                    ],
                  },
                ]}
              >
                <View
                  style={[
                    styles.stamp,
                    exitingCard.kind === "approve"
                      ? styles.stampApprove
                      : styles.stampIgnore,
                  ]}
                >
                  <Text
                    style={
                      exitingCard.kind === "approve"
                        ? styles.stampApproveText
                        : styles.stampIgnoreText
                    }
                  >
                    {exitingCard.label}
                  </Text>
                </View>
                <View
                  style={[styles.iconCircle, { backgroundColor: exitVis.bg }]}
                >
                  <Ionicons name={exitVis.icon} size={24} color={exitVis.color} />
                </View>
                <Text
                  style={[
                    styles.amount,
                    exitAmt.length > 8 && styles.amountLong,
                    exitIsRefund && styles.refundText,
                  ]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.65}
                >
                  {exitAmt}
                </Text>
                <Text style={styles.merchant} numberOfLines={2}>
                  {formatMerchantDisplayName(exitingCard.tx.description)}
                </Text>
              </Animated.View>
            );
          })() : null}
        </View>
        </View>

        {/* Bottom 1-Tap Category Matrix & Action Dock */}
        <View style={styles.bottomSection}>
          {errorMsg ? (
            <View style={styles.errorBanner} accessibilityRole="alert">
              <Ionicons
                name="alert-circle"
                size={16}
                color={COLORS.danger}
              />
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          ) : null}

          <View style={styles.triageTogglesRow}>
            <View
              style={styles.miniSegment}
              accessibilityRole="radiogroup"
              accessibilityLabel="Budget bucket"
            >
              <Pressable
                onPress={() => setSelectedScope("personal")}
                hitSlop={{ top: 7, bottom: 7 }}
                style={[
                  styles.miniSegBtn,
                  selectedScope === "personal" && styles.miniSegBtnActive,
                ]}
                accessibilityRole="radio"
                accessibilityLabel="Personal budget"
                accessibilityState={{ checked: selectedScope === "personal" }}
              >
                <Text
                  style={[
                    styles.miniSegText,
                    selectedScope === "personal" && styles.miniSegTextActive,
                  ]}
                >
                  Personal
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setSelectedScope("together")}
                hitSlop={{ top: 7, bottom: 7 }}
                style={[
                  styles.miniSegBtn,
                  selectedScope === "together" && styles.miniSegBtnTogether,
                ]}
                accessibilityRole="radio"
                accessibilityLabel="Together shared budget"
                accessibilityState={{ checked: selectedScope === "together" }}
              >
                <Text
                  style={[
                    styles.miniSegText,
                    selectedScope === "together" && styles.miniSegTextTogether,
                  ]}
                >
                  Together
                </Text>
              </Pressable>
            </View>

            <View
              style={styles.miniSegment}
              accessibilityRole="radiogroup"
              accessibilityLabel="Transaction type"
            >
              <Pressable
                onPress={() => setIsCreditDraft(false)}
                hitSlop={{ top: 7, bottom: 7 }}
                style={[
                  styles.miniSegBtn,
                  !isCreditDraft && styles.miniSegBtnActive,
                ]}
                accessibilityRole="radio"
                accessibilityLabel="Expense"
                accessibilityState={{ checked: !isCreditDraft }}
              >
                <Text
                  style={[
                    styles.miniSegText,
                    !isCreditDraft && styles.miniSegTextActive,
                  ]}
                >
                  Expense
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setIsCreditDraft(true)}
                hitSlop={{ top: 7, bottom: 7 }}
                style={[
                  styles.miniSegBtn,
                  isCreditDraft && styles.miniSegBtnCredit,
                ]}
                accessibilityRole="radio"
                accessibilityLabel="Credit or refund"
                accessibilityState={{ checked: isCreditDraft }}
              >
                <Text
                  style={[
                    styles.miniSegText,
                    isCreditDraft && styles.miniSegTextCredit,
                  ]}
                >
                  Credit
                </Text>
              </Pressable>
            </View>
          </View>

          <ScrollView
            style={[
              styles.gridScroll,
              categories.length > 8 && {
                maxHeight: compactHeight ? 152 : 172,
              },
            ]}
            scrollEnabled={categories.length > 8}
            showsVerticalScrollIndicator={categories.length > 8}
            contentContainerStyle={styles.grid}
          >
            {categoryRows.map((row, rowIdx) => (
              <View key={rowIdx} style={styles.gridRow}>
                {row.map((cat, colIdx) => {
                  if (cat === null) {
                    return (
                      <View
                        key={`spacer-${rowIdx}-${colIdx}`}
                        style={styles.chipSpacer}
                      />
                    );
                  }
                  const vis = getCategoryVisual(cat);
                  const isSuggested = cat === suggestedCategory;
                  return (
                    <Pressable
                      key={cat}
                      onPress={() => flyAndApprove(cat)}
                      style={({ pressed }) => [
                        styles.chip,
                        isSuggested && styles.chipActive,
                        pressed &&
                          (isSuggested
                            ? styles.chipActivePressed
                            : styles.chipPressed),
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel={`Categorize as ${vis.label}${isSuggested ? ", suggested" : ""}`}
                      accessibilityState={{
                        selected: isSuggested,
                      }}
                    >
                      <Ionicons
                        name={vis.icon}
                        size={17}
                        color={isSuggested ? COLORS.white : vis.color}
                      />
                      <Text
                        style={[
                          styles.chipLabel,
                          isSuggested && styles.chipLabelActive,
                        ]}
                        numberOfLines={1}
                      >
                        {vis.shortLabel}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </ScrollView>

          <View style={styles.dock}>
            <Pressable
              onPress={flyAndDismiss}
              style={({ pressed }) => [
                styles.dockBtn,
                pressed && styles.dockBtnPressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Ignore pending transaction"
            >
              <Ionicons name="close" size={23} color={COLORS.inkMuted} />
            </Pressable>

            <Pressable
              onPress={() => {
                const abs = Math.abs(topCard.amountCents);
                const signed = isCreditDraft ? -abs : abs;
                onEditDetails(topCard, selectedScope, signed);
              }}
              style={({ pressed }) => [
                styles.dockBtn,
                pressed && styles.dockBtnPressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Edit transaction details"
            >
              <Ionicons
                name="create-outline"
                size={21}
                color={COLORS.inkMuted}
              />
            </Pressable>

            <Pressable
              onPress={() => flyAndApprove(suggestedCategory)}
              style={({ pressed }) => [
                styles.dockBtn,
                styles.dockApprove,
                pressed && styles.dockApprovePressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`Approve as ${suggestedVis.label}`}
            >
              <Ionicons name="checkmark" size={25} color={COLORS.white} />
            </Pressable>
          </View>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  container: {
    flex: 1,
    paddingHorizontal: 18,
    paddingTop: SPACING.sm,
    paddingBottom: 24,
    maxWidth: 440,
    width: "100%",
    alignSelf: "center",
    justifyContent: "space-between",
  },
  upperGroup: {
    flex: 1,
    justifyContent: "flex-start",
  },
  topSection: {
    gap: 12,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 44,
  },
  titleCluster: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexShrink: 1,
  },
  title: {
    fontSize: 20,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.4,
    fontVariant: ["tabular-nums"],
    flexShrink: 1,
  },
  demoTag: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.border,
  },
  demoTagText: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  queuePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.infoSoft,
  },
  queuePillText: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.info,
    fontVariant: ["tabular-nums"],
  },
  skipBtn: {
    minWidth: 48,
    minHeight: 44,
    alignItems: "flex-end",
    justifyContent: "center",
    paddingLeft: 8,
  },
  skipText: {
    fontSize: 16,
    fontWeight: "500",
    color: COLORS.primaryText,
  },
  cardStage: {
    flex: 1,
    minHeight: 200,
    maxHeight: 356,
    marginTop: 20,
    marginBottom: 14,
    position: "relative",
    justifyContent: "center",
  },
  cardStageCompact: {
    maxHeight: 276,
    marginTop: 12,
    marginBottom: 10,
  },
  cardBase: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 28,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.card,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 26,
    paddingVertical: 24,
    gap: 10,
  },
  backCardThird: {
    left: 22,
    right: 22,
    top: 26,
    bottom: 2,
    backgroundColor: COLORS.cardDeckBackBg,
    borderWidth: 1,
    borderColor: COLORS.cardDeckBackBorder,
  },
  backCardSecond: {
    left: 0,
    right: 0,
    top: 0,
    bottom: 28,
    backgroundColor: COLORS.cardDeckMidBg,
    borderWidth: 1,
    borderColor: COLORS.cardDeckMidBorder,
  },
  frontCard: {
    ...SHADOWS.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.cardHairline,
  },
  exitingCard: {
    zIndex: 10,
    elevation: 10,
  },
  iconCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  amount: {
    fontSize: 46,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -1.5,
    fontVariant: ["tabular-nums"],
    textAlign: "center",
  },
  amountLong: {
    fontSize: 38,
    letterSpacing: -1.1,
  },
  refundText: {
    color: COLORS.success,
  },
  merchant: {
    fontSize: 21,
    fontWeight: "600",
    color: COLORS.inkPrimary,
    letterSpacing: -0.35,
    textAlign: "center",
    lineHeight: 26,
  },
  metaText: {
    fontSize: 13.5,
    fontWeight: "400",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
    textAlign: "center",
    marginTop: 2,
  },
  backAmount: {
    fontSize: 42,
    fontWeight: "700",
    color: COLORS.inkMuted,
    letterSpacing: -1.2,
    fontVariant: ["tabular-nums"],
  },
  backMerchant: {
    fontSize: 19,
    fontWeight: "600",
    color: COLORS.inkMuted,
  },
  stamp: {
    position: "absolute",
    top: 18,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
    borderWidth: 1.5,
  },
  stampApprove: {
    left: 18,
    borderColor: COLORS.primary,
    backgroundColor: COLORS.primarySoft,
  },
  stampApproveText: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.primaryText,
  },
  stampIgnore: {
    right: 18,
    borderColor: COLORS.danger,
    backgroundColor: COLORS.dangerSoft,
  },
  stampIgnoreText: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.danger,
  },
  bottomSection: {
    gap: 12,
  },
  triageTogglesRow: {
    flexDirection: "row",
    gap: 8,
  },
  miniSegment: {
    flex: 1,
    flexDirection: "row",
    backgroundColor: COLORS.surfaceSubtle,
    borderRadius: RADIUS.pill,
    padding: 3,
    gap: 2,
  },
  miniSegBtn: {
    flex: 1,
    paddingVertical: 7,
    paddingHorizontal: 6,
    borderRadius: RADIUS.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  miniSegBtnActive: {
    backgroundColor: COLORS.surface,
    ...SHADOWS.pill,
  },
  miniSegBtnTogether: {
    backgroundColor: TOGETHER_ACCENT.softBg,
  },
  miniSegBtnCredit: {
    backgroundColor: COLORS.successSoft,
  },
  miniSegText: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.inkMuted,
  },
  miniSegTextActive: {
    color: COLORS.ink,
    fontWeight: "700",
  },
  miniSegTextTogether: {
    color: TOGETHER_ACCENT.color,
    fontWeight: "700",
  },
  miniSegTextCredit: {
    color: COLORS.success,
    fontWeight: "700",
  },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: COLORS.dangerBorder,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    fontWeight: "500",
    color: COLORS.danger,
  },
  gridScroll: {
    marginHorizontal: -4,
  },
  grid: {
    gap: 8,
    paddingHorizontal: 4,
    paddingVertical: 3,
  },
  gridRow: {
    flexDirection: "row",
    gap: 8,
  },
  chipSpacer: {
    flex: 1,
  },
  chip: {
    flex: 1,
    minHeight: 62,
    borderRadius: RADIUS.chip,
    backgroundColor: COLORS.surface,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
    paddingVertical: 9,
    gap: 5,
    ...SHADOWS.pill,
  },
  chipPressed: {
    backgroundColor: COLORS.surfaceSubtle,
  },
  chipActive: {
    backgroundColor: COLORS.primary,
  },
  chipActivePressed: {
    opacity: 0.88,
  },
  chipLabel: {
    fontSize: 11.5,
    fontWeight: "600",
    color: COLORS.inkPrimary,
    textAlign: "center",
  },
  chipLabelActive: {
    color: COLORS.white,
  },
  dock: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 20,
    paddingTop: 2,
  },
  dockBtn: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: COLORS.surface,
    alignItems: "center",
    justifyContent: "center",
    ...SHADOWS.dock,
  },
  dockBtnPressed: {
    backgroundColor: COLORS.surfaceSubtle,
    transform: [{ scale: 0.95 }],
  },
  dockApprove: {
    backgroundColor: COLORS.primary,
  },
  dockApprovePressed: {
    opacity: 0.88,
    transform: [{ scale: 0.95 }],
  },
  pressedFade: {
    opacity: 0.65,
  },
  doneWrap: {
    flex: 1,
    justifyContent: "center",
  },
  doneCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.card,
    paddingHorizontal: 26,
    paddingVertical: 34,
    alignItems: "center",
    gap: 12,
    ...SHADOWS.card,
  },
  doneIconCircle: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: COLORS.tint,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  doneTitle: {
    fontSize: 22,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.4,
  },
  doneBody: {
    fontSize: 15,
    color: COLORS.inkMuted,
    textAlign: "center",
    lineHeight: 21,
    maxWidth: 300,
    marginBottom: 8,
    fontVariant: ["tabular-nums"],
  },
  donePrimaryBtn: {
    width: "100%",
    minHeight: 50,
    borderRadius: RADIUS.chip,
    backgroundColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  donePrimaryText: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.white,
  },
  doneSecondaryBtn: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  doneSecondaryText: {
    fontSize: 14,
    fontWeight: "500",
    color: COLORS.primaryText,
  },
});
