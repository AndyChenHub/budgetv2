import {
  formatCents,
  type BudgetScope,
  type BudgetTransaction,
  type CategoryStyle,
} from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  AppState,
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
import { getCategoryVisual, guessConfidentCategory } from "../lib/categories";
import {
  formatMerchantDisplayName,
  formatRecentTransactionTimestamp,
} from "../lib/transactions";
import {
  COLORS,
  MOTION,
  RADIUS,
  SHADOWS,
  SPACING,
  TOGETHER_ACCENT,
} from "../theme";
import { Ionicons } from "./Icon";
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
  conflictNotice?: string | null;
  onClearConflict?: () => void;
  rejectedNotice?: string | null;
  onClearRejected?: () => void;
  onRetryQueue?: () => void;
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
    suggestedCategory?: string | null,
  ) => void;
  onProceedToHome: () => void;
  onSimulateTap?: (() => Promise<void>) | null;
}

interface ExitingCardState {
  tx: BudgetTransaction;
  category: string | null;
  kind: "approve" | "ignore";
  label: string;
  startX: number;
  startY: number;
}

type PendingUndoAction =
  | {
      kind: "approve";
      tx: BudgetTransaction;
      category: string;
      categoryLabel: string;
      scope: BudgetScope;
      signedCents: number;
      summaryText: string;
    }
  | {
      kind: "ignore";
      tx: BudgetTransaction;
      summaryText: string;
    };

const SWIPE_THRESHOLD = 88;
const FLY_OUT_MS = 185;
const UNDO_WINDOW_MS = 5000;
const USE_NATIVE_CARD_DRIVER = Platform.OS !== "web";
const MAX_RIGHT_RESISTANCE_PX = 34;

/**
 * Full-screen sequential transaction card deck presented on launch whenever
 * pending inbox items are waiting to be categorized (ordered newest-first).
 *
 * - Tap any category chip to classify and advance in one tap.
 * - Swipe right (or tap checkmark) to log when a confident suggestion exists.
 * - Swipe left (or tap ignore) to dismiss the pending tap.
 * - Every approve or ignore exposes a 5-second floating Undo snackbar backed by
 *   a single deferred commit flushed immediately on subsequent action, leave,
 *   background transition, or unmount so no triage action can be lost.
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
  conflictNotice = null,
  onClearConflict,
  rejectedNotice = null,
  onClearRejected,
  onRetryQueue,
  onApprove,
  onDismiss,
  onEditDetails,
  onProceedToHome,
  onSimulateTap,
}: TriageDeckScreenProps) {
  const {
    width: windowWidth,
    height: windowHeight,
    fontScale,
  } = useWindowDimensions();
  const screenW = Math.min(windowWidth || 390, 440);
  const compactHeight = windowHeight > 0 && windowHeight < 720;
  const isShortViewport = windowHeight > 0 && windowHeight < 520;
  const isLargeText = fontScale >= 1.35;
  const stackToggles = isLargeText || (windowWidth > 0 && windowWidth < 360);
  const useScrollableLayout = isShortViewport || isLargeText;

  const reduceMotion = useReducedMotion();
  const [exitingCard, setExitingCard] = useState<ExitingCardState | null>(null);
  const [pendingUndo, setPendingUndo] = useState<PendingUndoAction | null>(null);
  const [inFlightIds, setInFlightIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [dismissedCount, setDismissedCount] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedScope, setSelectedScope] = useState<BudgetScope>("personal");
  const [isRefundDraft, setIsRefundDraft] = useState(false);
  const [simulating, setSimulating] = useState(false);

  const pan = useRef(new Animated.ValueXY()).current;
  const panOffsetRef = useRef({ x: 0, y: 0 });
  const exitAnim = useRef(new Animated.Value(0)).current;
  const cardFade = useRef(new Animated.Value(1)).current;
  const undoAnim = useRef(new Animated.Value(0)).current;
  const undoSnapScale = useRef(new Animated.Value(1)).current;
  const exitSeqRef = useRef(0);
  const committedIdsRef = useRef<Set<string>>(new Set());
  const pendingUndoRef = useRef<PendingUndoAction | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restoringDraftRef = useRef<{
    txId: string;
    scope: BudgetScope;
    isRefund: boolean;
  } | null>(null);
  const thresholdCrossedRef = useRef<"left" | "right" | null>(null);
  const simulatingRef = useRef(false);
  const prevTopCardIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  const visiblePending = useMemo(
    () =>
      pendingItems.filter(
        (item) => item.id !== pendingUndo?.tx.id && !inFlightIds.has(item.id),
      ),
    [pendingItems, pendingUndo?.tx.id, inFlightIds],
  );

  const topCard = visiblePending[0] ?? null;
  const secondCard = visiblePending[1] ?? null;
  const thirdCard = visiblePending[2] ?? null;

  const suggestedCategory = useMemo(
    () =>
      topCard ? guessConfidentCategory(topCard.description, categories) : null,
    [topCard, categories],
  );
  const suggestedVis = useMemo(
    () =>
      suggestedCategory
        ? getCategoryVisual(suggestedCategory, categoryStyles)
        : null,
    [suggestedCategory, categoryStyles],
  );
  const secondVis = useMemo(() => {
    if (!secondCard) return null;
    const match = guessConfidentCategory(secondCard.description, categories);
    return match ? getCategoryVisual(match, categoryStyles) : null;
  }, [secondCard, categories, categoryStyles]);

  const categoryStylesRef = useRef(categoryStyles);
  categoryStylesRef.current = categoryStyles;

  const removeInFlightId = useCallback((id: string) => {
    committedIdsRef.current.delete(id);
    if (!mountedRef.current) return;
    setInFlightIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const commitPendingUndo = useCallback(() => {
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    const action = pendingUndoRef.current;
    if (!action) return;
    pendingUndoRef.current = null;
    if (mountedRef.current) {
      setPendingUndo(null);
      undoAnim.setValue(0);
    }
    if (committedIdsRef.current.has(action.tx.id)) return;
    committedIdsRef.current.add(action.tx.id);
    if (mountedRef.current) {
      setInFlightIds((prev) => {
        const next = new Set(prev);
        next.add(action.tx.id);
        return next;
      });
    }

    if (action.kind === "approve") {
      void Promise.resolve()
        .then(() =>
          onApprove(action.tx, action.category, action.scope, action.signedCents),
        )
        .catch((err) => {
          removeInFlightId(action.tx.id);
          if (!mountedRef.current) return;
          setExitingCard((cur) => (cur?.tx.id === action.tx.id ? null : cur));
          setErrorMsg(
            err instanceof Error
              ? err.message
              : "Could not categorize transaction. Try again.",
          );
        });
    } else {
      if (mountedRef.current) {
        setDismissedCount((count) => count + 1);
      }
      void Promise.resolve()
        .then(() => onDismiss(action.tx))
        .catch((err) => {
          removeInFlightId(action.tx.id);
          if (!mountedRef.current) return;
          setDismissedCount((count) => Math.max(0, count - 1));
          setExitingCard((cur) => (cur?.tx.id === action.tx.id ? null : cur));
          setErrorMsg(
            err instanceof Error
              ? err.message
              : "Could not ignore transaction. Try again.",
          );
        });
    }
  }, [onApprove, onDismiss, removeInFlightId, undoAnim]);

  const commitPendingUndoRef = useRef(commitPendingUndo);
  commitPendingUndoRef.current = commitPendingUndo;

  const stageUndoAction = useCallback(
    (action: PendingUndoAction) => {
      pendingUndoRef.current = action;
      setPendingUndo(action);
      undoAnim.stopAnimation();
      if (reduceMotionRef.current) {
        undoAnim.setValue(1);
      } else {
        undoAnim.setValue(0);
        Animated.spring(undoAnim, {
          toValue: 1,
          tension: 280,
          friction: 24,
          useNativeDriver: USE_NATIVE_CARD_DRIVER,
        }).start();
      }
      undoTimerRef.current = setTimeout(() => {
        commitPendingUndoRef.current();
      }, UNDO_WINDOW_MS);
    },
    [undoAnim],
  );

  const handleUndo = useCallback(() => {
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    const action = pendingUndoRef.current;
    if (!action) return;
    pendingUndoRef.current = null;
    setPendingUndo(null);
    undoAnim.setValue(0);
    exitAnim.stopAnimation();
    setExitingCard(null);
    setErrorMsg(null);
    if (action.kind === "approve") {
      restoringDraftRef.current = {
        txId: action.tx.id,
        scope: action.scope,
        isRefund: action.signedCents < 0,
      };
    } else {
      restoringDraftRef.current = {
        txId: action.tx.id,
        scope: action.tx.budgetScope ?? "personal",
        isRefund: action.tx.amountCents < 0,
      };
    }
    if (!reduceMotionRef.current) {
      undoSnapScale.stopAnimation();
      undoSnapScale.setValue(0.94);
      Animated.spring(undoSnapScale, {
        toValue: 1,
        tension: 300,
        friction: 20,
        useNativeDriver: USE_NATIVE_CARD_DRIVER,
      }).start();
    } else {
      undoSnapScale.setValue(1);
    }
    void Haptics.notificationAsync(
      Haptics.NotificationFeedbackType.Warning,
    ).catch(() => undefined);
    AccessibilityInfo.announceForAccessibility("Undone");
  }, [exitAnim, undoAnim, undoSnapScale]);

  // Flush any buffered Undo commit on unmount so closing the deck never loses work.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      commitPendingUndoRef.current();
      pan.stopAnimation();
      exitAnim.stopAnimation();
      cardFade.stopAnimation();
      undoAnim.stopAnimation();
      undoSnapScale.stopAnimation();
    };
  }, [pan, exitAnim, cardFade, undoAnim, undoSnapScale]);

  // Flush immediately whenever the app leaves the foreground.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active") {
        commitPendingUndoRef.current();
      }
    });
    return () => sub.remove();
  }, []);

  // Reconcile local tracking sets once server/queue state reflects committed or remotely removed cards.
  useEffect(() => {
    const activeIds = new Set(pendingItems.map((item) => item.id));
    for (const id of committedIdsRef.current) {
      if (!activeIds.has(id)) {
        committedIdsRef.current.delete(id);
      }
    }
    setInFlightIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (activeIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    if (pendingUndoRef.current && !activeIds.has(pendingUndoRef.current.tx.id)) {
      if (undoTimerRef.current) {
        clearTimeout(undoTimerRef.current);
        undoTimerRef.current = null;
      }
      pendingUndoRef.current = null;
      setPendingUndo(null);
      undoAnim.setValue(0);
    }
  }, [pendingItems, undoAnim]);

  useEffect(() => {
    const nextId = topCard?.id ?? null;
    const prevId = prevTopCardIdRef.current;
    prevTopCardIdRef.current = nextId;
    pan.setValue({ x: 0, y: 0 });
    panOffsetRef.current = { x: 0, y: 0 };
    thresholdCrossedRef.current = null;
    const restored = restoringDraftRef.current;
    if (restored && nextId === restored.txId) {
      restoringDraftRef.current = null;
      setSelectedScope(restored.scope);
      setIsRefundDraft(restored.isRefund);
    } else {
      setSelectedScope("personal");
      setIsRefundDraft((topCard?.amountCents ?? 0) < 0);
    }
    setErrorMsg(null);
    if (reduceMotion && prevId !== null && nextId !== null && prevId !== nextId) {
      cardFade.stopAnimation();
      cardFade.setValue(0.2);
      Animated.timing(cardFade, {
        toValue: 1,
        duration: MOTION.fastMs,
        easing: Easing.out(Easing.quad),
        useNativeDriver: USE_NATIVE_CARD_DRIVER,
      }).start();
    } else {
      cardFade.setValue(1);
    }
  }, [topCard?.id, topCard?.amountCents, pan, cardFade, reduceMotion]);

  const effectiveClassifiedCount =
    classifiedThisSession + (pendingUndo?.kind === "approve" ? 1 : 0);
  const effectiveClassifiedTotalCents =
    classifiedTotalCents +
    (pendingUndo?.kind === "approve" ? pendingUndo.signedCents : 0);
  const effectiveDismissedCount =
    dismissedCount + (pendingUndo?.kind === "ignore" ? 1 : 0);
  const actedCount = effectiveClassifiedCount + effectiveDismissedCount;
  const totalSessionDeck = Math.max(1, actedCount + visiblePending.length);
  const currentCardNumber = topCard
    ? Math.min(totalSessionDeck, actedCount + 1)
    : totalSessionDeck;
  const targetProgress = topCard
    ? Math.min(1, currentCardNumber / totalSessionDeck)
    : 1;

  const handleProceedToHome = useCallback(() => {
    commitPendingUndo();
    onProceedToHome();
  }, [commitPendingUndo, onProceedToHome]);

  const handleSimulatePress = useCallback(() => {
    if (!onSimulateTap || simulatingRef.current) return;
    commitPendingUndo();
    simulatingRef.current = true;
    setSimulating(true);
    void onSimulateTap().finally(() => {
      simulatingRef.current = false;
      if (mountedRef.current) setSimulating(false);
    });
  }, [commitPendingUndo, onSimulateTap]);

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
  const isRefundDraftRef = useRef<boolean>(isRefundDraft);
  isRefundDraftRef.current = isRefundDraft;

  const launchExitOverlay = useCallback(
    (
      tx: BudgetTransaction,
      category: string | null,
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
    (category: string, source: "chip" | "swipe" | "dock" = "dock") => {
      const tx = topCardRef.current;
      if (
        !tx ||
        committedIdsRef.current.has(tx.id) ||
        pendingUndoRef.current?.tx.id === tx.id
      ) {
        return;
      }
      commitPendingUndo();
      const vis = getCategoryVisual(category, categoryStylesRef.current);
      const chosenScope = selectedScopeRef.current;
      const absCents = Math.abs(tx.amountCents);
      const signedCents = isRefundDraftRef.current ? -absCents : absCents;
      const exitLabel =
        chosenScope === "together"
          ? `${vis.shortLabel} · Together`
          : vis.shortLabel;
      const { x: startX, y: startY } = panOffsetRef.current;
      pan.stopAnimation();
      pan.setValue({ x: 0, y: 0 });
      panOffsetRef.current = { x: 0, y: 0 };
      thresholdCrossedRef.current = null;
      setErrorMsg(null);
      if (source === "chip") {
        void Haptics.selectionAsync().catch(() => undefined);
      } else {
        void Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success,
        ).catch(() => undefined);
      }
      const merchantName = formatMerchantDisplayName(tx.description);
      AccessibilityInfo.announceForAccessibility(
        `Sorted ${merchantName} to ${vis.label}`,
      );
      launchExitOverlay(
        { ...tx, amountCents: signedCents, budgetScope: chosenScope },
        category,
        "approve",
        exitLabel,
        startX,
        startY,
      );
      stageUndoAction({
        kind: "approve",
        tx,
        category,
        categoryLabel: vis.label,
        scope: chosenScope,
        signedCents,
        summaryText: `Sorted to ${exitLabel}`,
      });
    },
    [commitPendingUndo, launchExitOverlay, pan, stageUndoAction],
  );

  const flyAndDismiss = useCallback(() => {
    const tx = topCardRef.current;
    if (
      !tx ||
      committedIdsRef.current.has(tx.id) ||
      pendingUndoRef.current?.tx.id === tx.id
    ) {
      return;
    }
    commitPendingUndo();
    const { x: startX, y: startY } = panOffsetRef.current;
    pan.stopAnimation();
    pan.setValue({ x: 0, y: 0 });
    panOffsetRef.current = { x: 0, y: 0 };
    thresholdCrossedRef.current = null;
    setErrorMsg(null);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
      () => undefined,
    );
    const merchantName = formatMerchantDisplayName(tx.description);
    AccessibilityInfo.announceForAccessibility(`Ignored ${merchantName}`);
    launchExitOverlay(
      tx,
      suggestedRef.current,
      "ignore",
      "Ignored",
      startX,
      startY,
    );
    stageUndoAction({
      kind: "ignore",
      tx,
      summaryText: `Ignored ${merchantName}`,
    });
  }, [commitPendingUndo, launchExitOverlay, pan, stageUndoAction]);

  const handleOpenEdit = useCallback(() => {
    const tx = topCardRef.current;
    if (!tx) return;
    void Haptics.selectionAsync().catch(() => undefined);
    commitPendingUndo();
    const abs = Math.abs(tx.amountCents);
    const signed = isRefundDraftRef.current ? -abs : abs;
    onEditDetails(tx, selectedScopeRef.current, signed, suggestedRef.current);
  }, [commitPendingUndo, onEditDetails]);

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
          thresholdCrossedRef.current = null;
        },
        onPanResponderMove: (_, g) => {
          const canSwipeRight = suggestedRef.current !== null;
          const nextX =
            !canSwipeRight && g.dx > 0
              ? Math.min(MAX_RIGHT_RESISTANCE_PX, g.dx * 0.22)
              : g.dx;
          const nextY = g.dy * 0.2;
          panOffsetRef.current = { x: nextX, y: nextY };
          pan.setValue({ x: nextX, y: nextY });

          if (canSwipeRight && g.dx > SWIPE_THRESHOLD) {
            if (thresholdCrossedRef.current !== "right") {
              thresholdCrossedRef.current = "right";
              void Haptics.impactAsync(
                Haptics.ImpactFeedbackStyle.Light,
              ).catch(() => undefined);
            }
          } else if (g.dx < -SWIPE_THRESHOLD) {
            if (thresholdCrossedRef.current !== "left") {
              thresholdCrossedRef.current = "left";
              void Haptics.impactAsync(
                Haptics.ImpactFeedbackStyle.Light,
              ).catch(() => undefined);
            }
          } else if (thresholdCrossedRef.current !== null) {
            thresholdCrossedRef.current = null;
          }
        },
        onPanResponderRelease: (_, g) => {
          const sameCard =
            dragCardIdRef.current !== null &&
            topCardRef.current?.id === dragCardIdRef.current;
          dragCardIdRef.current = null;
          thresholdCrossedRef.current = null;
          if (!sameCard) {
            pan.setValue({ x: 0, y: 0 });
            panOffsetRef.current = { x: 0, y: 0 };
            return;
          }
          if (g.dx > SWIPE_THRESHOLD && suggestedRef.current !== null) {
            flyAndApproveRef.current(suggestedRef.current, "swipe");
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
          thresholdCrossedRef.current = null;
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

  const panInterpolations = useMemo(
    () => ({
      rotate: pan.x.interpolate({
        inputRange: [-screenW, 0, screenW],
        outputRange: ["-11deg", "0deg", "11deg"],
        extrapolate: "clamp",
      }),
      rightStampOpacity: pan.x.interpolate({
        inputRange: [24, SWIPE_THRESHOLD],
        outputRange: [0, 1],
        extrapolate: "clamp",
      }),
      leftStampOpacity: pan.x.interpolate({
        inputRange: [-SWIPE_THRESHOLD, -24],
        outputRange: [1, 0],
        extrapolate: "clamp",
      }),
      // Scale horizontally only so vertical translateY produces a clean 14pt peek below frontCard.
      nextCardScaleX: pan.x.interpolate({
        inputRange: [-screenW * 0.65, 0, screenW * 0.65],
        outputRange: [1, 0.935, 1],
        extrapolate: "clamp",
      }),
      nextCardTranslateY: pan.x.interpolate({
        inputRange: [-screenW * 0.65, 0, screenW * 0.65],
        outputRange: [0, 14, 0],
        extrapolate: "clamp",
      }),
      nextCardOpacity: pan.x.interpolate({
        inputRange: [-screenW * 0.65, 0, screenW * 0.65],
        outputRange: [1, 0.82, 1],
        extrapolate: "clamp",
      }),
    }),
    [pan, screenW],
  );

  const exitInterpolations = useMemo(() => {
    if (!exitingCard) return null;
    const dir = exitingCard.kind === "approve" ? 1 : -1;
    const targetX = dir * screenW * 1.25;
    const startDeg = `${Math.max(-11, Math.min(11, (exitingCard.startX / screenW) * 11)).toFixed(2)}deg`;
    return {
      translateX: exitAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [exitingCard.startX, targetX],
      }),
      translateY: exitAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [exitingCard.startY, 22],
      }),
      rotate: exitAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [startDeg, dir > 0 ? "11deg" : "-11deg"],
      }),
      opacity: exitAnim.interpolate({
        inputRange: [0, 0.72, 1],
        outputRange: [1, 0.92, 0],
      }),
    };
  }, [exitAnim, exitingCard, screenW]);

  const undoTranslateY = useMemo(
    () =>
      undoAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [-12, 0],
      }),
    [undoAnim],
  );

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

  const queuePillNode =
    queuedCount > 0 ? (
      !syncingQueue && onRetryQueue ? (
        <Pressable
          onPress={onRetryQueue}
          hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
          style={({ pressed }) => [
            styles.queuePill,
            pressed && styles.pressedFade,
          ]}
          accessibilityRole="button"
          accessibilityLabel={`${queuedCount} queued offline. Retry sync`}
        >
          <Ionicons
            name="cloud-offline-outline"
            size={11}
            color={COLORS.info}
            importantForAccessibility="no"
          />
          <Text style={styles.queuePillText}>{queuedCount} queued · Retry</Text>
        </Pressable>
      ) : (
        <View style={styles.queuePill}>
          <Ionicons
            name={syncingQueue ? "sync-outline" : "cloud-offline-outline"}
            size={11}
            color={COLORS.info}
            importantForAccessibility="no"
          />
          <Text style={styles.queuePillText}>
            {syncingQueue ? `Syncing ${queuedCount}` : `${queuedCount} queued`}
          </Text>
        </View>
      )
    ) : null;

  const noticesNode = (
    <>
      {conflictNotice ? (
        <Pressable
          onPress={onClearConflict}
          disabled={!onClearConflict}
          style={({ pressed }) => [
            styles.warnBanner,
            pressed && onClearConflict && styles.pressedFade,
          ]}
          accessibilityRole={onClearConflict ? "button" : "alert"}
          accessibilityLabel={
            onClearConflict ? `${conflictNotice}. Tap to dismiss.` : conflictNotice
          }
        >
          <Ionicons
            name="alert-circle"
            size={15}
            color={COLORS.warning}
            importantForAccessibility="no"
          />
          <Text style={styles.warnText}>{conflictNotice}</Text>
          {onClearConflict ? (
            <Ionicons
              name="close"
              size={14}
              color={COLORS.warning}
              importantForAccessibility="no"
            />
          ) : null}
        </Pressable>
      ) : null}
      {rejectedNotice ? (
        <Pressable
          onPress={onClearRejected}
          disabled={!onClearRejected}
          style={({ pressed }) => [
            styles.errorBanner,
            pressed && onClearRejected && styles.pressedFade,
          ]}
          accessibilityRole={onClearRejected ? "button" : "alert"}
          accessibilityLabel={
            onClearRejected ? `${rejectedNotice}. Tap to dismiss.` : rejectedNotice
          }
        >
          <Ionicons
            name="alert-circle"
            size={15}
            color={COLORS.danger}
            importantForAccessibility="no"
          />
          <Text style={styles.errorText}>{rejectedNotice}</Text>
          {onClearRejected ? (
            <Ionicons
              name="close"
              size={14}
              color={COLORS.danger}
              importantForAccessibility="no"
            />
          ) : null}
        </Pressable>
      ) : null}
    </>
  );

  const undoSnackbarNode = pendingUndo ? (
    <View pointerEvents="box-none" style={styles.undoHost}>
      <Animated.View
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={[
          styles.undoBar,
          {
            opacity: undoAnim,
            transform: reduceMotion ? [] : [{ translateY: undoTranslateY }],
          },
        ]}
      >
        <Text style={styles.undoText} numberOfLines={1}>
          {pendingUndo.summaryText} ·
        </Text>
        <Pressable
          onPress={handleUndo}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={({ pressed }) => [
            styles.undoActionBtn,
            pressed && styles.pressedFade,
          ]}
          accessibilityRole="button"
          accessibilityLabel={`Undo ${pendingUndo.summaryText}`}
        >
          <Text style={styles.undoActionText}>Undo</Text>
        </Pressable>
      </Animated.View>
    </View>
  ) : null;

  // Completion confirmation once the final pending card finishes.
  if (!topCard) {
    const formattedSessionTotal =
      effectiveClassifiedTotalCents < 0
        ? `+${formatCents(Math.abs(effectiveClassifiedTotalCents), currencyCode)}`
        : formatCents(effectiveClassifiedTotalCents, currencyCode);
    const completionCopy =
      effectiveClassifiedCount > 0
        ? `${effectiveClassifiedCount} transaction${effectiveClassifiedCount === 1 ? "" : "s"} (${formattedSessionTotal}) categorized${queuedCount > 0 ? " and queued to sync." : " and saved."}`
        : effectiveDismissedCount > 0
          ? `${effectiveDismissedCount} transaction${effectiveDismissedCount === 1 ? "" : "s"} ignored${queuedCount > 0 ? " and queued to sync." : "."}`
          : "No pending transactions waiting to sort.";

    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.safeInner}>
        <View style={[styles.container, styles.containerFlex]}>
          <View style={styles.topSection}>
            <View style={styles.topBar}>
              <View style={styles.titleCluster}>
                <Text style={styles.title} accessibilityRole="header">
                  All sorted
                </Text>
                {isDemo ? (
                  <View style={styles.demoTag}>
                    <Text style={styles.demoTagText}>Demo</Text>
                  </View>
                ) : null}
                {queuePillNode}
              </View>
              <Pressable
                onPress={handleProceedToHome}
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
            {noticesNode}
          </View>

          <View style={styles.doneWrap}>
            <View style={styles.doneCard}>
              <View style={styles.doneIconCircle}>
                <Ionicons
                  name="checkmark"
                  size={28}
                  color={COLORS.white}
                  importantForAccessibility="no"
                />
              </View>
              <Text style={styles.doneTitle} accessibilityRole="header">
                All caught up
              </Text>
              <Text style={styles.doneBody}>{completionCopy}</Text>

              <Pressable
                onPress={handleProceedToHome}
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
                  accessibilityState={{ disabled: simulating, busy: simulating }}
                >
                  <Text style={styles.doneSecondaryText}>
                    {simulating ? "Adding demo tap…" : "Simulate another tap"}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </View>
        {undoSnackbarNode}
        </View>
      </SafeAreaView>
    );
  }

  const isRefund = isRefundDraft;
  const formattedAmt = isRefund
    ? `+${formatCents(Math.abs(topCard.amountCents), currencyCode)}`
    : formatCents(Math.abs(topCard.amountCents), currencyCode);
  const displayMerchant = formatMerchantDisplayName(topCard.description);
  const metaTime = formatRecentTransactionTimestamp(topCard, todayIso);
  const sourceLabel = topCard.cardLabel?.trim() || "Apple Pay";
  const secondMetaTime = secondCard
    ? formatRecentTransactionTimestamp(secondCard, todayIso)
    : "";
  const canApproveSuggested =
    suggestedCategory !== null && suggestedVis !== null;
  const approveStampText = suggestedVis
    ? selectedScope === "together"
      ? `${suggestedVis.shortLabel} · Together`
      : suggestedVis.shortLabel
    : "";
  const frontCardAccessibilityLabel = `${displayMerchant}, ${formattedAmt}, ${sourceLabel}, ${metaTime}${selectedScope === "together" ? ", Together" : ""}${isRefund ? ", Refund" : ""}${suggestedVis ? `, suggested ${suggestedVis.label}` : ""}`;
  const frontCardActions = [
    ...(canApproveSuggested
      ? [{ name: "approve", label: `Approve as ${suggestedVis.label}` }]
      : []),
    { name: "edit", label: "Edit transaction details" },
    { name: "ignore", label: "Ignore pending transaction" },
  ];

  const exitVis = exitingCard?.category
    ? getCategoryVisual(exitingCard.category, categoryStyles)
    : null;

  const deckBody = (
    <>
      {/* Top-grouped header, progress rail, and transaction card stack */}
      <View
        style={[styles.upperGroup, useScrollableLayout && styles.upperGroupAuto]}
      >
        <View style={styles.topSection}>
          <View style={styles.topBar}>
            <View style={styles.titleCluster}>
              <Text
                style={styles.title}
                accessibilityRole="header"
                numberOfLines={1}
              >
                Sort ({currentCardNumber} of {totalSessionDeck})
              </Text>
              {isDemo ? (
                <View style={styles.demoTag}>
                  <Text style={styles.demoTagText}>Demo</Text>
                </View>
              ) : null}
              {queuePillNode}
            </View>

            <Pressable
              onPress={handleProceedToHome}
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

          {noticesNode}
        </View>

        {/* Centered Transaction Card Stack (newest first) */}
        <View
          style={[
            styles.cardStage,
            compactHeight && styles.cardStageCompact,
            isShortViewport && styles.cardStageShort,
            isLargeText && styles.cardStageFlexible,
          ]}
        >
          {!isLargeText && thirdCard ? (
            <View
              pointerEvents="none"
              style={[styles.cardBase, styles.backCardThird]}
            />
          ) : null}

          {!isLargeText && secondCard ? (
            <Animated.View
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={[
                styles.cardBase,
                styles.backCardSecond,
                reduceMotion
                  ? styles.backCardSecondStatic
                  : {
                      opacity: panInterpolations.nextCardOpacity,
                      transform: [
                        { translateY: panInterpolations.nextCardTranslateY },
                        { scaleX: panInterpolations.nextCardScaleX },
                      ],
                    },
              ]}
            >
              <View
                style={[
                  styles.iconCircle,
                  {
                    backgroundColor: secondVis
                      ? secondVis.bg
                      : COLORS.surfaceSubtle,
                  },
                ]}
              >
                <Ionicons
                  name={secondVis ? secondVis.icon : "card-outline"}
                  size={24}
                  color={secondVis ? secondVis.color : COLORS.inkSecondary}
                  importantForAccessibility="no"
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
            accessible
            accessibilityLabel={frontCardAccessibilityLabel}
            accessibilityActions={frontCardActions}
            onAccessibilityAction={(event) => {
              const name = event.nativeEvent.actionName;
              if (name === "approve" && suggestedCategory) {
                flyAndApprove(suggestedCategory, "dock");
              } else if (name === "ignore") {
                flyAndDismiss();
              } else if (name === "edit") {
                handleOpenEdit();
              }
            }}
            style={[
              styles.cardBase,
              styles.frontCard,
              isLargeText && styles.frontCardFlexible,
              {
                opacity: cardFade,
                transform: [
                  { translateX: pan.x },
                  { translateY: pan.y },
                  { rotate: reduceMotion ? "0deg" : panInterpolations.rotate },
                  ...(reduceMotion ? [] : [{ scale: undoSnapScale }]),
                ],
              },
            ]}
          >
            {/* Dynamic gesture confirmation stamps (visible only during drag) */}
            {canApproveSuggested ? (
              <Animated.View
                pointerEvents="none"
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={[
                  styles.stamp,
                  styles.stampApprove,
                  { opacity: panInterpolations.rightStampOpacity },
                ]}
              >
                <Text style={styles.stampApproveText}>{approveStampText}</Text>
              </Animated.View>
            ) : null}

            <Animated.View
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={[
                styles.stamp,
                styles.stampIgnore,
                { opacity: panInterpolations.leftStampOpacity },
              ]}
            >
              <Text style={styles.stampIgnoreText}>Ignore</Text>
            </Animated.View>

            <View
              style={[
                styles.iconCircle,
                {
                  backgroundColor: suggestedVis
                    ? suggestedVis.bg
                    : COLORS.surfaceSubtle,
                },
              ]}
            >
              <Ionicons
                name={suggestedVis ? suggestedVis.icon : "card-outline"}
                size={24}
                color={suggestedVis ? suggestedVis.color : COLORS.inkSecondary}
                importantForAccessibility="no"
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

            <Text style={styles.merchant} numberOfLines={isLargeText ? 3 : 2}>
              {displayMerchant}
            </Text>

            <Text style={styles.metaText} numberOfLines={isLargeText ? 2 : 1}>
              {sourceLabel} · {metaTime}
              {selectedScope === "together" ? " · Together" : ""}
              {isRefund ? " · Refund" : ""}
            </Text>
          </Animated.View>

          {/* Non-blocking native fly-out overlay so the next card is interactive at 0ms */}
          {exitingCard && exitInterpolations ? (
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
                  opacity: exitInterpolations.opacity,
                  transform: [
                    { translateX: exitInterpolations.translateX },
                    { translateY: exitInterpolations.translateY },
                    { rotate: exitInterpolations.rotate },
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
                style={[
                  styles.iconCircle,
                  {
                    backgroundColor: exitVis
                      ? exitVis.bg
                      : COLORS.surfaceSubtle,
                  },
                ]}
              >
                <Ionicons
                  name={exitVis ? exitVis.icon : "card-outline"}
                  size={24}
                  color={exitVis ? exitVis.color : COLORS.inkSecondary}
                  importantForAccessibility="no"
                />
              </View>
              <Text
                style={[
                  styles.amount,
                  (exitingCard.tx.amountCents < 0
                    ? `+${formatCents(Math.abs(exitingCard.tx.amountCents), currencyCode)}`
                    : formatCents(exitingCard.tx.amountCents, currencyCode)
                  ).length > 8 && styles.amountLong,
                  exitingCard.tx.amountCents < 0 && styles.refundText,
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.65}
              >
                {exitingCard.tx.amountCents < 0
                  ? `+${formatCents(Math.abs(exitingCard.tx.amountCents), currencyCode)}`
                  : formatCents(exitingCard.tx.amountCents, currencyCode)}
              </Text>
              <Text style={styles.merchant} numberOfLines={2}>
                {formatMerchantDisplayName(exitingCard.tx.description)}
              </Text>
            </Animated.View>
          ) : null}
        </View>

        <Text style={styles.deckHint} numberOfLines={1}>
          Tap a category, or swipe left to ignore
        </Text>
      </View>

      {/* Bottom 1-Tap Category Matrix & Action Dock */}
      <View style={styles.bottomSection}>
        {errorMsg ? (
          <View style={styles.errorBanner} accessibilityRole="alert">
            <Ionicons
              name="alert-circle"
              size={16}
              color={COLORS.danger}
              importantForAccessibility="no"
            />
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}

        <View
          style={[
            styles.triageTogglesRow,
            stackToggles && styles.triageTogglesStacked,
          ]}
        >
          <View
            style={styles.miniSegment}
            accessibilityRole="radiogroup"
            accessibilityLabel="Budget bucket"
          >
            <Pressable
              onPress={() => {
                if (selectedScope === "personal") return;
                void Haptics.selectionAsync().catch(() => undefined);
                setSelectedScope("personal");
              }}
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
                numberOfLines={1}
              >
                Personal
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                if (selectedScope === "together") return;
                void Haptics.selectionAsync().catch(() => undefined);
                setSelectedScope("together");
              }}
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
                numberOfLines={1}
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
              onPress={() => {
                if (!isRefundDraft) return;
                void Haptics.selectionAsync().catch(() => undefined);
                setIsRefundDraft(false);
              }}
              hitSlop={{ top: 7, bottom: 7 }}
              style={[
                styles.miniSegBtn,
                !isRefundDraft && styles.miniSegBtnActive,
              ]}
              accessibilityRole="radio"
              accessibilityLabel="Expense"
              accessibilityState={{ checked: !isRefundDraft }}
            >
              <Text
                style={[
                  styles.miniSegText,
                  !isRefundDraft && styles.miniSegTextActive,
                ]}
                numberOfLines={1}
              >
                Expense
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                if (isRefundDraft) return;
                void Haptics.selectionAsync().catch(() => undefined);
                setIsRefundDraft(true);
              }}
              hitSlop={{ top: 7, bottom: 7 }}
              style={[
                styles.miniSegBtn,
                isRefundDraft && styles.miniSegBtnRefund,
              ]}
              accessibilityRole="radio"
              accessibilityLabel="Refund"
              accessibilityState={{ checked: isRefundDraft }}
            >
              <Text
                style={[
                  styles.miniSegText,
                  isRefundDraft && styles.miniSegTextRefund,
                ]}
                numberOfLines={1}
              >
                Refund
              </Text>
            </Pressable>
          </View>
        </View>

        <ScrollView
          style={[
            styles.gridScroll,
            !useScrollableLayout &&
              categories.length > 8 && {
                maxHeight: compactHeight ? 152 : 172,
              },
          ]}
          scrollEnabled={!useScrollableLayout && categories.length > 8}
          showsVerticalScrollIndicator={
            !useScrollableLayout && categories.length > 8
          }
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
                const vis = getCategoryVisual(cat, categoryStyles);
                const isSuggested =
                  suggestedCategory !== null && cat === suggestedCategory;
                return (
                  <Pressable
                    key={cat}
                    onPress={() => flyAndApprove(cat, "chip")}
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
                      importantForAccessibility="no"
                    />
                    <Text
                      style={[
                        styles.chipLabel,
                        isSuggested && styles.chipLabelActive,
                      ]}
                      numberOfLines={vis.label.includes(" ") ? 2 : 1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.72}
                    >
                      {vis.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </ScrollView>

        <View style={styles.dock}>
          <View style={styles.dockItem}>
            <Pressable
              onPress={flyAndDismiss}
              style={({ pressed }) => [
                styles.dockBtn,
                pressed &&
                  (reduceMotion
                    ? styles.dockBtnPressedReduced
                    : styles.dockBtnPressed),
              ]}
              accessibilityRole="button"
              accessibilityLabel="Ignore pending transaction"
            >
              <Ionicons
                name="close"
                size={23}
                color={COLORS.inkMuted}
                importantForAccessibility="no"
              />
            </Pressable>
            <Text style={styles.dockCaption}>Ignore</Text>
          </View>

          <View style={styles.dockItem}>
            <Pressable
              onPress={handleOpenEdit}
              style={({ pressed }) => [
                styles.dockBtn,
                pressed &&
                  (reduceMotion
                    ? styles.dockBtnPressedReduced
                    : styles.dockBtnPressed),
              ]}
              accessibilityRole="button"
              accessibilityLabel="Edit transaction details"
            >
              <Ionicons
                name="create-outline"
                size={21}
                color={COLORS.inkMuted}
                importantForAccessibility="no"
              />
            </Pressable>
            <Text style={styles.dockCaption}>Edit</Text>
          </View>

          <View style={styles.dockItem}>
            <Pressable
              onPress={() => {
                if (suggestedCategory) {
                  flyAndApprove(suggestedCategory, "dock");
                }
              }}
              disabled={!canApproveSuggested}
              style={({ pressed }) => [
                styles.dockBtn,
                canApproveSuggested
                  ? styles.dockApprove
                  : styles.dockApproveDisabled,
                canApproveSuggested &&
                  pressed &&
                  (reduceMotion
                    ? styles.pressedFade
                    : styles.dockApprovePressed),
              ]}
              accessibilityRole="button"
              accessibilityLabel={
                suggestedVis
                  ? `Approve as ${suggestedVis.label}`
                  : "Select a category below to approve"
              }
              accessibilityState={{ disabled: !canApproveSuggested }}
            >
              <Ionicons
                name="checkmark"
                size={25}
                color={canApproveSuggested ? COLORS.white : COLORS.inkSubtle}
                importantForAccessibility="no"
              />
            </Pressable>
            <Text
              style={[
                styles.dockCaption,
                !canApproveSuggested && styles.dockCaptionDisabled,
              ]}
            >
              Approve
            </Text>
          </View>
        </View>
      </View>
    </>
  );

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.safeInner}>
        {useScrollableLayout ? (
          <ScrollView
            style={styles.flex}
            contentContainerStyle={[styles.container, styles.containerScroll]}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {deckBody}
          </ScrollView>
        ) : (
          <View style={[styles.container, styles.containerFlex]}>{deckBody}</View>
        )}
        {undoSnackbarNode}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  safeInner: {
    flex: 1,
    position: "relative",
  },
  flex: {
    flex: 1,
  },
  container: {
    paddingHorizontal: 18,
    paddingTop: SPACING.sm,
    paddingBottom: 20,
    maxWidth: 440,
    width: "100%",
    alignSelf: "center",
    justifyContent: "space-between",
  },
  containerFlex: {
    flex: 1,
  },
  containerScroll: {
    flexGrow: 1,
    flexShrink: 0,
    flexBasis: "auto",
    gap: 14,
  },
  upperGroup: {
    flex: 1,
    justifyContent: "flex-start",
  },
  upperGroupAuto: {
    flex: 0,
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
    minHeight: 190,
    maxHeight: 344,
    marginTop: 18,
    marginBottom: 4,
    position: "relative",
    justifyContent: "center",
  },
  cardStageCompact: {
    maxHeight: 264,
    marginTop: 10,
    marginBottom: 2,
  },
  cardStageShort: {
    flex: 0,
    height: 276,
    minHeight: 268,
    maxHeight: 296,
    marginTop: 10,
  },
  cardStageFlexible: {
    flex: 0,
    minHeight: 248,
    maxHeight: undefined,
    marginTop: 12,
    marginBottom: 8,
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
    paddingVertical: 22,
    gap: 8,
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
  backCardSecondStatic: {
    opacity: 0.82,
    transform: [{ translateY: 14 }, { scaleX: 0.935 }],
  },
  frontCard: {
    ...SHADOWS.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.cardHairline,
  },
  frontCardFlexible: {
    position: "relative",
    top: undefined,
    left: undefined,
    right: undefined,
    bottom: undefined,
    minHeight: 190,
  },
  exitingCard: {
    zIndex: 10,
    ...SHADOWS.cardExit,
  },
  deckHint: {
    fontSize: 12,
    fontWeight: "400",
    color: COLORS.inkMuted,
    textAlign: "center",
    marginBottom: 10,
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
  triageTogglesStacked: {
    flexDirection: "column",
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
    minHeight: 30,
    paddingVertical: 5,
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
    backgroundColor: COLORS.surface,
    ...SHADOWS.pill,
  },
  miniSegBtnRefund: {
    backgroundColor: COLORS.surface,
    ...SHADOWS.pill,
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
  miniSegTextRefund: {
    color: COLORS.success,
    fontWeight: "700",
  },
  warnBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.warningSoft,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
    minHeight: 40,
  },
  warnText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: "600",
    color: COLORS.warning,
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
    fontSize: 10.5,
    lineHeight: 12.5,
    fontWeight: "600",
    color: COLORS.inkPrimary,
    textAlign: "center",
  },
  chipLabelActive: {
    color: COLORS.white,
  },
  dock: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "center",
    gap: 24,
    paddingTop: 2,
  },
  dockItem: {
    alignItems: "center",
    gap: 5,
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
  dockBtnPressedReduced: {
    backgroundColor: COLORS.surfaceSubtle,
    opacity: 0.72,
  },
  dockApprove: {
    backgroundColor: COLORS.primary,
  },
  dockApproveDisabled: {
    backgroundColor: COLORS.surfaceSubtle,
  },
  dockApprovePressed: {
    opacity: 0.88,
    transform: [{ scale: 0.95 }],
  },
  dockCaption: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: "500",
    color: COLORS.inkSecondary,
  },
  dockCaptionDisabled: {
    color: COLORS.inkMuted,
  },
  undoHost: {
    position: "absolute",
    top: 76,
    left: 18,
    right: 18,
    alignItems: "center",
    zIndex: 20,
  },
  undoBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    maxWidth: 404,
    backgroundColor: COLORS.obsidian,
    borderWidth: 1,
    borderColor: COLORS.obsidianRimTop,
    borderRadius: RADIUS.pill,
    paddingLeft: 16,
    paddingRight: 10,
    minHeight: 42,
    ...SHADOWS.obsidian,
  },
  undoText: {
    flexShrink: 1,
    fontSize: 13.5,
    fontWeight: "500",
    color: COLORS.obsidianInk,
  },
  undoActionBtn: {
    minHeight: 36,
    minWidth: 48,
    paddingHorizontal: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  undoActionText: {
    fontSize: 13.5,
    fontWeight: "700",
    color: COLORS.obsidianInfo,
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
