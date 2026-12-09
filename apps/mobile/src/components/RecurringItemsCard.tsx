import { Ionicons } from "@expo/vector-icons";
import {
  centsToDecimalNumber,
  formatCents,
  parseCurrencyToCents,
  type BudgetScope,
  type Member,
  type RecurringItem,
  type RecurringItemKind,
} from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useState } from "react";
import {
  Alert,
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
import { TOGETHER_ACCENT, getMemberSummaryColors } from "../lib/summary";
import {
  canChangeBudgetScope,
  canEditRecurringItem,
} from "../lib/transactions";
import { COLORS, RADIUS, SPACING } from "../theme";
import { SlidingSegmentedControl } from "./Motion";

interface RecurringItemsCardProps {
  items: ReadonlyArray<RecurringItem>;
  members: ReadonlyArray<Member>;
  activeMember: Member;
  categories: ReadonlyArray<string>;
  currencyCode: string;
  onSave: (values: SaveRecurringItemValues) => Promise<void>;
  onDelete: (itemId: string) => Promise<void>;
  /** Initial segmented tab when opening the sheet (defaults to `"expense"`). */
  initialTab?: RecurringItemKind;
  /** Optional callback used by the parent sheet to hide its header during inline edits. */
  onEditingChange?: (editing: boolean) => void;
}

/**
 * Inset-grouped recurring monthly income and bills editor displayed inside the
 * Settings sheet. Switches inline into a form sub-view rather than presenting a
 * stacked native iOS modal on top of the sheet.
 */
export function RecurringItemsCard({
  items,
  members,
  activeMember,
  categories,
  currencyCode,
  onSave,
  onDelete,
  initialTab = "expense",
  onEditingChange,
}: RecurringItemsCardProps) {
  const [tab, setTab] = useState<RecurringItemKind>(initialTab);
  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<RecurringItem | null>(null);
  const [kind, setKind] = useState<RecurringItemKind>("expense");
  const [budgetScope, setBudgetScope] = useState<BudgetScope>("personal");
  const [nameInput, setNameInput] = useState("");
  const [amountInput, setAmountInput] = useState("");
  const [categoryType, setCategoryType] = useState<string | null>(null);
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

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

  function setEditorVisible(next: boolean) {
    setEditorOpen(next);
    onEditingChange?.(next);
  }

  function openAdd(defaultKind: RecurringItemKind) {
    setEditing(null);
    setKind(defaultKind);
    setBudgetScope("personal");
    setNameInput("");
    setAmountInput("");
    setCategoryType(null);
    setIsActive(true);
    setFormError(null);
    setEditorVisible(true);
  }

  function openEdit(item: RecurringItem) {
    if (!canEditRecurringItem(item, activeMember.id)) return;
    setEditing(item);
    setKind(item.kind);
    setBudgetScope(item.budgetScope);
    setNameInput(item.name);
    setAmountInput(
      item.amountCents % 100 === 0
        ? String(item.amountCents / 100)
        : centsToDecimalNumber(item.amountCents).toFixed(2),
    );
    setCategoryType(item.categoryType);
    setIsActive(item.isActive);
    setFormError(null);
    setEditorVisible(true);
  }

  function closeEditor() {
    if (saving) return;
    setFormError(null);
    setEditorVisible(false);
  }

  async function handleSubmit() {
    const cleanName = nameInput.trim();
    if (!cleanName) {
      setFormError("Enter a name, such as Rent, Internet, or Salary.");
      return;
    }
    let cents: number;
    try {
      cents = parseCurrencyToCents(amountInput);
    } catch {
      setFormError("Enter a valid monthly amount greater than $0.00.");
      return;
    }
    if (cents <= 0) {
      setFormError("Amount must be greater than $0.00.");
      return;
    }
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
      setTab(kind);
      setEditorVisible(false);
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Could not save this item.",
      );
    } finally {
      setSaving(false);
    }
  }

  function confirmDelete(item: RecurringItem) {
    const message = `Remove ${item.name} (${formatCents(item.amountCents, currencyCode)}/mo) from your recurring totals?`;
    const run = async () => {
      setSaving(true);
      try {
        await onDelete(item.id);
        setEditorVisible(false);
        await Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success,
        ).catch(() => undefined);
      } catch (err) {
        setFormError(
          err instanceof Error ? err.message : "Could not delete this item.",
        );
      } finally {
        setSaving(false);
      }
    };
    if (Platform.OS === "web" && typeof window !== "undefined") {
      if (window.confirm(`Delete ${item.name}?\n\n${message}`)) void run();
      return;
    }
    Alert.alert(`Delete ${item.name}?`, message, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => void run() },
    ]);
  }

  const scopeLockedToTogether =
    editing !== null &&
    editing.budgetScope === "together" &&
    !canChangeBudgetScope(editing, activeMember.id);

  if (editorOpen) {
    const noun = kind === "income" ? "Income" : "Expense";
    return (
      <View style={styles.root}>
        <View style={styles.inlineNav}>
          <Pressable
            onPress={closeEditor}
            disabled={saving}
            style={({ pressed }) => [
              styles.inlineNavBtn,
              styles.inlineNavLeft,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Cancel editing recurring item"
          >
            <Text style={styles.inlineNavCancel}>Cancel</Text>
          </Pressable>
          <Text style={styles.inlineNavTitle} numberOfLines={1}>
            {editing ? `Edit ${noun}` : `New ${noun}`}
          </Text>
          <Pressable
            onPress={() => void handleSubmit()}
            disabled={saving}
            style={({ pressed }) => [
              styles.inlineNavBtn,
              styles.inlineNavRight,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Save recurring item"
          >
            <Text style={[styles.inlineNavSave, saving && styles.disabled]}>
              {saving ? "Saving…" : "Save"}
            </Text>
          </Pressable>
        </View>

        <SlidingSegmentedControl
          options={[
            { key: "expense", label: "Expense" },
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
                  ? "Salary, Rental income, Freelance"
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
              <Text style={styles.moneyPrefix}>$</Text>
              <TextInput
                value={amountInput}
                onChangeText={(t) => {
                  setAmountInput(t);
                  setFormError(null);
                }}
                placeholder="0.00"
                placeholderTextColor={COLORS.inkMuted}
                keyboardType="decimal-pad"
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
              {["Salary", "Rental income", "Side income", "Bonus"].map(
                (preset) => {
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
                },
              )}
            </View>
          </View>
        ) : (
          <View style={styles.section}>
            <Text style={styles.sectionCaption}>Category (optional)</Text>
            <View style={styles.chipWrap}>
              <Pressable
                onPress={() => setCategoryType(null)}
                hitSlop={4}
                style={[
                  styles.chip,
                  categoryType === null && styles.chipActive,
                ]}
                accessibilityRole="radio"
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
                const vis = getCategoryVisual(cat);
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
              onPress={() => confirmDelete(editing)}
              disabled={saving}
              style={({ pressed }) => [
                styles.destructiveRow,
                pressed && styles.rowPressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`Delete ${editing.name}`}
            >
              <Text style={styles.destructiveText}>
                Delete {kind === "income" ? "income" : "expense"}
              </Text>
            </Pressable>
          </View>
        ) : null}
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
          { key: "expense", label: `Expenses (${expenseCount})` },
          { key: "income", label: `Income (${incomeCount})` },
        ]}
        selectedKey={tab}
        onSelect={(next) => setTab(next as RecurringItemKind)}
      />

      <View style={styles.section}>
        <View style={styles.group}>
          {filtered.length === 0 ? (
            <View style={styles.emptyRow}>
              <Text style={styles.emptyText}>
                {tab === "income"
                  ? "No monthly income added yet."
                  : "No monthly expenses added yet."}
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
                : owner?.displayName ?? "Personal";
              const catLabel = item.categoryType
                ? getCategoryVisual(item.categoryType).label
                : null;
              const meta = [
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
                      !item.isActive && styles.rowPaused,
                      pressed && editable && styles.rowPressed,
                    ]}
                    accessibilityRole={editable ? "button" : "text"}
                    accessibilityLabel={`${item.name}, ${formatCents(item.amountCents, currencyCode)} per month, ${meta}`}
                  >
                    <View
                      style={[
                        styles.dot,
                        { backgroundColor: accent?.color ?? COLORS.inkMuted },
                      ]}
                    />
                    <View style={styles.rowMid}>
                      <Text style={styles.rowTitle} numberOfLines={1}>
                        {item.name}
                      </Text>
                      <Text style={styles.rowMeta} numberOfLines={1}>
                        {meta}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.rowAmount,
                        item.kind === "income" && styles.incomeText,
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
                    ) : null}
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
              Add monthly {tab === "income" ? "income" : "expense"}
            </Text>
          </Pressable>
        </View>

        <Text style={styles.footnote}>
          Counted automatically in your monthly totals and joint yearly goal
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
  rowPaused: {
    opacity: 0.55,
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
    gap: 2,
  },
  rowTitle: {
    fontSize: 16,
    fontWeight: "400",
    color: COLORS.ink,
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
  inlineNav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginHorizontal: -SPACING.xs,
    minHeight: 44,
  },
  inlineNavBtn: {
    minHeight: 44,
    minWidth: 68,
    justifyContent: "center",
    paddingHorizontal: SPACING.xs,
  },
  inlineNavLeft: {
    alignItems: "flex-start",
  },
  inlineNavRight: {
    alignItems: "flex-end",
  },
  inlineNavTitle: {
    flex: 1,
    textAlign: "center",
    fontSize: 17,
    fontWeight: "600",
    color: COLORS.ink,
    letterSpacing: -0.2,
  },
  inlineNavCancel: {
    fontSize: 16,
    color: COLORS.primaryText,
  },
  inlineNavSave: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  pressed: {
    opacity: 0.65,
  },
  disabled: {
    opacity: 0.4,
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
