import {
  INCOME_CATEGORY,
  MAX_HOUSEHOLD_CATEGORIES,
  PROTECTED_CATEGORY,
  normalizeCategoryName,
  type CategoryStyle,
} from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  CATEGORY_COLOR_SWATCHES,
  CATEGORY_ICON_OPTIONS,
  getCategoryVisual,
  getDefaultCategoryVisual,
  resolveCategorySwatch,
  type CategoryIconName,
  type CategoryIconOption,
} from "../lib/categories";
import { confirmAction } from "../lib/confirm";
import { COLORS, RADIUS, SPACING } from "../theme";
import { Ionicons } from "./Icon";

const DEFAULT_NEW_SWATCH = CATEGORY_COLOR_SWATCHES[9]!;
const DEFAULT_NEW_ICON: CategoryIconName = "pricetag-outline";

const ICON_GROUP_DEFS: ReadonlyArray<{
  label: string;
  names: ReadonlyArray<CategoryIconName>;
}> = [
  {
    label: "Food & drink",
    names: [
      "basket-outline",
      "cart-outline",
      "restaurant-outline",
      "cafe-outline",
      "fast-food-outline",
      "wine-outline",
    ],
  },
  {
    label: "Shopping & gifts",
    names: [
      "bag-handle-outline",
      "shirt-outline",
      "gift-outline",
      "pricetag-outline",
    ],
  },
  {
    label: "Home & utilities",
    names: [
      "home-outline",
      "bed-outline",
      "flash-outline",
      "water-outline",
      "wifi-outline",
      "hammer-outline",
      "leaf-outline",
    ],
  },
  {
    label: "Transport & travel",
    names: [
      "car-outline",
      "train-outline",
      "airplane-outline",
      "bicycle-outline",
    ],
  },
  {
    label: "Entertainment",
    names: [
      "film-outline",
      "musical-notes-outline",
      "game-controller-outline",
      "book-outline",
      "ticket-outline",
    ],
  },
  {
    label: "Wellness & family",
    names: [
      "sparkles-outline",
      "fitness-outline",
      "medkit-outline",
      "heart-outline",
      "paw-outline",
      "happy-outline",
    ],
  },
  {
    label: "Work & tech",
    names: [
      "school-outline",
      "briefcase-outline",
      "laptop-outline",
      "phone-portrait-outline",
    ],
  },
  {
    label: "Finance & misc",
    names: [
      "card-outline",
      "cash-outline",
      "shield-checkmark-outline",
      "receipt-outline",
      "ellipsis-horizontal-circle-outline",
    ],
  },
];

const GROUPED_ICON_OPTIONS: ReadonlyArray<{
  label: string;
  options: ReadonlyArray<CategoryIconOption>;
}> = (() => {
  const byName = new Map(CATEGORY_ICON_OPTIONS.map((o) => [o.name, o]));
  const assigned = new Set<CategoryIconName>();
  const groups: Array<{ label: string; options: CategoryIconOption[] }> = [];

  for (const def of ICON_GROUP_DEFS) {
    const opts: CategoryIconOption[] = [];
    for (const name of def.names) {
      const opt = byName.get(name);
      if (opt && !assigned.has(name)) {
        assigned.add(name);
        opts.push(opt);
      }
    }
    if (opts.length > 0) {
      groups.push({ label: def.label, options: opts });
    }
  }

  const remaining = CATEGORY_ICON_OPTIONS.filter((o) => !assigned.has(o.name));
  if (remaining.length > 0) {
    groups.push({ label: "More", options: remaining });
  }
  return groups;
})();

function reconcileDraftOrder(
  draft: ReadonlyArray<string>,
  current: ReadonlyArray<string>,
): string[] {
  const currentSet = new Set(current);
  const kept = draft.filter(
    (c) => currentSet.has(c) && c.trim().toUpperCase() !== PROTECTED_CATEGORY,
  );
  const keptSet = new Set(kept);
  const added = current.filter(
    (c) => !keptSet.has(c) && c.trim().toUpperCase() !== PROTECTED_CATEGORY,
  );
  const fallback = current.find(
    (c) => c.trim().toUpperCase() === PROTECTED_CATEGORY,
  );
  return fallback ? [...kept, ...added, fallback] : [...kept, ...added];
}

export interface CategoryStylePickerProps {
  selectedColor: string;
  selectedIcon: CategoryIconName;
  onSelectColor: (hex: string) => void;
  onSelectIcon: (icon: CategoryIconName) => void;
  disabled?: boolean;
}

/**
 * Quiet inline colour swatch and grouped Ionicons outline selector shared by
 * Settings → Categories and the onboarding setup wizard.
 */
export function CategoryStylePicker({
  selectedColor,
  selectedIcon,
  onSelectColor,
  onSelectIcon,
  disabled = false,
}: CategoryStylePickerProps) {
  const activeTone = resolveCategorySwatch(selectedColor) ?? {
    color: COLORS.primary,
    darkColor: COLORS.primaryBright,
    bg: COLORS.primarySoft,
  };
  const normalizedColor = activeTone.color.trim().toUpperCase();

  return (
    <View style={styles.pickerWrap}>
      <View style={styles.pickerSection}>
        <Text style={styles.pickerLabel}>Colour</Text>
        <View
          style={styles.swatchGrid}
          accessibilityRole="radiogroup"
          accessibilityLabel="Category colour"
        >
          {CATEGORY_COLOR_SWATCHES.map((swatch) => {
            const selected = swatch.color.toUpperCase() === normalizedColor;
            return (
              <Pressable
                key={swatch.id}
                onPress={() => {
                  onSelectColor(swatch.color);
                  void Haptics.selectionAsync().catch(() => undefined);
                }}
                disabled={disabled}
                hitSlop={2}
                style={({ pressed }) => [
                  styles.swatchCell,
                  selected && {
                    borderWidth: 2,
                    borderColor: swatch.color,
                  },
                  pressed && !disabled && styles.pressed,
                ]}
                accessibilityRole="radio"
                aria-checked={selected}
                accessibilityState={{ checked: selected, disabled }}
                accessibilityLabel={`${swatch.label} colour`}
              >
                <View
                  style={[styles.swatchDot, { backgroundColor: swatch.color }]}
                >
                  {selected ? (
                    <Ionicons name="checkmark" size={14} color={COLORS.white} />
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.pickerSection}>
        <Text style={styles.pickerLabel}>Icon</Text>
        <View
          style={styles.iconGroupsWrap}
          accessibilityRole="radiogroup"
          accessibilityLabel="Category icon"
        >
          {GROUPED_ICON_OPTIONS.map((group) => (
            <View key={group.label} style={styles.iconGroupBlock}>
              <Text style={styles.iconGroupHeading}>{group.label}</Text>
              <View style={styles.iconGrid}>
                {group.options.map((option) => {
                  const selected = option.name === selectedIcon;
                  return (
                    <Pressable
                      key={option.name}
                      onPress={() => {
                        onSelectIcon(option.name);
                        void Haptics.selectionAsync().catch(() => undefined);
                      }}
                      disabled={disabled}
                      hitSlop={2}
                      style={({ pressed }) => [
                        styles.iconOption,
                        selected && {
                          backgroundColor: activeTone.bg,
                          borderColor: activeTone.color,
                          borderWidth: 1.5,
                        },
                        pressed && !disabled && styles.pressed,
                      ]}
                      accessibilityRole="radio"
                      aria-checked={selected}
                      accessibilityState={{ checked: selected, disabled }}
                      accessibilityLabel={`${option.label} icon`}
                    >
                      <Ionicons
                        name={option.name}
                        size={19}
                        color={selected ? activeTone.color : COLORS.inkSecondary}
                      />
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

interface CategoryManagerCardProps {
  categories: ReadonlyArray<string>;
  categoryStyles?: Record<string, CategoryStyle>;
  onAdd: (name: string, style?: CategoryStyle) => Promise<void>;
  onRename: (
    oldName: string,
    newName: string,
    style?: CategoryStyle,
  ) => Promise<void>;
  onReorder?: (categories: string[]) => Promise<void>;
  onSetStyle: (categoryType: string, style: CategoryStyle) => Promise<void>;
  onDelete: (name: string) => Promise<void>;
}

/**
 * Household-wide inset-grouped category editor displayed inside the Settings
 * Categories sheet. Changes sync across sorting, Quick Add, Monthly budgets,
 * Home, and Summary for everyone in the household.
 */
export function CategoryManagerCard({
  categories,
  categoryStyles,
  onAdd,
  onRename,
  onReorder,
  onSetStyle,
  onDelete,
}: CategoryManagerCardProps) {
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState<string | null>(null);
  const [newIcon, setNewIcon] = useState<CategoryIconName | null>(null);
  const [addPickerOpen, setAddPickerOpen] = useState(false);

  const [reordering, setReordering] = useState(false);
  const [draftOrder, setDraftOrder] = useState<string[] | null>(null);

  const [editingCat, setEditingCat] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [editColor, setEditColor] = useState<string>(DEFAULT_NEW_SWATCH.color);
  const [editIcon, setEditIcon] = useState<CategoryIconName>(DEFAULT_NEW_ICON);
  const [editInitialColor, setEditInitialColor] = useState<string>(
    DEFAULT_NEW_SWATCH.color,
  );
  const [editInitialIcon, setEditInitialIcon] =
    useState<CategoryIconName>(DEFAULT_NEW_ICON);
  const [focusRenameInput, setFocusRenameInput] = useState(false);

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const displayedCategories = useMemo(
    () =>
      reordering && draftOrder !== null
        ? reconcileDraftOrder(draftOrder, categories)
        : [...categories],
    [reordering, draftOrder, categories],
  );

  const movableCategories = useMemo(
    () =>
      displayedCategories.filter(
        (c) => c.trim().toUpperCase() !== PROTECTED_CATEGORY,
      ),
    [displayedCategories],
  );
  const fallbackCategory = useMemo(
    () =>
      displayedCategories.find(
        (c) => c.trim().toUpperCase() === PROTECTED_CATEGORY,
      ),
    [displayedCategories],
  );

  const canReorder = Boolean(onReorder) && movableCategories.length >= 2;
  const reorderDirty =
    reordering &&
    draftOrder !== null &&
    (displayedCategories.length !== categories.length ||
      displayedCategories.some((c, i) => c !== categories[i]));

  const atLimit = categories.length >= MAX_HOUSEHOLD_CATEGORIES;
  const anyBusy = busyKey !== null;
  const canAdd = !atLimit && !anyBusy && newName.trim().length > 0;
  const savingOrder = busyKey === "__reorder__";

  const autoAddVis = newName.trim()
    ? getDefaultCategoryVisual(newName)
    : {
        color: DEFAULT_NEW_SWATCH.color,
        bg: DEFAULT_NEW_SWATCH.bg,
        icon: DEFAULT_NEW_ICON,
      };
  const addPreviewColor = newColor ?? autoAddVis.color;
  const addPreviewTone = resolveCategorySwatch(addPreviewColor) ?? {
    color: autoAddVis.color,
    darkColor: DEFAULT_NEW_SWATCH.darkColor,
    bg: autoAddVis.bg,
  };
  const addPreviewIcon = newIcon ?? autoAddVis.icon;

  function beginEdit(cat: string, focusName: boolean) {
    if (busyRef.current) return;
    const vis = getCategoryVisual(cat, categoryStyles);
    const isProtected = cat.trim().toUpperCase() === PROTECTED_CATEGORY;
    const currentHex = vis.color.toUpperCase();
    setAddPickerOpen(false);
    setEditingCat(cat);
    setRenameDraft(vis.label);
    setEditColor(currentHex);
    setEditIcon(vis.icon);
    setEditInitialColor(currentHex);
    setEditInitialIcon(vis.icon);
    setFocusRenameInput(focusName && !isProtected);
    setError(null);
    setStatus(null);
  }

  function closeEdit() {
    setEditingCat(null);
    setRenameDraft("");
    setFocusRenameInput(false);
    setError(null);
  }

  async function handleAdd() {
    if (busyRef.current) return;
    const clean = normalizeCategoryName(newName);
    if (!clean) {
      setError("Enter a category name to add.");
      return;
    }
    if (clean.length > 40) {
      setError("Keep category names to 40 characters or fewer.");
      return;
    }
    if (clean === INCOME_CATEGORY) {
      setError("Income is reserved for logged income entries.");
      return;
    }
    if (categories.some((c) => c.trim().toUpperCase() === clean)) {
      setError(`${getDefaultCategoryVisual(clean).label} already exists.`);
      return;
    }
    const stylePayload: CategoryStyle | undefined =
      newColor || newIcon
        ? {
            ...(newColor ? { color: newColor } : {}),
            ...(newIcon ? { icon: newIcon } : {}),
          }
        : undefined;
    busyRef.current = true;
    setBusyKey("__add__");
    setError(null);
    setStatus(null);
    try {
      await onAdd(clean, stylePayload);
      if (!mountedRef.current) return;
      setNewName("");
      setNewColor(null);
      setNewIcon(null);
      setAddPickerOpen(false);
      setStatus(`Added ${getDefaultCategoryVisual(clean).label}.`);
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : "Could not add category.");
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusyKey(null);
    }
  }

  async function handleSaveEdit(oldName: string, isProtected: boolean) {
    if (busyRef.current) return;
    const normalizedColor = editColor.trim().toUpperCase();
    const styleChanged =
      normalizedColor !== editInitialColor || editIcon !== editInitialIcon;
    const stylePayload: CategoryStyle = {
      color: normalizedColor,
      icon: editIcon,
    };

    if (isProtected) {
      if (!styleChanged) {
        closeEdit();
        return;
      }
      busyRef.current = true;
      setBusyKey(oldName);
      setError(null);
      setStatus(null);
      try {
        await onSetStyle(oldName, stylePayload);
        if (!mountedRef.current) return;
        closeEdit();
        setStatus(`Updated ${getDefaultCategoryVisual(oldName).label} style.`);
        await Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success,
        ).catch(() => undefined);
      } catch (err) {
        if (!mountedRef.current) return;
        setError(
          err instanceof Error
            ? err.message
            : "Could not update category style.",
        );
      } finally {
        busyRef.current = false;
        if (mountedRef.current) setBusyKey(null);
      }
      return;
    }

    const clean = normalizeCategoryName(renameDraft);
    if (!clean) {
      setError("Category name cannot be empty.");
      return;
    }
    if (clean.length > 40) {
      setError("Keep category names to 40 characters or fewer.");
      return;
    }
    if (clean === INCOME_CATEGORY) {
      setError("Income is reserved for logged income entries.");
      return;
    }
    const nameChanged = clean !== oldName.trim().toUpperCase();
    if (!nameChanged && !styleChanged) {
      closeEdit();
      return;
    }
    if (
      nameChanged &&
      categories.some((c) => c.trim().toUpperCase() === clean)
    ) {
      setError(`${getDefaultCategoryVisual(clean).label} already exists.`);
      return;
    }

    busyRef.current = true;
    setBusyKey(oldName);
    setError(null);
    setStatus(null);
    try {
      if (nameChanged) {
        await onRename(oldName, clean, styleChanged ? stylePayload : undefined);
        if (!mountedRef.current) return;
        closeEdit();
        setStatus(
          styleChanged
            ? `Updated ${getDefaultCategoryVisual(clean).label}.`
            : `Renamed to ${getDefaultCategoryVisual(clean).label}.`,
        );
      } else {
        await onSetStyle(oldName, stylePayload);
        if (!mountedRef.current) return;
        closeEdit();
        setStatus(`Updated ${getDefaultCategoryVisual(oldName).label} style.`);
      }
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(
        err instanceof Error ? err.message : "Could not update category.",
      );
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusyKey(null);
    }
  }

  async function runDelete(cat: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyKey(cat);
    setError(null);
    setStatus(null);
    try {
      await onDelete(cat);
      if (!mountedRef.current) return;
      if (editingCat === cat) {
        closeEdit();
      }
      setStatus(
        `Deleted ${getDefaultCategoryVisual(cat).label}. Past entries moved to Uncategorised.`,
      );
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(
        err instanceof Error ? err.message : "Could not delete category.",
      );
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusyKey(null);
    }
  }

  async function handleDeletePress(cat: string) {
    if (busyRef.current) return;
    const label = getDefaultCategoryVisual(cat).label;
    const confirmed = await confirmAction({
      title: `Delete ${label}?`,
      message: `Past entries in ${label} will move to Uncategorised, and its monthly budget will be removed.`,
      confirmLabel: "Delete",
      destructive: true,
    });
    if (confirmed && mountedRef.current) {
      void runDelete(cat);
    }
  }

  function enterReorderMode() {
    if (busyRef.current) return;
    setAddPickerOpen(false);
    closeEdit();
    setStatus(null);
    setError(null);
    setDraftOrder([...categories]);
    setReordering(true);
  }

  function cancelReorderMode() {
    if (busyRef.current) return;
    setReordering(false);
    setDraftOrder(null);
    setError(null);
  }

  async function commitReorderMode() {
    if (busyRef.current) return;
    if (!reorderDirty || !onReorder) {
      setReordering(false);
      setDraftOrder(null);
      setError(null);
      return;
    }
    const orderToSave = [...displayedCategories];
    busyRef.current = true;
    setBusyKey("__reorder__");
    setError(null);
    setStatus(null);
    try {
      await onReorder(orderToSave);
      if (!mountedRef.current) return;
      setReordering(false);
      setDraftOrder(null);
      setStatus("Saved category order.");
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(
        err instanceof Error ? err.message : "Could not reorder categories.",
      );
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusyKey(null);
    }
  }

  function handleMoveCategory(movableIdx: number, delta: -1 | 1) {
    if (busyRef.current) return;
    const targetIdx = movableIdx + delta;
    if (targetIdx < 0 || targetIdx >= movableCategories.length) return;
    const nextMovable = [...movableCategories];
    const [moved] = nextMovable.splice(movableIdx, 1);
    if (!moved) return;
    nextMovable.splice(targetIdx, 0, moved);
    const nextAll = fallbackCategory
      ? [...nextMovable, fallbackCategory]
      : nextMovable;
    setError(null);
    setDraftOrder(nextAll);
    void Haptics.selectionAsync().catch(() => undefined);
  }

  const limitNote =
    categories.length >= 20
      ? ` (${categories.length} of ${MAX_HOUSEHOLD_CATEGORIES} used.)`
      : "";

  return (
    <View style={styles.root}>
      <View style={styles.group}>
        <View style={styles.addRow}>
          <Pressable
            onPress={() => {
              setEditingCat(null);
              setError(null);
              setStatus(null);
              setAddPickerOpen((open) => !open);
            }}
            disabled={atLimit || anyBusy || reordering}
            hitSlop={4}
            style={({ pressed }) => [
              styles.styleTrigger,
              (atLimit || reordering) && styles.textDisabled,
              pressed && !atLimit && !anyBusy && !reordering && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityState={{
              expanded: addPickerOpen,
              disabled: atLimit || anyBusy || reordering,
              busy: false,
            }}
            accessibilityLabel="Choose new category colour and icon"
          >
            <View
              style={[
                styles.iconBadge,
                { backgroundColor: addPreviewTone.bg },
                addPickerOpen && {
                  borderWidth: 1.5,
                  borderColor: addPreviewTone.color,
                },
              ]}
            >
              <Ionicons
                name={addPreviewIcon}
                size={15}
                color={addPreviewTone.color}
              />
            </View>
            <Ionicons
              name={addPickerOpen ? "chevron-up" : "chevron-down"}
              size={12}
              color={COLORS.inkSubtle}
            />
          </Pressable>

          <TextInput
            value={newName}
            onChangeText={(t) => {
              setNewName(t);
              setError(null);
              setStatus(null);
            }}
            placeholder={
              atLimit
                ? `Maximum of ${MAX_HOUSEHOLD_CATEGORIES} reached`
                : "New category (e.g. Pets)"
            }
            placeholderTextColor={COLORS.inkMuted}
            maxLength={40}
            editable={!atLimit && !anyBusy && !reordering}
            onSubmitEditing={() => {
              if (canAdd && !reordering) void handleAdd();
            }}
            returnKeyType="done"
            style={styles.addInput}
            accessibilityLabel="New category name"
          />
          <Pressable
            onPress={() => void handleAdd()}
            disabled={!canAdd || reordering}
            style={({ pressed }) => [
              styles.addAction,
              pressed && canAdd && !reordering && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Add category"
            accessibilityState={{
              disabled: !canAdd || reordering,
              busy: busyKey === "__add__",
            }}
          >
            {busyKey === "__add__" ? (
              <ActivityIndicator size="small" color={COLORS.primary} />
            ) : (
              <Text
                style={[
                  styles.addActionText,
                  (!canAdd || reordering) && styles.textDisabled,
                ]}
              >
                Add
              </Text>
            )}
          </Pressable>
        </View>

        {addPickerOpen && !atLimit && !reordering ? (
          <CategoryStylePicker
            selectedColor={addPreviewTone.color}
            selectedIcon={addPreviewIcon}
            onSelectColor={setNewColor}
            onSelectIcon={setNewIcon}
            disabled={anyBusy}
          />
        ) : null}
      </View>

      {error ? (
        <View style={styles.errorBanner} accessibilityRole="alert">
          <Ionicons
            name="alert-circle-outline"
            size={16}
            color={COLORS.danger}
          />
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : status ? (
        <View style={styles.statusBanner} accessibilityRole="status">
          <Ionicons
            name="checkmark-circle-outline"
            size={16}
            color={COLORS.success}
          />
          <Text style={styles.statusText}>{status}</Text>
        </View>
      ) : null}

      <View style={styles.section}>
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionHeaderTitle}>
            Categories ({categories.length})
          </Text>
          {canReorder ? (
            <View style={styles.reorderHeaderActions}>
              {reorderDirty ? (
                <Pressable
                  onPress={cancelReorderMode}
                  disabled={anyBusy}
                  style={({ pressed }) => [
                    styles.reorderToggleBtn,
                    pressed && !anyBusy && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Cancel reordering categories"
                  accessibilityState={{ disabled: anyBusy, busy: false }}
                >
                  <Text style={styles.reorderCancelText}>Cancel</Text>
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => {
                  if (reordering) {
                    void commitReorderMode();
                  } else {
                    enterReorderMode();
                  }
                }}
                disabled={anyBusy}
                style={({ pressed }) => [
                  styles.reorderToggleBtn,
                  pressed && !anyBusy && styles.pressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel={
                  reordering
                    ? "Finish reordering categories"
                    : "Reorder categories"
                }
                accessibilityState={{ disabled: anyBusy, busy: savingOrder }}
              >
                {savingOrder ? (
                  <View style={styles.savingOrderRow}>
                    <ActivityIndicator
                      size="small"
                      color={COLORS.primaryBusy}
                    />
                    <Text style={styles.reorderSavingText}>Saving…</Text>
                  </View>
                ) : (
                  <Text style={styles.reorderToggleText}>
                    {reordering ? "Save order" : "Reorder"}
                  </Text>
                )}
              </Pressable>
            </View>
          ) : null}
        </View>
        <View style={styles.group}>
          {displayedCategories.map((cat, idx) => {
            const vis = getCategoryVisual(cat, categoryStyles);
            const isProtected = cat.trim().toUpperCase() === PROTECTED_CATEGORY;
            const movableIdx = isProtected
              ? -1
              : movableCategories.indexOf(cat);
            const isEditing = !reordering && editingCat === cat;
            const isBusy = busyKey === cat;
            const isLast = idx === displayedCategories.length - 1;
            const draftTone = isEditing
              ? (resolveCategorySwatch(editColor) ?? vis)
              : vis;
            const badgeIcon = isEditing ? editIcon : vis.icon;
            const moveUpDisabled = anyBusy || movableIdx <= 0;
            const moveDownDisabled =
              anyBusy ||
              movableIdx < 0 ||
              movableIdx >= movableCategories.length - 1;

            return (
              <View key={cat}>
                <View style={styles.row}>
                  {isEditing ? (
                    <>
                      <Pressable
                        onPress={closeEdit}
                        disabled={anyBusy}
                        style={({ pressed }) => [
                          styles.badgeBtn,
                          pressed && !anyBusy && styles.pressed,
                        ]}
                        accessibilityRole="button"
                        accessibilityState={{
                          expanded: true,
                          disabled: anyBusy,
                          busy: isBusy,
                        }}
                        accessibilityLabel={`Customise ${vis.label} colour and icon`}
                      >
                        <View
                          style={[
                            styles.iconBadge,
                            {
                              backgroundColor: draftTone.bg,
                              borderWidth: 1.5,
                              borderColor: draftTone.color,
                            },
                          ]}
                        >
                          <Ionicons
                            name={badgeIcon}
                            size={15}
                            color={draftTone.color}
                          />
                        </View>
                        <Ionicons
                          name="chevron-up"
                          size={10}
                          color={COLORS.inkSubtle}
                        />
                      </Pressable>

                      <View style={styles.renameWrap}>
                        {isProtected ? (
                          <Text
                            style={styles.protectedEditLabel}
                            numberOfLines={1}
                          >
                            {vis.label}
                          </Text>
                        ) : (
                          <TextInput
                            value={renameDraft}
                            onChangeText={(t) => {
                              setRenameDraft(t);
                              setError(null);
                            }}
                            maxLength={40}
                            autoFocus={focusRenameInput}
                            onSubmitEditing={() =>
                              void handleSaveEdit(cat, isProtected)
                            }
                            returnKeyType="done"
                            style={styles.renameInput}
                            accessibilityLabel={`Rename ${vis.label}`}
                          />
                        )}
                        <Pressable
                          onPress={closeEdit}
                          disabled={isBusy}
                          style={({ pressed }) => [
                            styles.inlineTextBtn,
                            pressed && !isBusy && styles.pressed,
                          ]}
                          accessibilityRole="button"
                          accessibilityLabel="Cancel category edit"
                          accessibilityState={{ disabled: isBusy, busy: false }}
                        >
                          <Text style={styles.cancelText}>Cancel</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => void handleSaveEdit(cat, isProtected)}
                          disabled={isBusy}
                          style={({ pressed }) => [
                            styles.inlineTextBtn,
                            pressed && !isBusy && styles.pressed,
                          ]}
                          accessibilityRole="button"
                          accessibilityLabel="Save category changes"
                          accessibilityState={{
                            disabled: isBusy,
                            busy: isBusy,
                          }}
                        >
                          {isBusy ? (
                            <ActivityIndicator
                              size="small"
                              color={COLORS.primary}
                            />
                          ) : (
                            <Text style={styles.saveText}>Save</Text>
                          )}
                        </Pressable>
                      </View>
                    </>
                  ) : reordering ? (
                    <>
                      <View
                        style={styles.badgeBtn}
                        accessibilityElementsHidden
                        importantForAccessibility="no"
                      >
                        <View
                          style={[
                            styles.iconBadge,
                            { backgroundColor: vis.bg },
                          ]}
                        >
                          <Ionicons
                            name={vis.icon}
                            size={15}
                            color={vis.color}
                          />
                        </View>
                      </View>
                      <Text style={styles.label} numberOfLines={1}>
                        {vis.label}
                      </Text>
                      {isProtected ? (
                        <Text style={styles.defaultText}>Pinned last</Text>
                      ) : (
                        <View style={styles.actions}>
                          <Pressable
                            onPress={() => handleMoveCategory(movableIdx, -1)}
                            disabled={moveUpDisabled}
                            style={({ pressed }) => [
                              styles.iconBtn,
                              pressed &&
                                !moveUpDisabled &&
                                styles.iconBtnPressed,
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel={`Move ${vis.label} up`}
                            accessibilityState={{
                              disabled: moveUpDisabled,
                              busy: false,
                            }}
                          >
                            <Ionicons
                              name="chevron-up"
                              size={19}
                              color={COLORS.primaryText}
                              style={
                                moveUpDisabled ? styles.textDisabled : undefined
                              }
                            />
                          </Pressable>
                          <Pressable
                            onPress={() => handleMoveCategory(movableIdx, 1)}
                            disabled={moveDownDisabled}
                            style={({ pressed }) => [
                              styles.iconBtn,
                              pressed &&
                                !moveDownDisabled &&
                                styles.iconBtnPressed,
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel={`Move ${vis.label} down`}
                            accessibilityState={{
                              disabled: moveDownDisabled,
                              busy: false,
                            }}
                          >
                            <Ionicons
                              name="chevron-down"
                              size={19}
                              color={COLORS.primaryText}
                              style={
                                moveDownDisabled
                                  ? styles.textDisabled
                                  : undefined
                              }
                            />
                          </Pressable>
                        </View>
                      )}
                    </>
                  ) : (
                    <>
                      <Pressable
                        onPress={() => beginEdit(cat, false)}
                        disabled={anyBusy}
                        style={({ pressed }) => [
                          styles.rowMainTrigger,
                          pressed && !anyBusy && styles.pressed,
                        ]}
                        accessibilityRole="button"
                        accessibilityState={{
                          expanded: false,
                          disabled: anyBusy,
                          busy: isBusy,
                        }}
                        accessibilityLabel={`Customise ${vis.label} colour and icon`}
                      >
                        <View
                          style={styles.badgeBtn}
                          accessibilityElementsHidden
                          importantForAccessibility="no"
                        >
                          <View
                            style={[
                              styles.iconBadge,
                              { backgroundColor: vis.bg },
                            ]}
                          >
                            <Ionicons
                              name={vis.icon}
                              size={15}
                              color={vis.color}
                            />
                          </View>
                          <Ionicons
                            name="chevron-down"
                            size={10}
                            color={COLORS.inkSubtle}
                          />
                        </View>
                        <Text style={styles.label} numberOfLines={1}>
                          {vis.label}
                        </Text>
                      </Pressable>

                      {isProtected ? (
                        <View style={styles.actions}>
                          <Text style={styles.defaultText}>Default</Text>
                          <Pressable
                            onPress={() => beginEdit(cat, false)}
                            disabled={anyBusy}
                            style={({ pressed }) => [
                              styles.iconBtn,
                              pressed && !anyBusy && styles.iconBtnPressed,
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel={`Edit ${vis.label} colour and icon`}
                            accessibilityState={{
                              disabled: anyBusy,
                              busy: isBusy,
                            }}
                          >
                            <Ionicons
                              name="color-palette-outline"
                              size={18}
                              color={COLORS.inkMuted}
                            />
                          </Pressable>
                        </View>
                      ) : (
                        <View style={styles.actions}>
                          <Pressable
                            onPress={() => beginEdit(cat, true)}
                            disabled={anyBusy}
                            style={({ pressed }) => [
                              styles.iconBtn,
                              pressed && !anyBusy && styles.iconBtnPressed,
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel={`Edit ${vis.label}`}
                            accessibilityState={{
                              disabled: anyBusy,
                              busy: false,
                            }}
                          >
                            <Ionicons
                              name="pencil-outline"
                              size={18}
                              color={COLORS.inkMuted}
                            />
                          </Pressable>
                          <Pressable
                            onPress={() => void handleDeletePress(cat)}
                            disabled={anyBusy}
                            style={({ pressed }) => [
                              styles.iconBtn,
                              pressed && !anyBusy && styles.iconBtnPressed,
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel={`Delete ${vis.label}`}
                            accessibilityState={{
                              disabled: anyBusy,
                              busy: isBusy,
                            }}
                          >
                            {isBusy ? (
                              <ActivityIndicator
                                size="small"
                                color={COLORS.danger}
                              />
                            ) : (
                              <Ionicons
                                name="trash-outline"
                                size={18}
                                color={COLORS.inkMuted}
                              />
                            )}
                          </Pressable>
                        </View>
                      )}
                    </>
                  )}
                </View>

                {isEditing ? (
                  <CategoryStylePicker
                    selectedColor={editColor}
                    selectedIcon={editIcon}
                    onSelectColor={setEditColor}
                    onSelectIcon={setEditIcon}
                    disabled={isBusy}
                  />
                ) : null}

                {!isLast ? (
                  <View
                    style={[
                      styles.separator,
                      isEditing && styles.separatorFull,
                    ]}
                  />
                ) : null}
              </View>
            );
          })}
        </View>
        <Text style={styles.footnote}>
          {reordering
            ? "Use the arrows to arrange categories across the app, then tap Save order. Uncategorised stays last."
            : `Tap any category to customise its colour and icon, or tap Reorder to rearrange. Changes sync for everyone.${limitNote}`}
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
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingLeft: SPACING.lg,
    paddingRight: SPACING.xs,
    marginBottom: -4,
  },
  sectionHeaderTitle: {
    fontSize: 13,
    fontWeight: "500",
    color: COLORS.inkMuted,
  },
  reorderHeaderActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.xs,
  },
  reorderToggleBtn: {
    minHeight: 44,
    paddingHorizontal: SPACING.md,
    alignItems: "center",
    justifyContent: "center",
  },
  reorderCancelText: {
    fontSize: 15,
    fontWeight: "400",
    color: COLORS.inkSecondary,
  },
  reorderToggleText: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  savingOrderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  reorderSavingText: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.primaryBusy,
  },
  group: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    overflow: "hidden",
  },
  addRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 52,
    paddingLeft: SPACING.sm,
    paddingRight: SPACING.xs,
  },
  styleTrigger: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    minWidth: 44,
    minHeight: 44,
    paddingHorizontal: 4,
    marginRight: SPACING.xs,
    flexShrink: 0,
  },
  addInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    fontSize: 16,
    color: COLORS.ink,
    paddingVertical: 10,
  },
  addAction: {
    minHeight: 44,
    minWidth: 58,
    paddingHorizontal: SPACING.md,
    alignItems: "center",
    justifyContent: "center",
  },
  addActionText: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  textDisabled: {
    opacity: 0.38,
  },
  pressed: {
    opacity: 0.65,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 52,
    paddingLeft: SPACING.sm,
    paddingRight: SPACING.xs,
  },
  rowMainTrigger: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
  },
  badgeBtn: {
    minWidth: 44,
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    paddingHorizontal: 3,
    flexShrink: 0,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
    marginLeft: 62,
  },
  separatorFull: {
    marginLeft: 0,
  },
  iconBadge: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  label: {
    flex: 1,
    minWidth: 0,
    marginLeft: SPACING.xs,
    fontSize: 16,
    fontWeight: "400",
    color: COLORS.ink,
  },
  protectedEditLabel: {
    flex: 1,
    minWidth: 0,
    fontSize: 16,
    fontWeight: "500",
    color: COLORS.ink,
  },
  defaultText: {
    fontSize: 14,
    color: COLORS.inkMuted,
    paddingRight: SPACING.xs,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 0,
  },
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  iconBtnPressed: {
    backgroundColor: COLORS.surfaceMuted,
  },
  renameWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    marginLeft: SPACING.xs,
  },
  renameInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    fontSize: 16,
    color: COLORS.ink,
    paddingVertical: 8,
  },
  inlineTextBtn: {
    minHeight: 44,
    paddingHorizontal: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelText: {
    fontSize: 15,
    color: COLORS.inkMuted,
  },
  saveText: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  pickerWrap: {
    backgroundColor: COLORS.surfaceTinted,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.divider,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.lg,
    gap: SPACING.lg,
  },
  pickerSection: {
    gap: SPACING.sm,
  },
  pickerLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  swatchGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 5,
  },
  swatchCell: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  swatchDot: {
    width: 25,
    height: 25,
    borderRadius: 12.5,
    alignItems: "center",
    justifyContent: "center",
  },
  iconGroupsWrap: {
    gap: SPACING.md,
  },
  iconGroupBlock: {
    gap: 6,
  },
  iconGroupHeading: {
    fontSize: 12,
    fontWeight: "500",
    color: COLORS.inkMuted,
  },
  iconGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  iconOption: {
    width: 42,
    height: 42,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.border,
    alignItems: "center",
    justifyContent: "center",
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
});
