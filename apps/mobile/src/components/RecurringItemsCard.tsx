import {
  formatCents,
  type BudgetScope,
  type CategoryStyle,
  type Member,
  type RecurringItem,
  type RecurringItemKind,
} from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import type { SaveRecurringItemValues } from "../context/BudgetContext";
import { getCategoryVisual } from "../lib/categories";
import { confirmAction } from "../lib/confirm";
import { centsToDraft, parseNonNegativeCents } from "../lib/moneyDraft";
import { TOGETHER_ACCENT, getMemberSummaryColors } from "../lib/summary";
import {
  canChangeBudgetScope,
  canEditRecurringItem,
} from "../lib/transactions";
import { COLORS, RADIUS, SPACING, getCurrencySymbol } from "../theme";
import { Ionicons } from "./Icon";
import { SlidingSegmentedControl } from "./Motion";
import { NumericKeyboardDoneBar } from "./NumericKeyboardDoneBar";
import { SheetHeader } from "./SheetHeader";

const RECURRING_AMOUNT_ACCESSORY_ID = "recurring-amount-done";
const INCOME_QUICK_PRESETS: ReadonlyArray<string> = [
  "Salary",
  "Rental income",
  "Side income",
  "Dividends",
];

export interface RecurringEditorHeaderState {
  title: string;
  saving: boolean;
  onCancel: () => void;
  onSave: () => void;
}

interface RecurringItemsCardProps {
  items: ReadonlyArray<RecurringItem>;
  members: ReadonlyArray<Member>;
  activeMember: Member;
  categories: ReadonlyArray<string>;
  categoryStyles?: Record<string, CategoryStyle>;
  currencyCode: string;
  onSave: (values: SaveRecurringItemValues) => Promise<void>;
  onDelete: (itemId: string) => Promise<void>;
  /** Initial segmented tab when opening the sheet (defaults to `"expense"`). */
  initialTab?: RecurringItemKind;
  /** Optional callback used by the parent sheet to track inline edit state. */
  onEditingChange?: (editing: boolean) => void;
  /**
   * Optional callback allowing the parent sheet to hoist and pin Cancel / Save
   * inside its non-scrolling header while editing an item.
   */
  onEditorHeaderChange?: (header: RecurringEditorHeaderState | null) => void;
}

/**
 * Inset-grouped recurring monthly income and fixed bills editor displayed
 * inside the Settings sheet. Switches inline into a form sub-view rather than
 * presenting a stacked native iOS modal on top of the sheet.
 */
export function RecurringItemsCard({
  items,
  members,
  activeMember,
  categories,
  categoryStyles,
  currencyCode,
  onSave,
  onDelete,
  initialTab = "expense",
  onEditingChange,
  onEditorHeaderChange,
}: RecurringItemsCardProps) {
  const [tab, setTab] = useState<RecurringItemKind>(initialTab);
  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<RecurringItem | null>(null);
  const [initialEditorKind, setInitialEditorKind] =
    useState<RecurringItemKind>("expense");
  const [initialEditorScope, setInitialEditorScope] =
    useState<BudgetScope>("together");
  const [kind, setKind] = useState<RecurringItemKind>("expense");
  const [budgetScope, setBudgetScope] = useState<BudgetScope>("together");
  const [nameInput, setNameInput] = useState("");
  const [amountInput, setAmountInput] = useState("");
  const [categoryType, setCategoryType] = useState<string | null>(null);
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const savingRef = useRef(false);
  const mountedRef = useRef(true);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevMemberIdRef = useRef(activeMember.id);
  const onEditingChangeRef = useRef(onEditingChange);
  onEditingChangeRef.current = onEditingChange;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    };
  }, []);

  // Reset inline editor cleanly if the active household member changes.
  useEffect(() => {
    if (prevMemberIdRef.current !== activeMember.id) {
      prevMemberIdRef.current = activeMember.id;
      setEditorOpen(false);
      setEditing(null);
      setFormError(null);
      setSavedNotice(null);
      onEditingChangeRef.current?.(false);
    }
  }, [activeMember.id]);

  const currencySymbol = useMemo(
    () => getCurrencySymbol(currencyCode),
    [currencyCode],
  );

  const memberMap = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members],
  );

  const {
    filtered,
    expenseCount,
    incomeCount,
    totalExpenseCents,
    totalIncomeCents,
  } = useMemo(() => {
    let exp = 0;
    let inc = 0;
    let expCount = 0;
    let incCount = 0;
    const list: RecurringItem[] = [];
    for (const item of items) {
      if (item.kind === "income") {
        incCount += 1;
        if (item.isActive) inc += item.amountCents;
      } else {
        expCount += 1;
        if (item.isActive) exp += item.amountCents;
      }
      if (item.kind === tab) {
        list.push(item);
      }
    }
    return {
      filtered: list,
      expenseCount: expCount,
      incomeCount: incCount,
      totalExpenseCents: exp,
      totalIncomeCents: inc,
    };
  }, [items, tab]);

  const personalAccent = useMemo(
    () => getMemberSummaryColors(activeMember).color,
    [activeMember],
  );

  const editorIsDirty = useMemo(() => {
    if (!editorOpen) return false;
    const effectiveCategory = kind === "income" ? null : categoryType;
    if (!editing) {
      return (
        nameInput.trim().length > 0 ||
        amountInput.trim().length > 0 ||
        effectiveCategory !== null ||
        !isActive ||
        kind !== initialEditorKind ||
        budgetScope !== initialEditorScope
      );
    }
    return (
      kind !== editing.kind ||
      budgetScope !== editing.budgetScope ||
      nameInput.trim() !== editing.name ||
      amountInput.trim() !== centsToDraft(editing.amountCents) ||
      effectiveCategory !== editing.categoryType ||
      isActive !== editing.isActive
    );
  }, [
    editorOpen,
    editing,
    kind,
    budgetScope,
    nameInput,
    amountInput,
    categoryType,
    isActive,
    initialEditorKind,
    initialEditorScope,
  ]);

  const showSavedToast = useCallback((message: string) => {
    if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    setSavedNotice(message);
    savedTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setSavedNotice(null);
    }, 2600);
  }, []);

  const setEditorVisible = useCallback((next: boolean) => {
    setEditorOpen(next);
    onEditingChangeRef.current?.(next);
  }, []);

  function openAdd(defaultKind: RecurringItemKind) {
    const defaultScope: BudgetScope =
      defaultKind === "expense" ? "together" : "personal";
    setEditing(null);
    setInitialEditorKind(defaultKind);
    setInitialEditorScope(defaultScope);
    setKind(defaultKind);
    setBudgetScope(defaultScope);
    setNameInput("");
    setAmountInput("");
    setCategoryType(null);
    setIsActive(true);
    setFormError(null);
    setSavedNotice(null);
    setEditorVisible(true);
  }

  function openEdit(item: RecurringItem) {
    if (!canEditRecurringItem(item, activeMember.id)) return;
    setEditing(item);
    setInitialEditorKind(item.kind);
    setInitialEditorScope(item.budgetScope);
    setKind(item.kind);
    setBudgetScope(item.budgetScope);
    setNameInput(item.name);
    setAmountInput(centsToDraft(item.amountCents));
    setCategoryType(item.categoryType);
    setIsActive(item.isActive);
    setFormError(null);
    setSavedNotice(null);
    setEditorVisible(true);
  }

  const requestCloseEditor = useCallback(async () => {
    if (savingRef.current) return;
    if (editorIsDirty) {
      const confirmed = await confirmAction({
        title: "Discard changes?",
        message: "Your edits to this recurring item haven't been saved.",
        confirmLabel: "Discard",
        cancelLabel: "Keep editing",
        destructive: true,
      });
      if (!confirmed || !mountedRef.current) return;
    }
    setFormError(null);
    setEditorVisible(false);
  }, [editorIsDirty, setEditorVisible]);

  const handleSubmit = useCallback(async () => {
    if (savingRef.current) return;
    const cleanName = nameInput.trim();
    if (!cleanName) {
      setFormError("Enter a name, such as Rent, Internet, or Salary.");
      return;
    }
    const cents = parseNonNegativeCents(amountInput);
    if (cents === null || cents <= 0) {
      setFormError(
        `Enter a valid monthly amount greater than ${currencySymbol}0.00.`,
      );
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setFormError(null);
    try {
      await onSave({
        id: editing?.id ?? null,
        kind,
        budgetScope,
        name: cleanName,
        categoryType: kind === "income" ? null : categoryType,
        amountCents: cents,
        isActive,
      });
      if (!mountedRef.current) return;
      setTab(kind);
      setEditorVisible(false);
      showSavedToast("Saved");
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
    } catch (err) {
      if (!mountedRef.current) return;
      setFormError(
        err instanceof Error ? err.message : "Could not save this item.",
      );
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  }, [
    nameInput,
    amountInput,
    onSave,
    editing,
    kind,
    budgetScope,
    categoryType,
    isActive,
    currencySymbol,
    setEditorVisible,
    showSavedToast,
  ]);

  async function handleDeletePress(item: RecurringItem) {
    if (savingRef.current) return;
    const itemGroupLabel =
      item.kind === "income" ? "monthly income" : "fixed bills";
    const confirmed = await confirmAction({
      title: `Delete ${item.name}?`,
      message: `Remove ${item.name} (${formatCents(item.amountCents, currencyCode)}/mo) from your ${itemGroupLabel}?`,
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!confirmed || !mountedRef.current || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setFormError(null);
    try {
      await onDelete(item.id);
      if (!mountedRef.current) return;
      setEditorVisible(false);
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
    } catch (err) {
      if (!mountedRef.current) return;
      setFormError(
        err instanceof Error ? err.message : "Could not delete this item.",
      );
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  }

  const editorTitle = editing
    ? kind === "income"
      ? "Edit income"
      : "Edit fixed bill"
    : kind === "income"
      ? "New income"
      : "New fixed bill";

  const cancelRef = useRef(requestCloseEditor);
  cancelRef.current = requestCloseEditor;
  const submitRef = useRef(handleSubmit);
  submitRef.current = handleSubmit;

  useEffect(() => {
    if (!onEditorHeaderChange) return;
    if (!editorOpen) {
      onEditorHeaderChange(null);
      return;
    }
    onEditorHeaderChange({
      title: editorTitle,
      saving,
      onCancel: () => void cancelRef.current(),
      onSave: () => void submitRef.current(),
    });
  }, [onEditorHeaderChange, editorOpen, editorTitle, saving]);

  useEffect(() => {
    return () => {
      onEditorHeaderChange?.(null);
    };
  }, [onEditorHeaderChange]);

  const scopeLockedToTogether =
    editing !== null &&
    editing.budgetScope === "together" &&
    !canChangeBudgetScope(editing, activeMember.id);

  if (editorOpen) {
    return (
      <View style={styles.root}>
        {!onEditorHeaderChange ? (
          <SheetHeader
            variant="grouped"
            showBorder={false}
            title={editorTitle}
            style={styles.inlineHeader}
            leftAction={{
              label: "Cancel",
              onPress: () => void requestCloseEditor(),
              disabled: saving,
              accessibilityLabel: "Cancel editing recurring item",
            }}
            rightAction={{
              label: saving ? "Saving…" : "Save",
              onPress: () => void handleSubmit(),
              busy: saving,
              primary: true,
              accessibilityLabel: "Save recurring item",
            }}
          />
        ) : null}

        <SlidingSegmentedControl
          options={[
            { key: "expense", label: "Fixed bill" },
            { key: "income", label: "Income" },
          ]}
          selectedKey={kind}
          onSelect={(next) => {
            const nextKind = next as RecurringItemKind;
            setKind(nextKind);
            if (nextKind === "income") setCategoryType(null);
            setFormError(null);
          }}
        />

        <View style={styles.section}>
          {scopeLockedToTogether ? (
            <>
              <View style={styles.group}>
                <View style={styles.formRow}>
                  <Text style={styles.formLabel}>Applies to</Text>
                  <Text style={styles.formStaticValue}>Together</Text>
                </View>
              </View>
              <Text style={styles.footnote}>
                Only the person who added this shared item can move it back to
                Personal.
              </Text>
            </>
          ) : (
            <SlidingSegmentedControl
              options={[
                {
                  key: "personal",
                  label: activeMember.displayName,
                  dotColor: personalAccent,
                },
                {
                  key: "together",
                  label: "Together",
                  dotColor: TOGETHER_ACCENT.color,
                },
              ]}
              selectedKey={budgetScope}
              onSelect={(next) => setBudgetScope(next as BudgetScope)}
            />
          )}
        </View>

        <View style={styles.group}>
          <View style={styles.formRow}>
            <Text style={styles.formLabel}>Name</Text>
            <TextInput
              value={nameInput}
              onChangeText={(t) => {
                setNameInput(t);
                setFormError(null);
              }}
              placeholder={
                kind === "income"
                  ? "Salary, Rental income, Side income"
                  : "Rent, Internet, Gym"
              }
              placeholderTextColor={COLORS.inkMuted}
              maxLength={120}
              style={styles.formInput}
              accessibilityLabel="Recurring item name"
            />
          </View>
          <View style={styles.formSeparator} />
          <View style={styles.formRow}>
            <Text style={styles.formLabel}>Monthly ({currencyCode})</Text>
            <View style={styles.moneyInputWrap}>
              <Text style={styles.moneyPrefix}>{currencySymbol}</Text>
              <TextInput
                value={amountInput}
                onChangeText={(t) => {
                  setAmountInput(t);
                  setFormError(null);
                }}
                placeholder="0.00"
                placeholderTextColor={COLORS.inkMuted}
                keyboardType="decimal-pad"
                inputAccessoryViewID={
                  Platform.OS === "ios"
                    ? RECURRING_AMOUNT_ACCESSORY_ID
                    : undefined
                }
                style={styles.moneyInput}
                accessibilityLabel={`Monthly amount in ${currencyCode}`}
              />
            </View>
          </View>
        </View>

        {kind === "income" ? (
          <View style={styles.section}>
            <Text style={styles.sectionCaption}>Quick fill</Text>
            <View style={styles.chipWrap}>
              {INCOME_QUICK_PRESETS.map((preset) => {
                const selected =
                  nameInput.trim().toLowerCase() === preset.toLowerCase();
                return (
                  <Pressable
                    key={preset}
                    onPress={() => {
                      setNameInput(preset);
                      setFormError(null);
                    }}
                    hitSlop={4}
                    style={[styles.chip, selected && styles.chipActive]}
                    accessibilityRole="button"
                    accessibilityLabel={`Use ${preset} preset`}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        selected && styles.chipTextActive,
                      ]}
                    >
                      {preset}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : (
          <View style={styles.section}>
            <Text style={styles.sectionCaption}>Category (optional)</Text>
            <View
              style={styles.chipWrap}
              accessibilityRole="radiogroup"
              accessibilityLabel="Fixed bill category"
            >
              <Pressable
                onPress={() => setCategoryType(null)}
                hitSlop={4}
                style={[
                  styles.chip,
                  categoryType === null && styles.chipActive,
                ]}
                accessibilityRole="radio"
                aria-checked={categoryType === null}
                accessibilityLabel="No category"
                accessibilityState={{ checked: categoryType === null }}
              >
                <Text
                  style={[
                    styles.chipText,
                    categoryType === null && styles.chipTextActive,
                  ]}
                >
                  None
                </Text>
              </Pressable>
              {categories.map((cat) => {
                const vis = getCategoryVisual(cat, categoryStyles);
                const selected = categoryType === cat;
                return (
                  <Pressable
                    key={cat}
                    onPress={() => setCategoryType(cat)}
                    hitSlop={4}
                    style={[
                      styles.chip,
                      selected && { backgroundColor: vis.bg },
                    ]}
                    accessibilityRole="radio"
                    aria-checked={selected}
                    accessibilityLabel={vis.label}
                    accessibilityState={{ checked: selected }}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        selected && { color: vis.color, fontWeight: "600" },
                      ]}
                    >
                      {vis.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}

        <View style={styles.section}>
          <View style={styles.group}>
            <View style={styles.formRow}>
              <Text style={styles.formLabel}>Active</Text>
              <Switch
                value={isActive}
                onValueChange={setIsActive}
                trackColor={{ false: COLORS.separator, true: COLORS.success }}
                thumbColor={COLORS.white}
                accessibilityLabel="Include this item in monthly totals"
              />
            </View>
          </View>
          <Text style={styles.footnote}>
            Turn off to pause this item without deleting it.
          </Text>
        </View>

        {formError ? (
          <View style={styles.errorBanner} accessibilityRole="alert">
            <Ionicons
              name="alert-circle-outline"
              size={16}
              color={COLORS.danger}
            />
            <Text style={styles.errorText}>{formError}</Text>
          </View>
        ) : null}

        {editing ? (
          <View style={styles.group}>
            <Pressable
              onPress={() => void handleDeletePress(editing)}
              disabled={saving}
              style={({ pressed }) => [
                styles.destructiveRow,
                pressed && !saving && styles.rowPressed,
                saving && styles.disabled,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`Delete ${editing.name}`}
              accessibilityState={{ disabled: saving, busy: saving }}
            >
              <Text style={styles.destructiveText}>
                Delete {editing.kind === "income" ? "income" : "fixed bill"}
              </Text>
            </Pressable>
          </View>
        ) : null}

        <NumericKeyboardDoneBar nativeID={RECURRING_AMOUNT_ACCESSORY_ID} />
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <View style={styles.totalsCard}>
        <View style={styles.totalCell}>
          <Text style={styles.totalLabel}>Monthly income</Text>
          <Text style={[styles.totalValue, styles.incomeText]}>
            +{formatCents(totalIncomeCents, currencyCode)}
          </Text>
        </View>
        <View style={styles.totalDivider} />
        <View style={styles.totalCell}>
          <Text style={styles.totalLabel}>Fixed bills</Text>
          <Text style={styles.totalValue}>
            −{formatCents(totalExpenseCents, currencyCode)}
          </Text>
        </View>
      </View>

      <SlidingSegmentedControl
        options={[
          { key: "expense", label: `Fixed bills (${expenseCount})` },
          { key: "income", label: `Income (${incomeCount})` },
        ]}
        selectedKey={tab}
        onSelect={(next) => {
          setTab(next as RecurringItemKind);
          setSavedNotice(null);
        }}
      />

      {savedNotice ? (
        <View style={styles.statusBanner} accessibilityRole="status">
          <Ionicons
            name="checkmark-circle-outline"
            size={16}
            color={COLORS.success}
          />
          <Text style={styles.statusText}>{savedNotice}</Text>
        </View>
      ) : null}

      <View style={styles.section}>
        <View style={styles.group}>
          {filtered.length === 0 ? (
            <View style={styles.emptyRow}>
              <Text style={styles.emptyText}>
                {tab === "income"
                  ? "No monthly income added yet."
                  : "No fixed monthly bills added yet."}
              </Text>
            </View>
          ) : (
            filtered.map((item, idx) => {
              const owner = memberMap.get(item.memberId);
              const editable = canEditRecurringItem(item, activeMember.id);
              const isTogether = item.budgetScope === "together";
              const accent = isTogether
                ? TOGETHER_ACCENT
                : owner
                  ? getMemberSummaryColors(owner)
                  : null;
              const scopeLabel = isTogether
                ? "Together"
                : (owner?.displayName ?? "Personal");
              const catLabel = item.categoryType
                ? getCategoryVisual(item.categoryType, categoryStyles).label
                : null;
              const visibleMeta = [
                scopeLabel,
                catLabel,
                !editable ? "View only" : null,
              ]
                .filter(Boolean)
                .join(" · ");
              const a11yMeta = [
                scopeLabel,
                catLabel,
                !item.isActive ? "Paused" : null,
                !editable ? "View only" : null,
              ]
                .filter(Boolean)
                .join(" · ");
              const isLastItem = idx === filtered.length - 1;

              return (
                <View key={item.id}>
                  <Pressable
                    onPress={() => openEdit(item)}
                    disabled={!editable}
                    style={({ pressed }) => [
                      styles.row,
                      pressed && editable && styles.rowPressed,
                    ]}
                    accessibilityRole={editable ? "button" : "text"}
                    accessibilityLabel={`${item.name}, ${formatCents(item.amountCents, currencyCode)} per month, ${a11yMeta}`}
                    accessibilityState={
                      editable ? { disabled: false } : undefined
                    }
                  >
                    <View
                      style={[
                        styles.dot,
                        {
                          backgroundColor: !item.isActive
                            ? COLORS.inkMuted
                            : (accent?.color ?? COLORS.inkMuted),
                        },
                      ]}
                      accessibilityElementsHidden
                      importantForAccessibility="no"
                    />
                    <View style={styles.rowMid}>
                      <View style={styles.rowTitleLine}>
                        <Text style={styles.rowTitle} numberOfLines={1}>
                          {item.name}
                        </Text>
                        {!item.isActive ? (
                          <View style={styles.pausedPill}>
                            <Text style={styles.pausedPillText}>Paused</Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={styles.rowMeta} numberOfLines={1}>
                        {visibleMeta}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.rowAmount,
                        item.kind === "income" && styles.incomeText,
                        !item.isActive && styles.rowAmountPaused,
                      ]}
                    >
                      {item.kind === "income" ? "+" : "−"}
                      {formatCents(item.amountCents, currencyCode)}
                    </Text>
                    {editable ? (
                      <Ionicons
                        name="chevron-forward"
                        size={16}
                        color={COLORS.inkSubtle}
                      />
                    ) : (
                      <View
                        style={styles.chevronSpacer}
                        accessibilityElementsHidden
                        importantForAccessibility="no"
                      />
                    )}
                  </Pressable>
                  {!isLastItem ? <View style={styles.rowSeparator} /> : null}
                </View>
              );
            })
          )}

          <View style={styles.formSeparator} />
          <Pressable
            onPress={() => openAdd(tab)}
            style={({ pressed }) => [
              styles.addRowBtn,
              pressed && styles.rowPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Add recurring monthly ${tab}`}
          >
            <Ionicons name="add" size={20} color={COLORS.primaryText} />
            <Text style={styles.addRowText}>
              {tab === "income" ? "Add monthly income" : "Add fixed bill"}
            </Text>
          </Pressable>
        </View>

        {tab === "income" ? (
          <Text style={styles.footnote}>
            For one-off or irregular income, tap + on Home and choose Income.
          </Text>
        ) : null}

        <Text style={styles.footnote}>
          Counted automatically in your monthly totals and yearly savings goal
          without filling your transaction list.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: SPACING.xl,
  },
  inlineHeader: {
    marginHorizontal: -SPACING.lg,
    marginTop: -SPACING.sm,
  },
  section: {
    gap: SPACING.sm,
  },
  sectionCaption: {
    fontSize: 13,
    fontWeight: "500",
    color: COLORS.inkMuted,
    paddingHorizontal: SPACING.lg,
  },
  group: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    overflow: "hidden",
  },
  totalsCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    paddingVertical: 14,
    paddingHorizontal: SPACING.lg,
  },
  totalCell: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  totalDivider: {
    width: StyleSheet.hairlineWidth,
    height: 32,
    backgroundColor: COLORS.divider,
    marginHorizontal: SPACING.md,
  },
  totalLabel: {
    fontSize: 13,
    color: COLORS.inkMuted,
  },
  totalValue: {
    fontSize: 18,
    fontWeight: "600",
    color: COLORS.ink,
    letterSpacing: -0.3,
    fontVariant: ["tabular-nums"],
  },
  incomeText: {
    color: COLORS.success,
  },
  emptyRow: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.lg,
  },
  emptyText: {
    fontSize: 15,
    color: COLORS.inkMuted,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
    paddingHorizontal: SPACING.lg,
    paddingVertical: 11,
    minHeight: 54,
  },
  rowSeparator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
    marginLeft: 36,
  },
  formSeparator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
    marginLeft: SPACING.lg,
  },
  rowPressed: {
    backgroundColor: COLORS.surfaceMuted,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    flexShrink: 0,
  },
  rowMid: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowTitleLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minWidth: 0,
  },
  rowTitle: {
    flexShrink: 1,
    fontSize: 16,
    fontWeight: "400",
    color: COLORS.ink,
  },
  pausedPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceSubtle,
    flexShrink: 0,
  },
  pausedPillText: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  rowMeta: {
    fontSize: 13,
    color: COLORS.inkMuted,
  },
  rowAmount: {
    fontSize: 15.5,
    fontWeight: "500",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  rowAmountPaused: {
    color: COLORS.inkMuted,
  },
  chevronSpacer: {
    width: 16,
    flexShrink: 0,
  },
  addRowBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    minHeight: 50,
  },
  addRowText: {
    fontSize: 16,
    fontWeight: "500",
    color: COLORS.primaryText,
  },
  disabled: {
    opacity: 0.42,
  },
  formRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.md,
    paddingHorizontal: SPACING.lg,
    minHeight: 50,
  },
  formLabel: {
    fontSize: 16,
    color: COLORS.ink,
  },
  formStaticValue: {
    fontSize: 16,
    color: COLORS.inkMuted,
  },
  formInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    fontSize: 16,
    color: COLORS.ink,
    textAlign: "right",
  },
  moneyInputWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
  },
  moneyPrefix: {
    fontSize: 16,
    color: COLORS.inkMuted,
    marginRight: 3,
  },
  moneyInput: {
    minWidth: 88,
    maxWidth: 160,
    minHeight: 44,
    fontSize: 16,
    color: COLORS.ink,
    textAlign: "right",
    fontVariant: ["tabular-nums"],
  },
  chipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.sm,
  },
  chip: {
    minHeight: 36,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    justifyContent: "center",
  },
  chipActive: {
    backgroundColor: COLORS.primarySoft,
  },
  chipText: {
    fontSize: 14,
    color: COLORS.inkSecondary,
  },
  chipTextActive: {
    color: COLORS.primaryText,
    fontWeight: "600",
  },
  footnote: {
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.inkMuted,
    paddingHorizontal: SPACING.lg,
  },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    backgroundColor: COLORS.dangerSoft,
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
  statusBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    backgroundColor: COLORS.successSoft,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  statusText: {
    flex: 1,
    fontSize: 13,
    fontWeight: "500",
    color: COLORS.success,
    lineHeight: 18,
  },
  destructiveRow: {
    minHeight: 50,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: SPACING.lg,
  },
  destructiveText: {
    fontSize: 16,
    color: COLORS.danger,
  },
});
