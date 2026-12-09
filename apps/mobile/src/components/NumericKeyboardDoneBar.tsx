import {
  InputAccessoryView,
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
  nativeID: string;
  doneLabel?: string;
  onDone?: () => void;
  accessibilityLabel?: string;
  /** Optional trailing commit action (moves the Done dismiss button to the leading edge). */
  secondaryAction?: NumericKeyboardDoneBarAction;
}

/**
 * Reusable iOS-only `InputAccessoryView` bar giving `decimal-pad` and `number-pad`
 * inputs a crisp native-feeling 44pt+ Done button. Renders `null` on non-iOS platforms.
 */
export function NumericKeyboardDoneBar({
  nativeID,
  doneLabel = "Done",
  onDone,
  accessibilityLabel = "Done editing amount",
  secondaryAction,
}: NumericKeyboardDoneBarProps) {
  if (Platform.OS !== "ios") return null;

  const handleDone = onDone ?? (() => Keyboard.dismiss());
  const hitSlop = { top: 4, bottom: 4, left: 8, right: 8 };

  return (
    <InputAccessoryView nativeID={nativeID}>
      <View style={styles.bar}>
        {secondaryAction ? (
          <>
            <Pressable
              onPress={handleDone}
              hitSlop={hitSlop}
              style={styles.button}
              accessibilityRole="button"
              accessibilityLabel={accessibilityLabel}
            >
              <Text style={styles.dismissText}>{doneLabel}</Text>
            </Pressable>
            <Pressable
              onPress={secondaryAction.onPress}
              disabled={secondaryAction.disabled}
              hitSlop={hitSlop}
              style={[
                styles.button,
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
              style={styles.button}
              accessibilityRole="button"
              accessibilityLabel={accessibilityLabel}
            >
              <Text style={styles.primaryText}>{doneLabel}</Text>
            </Pressable>
          </>
        )}
      </View>
    </InputAccessoryView>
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
