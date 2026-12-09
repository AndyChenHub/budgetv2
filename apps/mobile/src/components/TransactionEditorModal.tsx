import { Ionicons } from "@expo/vector-icons";
import {
  centsToDecimalNumber,
  isValidIsoDate,
  parseCurrencyToCents,
  type BudgetScope,
  type BudgetTransaction,
} from "@budget-app/shared";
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
import { getLocalTodayIso } from "../lib/id";
import { TOGETHER_ACCENT } from "../lib/summary";
import { COLORS, RADIUS, SHADOWS, SPACING } from "../theme";
import { CategoryPicker } from "./CategoryPicker";

export type EditorMode = "create" | "approve" | "edit";

export interface EditorSubmitValues {
  txDate: string;
  description: string;
  categoryType: string;
  amountCents: number;
  budgetScope: BudgetScope;
}

interface TransactionEditorModalProps {
  visible: boolean;
  mode: EditorMode;
  transaction: BudgetTransaction | null;
  categories: ReadonlyArray<string>;
  currencyCode: string;
  /** Pre-selected bucket when creating a new transaction (defaults to `"personal"`). */
  defaultBudgetScope?: BudgetScope;
  /** Friendly label for the personal bucket option (e.g. `"Andrew"`). */
  personalLabel?: string;
  /** Display name of the member who logged `transaction` (shown on shared/other-member rows). */
  ownerName?: string | null;
  /** When true, displays transaction details without save/delete controls. */
  readOnly?: boolean;
  /** Only the payer who logged an entry may switch between Personal and Together. */
  canChangeScope?: boolean;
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
  defaultBudgetScope = "personal",
  personalLabel,
  ownerName,
  readOnly = false,
  canChangeScope = true,
  onClose,
  onSubmit,
  onDismissInbox,
  onDelete,
}: TransactionEditorModalProps) {
  const [txDate, setTxDate] = useState(getLocalTodayIso());
  const [description, setDescription] = useState("");
  const [amountText, setAmountText] = useState("");
  const [isRefund, setIsRefund] = useState(false);
  const [budgetScope, setBudgetScope] = useState<BudgetScope>("personal");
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
      setBudgetScope(transaction.budgetScope ?? "personal");
      setAmountText(
        centsToDecimalNumber(Math.abs(transaction.amountCents)).toFixed(2),
      );
      setCategoryType(transaction.categoryType);
    } else {
      setTxDate(getLocalTodayIso());
      setDescription("");
      setIsRefund(false);
      setBudgetScope(defaultBudgetScope);
      setAmountText("");
      setCategoryType(categories[0] ?? "UNCATEGORISED");
    }
  }, [visible, transaction, categories, defaultBudgetScope]);

  const title = readOnly
    ? isRefund
      ? "Credit Details"
      : "Expense Details"
    : mode === "approve"
      ? "Classify Transaction"
      : mode === "edit"
        ? isRefund
          ? "Edit Credit"
          : "Edit Expense"
        : isRefund
          ? "Add Credit"
          : "Add Expense";

  const primaryLabel =
    mode === "approve"
      ? "Approve & Log"
      : mode === "edit"
        ? "Save Changes"
        : isRefund
          ? "Log Credit"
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
        budgetScope,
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
    const msg = "This removes the entry from your household budget.";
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
            accessibilityLabel={readOnly ? "Close" : "Cancel"}
          >
            <Text style={styles.cancelText}>{readOnly ? "Close" : "Cancel"}</Text>
          </Pressable>
          <Text style={styles.headerTitle}>{title}</Text>
          <View style={styles.headerSpacer} />
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {readOnly && ownerName ? (
            <View style={styles.readonlyBanner}>
              <Ionicons
                name="eye-outline"
                size={15}
                color={COLORS.inkSecondary}
              />
              <Text style={styles.readonlyBannerText}>
                Logged by {ownerName} · Personal (view only)
              </Text>
            </View>
          ) : !readOnly && ownerName && transaction?.budgetScope === "together" && !canChangeScope ? (
            <View style={[styles.metaPill, { backgroundColor: TOGETHER_ACCENT.softBg }]}>
              <Ionicons
                name="people-outline"
                size={14}
                color={TOGETHER_ACCENT.color}
              />
              <Text style={[styles.metaText, { color: TOGETHER_ACCENT.color }]}>
                Paid by {ownerName} · Shared Together
              </Text>
            </View>
          ) : null}

          {transaction?.source === "apple_pay_shortcut" &&
          transaction.cardLabel ? (
            <View style={styles.metaPill}>
              <Ionicons
                name="wallet-outline"
                size={14}
                color={COLORS.primaryText}
              />
              <Text style={styles.metaText}>
                Apple Pay · {transaction.cardLabel}
              </Text>
            </View>
          ) : null}

              {error ? (
                <View style={styles.errorBox} accessibilityRole="alert">
                  <Ionicons
                    name="alert-circle"
                    size={16}
                    color={COLORS.danger}
                  />
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              ) : null}

              <View
                style={styles.segmented}
                accessibilityRole="radiogroup"
                pointerEvents={readOnly ? "none" : "auto"}
              >
                <Pressable
                  onPress={() => setIsRefund(false)}
                  style={[styles.segBtn, !isRefund && styles.segBtnActive]}
                  accessibilityRole="radio"
                  aria-checked={!isRefund}
                  accessibilityState={{ checked: !isRefund }}
                >
                  <Text
                    style={[styles.segText, !isRefund && styles.segTextActive]}
                  >
                    Expense
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setIsRefund(true)}
                  style={[
                    styles.segBtn,
                    isRefund && styles.segBtnRefundActive,
                  ]}
                  accessibilityRole="radio"
                  aria-checked={isRefund}
                  accessibilityState={{ checked: isRefund }}
                >
                  <Text
                    style={[
                      styles.segText,
                      isRefund && styles.segTextRefundActive,
                    ]}
                  >
                    Credit / Refund
                  </Text>
                </Pressable>
              </View>

              <View
                style={styles.field}
                pointerEvents={readOnly ? "none" : "auto"}
              >
                <Text style={styles.label}>Budget</Text>
                <View style={styles.segmented} accessibilityRole="radiogroup">
                  <Pressable
                    onPress={() => setBudgetScope("personal")}
                    disabled={!canChangeScope && budgetScope === "together"}
                    style={[
                      styles.segBtn,
                      budgetScope === "personal" && styles.segBtnActive,
                      !canChangeScope &&
                        budgetScope === "together" &&
                        styles.btnDisabled,
                    ]}
                    accessibilityRole="radio"
                    aria-checked={budgetScope === "personal"}
                    accessibilityState={{ checked: budgetScope === "personal" }}
                  >
                    <Text
                      style={[
                        styles.segText,
                        budgetScope === "personal" && styles.segTextActive,
                      ]}
                    >
                      {personalLabel ? `${personalLabel} (Personal)` : "Personal"}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setBudgetScope("together")}
                    disabled={!canChangeScope && budgetScope === "personal"}
                    style={[
                      styles.segBtn,
                      budgetScope === "together" && styles.segBtnTogetherActive,
                    ]}
                    accessibilityRole="radio"
                    aria-checked={budgetScope === "together"}
                    accessibilityState={{ checked: budgetScope === "together" }}
                  >
                    <Text
                      style={[
                        styles.segText,
                        budgetScope === "together" &&
                          styles.segTextTogetherActive,
                      ]}
                    >
                      Together
                    </Text>
                  </Pressable>
                </View>
                {!readOnly && !canChangeScope ? (
                  <Text style={styles.fieldHint}>
                    Only {ownerName ?? "the payer"} can move this shared entry
                    back to Personal.
                  </Text>
                ) : null}
              </View>

              <View style={styles.field}>
                <Text style={styles.label}>
                  {isRefund
                    ? `Credit Amount (${currencyCode})`
                    : `Amount (${currencyCode})`}
                </Text>
                <View style={styles.amountRow}>
                  <Text
                    style={[
                      styles.currencyPrefix,
                      isRefund && styles.amountFieldRefund,
                    ]}
                  >
                    {isRefund ? "+$" : "$"}
                  </Text>
                  <TextInput
                    value={amountText}
                    onChangeText={setAmountText}
                    editable={!readOnly}
                    placeholder="0.00"
                    placeholderTextColor={COLORS.inkMuted}
                    keyboardType="decimal-pad"
                    style={[
                      styles.amountField,
                      isRefund && styles.amountFieldRefund,
                    ]}
                    autoFocus={!readOnly && mode === "create"}
                    accessibilityLabel="Amount"
                  />
                </View>
              </View>

              <View style={styles.field}>
                <Text style={styles.label}>Merchant / Description</Text>
                <TextInput
                  value={description}
                  onChangeText={setDescription}
                  editable={!readOnly}
                  placeholder="e.g. Coles, Opal, Corner Cafe"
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
                  editable={!readOnly}
                  placeholder="2026-12-08"
                  placeholderTextColor={COLORS.inkMuted}
                  keyboardType={Platform.OS === "ios" ? "numbers-and-punctuation" : "default"}
                  style={[styles.input, styles.monoInput]}
                  autoCapitalize="none"
                  autoCorrect={false}
                  maxLength={10}
                  accessibilityLabel="Transaction date"
                />
              </View>

              <View
                style={styles.field}
                pointerEvents={readOnly ? "none" : "auto"}
              >
                <Text style={styles.label}>Category</Text>
                <CategoryPicker
                  categories={categories}
                  selected={categoryType}
                  onSelect={setCategoryType}
                />
              </View>
            </ScrollView>

            {!readOnly ? (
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
                  {saving ? "Saving…" : primaryLabel}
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
                    Ignore Tap (Dismiss)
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
                  <Text style={styles.dangerBtnText}>Delete Entry</Text>
                </Pressable>
              ) : null}
              </View>
            ) : null}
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
    paddingVertical: 14,
    backgroundColor: COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  cancelText: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.primary,
    minWidth: 56,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.2,
  },
  headerSpacer: { minWidth: 56 },
  scroll: { flex: 1 },
  scrollContent: { padding: SPACING.lg, gap: SPACING.lg, paddingBottom: 32 },
  metaPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: COLORS.primarySoft,
    paddingHorizontal: SPACING.md,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    alignSelf: "flex-start",
  },
  metaText: { fontSize: 12, fontWeight: "700", color: COLORS.primaryText },
  errorBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    backgroundColor: COLORS.dangerSoft,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
  },
  errorText: { flex: 1, color: COLORS.danger, fontSize: 13, fontWeight: "600" },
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
    borderRadius: RADIUS.sm,
  },
  segBtnActive: { backgroundColor: COLORS.surface, ...SHADOWS.pill },
  segBtnRefundActive: { backgroundColor: COLORS.successSoft },
  segBtnTogetherActive: { backgroundColor: TOGETHER_ACCENT.softBg },
  segText: { fontSize: 13, fontWeight: "600", color: COLORS.inkMuted },
  segTextActive: { color: COLORS.ink, fontWeight: "700" },
  segTextRefundActive: { color: COLORS.success, fontWeight: "700" },
  segTextTogetherActive: { color: TOGETHER_ACCENT.color, fontWeight: "700" },
  readonlyBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.surfaceSubtle,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  readonlyBannerText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  field: { gap: SPACING.xs + 2 },
  label: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  amountRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 16,
    minHeight: 62,
  },
  currencyPrefix: {
    fontSize: 28,
    fontWeight: "700",
    color: COLORS.inkMuted,
    marginRight: 4,
  },
  amountField: {
    flex: 1,
    fontSize: 32,
    fontWeight: "800",
    color: COLORS.ink,
    paddingVertical: 10,
    fontVariant: ["tabular-nums"],
    letterSpacing: -0.5,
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
    minHeight: 52,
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
    fontSize: 14,
    fontWeight: "600",
  },
  dangerBtnText: { color: COLORS.danger, fontSize: 14, fontWeight: "700" },
  fieldHint: {
    fontSize: 12,
    color: COLORS.inkMuted,
    lineHeight: 16,
    marginTop: 2,
  },
});
