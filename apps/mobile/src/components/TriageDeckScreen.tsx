import { Ionicons } from "@expo/vector-icons";
import { formatCents, type BudgetTransaction } from "@budget-app/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  getCategoryVisual,
  suggestCategoryForMerchant,
} from "../lib/categories";
import { formatFriendlyDateLabel } from "../lib/transactions";
import {
  COLORS,
  RADIUS,
  SHADOWS,
  SPACING,
  splitFormattedCurrency,
} from "../theme";

interface TriageDeckScreenProps {
  memberName: string;
  memberColor: string;
  isDemo: boolean;
  pendingItems: ReadonlyArray<BudgetTransaction>;
  categories: ReadonlyArray<string>;
  currencyCode: string;
  todayIso: string;
  classifiedThisSession: number;
  classifiedTotalCents: number;
  onApprove: (tx: BudgetTransaction, category: string) => Promise<void>;
  onDismiss: (tx: BudgetTransaction) => Promise<void>;
  onEditDetails: (tx: BudgetTransaction) => void;
  onProceedToHome: () => void;
  onSimulateTap?: (() => Promise<void>) | null;
}

const SWIPE_THRESHOLD = 90;
const SCREEN_W = Math.min(Dimensions.get("window").width || 390, 480);

/**
 * Full-screen Tinder-style transaction card stack shown before the finance
 * dashboard whenever pending transactions are waiting to be classified.
 *
 * - Swipe right (or tap ✓): approves & syncs with the active/suggested category.
 * - Swipe left (or tap ✕): ignores/dismisses the pending transaction.
 * - Tap any of the 8 category chips: flies the card right and classifies in 1 tap.
 * - Tap ✎: opens full edit sheet (amount, description, date, refund flag).
 */
export function TriageDeckScreen({
  memberName,
  memberColor,
  isDemo,
  pendingItems,
  categories,
  currencyCode,
  todayIso,
  classifiedThisSession,
  classifiedTotalCents,
  onApprove,
  onDismiss,
  onEditDetails,
  onProceedToHome,
  onSimulateTap,
}: TriageDeckScreenProps) {
  const [busy, setBusy] = useState(false);
  const [activeStamp, setActiveStamp] = useState<{
    kind: "approve" | "ignore";
    label: string;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const pan = useRef(new Animated.ValueXY()).current;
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
  const suggestedVis = getCategoryVisual(suggestedCategory);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pan.stopAnimation();
    };
  }, [pan]);

  // Reset card position whenever the top transaction changes.
  useEffect(() => {
    pan.setValue({ x: 0, y: 0 });
    setActiveStamp(null);
    setErrorMsg(null);
  }, [topCard?.id, pan]);

  const busyRef = useRef(busy);
  busyRef.current = busy;
  const topCardRef = useRef(topCard);
  topCardRef.current = topCard;
  const suggestedRef = useRef(suggestedCategory);
  suggestedRef.current = suggestedCategory;

  const flyAndApprove = useCallback(
    async (category: string) => {
      const tx = topCardRef.current;
      if (!tx || busyRef.current) return;
      const vis = getCategoryVisual(category);
      setBusy(true);
      setErrorMsg(null);
      setActiveStamp({ kind: "approve", label: vis.label });

      await new Promise<void>((resolve) => {
        Animated.timing(pan, {
          toValue: { x: SCREEN_W * 1.25, y: 24 },
          duration: 185,
          useNativeDriver: false,
        }).start(() => resolve());
      });

      if (!mountedRef.current) return;
      try {
        await onApprove(tx, category);
      } catch (err) {
        if (!mountedRef.current) return;
        if (topCardRef.current?.id === tx.id) {
          Animated.spring(pan, {
            toValue: { x: 0, y: 0 },
            useNativeDriver: false,
            friction: 7,
          }).start();
          setActiveStamp(null);
          setErrorMsg(
            err instanceof Error ? err.message : "Could not classify transaction.",
          );
        }
      } finally {
        if (mountedRef.current) {
          setBusy(false);
        }
      }
    },
    [onApprove, pan],
  );

  const flyAndDismiss = useCallback(async () => {
    const tx = topCardRef.current;
    if (!tx || busyRef.current) return;
    setBusy(true);
    setErrorMsg(null);
    setActiveStamp({ kind: "ignore", label: "Ignored" });

    await new Promise<void>((resolve) => {
      Animated.timing(pan, {
        toValue: { x: -SCREEN_W * 1.25, y: 24 },
        duration: 185,
        useNativeDriver: false,
      }).start(() => resolve());
    });

    if (!mountedRef.current) return;
    try {
      await onDismiss(tx);
    } catch (err) {
      if (!mountedRef.current) return;
      if (topCardRef.current?.id === tx.id) {
        Animated.spring(pan, {
          toValue: { x: 0, y: 0 },
          useNativeDriver: false,
          friction: 7,
        }).start();
        setActiveStamp(null);
        setErrorMsg(
          err instanceof Error ? err.message : "Could not ignore transaction.",
        );
      }
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  }, [onDismiss, pan]);

  const flyAndApproveRef = useRef(flyAndApprove);
  flyAndApproveRef.current = flyAndApprove;
  const flyAndDismissRef = useRef(flyAndDismiss);
  flyAndDismissRef.current = flyAndDismiss;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) =>
          !busyRef.current &&
          topCardRef.current !== null &&
          Math.abs(g.dx) > 10 &&
          Math.abs(g.dx) > Math.abs(g.dy),
        onPanResponderMove: (_, g) => {
          pan.setValue({ x: g.dx, y: g.dy * 0.25 });
        },
        onPanResponderRelease: (_, g) => {
          if (g.dx > SWIPE_THRESHOLD) {
            void flyAndApproveRef.current(suggestedRef.current);
          } else if (g.dx < -SWIPE_THRESHOLD) {
            void flyAndDismissRef.current();
          } else {
            Animated.spring(pan, {
              toValue: { x: 0, y: 0 },
              friction: 6,
              tension: 70,
              useNativeDriver: false,
            }).start();
          }
        },
        onPanResponderTerminate: () => {
          Animated.spring(pan, {
            toValue: { x: 0, y: 0 },
            friction: 6,
            useNativeDriver: false,
          }).start();
        },
      }),
    [pan],
  );

  const rotate = pan.x.interpolate({
    inputRange: [-SCREEN_W, 0, SCREEN_W],
    outputRange: ["-14deg", "0deg", "14deg"],
    extrapolate: "clamp",
  });
  const rightStampOpacity = pan.x.interpolate({
    inputRange: [20, SWIPE_THRESHOLD],
    outputRange: [0, 1],
    extrapolate: "clamp",
  });
  const leftStampOpacity = pan.x.interpolate({
    inputRange: [-SWIPE_THRESHOLD, -20],
    outputRange: [1, 0],
    extrapolate: "clamp",
  });
  const nextCardScale = pan.x.interpolate({
    inputRange: [-SCREEN_W * 0.7, 0, SCREEN_W * 0.7],
    outputRange: [1, 0.945, 1],
    extrapolate: "clamp",
  });
  const nextCardTranslateY = pan.x.interpolate({
    inputRange: [-SCREEN_W * 0.7, 0, SCREEN_W * 0.7],
    outputRange: [0, 15, 0],
    extrapolate: "clamp",
  });

  const totalSessionDeck = Math.max(
    1,
    classifiedThisSession + pendingItems.length,
  );
  const progressPct = Math.min(
    100,
    Math.round((classifiedThisSession / totalSessionDeck) * 100),
  );
  const initial = (memberName || "B").slice(0, 1).toUpperCase();

  // Completion celebration screen right after finishing the last pending card!
  if (!topCard) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.container}>
          <View style={styles.topBar}>
            <View style={styles.brandLeft}>
              <View style={[styles.avatar, { backgroundColor: memberColor }]}>
                <Text style={styles.avatarText}>{initial}</Text>
              </View>
              <View style={styles.headingInline}>
                <Text style={styles.heading}>All caught up</Text>
                {isDemo ? (
                  <View style={styles.demoTag}>
                    <Text style={styles.demoTagText}>Demo</Text>
                  </View>
                ) : null}
              </View>
            </View>
          </View>

          <View style={styles.doneCard}>
            <View style={styles.doneBadgeOuter}>
              <View style={styles.doneBadgeInner}>
                <Ionicons name="checkmark" size={32} color={COLORS.white} />
              </View>
            </View>
            <Text style={styles.doneTitle}>Deck cleared</Text>
            <Text style={styles.doneBody}>
              {classifiedThisSession > 0
                ? `${classifiedThisSession} transaction${classifiedThisSession === 1 ? "" : "s"} (${formatCents(classifiedTotalCents, currencyCode)}) logged and queued for Google Sheets.`
                : "No pending transactions waiting to sort."}
            </Text>

            <View style={styles.doneTrack}>
              <View style={[styles.doneFill, { width: "100%" }]} />
            </View>

            <Pressable
              onPress={onProceedToHome}
              style={({ pressed }) => [
                styles.proceedBtn,
                pressed && styles.pressedOpacity,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Continue to finance dashboard"
            >
              <Text style={styles.proceedBtnText}>Open dashboard</Text>
            </Pressable>

            {onSimulateTap ? (
              <Pressable
                onPress={() => void onSimulateTap()}
                style={styles.demoMoreBtn}
                accessibilityRole="button"
              >
                <Ionicons
                  name="add-circle-outline"
                  size={15}
                  color={COLORS.primary}
                />
                <Text style={styles.demoMoreText}>Simulate another card</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </SafeAreaView>
    );
  }

  const isRefund = topCard.amountCents < 0;
  const formattedAmt = isRefund
    ? `+${formatCents(Math.abs(topCard.amountCents), currencyCode)}`
    : formatCents(topCard.amountCents, currencyCode);
  const amtParts = splitFormattedCurrency(formattedAmt);
  const friendlyDate = formatFriendlyDateLabel(topCard.txDate, todayIso);
  const currentCardNumber = classifiedThisSession + 1;

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.container}>
        {/* Quiet single-line header */}
        <View style={styles.topBar}>
          <View style={styles.brandLeft}>
            <View style={[styles.avatar, { backgroundColor: memberColor }]}>
              <Text style={styles.avatarText}>{initial}</Text>
            </View>
            <View style={styles.headingInline}>
              <Text style={styles.heading}>Sort transactions</Text>
              {isDemo ? (
                <View style={styles.demoTag}>
                  <Text style={styles.demoTagText}>Demo</Text>
                </View>
              ) : null}
            </View>
          </View>

          <Pressable
            onPress={onProceedToHome}
            disabled={busy}
            hitSlop={8}
            style={({ pressed }) => [
              styles.skipBtn,
              busy && { opacity: 0.45 },
              pressed && styles.pressedOpacity,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Skip to home dashboard"
            accessibilityState={{ disabled: busy }}
          >
            <Text style={styles.skipText}>Dashboard</Text>
          </Pressable>
        </View>

        {/* Progress Track */}
        <View style={styles.progressBlock}>
          <View style={styles.progressMeta}>
            <Text style={styles.progressCount}>
              {currentCardNumber} of {totalSessionDeck}
            </Text>
            <Text style={styles.progressLeft}>
              {pendingItems.length} left
            </Text>
          </View>
          <View style={styles.progressTrack}>
            <View
              style={[
                styles.progressFill,
                { width: `${Math.max(progressPct, 10)}%` },
              ]}
            />
          </View>
        </View>

        {/* Layered Tinder Card Stack */}
        <View style={styles.deckArea}>
          {thirdCard ? (
            <View
              pointerEvents="none"
              style={[styles.cardBase, styles.backCardThird]}
            />
          ) : null}

          {secondCard ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.cardBase,
                styles.backCardSecond,
                {
                  transform: [
                    { scale: nextCardScale },
                    { translateY: nextCardTranslateY },
                  ],
                },
              ]}
            >
              <View style={styles.cardTopRow}>
                <View style={styles.sourcePill}>
                  <Text style={styles.sourcePillText} numberOfLines={1}>
                    {secondCard.cardLabel ?? "Apple Pay"}
                  </Text>
                </View>
                <Text style={styles.dateLabel}>
                  {formatFriendlyDateLabel(secondCard.txDate, todayIso)}
                </Text>
              </View>
              <Text style={styles.backPreviewAmount}>
                {formatCents(secondCard.amountCents, currencyCode)}
              </Text>
              <Text style={styles.backPreviewName} numberOfLines={1}>
                {secondCard.description}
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
                  { rotate },
                ],
              },
            ]}
          >
            {/* Dynamic swipe stamp overlays */}
            <Animated.View
              pointerEvents="none"
              style={[
                styles.stamp,
                styles.stampApprove,
                {
                  opacity:
                    activeStamp?.kind === "approve" ? 1 : rightStampOpacity,
                },
              ]}
            >
              <Text style={styles.stampApproveText}>
                {(activeStamp?.kind === "approve"
                  ? activeStamp.label
                  : suggestedVis.shortLabel
                ).toUpperCase()}
              </Text>
            </Animated.View>

            <Animated.View
              pointerEvents="none"
              style={[
                styles.stamp,
                styles.stampIgnore,
                {
                  opacity:
                    activeStamp?.kind === "ignore" ? 1 : leftStampOpacity,
                },
              ]}
            >
              <Text style={styles.stampIgnoreText}>IGNORE</Text>
            </Animated.View>

            <View style={styles.cardTopRow}>
              <View style={styles.sourcePill}>
                <Ionicons
                  name={
                    topCard.source === "apple_pay_shortcut"
                      ? "wallet-outline"
                      : "create-outline"
                  }
                  size={13}
                  color={COLORS.primary}
                />
                <Text style={styles.sourcePillText} numberOfLines={1}>
                  {topCard.cardLabel ?? "Apple Pay"}
                </Text>
              </View>
              <View style={styles.datePill}>
                <Text style={styles.dateLabel}>{friendlyDate}</Text>
              </View>
            </View>

            <View style={styles.cardCenter}>
              <View
                style={[styles.heroIconRing, { backgroundColor: suggestedVis.bg }]}
              >
                <Ionicons
                  name={suggestedVis.icon}
                  size={28}
                  color={suggestedVis.color}
                />
              </View>

              <Text style={[styles.cardAmount, isRefund && styles.refundText]}>
                {amtParts.whole}
                {amtParts.cents ? (
                  <Text
                    style={[
                      styles.cardAmountCents,
                      isRefund && styles.refundText,
                    ]}
                  >
                    {amtParts.cents}
                  </Text>
                ) : null}
              </Text>

              <Text style={styles.cardMerchant} numberOfLines={2}>
                {topCard.description}
              </Text>

              <View style={styles.suggestPill}>
                <View
                  style={[
                    styles.suggestDot,
                    { backgroundColor: suggestedVis.color },
                  ]}
                />
                <Text style={styles.suggestText}>
                  Suggested: {suggestedVis.label}
                </Text>
              </View>
            </View>

            <View style={styles.swipeHintRow}>
              <Text style={styles.hintLeft}>Ignore</Text>
              <Text style={styles.hintRight}>
                Log as {suggestedVis.shortLabel}
              </Text>
            </View>
          </Animated.View>
        </View>

        {errorMsg ? (
          <View style={styles.errorBanner} accessibilityRole="alert">
            <Ionicons name="alert-circle" size={15} color={COLORS.danger} />
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}

        {/* 1-Tap Category Chips (2x4 symmetric grid) */}
        <View style={styles.chipsSection}>
          <Text style={styles.chipsTitle}>Tap a category</Text>
          <View style={styles.grid}>
            {categories.map((cat) => {
              const vis = getCategoryVisual(cat);
              const isSuggested = cat === suggestedCategory;
              return (
                <Pressable
                  key={cat}
                  onPress={() => void flyAndApprove(cat)}
                  disabled={busy}
                  style={({ pressed }) => [
                    styles.catTile,
                    isSuggested && styles.catTileSuggested,
                    pressed && {
                      backgroundColor: vis.bg,
                      borderColor: vis.color,
                    },
                    busy && styles.dimmed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Classify as ${vis.label}`}
                >
                  <View
                    style={[styles.catIconWrap, { backgroundColor: vis.bg }]}
                  >
                    <Ionicons name={vis.icon} size={16} color={vis.color} />
                  </View>
                  <Text
                    style={[
                      styles.catLabel,
                      isSuggested && styles.catLabelSuggested,
                    ]}
                    numberOfLines={1}
                  >
                    {vis.shortLabel}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Tinder Action Dock */}
        <View style={styles.dock}>
          <Pressable
            onPress={() => void flyAndDismiss()}
            disabled={busy}
            style={({ pressed }) => [
              styles.dockBtn,
              styles.dockIgnore,
              pressed && styles.pressedScale,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Ignore pending transaction"
          >
            <Ionicons name="close" size={26} color={COLORS.coral} />
          </Pressable>

          <Pressable
            onPress={() => onEditDetails(topCard)}
            disabled={busy}
            style={({ pressed }) => [
              styles.dockBtn,
              styles.dockEdit,
              pressed && styles.pressedScale,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Edit transaction details"
          >
            <Ionicons
              name="create-outline"
              size={20}
              color={COLORS.inkSecondary}
            />
          </Pressable>

          <Pressable
            onPress={() => void flyAndApprove(suggestedCategory)}
            disabled={busy}
            style={({ pressed }) => [
              styles.dockBtn,
              styles.dockApprove,
              pressed && styles.pressedScale,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Approve as ${suggestedVis.label}`}
          >
            {busy ? (
              <ActivityIndicator size="small" color={COLORS.white} />
            ) : (
              <Ionicons name="checkmark" size={28} color={COLORS.white} />
            )}
          </Pressable>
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
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.lg,
    maxWidth: 480,
    width: "100%",
    alignSelf: "center",
    justifyContent: "space-between",
    gap: SPACING.md,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.md,
  },
  brandLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
    flex: 1,
  },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    color: COLORS.white,
    fontSize: 14,
    fontWeight: "600",
  },
  headingInline: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexShrink: 1,
  },
  heading: {
    fontSize: 20,
    fontWeight: "600",
    color: COLORS.ink,
    letterSpacing: -0.4,
  },
  demoTag: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceSubtle,
  },
  demoTagText: {
    fontSize: 10.5,
    fontWeight: "600",
    color: COLORS.inkMuted,
  },
  skipBtn: {
    paddingHorizontal: 6,
    paddingVertical: 6,
  },
  skipText: {
    fontSize: 13.5,
    fontWeight: "500",
    color: COLORS.inkMuted,
  },
  pressedBg: { backgroundColor: COLORS.surfaceSubtle },
  pressedOpacity: { opacity: 0.88 },
  pressedScale: { transform: [{ scale: 0.94 }] },
  dimmed: { opacity: 0.5 },
  progressBlock: {
    gap: 6,
  },
  progressMeta: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  progressCount: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.primary,
    fontVariant: ["tabular-nums"],
  },
  progressLeft: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  progressTrack: {
    height: 3.5,
    borderRadius: 2,
    backgroundColor: COLORS.surfaceSubtle,
    overflow: "hidden",
  },
  progressFill: {
    height: 3.5,
    borderRadius: 2,
    backgroundColor: COLORS.primary,
  },
  deckArea: {
    flex: 1,
    minHeight: 276,
    maxHeight: 356,
    position: "relative",
    alignItems: "center",
    justifyContent: "center",
    marginVertical: 2,
  },
  cardBase: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 30,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.hero,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.xl,
  },
  backCardThird: {
    backgroundColor: "#EAE5DC",
    borderColor: "#DDD6C9",
    transform: [{ scale: 0.89 }, { translateY: 31 }],
    opacity: 0.9,
  },
  backCardSecond: {
    backgroundColor: "#F5F2EB",
    borderColor: "#E0DAD0",
    justifyContent: "space-between",
    opacity: 1,
    ...SHADOWS.card,
  },
  backPreviewAmount: {
    fontSize: 28,
    fontWeight: "800",
    color: COLORS.inkSubtle,
    textAlign: "center",
    fontVariant: ["tabular-nums"],
  },
  backPreviewName: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.inkSubtle,
    textAlign: "center",
  },
  frontCard: {
    justifyContent: "space-between",
    ...SHADOWS.elevated,
  },
  stamp: {
    position: "absolute",
    top: 54,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
    borderWidth: 2.5,
    zIndex: 10,
  },
  stampApprove: {
    left: 20,
    borderColor: COLORS.primary,
    backgroundColor: COLORS.primarySoft,
    transform: [{ rotate: "-12deg" }],
  },
  stampApproveText: {
    fontSize: 13,
    fontWeight: "800",
    color: COLORS.primary,
    letterSpacing: 1,
  },
  stampIgnore: {
    right: 20,
    borderColor: COLORS.coral,
    backgroundColor: COLORS.coralSoft,
    transform: [{ rotate: "12deg" }],
  },
  stampIgnoreText: {
    fontSize: 13,
    fontWeight: "800",
    color: COLORS.coral,
    letterSpacing: 1,
  },
  cardTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  sourcePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: COLORS.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  sourcePillText: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.primaryText,
  },
  datePill: {
    backgroundColor: COLORS.surfaceSubtle,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  dateLabel: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  cardCenter: {
    alignItems: "center",
    gap: 8,
    paddingVertical: SPACING.sm,
  },
  heroIconRing: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 2,
  },
  cardAmount: {
    fontSize: 44,
    fontWeight: "600",
    color: COLORS.ink,
    letterSpacing: -1.5,
    fontVariant: ["tabular-nums"],
  },
  cardAmountCents: {
    fontSize: 27,
    fontWeight: "500",
    color: COLORS.inkMuted,
    letterSpacing: -0.6,
  },
  refundText: {
    color: COLORS.success,
  },
  cardMerchant: {
    fontSize: 17,
    fontWeight: "600",
    color: COLORS.ink,
    textAlign: "center",
    letterSpacing: -0.25,
    lineHeight: 22,
  },
  suggestPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: COLORS.surfaceSubtle,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    marginTop: 2,
  },
  suggestDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  suggestText: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.inkSecondary,
  },
  swipeHintRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.divider,
    paddingTop: 10,
  },
  hintItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  hintLeft: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.coralDark,
  },
  hintRight: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.primary,
  },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: COLORS.dangerSoft,
    paddingHorizontal: SPACING.md,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
  },
  errorText: {
    flex: 1,
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.danger,
  },
  chipsSection: {
    gap: 8,
  },
  chipsTitle: {
    fontSize: 12,
    fontWeight: "500",
    color: COLORS.inkMuted,
    textAlign: "center",
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 7,
  },
  catTile: {
    width: "23%",
    flexGrow: 1,
    minWidth: 62,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 8,
    paddingHorizontal: 4,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.divider,
    backgroundColor: COLORS.surface,
    gap: 4,
    minHeight: 60,
  },
  catTileSuggested: {
    borderColor: COLORS.primary,
    borderWidth: 1.5,
    backgroundColor: COLORS.primarySoft,
  },
  catIconWrap: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  catLabel: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.ink,
  },
  catLabelSuggested: {
    color: COLORS.primaryText,
    fontWeight: "800",
  },
  dock: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 24,
    paddingTop: 2,
    paddingBottom: 4,
  },
  dockBtn: {
    alignItems: "center",
    justifyContent: "center",
    ...SHADOWS.card,
  },
  dockIgnore: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.coralBorder,
  },
  dockEdit: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  dockApprove: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: COLORS.primary,
    ...SHADOWS.elevated,
  },
  doneCard: {
    flex: 1,
    marginVertical: SPACING.xxl,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.xxl,
    alignItems: "center",
    justifyContent: "center",
    gap: SPACING.md,
    ...SHADOWS.elevated,
  },
  doneBadgeOuter: {
    width: 82,
    height: 82,
    borderRadius: 41,
    backgroundColor: COLORS.primarySoft,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: SPACING.xs,
  },
  doneBadgeInner: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  doneTitle: {
    fontSize: 26,
    fontWeight: "800",
    color: COLORS.ink,
    letterSpacing: -0.5,
  },
  doneBody: {
    fontSize: 14,
    color: COLORS.inkSecondary,
    textAlign: "center",
    lineHeight: 21,
    maxWidth: 280,
  },
  doneTrack: {
    width: "70%",
    height: 6,
    borderRadius: 3,
    backgroundColor: COLORS.surfaceSubtle,
    overflow: "hidden",
    marginVertical: SPACING.xs,
  },
  doneFill: {
    height: 6,
    borderRadius: 3,
    backgroundColor: COLORS.coral,
  },
  proceedBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: COLORS.primary,
    paddingHorizontal: 24,
    minHeight: 52,
    borderRadius: RADIUS.pill,
    width: "100%",
    marginTop: SPACING.sm,
    ...SHADOWS.card,
  },
  proceedBtnText: {
    fontSize: 15,
    fontWeight: "700",
    color: COLORS.white,
  },
  demoMoreBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 10,
  },
  demoMoreText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.primary,
  },
});
