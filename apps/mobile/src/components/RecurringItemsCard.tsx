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
import { useMemo, useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import type { SaveRecurringItemValues } from "../context/BudgetContext";
import { getCategoryVisual } from "../lib/categories";
import { TOGETHER_ACCENT, getMemberSummaryColors } from "../lib/summary";
import { canChangeBudgetScope, canEditRecurringItem } from "../lib/transactions";
import { COLORS, RADIUS, SHADOWS, SPACING } from "../theme";

interface RecurringItemsCardProps {
  items: ReadonlyArray<RecurringItem>;
  members: ReadonlyArray<Member>;
  activeMember: Member;
  categories: ReadonlyArray<string>;
  currencyCode: string;
  onSave: (values: SaveRecurringItemValues) => Promise<void>;
  onDelete: (itemId: string) => Promise<void>;
}

/**
 * Auto-applied recurring monthly baseline manager in Settings.
 * Supports unlimited named monthly expenses and monthly income sources across
 * Personal and Together scopes without cluttering the daily transaction feed.
 */
export function RecurringItemsCard({
  items,
  members,
  activeMember,
  categories,
  currencyCode,
  onSave,
  onDelete,
}: RecurringItemsCardProps) {
  const [tab, setTab] = useState<RecurringItemKind>("expense");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<RecurringItem | null>(null);
  const [kind, setKind] = useState<RecurringItemKind>("expense");
  const [budgetScope, setBudgetScope] = useState<BudgetScope>("personal");
  const [nameInput, setNameInput] = useState("");
  const [amountInput, setAmountInput] = useState("");
  const [categoryType, setCategoryType] = useState<string | null>(null);
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const memberMap = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members],
  );

  const { filtered, totalExpenseCents, totalIncomeCents } = useMemo(() => {
    let exp = 0;
    let inc = 0;
    const list: RecurringItem[] = [];
    for (const item of items) {
      if (item.isActive) {
        if (item.kind === "income") inc += item.amountCents;
        else exp += item.amountCents;
      }
      if (item.kind === tab) {
        list.push(item);
      }
    }
    return { filtered: list, totalExpenseCents: exp, totalIncomeCents: inc };
  }, [items, tab]);

  function openAdd(defaultKind: RecurringItemKind) {
    setEditing(null);
    setKind(defaultKind);
    setBudgetScope("personal");
    setNameInput("");
    setAmountInput("");
    setCategoryType(null);
    setIsActive(true);
    setModalError(null);
    setModalOpen(true);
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
    setModalError(null);
    setModalOpen(true);
  }

  async function handleSubmit() {
    const cleanName = nameInput.trim();
    if (!cleanName) {
      setModalError("Enter a name (e.g. Rent, Gym, Salary).");
      return;
    }
    let cents: number;
    try {
      cents = parseCurrencyToCents(amountInput);
    } catch {
      setModalError("Enter a valid monthly amount greater than $0.00.");
      return;
    }
    if (cents <= 0) {
      setModalError("Amount must be greater than $0.00.");
      return;
    }
    setSaving(true);
    setModalError(null);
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
      setModalOpen(false);
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
    } catch (err) {
      setModalError(
        err instanceof Error ? err.message : "Could not save recurring item.",
      );
    } finally {
      setSaving(false);
    }
  }

  function confirmDelete(item: RecurringItem) {
    const message = `Remove "${item.name}" (${formatCents(item.amountCents, currencyCode)}/mo) from your monthly baseline?`;
    const run = async () => {
      setSaving(true);
      try {
        await onDelete(item.id);
        setModalOpen(false);
        await Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success,
        ).catch(() => undefined);
      } catch (err) {
        setModalError(
          err instanceof Error
            ? err.message
            : "Could not delete recurring item.",
        );
      } finally {
        setSaving(false);
      }
    };
    if (Platform.OS === "web" && typeof window !== "undefined") {
      if (window.confirm(message)) void run();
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

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.cardTitle}>Recurring Monthly</Text>
        <Pressable
          onPress={() => openAdd(tab)}
          style={({ pressed }) => [styles.addPill, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={`Add recurring monthly ${tab}`}
        >
          <Ionicons name="add" size={15} color={COLORS.white} />
          <Text style={styles.addPillText}>
            Add {tab === "income" ? "Income" : "Expense"}
          </Text>
        </Pressable>
      </View>
      <Text style={styles.cardSub}>
        Applied automatically to monthly cashflow and your yearly savings goal
        without cluttering daily transactions.
      </Text>

      <View style={styles.totalsStrip}>
        <View style={styles.totalCell}>
          <Text style={styles.totalLabel}>Income / mo</Text>
          <Text style={[styles.totalValue, styles.incomeText]}>
            +{formatCents(totalIncomeCents, currencyCode)}
          </Text>
        </View>
        <View style={styles.totalDivider} />
        <View style={styles.totalCell}>
          <Text style={styles.totalLabel}>Fixed / mo</Text>
          <Text style={styles.totalValue}>
            −{formatCents(totalExpenseCents, currencyCode)}
          </Text>
        </View>
      </View>

      <View style={styles.segment} accessibilityRole="tablist">
        {(["expense", "income"] as const).map((k) => {
          const active = tab === k;
          const count = items.filter((i) => i.kind === k).length;
          return (
            <Pressable
              key={k}
              onPress={() => setTab(k)}
              style={[styles.segBtn, active && styles.segBtnActive]}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
            >
              <Text style={[styles.segText, active && styles.segTextActive]}>
                {k === "expense" ? "Expenses" : "Income"} ({count})
              </Text>
            </Pressable>
          );
        })}
      </View>

      {filtered.length === 0 ? (
        <View style={styles.emptyBox}>
          <Ionicons
            name={tab === "income" ? "cash-outline" : "repeat-outline"}
            size={20}
            color={COLORS.inkMuted}
          />
          <Text style={styles.emptyText}>
            {tab === "income"
              ? "No recurring monthly income yet. Add your salary or regular income to track yearly savings automatically."
              : "No recurring monthly expenses yet. Add rent, utilities, subscriptions, or insurance."}
          </Text>
        </View>
      ) : (
        <View style={styles.list}>
          {filtered.map((item, idx) => {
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
            const isLast = idx === filtered.length - 1;

            return (
              <Pressable
                key={item.id}
                onPress={() => openEdit(item)}
                disabled={!editable}
                style={({ pressed }) => [
                  styles.row,
                  !isLast && styles.rowDivider,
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
                    size={15}
                    color={COLORS.inkSubtle}
                  />
                ) : null}
              </Pressable>
            );
          })}
        </View>
      )}

      <Modal
        visible={modalOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setModalOpen(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={styles.modalRoot}
        >
          <View style={styles.modalHeader}>
            <Pressable
              onPress={() => setModalOpen(false)}
              style={styles.modalHeaderBtn}
              accessibilityRole="button"
            >
              <Text style={styles.modalCancel}>Cancel</Text>
            </Pressable>
            <Text style={styles.modalTitle}>
              {editing
                ? `Edit ${kind === "income" ? "Income" : "Expense"}`
                : `New Recurring ${kind === "income" ? "Income" : "Expense"}`}
            </Text>
            <Pressable
              onPress={() => void handleSubmit()}
              disabled={saving}
              style={styles.modalHeaderBtn}
              accessibilityRole="button"
            >
              <Text
                style={[styles.modalSave, saving && styles.btnDisabled]}
              >
                {saving ? "Saving…" : "Save"}
              </Text>
            </Pressable>
          </View>

          <ScrollView
            contentContainerStyle={styles.modalBody}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Type</Text>
              <View style={styles.segment} accessibilityRole="radiogroup">
                {(["expense", "income"] as const).map((k) => {
                  const active = kind === k;
                  return (
                    <Pressable
                      key={k}
                      onPress={() => {
                        setKind(k);
                        if (k === "income") setCategoryType(null);
                      }}
                      style={[styles.segBtn, active && styles.segBtnActive]}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: active }}
                    >
                      <Text
                        style={[styles.segText, active && styles.segTextActive]}
                      >
                        Monthly {k === "income" ? "Income" : "Expense"}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Budget Bucket</Text>
              <View style={styles.segment} accessibilityRole="radiogroup">
                {(
                  [
                    { key: "personal", label: `${activeMember.displayName} (Personal)` },
                    { key: "together", label: "Together (Shared)" },
                  ] as const
                ).map((opt) => {
                  const active = budgetScope === opt.key;
                  const disabled = scopeLockedToTogether && opt.key === "personal";
                  return (
                    <Pressable
                      key={opt.key}
                      onPress={() => setBudgetScope(opt.key)}
                      disabled={disabled}
                      style={[
                        styles.segBtn,
                        active && styles.segBtnActive,
                        disabled && styles.btnDisabled,
                      ]}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: active, disabled }}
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
              {scopeLockedToTogether ? (
                <Text style={styles.helperText}>
                  Only the person who created this shared item can move it back
                  to Personal.
                </Text>
              ) : null}
            </View>

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Name</Text>
              <TextInput
                value={nameInput}
                onChangeText={(t) => {
                  setNameInput(t);
                  setModalError(null);
                }}
                placeholder={
                  kind === "income"
                    ? "e.g. Salary, Freelance, Dividends"
                    : "e.g. Rent, Internet, Netflix, Gym"
                }
                placeholderTextColor={COLORS.inkMuted}
                maxLength={120}
                style={styles.textInput}
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>
                Monthly Amount ({currencyCode})
              </Text>
              <View style={styles.moneyWrap}>
                <Text style={styles.moneyPrefix}>$</Text>
                <TextInput
                  value={amountInput}
                  onChangeText={(t) => {
                    setAmountInput(t);
                    setModalError(null);
                  }}
                  placeholder="0.00"
                  placeholderTextColor={COLORS.inkMuted}
                  keyboardType="decimal-pad"
                  style={styles.moneyInput}
                />
              </View>
            </View>

            {kind === "expense" ? (
              <View style={styles.field}>
                <Text style={styles.fieldLabel}>Label Category (optional)</Text>
                <View style={styles.catChips}>
                  <Pressable
                    onPress={() => setCategoryType(null)}
                    style={[
                      styles.catChip,
                      categoryType === null && styles.catChipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.catChipText,
                        categoryType === null && styles.catChipTextActive,
                      ]}
                    >
                      None
                    </Text>
                  </Pressable>
                  {categories.map((cat) => {
                    const vis = getCategoryVisual(cat);
                    const active = categoryType === cat;
                    return (
                      <Pressable
                        key={cat}
                        onPress={() => setCategoryType(cat)}
                        style={[
                          styles.catChip,
                          active && {
                            borderColor: vis.color,
                            backgroundColor: vis.bg,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.catChipText,
                            active && { color: vis.color, fontWeight: "700" },
                          ]}
                        >
                          {vis.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            <View style={styles.switchRow}>
              <View style={styles.switchCopy}>
                <Text style={styles.fieldLabel}>Active</Text>
                <Text style={styles.helperText}>
                  Pause temporarily without deleting this item.
                </Text>
              </View>
              <Switch
                value={isActive}
                onValueChange={setIsActive}
                trackColor={{ false: COLORS.border, true: COLORS.success }}
              />
            </View>

            {modalError ? (
              <View style={styles.warnBox} accessibilityRole="alert">
                <Ionicons
                  name="alert-circle-outline"
                  size={16}
                  color={COLORS.danger}
                />
                <Text style={styles.errText}>{modalError}</Text>
              </View>
            ) : null}

            {editing ? (
              <Pressable
                onPress={() => confirmDelete(editing)}
                disabled={saving}
                style={styles.deleteBtn}
                accessibilityRole="button"
              >
                <Ionicons
                  name="trash-outline"
                  size={16}
                  color={COLORS.danger}
                />
                <Text style={styles.deleteBtnText}>Delete Recurring Item</Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    padding: SPACING.lg,
    gap: SPACING.sm,
    ...SHADOWS.card,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  cardTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.2,
  },
  addPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: COLORS.ink,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
  },
  addPillText: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.white,
  },
  pressed: {
    opacity: 0.8,
  },
  btnDisabled: {
    opacity: 0.45,
  },
  cardSub: {
    fontSize: 13,
    color: COLORS.inkMuted,
    lineHeight: 18,
  },
  totalsStrip: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.md,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginTop: 2,
  },
  totalCell: {
    flex: 1,
    gap: 2,
  },
  totalDivider: {
    width: StyleSheet.hairlineWidth,
    height: 28,
    backgroundColor: COLORS.border,
    marginHorizontal: 12,
  },
  totalLabel: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.inkMuted,
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  totalValue: {
    fontSize: 15,
    fontWeight: "700",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  incomeText: {
    color: COLORS.success,
  },
  segment: {
    flexDirection: "row",
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.md,
    padding: 3,
    gap: 3,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: RADIUS.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  segBtnActive: {
    backgroundColor: COLORS.surface,
    ...SHADOWS.card,
  },
  segText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkMuted,
  },
  segTextActive: {
    color: COLORS.ink,
    fontWeight: "700",
  },
  emptyBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.md,
    padding: 12,
  },
  emptyText: {
    flex: 1,
    fontSize: 12.5,
    color: COLORS.inkMuted,
    lineHeight: 17,
  },
  list: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    backgroundColor: COLORS.surface,
  },
  rowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.divider,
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
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.ink,
  },
  rowMeta: {
    fontSize: 12,
    color: COLORS.inkMuted,
  },
  rowAmount: {
    fontSize: 14,
    fontWeight: "700",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  modalRoot: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.md,
    paddingVertical: 14,
    backgroundColor: COLORS.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.divider,
  },
  modalHeaderBtn: {
    minWidth: 60,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: COLORS.ink,
  },
  modalCancel: {
    fontSize: 15,
    color: COLORS.inkSecondary,
  },
  modalSave: {
    fontSize: 15,
    fontWeight: "700",
    color: COLORS.primary,
    textAlign: "right",
  },
  modalBody: {
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  field: {
    gap: 6,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  helperText: {
    fontSize: 12,
    color: COLORS.inkMuted,
    lineHeight: 16,
  },
  textInput: {
    minHeight: 46,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 14,
    fontSize: 15,
    color: COLORS.ink,
  },
  moneyWrap: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 46,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 14,
    gap: 6,
  },
  moneyPrefix: {
    fontSize: 16,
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
  catChips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  catChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  catChipActive: {
    borderColor: COLORS.ink,
    backgroundColor: COLORS.surfaceMuted,
  },
  catChipText: {
    fontSize: 12.5,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  catChipTextActive: {
    color: COLORS.ink,
    fontWeight: "700",
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  switchCopy: {
    flex: 1,
    gap: 2,
    paddingRight: 12,
  },
  warnBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.dangerSoft,
    borderRadius: RADIUS.md,
    padding: 12,
  },
  errText: {
    flex: 1,
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.danger,
  },
  deleteBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 8,
    paddingVertical: 13,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.dangerSoft,
  },
  deleteBtnText: {
    fontSize: 14,
    fontWeight: "700",
    color: COLORS.danger,
  },
});
