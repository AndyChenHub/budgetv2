import { Ionicons } from "@expo/vector-icons";
import {
  INCOME_CATEGORY,
  MAX_HOUSEHOLD_CATEGORIES,
  PROTECTED_CATEGORY,
  normalizeCategoryName,
  type CategoryStyle,
} from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import { useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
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
} from "../lib/categories";
import { COLORS, RADIUS, SPACING } from "../theme";

const DEFAULT_NEW_SWATCH = CATEGORY_COLOR_SWATCHES[9]!;
const DEFAULT_NEW_ICON: CategoryIconName = "pricetag-outline";

export interface CategoryStylePickerProps {
  selectedColor: string;
  selectedIcon: CategoryIconName;
  onSelectColor: (hex: string) => void;
  onSelectIcon: (icon: CategoryIconName) => void;
  disabled?: boolean;
}

/**
 * Quiet inline colour swatch and Ionicons outline selector shared by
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
                hitSlop={5}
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
          style={styles.iconGrid}
          accessibilityRole="radiogroup"
          accessibilityLabel="Category icon"
        >
          {CATEGORY_ICON_OPTIONS.map((option) => {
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
 * Categories sheet. Changes sync across sorting, Quick Add, Monthly Budgets,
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
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const atLimit = categories.length >= MAX_HOUSEHOLD_CATEGORIES;
  const canAdd = !atLimit && busyKey === null && newName.trim().length > 0;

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
      setNewName("");
      setNewColor(null);
      setNewIcon(null);
      setAddPickerOpen(false);
      setStatus(`Added ${getDefaultCategoryVisual(clean).label}.`);
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add category.");
    } finally {
      busyRef.current = false;
      setBusyKey(null);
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
        closeEdit();
        setStatus(`Updated ${getDefaultCategoryVisual(oldName).label} style.`);
        await Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success,
        ).catch(() => undefined);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Could not update category style.",
        );
      } finally {
        busyRef.current = false;
        setBusyKey(null);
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
    if (nameChanged && clean === INCOME_CATEGORY) {
      setError("Income is reserved for logged income entries.");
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
        closeEdit();
        setStatus(
          styleChanged
            ? `Updated ${getDefaultCategoryVisual(clean).label}.`
            : `Renamed to ${getDefaultCategoryVisual(clean).label}.`,
        );
      } else {
        await onSetStyle(oldName, stylePayload);
        closeEdit();
        setStatus(`Updated ${getDefaultCategoryVisual(oldName).label} style.`);
      }
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update category.",
      );
    } finally {
      busyRef.current = false;
      setBusyKey(null);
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
      setError(
        err instanceof Error ? err.message : "Could not delete category.",
      );
    } finally {
      busyRef.current = false;
      setBusyKey(null);
    }
  }

  function confirmDelete(cat: string) {
    const label = getDefaultCategoryVisual(cat).label;
    const message = `Past entries in ${label} will move to Uncategorised, and its monthly budget will be removed.`;
    if (Platform.OS === "web" && typeof window !== "undefined") {
      if (window.confirm(`Delete ${label}?\n\n${message}`)) {
        void runDelete(cat);
      }
      return;
    }
    Alert.alert(`Delete ${label}?`, message, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => void runDelete(cat),
      },
    ]);
  }

  const movableCategories = categories.filter(
    (c) => c.trim().toUpperCase() !== PROTECTED_CATEGORY,
  );
  const fallbackCategory = categories.find(
    (c) => c.trim().toUpperCase() === PROTECTED_CATEGORY,
  );
  const canReorder = Boolean(onReorder) && movableCategories.length >= 2;

  async function handleMoveCategory(movableIdx: number, delta: -1 | 1) {
    if (!onReorder) return;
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
    setStatus(null);
    void Haptics.selectionAsync().catch(() => undefined);
    try {
      await onReorder(nextAll);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not reorder categories.",
      );
    }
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
            disabled={atLimit || busyKey !== null}
            hitSlop={4}
            style={({ pressed }) => [
              styles.styleTrigger,
              pressed && !atLimit && busyKey === null && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityState={{
              expanded: addPickerOpen,
              disabled: atLimit || busyKey !== null,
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
                ? `Maximum of ${MAX_HOUSEHOLD_CATEGORIES} categories reached`
                : "New category (e.g. Pets, Utilities)"
            }
            placeholderTextColor={COLORS.inkMuted}
            maxLength={40}
            editable={!atLimit && busyKey === null}
            onSubmitEditing={() => {
              if (canAdd) void handleAdd();
            }}
            returnKeyType="done"
            style={styles.addInput}
            accessibilityLabel="New category name"
          />
          <Pressable
            onPress={() => void handleAdd()}
            disabled={!canAdd}
            style={({ pressed }) => [
              styles.addAction,
              pressed && canAdd && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Add category"
          >
            {busyKey === "__add__" ? (
              <ActivityIndicator size="small" color={COLORS.primary} />
            ) : (
              <Text
                style={[styles.addActionText, !canAdd && styles.textDisabled]}
              >
                Add
              </Text>
            )}
          </Pressable>
        </View>

        {addPickerOpen && !atLimit ? (
          <CategoryStylePicker
            selectedColor={addPreviewTone.color}
            selectedIcon={addPreviewIcon}
            onSelectColor={setNewColor}
            onSelectIcon={setNewIcon}
            disabled={busyKey !== null}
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
            <Pressable
              onPress={() => {
                setReordering((prev) => {
                  const next = !prev;
                  if (next) {
                    setAddPickerOpen(false);
                    closeEdit();
                    setStatus(null);
                  }
                  return next;
                });
              }}
              disabled={busyKey !== null}
              style={({ pressed }) => [
                styles.reorderToggleBtn,
                pressed && busyKey === null && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={
                reordering ? "Finish reordering categories" : "Reorder categories"
              }
            >
              <Text style={styles.reorderToggleText}>
                {reordering ? "Done" : "Reorder"}
              </Text>
            </Pressable>
          ) : null}
        </View>
        <View style={styles.group}>
          {categories.map((cat, idx) => {
            const vis = getCategoryVisual(cat, categoryStyles);
            const isProtected = cat.trim().toUpperCase() === PROTECTED_CATEGORY;
            const movableIdx = isProtected
              ? -1
              : movableCategories.indexOf(cat);
            const isEditing = !reordering && editingCat === cat;
            const isBusy = busyKey === cat;
            const isLast = idx === categories.length - 1;
            const draftTone = isEditing
              ? (resolveCategorySwatch(editColor) ?? vis)
              : vis;
            const badgeIcon = isEditing ? editIcon : vis.icon;

            return (
              <View key={cat}>
                <View style={styles.row}>
                  <Pressable
                    onPress={() => {
                      if (reordering) return;
                      if (isEditing) {
                        closeEdit();
                      } else {
                        beginEdit(cat, false);
                      }
                    }}
                    disabled={reordering || busyKey !== null}
                    hitSlop={6}
                    style={({ pressed }) => [
                      styles.badgeBtn,
                      pressed && !reordering && busyKey === null && styles.pressed,
                    ]}
                    accessibilityRole={reordering ? "image" : "button"}
                    accessibilityState={{
                      expanded: isEditing,
                      disabled: reordering || busyKey !== null,
                    }}
                    accessibilityLabel={`Customise ${vis.label} colour and icon`}
                  >
                    <View
                      style={[
                        styles.iconBadge,
                        { backgroundColor: draftTone.bg },
                        isEditing && {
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
                  </Pressable>

                  {isEditing ? (
                    <View style={styles.renameWrap}>
                      {isProtected ? (
                        <Text style={styles.protectedEditLabel} numberOfLines={1}>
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
                          pressed && styles.pressed,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel="Cancel category edit"
                      >
                        <Text style={styles.cancelText}>Cancel</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => void handleSaveEdit(cat, isProtected)}
                        disabled={isBusy}
                        style={({ pressed }) => [
                          styles.inlineTextBtn,
                          pressed && styles.pressed,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel="Save category changes"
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
                  ) : (
                    <>
                      <Text style={styles.label} numberOfLines={1}>
                        {vis.label}
                      </Text>
                      {reordering ? (
                        isProtected ? (
                          <Text style={styles.defaultText}>Pinned last</Text>
                        ) : (
                          <View style={styles.actions}>
                            <Pressable
                              onPress={() =>
                                void handleMoveCategory(movableIdx, -1)
                              }
                              disabled={movableIdx <= 0}
                              style={({ pressed }) => [
                                styles.iconBtn,
                                pressed && movableIdx > 0 && styles.iconBtnPressed,
                              ]}
                              accessibilityRole="button"
                              accessibilityLabel={`Move ${vis.label} up`}
                            >
                              <Ionicons
                                name="chevron-up"
                                size={19}
                                color={COLORS.primaryText}
                                style={
                                  movableIdx <= 0 ? styles.textDisabled : undefined
                                }
                              />
                            </Pressable>
                            <Pressable
                              onPress={() =>
                                void handleMoveCategory(movableIdx, 1)
                              }
                              disabled={
                                movableIdx < 0 ||
                                movableIdx >= movableCategories.length - 1
                              }
                              style={({ pressed }) => [
                                styles.iconBtn,
                                pressed &&
                                  movableIdx < movableCategories.length - 1 &&
                                  styles.iconBtnPressed,
                              ]}
                              accessibilityRole="button"
                              accessibilityLabel={`Move ${vis.label} down`}
                            >
                              <Ionicons
                                name="chevron-down"
                                size={19}
                                color={COLORS.primaryText}
                                style={
                                  movableIdx < 0 ||
                                  movableIdx >= movableCategories.length - 1
                                    ? styles.textDisabled
                                    : undefined
                                }
                              />
                            </Pressable>
                          </View>
                        )
                      ) : isProtected ? (
                        <View style={styles.actions}>
                          <Text style={styles.defaultText}>Default</Text>
                          <Pressable
                            onPress={() => beginEdit(cat, false)}
                            disabled={busyKey !== null}
                            style={({ pressed }) => [
                              styles.iconBtn,
                              pressed && styles.iconBtnPressed,
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel={`Edit ${vis.label} colour and icon`}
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
                            disabled={busyKey !== null}
                            style={({ pressed }) => [
                              styles.iconBtn,
                              pressed && styles.iconBtnPressed,
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel={`Edit ${vis.label}`}
                          >
                            <Ionicons
                              name="pencil-outline"
                              size={18}
                              color={COLORS.inkMuted}
                            />
                          </Pressable>
                          <Pressable
                            onPress={() => confirmDelete(cat)}
                            disabled={busyKey !== null}
                            style={({ pressed }) => [
                              styles.iconBtn,
                              pressed && styles.iconBtnPressed,
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel={`Delete ${vis.label}`}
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
            ? "Use the arrows to set category order everywhere — Home, Summary, Budgets, sorting, and pickers. Uncategorised stays last."
            : `Tap any icon to pick its colour and symbol, or tap Reorder to rearrange. Changes sync for everyone.${limitNote}`}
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
    fontSize: 13.5,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  reorderToggleBtn: {
    minHeight: 44,
    paddingHorizontal: SPACING.md,
    alignItems: "center",
    justifyContent: "center",
  },
  reorderToggleText: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.primaryText,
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
    paddingLeft: SPACING.md,
    paddingRight: SPACING.xs,
  },
  styleTrigger: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    minHeight: 44,
    paddingLeft: 4,
    paddingRight: SPACING.sm,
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
    paddingLeft: SPACING.md,
    paddingRight: SPACING.xs,
  },
  badgeBtn: {
    width: 36,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
    marginLeft: 56,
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
    marginLeft: SPACING.sm,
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
    marginLeft: SPACING.sm,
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
    gap: SPACING.md,
  },
  pickerSection: {
    gap: SPACING.sm,
  },
  pickerLabel: {
    fontSize: 13,
    fontWeight: "500",
    color: COLORS.inkMuted,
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
