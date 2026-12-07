import { useEffect, useState } from "react";
import {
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
import {
  centsToDecimalNumber,
  isValidIsoDate,
  parseCurrencyToCents,
  type BudgetTransaction,
} from "@budget-app/shared";
import { getLocalTodayIso } from "../lib/id";
import { COLORS, RADIUS, SPACING } from "../theme";
import { CategoryPicker } from "./CategoryPicker";

export type EditorMode = "create" | "approve" | "edit";

export interface EditorSubmitValues {
  txDate: string;
  description: string;
  categoryType: string;
  amountCents: number;
}

interface TransactionEditorModalProps {
  visible: boolean;
  mode: EditorMode;
  transaction: BudgetTransaction | null;
  categories: ReadonlyArray<string>;
  currencyCode: string;
  onClose: () => void;
  onSubmit: (values: EditorSubmitValues) => Promise<void>;
  onDismissInbox?: (tx: BudgetTransaction) => Promise<void>;
  onDelete?: (tx: BudgetTransaction) => Promise<void>;
}

export function TransactionEditorModal({
  visible,
  mode,
  transaction,
  categories,
  currencyCode,
  onClose,
  onSubmit,
  onDismissInbox,
  onDelete,
}: TransactionEditorModalProps) {
  const [txDate, setTxDate] = useState(getLocalTodayIso());
  const [description, setDescription] = useState("");
  const [amountText, setAmountText] = useState("");
  const [categoryType, setCategoryType] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setError(null);
    setSaving(false);
    if (transaction) {
      setTxDate(transaction.txDate);
      setDescription(transaction.description);
      setAmountText(centsToDecimalNumber(transaction.amountCents).toFixed(2));
      setCategoryType(transaction.categoryType);
    } else {
      setTxDate(getLocalTodayIso());
      setDescription("");
      setAmountText("");
      setCategoryType(categories[0] ?? "Other");
    }
  }, [visible, transaction, categories]);

  const title =
    mode === "approve"
      ? "Sort Transaction"
      : mode === "edit"
        ? "Edit Expense"
        : "Quick Add Expense";

  const primaryLabel =
    mode === "approve"
      ? "Approve & Log to Sheet"
      : mode === "edit"
        ? "Save & Update Sheet"
        : "Log Expense";

  async function handleSave() {
    setError(null);
    const cleanDate = txDate.trim();
    const cleanDesc = description.trim();
    const cleanCat = categoryType?.trim() ?? "";

    if (!isValidIsoDate(cleanDate)) {
      setError("Enter a valid date (YYYY-MM-DD).");
      return;
    }
    if (cleanDesc.length === 0) {
      setError("Transaction description is required.");
      return;
    }
    if (cleanCat.length === 0) {
      setError("Pick a Type category before logging.");
      return;
    }

    let amountCents: number;
    try {
      amountCents = parseCurrencyToCents(amountText);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Enter a valid positive amount.");
      return;
    }

    setSaving(true);
    try {
      await onSubmit({
        txDate: cleanDate,
        description: cleanDesc,
        categoryType: cleanCat,
        amountCents,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save transaction.");
    } finally {
      setSaving(false);
    }
  }

  function confirmDelete() {
    if (!transaction || !onDelete) return;
    Alert.alert(
      "Delete expense?",
      "This removes the entry from the app and clears its mapped cells in Google Sheets.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            setSaving(true);
            try {
              await onDelete(transaction);
              onClose();
            } catch (err) {
              setError(
                err instanceof Error ? err.message : "Failed to delete transaction.",
              );
            } finally {
              setSaving(false);
            }
          },
        },
      ],
    );
  }

  async function handleDismiss() {
    if (!transaction || !onDismissInbox) return;
    setSaving(true);
    try {
      await onDismissInbox(transaction);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to dismiss transaction.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.root}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={styles.header}>
          <Pressable
            onPress={onClose}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Cancel"
          >
            <Text style={styles.cancelText}>Cancel</Text>
          </Pressable>
          <Text style={styles.headerTitle}>{title}</Text>
          <View style={styles.headerSpacer} />
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {transaction?.source === "apple_pay_shortcut" && transaction.cardLabel ? (
            <View style={styles.metaPill}>
              <Text style={styles.metaText}>
                Apple Pay · {transaction.cardLabel}
              </Text>
            </View>
          ) : null}

          {error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <View style={styles.field}>
            <Text style={styles.label}>Amount ({currencyCode})</Text>
            <TextInput
              value={amountText}
              onChangeText={setAmountText}
              placeholder="0.00"
              placeholderTextColor={COLORS.inkMuted}
              keyboardType="decimal-pad"
              style={[styles.input, styles.amountInput]}
              autoFocus={mode === "create"}
              accessibilityLabel="Amount"
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>Transaction</Text>
            <TextInput
              value={description}
              onChangeText={setDescription}
              placeholder="e.g. Woolworths, Cafe Luna"
              placeholderTextColor={COLORS.inkMuted}
              style={styles.input}
              maxLength={200}
              accessibilityLabel="Transaction description"
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>Date (YYYY-MM-DD)</Text>
            <TextInput
              value={txDate}
              onChangeText={setTxDate}
              placeholder="2026-12-08"
              placeholderTextColor={COLORS.inkMuted}
              style={[styles.input, styles.monoInput]}
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel="Transaction date"
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>Type (Category)</Text>
            <CategoryPicker
              categories={categories}
              selected={categoryType}
              onSelect={setCategoryType}
            />
          </View>
        </ScrollView>

        <View style={styles.footer}>
          <Pressable
            onPress={() => void handleSave()}
            disabled={saving}
            style={[styles.primaryBtn, saving && styles.btnDisabled]}
            accessibilityRole="button"
          >
            <Text style={styles.primaryBtnText}>
              {saving ? "Saving..." : primaryLabel}
            </Text>
          </Pressable>

          {mode === "approve" && onDismissInbox ? (
            <Pressable
              onPress={() => void handleDismiss()}
              disabled={saving}
              style={styles.secondaryBtn}
              accessibilityRole="button"
            >
              <Text style={styles.secondaryBtnText}>
                Dismiss (Ignore Tap)
              </Text>
            </Pressable>
          ) : null}

          {mode === "edit" && onDelete ? (
            <Pressable
              onPress={confirmDelete}
              disabled={saving}
              style={styles.secondaryBtn}
              accessibilityRole="button"
            >
              <Text style={styles.dangerBtnText}>Delete Expense</Text>
            </Pressable>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    backgroundColor: COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  cancelText: {
    fontSize: 16,
    color: COLORS.inkSecondary,
    minWidth: 56,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: COLORS.ink,
  },
  headerSpacer: {
    minWidth: 56,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: SPACING.lg,
    gap: SPACING.lg,
  },
  metaPill: {
    backgroundColor: COLORS.surfaceSubtle,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.md,
    alignSelf: "flex-start",
  },
  metaText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  errorBox: {
    backgroundColor: COLORS.dangerSoft,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
  },
  errorText: {
    color: COLORS.danger,
    fontSize: 14,
    fontWeight: "500",
  },
  field: {
    gap: SPACING.sm,
  },
  label: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkSecondary,
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  input: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: COLORS.ink,
    minHeight: 48,
  },
  amountInput: {
    fontSize: 28,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  monoInput: {
    fontVariant: ["tabular-nums"],
  },
  footer: {
    padding: SPACING.lg,
    paddingBottom: Platform.OS === "ios" ? 32 : SPACING.lg,
    backgroundColor: COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    gap: SPACING.sm,
  },
  primaryBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: RADIUS.md,
    minHeight: 50,
    alignItems: "center",
    justifyContent: "center",
  },
  btnDisabled: {
    opacity: 0.6,
  },
  primaryBtnText: {
    color: COLORS.white,
    fontSize: 16,
    fontWeight: "700",
  },
  secondaryBtn: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryBtnText: {
    color: COLORS.inkSecondary,
    fontSize: 15,
    fontWeight: "600",
  },
  dangerBtnText: {
    color: COLORS.danger,
    fontSize: 15,
    fontWeight: "600",
  },
});
