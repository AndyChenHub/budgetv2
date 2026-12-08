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
  const [isRefund, setIsRefund] = useState(false);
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
      setIsRefund(transaction.amountCents < 0);
      setAmountText(
        centsToDecimalNumber(Math.abs(transaction.amountCents)).toFixed(2),
      );
      setCategoryType(transaction.categoryType);
    } else {
      setTxDate(getLocalTodayIso());
      setDescription("");
      setIsRefund(false);
      setAmountText("");
      setCategoryType(categories[0] ?? "UNCATEGORISED");
    }
  }, [visible, transaction, categories]);

  const title =
    mode === "approve"
      ? "Sort Transaction"
      : mode === "edit"
        ? isRefund
          ? "Edit Refund"
          : "Edit Expense"
        : isRefund
          ? "Quick Add Refund"
          : "Quick Add Expense";

  const primaryLabel =
    mode === "approve"
      ? "Approve & Log to Sheet"
      : mode === "edit"
        ? "Save & Update Sheet"
        : isRefund
          ? "Log Refund"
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
      setError("Pick a Category before logging.");
      return;
    }

    let absCents: number;
    try {
      const parsed = parseCurrencyToCents(amountText, {
        allowNegative: isRefund,
      });
      absCents = Math.abs(parsed);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Enter a valid non-zero amount.",
      );
      return;
    }

    const signedCents = isRefund ? -absCents : absCents;

    setSaving(true);
    try {
      await onSubmit({
        txDate: cleanDate,
        description: cleanDesc,
        categoryType: cleanCat,
        amountCents: signedCents,
      });
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not save transaction.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function executeDelete() {
    if (!transaction || !onDelete) return;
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
  }

  function confirmDelete() {
    if (!transaction || !onDelete) return;
    const msg =
      "This removes the entry from the app and clears its J:M cells in Google Sheets.";
    if (Platform.OS === "web") {
      const ok =
        typeof (globalThis as { confirm?: (m: string) => boolean }).confirm ===
        "function"
          ? (globalThis as { confirm: (m: string) => boolean }).confirm(
              `Delete entry?\n\n${msg}`,
            )
          : true;
      if (ok) void executeDelete();
      return;
    }

    Alert.alert("Delete entry?", msg, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => void executeDelete(),
      },
    ]);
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
          {transaction?.source === "apple_pay_shortcut" &&
          transaction.cardLabel ? (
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

          <View style={styles.segmented} accessibilityRole="radiogroup">
            <Pressable
              onPress={() => setIsRefund(false)}
              style={[styles.segBtn, !isRefund && styles.segBtnActive]}
              accessibilityRole="radio"
              accessibilityState={{ selected: !isRefund }}
            >
              <Text
                style={[styles.segText, !isRefund && styles.segTextActive]}
              >
                Expense (+)
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setIsRefund(true)}
              style={[
                styles.segBtn,
                isRefund && styles.segBtnRefundActive,
              ]}
              accessibilityRole="radio"
              accessibilityState={{ selected: isRefund }}
            >
              <Text
                style={[
                  styles.segText,
                  isRefund && styles.segTextRefundActive,
                ]}
              >
                Refund / Credit (−)
              </Text>
            </Pressable>
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>
              {isRefund ? `Refund Amount (${currencyCode})` : `Amount (${currencyCode})`}
            </Text>
            <View style={styles.amountRow}>
              {isRefund ? <Text style={styles.minusPrefix}>−</Text> : null}
              <TextInput
                value={amountText}
                onChangeText={setAmountText}
                placeholder="0.00"
                placeholderTextColor={COLORS.inkMuted}
                keyboardType="decimal-pad"
                style={[
                  styles.amountField,
                  isRefund && styles.amountFieldRefund,
                ]}
                autoFocus={mode === "create"}
                accessibilityLabel="Amount"
              />
            </View>
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>Transaction</Text>
            <TextInput
              value={description}
              onChangeText={setDescription}
              placeholder="e.g. Coles, Opal, Cafe"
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
            <Text style={styles.label}>Category (Sheet Column L)</Text>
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
            style={[
              styles.primaryBtn,
              isRefund && styles.refundBtn,
              saving && styles.btnDisabled,
            ]}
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
              <Text style={styles.secondaryBtnText}>Dismiss (Ignore Tap)</Text>
            </Pressable>
          ) : null}

          {mode === "edit" && onDelete ? (
            <Pressable
              onPress={confirmDelete}
              disabled={saving}
              style={styles.secondaryBtn}
              accessibilityRole="button"
            >
              <Text style={styles.dangerBtnText}>Delete Entry</Text>
            </Pressable>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.bg },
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
  cancelText: { fontSize: 16, color: COLORS.inkSecondary, minWidth: 56 },
  headerTitle: { fontSize: 17, fontWeight: "700", color: COLORS.ink },
  headerSpacer: { minWidth: 56 },
  scroll: { flex: 1 },
  scrollContent: { padding: SPACING.lg, gap: SPACING.lg },
  metaPill: {
    backgroundColor: COLORS.surfaceSubtle,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.md,
    alignSelf: "flex-start",
  },
  metaText: { fontSize: 13, fontWeight: "600", color: COLORS.inkSecondary },
  errorBox: {
    backgroundColor: COLORS.dangerSoft,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
  },
  errorText: { color: COLORS.danger, fontSize: 14, fontWeight: "500" },
  segmented: {
    flexDirection: "row",
    backgroundColor: COLORS.surfaceSubtle,
    borderRadius: RADIUS.md,
    padding: 3,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 9,
    alignItems: "center",
    borderRadius: RADIUS.sm + 2,
  },
  segBtnActive: { backgroundColor: COLORS.surface },
  segBtnRefundActive: { backgroundColor: COLORS.successSoft },
  segText: { fontSize: 13, fontWeight: "600", color: COLORS.inkMuted },
  segTextActive: { color: COLORS.ink, fontWeight: "700" },
  segTextRefundActive: { color: COLORS.success, fontWeight: "700" },
  field: { gap: SPACING.sm },
  label: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkSecondary,
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  amountRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
    minHeight: 56,
  },
  minusPrefix: {
    fontSize: 28,
    fontWeight: "700",
    color: COLORS.success,
    marginRight: 4,
  },
  amountField: {
    flex: 1,
    fontSize: 28,
    fontWeight: "700",
    color: COLORS.ink,
    paddingVertical: 10,
    fontVariant: ["tabular-nums"],
  },
  amountFieldRefund: { color: COLORS.success },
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
  monoInput: { fontVariant: ["tabular-nums"] },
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
  refundBtn: { backgroundColor: COLORS.success },
  btnDisabled: { opacity: 0.6 },
  primaryBtnText: { color: COLORS.white, fontSize: 16, fontWeight: "700" },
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
  dangerBtnText: { color: COLORS.danger, fontSize: 15, fontWeight: "600" },
});
