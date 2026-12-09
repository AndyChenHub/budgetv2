import {
  INCOME_CATEGORY,
  centsToDecimalNumber,
  formatCents,
  isIncomeCategory,
  isValidIsoDate,
  parseCurrencyToCents,
  type BudgetScope,
  type BudgetTransaction,
  type CategoryStyle,
} from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { confirmAction } from "../lib/confirm";
import { getLocalTodayIso } from "../lib/id";
import { isIncomeTransaction } from "../lib/summary";
import {
  COLORS,
  LAYOUT,
  RADIUS,
  SHADOWS,
  SPACING,
  TOGETHER_ACCENT,
  getCurrencySymbol,
} from "../theme";
import { CategoryPicker } from "./CategoryPicker";
import { Ionicons } from "./Icon";
import { NumericKeyboardDoneBar } from "./NumericKeyboardDoneBar";
import { SheetHeader } from "./SheetHeader";

const AMOUNT_ACCESSORY_ID = "tx-editor-amount-done";
const WEB_AMOUNT_OUTLINE_RESET: TextStyle | undefined =
  Platform.OS === "web"
    ? ({ outlineStyle: "none", outlineWidth: 0 } as unknown as TextStyle)
    : undefined;

const DATE_PREVIEW_FORMATTER = new Intl.DateTimeFormat("en-AU", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

function shiftIsoDateDays(isoDate: string, deltaDays: number): string {
  if (!isValidIsoDate(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function formatFriendlyDatePreview(isoDate: string): string | null {
  const clean = isoDate.trim();
  if (!isValidIsoDate(clean)) return null;
  const [y, m, d] = clean.split("-").map(Number);
  return DATE_PREVIEW_FORMATTER.format(new Date(Date.UTC(y!, m! - 1, d!)));
}

interface FieldErrors {
  amount?: string;
  description?: string;
  txDate?: string;
  category?: string;
}

interface DraftSnapshot {
  txDate: string;
  description: string;
  amountText: string;
  entryKind: "expense" | "refund" | "income";
  budgetScope: BudgetScope;
  categoryType: string | null;
}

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
  categoryStyles?: Record<string, CategoryStyle>;
  currencyCode: string;
  /** Pre-selected bucket when creating a new transaction (defaults to `"personal"`). */
  defaultBudgetScope?: BudgetScope;
  /** Optional suggested category pre-selected when opening `mode="approve"` with an unclassified tap. */
  defaultCategoryType?: string | null;
  /** Friendly label for the personal bucket option (e.g. `"Andrew"`). */
  personalLabel?: string;
  /** Display name of the member who logged `transaction` (shown on shared/other-member rows). */
  ownerName?: string | null;
  /** Optional inline notice (e.g. when Realtime updated or removed an inbox item while open). */
  externalNotice?: string | null;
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
  categoryStyles,
  currencyCode,
  defaultBudgetScope = "personal",
  defaultCategoryType = null,
  personalLabel,
  ownerName,
  externalNotice = null,
  readOnly = false,
  canChangeScope = true,
  onClose,
  onDismiss,
  onSubmit,
  onDismissInbox,
  onDelete,
}: TransactionEditorModalProps) {
  const [txDate, setTxDate] = useState(getLocalTodayIso);
  const [description, setDescription] = useState("");
  const [amountText, setAmountText] = useState("");
  const [entryKind, setEntryKind] = useState<"expense" | "refund" | "income">(
    "expense",
  );
  const [budgetScope, setBudgetScope] = useState<BudgetScope>("personal");
  const [categoryType, setCategoryType] = useState<string | null>(null);
  const [initialSnapshot, setInitialSnapshot] = useState<DraftSnapshot>({
    txDate: "",
    description: "",
    amountText: "",
    entryKind: "expense",
    budgetScope: "personal",
    categoryType: null,
  });
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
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
      setConfirmDiscardOpen(false);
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
    setFieldErrors({});
    setSaving(false);
    setConfirmDiscardOpen(false);
    let snapshot: DraftSnapshot;
    if (transaction) {
      const txIsIncome = isIncomeTransaction(transaction);
      snapshot = {
        txDate: transaction.txDate,
        description: transaction.description,
        entryKind: txIsIncome
          ? "income"
          : transaction.amountCents < 0
            ? "refund"
            : "expense",
        budgetScope:
          mode === "approve"
            ? defaultBudgetScope
            : (transaction.budgetScope ?? "personal"),
        amountText: centsToDecimalNumber(
          Math.abs(transaction.amountCents),
        ).toFixed(2),
        categoryType: txIsIncome
          ? INCOME_CATEGORY
          : (transaction.categoryType ??
            (mode === "approve" && defaultCategoryType
              ? defaultCategoryType
              : null)),
      };
    } else {
      snapshot = {
        txDate: getLocalTodayIso(),
        description: "",
        entryKind: "expense",
        budgetScope: defaultBudgetScope,
        amountText: "",
        categoryType: categories[0] ?? "UNCATEGORISED",
      };
    }
    setTxDate(snapshot.txDate);
    setDescription(snapshot.description);
    setEntryKind(snapshot.entryKind);
    setBudgetScope(snapshot.budgetScope);
    setAmountText(snapshot.amountText);
    setCategoryType(snapshot.categoryType);
    setInitialSnapshot(snapshot);
  }, [
    visible,
    transaction,
    mode,
    categories,
    defaultBudgetScope,
    defaultCategoryType,
  ]);

  const isDirty =
    visible &&
    !readOnly &&
    (txDate !== initialSnapshot.txDate ||
      description !== initialSnapshot.description ||
      amountText !== initialSnapshot.amountText ||
      entryKind !== initialSnapshot.entryKind ||
      budgetScope !== initialSnapshot.budgetScope ||
      categoryType !== initialSnapshot.categoryType);

  const isIncome = entryKind === "income";
  const isInflow = entryKind === "refund" || entryKind === "income";

  function showBannerError(message: string) {
    setError(message);
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  }

  function clearFieldError(key: keyof FieldErrors) {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function handleSelectEntryKind(next: "expense" | "refund" | "income") {
    if (readOnly || next === entryKind) return;
    void Haptics.selectionAsync().catch(() => undefined);
    setEntryKind(next);
    setError(null);
    clearFieldError("category");
    if (next === "income") {
      setCategoryType(INCOME_CATEGORY);
    } else if (isIncomeCategory(categoryType)) {
      setCategoryType(
        (mode === "approve" ? defaultCategoryType : null) ??
          categories[0] ??
          "UNCATEGORISED",
      );
    }
  }

  function handleSelectScope(next: BudgetScope) {
    if (next === budgetScope) return;
    void Haptics.selectionAsync().catch(() => undefined);
    setBudgetScope(next);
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

  const todayIso = visible ? getLocalTodayIso() : "";
  const yesterdayIso = useMemo(
    () => (todayIso ? shiftIsoDateDays(todayIso, -1) : ""),
    [todayIso],
  );
  const datePreview = useMemo(
    () => formatFriendlyDatePreview(txDate),
    [txDate],
  );

  const title = readOnly
    ? isIncome
      ? "Income Details"
      : entryKind === "refund"
        ? "Refund Details"
        : "Expense Details"
    : mode === "approve"
      ? "Classify Transaction"
      : mode === "edit"
        ? isIncome
          ? "Edit Income"
          : entryKind === "refund"
            ? "Edit Refund"
            : "Edit Expense"
        : isIncome
          ? "Add Income"
          : entryKind === "refund"
            ? "Add Refund"
            : "Add Expense";

  const primaryLabel =
    mode === "approve"
      ? "Approve & Log"
      : mode === "edit"
        ? "Save Changes"
        : isIncome
          ? "Log Income"
          : entryKind === "refund"
            ? "Log Refund"
            : "Log Expense";

  function setSavingSafe(next: boolean) {
    savingRef.current = next;
    if (mountedRef.current) setSaving(next);
  }

  function handleForceClose() {
    if (savingRef.current) return;
    Keyboard.dismiss();
    setConfirmDiscardOpen(false);
    onClose();
  }

  function handleSafeClose() {
    if (savingRef.current) return;
    Keyboard.dismiss();
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    setConfirmDiscardOpen(false);
    onClose();
  }

  function describeTransaction(tx: BudgetTransaction): string {
    const label = tx.description.trim() || "this transaction";
    const formatted = formatCents(Math.abs(tx.amountCents), currencyCode);
    return `"${label}" (${formatted})`;
  }

  async function handleSave() {
    if (savingRef.current || readOnly) return;
    setError(null);
    const cleanDate = txDate.trim();
    const cleanDesc = description.trim();
    const cleanCat = isIncome ? INCOME_CATEGORY : (categoryType?.trim() ?? "");
    const nextErrors: FieldErrors = {};

    let absCents = 0;
    try {
      const parsed = parseCurrencyToCents(amountText, {
        allowNegative: isInflow,
      });
      absCents = Math.abs(parsed);
    } catch (err) {
      nextErrors.amount =
        err instanceof Error ? err.message : "Enter a valid non-zero amount.";
    }

    if (cleanDesc.length === 0) {
      nextErrors.description = isIncome
        ? "Income source description is required."
        : "Transaction description is required.";
    }
    if (!isValidIsoDate(cleanDate)) {
      nextErrors.txDate = "Enter a valid date (YYYY-MM-DD).";
    }
    if (cleanCat.length === 0) {
      nextErrors.category = "Pick a category before logging.";
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      if (nextErrors.amount || nextErrors.description) {
        scrollRef.current?.scrollTo({ y: 0, animated: true });
      }
      return;
    }

    setFieldErrors({});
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
        showBannerError(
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
        showBannerError(
          err instanceof Error ? err.message : "Could not delete transaction.",
        );
      }
    } finally {
      setSavingSafe(false);
    }
  }

  async function handleConfirmDelete() {
    if (savingRef.current || readOnly || !transaction || !onDelete) return;
    const sharedPrefix =
      transaction.budgetScope === "together"
        ? `Paid by ${ownerName ?? "a household member"} — shared with household. `
        : "";
    const ok = await confirmAction({
      title: "Delete entry?",
      message: `${sharedPrefix}Remove ${describeTransaction(transaction)} from your household budget?`,
      confirmLabel: "Delete",
      destructive: true,
    });
    if (ok && mountedRef.current) {
      await executeDelete();
    }
  }

  async function handleDismiss() {
    if (savingRef.current || readOnly || !transaction || !onDismissInbox) return;
    const ok = await confirmAction({
      title: "Ignore pending tap?",
      message: `Dismiss ${describeTransaction(transaction)} from your inbox? It won't be added to your budget.`,
      confirmLabel: "Ignore Tap",
      destructive: true,
    });
    if (!ok || !mountedRef.current) return;
    setSavingSafe(true);
    try {
      await onDismissInbox(transaction);
      if (mountedRef.current) onClose();
    } catch (err) {
      if (mountedRef.current) {
        showBannerError(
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
      onRequestClose={() => {
        if (Platform.OS === "ios") {
          handleForceClose();
        } else {
          handleSafeClose();
        }
      }}
      onDismiss={onDismiss}
    >
      {visible ? (
      <SafeAreaView
        style={styles.root}
        edges={["top", "bottom"]}
        accessibilityViewIsModal
      >
      <KeyboardAvoidingView
        style={styles.root}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={Platform.OS === "ios" ? 16 : 0}
      >
        <SheetHeader
          title={title}
          leftAction={{
            label: readOnly ? "Close" : "Cancel",
            onPress: handleSafeClose,
            disabled: saving,
            accessibilityLabel: readOnly ? "Close" : "Cancel",
          }}
        />

        <ScrollView
          ref={scrollRef}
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

              {externalNotice ? (
                <View style={styles.warnBox} accessibilityRole="alert">
                  <Ionicons
                    name="alert-circle"
                    size={16}
                    color={COLORS.warning}
                    importantForAccessibility="no"
                  />
                  <Text style={styles.warnText}>{externalNotice}</Text>
                </View>
              ) : null}

              {error ? (
                <View style={styles.errorBox} accessibilityRole="alert">
                  <Ionicons
                    name="alert-circle"
                    size={16}
                    color={COLORS.danger}
                    importantForAccessibility="no"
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
                  accessibilityLabel="Refund"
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
                    onPress={() => handleSelectScope("personal")}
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
                    onPress={() => handleSelectScope("together")}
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
                      ? `Refund Amount (${currencyCode})`
                      : `Amount (${currencyCode})`}
                </Text>
                <View
                  style={[
                    styles.amountRow,
                    readOnly && styles.inputReadOnly,
                    fieldErrors.amount && styles.inputError,
                  ]}
                >
                  <Text
                    style={[
                      styles.currencyPrefix,
                      isInflow && styles.amountFieldRefund,
                      readOnly && styles.textReadOnly,
                    ]}
                  >
                    {isInflow ? `+${currencySymbol}` : currencySymbol}
                  </Text>
                  <TextInput
                    value={amountText}
                    onChangeText={(next) => {
                      setAmountText(next);
                      clearFieldError("amount");
                      if (error) setError(null);
                    }}
                    editable={!readOnly}
                    placeholder="0.00"
                    placeholderTextColor={COLORS.inkMuted}
                    keyboardType="decimal-pad"
                    style={[
                      styles.amountField,
                      WEB_AMOUNT_OUTLINE_RESET,
                      isInflow && styles.amountFieldRefund,
                      readOnly && styles.textReadOnly,
                    ]}
                    autoFocus={!readOnly && mode === "create"}
                    accessibilityLabel="Amount"
                  />
                </View>
                {fieldErrors.amount ? (
                  <Text style={styles.fieldError} accessibilityRole="alert">
                    {fieldErrors.amount}
                  </Text>
                ) : null}
              </View>

              <View style={styles.field}>
                <Text style={styles.label}>
                  {isIncome ? "Source / Description" : "Merchant / Description"}
                </Text>
                <TextInput
                  value={description}
                  onChangeText={(next) => {
                    setDescription(next);
                    clearFieldError("description");
                    if (error) setError(null);
                  }}
                  editable={!readOnly}
                  placeholder={
                    isIncome
                      ? "e.g. Rental income, Bonus, Freelance"
                      : "e.g. Coles, Opal, Corner Cafe"
                  }
                  placeholderTextColor={COLORS.inkMuted}
                  style={[
                    styles.input,
                    readOnly && styles.inputReadOnly,
                    readOnly && styles.textReadOnly,
                    fieldErrors.description && styles.inputError,
                  ]}
                  maxLength={200}
                  accessibilityLabel="Transaction description"
                />
                {fieldErrors.description ? (
                  <Text style={styles.fieldError} accessibilityRole="alert">
                    {fieldErrors.description}
                  </Text>
                ) : null}
              </View>

              <View style={styles.field}>
                <View style={styles.dateLabelRow}>
                  <Text style={styles.label}>Date (YYYY-MM-DD)</Text>
                  {!readOnly ? (
                    <View style={styles.dateChips}>
                      <Pressable
                        onPress={() => {
                          void Haptics.selectionAsync().catch(() => undefined);
                          setTxDate(todayIso);
                          clearFieldError("txDate");
                          if (error) setError(null);
                        }}
                        hitSlop={{ top: 7, bottom: 7 }}
                        style={({ pressed }) => [
                          styles.dateChip,
                          txDate.trim() === todayIso && styles.dateChipActive,
                          pressed && styles.pressed,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel="Set date to today"
                        accessibilityState={{ selected: txDate.trim() === todayIso }}
                      >
                        <Text
                          style={[
                            styles.dateChipText,
                            txDate.trim() === todayIso &&
                              styles.dateChipTextActive,
                          ]}
                        >
                          Today
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => {
                          void Haptics.selectionAsync().catch(() => undefined);
                          setTxDate(yesterdayIso);
                          clearFieldError("txDate");
                          if (error) setError(null);
                        }}
                        hitSlop={{ top: 7, bottom: 7 }}
                        style={({ pressed }) => [
                          styles.dateChip,
                          txDate.trim() === yesterdayIso &&
                            styles.dateChipActive,
                          pressed && styles.pressed,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel="Set date to yesterday"
                        accessibilityState={{
                          selected: txDate.trim() === yesterdayIso,
                        }}
                      >
                        <Text
                          style={[
                            styles.dateChipText,
                            txDate.trim() === yesterdayIso &&
                              styles.dateChipTextActive,
                          ]}
                        >
                          Yesterday
                        </Text>
                      </Pressable>
                    </View>
                  ) : null}
                </View>
                <TextInput
                  value={txDate}
                  onChangeText={(next) => {
                    setTxDate(next);
                    clearFieldError("txDate");
                    if (error) setError(null);
                  }}
                  editable={!readOnly}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor={COLORS.inkMuted}
                  keyboardType={
                    Platform.OS === "ios" ? "numbers-and-punctuation" : "default"
                  }
                  style={[
                    styles.input,
                    styles.monoInput,
                    readOnly && styles.inputReadOnly,
                    readOnly && styles.textReadOnly,
                    fieldErrors.txDate && styles.inputError,
                  ]}
                  autoCapitalize="none"
                  autoCorrect={false}
                  maxLength={10}
                  accessibilityLabel="Transaction date"
                />
                {fieldErrors.txDate ? (
                  <Text style={styles.fieldError} accessibilityRole="alert">
                    {fieldErrors.txDate}
                  </Text>
                ) : datePreview ? (
                  <Text style={styles.datePreview}>{datePreview}</Text>
                ) : null}
              </View>

              {entryKind === "refund" ? (
                <Text style={styles.fieldHint}>
                  Subtracts from this category&apos;s spend instead of adding to
                  income.
                </Text>
              ) : null}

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
                    onSelect={(cat) => {
                      setCategoryType(cat);
                      clearFieldError("category");
                      if (error) setError(null);
                    }}
                    categoryStyles={categoryStyles}
                    disabled={readOnly}
                    accessibilityLabel="Transaction category"
                  />
                  {fieldErrors.category ? (
                    <Text style={styles.fieldError} accessibilityRole="alert">
                      {fieldErrors.category}
                    </Text>
                  ) : null}
                </View>
              )}
            </ScrollView>

            {!readOnly ? (
              <View style={styles.footer}>
              <View style={styles.footerInner}>
              <Pressable
                onPress={() => void handleSave()}
                disabled={saving}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  isInflow && styles.refundBtn,
                  pressed && !saving && styles.pressed,
                  saving &&
                    (isInflow ? styles.refundBtnBusy : styles.primaryBtnBusy),
                ]}
                accessibilityRole="button"
                accessibilityLabel={primaryLabel}
                accessibilityState={{ disabled: saving, busy: saving }}
              >
                {saving ? (
                  <View style={styles.savingInner}>
                    <ActivityIndicator size="small" color={COLORS.white} />
                    <Text style={styles.primaryBtnText}>Saving…</Text>
                  </View>
                ) : (
                  <Text style={styles.primaryBtnText}>{primaryLabel}</Text>
                )}
              </Pressable>

              {mode === "approve" && onDismissInbox ? (
                <>
                  <View style={styles.footerDivider} />
                  <Pressable
                    onPress={() => void handleDismiss()}
                    disabled={saving}
                    style={({ pressed }) => [
                      styles.secondaryBtn,
                      pressed && !saving && styles.pressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="Ignore tap and dismiss from inbox"
                    accessibilityState={{ disabled: saving }}
                  >
                    <Text style={styles.secondaryBtnText}>
                      Ignore Tap (Dismiss)
                    </Text>
                  </Pressable>
                </>
              ) : null}

              {mode === "edit" && onDelete ? (
                <Pressable
                  onPress={() => void handleConfirmDelete()}
                  disabled={saving}
                  style={({ pressed }) => [
                    styles.secondaryBtn,
                    pressed && !saving && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Delete entry"
                  accessibilityState={{ disabled: saving }}
                >
                  <Text style={styles.dangerBtnText}>Delete Entry</Text>
                </Pressable>
              ) : null}
              </View>
              </View>
            ) : null}
        <NumericKeyboardDoneBar nativeID={AMOUNT_ACCESSORY_ID} />
      </KeyboardAvoidingView>
      {confirmDiscardOpen ? (
        <View style={styles.discardBackdrop} accessibilityViewIsModal>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setConfirmDiscardOpen(false)}
            accessibilityRole="button"
            accessibilityLabel="Dismiss confirmation dialog"
          />
          <View style={styles.discardCard} accessibilityRole="alert">
            <Text style={styles.discardTitle}>Discard changes?</Text>
            <Text style={styles.discardMessage}>
              Your unsaved edits will be lost.
            </Text>
            <View style={styles.discardActions}>
              <Pressable
                onPress={() => setConfirmDiscardOpen(false)}
                style={({ pressed }) => [
                  styles.discardKeepBtn,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Keep Editing"
              >
                <Text style={styles.discardKeepText}>Keep Editing</Text>
              </Pressable>
              <Pressable
                onPress={handleForceClose}
                style={({ pressed }) => [
                  styles.discardConfirmBtn,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Discard"
              >
                <Text style={styles.discardConfirmText}>Discard</Text>
              </Pressable>
            </View>
          </View>
        </View>
      ) : null}
      </SafeAreaView>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.bg, position: "relative" },
  discardBackdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 40,
    backgroundColor: COLORS.scrim,
    alignItems: "center",
    justifyContent: "center",
    padding: SPACING.xl,
  },
  discardCard: {
    width: "100%",
    maxWidth: 320,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    padding: SPACING.xl,
    gap: SPACING.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOWS.elevated,
  },
  discardTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: COLORS.ink,
    textAlign: "center",
  },
  discardMessage: {
    fontSize: 14,
    color: COLORS.inkMuted,
    textAlign: "center",
    lineHeight: 20,
    marginBottom: SPACING.sm,
  },
  discardActions: {
    flexDirection: "row",
    gap: SPACING.sm,
  },
  discardKeepBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: SPACING.sm,
  },
  discardKeepText: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.ink,
  },
  discardConfirmBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.danger,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: SPACING.sm,
  },
  discardConfirmText: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.white,
  },
  scroll: { flex: 1, width: "100%" },
  scrollContent: {
    width: "100%",
    maxWidth: LAYOUT.pageMaxWidth,
    alignSelf: "center",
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
  warnBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    backgroundColor: COLORS.warningSoft,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
  },
  warnText: { flex: 1, color: COLORS.warning, fontSize: 13, fontWeight: "600" },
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
  segBtnRefundActive: { backgroundColor: COLORS.surface, ...SHADOWS.pill },
  segBtnTogetherActive: { backgroundColor: COLORS.surface, ...SHADOWS.pill },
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
  inputReadOnly: {
    backgroundColor: COLORS.surfaceSubtle,
    borderColor: COLORS.surfaceSubtle,
  },
  textReadOnly: {
    color: COLORS.inkSecondary,
  },
  inputError: {
    borderColor: COLORS.danger,
  },
  fieldError: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.danger,
    marginTop: 1,
  },
  dateLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  dateChips: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  dateChip: {
    minHeight: 30,
    paddingHorizontal: 10,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  dateChipActive: {
    backgroundColor: COLORS.primarySoft,
    borderWidth: 1,
    borderColor: COLORS.primaryBorder,
  },
  dateChipText: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  dateChipTextActive: {
    color: COLORS.primaryText,
  },
  datePreview: {
    fontSize: 12,
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  footer: {
    padding: SPACING.lg,
    paddingBottom: SPACING.md,
    backgroundColor: COLORS.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.separator,
  },
  footerInner: {
    width: "100%",
    maxWidth: LAYOUT.pageMaxWidth,
    alignSelf: "center",
    gap: SPACING.sm,
  },
  footerDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
    marginTop: SPACING.xs,
  },
  pressed: { opacity: 0.7 },
  primaryBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: RADIUS.md,
    minHeight: 52,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnBusy: {
    backgroundColor: COLORS.primaryBusy,
    opacity: 1,
  },
  refundBtn: { backgroundColor: COLORS.success },
  refundBtnBusy: {
    backgroundColor: COLORS.successBusy,
    opacity: 1,
  },
  savingInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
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
