import { Ionicons } from "./Icon";
import {
  INCOME_CATEGORY,
  MAX_HOUSEHOLD_CATEGORIES,
  PROTECTED_CATEGORY,
  formatCents,
  normalizeCategoryName,
  type BudgetScope,
  type BudgetTransaction,
  type CategoryStyle,
  type Household,
  type Member,
  type RecurringItem,
  type RecurringItemKind,
  type YearlySavingsGoal,
} from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { SaveRecurringItemValues } from "../context/BudgetContext";
import {
  CATEGORY_COLOR_SWATCHES,
  getCategoryVisual,
  getDefaultCategoryVisual,
  resolveCategorySwatch,
  type CategoryIconName,
} from "../lib/categories";
import { confirmAction } from "../lib/confirm";
import { getLocalTodayIso } from "../lib/id";
import {
  centsToDraft,
  formatWholeOrExact,
  parseNonNegativeCents,
} from "../lib/moneyDraft";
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
import {
  canChangeBudgetScope,
  canEditRecurringItem,
} from "../lib/transactions";
import {
  COLORS,
  LAYOUT,
  RADIUS,
  SHADOWS,
  SPACING,
  getCurrencySymbol,
} from "../theme";
import { CategoryStylePicker } from "./CategoryManagerCard";
import {
  AnimatedBar,
  SlidingSegmentedControl,
  useReducedMotion,
} from "./Motion";
import { NumericKeyboardDoneBar } from "./NumericKeyboardDoneBar";

interface BudgetSetupWizardProps {
  household: Household;
  members: ReadonlyArray<Member>;
  activeMember: Member;
  transactions: ReadonlyArray<BudgetTransaction>;
  recurringItems: ReadonlyArray<RecurringItem>;
  /** True when re-opened manually from Settings (Close exits without altering completion state). */
  isRerun?: boolean;
  /** Suppresses the subtle Apple Pay next-step hint when already verified live. */
  walletConnected?: boolean;
  onAddCategory: (name: string, style?: CategoryStyle) => Promise<void>;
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

const STEPS = [
  { key: 0, label: "Income" },
  { key: 1, label: "Bills" },
  { key: 2, label: "Budgets" },
  { key: 3, label: "Goal" },
] as const;

type StepIndex = (typeof STEPS)[number]["key"];
const TOTAL_STEPS = STEPS.length;

const INCOME_PRESETS = ["Salary", "Rental income", "Side income", "Dividends"];
const EXPENSE_PRESETS = [
  "Rent / Mortgage",
  "Internet",
  "Electricity",
  "Phone",
  "Gym",
];

const INCOME_AMOUNT_ACCESSORY_ID = "setup-income-amount-accessory";
const EXPENSE_AMOUNT_ACCESSORY_ID = "setup-expense-amount-accessory";
const BUDGETS_AMOUNT_ACCESSORY_ID = "wizard-budgets-done";
const GOAL_AMOUNT_ACCESSORY_ID = "setup-goal-amount-accessory";

/**
 * Builds clean integer-cent goal presets (10%, 20%, 30% of annual income left
 * after fixed bills when positive, falling back to gross annual income only
 * when bills meet or exceed income), rounded to nearest 500 (or 100 under 50k).
 */
function buildGoalSuggestions(
  monthlyIncomeCents: number,
  monthlyBillsCents: number,
): {
  basis: "after_bills" | "gross";
  items: ReadonlyArray<{ pct: number; cents: number }>;
} {
  if (!Number.isSafeInteger(monthlyIncomeCents) || monthlyIncomeCents <= 0) {
    return { basis: "after_bills", items: [] };
  }
  const safeBillsCents =
    Number.isSafeInteger(monthlyBillsCents) && monthlyBillsCents > 0
      ? monthlyBillsCents
      : 0;
  const leftAfterBillsCents = Math.max(0, monthlyIncomeCents - safeBillsCents);
  const basis = leftAfterBillsCents > 0 ? "after_bills" : "gross";
  const baseMonthlyCents =
    leftAfterBillsCents > 0 ? leftAfterBillsCents : monthlyIncomeCents;
  const annualCents = baseMonthlyCents * 12;
  const stepCents = annualCents >= 5_000_000 ? 50_000 : 10_000;
  const seen = new Set<number>();
  const items: Array<{ pct: number; cents: number }> = [];
  for (const pct of [10, 20, 30]) {
    const raw = Math.trunc((annualCents * pct) / 100);
    const rounded = Math.max(
      MIN_GOAL_CENTS,
      Math.trunc((raw + Math.trunc(stepCents / 2)) / stepCents) * stepCents,
    );
    if (Number.isSafeInteger(rounded) && !seen.has(rounded)) {
      seen.add(rounded);
      items.push({ pct, cents: rounded });
    }
  }
  return { basis, items };
}

function mapDraftsForCategories(
  categories: ReadonlyArray<string>,
  source: Record<string, number> | undefined,
): Record<string, string> {
  return Object.fromEntries(
    categories.map((c) => [c, centsToDraft(source?.[c] ?? 0)]),
  );
}

/**
 * Full-screen four-step onboarding flow ordered by time-to-value:
 * 1. Monthly income (unlocks accurate cashflow & joint savings tracking)
 * 2. Fixed monthly bills (immediately shows leftover monthly room)
 * 3. Monthly category budgets (with inline collapsible category editor)
 * 4. Joint yearly savings goal (with live obsidian preview & smart presets)
 */
export function BudgetSetupWizard({
  household,
  members,
  activeMember,
  transactions,
  recurringItems,
  isRerun = false,
  walletConnected = false,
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
  const reducedMotion = useReducedMotion();
  const { fontScale } = useWindowDimensions();
  const stackFormRows = fontScale >= 1.35;
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const incomeNameRef = useRef<ComponentRef<typeof TextInput> | null>(null);
  const incomeAmountRef = useRef<ComponentRef<typeof TextInput> | null>(null);
  const expenseNameRef = useRef<ComponentRef<typeof TextInput> | null>(null);
  const expenseAmountRef = useRef<ComponentRef<typeof TextInput> | null>(null);
  const goalTargetRef = useRef<ComponentRef<typeof TextInput> | null>(null);
  const incomePresetOnlyRef = useRef(false);
  const expensePresetOnlyRef = useRef(false);
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const memberIdRef = useRef(activeMember.id);

  function clearPendingFocus() {
    if (focusTimerRef.current !== null) {
      clearTimeout(focusTimerRef.current);
      focusTimerRef.current = null;
    }
  }

  function scheduleFocus(
    ref: { current: ComponentRef<typeof TextInput> | null },
    delayMs: number,
  ) {
    clearPendingFocus();
    focusTimerRef.current = setTimeout(() => {
      focusTimerRef.current = null;
      ref.current?.focus();
    }, delayMs);
  }

  const [step, setStep] = useState<StepIndex>(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Step 0: Monthly Income (supports inline editing of existing items)
  const [editingIncomeId, setEditingIncomeId] = useState<string | null>(null);
  const [incomeName, setIncomeName] = useState("");
  const [incomeAmount, setIncomeAmount] = useState("");
  const [incomeScope, setIncomeScope] = useState<BudgetScope>("personal");

  // Step 1: Fixed Monthly Bills
  const [editingExpenseId, setEditingExpenseId] = useState<string | null>(null);
  const [expenseName, setExpenseName] = useState("");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [expenseScope, setExpenseScope] = useState<BudgetScope>("together");

  // Step 2: Monthly Category Budgets + inline collapsible category manager
  const [categoriesExpanded, setCategoriesExpanded] = useState(false);
  const [catInput, setCatInput] = useState("");
  const [catColor, setCatColor] = useState<string | null>(null);
  const [catIcon, setCatIcon] = useState<CategoryIconName | null>(null);
  const [catStylePickerOpen, setCatStylePickerOpen] = useState(false);
  const [budgetTab, setBudgetTab] = useState<BudgetScope>("personal");
  const [personalDrafts, setPersonalDrafts] = useState<Record<string, string>>(
    () =>
      mapDraftsForCategories(
        household.categories,
        activeMember.categoryBudgets,
      ),
  );
  const [togetherDrafts, setTogetherDrafts] = useState<Record<string, string>>(
    () =>
      mapDraftsForCategories(
        household.categories,
        household.sharedCategoryBudgets,
      ),
  );

  // Step 3: Joint Yearly Savings Goal
  const [goalName, setGoalName] = useState(
    household.yearlySavingsGoal.name || DEFAULT_YEARLY_SAVINGS_GOAL.name,
  );
  const [goalTarget, setGoalTarget] = useState(
    centsToDraft(household.yearlySavingsGoal.targetCents),
  );
  const [goalAuto, setGoalAuto] = useState(
    household.yearlySavingsGoal.savedOverrideCents === null,
  );
  const [goalSavedOverride, setGoalSavedOverride] = useState(
    household.yearlySavingsGoal.savedOverrideCents !== null
      ? centsToDraft(household.yearlySavingsGoal.savedOverrideCents)
      : "",
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearPendingFocus();
    };
  }, []);

  // Re-initialise form drafts cleanly if the active member switches while mounted.
  useEffect(() => {
    if (memberIdRef.current === activeMember.id) return;
    memberIdRef.current = activeMember.id;
    clearPendingFocus();
    setEditingIncomeId(null);
    setIncomeName("");
    setIncomeAmount("");
    incomePresetOnlyRef.current = false;
    setEditingExpenseId(null);
    setExpenseName("");
    setExpenseAmount("");
    expensePresetOnlyRef.current = false;
    setCatInput("");
    setError(null);
    setNotice(null);
    setPersonalDrafts(
      mapDraftsForCategories(
        household.categories,
        activeMember.categoryBudgets,
      ),
    );
    setTogetherDrafts(
      mapDraftsForCategories(
        household.categories,
        household.sharedCategoryBudgets,
      ),
    );
    setGoalName(
      household.yearlySavingsGoal.name || DEFAULT_YEARLY_SAVINGS_GOAL.name,
    );
    setGoalTarget(centsToDraft(household.yearlySavingsGoal.targetCents));
    setGoalAuto(household.yearlySavingsGoal.savedOverrideCents === null);
    setGoalSavedOverride(
      household.yearlySavingsGoal.savedOverrideCents !== null
        ? centsToDraft(household.yearlySavingsGoal.savedOverrideCents)
        : "",
    );
  }, [
    activeMember.id,
    activeMember.categoryBudgets,
    household.categories,
    household.sharedCategoryBudgets,
    household.yearlySavingsGoal,
  ]);

  // Add newly created categories and prune deleted keys from both budget draft maps.
  useEffect(() => {
    const syncMap = (
      prev: Record<string, string>,
      source: Record<string, number> | undefined,
    ) => {
      const next: Record<string, string> = {};
      for (const c of household.categories) {
        next[c] = c in prev ? (prev[c] ?? "") : centsToDraft(source?.[c] ?? 0);
      }
      return next;
    };
    setPersonalDrafts((prev) => syncMap(prev, activeMember.categoryBudgets));
    setTogetherDrafts((prev) => syncMap(prev, household.sharedCategoryBudgets));
  }, [
    household.categories,
    activeMember.categoryBudgets,
    household.sharedCategoryBudgets,
  ]);

  function setBusySafe(next: boolean) {
    busyRef.current = next;
    if (mountedRef.current) setBusy(next);
  }

  function jumpToStep(next: StepIndex, options?: { clearEditing?: boolean }) {
    clearPendingFocus();
    if (options?.clearEditing) {
      if (step === 0 && (editingIncomeId || incomePresetOnlyRef.current)) {
        clearRecurringDraft("income");
      } else if (step === 1 && (editingExpenseId || expensePresetOnlyRef.current)) {
        clearRecurringDraft("expense");
      }
    }
    setError(null);
    setNotice(null);
    setStep(next);
    void Haptics.selectionAsync().catch(() => undefined);
    scrollRef.current?.scrollTo({ y: 0, animated: !reducedMotion });
  }

  const memberMap = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members],
  );
  const firstName =
    activeMember.displayName.trim().split(/\s+/)[0] ||
    activeMember.displayName;
  const personalColor = useMemo(
    () => getMemberSummaryColors(activeMember).color,
    [activeMember],
  );
  const currency = household.currencyCode;
  const currencySymbol = useMemo(() => getCurrencySymbol(currency), [currency]);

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
      incomeItems.reduce(
        (sum, i) => (i.isActive ? sum + i.amountCents : sum),
        0,
      ),
    [incomeItems],
  );
  const totalMonthlyExpenseCents = useMemo(
    () =>
      expenseItems.reduce(
        (sum, i) => (i.isActive ? sum + i.amountCents : sum),
        0,
      ),
    [expenseItems],
  );
  const leftAfterBillsCents =
    totalMonthlyIncomeCents - totalMonthlyExpenseCents;

  const activeDrafts =
    budgetTab === "together" ? togetherDrafts : personalDrafts;
  const setActiveDrafts =
    budgetTab === "together" ? setTogetherDrafts : setPersonalDrafts;

  const { activeBudgetDraftTotal, allHouseholdBudgetsDraftTotal, hasDirtyBudgets } =
    useMemo(() => {
      let activeSum = 0;
      let personalSum = 0;
      let togetherSum = 0;
      let dirty = false;
      for (const c of household.categories) {
        const pSaved = activeMember.categoryBudgets?.[c] ?? 0;
        const tSaved = household.sharedCategoryBudgets?.[c] ?? 0;
        const pParsed = parseNonNegativeCents(personalDrafts[c] ?? "");
        const tParsed = parseNonNegativeCents(togetherDrafts[c] ?? "");
        if (pParsed === null || pParsed !== pSaved) dirty = true;
        if (tParsed === null || tParsed !== tSaved) dirty = true;
        personalSum += pParsed ?? pSaved;
        togetherSum += tParsed ?? tSaved;
      }
      activeSum = budgetTab === "together" ? togetherSum : personalSum;

      let otherMembersSum = 0;
      for (const m of members) {
        if (m.id === activeMember.id) continue;
        for (const cap of Object.values(m.categoryBudgets ?? {})) {
          if (Number.isSafeInteger(cap) && cap > 0) otherMembersSum += cap;
        }
      }
      return {
        activeBudgetDraftTotal: activeSum,
        allHouseholdBudgetsDraftTotal:
          personalSum + togetherSum + otherMembersSum,
        hasDirtyBudgets: dirty,
      };
    }, [
      household.categories,
      household.sharedCategoryBudgets,
      activeMember.id,
      activeMember.categoryBudgets,
      members,
      personalDrafts,
      togetherDrafts,
      budgetTab,
    ]);

  const leftAfterBudgetsCents =
    leftAfterBillsCents - allHouseholdBudgetsDraftTotal;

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

  const goalSuggestions = useMemo(
    () => buildGoalSuggestions(totalMonthlyIncomeCents, totalMonthlyExpenseCents),
    [totalMonthlyIncomeCents, totalMonthlyExpenseCents],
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

  const hasUnsavedCurrentStep = useMemo(() => {
    if (step === 0) {
      return (
        (!incomePresetOnlyRef.current && incomeName.trim().length > 0) ||
        incomeAmount.trim().length > 0
      );
    }
    if (step === 1) {
      return (
        (!expensePresetOnlyRef.current && expenseName.trim().length > 0) ||
        expenseAmount.trim().length > 0
      );
    }
    if (step === 2) {
      return catInput.trim().length > 0 || hasDirtyBudgets;
    }
    const cleanName = goalName.trim() || DEFAULT_YEARLY_SAVINGS_GOAL.name;
    if (cleanName !== household.yearlySavingsGoal.name) return true;
    if (
      parseNonNegativeCents(goalTarget) !==
      household.yearlySavingsGoal.targetCents
    ) {
      return true;
    }
    const savedAuto = household.yearlySavingsGoal.savedOverrideCents === null;
    if (goalAuto !== savedAuto) return true;
    if (!goalAuto) {
      return (
        parseNonNegativeCents(goalSavedOverride) !==
        household.yearlySavingsGoal.savedOverrideCents
      );
    }
    return false;
  }, [
    step,
    incomeName,
    incomeAmount,
    expenseName,
    expenseAmount,
    catInput,
    hasDirtyBudgets,
    goalName,
    goalTarget,
    goalAuto,
    goalSavedOverride,
    household.yearlySavingsGoal,
  ]);

  function clearRecurringDraft(kind: RecurringItemKind) {
    if (kind === "income") {
      setEditingIncomeId(null);
      setIncomeName("");
      setIncomeAmount("");
      incomePresetOnlyRef.current = false;
    } else {
      setEditingExpenseId(null);
      setExpenseName("");
      setExpenseAmount("");
      expensePresetOnlyRef.current = false;
    }
    setError(null);
  }

  function startEditRecurring(item: RecurringItem) {
    if (busyRef.current || !canEditRecurringItem(item, activeMember.id)) return;
    setError(null);
    setNotice(null);
    const formatted = centsToDraft(item.amountCents);
    if (item.kind === "income") {
      incomePresetOnlyRef.current = false;
      setEditingIncomeId(item.id);
      setIncomeName(item.name);
      setIncomeAmount(formatted);
      setIncomeScope(item.budgetScope);
      scrollRef.current?.scrollTo({ y: 0, animated: !reducedMotion });
      scheduleFocus(incomeAmountRef, 80);
    } else {
      expensePresetOnlyRef.current = false;
      setEditingExpenseId(item.id);
      setExpenseName(item.name);
      setExpenseAmount(formatted);
      setExpenseScope(item.budgetScope);
      scrollRef.current?.scrollTo({ y: 0, animated: !reducedMotion });
      scheduleFocus(expenseAmountRef, 80);
    }
  }

  async function handleAddCat(): Promise<boolean> {
    if (busyRef.current) return false;
    const clean = normalizeCategoryName(catInput);
    if (!clean) {
      setError("Enter a category name to add.");
      return false;
    }
    if (clean.length > 40) {
      setError("Keep category names to 40 characters or fewer.");
      return false;
    }
    if (clean === INCOME_CATEGORY) {
      setError("Income is reserved for logged income entries.");
      return false;
    }
    if (household.categories.length >= MAX_HOUSEHOLD_CATEGORIES) {
      setError(
        `You can have up to ${MAX_HOUSEHOLD_CATEGORIES} categories. Remove one before adding another.`,
      );
      return false;
    }
    if (
      household.categories.some((c) => c.trim().toUpperCase() === clean)
    ) {
      setError(`${getCategoryVisual(clean).label} already exists.`);
      return false;
    }
    setBusySafe(true);
    setError(null);
    setNotice(null);
    const stylePayload: CategoryStyle | undefined =
      catColor || catIcon
        ? {
            ...(catColor ? { color: catColor } : {}),
            ...(catIcon ? { icon: catIcon } : {}),
          }
        : undefined;
    try {
      await onAddCategory(clean, stylePayload);
      if (mountedRef.current) {
        setCatInput("");
        setCatColor(null);
        setCatIcon(null);
        setCatStylePickerOpen(false);
        setNotice(`Added ${getDefaultCategoryVisual(clean).label}.`);
      }
      void Haptics.selectionAsync().catch(() => undefined);
      return true;
    } catch (err) {
      if (mountedRef.current) {
        setError(
          err instanceof Error ? err.message : "Could not add category.",
        );
      }
      return false;
    } finally {
      setBusySafe(false);
    }
  }

  function requestRemoveCat(cat: string) {
    if (busyRef.current) return;
    const label = getCategoryVisual(cat).label;
    void confirmAction({
      title: `Delete ${label}?`,
      message: `This removes ${label} for the whole household. Past entries move to Uncategorised and its monthly budget is cleared.`,
      confirmLabel: "Delete",
      destructive: true,
    }).then((accepted) => {
      if (!accepted || busyRef.current || !mountedRef.current) return;
      setBusySafe(true);
      setError(null);
      setNotice(null);
      void onDeleteCategory(cat)
        .then(() => {
          if (mountedRef.current) setNotice(`Removed ${label}.`);
          void Haptics.selectionAsync().catch(() => undefined);
        })
        .catch((err) => {
          if (mountedRef.current) {
            setError(
              err instanceof Error ? err.message : "Could not delete category.",
            );
          }
        })
        .finally(() => {
          setBusySafe(false);
        });
    });
  }

  async function saveDraftRecurring(
    kind: RecurringItemKind,
    options?: { allowEmpty?: boolean; dropPresetOnly?: boolean },
  ): Promise<boolean> {
    if (busyRef.current) return false;
    const allowEmpty = options?.allowEmpty ?? false;
    const dropPresetOnly = options?.dropPresetOnly ?? false;
    const editingId = kind === "income" ? editingIncomeId : editingExpenseId;
    const rawName = kind === "income" ? incomeName : expenseName;
    const rawAmount = kind === "income" ? incomeAmount : expenseAmount;
    const scope = kind === "income" ? incomeScope : expenseScope;
    const presetOnlyRef =
      kind === "income" ? incomePresetOnlyRef : expensePresetOnlyRef;
    const nameInputRef = kind === "income" ? incomeNameRef : expenseNameRef;
    const amountInputRef =
      kind === "income" ? incomeAmountRef : expenseAmountRef;
    const noun = kind === "income" ? "income" : "bill";
    const cleanName = rawName.trim();
    const cleanAmt = rawAmount.trim();

    if (dropPresetOnly && !editingId && presetOnlyRef.current && !cleanAmt) {
      clearRecurringDraft(kind);
      return true;
    }
    if (!cleanName && !cleanAmt) {
      if (allowEmpty) return true;
      setError(
        `Enter a ${noun} name and monthly amount, then tap Add ${noun}.`,
      );
      nameInputRef.current?.focus();
      return false;
    }
    if (!cleanName) {
      setError(`Enter a name for this monthly ${noun}.`);
      nameInputRef.current?.focus();
      return false;
    }
    if (!cleanAmt) {
      setError(`Enter a monthly amount for ${cleanName}.`);
      amountInputRef.current?.focus();
      return false;
    }
    const cents = parseNonNegativeCents(cleanAmt);
    if (cents === null) {
      setError(
        `Enter a valid monthly amount greater than ${currencySymbol}0.00.`,
      );
      amountInputRef.current?.focus();
      return false;
    }
    if (cents <= 0) {
      setError(`Monthly amount must be greater than ${currencySymbol}0.00.`);
      amountInputRef.current?.focus();
      return false;
    }

    const editingItem = editingId
      ? recurringItems.find((i) => i.id === editingId) ?? null
      : null;
    const safeScope: BudgetScope =
      editingItem && !canChangeBudgetScope(editingItem, activeMember.id)
        ? editingItem.budgetScope
        : scope;

    const hasSameName =
      !editingId &&
      recurringItems.some(
        (i) =>
          i.isActive &&
          i.kind === kind &&
          i.name.trim().toLowerCase() === cleanName.toLowerCase(),
      );

    setBusySafe(true);
    setError(null);
    setNotice(null);
    try {
      await onSaveRecurringItem({
        id: editingId,
        kind,
        budgetScope: safeScope,
        name: cleanName,
        amountCents: cents,
        isActive: editingItem ? editingItem.isActive : true,
      });
      if (mountedRef.current) {
        clearRecurringDraft(kind);
        setNotice(
          editingId
            ? `Updated ${cleanName}.`
            : hasSameName
              ? `Saved another ${cleanName}.`
              : `Saved ${cleanName}.`,
        );
      }
      void Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
      return true;
    } catch (err) {
      if (mountedRef.current) {
        setError(
          err instanceof Error
            ? err.message
            : `Could not save this monthly ${noun}. Check your connection and try again.`,
        );
      }
      return false;
    } finally {
      setBusySafe(false);
    }
  }

  function requestDeleteRecurring(item: RecurringItem) {
    if (busyRef.current) return;
    void confirmAction({
      title: `Remove ${item.name}?`,
      message: `Remove ${item.name} (${formatWholeOrExact(item.amountCents, currency)}/mo) from your recurring totals?`,
      confirmLabel: "Remove",
      destructive: true,
    }).then((accepted) => {
      if (!accepted || busyRef.current || !mountedRef.current) return;
      setBusySafe(true);
      setError(null);
      setNotice(null);
      void onDeleteRecurringItem(item.id)
        .then(() => {
          if (!mountedRef.current) return;
          if (editingIncomeId === item.id) clearRecurringDraft("income");
          if (editingExpenseId === item.id) clearRecurringDraft("expense");
          setNotice(`Removed ${item.name}.`);
        })
        .catch((err) => {
          if (mountedRef.current) {
            setError(
              err instanceof Error ? err.message : "Could not remove item.",
            );
          }
        })
        .finally(() => {
          setBusySafe(false);
        });
    });
  }

  async function saveAllBudgetDrafts(): Promise<boolean> {
    if (busyRef.current) return false;
    const personalUpdates: Array<{ cat: string; cents: number }> = [];
    const togetherUpdates: Array<{ cat: string; cents: number }> = [];

    for (const cat of household.categories) {
      const label = getCategoryVisual(cat).label;
      const pParsed = parseNonNegativeCents(personalDrafts[cat] ?? "");
      if (pParsed === null) {
        setBudgetTab("personal");
        setError(
          `Enter 0 or a valid amount for ${firstName}'s ${label} budget.`,
        );
        return false;
      }
      if (pParsed !== (activeMember.categoryBudgets?.[cat] ?? 0)) {
        personalUpdates.push({ cat, cents: pParsed });
      }

      const tParsed = parseNonNegativeCents(togetherDrafts[cat] ?? "");
      if (tParsed === null) {
        setBudgetTab("together");
        setError(`Enter 0 or a valid amount for Together's ${label} budget.`);
        return false;
      }
      if (tParsed !== (household.sharedCategoryBudgets?.[cat] ?? 0)) {
        togetherUpdates.push({ cat, cents: tParsed });
      }
    }

    if (personalUpdates.length === 0 && togetherUpdates.length === 0) {
      return true;
    }

    setBusySafe(true);
    setError(null);
    setNotice(null);
    try {
      for (const u of personalUpdates) {
        await onSetCategoryBudget(activeMember.id, u.cat, u.cents);
      }
      for (const u of togetherUpdates) {
        await onSetSharedCategoryBudget(u.cat, u.cents);
      }
      return true;
    } catch (err) {
      if (mountedRef.current) {
        setError(
          err instanceof Error
            ? err.message
            : "Could not save all budgets. Already-saved caps are kept — tap retry.",
        );
      }
      return false;
    } finally {
      setBusySafe(false);
    }
  }

  async function validateAndCommitStep(current: StepIndex): Promise<boolean> {
    if (current === 0) {
      return saveDraftRecurring("income", {
        allowEmpty: true,
        dropPresetOnly: true,
      });
    }
    if (current === 1) {
      return saveDraftRecurring("expense", {
        allowEmpty: true,
        dropPresetOnly: true,
      });
    }
    if (current === 2) {
      if (catInput.trim().length > 0) {
        const added = await handleAddCat();
        if (!added) return false;
      }
      return saveAllBudgetDrafts();
    }
    return true;
  }

  async function handleStepTabPress(target: StepIndex) {
    if (busyRef.current || target === step) return;
    if (target < step) {
      jumpToStep(target, { clearEditing: true });
      return;
    }
    const ok = await validateAndCommitStep(step);
    if (ok && mountedRef.current) {
      jumpToStep(target);
    }
  }

  async function handleNext() {
    if (busyRef.current) return;
    setError(null);
    setNotice(null);

    if (step < TOTAL_STEPS - 1) {
      const ok = await validateAndCommitStep(step);
      if (ok && mountedRef.current) {
        jumpToStep((step + 1) as StepIndex);
      }
      return;
    }

    const targetCents = parseNonNegativeCents(goalTarget);
    if (targetCents === null || targetCents < MIN_GOAL_CENTS) {
      setError(`Enter a yearly target of at least ${currencySymbol}1.00.`);
      return;
    }
    let overrideCents: number | null = null;
    if (!goalAuto) {
      const parsed = parseNonNegativeCents(goalSavedOverride);
      if (parsed === null) {
        setError("Enter 0 or a valid amount saved so far.");
        return;
      }
      overrideCents = parsed;
    }

    setBusySafe(true);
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
      if (mountedRef.current) {
        setError(
          err instanceof Error
            ? err.message
            : "Could not finish setup. Check your connection and try again.",
        );
      }
    } finally {
      setBusySafe(false);
    }
  }

  function executeSkipOrClose() {
    if (busyRef.current) return;
    if (isRerun && onClose) {
      onClose();
      return;
    }
    setBusySafe(true);
    setError(null);
    void onComplete()
      .catch((err) => {
        if (mountedRef.current) {
          setError(
            err instanceof Error
              ? err.message
              : "Could not dismiss setup right now. Try again.",
          );
        }
      })
      .finally(() => {
        setBusySafe(false);
      });
  }

  function handleSkipPress() {
    if (busyRef.current) return;
    if (!hasUnsavedCurrentStep) {
      executeSkipOrClose();
      return;
    }
    void confirmAction({
      title: isRerun
        ? "Close without saving this step?"
        : "Skip without saving this step?",
      message:
        "Anything you already added to your lists is saved, but the text currently typed on this screen won't be kept.",
      confirmLabel: isRerun ? "Discard & Close" : "Discard & Skip",
      destructive: true,
    }).then((accepted) => {
      if (accepted && mountedRef.current) {
        executeSkipOrClose();
      }
    });
  }

  function renderFeedbackBanner(clearKind?: RecurringItemKind) {
    const canClearDraft =
      clearKind !== undefined &&
      ((clearKind === "income" &&
        (Boolean(editingIncomeId) ||
          incomeName.trim().length > 0 ||
          incomeAmount.trim().length > 0)) ||
        (clearKind === "expense" &&
          (Boolean(editingExpenseId) ||
            expenseName.trim().length > 0 ||
            expenseAmount.trim().length > 0)));
    if (error) {
      return (
        <View style={styles.errorBox} accessibilityRole="alert">
          <Ionicons
            name="alert-circle-outline"
            size={16}
            color={COLORS.danger}
          />
          <Text style={styles.errorText}>{error}</Text>
          {canClearDraft && clearKind ? (
            <Pressable
              onPress={() => clearRecurringDraft(clearKind)}
              hitSlop={6}
              style={({ pressed }) => [
                styles.bannerActionBtn,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`Clear ${clearKind === "income" ? "income" : "bill"} draft`}
            >
              <Text style={styles.bannerActionText}>Clear</Text>
            </Pressable>
          ) : null}
        </View>
      );
    }
    if (notice) {
      return (
        <View style={styles.noticeBox} accessibilityRole="status">
          <Ionicons
            name="checkmark-circle-outline"
            size={16}
            color={COLORS.success}
          />
          <Text style={styles.noticeText}>{notice}</Text>
        </View>
      );
    }
    return null;
  }

  function renderRecurringList(
    kind: RecurringItemKind,
    items: ReadonlyArray<RecurringItem>,
    editingId: string | null,
    totalCents: number,
  ) {
    const isIncome = kind === "income";
    const sectionTitle = isIncome
      ? `Added income (${items.length})`
      : `Added bills (${items.length})`;
    const emptyCopy = isIncome
      ? "No monthly income added yet — entries you add will appear here."
      : "No fixed bills added yet — bills you add will appear here.";

    // Number sibling rows only when the exact same name + scope/owner appears more than once.
    const dupTotals = new Map<string, number>();
    const dupKeyFor = (item: RecurringItem) =>
      `${item.budgetScope}:${item.budgetScope === "together" ? "shared" : item.memberId}:${item.name.trim().toLowerCase()}`;
    for (const item of items) {
      const k = dupKeyFor(item);
      dupTotals.set(k, (dupTotals.get(k) ?? 0) + 1);
    }
    const dupSeen = new Map<string, number>();

    return (
      <View style={styles.section}>
        <View style={styles.listSectionHeader}>
          <Text style={styles.listSectionTitle}>{sectionTitle}</Text>
          {totalCents > 0 ? (
            <Text
              style={[styles.listSectionTotal, isIncome && styles.incomeText]}
            >
              {isIncome ? "+" : "−"}
              {formatWholeOrExact(totalCents, currency)}/mo
            </Text>
          ) : null}
        </View>

        {!isIncome && totalMonthlyIncomeCents > 0 ? (
          <View style={styles.carryStrip}>
            <Text style={styles.carryStripLabel}>Left after fixed bills</Text>
            <Text
              style={[
                styles.carryStripVal,
                leftAfterBillsCents < 0
                  ? styles.dangerText
                  : styles.incomeText,
              ]}
            >
              {leftAfterBillsCents < 0 ? "−" : "+"}
              {formatWholeOrExact(Math.abs(leftAfterBillsCents), currency)}/mo
            </Text>
          </View>
        ) : null}

        {items.length === 0 ? (
          <View style={styles.emptyListBox}>
            <Text style={styles.emptyListText}>{emptyCopy}</Text>
          </View>
        ) : (
          <View style={styles.group}>
            {items.map((item, idx) => {
              const owner = memberMap.get(item.memberId);
              const isTogether = item.budgetScope === "together";
              const editable = canEditRecurringItem(item, activeMember.id);
              const isEditingRow = editingId === item.id;
              const accent = isTogether
                ? TOGETHER_ACCENT
                : owner
                  ? getMemberSummaryColors(owner)
                  : null;
              const isLast = idx === items.length - 1;
              const dk = dupKeyFor(item);
              let repeatLabel: string | null = null;
              if ((dupTotals.get(dk) ?? 0) > 1) {
                const nextNum = (dupSeen.get(dk) ?? 0) + 1;
                dupSeen.set(dk, nextNum);
                repeatLabel = `#${nextNum}`;
              }
              const meta = [
                isTogether ? "Together" : (owner?.displayName ?? "Personal"),
                repeatLabel,
                !item.isActive ? "Paused" : null,
                isEditingRow ? "Editing" : !editable ? "View only" : null,
              ]
                .filter(Boolean)
                .join(" · ");

              return (
                <View key={item.id}>
                  <View
                    style={[
                      styles.listRow,
                      isEditingRow && styles.listRowEditing,
                    ]}
                  >
                    <Pressable
                      onPress={() => startEditRecurring(item)}
                      disabled={!editable || busy}
                      style={({ pressed }) => [
                        styles.listRowMain,
                        pressed && editable && styles.rowPressed,
                      ]}
                      accessibilityRole={editable ? "button" : "text"}
                      accessibilityState={{ disabled: !editable || busy }}
                      accessibilityLabel={
                        editable
                          ? `Edit ${item.name}, ${formatWholeOrExact(item.amountCents, currency)} per month, ${meta}`
                          : `${item.name}, ${formatWholeOrExact(item.amountCents, currency)} per month, ${meta}`
                      }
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
                        <Text style={styles.listMeta} numberOfLines={1}>
                          {meta}
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.listAmt,
                          item.kind === "income" && styles.incomeText,
                        ]}
                        numberOfLines={1}
                      >
                        {item.kind === "income" ? "+" : "−"}
                        {formatWholeOrExact(item.amountCents, currency)}
                      </Text>
                      {editable ? (
                        <Ionicons
                          name="pencil-outline"
                          size={15}
                          color={
                            isEditingRow
                              ? COLORS.primaryText
                              : COLORS.inkSubtle
                          }
                        />
                      ) : null}
                    </Pressable>
                    {editable ? (
                      <Pressable
                        onPress={() => requestDeleteRecurring(item)}
                        disabled={busy}
                        style={({ pressed }) => [
                          styles.iconDeleteBtn,
                          pressed && styles.iconBtnPressed,
                        ]}
                        accessibilityRole="button"
                        accessibilityState={{ disabled: busy }}
                        accessibilityLabel={`Remove ${item.name}`}
                      >
                        <Ionicons
                          name="trash-outline"
                          size={17}
                          color={COLORS.inkMuted}
                        />
                      </Pressable>
                    ) : null}
                  </View>
                  {!isLast ? <View style={styles.rowSeparatorDot} /> : null}
                </View>
              );
            })}
          </View>
        )}
      </View>
    );
  }

  function renderRecurringStep(kind: RecurringItemKind) {
    const isIncome = kind === "income";
    const items = isIncome ? incomeItems : expenseItems;
    const totalCents = isIncome
      ? totalMonthlyIncomeCents
      : totalMonthlyExpenseCents;
    const editingId = isIncome ? editingIncomeId : editingExpenseId;
    const editingItem = editingId
      ? items.find((i) => i.id === editingId) ?? null
      : null;
    const name = isIncome ? incomeName : expenseName;
    const setName = isIncome ? setIncomeName : setExpenseName;
    const amount = isIncome ? incomeAmount : expenseAmount;
    const setAmount = isIncome ? setIncomeAmount : setExpenseAmount;
    const scope = isIncome ? incomeScope : expenseScope;
    const setScope = isIncome ? setIncomeScope : setExpenseScope;
    const presets = isIncome ? INCOME_PRESETS : EXPENSE_PRESETS;
    const nameRef = isIncome ? incomeNameRef : expenseNameRef;
    const amountRef = isIncome ? incomeAmountRef : expenseAmountRef;
    const presetOnlyRef = isIncome ? incomePresetOnlyRef : expensePresetOnlyRef;
    const accessoryId = isIncome
      ? INCOME_AMOUNT_ACCESSORY_ID
      : EXPENSE_AMOUNT_ACCESSORY_ID;
    const isReady = isIncome ? incomeReady : expenseReady;
    const noun = isIncome ? "income" : "bill";
    const scopeLocked = Boolean(
      editingItem && !canChangeBudgetScope(editingItem, activeMember.id),
    );
    const lockedOwnerName = editingItem
      ? (memberMap.get(editingItem.memberId)?.displayName.trim().split(/\s+/)[0] ??
        "its creator")
      : "";
    const effectiveScope: BudgetScope =
      scopeLocked && editingItem ? editingItem.budgetScope : scope;
    const addLabel = editingItem
      ? "Save changes"
      : items.length > 0
        ? `Add another ${noun}`
        : `Add ${noun}`;

    return (
      <>
        <View style={styles.introBlock}>
          <Text
            style={styles.heading}
            accessibilityRole="header"
            numberOfLines={2}
          >
            {isIncome
              ? isRerun
                ? "Monthly income"
                : `Welcome, ${firstName}`
              : "Fixed monthly bills"}
          </Text>
          <Text style={styles.sub}>
            {isIncome
              ? isRerun
                ? "Add regular take-home income used for cashflow and your joint yearly goal."
                : "Takes about a minute — skip anything and tweak it anytime in Settings. Start with your regular monthly take-home pay."
              : "Add recurring costs one at a time, like rent, internet, phone, or gym. Repeat names are fine — each entry saves separately."}
          </Text>
        </View>

        <View style={styles.group}>
          {editingItem ? (
            <View style={styles.editBanner}>
              <Ionicons
                name="pencil-outline"
                size={15}
                color={COLORS.primaryText}
              />
              <Text style={styles.editBannerText} numberOfLines={1}>
                Editing {editingItem.name}
              </Text>
            </View>
          ) : null}

          <View style={styles.stackedField}>
            <Text style={styles.fieldLabel}>
              {isIncome ? "Income source" : "Bill name"}
            </Text>
            <TextInput
              ref={nameRef}
              value={name}
              onChangeText={(t) => {
                presetOnlyRef.current = false;
                setName(t);
                setError(null);
              }}
              placeholder={
                isIncome
                  ? "e.g. Salary, Freelance"
                  : "e.g. Gym, Streaming, Internet"
              }
              placeholderTextColor={COLORS.inkMuted}
              maxLength={120}
              clearButtonMode="while-editing"
              returnKeyType="next"
              onSubmitEditing={() => amountRef.current?.focus()}
              style={styles.leftTextInput}
              accessibilityLabel={
                isIncome
                  ? "Monthly income source name"
                  : "Fixed monthly bill name"
              }
            />

            {!editingItem ? (
              <View style={styles.quickFillWrap}>
                <Text style={styles.quickFillLabel}>Quick fill</Text>
                <View style={styles.quickFillRow}>
                  {presets.map((preset) => {
                    const selected =
                      name.trim().toLowerCase() === preset.toLowerCase();
                    return (
                      <Pressable
                        key={preset}
                        onPress={() => {
                          presetOnlyRef.current = amount.trim().length === 0;
                          setName(preset);
                          setError(null);
                          void Haptics.selectionAsync().catch(() => undefined);
                          scheduleFocus(amountRef, 40);
                        }}
                        hitSlop={{ top: 2, bottom: 2, left: 2, right: 2 }}
                        style={({ pressed }) => [
                          styles.presetChip,
                          selected && styles.presetChipActive,
                          pressed && styles.pressed,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel={`Use ${preset} preset`}
                      >
                        <Text
                          style={[
                            styles.presetChipText,
                            selected && styles.presetChipTextActive,
                          ]}
                        >
                          {preset}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}
          </View>

          <View style={styles.insetSeparator} />

          <View
            style={[styles.formRow, stackFormRows && styles.formRowStacked]}
          >
            <Text style={styles.fieldLabel}>Monthly amount ({currency})</Text>
            <View
              style={[
                styles.composerMoneyBox,
                stackFormRows && styles.composerMoneyBoxStacked,
              ]}
            >
              <Text style={styles.moneyPrefix}>{currencySymbol}</Text>
              <TextInput
                ref={amountRef}
                value={amount}
                onChangeText={(t) => {
                  presetOnlyRef.current = false;
                  setAmount(t);
                  setError(null);
                }}
                placeholder="0"
                placeholderTextColor={COLORS.inkMuted}
                keyboardType="decimal-pad"
                returnKeyType="done"
                inputAccessoryViewID={
                  Platform.OS === "ios" ? accessoryId : undefined
                }
                onSubmitEditing={() => {
                  if (isReady) void saveDraftRecurring(kind);
                }}
                style={[
                  styles.composerMoneyInput,
                  stackFormRows && styles.moneyInputStacked,
                ]}
                accessibilityLabel={
                  isIncome
                    ? `Monthly income amount in ${currency}`
                    : `Fixed monthly bill amount in ${currency}`
                }
              />
            </View>
          </View>

          <View style={styles.insetSeparator} />

          <View style={styles.scopeField}>
            <Text style={styles.fieldLabel}>
              {isIncome ? "Counts under" : "Who pays"}
            </Text>
            {scopeLocked ? (
              <View style={styles.lockedScopeWrap}>
                <View style={styles.lockedScopePill}>
                  <View
                    style={[
                      styles.dot,
                      { backgroundColor: TOGETHER_ACCENT.color },
                    ]}
                  />
                  <Text style={styles.lockedScopeText}>Together</Text>
                  <Ionicons
                    name="lock-closed-outline"
                    size={14}
                    color={COLORS.inkMuted}
                  />
                </View>
                <Text style={styles.fieldHint}>
                  Only {lockedOwnerName} can move this shared {noun} back to
                  Personal.
                </Text>
              </View>
            ) : (
              <>
                <SlidingSegmentedControl
                  options={[
                    {
                      key: "personal",
                      label: firstName,
                      dotColor: personalColor,
                    },
                    {
                      key: "together",
                      label: "Together",
                      dotColor: TOGETHER_ACCENT.color,
                    },
                  ]}
                  selectedKey={effectiveScope}
                  onSelect={(next) => {
                    setScope(next as BudgetScope);
                    setError(null);
                  }}
                />
                <Text style={styles.fieldHint}>
                  Personal entries are visible (view-only) to household members.
                  Together is shared and editable by everyone.
                </Text>
              </>
            )}
          </View>

          <View style={styles.composerFooter}>
            {editingItem ? (
              <Pressable
                onPress={() => clearRecurringDraft(kind)}
                disabled={busy}
                style={({ pressed }) => [
                  styles.composerSecondaryBtn,
                  pressed && styles.rowPressed,
                ]}
                accessibilityRole="button"
                accessibilityState={{ disabled: busy }}
                accessibilityLabel="Cancel edit"
              >
                <Text style={styles.composerSecondaryText}>Cancel</Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => void saveDraftRecurring(kind)}
              disabled={busy}
              style={({ pressed }) => [
                styles.composerSubmitBtn,
                isReady
                  ? styles.composerSubmitBtnReady
                  : styles.composerSubmitBtnIdle,
                pressed && !busy && styles.pressed,
                busy && styles.disabled,
              ]}
              accessibilityRole="button"
              accessibilityState={{ disabled: busy, busy }}
              accessibilityLabel={
                editingItem
                  ? `Save ${noun} changes`
                  : items.length > 0
                    ? `Add another monthly ${noun}`
                    : `Add monthly ${noun}`
              }
            >
              <Ionicons
                name={editingItem ? "checkmark" : "add"}
                size={19}
                color={isReady ? COLORS.white : COLORS.primaryText}
              />
              <Text
                style={[
                  styles.composerSubmitText,
                  isReady
                    ? styles.composerSubmitTextReady
                    : styles.composerSubmitTextIdle,
                ]}
              >
                {addLabel}
              </Text>
            </Pressable>
          </View>
        </View>

        {renderFeedbackBanner(kind)}

        <Text style={styles.footnote}>
          {isIncome
            ? "Use the monthly equivalent for weekly or fortnightly pay."
            : "Use the monthly equivalent for weekly or fortnightly bills · assign categories anytime in Settings → Income & bills."}
        </Text>

        {renderRecurringList(kind, items, editingId, totalCents)}
      </>
    );
  }

  const incomeReady =
    !busy && incomeName.trim().length > 0 && incomeAmount.trim().length > 0;
  const expenseReady =
    !busy && expenseName.trim().length > 0 && expenseAmount.trim().length > 0;
  const hasManualIncomeDraft =
    Boolean(editingIncomeId) ||
    incomeAmount.trim().length > 0 ||
    (!incomePresetOnlyRef.current && incomeName.trim().length > 0);
  const hasManualExpenseDraft =
    Boolean(editingExpenseId) ||
    expenseAmount.trim().length > 0 ||
    (!expensePresetOnlyRef.current && expenseName.trim().length > 0);

  const footerUsesSecondaryTone =
    (step === 0 && (hasManualIncomeDraft || incomeItems.length === 0)) ||
    (step === 1 && (hasManualExpenseDraft || expenseItems.length === 0));

  const primaryCtaLabel = (() => {
    if (step === 0) {
      if (incomeReady) return "Save & next: Bills";
      return incomeItems.length === 0 ? "Skip for now" : "Next: Bills";
    }
    if (step === 1) {
      if (expenseReady) return "Save & next: Budgets";
      return expenseItems.length === 0 ? "Skip for now" : "Next: Budgets";
    }
    if (step === 2) {
      return hasDirtyBudgets || catInput.trim().length > 0
        ? "Save & continue"
        : "Continue";
    }
    return isRerun ? "Save & done" : "Finish setup";
  })();

  const catCanAdd =
    !busy &&
    catInput.trim().length > 0 &&
    household.categories.length < MAX_HOUSEHOLD_CATEGORIES;

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <KeyboardAvoidingView
        style={styles.flexOne}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={Platform.OS === "ios" ? 16 : 0}
      >
        <View style={styles.headerWrap}>
          <View style={styles.topBar}>
            <Text style={styles.stepCounter}>
              Step {step + 1} of {TOTAL_STEPS}
            </Text>
            <Pressable
              onPress={handleSkipPress}
              disabled={busy}
              style={({ pressed }) => [
                styles.skipBtn,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityState={{ disabled: busy }}
              accessibilityLabel={
                isRerun ? "Close guided setup" : "Skip guided setup"
              }
            >
              <Text style={styles.skipText}>{isRerun ? "Close" : "Skip"}</Text>
            </Pressable>
          </View>

          <View
            accessibilityRole="progressbar"
            accessibilityValue={{
              min: 1,
              max: TOTAL_STEPS,
              now: step + 1,
            }}
          >
            <AnimatedBar
              progress={(step + 1) / TOTAL_STEPS}
              height={4}
              borderRadius={2}
              trackColor={COLORS.border}
              fillColor={COLORS.tint}
            />
          </View>

          <View style={styles.stepTabs} accessibilityRole="tablist">
            {STEPS.map((s) => {
              const active = step === s.key;
              const done = step > s.key;
              return (
                <Pressable
                  key={s.key}
                  onPress={() => void handleStepTabPress(s.key)}
                  disabled={busy}
                  style={({ pressed }) => [
                    styles.stepTab,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="tab"
                  accessibilityLabel={`Step ${s.key + 1}: ${s.label}`}
                  aria-selected={active}
                  accessibilityState={{ selected: active, disabled: busy }}
                >
                  <Text
                    style={[
                      styles.stepTabText,
                      done && styles.stepTabDone,
                      active && styles.stepTabActive,
                    ]}
                    numberOfLines={1}
                  >
                    {s.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.body}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          showsVerticalScrollIndicator={false}
        >
          {step === 0 ? renderRecurringStep("income") : null}

          {step === 1 ? renderRecurringStep("expense") : null}

          {step === 2 ? (
            <>
              <View style={styles.introBlock}>
                <Text style={styles.heading} accessibilityRole="header">
                  Monthly budgets
                </Text>
                <Text style={styles.sub}>
                  Set monthly spending limits for {firstName} and Together.
                  Categories left at {currencySymbol}0 turn red as soon as
                  anything is spent.
                </Text>
              </View>

              <SlidingSegmentedControl
                options={[
                  {
                    key: "personal",
                    label: firstName,
                    dotColor: personalColor,
                  },
                  {
                    key: "together",
                    label: "Together",
                    dotColor: TOGETHER_ACCENT.color,
                  },
                ]}
                selectedKey={budgetTab}
                onSelect={(next) => {
                  setBudgetTab(next as BudgetScope);
                  setError(null);
                }}
              />

              {totalMonthlyIncomeCents > 0 ? (
                <View style={styles.summaryStrip}>
                  <Text style={styles.summaryStripLabel}>
                    Unallocated after bills &amp; budgets
                  </Text>
                  <Text
                    style={[
                      styles.summaryStripVal,
                      leftAfterBudgetsCents < 0
                        ? styles.dangerText
                        : styles.incomeText,
                    ]}
                  >
                    {leftAfterBudgetsCents < 0 ? "−" : "+"}
                    {formatWholeOrExact(Math.abs(leftAfterBudgetsCents), currency)}
                    /mo
                  </Text>
                </View>
              ) : null}

              <View style={styles.group}>
                {household.categories.map((cat, idx) => {
                  const vis = getCategoryVisual(cat, household.categoryStyles);
                  const isLast = idx === household.categories.length - 1;
                  const rawVal = activeDrafts[cat] ?? "";
                  const saved =
                    budgetTab === "together"
                      ? (household.sharedCategoryBudgets?.[cat] ?? 0)
                      : (activeMember.categoryBudgets?.[cat] ?? 0);
                  const parsed = parseNonNegativeCents(rawVal);
                  const isInvalid = parsed === null;
                  const isDirty = isInvalid || parsed !== saved;

                  return (
                    <View key={cat}>
                      <View
                        style={[
                          styles.budgetRow,
                          stackFormRows && styles.formRowStacked,
                        ]}
                      >
                        <View style={styles.budgetRowTitleWrap}>
                          <View
                            style={[
                              styles.catBadge,
                              { backgroundColor: vis.bg },
                            ]}
                          >
                            <Ionicons
                              name={vis.icon}
                              size={15}
                              color={vis.color}
                            />
                          </View>
                          <Text style={styles.budgetLabel} numberOfLines={1}>
                            {vis.label}
                          </Text>
                        </View>
                        <View
                          style={[
                            styles.composerMoneyBox,
                            stackFormRows && styles.composerMoneyBoxStacked,
                            isInvalid && styles.composerMoneyBoxInvalid,
                          ]}
                        >
                          <Text style={styles.moneyPrefix}>
                            {currencySymbol}
                          </Text>
                          <TextInput
                            value={rawVal}
                            onChangeText={(t) => {
                              setActiveDrafts((prev) => ({ ...prev, [cat]: t }));
                              setError(null);
                            }}
                            placeholder="0"
                            placeholderTextColor={COLORS.inkMuted}
                            keyboardType="decimal-pad"
                            inputAccessoryViewID={
                              Platform.OS === "ios"
                                ? BUDGETS_AMOUNT_ACCESSORY_ID
                                : undefined
                            }
                            style={[
                              styles.composerMoneyInput,
                              stackFormRows && styles.moneyInputStacked,
                              isDirty && styles.moneyInputDirty,
                              isInvalid && styles.moneyInputInvalid,
                            ]}
                            accessibilityLabel={`${vis.label} ${budgetTab === "together" ? "Together" : firstName} monthly budget in ${currency}`}
                          />
                        </View>
                      </View>
                      {!isLast ? <View style={styles.rowSeparatorIcon} /> : null}
                    </View>
                  );
                })}
                <View style={styles.insetSeparator} />
                <View style={styles.summaryRowInline}>
                  <Text style={styles.summaryStripLabel}>
                    {budgetTab === "together"
                      ? "Together total"
                      : `${firstName}'s total`}
                  </Text>
                  <Text style={styles.summaryStripVal}>
                    {formatWholeOrExact(activeBudgetDraftTotal, currency)}/mo
                  </Text>
                </View>
              </View>

              <View style={styles.group}>
                <Pressable
                  onPress={() => setCategoriesExpanded((prev) => !prev)}
                  style={({ pressed }) => [
                    styles.disclosureRow,
                    pressed && styles.rowPressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: categoriesExpanded }}
                  accessibilityLabel={`Customise spending categories, ${household.categories.length} currently set`}
                >
                  <Text style={styles.disclosureLabel}>
                    Customise categories ({household.categories.length})
                  </Text>
                  <Ionicons
                    name={categoriesExpanded ? "chevron-up" : "chevron-down"}
                    size={17}
                    color={COLORS.inkSubtle}
                  />
                </Pressable>

                {categoriesExpanded ? (
                  <>
                    <View style={styles.insetSeparator} />
                    {(() => {
                      const defaultSwatch = CATEGORY_COLOR_SWATCHES[9]!;
                      const autoVis = catInput.trim()
                        ? getDefaultCategoryVisual(catInput)
                        : {
                            color: defaultSwatch.color,
                            bg: defaultSwatch.bg,
                            icon: "pricetag-outline" as CategoryIconName,
                          };
                      const previewColor = catColor ?? autoVis.color;
                      const previewTone = resolveCategorySwatch(previewColor) ?? {
                        color: autoVis.color,
                        darkColor: defaultSwatch.darkColor,
                        bg: autoVis.bg,
                      };
                      const previewIcon = catIcon ?? autoVis.icon;
                      const atCatLimit =
                        household.categories.length >= MAX_HOUSEHOLD_CATEGORIES;
                      return (
                        <>
                          <View style={styles.catAddRow}>
                            <Pressable
                              onPress={() =>
                                setCatStylePickerOpen((open) => !open)
                              }
                              disabled={busy || atCatLimit}
                              hitSlop={4}
                              style={({ pressed }) => [
                                styles.catStyleTrigger,
                                pressed && !busy && !atCatLimit && styles.pressed,
                              ]}
                              accessibilityRole="button"
                              accessibilityState={{
                                expanded: catStylePickerOpen,
                                disabled: busy || atCatLimit,
                              }}
                              accessibilityLabel="Choose new category colour and icon"
                            >
                              <View
                                style={[
                                  styles.catBadgeCompact,
                                  { backgroundColor: previewTone.bg },
                                  catStylePickerOpen && {
                                    borderWidth: 1.5,
                                    borderColor: previewTone.color,
                                  },
                                ]}
                              >
                                <Ionicons
                                  name={previewIcon}
                                  size={15}
                                  color={previewTone.color}
                                />
                              </View>
                              <Ionicons
                                name={
                                  catStylePickerOpen
                                    ? "chevron-up"
                                    : "chevron-down"
                                }
                                size={12}
                                color={COLORS.inkSubtle}
                              />
                            </Pressable>
                            <TextInput
                              value={catInput}
                              onChangeText={(t) => {
                                setCatInput(t);
                                setError(null);
                              }}
                              placeholder={
                                atCatLimit
                                  ? `Limit of ${MAX_HOUSEHOLD_CATEGORIES} reached`
                                  : "Add category (e.g. Pets)"
                              }
                              placeholderTextColor={COLORS.inkMuted}
                              maxLength={40}
                              editable={!busy && !atCatLimit}
                              onSubmitEditing={() => {
                                if (catCanAdd) void handleAddCat();
                              }}
                              returnKeyType="done"
                              style={styles.catAddInput}
                              accessibilityLabel="New spending category name"
                            />
                            <Pressable
                              onPress={() => void handleAddCat()}
                              disabled={!catCanAdd}
                              style={({ pressed }) => [
                                styles.catAddAction,
                                pressed && catCanAdd && styles.pressed,
                              ]}
                              accessibilityRole="button"
                              accessibilityState={{
                                disabled: !catCanAdd,
                                busy,
                              }}
                              accessibilityLabel="Add spending category"
                            >
                              <Text
                                style={[
                                  styles.catAddActionText,
                                  !catCanAdd && styles.disabled,
                                ]}
                              >
                                Add
                              </Text>
                            </Pressable>
                          </View>
                          {catStylePickerOpen && !atCatLimit ? (
                            <CategoryStylePicker
                              selectedColor={previewTone.color}
                              selectedIcon={previewIcon}
                              onSelectColor={setCatColor}
                              onSelectIcon={setCatIcon}
                              disabled={busy}
                            />
                          ) : null}
                        </>
                      );
                    })()}
                    <View style={styles.insetSeparator} />
                    <View style={styles.catChipSection}>
                      <View style={styles.catChipBox}>
                        {household.categories.map((cat) => {
                          const vis = getCategoryVisual(
                            cat,
                            household.categoryStyles,
                          );
                          const isProtected =
                            cat.trim().toUpperCase() === PROTECTED_CATEGORY;
                          return (
                            <View
                              key={cat}
                              style={[
                                styles.catPill,
                                !isProtected && styles.catPillRemovable,
                                { backgroundColor: vis.bg },
                              ]}
                            >
                              <Ionicons
                                name={vis.icon}
                                size={14}
                                color={vis.color}
                              />
                              <Text
                                style={[styles.catPillText, { color: vis.color }]}
                                accessibilityLabel={
                                  isProtected
                                    ? `${vis.label}, default category`
                                    : vis.label
                                }
                              >
                                {vis.label}
                              </Text>
                              {!isProtected ? (
                                <Pressable
                                  onPress={() => requestRemoveCat(cat)}
                                  disabled={busy}
                                  hitSlop={{ top: 10, bottom: 10, left: 9, right: 10 }}
                                  style={({ pressed }) => [
                                    styles.catPillCloseBtn,
                                    pressed && !busy && styles.pressed,
                                  ]}
                                  accessibilityRole="button"
                                  accessibilityState={{ disabled: busy }}
                                  accessibilityLabel={`Remove ${vis.label} category`}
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
                      <Text style={styles.catManageTip}>
                        Rename, recolour, or reorder categories anytime in
                        Settings → Categories.
                      </Text>
                    </View>
                  </>
                ) : null}
              </View>
            </>
          ) : null}

          {step === 3 ? (
            <>
              <View style={styles.introBlock}>
                <Text style={styles.heading} accessibilityRole="header">
                  Joint yearly goal
                </Text>
                <Text style={styles.sub}>
                  Shared across everyone&apos;s personal and Together spending
                  for {currentYear}.
                </Text>
              </View>

              <View style={styles.obsidianShadowWrap}>
                <View style={styles.previewCard}>
                  <View style={styles.previewTop}>
                    <Text style={styles.previewTitle} numberOfLines={1}>
                      {previewGoal.name}
                    </Text>
                    <Text
                      style={[
                        styles.previewPct,
                        previewGoal.isComplete && styles.previewPctComplete,
                      ]}
                    >
                      {previewGoal.percent}%
                    </Text>
                  </View>
                  <AnimatedBar
                    progress={previewGoal.barPercent / 100}
                    height={8}
                    borderRadius={4}
                    trackColor={COLORS.obsidianTrack}
                    fillColor={
                      previewGoal.isComplete
                        ? COLORS.obsidianSuccess
                        : COLORS.obsidianTint
                    }
                  />
                  <Text style={styles.previewFoot}>
                    {previewGoal.needsIncomeSetup
                      ? `Add monthly income to track ${formatYtdPeriodLabel(currentYear, currentMonthNum)} automatically.`
                      : previewGoal.deficitCents > 0
                        ? `−${formatCents(previewGoal.deficitCents, currency)} net (${previewGoal.periodLabel}) · Target ${formatWholeOrExact(previewGoal.targetCents, currency)}`
                        : `${formatWholeOrExact(previewGoal.savedCents, currency)} of ${formatWholeOrExact(previewGoal.targetCents, currency)} (${previewGoal.periodLabel})`}
                  </Text>
                  {previewGoal.needsIncomeSetup ? (
                    <Pressable
                      onPress={() => jumpToStep(0)}
                      style={({ pressed }) => [
                        styles.previewJumpBtn,
                        pressed && styles.pressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel="Jump back to add monthly income"
                    >
                      <Text style={styles.previewJumpText}>
                        Add monthly income
                      </Text>
                      <Ionicons
                        name="arrow-forward"
                        size={14}
                        color={COLORS.obsidianInfo}
                      />
                    </Pressable>
                  ) : null}
                </View>
              </View>

              {goalSuggestions.items.length > 0 ? (
                <View style={styles.goalPresetSection}>
                  <Text style={styles.goalPresetCaption}>
                    {goalSuggestions.basis === "after_bills"
                      ? "Suggested (% of annual income after bills)"
                      : "Suggested (% of annual income before bills)"}
                  </Text>
                  <View style={styles.presetRow}>
                    {goalSuggestions.items.map((s) => {
                      const active = previewGoalTarget === s.cents;
                      return (
                        <Pressable
                          key={s.pct}
                          onPress={() => {
                            setGoalTarget(centsToDraft(s.cents));
                            setError(null);
                            void Haptics.selectionAsync().catch(() => undefined);
                          }}
                          hitSlop={{ top: 2, bottom: 2, left: 2, right: 2 }}
                          style={({ pressed }) => [
                            styles.presetChip,
                            styles.goalPresetChip,
                            active && styles.presetChipActive,
                            pressed && styles.pressed,
                          ]}
                          accessibilityRole="button"
                          accessibilityLabel={
                            goalSuggestions.basis === "after_bills"
                              ? `Set yearly target to ${formatWholeOrExact(s.cents, currency)}, ${s.pct} percent of annual income after bills`
                              : `Set yearly target to ${formatWholeOrExact(s.cents, currency)}, ${s.pct} percent of annual income before bills`
                          }
                        >
                          <Text
                            style={[
                              styles.presetChipText,
                              active && styles.presetChipTextActive,
                            ]}
                          >
                            {s.pct}% · {formatWholeOrExact(s.cents, currency)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              <View style={styles.group}>
                <View
                  style={[
                    styles.formRow,
                    stackFormRows && styles.formRowStacked,
                  ]}
                >
                  <Text style={styles.formLabel}>Name</Text>
                  <TextInput
                    value={goalName}
                    onChangeText={(t) => {
                      setGoalName(t);
                      setError(null);
                    }}
                    placeholder="Joint Yearly Savings"
                    placeholderTextColor={COLORS.inkMuted}
                    maxLength={60}
                    returnKeyType="next"
                    onSubmitEditing={() => goalTargetRef.current?.focus()}
                    style={[
                      styles.formInput,
                      stackFormRows && styles.moneyInputStacked,
                    ]}
                    accessibilityLabel="Joint yearly savings goal name"
                  />
                </View>
                <View style={styles.insetSeparator} />
                <View
                  style={[
                    styles.formRow,
                    stackFormRows && styles.formRowStacked,
                  ]}
                >
                  <Text style={styles.formLabel}>Target ({currency})</Text>
                  <View
                    style={[
                      styles.composerMoneyBox,
                      styles.goalMoneyBox,
                      stackFormRows && styles.composerMoneyBoxStacked,
                    ]}
                  >
                    <Text style={styles.moneyPrefix}>{currencySymbol}</Text>
                    <TextInput
                      ref={goalTargetRef}
                      value={goalTarget}
                      onChangeText={(t) => {
                        setGoalTarget(t);
                        setError(null);
                      }}
                      placeholder="12000"
                      placeholderTextColor={COLORS.inkMuted}
                      keyboardType="decimal-pad"
                      inputAccessoryViewID={
                        Platform.OS === "ios"
                          ? GOAL_AMOUNT_ACCESSORY_ID
                          : undefined
                      }
                      style={[
                        styles.composerMoneyInput,
                        stackFormRows && styles.moneyInputStacked,
                      ]}
                      accessibilityLabel={`Joint yearly savings target in ${currency}`}
                    />
                  </View>
                </View>
              </View>

              <View style={styles.section}>
                <SlidingSegmentedControl
                  options={[
                    { key: "auto", label: "Automatic" },
                    { key: "manual", label: "Manual" },
                  ]}
                  selectedKey={goalAuto ? "auto" : "manual"}
                  onSelect={(next) => {
                    setGoalAuto(next === "auto");
                    setError(null);
                  }}
                />

                {!goalAuto ? (
                  <View style={styles.groupSpaced}>
                    <View
                      style={[
                        styles.formRow,
                        stackFormRows && styles.formRowStacked,
                      ]}
                    >
                      <Text style={styles.formLabel}>
                        Saved so far ({currency})
                      </Text>
                      <View
                        style={[
                          styles.composerMoneyBox,
                          styles.goalMoneyBox,
                          stackFormRows && styles.composerMoneyBoxStacked,
                        ]}
                      >
                        <Text style={styles.moneyPrefix}>{currencySymbol}</Text>
                        <TextInput
                          value={goalSavedOverride}
                          onChangeText={(t) => {
                            setGoalSavedOverride(t);
                            setError(null);
                          }}
                          placeholder="0"
                          placeholderTextColor={COLORS.inkMuted}
                          keyboardType="decimal-pad"
                          inputAccessoryViewID={
                            Platform.OS === "ios"
                              ? GOAL_AMOUNT_ACCESSORY_ID
                              : undefined
                          }
                          style={[
                            styles.composerMoneyInput,
                            stackFormRows && styles.moneyInputStacked,
                          ]}
                          accessibilityLabel={`Amount saved so far in ${currentYear} in ${currency}`}
                        />
                      </View>
                    </View>
                  </View>
                ) : null}

                <Text style={styles.footnote}>
                  {goalAuto
                    ? "Tracks combined household income minus fixed bills and logged spending."
                    : "Tracks progress using the saved amount you enter above."}
                </Text>
              </View>

              {!isRerun && !walletConnected ? (
                <Text style={styles.nextHint}>
                  Next, you can optionally link Apple Pay to log in-person taps
                  automatically.
                </Text>
              ) : null}
            </>
          ) : null}

          {step >= 2 ? renderFeedbackBanner() : null}
        </ScrollView>

        <View style={styles.footer}>
          <View style={styles.footerInner}>
            {step > 0 ? (
              <Pressable
                onPress={() =>
                  jumpToStep((step - 1) as StepIndex, { clearEditing: true })
                }
                disabled={busy}
                style={({ pressed }) => [
                  styles.backBtn,
                  pressed && styles.rowPressed,
                ]}
                accessibilityRole="button"
                accessibilityState={{ disabled: busy }}
                accessibilityLabel="Previous step"
              >
                <Text style={styles.backBtnText}>Back</Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => void handleNext()}
              disabled={busy}
              style={({ pressed }) => [
                styles.primaryBtn,
                footerUsesSecondaryTone && styles.footerNavBtn,
                busy && !footerUsesSecondaryTone && styles.primaryBtnBusy,
                pressed &&
                  (footerUsesSecondaryTone
                    ? styles.rowPressed
                    : styles.pressed),
                busy && footerUsesSecondaryTone && styles.disabled,
              ]}
              accessibilityRole="button"
              accessibilityState={{ disabled: busy, busy }}
              accessibilityLabel={primaryCtaLabel}
            >
              {busy ? (
                <ActivityIndicator
                  size="small"
                  color={
                    footerUsesSecondaryTone ? COLORS.primaryText : COLORS.white
                  }
                />
              ) : (
                <View style={styles.footerCtaRow}>
                  <Text
                    style={[
                      styles.primaryBtnText,
                      footerUsesSecondaryTone && styles.footerNavBtnText,
                    ]}
                  >
                    {primaryCtaLabel}
                  </Text>
                  {footerUsesSecondaryTone ? (
                    <Ionicons
                      name="chevron-forward"
                      size={16}
                      color={COLORS.primaryText}
                    />
                  ) : null}
                </View>
              )}
            </Pressable>
          </View>
        </View>

        {step === 0 ? (
          <NumericKeyboardDoneBar
            nativeID={INCOME_AMOUNT_ACCESSORY_ID}
            accessibilityLabel="Dismiss keyboard"
            secondaryAction={
              incomeReady
                ? {
                    label: editingIncomeId ? "Save changes" : "Add income",
                    onPress: () => void saveDraftRecurring("income"),
                    accessibilityLabel: editingIncomeId
                      ? "Save income changes"
                      : "Add monthly income",
                  }
                : undefined
            }
          />
        ) : null}
        {step === 1 ? (
          <NumericKeyboardDoneBar
            nativeID={EXPENSE_AMOUNT_ACCESSORY_ID}
            accessibilityLabel="Dismiss keyboard"
            secondaryAction={
              expenseReady
                ? {
                    label: editingExpenseId ? "Save changes" : "Add bill",
                    onPress: () => void saveDraftRecurring("expense"),
                    accessibilityLabel: editingExpenseId
                      ? "Save bill changes"
                      : "Add monthly bill",
                  }
                : undefined
            }
          />
        ) : null}
        {step === 2 ? (
          <NumericKeyboardDoneBar
            nativeID={BUDGETS_AMOUNT_ACCESSORY_ID}
            accessibilityLabel="Done editing monthly budgets"
          />
        ) : null}
        {step === 3 ? (
          <NumericKeyboardDoneBar
            nativeID={GOAL_AMOUNT_ACCESSORY_ID}
            accessibilityLabel="Dismiss keyboard"
          />
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  flexOne: {
    flex: 1,
  },
  headerWrap: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xs,
    maxWidth: LAYOUT.pageMaxWidth,
    width: "100%",
    alignSelf: "center",
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 44,
  },
  stepCounter: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
  },
  skipBtn: {
    minHeight: 44,
    minWidth: 48,
    alignItems: "flex-end",
    justifyContent: "center",
  },
  skipText: {
    fontSize: 16,
    fontWeight: "500",
    color: COLORS.primaryText,
  },
  stepTabs: {
    flexDirection: "row",
    marginTop: 2,
  },
  stepTab: {
    flex: 1,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  stepTabText: {
    fontSize: 12.5,
    fontWeight: "500",
    color: COLORS.inkMuted,
  },
  stepTabDone: {
    color: COLORS.inkSecondary,
  },
  stepTabActive: {
    color: COLORS.primaryText,
    fontWeight: "600",
  },
  body: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: 32,
    gap: SPACING.lg,
    maxWidth: LAYOUT.pageMaxWidth,
    width: "100%",
    alignSelf: "center",
  },
  introBlock: {
    gap: 6,
  },
  heading: {
    fontSize: 28,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.6,
  },
  sub: {
    fontSize: 14.5,
    color: COLORS.inkMuted,
    lineHeight: 20,
  },
  section: {
    gap: SPACING.sm,
  },
  group: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    overflow: "hidden",
  },
  groupSpaced: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    overflow: "hidden",
    marginTop: SPACING.xs,
  },
  goalPresetSection: {
    gap: 6,
  },
  goalPresetCaption: {
    fontSize: 12.5,
    fontWeight: "500",
    color: COLORS.inkMuted,
    paddingHorizontal: SPACING.xs,
  },
  presetRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  quickFillWrap: {
    gap: 6,
    marginTop: 2,
  },
  quickFillLabel: {
    fontSize: 12.5,
    fontWeight: "500",
    color: COLORS.inkMuted,
  },
  quickFillRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: SPACING.sm,
  },
  presetChip: {
    minHeight: 40,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceMuted,
    justifyContent: "center",
  },
  goalPresetChip: {
    backgroundColor: COLORS.surface,
  },
  presetChipActive: {
    backgroundColor: COLORS.primarySoft,
  },
  presetChipText: {
    fontSize: 13.5,
    fontWeight: "500",
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
  presetChipTextActive: {
    color: COLORS.primaryText,
    fontWeight: "600",
  },
  editBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    backgroundColor: COLORS.primarySoft,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.primaryBorder,
    paddingHorizontal: SPACING.lg,
    minHeight: 40,
  },
  editBannerText: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  stackedField: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    paddingBottom: 10,
    gap: 2,
  },
  composerMoneyBox: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    width: 124,
    minHeight: 44,
    marginVertical: 6,
  },
  goalMoneyBox: {
    width: 140,
  },
  composerMoneyBoxInvalid: {
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: COLORS.dangerBorder,
  },
  composerMoneyBoxStacked: {
    width: "100%",
  },
  composerMoneyInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    fontSize: 16,
    fontWeight: "500",
    color: COLORS.ink,
    textAlign: "right",
    fontVariant: ["tabular-nums"],
  },
  fieldLabel: {
    fontSize: 14,
    fontWeight: "500",
    color: COLORS.inkSecondary,
  },
  fieldHint: {
    fontSize: 12.5,
    lineHeight: 17,
    color: COLORS.inkMuted,
  },
  leftTextInput: {
    minHeight: 44,
    fontSize: 16,
    color: COLORS.ink,
    textAlign: "left",
    paddingVertical: 6,
  },
  scopeField: {
    paddingHorizontal: SPACING.lg,
    paddingTop: 10,
    paddingBottom: 10,
    gap: 6,
  },
  lockedScopeWrap: {
    gap: 6,
  },
  lockedScopePill: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: SPACING.sm,
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    minHeight: 38,
  },
  lockedScopeText: {
    fontSize: 14.5,
    fontWeight: "500",
    color: COLORS.inkSecondary,
  },
  composerFooter: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    paddingTop: 4,
    paddingBottom: SPACING.md,
  },
  composerSecondaryBtn: {
    minHeight: 46,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  composerSecondaryText: {
    fontSize: 15.5,
    fontWeight: "500",
    color: COLORS.inkSecondary,
  },
  composerSubmitBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 46,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.md,
  },
  composerSubmitBtnReady: {
    backgroundColor: COLORS.primary,
  },
  composerSubmitBtnIdle: {
    backgroundColor: COLORS.primarySoft,
  },
  composerSubmitText: {
    fontSize: 15.5,
    fontWeight: "600",
  },
  composerSubmitTextReady: {
    color: COLORS.white,
  },
  composerSubmitTextIdle: {
    color: COLORS.primaryText,
  },
  formRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.md,
    paddingHorizontal: SPACING.lg,
    minHeight: 52,
  },
  formRowStacked: {
    flexDirection: "column",
    alignItems: "stretch",
    paddingVertical: SPACING.sm,
    gap: 2,
  },
  formLabel: {
    fontSize: 16,
    color: COLORS.ink,
  },
  formInput: {
    flex: 1,
    minHeight: 44,
    fontSize: 16,
    color: COLORS.ink,
    textAlign: "right",
  },
  moneyPrefix: {
    fontSize: 16,
    color: COLORS.inkMuted,
    marginRight: 2,
  },
  moneyInputStacked: {
    flex: 1,
    textAlign: "left",
  },
  moneyInputDirty: {
    color: COLORS.primaryText,
    fontWeight: "600",
  },
  moneyInputInvalid: {
    color: COLORS.danger,
    fontWeight: "600",
  },
  listSectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    marginTop: SPACING.xs,
  },
  listSectionTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  listSectionTotal: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  carryStrip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    marginTop: -2,
  },
  carryStripLabel: {
    fontSize: 13.5,
    color: COLORS.inkMuted,
  },
  carryStripVal: {
    fontSize: 13.5,
    fontWeight: "600",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  emptyListBox: {
    backgroundColor: COLORS.surfaceTinted,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.border,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.lg,
  },
  emptyListText: {
    fontSize: 14,
    lineHeight: 20,
    color: COLORS.inkMuted,
  },
  summaryStrip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
  },
  summaryRowInline: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    minHeight: 48,
  },
  summaryStripLabel: {
    flex: 1,
    fontSize: 14,
    color: COLORS.inkMuted,
  },
  summaryStripVal: {
    fontSize: 14.5,
    fontWeight: "600",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  incomeText: {
    color: COLORS.success,
  },
  dangerText: {
    color: COLORS.danger,
  },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 54,
    paddingRight: SPACING.xs,
  },
  listRowEditing: {
    backgroundColor: COLORS.primarySoft,
  },
  listRowMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
    paddingLeft: SPACING.lg,
    paddingRight: SPACING.sm,
    paddingVertical: 10,
    minHeight: 54,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    flexShrink: 0,
  },
  listMid: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  listTitle: {
    fontSize: 16,
    color: COLORS.ink,
  },
  listMeta: {
    fontSize: 13,
    color: COLORS.inkMuted,
  },
  listAmt: {
    fontSize: 15.5,
    fontWeight: "500",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  iconDeleteBtn: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.sm,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  iconBtnPressed: {
    backgroundColor: COLORS.surfaceMuted,
  },
  budgetRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.lg,
    minHeight: 56,
  },
  budgetRowTitleWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    minWidth: 0,
    marginRight: SPACING.sm,
  },
  catBadge: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    marginRight: SPACING.md,
    flexShrink: 0,
  },
  budgetLabel: {
    flex: 1,
    minWidth: 0,
    fontSize: 16,
    color: COLORS.ink,
    marginRight: SPACING.sm,
  },
  disclosureRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.lg,
    minHeight: 50,
  },
  disclosureLabel: {
    fontSize: 15.5,
    color: COLORS.primaryText,
    fontWeight: "500",
    fontVariant: ["tabular-nums"],
  },
  catAddRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: SPACING.md,
    paddingRight: SPACING.xs,
    minHeight: 50,
  },
  catStyleTrigger: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    minHeight: 44,
    paddingLeft: 4,
    paddingRight: SPACING.sm,
    flexShrink: 0,
  },
  catBadgeCompact: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  catAddInput: {
    flex: 1,
    minHeight: 44,
    fontSize: 16,
    color: COLORS.ink,
  },
  catAddAction: {
    minHeight: 44,
    minWidth: 58,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: SPACING.md,
  },
  catAddActionText: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  catChipSection: {
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  catChipBox: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  catPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minHeight: 36,
    paddingLeft: 12,
    paddingRight: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
  },
  catPillRemovable: {
    paddingRight: 6,
  },
  catPillText: {
    fontSize: 13.5,
    fontWeight: "600",
  },
  catPillCloseBtn: {
    width: 24,
    height: 24,
    borderRadius: RADIUS.pill,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 1,
  },
  catManageTip: {
    fontSize: 12.5,
    lineHeight: 17,
    color: COLORS.inkMuted,
  },
  insetSeparator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
    marginLeft: SPACING.lg,
  },
  rowSeparatorDot: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
    marginLeft: 36,
  },
  rowSeparatorIcon: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
    marginLeft: 56,
  },
  obsidianShadowWrap: {
    borderRadius: RADIUS.hero,
    ...SHADOWS.obsidian,
  },
  previewCard: {
    backgroundColor: COLORS.obsidian,
    borderRadius: RADIUS.hero,
    borderWidth: 1,
    borderColor: COLORS.obsidianRim,
    borderTopColor: COLORS.obsidianRimTop,
    padding: SPACING.xl,
    gap: 10,
    overflow: "hidden",
  },
  previewTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  previewTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 16.5,
    fontWeight: "600",
    color: COLORS.obsidianInk,
  },
  previewPct: {
    fontSize: 17,
    fontWeight: "700",
    color: COLORS.obsidianInk,
    fontVariant: ["tabular-nums"],
  },
  previewPctComplete: {
    color: COLORS.obsidianSuccess,
  },
  previewFoot: {
    fontSize: 13,
    color: COLORS.obsidianInkSecondary,
    lineHeight: 18,
    fontVariant: ["tabular-nums"],
  },
  previewJumpBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    alignSelf: "flex-start",
    minHeight: 44,
    marginTop: -2,
    marginBottom: -8,
  },
  previewJumpText: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.obsidianInfo,
  },
  footnote: {
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.inkMuted,
    paddingHorizontal: SPACING.lg,
  },
  nextHint: {
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.inkMuted,
    textAlign: "center",
    paddingHorizontal: SPACING.md,
  },
  errorBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: COLORS.dangerBorder,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    fontWeight: "500",
    color: COLORS.danger,
    lineHeight: 18,
  },
  bannerActionBtn: {
    minHeight: 32,
    paddingHorizontal: SPACING.sm,
    justifyContent: "center",
  },
  bannerActionText: {
    fontSize: 13.5,
    fontWeight: "600",
    color: COLORS.danger,
  },
  noticeBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    backgroundColor: COLORS.successSoft,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  noticeText: {
    flex: 1,
    fontSize: 13,
    fontWeight: "500",
    color: COLORS.success,
    lineHeight: 18,
  },
  footer: {
    backgroundColor: COLORS.bg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.divider,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
  },
  footerInner: {
    flexDirection: "row",
    gap: SPACING.sm,
    maxWidth: LAYOUT.pageMaxWidth,
    width: "100%",
    alignSelf: "center",
  },
  backBtn: {
    minHeight: 50,
    paddingHorizontal: SPACING.xl,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  backBtnText: {
    fontSize: 16,
    fontWeight: "500",
    color: COLORS.inkSecondary,
  },
  primaryBtn: {
    flex: 1,
    minHeight: 50,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: SPACING.lg,
  },
  primaryBtnBusy: {
    backgroundColor: COLORS.primaryBusy,
  },
  primaryBtnText: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.white,
  },
  footerNavBtn: {
    backgroundColor: COLORS.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.border,
  },
  footerNavBtnText: {
    color: COLORS.primaryText,
  },
  footerCtaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  rowPressed: {
    backgroundColor: COLORS.surfaceMuted,
  },
  pressed: {
    opacity: 0.65,
  },
  disabled: {
    opacity: 0.4,
  },
});
