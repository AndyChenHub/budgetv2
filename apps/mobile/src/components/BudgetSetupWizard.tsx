import { Ionicons } from "@expo/vector-icons";
import {
  MAX_HOUSEHOLD_CATEGORIES,
  PROTECTED_CATEGORY,
  centsToDecimalNumber,
  formatCents,
  normalizeCategoryName,
  parseCurrencyToCents,
  type BudgetScope,
  type BudgetTransaction,
  type Household,
  type Member,
  type RecurringItem,
  type YearlySavingsGoal,
} from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { SaveRecurringItemValues } from "../context/BudgetContext";
import { getCategoryVisual } from "../lib/categories";
import { getLocalTodayIso } from "../lib/id";
import {
  DEFAULT_YEARLY_SAVINGS_GOAL,
  MIN_GOAL_CENTS,
  computeYearlySavingsGoalProgress,
  formatYtdPeriodLabel,
} from "../lib/savingsGoal";
import {
  TOGETHER_ACCENT,
  computeYearlyCashflow,
  getMemberSummaryColors,
} from "../lib/summary";
import { canEditRecurringItem } from "../lib/transactions";
import { COLORS, RADIUS, SHADOWS, SPACING } from "../theme";

interface BudgetSetupWizardProps {
  household: Household;
  members: ReadonlyArray<Member>;
  activeMember: Member;
  transactions: ReadonlyArray<BudgetTransaction>;
  recurringItems: ReadonlyArray<RecurringItem>;
  /** True when re-opened manually from Settings (Skip closes without altering completion state). */
  isRerun?: boolean;
  onAddCategory: (name: string) => Promise<void>;
  onDeleteCategory: (name: string) => Promise<void>;
  onSaveRecurringItem: (values: SaveRecurringItemValues) => Promise<void>;
  onDeleteRecurringItem: (itemId: string) => Promise<void>;
  onSetCategoryBudget: (
    memberId: string,
    categoryType: string,
    budgetCents: number,
  ) => Promise<void>;
  onSetSharedCategoryBudget: (
    categoryType: string,
    budgetCents: number,
  ) => Promise<void>;
  onUpdateSavingsGoal: (next: YearlySavingsGoal) => Promise<void>;
  onComplete: () => Promise<void>;
  onClose?: () => void;
}

const TOTAL_STEPS = 5;

const INCOME_PRESETS = ["Salary", "Side Income", "Bonus", "Rental Income"];
const EXPENSE_PRESETS = [
  "Rent / Mortgage",
  "Electricity",
  "Internet",
  "Phone",
  "Insurance",
  "Gym",
  "Subscriptions",
];

function formatDraft(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents <= 0) return "";
  return cents % 100 === 0
    ? String(cents / 100)
    : centsToDecimalNumber(cents).toFixed(2);
}

function parseNonNegativeCents(raw: string): number | null {
  const trimmed = raw.trim();
  const stripped = trimmed.replace(/[$,\s]/g, "");
  if (stripped === "" || /^0+(?:\.0{1,2})?$/.test(stripped)) {
    return 0;
  }
  try {
    return parseCurrencyToCents(trimmed);
  } catch {
    return null;
  }
}

/**
 * Full-screen one-time onboarding flow walking each household member through
 * shared categories, monthly recurring income, recurring fixed expenses,
 * Personal & Together monthly category budgets, and the joint yearly savings goal.
 */
export function BudgetSetupWizard({
  household,
  members,
  activeMember,
  transactions,
  recurringItems,
  isRerun = false,
  onAddCategory,
  onDeleteCategory,
  onSaveRecurringItem,
  onDeleteRecurringItem,
  onSetCategoryBudget,
  onSetSharedCategoryBudget,
  onUpdateSavingsGoal,
  onComplete,
  onClose,
}: BudgetSetupWizardProps) {
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Step 1: Categories
  const [catInput, setCatInput] = useState("");

  // Step 2: Recurring Monthly Income
  const [incomeName, setIncomeName] = useState("");
  const [incomeAmount, setIncomeAmount] = useState("");
  const [incomeScope, setIncomeScope] = useState<BudgetScope>("personal");

  // Step 3: Recurring Monthly Expenses
  const [expenseName, setExpenseName] = useState("");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [expenseScope, setExpenseScope] = useState<BudgetScope>("together");

  // Step 4: Monthly Category Budgets (keep Personal & Together drafts independent)
  const [budgetTab, setBudgetTab] = useState<BudgetScope>("personal");
  const [personalDrafts, setPersonalDrafts] = useState<Record<string, string>>(
    () =>
      Object.fromEntries(
        household.categories.map((c) => [
          c,
          formatDraft(activeMember.categoryBudgets?.[c] ?? 0),
        ]),
      ),
  );
  const [togetherDrafts, setTogetherDrafts] = useState<Record<string, string>>(
    () =>
      Object.fromEntries(
        household.categories.map((c) => [
          c,
          formatDraft(household.sharedCategoryBudgets?.[c] ?? 0),
        ]),
      ),
  );

  // Keep draft maps populated whenever categories are added in Step 1.
  useEffect(() => {
    setPersonalDrafts((prev) => {
      const next = { ...prev };
      for (const c of household.categories) {
        if (!(c in next)) {
          next[c] = formatDraft(activeMember.categoryBudgets?.[c] ?? 0);
        }
      }
      return next;
    });
    setTogetherDrafts((prev) => {
      const next = { ...prev };
      for (const c of household.categories) {
        if (!(c in next)) {
          next[c] = formatDraft(household.sharedCategoryBudgets?.[c] ?? 0);
        }
      }
      return next;
    });
  }, [household.categories, activeMember.categoryBudgets, household.sharedCategoryBudgets]);

  // Step 5: Joint Yearly Savings Goal
  const [goalName, setGoalName] = useState(
    household.yearlySavingsGoal.name || DEFAULT_YEARLY_SAVINGS_GOAL.name,
  );
  const [goalTarget, setGoalTarget] = useState(
    formatDraft(household.yearlySavingsGoal.targetCents),
  );
  const [goalAuto, setGoalAuto] = useState(
    household.yearlySavingsGoal.savedOverrideCents === null,
  );
  const [goalSavedOverride, setGoalSavedOverride] = useState(
    household.yearlySavingsGoal.savedOverrideCents !== null
      ? formatDraft(household.yearlySavingsGoal.savedOverrideCents)
      : "",
  );

  const memberMap = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members],
  );
  const firstName = activeMember.displayName.split(/\s+/)[0] || activeMember.displayName;
  const currency = household.currencyCode;

  const incomeItems = useMemo(
    () => recurringItems.filter((i) => i.kind === "income"),
    [recurringItems],
  );
  const expenseItems = useMemo(
    () => recurringItems.filter((i) => i.kind === "expense"),
    [recurringItems],
  );
  const totalMonthlyIncomeCents = useMemo(
    () =>
      incomeItems.reduce((sum, i) => (i.isActive ? sum + i.amountCents : sum), 0),
    [incomeItems],
  );
  const totalMonthlyExpenseCents = useMemo(
    () =>
      expenseItems.reduce((sum, i) => (i.isActive ? sum + i.amountCents : sum), 0),
    [expenseItems],
  );

  const activeDrafts = budgetTab === "together" ? togetherDrafts : personalDrafts;
  const setActiveDrafts =
    budgetTab === "together" ? setTogetherDrafts : setPersonalDrafts;
  const activeBudgetDraftTotal = useMemo(
    () =>
      household.categories.reduce((sum, c) => {
        const parsed = parseNonNegativeCents(activeDrafts[c] ?? "");
        return sum + (parsed ?? 0);
      }, 0),
    [household.categories, activeDrafts],
  );

  const todayIso = getLocalTodayIso();
  const currentYear = Number(todayIso.slice(0, 4));
  const currentMonthNum = Number(todayIso.slice(5, 7));

  const jointYtdCashflow = useMemo(
    () =>
      computeYearlyCashflow(
        transactions,
        recurringItems,
        currentYear,
        currentMonthNum,
        "all",
      ),
    [transactions, recurringItems, currentYear, currentMonthNum],
  );

  const previewGoalTarget =
    parseNonNegativeCents(goalTarget) ?? household.yearlySavingsGoal.targetCents;
  const previewGoalOverride = goalAuto
    ? null
    : (parseNonNegativeCents(goalSavedOverride) ?? 0);
  const previewGoal = useMemo(
    () =>
      computeYearlySavingsGoalProgress(
        {
          name: goalName.trim() || DEFAULT_YEARLY_SAVINGS_GOAL.name,
          targetCents: Math.max(MIN_GOAL_CENTS, previewGoalTarget),
          savedOverrideCents: previewGoalOverride,
          scope: "all",
        },
        jointYtdCashflow.ytdNetSavingsCents,
        {
          year: currentYear,
          throughMonth: currentMonthNum,
          hasIncomeConfigured: jointYtdCashflow.hasIncomeConfigured,
        },
      ),
    [
      goalName,
      previewGoalTarget,
      previewGoalOverride,
      jointYtdCashflow.ytdNetSavingsCents,
      jointYtdCashflow.hasIncomeConfigured,
      currentYear,
      currentMonthNum,
    ],
  );

  async function handleAddCat() {
    const clean = normalizeCategoryName(catInput);
    if (!clean) {
      setError("Enter a category name first.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onAddCategory(clean);
      setCatInput("");
      void Haptics.selectionAsync().catch(() => undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add category.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveCat(cat: string) {
    setBusy(true);
    setError(null);
    try {
      await onDeleteCategory(cat);
      void Haptics.selectionAsync().catch(() => undefined);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not delete category.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function saveDraftRecurring(kind: "income" | "expense"): Promise<boolean> {
    const rawName = kind === "income" ? incomeName : expenseName;
    const rawAmount = kind === "income" ? incomeAmount : expenseAmount;
    const scope = kind === "income" ? incomeScope : expenseScope;
    const cleanName = rawName.trim();
    const cleanAmt = rawAmount.trim();
    if (!cleanName && !cleanAmt) return true;
    if (!cleanName) {
      setError(
        `Enter a name for the monthly ${kind} before continuing (or clear the amount).`,
      );
      return false;
    }
    let cents: number;
    try {
      cents = parseCurrencyToCents(cleanAmt);
    } catch {
      setError(`Enter a valid monthly ${kind} amount greater than $0.00.`);
      return false;
    }
    if (cents <= 0) {
      setError(`Monthly ${kind} amount must be greater than $0.00.`);
      return false;
    }
    setBusy(true);
    setError(null);
    try {
      await onSaveRecurringItem({
        kind,
        budgetScope: scope,
        name: cleanName,
        amountCents: cents,
        isActive: true,
      });
      if (kind === "income") {
        setIncomeName("");
        setIncomeAmount("");
      } else {
        setExpenseName("");
        setExpenseAmount("");
      }
      void Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
      return true;
    } catch (err) {
      setError(
        err instanceof Error ? err.message : `Could not add monthly ${kind}.`,
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteRecurring(id: string) {
    setBusy(true);
    setError(null);
    try {
      await onDeleteRecurringItem(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete item.");
    } finally {
      setBusy(false);
    }
  }

  async function saveAllBudgetDrafts(): Promise<boolean> {
    const personalUpdates: Array<{ cat: string; cents: number }> = [];
    const togetherUpdates: Array<{ cat: string; cents: number }> = [];

    for (const cat of household.categories) {
      const label = getCategoryVisual(cat).label;
      const pParsed = parseNonNegativeCents(personalDrafts[cat] ?? "");
      if (pParsed === null) {
        setBudgetTab("personal");
        setError(`Enter 0 or a valid amount for ${firstName}'s ${label} cap.`);
        return false;
      }
      if (pParsed !== (activeMember.categoryBudgets?.[cat] ?? 0)) {
        personalUpdates.push({ cat, cents: pParsed });
      }

      const tParsed = parseNonNegativeCents(togetherDrafts[cat] ?? "");
      if (tParsed === null) {
        setBudgetTab("together");
        setError(`Enter 0 or a valid amount for Together's ${label} cap.`);
        return false;
      }
      if (tParsed !== (household.sharedCategoryBudgets?.[cat] ?? 0)) {
        togetherUpdates.push({ cat, cents: tParsed });
      }
    }

    if (personalUpdates.length === 0 && togetherUpdates.length === 0) {
      return true;
    }

    setBusy(true);
    setError(null);
    try {
      for (const u of personalUpdates) {
        await onSetCategoryBudget(activeMember.id, u.cat, u.cents);
      }
      for (const u of togetherUpdates) {
        await onSetSharedCategoryBudget(u.cat, u.cents);
      }
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save budgets.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleNext() {
    if (busy) return;
    setError(null);

    if (step === 0 && catInput.trim().length > 0) {
      const clean = normalizeCategoryName(catInput);
      if (
        clean.length > 0 &&
        !household.categories.some((c) => c.trim().toUpperCase() === clean)
      ) {
        await handleAddCat();
      }
    }
    if (step === 1) {
      const ok = await saveDraftRecurring("income");
      if (!ok) return;
    }
    if (step === 2) {
      const ok = await saveDraftRecurring("expense");
      if (!ok) return;
    }
    if (step === 3) {
      const ok = await saveAllBudgetDrafts();
      if (!ok) return;
    }
    if (step < TOTAL_STEPS - 1) {
      setStep((s) => s + 1);
      return;
    }

    // Final step: save joint yearly savings goal and mark one-time setup done.
    const targetCents = parseNonNegativeCents(goalTarget);
    if (targetCents === null || targetCents < MIN_GOAL_CENTS) {
      setError("Enter a joint yearly savings target of at least $1.00.");
      return;
    }
    let overrideCents: number | null = null;
    if (!goalAuto) {
      const parsed = parseNonNegativeCents(goalSavedOverride);
      if (parsed === null) {
        setError("Enter 0 or a valid positive amount saved so far.");
        return;
      }
      overrideCents = parsed;
    }

    setBusy(true);
    try {
      await onUpdateSavingsGoal({
        name: goalName.trim() || DEFAULT_YEARLY_SAVINGS_GOAL.name,
        targetCents,
        savedOverrideCents: overrideCents,
        scope: "all",
      });
      await onComplete();
      void Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not finish setup.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSkip() {
    if (busy) return;
    if (isRerun && onClose) {
      onClose();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onComplete();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not dismiss setup.");
    } finally {
      setBusy(false);
    }
  }

  function renderRecurringList(items: ReadonlyArray<RecurringItem>) {
    if (items.length === 0) return null;
    return (
      <View style={styles.listCard}>
        {items.map((item, idx) => {
          const owner = memberMap.get(item.memberId);
          const isTogether = item.budgetScope === "together";
          const editable = canEditRecurringItem(item, activeMember.id);
          const accent = isTogether
            ? TOGETHER_ACCENT
            : owner
              ? getMemberSummaryColors(owner)
              : null;
          const isLast = idx === items.length - 1;
          return (
            <View
              key={item.id}
              style={[styles.listRow, !isLast && styles.listRowDivider]}
            >
              <View
                style={[
                  styles.dot,
                  { backgroundColor: accent?.color ?? COLORS.inkMuted },
                ]}
              />
              <View style={styles.listMid}>
                <Text style={styles.listTitle} numberOfLines={1}>
                  {item.name}
                </Text>
                <Text style={styles.listMeta}>
                  {isTogether ? "Together" : (owner?.displayName ?? "Personal")}
                  {!editable ? " · View only" : ""}
                </Text>
              </View>
              <Text
                style={[
                  styles.listAmt,
                  item.kind === "income" && styles.incomeText,
                ]}
              >
                {item.kind === "income" ? "+" : "−"}
                {formatCents(item.amountCents, currency)}
              </Text>
              {editable ? (
                <Pressable
                  onPress={() => void handleDeleteRecurring(item.id)}
                  disabled={busy}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${item.name}`}
                >
                  <Ionicons
                    name="close-circle"
                    size={19}
                    color={COLORS.inkSubtle}
                  />
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={styles.flexOne}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        {/* Top bar + segmented step rail */}
        <View style={styles.topBar}>
          <Text style={styles.stepCounter}>
            Step {step + 1} of {TOTAL_STEPS}
          </Text>
          <Pressable
            onPress={() => void handleSkip()}
            disabled={busy}
            hitSlop={10}
            accessibilityRole="button"
          >
            <Text style={styles.skipText}>{isRerun ? "Close" : "Skip"}</Text>
          </Pressable>
        </View>
        <View style={styles.progressRail}>
          {Array.from({ length: TOTAL_STEPS }).map((_, idx) => (
            <View
              key={idx}
              style={[
                styles.progressSeg,
                idx <= step && styles.progressSegActive,
              ]}
            />
          ))}
        </View>

        <ScrollView
          contentContainerStyle={styles.body}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {step === 0 ? (
            <>
              <Text style={styles.heading}>Welcome, {firstName}</Text>
              <Text style={styles.sub}>
                Let&apos;s set up your budget once. First, review the shared
                spending categories — you can edit these anytime in Settings.
              </Text>

              <View style={styles.inlineAddRow}>
                <TextInput
                  value={catInput}
                  onChangeText={(t) => {
                    setCatInput(t);
                    setError(null);
                  }}
                  placeholder="Add category (e.g. Pets, Utilities)"
                  placeholderTextColor={COLORS.inkMuted}
                  maxLength={40}
                  editable={
                    !busy &&
                    household.categories.length < MAX_HOUSEHOLD_CATEGORIES
                  }
                  onSubmitEditing={() => void handleAddCat()}
                  returnKeyType="done"
                  style={styles.textInputFlex}
                />
                <Pressable
                  onPress={() => void handleAddCat()}
                  disabled={busy || catInput.trim().length === 0}
                  style={[
                    styles.inlineAddBtn,
                    (busy || catInput.trim().length === 0) &&
                      styles.btnDisabled,
                  ]}
                  accessibilityRole="button"
                >
                  <Ionicons name="add" size={18} color={COLORS.white} />
                  <Text style={styles.inlineAddBtnText}>Add</Text>
                </Pressable>
              </View>

              <View style={styles.chipGrid}>
                {household.categories.map((cat) => {
                  const vis = getCategoryVisual(cat);
                  const isProtected =
                    cat.trim().toUpperCase() === PROTECTED_CATEGORY;
                  return (
                    <View
                      key={cat}
                      style={[
                        styles.catPill,
                        { backgroundColor: vis.bg, borderColor: vis.bg },
                      ]}
                    >
                      <Ionicons name={vis.icon} size={15} color={vis.color} />
                      <Text style={[styles.catPillText, { color: vis.color }]}>
                        {vis.label}
                      </Text>
                      {!isProtected ? (
                        <Pressable
                          onPress={() => void handleRemoveCat(cat)}
                          disabled={busy}
                          hitSlop={6}
                          accessibilityRole="button"
                          accessibilityLabel={`Remove ${vis.label}`}
                        >
                          <Ionicons
                            name="close"
                            size={14}
                            color={vis.color}
                          />
                        </Pressable>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            </>
          ) : null}

          {step === 1 ? (
            <>
              <View style={styles.headingRow}>
                <Text style={styles.heading}>Monthly Income</Text>
                {totalMonthlyIncomeCents > 0 ? (
                  <Text style={[styles.totalBadge, styles.incomeBadge]}>
                    +{formatCents(totalMonthlyIncomeCents, currency)} / mo
                  </Text>
                ) : null}
              </View>
              <Text style={styles.sub}>
                Add {firstName}&apos;s regular take-home monthly income so
                cashflow and your joint yearly savings goal calculate accurately.
              </Text>

              <View style={styles.presetRow}>
                {INCOME_PRESETS.map((preset) => (
                  <Pressable
                    key={preset}
                    onPress={() => {
                      setIncomeName(preset);
                      setError(null);
                    }}
                    style={styles.presetChip}
                  >
                    <Text style={styles.presetChipText}>{preset}</Text>
                  </Pressable>
                ))}
              </View>

              <View style={styles.formCard}>
                <View style={styles.segment}>
                  {(
                    [
                      { key: "personal", label: `${firstName} (Personal)` },
                      { key: "together", label: "Together (Joint)" },
                    ] as const
                  ).map((opt) => {
                    const active = incomeScope === opt.key;
                    return (
                      <Pressable
                        key={opt.key}
                        onPress={() => setIncomeScope(opt.key)}
                        style={[styles.segBtn, active && styles.segBtnActive]}
                      >
                        <Text
                          style={[
                            styles.segText,
                            active && styles.segTextActive,
                          ]}
                        >
                          {opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <TextInput
                  value={incomeName}
                  onChangeText={(t) => {
                    setIncomeName(t);
                    setError(null);
                  }}
                  placeholder="Source name (e.g. Salary)"
                  placeholderTextColor={COLORS.inkMuted}
                  maxLength={120}
                  style={styles.fieldInput}
                />

                <View style={styles.inlineAddRow}>
                  <View style={styles.moneyInputWrap}>
                    <Text style={styles.moneyPrefix}>$</Text>
                    <TextInput
                      value={incomeAmount}
                      onChangeText={(t) => {
                        setIncomeAmount(t);
                        setError(null);
                      }}
                      placeholder="0.00 / month"
                      placeholderTextColor={COLORS.inkMuted}
                      keyboardType="decimal-pad"
                      style={styles.moneyInput}
                    />
                  </View>
                  <Pressable
                    onPress={() => void saveDraftRecurring("income")}
                    disabled={
                      busy ||
                      !incomeName.trim() ||
                      !incomeAmount.trim()
                    }
                    style={[
                      styles.inlineAddBtn,
                      (busy || !incomeName.trim() || !incomeAmount.trim()) &&
                        styles.btnDisabled,
                    ]}
                    accessibilityRole="button"
                  >
                    <Ionicons name="add" size={18} color={COLORS.white} />
                    <Text style={styles.inlineAddBtnText}>Add</Text>
                  </Pressable>
                </View>
              </View>

              {renderRecurringList(incomeItems)}
            </>
          ) : null}

          {step === 2 ? (
            <>
              <View style={styles.headingRow}>
                <Text style={styles.heading}>Fixed Monthly Bills</Text>
                {totalMonthlyExpenseCents > 0 ? (
                  <Text style={styles.totalBadge}>
                    −{formatCents(totalMonthlyExpenseCents, currency)} / mo
                  </Text>
                ) : null}
              </View>
              <Text style={styles.sub}>
                Add recurring monthly expenses like rent, internet, phone, or
                subscriptions. Tag shared bills as Together so both of you see
                them.
              </Text>

              <View style={styles.presetRow}>
                {EXPENSE_PRESETS.map((preset) => (
                  <Pressable
                    key={preset}
                    onPress={() => {
                      setExpenseName(preset);
                      setError(null);
                    }}
                    style={styles.presetChip}
                  >
                    <Text style={styles.presetChipText}>{preset}</Text>
                  </Pressable>
                ))}
              </View>

              <View style={styles.formCard}>
                <View style={styles.segment}>
                  {(
                    [
                      { key: "together", label: "Together (Shared)" },
                      { key: "personal", label: `${firstName} (Personal)` },
                    ] as const
                  ).map((opt) => {
                    const active = expenseScope === opt.key;
                    return (
                      <Pressable
                        key={opt.key}
                        onPress={() => setExpenseScope(opt.key)}
                        style={[styles.segBtn, active && styles.segBtnActive]}
                      >
                        <Text
                          style={[
                            styles.segText,
                            active && styles.segTextActive,
                          ]}
                        >
                          {opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <TextInput
                  value={expenseName}
                  onChangeText={(t) => {
                    setExpenseName(t);
                    setError(null);
                  }}
                  placeholder="Expense name (e.g. Rent)"
                  placeholderTextColor={COLORS.inkMuted}
                  maxLength={120}
                  style={styles.fieldInput}
                />

                <View style={styles.inlineAddRow}>
                  <View style={styles.moneyInputWrap}>
                    <Text style={styles.moneyPrefix}>$</Text>
                    <TextInput
                      value={expenseAmount}
                      onChangeText={(t) => {
                        setExpenseAmount(t);
                        setError(null);
                      }}
                      placeholder="0.00 / month"
                      placeholderTextColor={COLORS.inkMuted}
                      keyboardType="decimal-pad"
                      style={styles.moneyInput}
                    />
                  </View>
                  <Pressable
                    onPress={() => void saveDraftRecurring("expense")}
                    disabled={
                      busy ||
                      !expenseName.trim() ||
                      !expenseAmount.trim()
                    }
                    style={[
                      styles.inlineAddBtn,
                      (busy || !expenseName.trim() || !expenseAmount.trim()) &&
                        styles.btnDisabled,
                    ]}
                    accessibilityRole="button"
                  >
                    <Ionicons name="add" size={18} color={COLORS.white} />
                    <Text style={styles.inlineAddBtnText}>Add</Text>
                  </Pressable>
                </View>
              </View>

              {renderRecurringList(expenseItems)}
            </>
          ) : null}

          {step === 3 ? (
            <>
              <View style={styles.headingRow}>
                <Text style={styles.heading}>Monthly Budgets</Text>
                <Text style={styles.totalBadge}>
                  {formatCents(activeBudgetDraftTotal, currency)} / mo
                </Text>
              </View>
              <Text style={styles.sub}>
                Set monthly spending caps for both {firstName} (Personal) and
                Together. Any category left at $0 turns red if anything is spent.
              </Text>

              <View style={styles.segment}>
                {(
                  [
                    { key: "personal", label: `${firstName} (Personal)` },
                    { key: "together", label: "Together (Shared)" },
                  ] as const
                ).map((opt) => {
                  const active = budgetTab === opt.key;
                  return (
                    <Pressable
                      key={opt.key}
                      onPress={() => setBudgetTab(opt.key)}
                      style={[styles.segBtn, active && styles.segBtnActive]}
                    >
                      <Text
                        style={[styles.segText, active && styles.segTextActive]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.listCard}>
                {household.categories.map((cat, idx) => {
                  const vis = getCategoryVisual(cat);
                  const isLast = idx === household.categories.length - 1;
                  return (
                    <View
                      key={cat}
                      style={[
                        styles.budgetRow,
                        !isLast && styles.listRowDivider,
                      ]}
                    >
                      <View
                        style={[
                          styles.budgetIcon,
                          { backgroundColor: vis.bg },
                        ]}
                      >
                        <Ionicons name={vis.icon} size={16} color={vis.color} />
                      </View>
                      <Text style={styles.budgetLabel} numberOfLines={1}>
                        {vis.label}
                      </Text>
                      <View style={styles.budgetBox}>
                        <Text style={styles.moneyPrefix}>$</Text>
                        <TextInput
                          value={activeDrafts[cat] ?? ""}
                          onChangeText={(t) => {
                            setActiveDrafts((prev) => ({ ...prev, [cat]: t }));
                            setError(null);
                          }}
                          placeholder="0"
                          placeholderTextColor={COLORS.inkMuted}
                          keyboardType="decimal-pad"
                          style={styles.budgetInput}
                        />
                      </View>
                    </View>
                  );
                })}
              </View>
            </>
          ) : null}

          {step === 4 ? (
            <>
              <Text style={styles.heading}>Joint Yearly Goal</Text>
              <Text style={styles.sub}>
                Shared across your whole household (Personal + Together combined)
                for {currentYear}.
              </Text>

              <View style={styles.previewCard}>
                <View style={styles.previewTop}>
                  <Text style={styles.previewTitle} numberOfLines={1}>
                    {previewGoal.name}
                  </Text>
                  <Text style={styles.previewPct}>{previewGoal.percent}%</Text>
                </View>
                <View style={styles.previewTrack}>
                  <View
                    style={[
                      styles.previewFill,
                      { width: `${previewGoal.barPercent}%` },
                    ]}
                  />
                </View>
                <Text style={styles.previewFoot}>
                  {previewGoal.needsIncomeSetup
                    ? `Add monthly income on Step 2 to auto-track ${formatYtdPeriodLabel(currentYear, currentMonthNum)}`
                    : previewGoal.deficitCents > 0
                      ? `−${formatCents(previewGoal.deficitCents, currency)} net (${previewGoal.periodLabel}) · Target ${formatCents(previewGoal.targetCents, currency)}`
                      : `${formatCents(previewGoal.savedCents, currency)} of ${formatCents(previewGoal.targetCents, currency)} (${previewGoal.periodLabel})`}
                </Text>
              </View>

              <View style={styles.formCard}>
                <View style={styles.fieldGroup}>
                  <Text style={styles.fieldLabel}>Goal Name</Text>
                  <TextInput
                    value={goalName}
                    onChangeText={(t) => {
                      setGoalName(t);
                      setError(null);
                    }}
                    placeholder="Joint Yearly Savings Goal"
                    placeholderTextColor={COLORS.inkMuted}
                    maxLength={60}
                    style={styles.fieldInput}
                  />
                </View>

                <View style={styles.fieldGroup}>
                  <Text style={styles.fieldLabel}>
                    Yearly Target ({currency})
                  </Text>
                  <View style={styles.moneyInputWrap}>
                    <Text style={styles.moneyPrefix}>$</Text>
                    <TextInput
                      value={goalTarget}
                      onChangeText={(t) => {
                        setGoalTarget(t);
                        setError(null);
                      }}
                      placeholder="12000"
                      placeholderTextColor={COLORS.inkMuted}
                      keyboardType="decimal-pad"
                      style={styles.moneyInput}
                    />
                  </View>
                </View>

                <View style={styles.segment}>
                  <Pressable
                    onPress={() => setGoalAuto(true)}
                    style={[styles.segBtn, goalAuto && styles.segBtnActive]}
                  >
                    <Text
                      style={[styles.segText, goalAuto && styles.segTextActive]}
                    >
                      Auto (Joint YTD net)
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setGoalAuto(false)}
                    style={[styles.segBtn, !goalAuto && styles.segBtnActive]}
                  >
                    <Text
                      style={[
                        styles.segText,
                        !goalAuto && styles.segTextActive,
                      ]}
                    >
                      Custom saved
                    </Text>
                  </Pressable>
                </View>

                {!goalAuto ? (
                  <View style={styles.fieldGroup}>
                    <Text style={styles.fieldLabel}>
                      Saved So Far in {currentYear} ({currency})
                    </Text>
                    <View style={styles.moneyInputWrap}>
                      <Text style={styles.moneyPrefix}>$</Text>
                      <TextInput
                        value={goalSavedOverride}
                        onChangeText={(t) => {
                          setGoalSavedOverride(t);
                          setError(null);
                        }}
                        placeholder="0"
                        placeholderTextColor={COLORS.inkMuted}
                        keyboardType="decimal-pad"
                        style={styles.moneyInput}
                      />
                    </View>
                  </View>
                ) : null}
              </View>
            </>
          ) : null}

          {error ? (
            <View style={styles.errorBox} accessibilityRole="alert">
              <Ionicons
                name="alert-circle-outline"
                size={16}
                color={COLORS.danger}
              />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}
        </ScrollView>

        <View style={styles.footer}>
          {step > 0 ? (
            <Pressable
              onPress={() => {
                setError(null);
                setStep((s) => Math.max(0, s - 1));
              }}
              disabled={busy}
              style={styles.backBtn}
              accessibilityRole="button"
            >
              <Text style={styles.backBtnText}>Back</Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => void handleNext()}
            disabled={busy}
            style={[styles.primaryBtn, busy && styles.btnDisabled]}
            accessibilityRole="button"
          >
            {busy ? (
              <ActivityIndicator size="small" color={COLORS.white} />
            ) : (
              <Text style={styles.primaryBtnText}>
                {step === TOTAL_STEPS - 1 ? "Finish Setup" : "Continue"}
              </Text>
            )}
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  flexOne: { flex: 1 },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: 10,
  },
  stepCounter: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkMuted,
  },
  skipText: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.primary,
  },
  progressRail: {
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
  },
  progressSeg: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    backgroundColor: COLORS.border,
  },
  progressSegActive: {
    backgroundColor: COLORS.ink,
  },
  body: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    paddingBottom: 32,
    gap: SPACING.md,
  },
  headingRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  heading: {
    fontSize: 28,
    fontWeight: "800",
    color: COLORS.ink,
    letterSpacing: -0.6,
  },
  totalBadge: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.ink,
    backgroundColor: COLORS.surface,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    overflow: "hidden",
    fontVariant: ["tabular-nums"],
  },
  incomeBadge: {
    color: COLORS.success,
    backgroundColor: COLORS.successSoft,
  },
  sub: {
    fontSize: 14.5,
    color: COLORS.inkMuted,
    lineHeight: 20,
  },
  inlineAddRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  textInputFlex: {
    flex: 1,
    minHeight: 46,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 14,
    fontSize: 15,
    color: COLORS.ink,
  },
  inlineAddBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    minHeight: 46,
    paddingHorizontal: 16,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.ink,
  },
  inlineAddBtnText: {
    fontSize: 14,
    fontWeight: "700",
    color: COLORS.white,
  },
  btnDisabled: {
    opacity: 0.45,
  },
  chipGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  catPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  catPillText: {
    fontSize: 13.5,
    fontWeight: "700",
  },
  presetRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 7,
  },
  presetChip: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
  },
  presetChipText: {
    fontSize: 12.5,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  formCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    padding: SPACING.md,
    gap: SPACING.sm + 2,
    ...SHADOWS.card,
  },
  segment: {
    flexDirection: "row",
    backgroundColor: COLORS.surfaceSubtle,
    borderRadius: RADIUS.md,
    padding: 3,
    gap: 3,
  },
  segBtn: {
    flex: 1,
    minHeight: 36,
    borderRadius: RADIUS.sm,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
  },
  segBtnActive: {
    backgroundColor: COLORS.surface,
    ...SHADOWS.pill,
  },
  segText: {
    fontSize: 12.5,
    fontWeight: "600",
    color: COLORS.inkMuted,
  },
  segTextActive: {
    color: COLORS.ink,
    fontWeight: "700",
  },
  fieldGroup: {
    gap: 5,
  },
  fieldLabel: {
    fontSize: 12.5,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  fieldInput: {
    minHeight: 46,
    backgroundColor: COLORS.bg,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 13,
    fontSize: 15,
    color: COLORS.ink,
  },
  moneyInputWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    minHeight: 46,
    backgroundColor: COLORS.bg,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 13,
    gap: 4,
  },
  moneyPrefix: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.inkMuted,
  },
  moneyInput: {
    flex: 1,
    fontSize: 16,
    fontWeight: "700",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  listCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    overflow: "hidden",
    ...SHADOWS.card,
  },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  listRowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.divider,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  listMid: {
    flex: 1,
    gap: 1,
  },
  listTitle: {
    fontSize: 14.5,
    fontWeight: "600",
    color: COLORS.ink,
  },
  listMeta: {
    fontSize: 12,
    color: COLORS.inkMuted,
  },
  listAmt: {
    fontSize: 14.5,
    fontWeight: "700",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  incomeText: {
    color: COLORS.success,
  },
  budgetRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  budgetIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  budgetLabel: {
    flex: 1,
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.ink,
  },
  budgetBox: {
    flexDirection: "row",
    alignItems: "center",
    width: 108,
    minHeight: 38,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    gap: 3,
  },
  budgetInput: {
    flex: 1,
    fontSize: 15,
    fontWeight: "700",
    color: COLORS.ink,
    textAlign: "right",
    fontVariant: ["tabular-nums"],
  },
  previewCard: {
    backgroundColor: COLORS.obsidian,
    borderRadius: RADIUS.xl,
    padding: SPACING.lg,
    gap: 10,
    ...SHADOWS.card,
  },
  previewTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  previewTitle: {
    flex: 1,
    fontSize: 16,
    fontWeight: "700",
    color: COLORS.obsidianInk,
  },
  previewPct: {
    fontSize: 16,
    fontWeight: "800",
    color: COLORS.obsidianSuccess,
    fontVariant: ["tabular-nums"],
  },
  previewTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: COLORS.obsidianTrack,
    overflow: "hidden",
  },
  previewFill: {
    height: "100%",
    borderRadius: 4,
    backgroundColor: COLORS.obsidianSuccess,
  },
  previewFoot: {
    fontSize: 12.5,
    color: COLORS.obsidianInkSecondary,
    lineHeight: 17,
  },
  errorBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.dangerSoft,
    borderRadius: RADIUS.md,
    padding: 12,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.danger,
  },
  footer: {
    flexDirection: "row",
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    paddingVertical: 14,
    backgroundColor: COLORS.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.divider,
  },
  backBtn: {
    minHeight: 50,
    paddingHorizontal: 20,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  backBtnText: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  primaryBtn: {
    flex: 1,
    minHeight: 50,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnText: {
    fontSize: 16,
    fontWeight: "700",
    color: COLORS.white,
  },
});
