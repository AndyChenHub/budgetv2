import { Ionicons } from "@expo/vector-icons";
import {
  INCOME_CATEGORY,
  centsToDecimalNumber,
  isIncomeCategory,
  isValidIsoDate,
  parseCurrencyToCents,
  type BudgetScope,
  type BudgetTransaction,
} from "@budget-app/shared";
import { useEffect, useMemo, useRef, useState } from "react";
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
import { SafeAreaView } from "react-native-safe-area-context";
import { getLocalTodayIso } from "../lib/id";
import { TOGETHER_ACCENT, isIncomeTransaction } from "../lib/summary";
import { COLORS, RADIUS, SHADOWS, SPACING, getCurrencySymbol } from "../theme";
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
  /** Called once the native iOS sheet dismissal transition finishes. */
  onDismiss?: () => void;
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
  onDismiss,
  onSubmit,
  onDismissInbox,
  onDelete,
}: TransactionEditorModalProps) {
  const [txDate, setTxDate] = useState(getLocalTodayIso());
  const [description, setDescription] = useState("");
  const [amountText, setAmountText] = useState("");
  const [entryKind, setEntryKind] = useState<"expense" | "refund" | "income">(
    "expense",
  );
  const [budgetScope, setBudgetScope] = useState<BudgetScope>("personal");
  const [categoryType, setCategoryType] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const mountedRef = useRef(true);
  const wasVisibleRef = useRef(false);
  const loadedTxIdRef = useRef<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Initialize form strictly on open or switching to a different transaction ID so
  // background Realtime updates never wipe unsaved edits mid-typing.
  useEffect(() => {
    if (!visible) {
      wasVisibleRef.current = false;
      loadedTxIdRef.current = null;
      return;
    }
    const nextTxId = transaction?.id ?? null;
    if (wasVisibleRef.current && loadedTxIdRef.current === nextTxId) {
      return;
    }
    wasVisibleRef.current = true;
    loadedTxIdRef.current = nextTxId;
    savingRef.current = false;
    setError(null);
    setSaving(false);
    if (transaction) {
      const txIsIncome = isIncomeTransaction(transaction);
      setTxDate(transaction.txDate);
      setDescription(transaction.description);
      setEntryKind(
        txIsIncome ? "income" : transaction.amountCents < 0 ? "refund" : "expense",
      );
      setBudgetScope(
        mode === "approve"
          ? defaultBudgetScope
          : (transaction.budgetScope ?? "personal"),
      );
      setAmountText(
        centsToDecimalNumber(Math.abs(transaction.amountCents)).toFixed(2),
      );
      setCategoryType(
        txIsIncome ? INCOME_CATEGORY : transaction.categoryType,
      );
    } else {
      setTxDate(getLocalTodayIso());
      setDescription("");
      setEntryKind("expense");
      setBudgetScope(defaultBudgetScope);
      setAmountText("");
      setCategoryType(categories[0] ?? "UNCATEGORISED");
    }
  }, [visible, transaction, mode, categories, defaultBudgetScope]);

  const isIncome = entryKind === "income";
  const isInflow = entryKind === "refund" || entryKind === "income";

  function handleSelectEntryKind(next: "expense" | "refund" | "income") {
    setEntryKind(next);
    setError(null);
    if (next === "income") {
      setCategoryType(INCOME_CATEGORY);
    } else if (isIncomeCategory(categoryType)) {
      setCategoryType(categories[0] ?? "UNCATEGORISED");
    }
  }

  // Preserve a removed custom category in the picker when viewing/editing an existing expense/refund.
  const pickerCategories = useMemo(() => {
    if (
      categoryType &&
      categoryType.trim().length > 0 &&
      !isIncomeCategory(categoryType) &&
      !categories.includes(categoryType)
    ) {
      return [...categories, categoryType];
    }
    return categories;
  }, [categories, categoryType]);

  const currencySymbol = useMemo(
    () => getCurrencySymbol(currencyCode),
    [currencyCode],
  );

  const title = readOnly
    ? isIncome
      ? "Income Details"
      : entryKind === "refund"
        ? "Credit Details"
        : "Expense Details"
    : mode === "approve"
      ? "Classify Transaction"
      : mode === "edit"
        ? isIncome
          ? "Edit Income"
          : entryKind === "refund"
            ? "Edit Credit"
            : "Edit Expense"
        : isIncome
          ? "Add Income"
          : entryKind === "refund"
            ? "Add Credit"
            : "Add Expense";

  const primaryLabel =
    mode === "approve"
      ? "Approve & Log"
      : mode === "edit"
        ? "Save Changes"
        : isIncome
          ? "Log Income"
          : entryKind === "refund"
            ? "Log Credit"
            : "Log Expense";

  function setSavingSafe(next: boolean) {
    savingRef.current = next;
    if (mountedRef.current) setSaving(next);
  }

  function handleSafeClose() {
    if (savingRef.current) return;
    onClose();
  }

  async function handleSave() {
    if (savingRef.current || readOnly) return;
    setError(null);
    const cleanDate = txDate.trim();
    const cleanDesc = description.trim();
    const cleanCat = isIncome ? INCOME_CATEGORY : (categoryType?.trim() ?? "");

    if (!isValidIsoDate(cleanDate)) {
      setError("Enter a valid date (YYYY-MM-DD).");
      return;
    }
    if (cleanDesc.length === 0) {
      setError(
        isIncome
          ? "Income source description is required."
          : "Transaction description is required.",
      );
      return;
    }
    if (cleanCat.length === 0) {
      setError("Pick a category before logging.");
      return;
    }

    let absCents: number;
    try {
      const parsed = parseCurrencyToCents(amountText, {
        allowNegative: isInflow,
      });
      absCents = Math.abs(parsed);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Enter a valid non-zero amount.",
      );
      return;
    }

    const signedCents = isInflow ? -absCents : absCents;

    setSavingSafe(true);
    try {
      await onSubmit({
        txDate: cleanDate,
        description: cleanDesc,
        categoryType: cleanCat,
        amountCents: signedCents,
        budgetScope,
      });
      if (mountedRef.current) onClose();
    } catch (err) {
      if (mountedRef.current) {
        setError(
          err instanceof Error ? err.message : "Could not save transaction.",
        );
      }
    } finally {
      setSavingSafe(false);
    }
  }

  async function executeDelete() {
    if (savingRef.current || readOnly || !transaction || !onDelete) return;
    setSavingSafe(true);
    try {
      await onDelete(transaction);
      if (mountedRef.current) onClose();
    } catch (err) {
      if (mountedRef.current) {
        setError(
          err instanceof Error ? err.message : "Could not delete transaction.",
        );
      }
    } finally {
      setSavingSafe(false);
    }
  }

  function confirmDelete() {
    if (savingRef.current || readOnly || !transaction || !onDelete) return;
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
    if (savingRef.current || readOnly || !transaction || !onDismissInbox) return;
    setSavingSafe(true);
    try {
      await onDismissInbox(transaction);
      if (mountedRef.current) onClose();
    } catch (err) {
      if (mountedRef.current) {
        setError(
          err instanceof Error ? err.message : "Could not dismiss transaction.",
        );
      }
    } finally {
      setSavingSafe(false);
    }
  }

  const personalOptionLabel = personalLabel
    ? `${personalLabel} (Personal)`
    : "Personal";
  const personalDisabled =
    readOnly || (!canChangeScope && budgetScope === "together");
  const togetherDisabled =
    readOnly || (!canChangeScope && budgetScope === "personal");

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={handleSafeClose}
      onDismiss={onDismiss}
    >
      <SafeAreaView style={styles.root} edges={["top", "bottom"]}>
      <KeyboardAvoidingView
        style={styles.root}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={styles.header}>
          <Pressable
            onPress={handleSafeClose}
            disabled={saving}
            style={({ pressed }) => [
              styles.headerBtn,
              pressed && !saving && styles.pressed,
              saving && styles.btnDisabled,
            ]}
            accessibilityRole="button"
            accessibilityLabel={readOnly ? "Close" : "Cancel"}
          >
            <Text style={styles.cancelText}>{readOnly ? "Close" : "Cancel"}</Text>
          </Pressable>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {title}
          </Text>
          <View style={styles.headerSpacer} />
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          alwaysBounceHorizontal={false}
          showsHorizontalScrollIndicator={false}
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
          ) : transaction?.source === "bank_statement" ? (
            <View style={styles.metaPill}>
              <Ionicons
                name="document-text-outline"
                size={14}
                color={COLORS.primaryText}
              />
              <Text style={styles.metaText}>
                {transaction.cardLabel
                  ? `Bank statement · ${transaction.cardLabel}`
                  : "Bank statement"}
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
                accessibilityLabel="Transaction type"
              >
                <Pressable
                  onPress={() => handleSelectEntryKind("expense")}
                  disabled={readOnly}
                  hitSlop={{ top: 4, bottom: 4 }}
                  style={({ pressed }) => [
                    styles.segBtn,
                    entryKind === "expense" && styles.segBtnActive,
                    pressed && !readOnly && styles.pressed,
                  ]}
                  accessibilityRole="radio"
                  accessibilityLabel="Expense"
                  aria-checked={entryKind === "expense"}
                  accessibilityState={{
                    checked: entryKind === "expense",
                    disabled: readOnly,
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.segText,
                      entryKind === "expense" && styles.segTextActive,
                    ]}
                  >
                    Expense
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => handleSelectEntryKind("refund")}
                  disabled={readOnly}
                  hitSlop={{ top: 4, bottom: 4 }}
                  style={({ pressed }) => [
                    styles.segBtn,
                    entryKind === "refund" && styles.segBtnRefundActive,
                    pressed && !readOnly && styles.pressed,
                  ]}
                  accessibilityRole="radio"
                  accessibilityLabel="Credit or refund"
                  aria-checked={entryKind === "refund"}
                  accessibilityState={{
                    checked: entryKind === "refund",
                    disabled: readOnly,
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.segText,
                      entryKind === "refund" && styles.segTextRefundActive,
                    ]}
                  >
                    Refund
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => handleSelectEntryKind("income")}
                  disabled={readOnly}
                  hitSlop={{ top: 4, bottom: 4 }}
                  style={({ pressed }) => [
                    styles.segBtn,
                    entryKind === "income" && styles.segBtnRefundActive,
                    pressed && !readOnly && styles.pressed,
                  ]}
                  accessibilityRole="radio"
                  accessibilityLabel="Income"
                  aria-checked={entryKind === "income"}
                  accessibilityState={{
                    checked: entryKind === "income",
                    disabled: readOnly,
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.segText,
                      entryKind === "income" && styles.segTextRefundActive,
                    ]}
                  >
                    Income
                  </Text>
                </Pressable>
              </View>

              <View style={styles.field}>
                <Text style={styles.label}>Budget</Text>
                <View
                  style={styles.segmented}
                  accessibilityRole="radiogroup"
                  accessibilityLabel="Budget bucket"
                >
                  <Pressable
                    onPress={() => setBudgetScope("personal")}
                    disabled={personalDisabled}
                    hitSlop={{ top: 4, bottom: 4 }}
                    style={({ pressed }) => [
                      styles.segBtn,
                      budgetScope === "personal" && styles.segBtnActive,
                      !readOnly && personalDisabled && styles.btnDisabled,
                      pressed && !personalDisabled && styles.pressed,
                    ]}
                    accessibilityRole="radio"
                    accessibilityLabel={personalOptionLabel}
                    aria-checked={budgetScope === "personal"}
                    accessibilityState={{
                      checked: budgetScope === "personal",
                      disabled: personalDisabled,
                    }}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.segText,
                        budgetScope === "personal" && styles.segTextActive,
                      ]}
                    >
                      {personalOptionLabel}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setBudgetScope("together")}
                    disabled={togetherDisabled}
                    hitSlop={{ top: 4, bottom: 4 }}
                    style={({ pressed }) => [
                      styles.segBtn,
                      budgetScope === "together" && styles.segBtnTogetherActive,
                      !readOnly && togetherDisabled && styles.btnDisabled,
                      pressed && !togetherDisabled && styles.pressed,
                    ]}
                    accessibilityRole="radio"
                    accessibilityLabel="Together shared budget"
                    aria-checked={budgetScope === "together"}
                    accessibilityState={{
                      checked: budgetScope === "together",
                      disabled: togetherDisabled,
                    }}
                  >
                    <Text
                      numberOfLines={1}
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
                  {isIncome
                    ? `Income Amount (${currencyCode})`
                    : entryKind === "refund"
                      ? `Credit Amount (${currencyCode})`
                      : `Amount (${currencyCode})`}
                </Text>
                <View style={styles.amountRow}>
                  <Text
                    style={[
                      styles.currencyPrefix,
                      isInflow && styles.amountFieldRefund,
                    ]}
                  >
                    {isInflow ? `+${currencySymbol}` : currencySymbol}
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
                      isInflow && styles.amountFieldRefund,
                    ]}
                    autoFocus={!readOnly && mode === "create"}
                    accessibilityLabel="Amount"
                  />
                </View>
              </View>

              <View style={styles.field}>
                <Text style={styles.label}>
                  {isIncome ? "Source / Description" : "Merchant / Description"}
                </Text>
                <TextInput
                  value={description}
                  onChangeText={setDescription}
                  editable={!readOnly}
                  placeholder={
                    isIncome
                      ? "e.g. Rental income, Bonus, Freelance"
                      : "e.g. Coles, Opal, Corner Cafe"
                  }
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
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor={COLORS.inkMuted}
                  keyboardType={Platform.OS === "ios" ? "numbers-and-punctuation" : "default"}
                  style={[styles.input, styles.monoInput]}
                  autoCapitalize="none"
                  autoCorrect={false}
                  maxLength={10}
                  accessibilityLabel="Transaction date"
                />
              </View>

              {isIncome ? (
                <Text style={styles.fieldHint}>
                  Adds to this month&apos;s income and joint yearly savings
                  without changing spending category budgets. For regular
                  monthly rent, add it under Settings → Income &amp; bills.
                </Text>
              ) : (
                <View style={styles.field}>
                  <Text style={styles.label}>Category</Text>
                  <CategoryPicker
                    categories={pickerCategories}
                    selected={categoryType}
                    onSelect={setCategoryType}
                    disabled={readOnly}
                    accessibilityLabel="Transaction category"
                  />
                </View>
              )}
            </ScrollView>

            {!readOnly ? (
              <View style={styles.footer}>
              <Pressable
                onPress={() => void handleSave()}
                disabled={saving}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  isInflow && styles.refundBtn,
                  pressed && !saving && styles.pressed,
                  saving && styles.btnDisabled,
                ]}
                accessibilityRole="button"
                accessibilityLabel={primaryLabel}
              >
                <Text style={styles.primaryBtnText}>
                  {saving ? "Saving…" : primaryLabel}
                </Text>
              </Pressable>

              {mode === "approve" && onDismissInbox ? (
                <Pressable
                  onPress={() => void handleDismiss()}
                  disabled={saving}
                  style={({ pressed }) => [
                    styles.secondaryBtn,
                    pressed && !saving && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Ignore tap and dismiss from inbox"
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
                  style={({ pressed }) => [
                    styles.secondaryBtn,
                    pressed && !saving && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Delete entry"
                >
                  <Text style={styles.dangerBtnText}>Delete Entry</Text>
                </Pressable>
              ) : null}
              </View>
            ) : null}
      </KeyboardAvoidingView>
      </SafeAreaView>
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
    minHeight: 52,
    backgroundColor: COLORS.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.separator,
  },
  headerBtn: {
    minHeight: 44,
    minWidth: 64,
    justifyContent: "center",
  },
  cancelText: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.primary,
  },
  headerTitle: {
    flex: 1,
    textAlign: "center",
    fontSize: 16.5,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.2,
  },
  headerSpacer: { minWidth: 64 },
  scroll: { flex: 1, width: "100%" },
  scrollContent: {
    width: "100%",
    padding: SPACING.lg,
    gap: SPACING.lg,
    paddingBottom: 32,
  },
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
    borderWidth: 1,
    borderColor: COLORS.dangerBorder,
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
    minHeight: 36,
    paddingVertical: 8,
    paddingHorizontal: 8,
    alignItems: "center",
    justifyContent: "center",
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
    flex: 1,
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  field: { gap: SPACING.xs + 2, width: "100%", minWidth: 0 },
  label: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  amountRow: {
    flexDirection: "row",
    alignItems: "center",
    width: "100%",
    minWidth: 0,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 16,
    minHeight: 62,
    overflow: "hidden",
  },
  currencyPrefix: {
    fontSize: 28,
    fontWeight: "700",
    color: COLORS.inkMuted,
    marginRight: 4,
    flexShrink: 0,
  },
  amountField: {
    flex: 1,
    minWidth: 0,
    fontSize: 32,
    fontWeight: "700",
    color: COLORS.ink,
    paddingVertical: 10,
    fontVariant: ["tabular-nums"],
    letterSpacing: -0.5,
  },
  amountFieldRefund: { color: COLORS.success },
  input: {
    width: "100%",
    minWidth: 0,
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
    paddingBottom: SPACING.md,
    backgroundColor: COLORS.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.separator,
    gap: SPACING.sm,
  },
  pressed: { opacity: 0.7 },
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
