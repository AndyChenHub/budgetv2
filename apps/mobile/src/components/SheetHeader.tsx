import { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { COLORS, SPACING } from "../theme";

export interface SheetHeaderAction {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  destructive?: boolean;
  primary?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}

export interface SheetHeaderProps {
  title: string;
  leftAction?: SheetHeaderAction;
  rightAction?: SheetHeaderAction;
  variant?: "surface" | "grouped";
  showBorder?: boolean;
  style?: StyleProp<ViewStyle>;
}

const DEFAULT_SLOT_WIDTH = 72;
const MAX_BALANCED_SLOT_WIDTH = 120;

/**
 * Unified native-feeling `pageSheet` navigation header with symmetric side slots
 * so the centered title stays visually anchored, 44x44pt minimum hit targets,
 * semantic `header` role, and AA-safe busy states (`opacity: 1`).
 */
export function SheetHeader({
  title,
  leftAction,
  rightAction,
  variant = "surface",
  showBorder = true,
  style,
}: SheetHeaderProps) {
  const [leftWidth, setLeftWidth] = useState(0);
  const [rightWidth, setRightWidth] = useState(0);

  const hasAnyAction = Boolean(leftAction || rightAction);
  const effectiveLeftWidth = leftAction ? leftWidth : 0;
  const effectiveRightWidth = rightAction ? rightWidth : 0;
  const balancedSlotWidth = hasAnyAction
    ? Math.min(
        MAX_BALANCED_SLOT_WIDTH,
        Math.max(DEFAULT_SLOT_WIDTH, effectiveLeftWidth, effectiveRightWidth),
      )
    : 0;

  const measureLeft = (e: LayoutChangeEvent) => {
    const w = Math.ceil(e.nativeEvent.layout.width);
    if (w !== leftWidth) setLeftWidth(w);
  };

  const measureRight = (e: LayoutChangeEvent) => {
    const w = Math.ceil(e.nativeEvent.layout.width);
    if (w !== rightWidth) setRightWidth(w);
  };

  return (
    <View
      style={[
        styles.container,
        variant === "grouped" ? styles.bgGrouped : styles.bgSurface,
        showBorder && styles.borderBottom,
        style,
      ]}
    >
      {hasAnyAction ? (
        <View style={[styles.sideSlot, styles.sideLeft, { minWidth: balancedSlotWidth }]}>
          {leftAction ? (
            <HeaderActionButton
              action={leftAction}
              align="left"
              onLayout={measureLeft}
            />
          ) : null}
        </View>
      ) : null}

      <Text
        style={styles.title}
        accessibilityRole="header"
        numberOfLines={1}
        ellipsizeMode="tail"
      >
        {title}
      </Text>

      {hasAnyAction ? (
        <View style={[styles.sideSlot, styles.sideRight, { minWidth: balancedSlotWidth }]}>
          {rightAction ? (
            <HeaderActionButton
              action={rightAction}
              align="right"
              onLayout={measureRight}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function HeaderActionButton({
  action,
  align,
  onLayout,
}: {
  action: SheetHeaderAction;
  align: "left" | "right";
  onLayout: (e: LayoutChangeEvent) => void;
}) {
  const isBusy = Boolean(action.busy);
  const isDisabled = Boolean(action.disabled) || isBusy;
  const textColor = action.destructive
    ? COLORS.danger
    : isBusy
      ? COLORS.primaryBusy
      : COLORS.primary;

  return (
    <Pressable
      onLayout={onLayout}
      onPress={action.onPress}
      disabled={isDisabled}
      hitSlop={8}
      testID={action.testID}
      style={({ pressed }) => [
        styles.actionBtn,
        align === "left" ? styles.actionBtnLeft : styles.actionBtnRight,
        pressed && !isDisabled && styles.actionBtnPressed,
        Boolean(action.disabled) && !isBusy && styles.actionBtnDisabled,
      ]}
      accessibilityRole="button"
      accessibilityLabel={action.accessibilityLabel ?? action.label}
      accessibilityState={{ disabled: isDisabled, busy: isBusy }}
    >
      {isBusy ? (
        <ActivityIndicator
          size="small"
          color={textColor}
          style={styles.spinner}
        />
      ) : null}
      <Text
        numberOfLines={1}
        style={[
          styles.actionLabel,
          action.primary && styles.actionLabelPrimary,
          { color: textColor },
        ]}
      >
        {action.label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    position: "relative",
    zIndex: 10,
    flexDirection: "row",
    alignItems: "center",
    minHeight: 52,
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.xs,
  },
  bgSurface: {
    backgroundColor: COLORS.surface,
  },
  bgGrouped: {
    backgroundColor: COLORS.bg,
  },
  borderBottom: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.border,
  },
  sideSlot: {
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
  },
  sideLeft: {
    justifyContent: "flex-start",
  },
  sideRight: {
    justifyContent: "flex-end",
  },
  actionBtn: {
    minWidth: 44,
    minHeight: 44,
    paddingHorizontal: SPACING.sm,
    flexDirection: "row",
    alignItems: "center",
  },
  actionBtnLeft: {
    justifyContent: "flex-start",
  },
  actionBtnRight: {
    justifyContent: "flex-end",
  },
  actionBtnPressed: {
    opacity: 0.55,
  },
  actionBtnDisabled: {
    opacity: 0.42,
  },
  spinner: {
    marginRight: 6,
  },
  actionLabel: {
    fontSize: 16,
    fontWeight: "400",
    letterSpacing: -0.2,
  },
  actionLabelPrimary: {
    fontWeight: "600",
  },
  title: {
    flex: 1,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: "600",
    letterSpacing: -0.2,
    color: COLORS.ink,
    textAlign: "center",
    paddingHorizontal: SPACING.xs,
  },
});
