import { useEffect, useState } from "react";
import {
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { COLORS, SPACING } from "../theme";

export interface NumericKeyboardDoneBarAction {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  accessibilityLabel?: string;
}

export interface NumericKeyboardDoneBarProps {
  /** Retained for caller readability; rendered inline rather than via deprecated `InputAccessoryView`. */
  nativeID?: string;
  doneLabel?: string;
  onDone?: () => void;
  accessibilityLabel?: string;
  /** Optional trailing commit action (moves the Done dismiss button to the leading edge). */
  secondaryAction?: NumericKeyboardDoneBarAction;
}

/**
 * iOS keyboard dismiss toolbar rendered strictly in normal layout flow while
 * the software keyboard is open (avoiding React Native 0.88's deprecated
 * absolute-positioned `InputAccessoryView`, which can intercept header taps
 * when mounted or recycled inside Fabric modals).
 */
export function NumericKeyboardDoneBar({
  doneLabel = "Done",
  onDone,
  accessibilityLabel = "Done editing amount",
  secondaryAction,
}: NumericKeyboardDoneBarProps) {
  const [keyboardVisible, setKeyboardVisible] = useState(() =>
    Platform.OS === "ios" && typeof Keyboard.isVisible === "function"
      ? Keyboard.isVisible()
      : false,
  );

  useEffect(() => {
    if (Platform.OS !== "ios") return;
    const showWill = Keyboard.addListener("keyboardWillShow", () => {
      setKeyboardVisible(true);
    });
    const showDid = Keyboard.addListener("keyboardDidShow", () => {
      setKeyboardVisible(true);
    });
    const hideWill = Keyboard.addListener("keyboardWillHide", () => {
      setKeyboardVisible(false);
    });
    const hideDid = Keyboard.addListener("keyboardDidHide", () => {
      setKeyboardVisible(false);
    });
    return () => {
      showWill.remove();
      showDid.remove();
      hideWill.remove();
      hideDid.remove();
    };
  }, []);

  if (Platform.OS !== "ios" || !keyboardVisible) return null;

  const handleDone = onDone ?? (() => Keyboard.dismiss());
  const hitSlop = { top: 4, bottom: 4, left: 8, right: 8 };

  return (
    <View style={styles.bar}>
      {secondaryAction ? (
        <>
          <Pressable
            onPress={handleDone}
            hitSlop={hitSlop}
            style={({ pressed }) => [
              styles.button,
              pressed && styles.buttonPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
          >
            <Text style={styles.dismissText}>{doneLabel}</Text>
          </Pressable>
          <Pressable
            onPress={secondaryAction.onPress}
            disabled={secondaryAction.disabled}
            hitSlop={hitSlop}
            style={({ pressed }) => [
              styles.button,
              pressed && !secondaryAction.disabled && styles.buttonPressed,
              secondaryAction.disabled && styles.buttonDisabled,
            ]}
            accessibilityRole="button"
            accessibilityLabel={
              secondaryAction.accessibilityLabel ?? secondaryAction.label
            }
            accessibilityState={{ disabled: Boolean(secondaryAction.disabled) }}
          >
            <Text style={styles.primaryText}>{secondaryAction.label}</Text>
          </Pressable>
        </>
      ) : (
        <>
          <View />
          <Pressable
            onPress={handleDone}
            hitSlop={hitSlop}
            style={({ pressed }) => [
              styles.button,
              pressed && styles.buttonPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
          >
            <Text style={styles.primaryText}>{doneLabel}</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: COLORS.surfaceMuted,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.separator,
    paddingHorizontal: SPACING.md,
    minHeight: 44,
  },
  button: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: SPACING.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonPressed: {
    opacity: 0.55,
  },
  buttonDisabled: {
    opacity: 0.42,
  },
  dismissText: {
    fontSize: 16,
    fontWeight: "500",
    color: COLORS.primary,
  },
  primaryText: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.primary,
  },
});
