import { Alert, Platform } from "react-native";

export interface ConfirmActionOptions {
  title: string;
  message?: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
}

/**
 * Cross-platform confirmation dialog backed by `window.confirm` on web and
 * native `Alert.alert` on iOS/Android.
 */
export function confirmAction({
  title,
  message,
  confirmLabel,
  cancelLabel = "Cancel",
  destructive = false,
}: ConfirmActionOptions): Promise<boolean> {
  if (
    Platform.OS === "web" &&
    typeof window !== "undefined" &&
    typeof window.confirm === "function"
  ) {
    const promptText = message ? `${title}\n\n${message}` : title;
    return Promise.resolve(window.confirm(promptText));
  }

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (accepted: boolean) => {
      if (settled) return;
      settled = true;
      resolve(accepted);
    };

    Alert.alert(
      title,
      message,
      [
        {
          text: cancelLabel,
          style: "cancel",
          onPress: () => finish(false),
        },
        {
          text: confirmLabel,
          style: destructive ? "destructive" : "default",
          onPress: () => finish(true),
        },
      ],
      {
        cancelable: true,
        onDismiss: () => finish(false),
      },
    );
  });
}
