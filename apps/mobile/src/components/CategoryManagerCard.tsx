import { Ionicons } from "@expo/vector-icons";
import {
  MAX_HOUSEHOLD_CATEGORIES,
  PROTECTED_CATEGORY,
  normalizeCategoryName,
} from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import { useState } from "react";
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
import { getCategoryVisual } from "../lib/categories";
import { COLORS, RADIUS, SPACING } from "../theme";

interface CategoryManagerCardProps {
  categories: ReadonlyArray<string>;
  onAdd: (name: string) => Promise<void>;
  onRename: (oldName: string, newName: string) => Promise<void>;
  onDelete: (name: string) => Promise<void>;
}

/**
 * Household-wide inset-grouped category editor displayed inside the Settings
 * Categories sheet. Changes sync across sorting, Quick Add, Monthly Budgets,
 * Home, and Summary for everyone in the household.
 */
export function CategoryManagerCard({
  categories,
  onAdd,
  onRename,
  onDelete,
}: CategoryManagerCardProps) {
  const [newName, setNewName] = useState("");
  const [editingCat, setEditingCat] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const atLimit = categories.length >= MAX_HOUSEHOLD_CATEGORIES;
  const canAdd = !atLimit && busyKey === null && newName.trim().length > 0;

  async function handleAdd() {
    const clean = normalizeCategoryName(newName);
    if (!clean) {
      setError("Enter a category name to add.");
      return;
    }
    if (clean.length > 40) {
      setError("Keep category names to 40 characters or fewer.");
      return;
    }
    if (categories.some((c) => c.trim().toUpperCase() === clean)) {
      setError(`${getCategoryVisual(clean).label} already exists.`);
      return;
    }
    setBusyKey("__add__");
    setError(null);
    setStatus(null);
    try {
      await onAdd(clean);
      setNewName("");
      setStatus(`Added ${getCategoryVisual(clean).label}.`);
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add category.");
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSaveRename(oldName: string) {
    const clean = normalizeCategoryName(renameDraft);
    if (!clean) {
      setError("Category name cannot be empty.");
      return;
    }
    if (clean.length > 40) {
      setError("Keep category names to 40 characters or fewer.");
      return;
    }
    if (clean === oldName.trim().toUpperCase()) {
      setEditingCat(null);
      setRenameDraft("");
      setError(null);
      return;
    }
    if (categories.some((c) => c.trim().toUpperCase() === clean)) {
      setError(`${getCategoryVisual(clean).label} already exists.`);
      return;
    }
    setBusyKey(oldName);
    setError(null);
    setStatus(null);
    try {
      await onRename(oldName, clean);
      setEditingCat(null);
      setRenameDraft("");
      setStatus(`Renamed to ${getCategoryVisual(clean).label}.`);
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not rename category.",
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function runDelete(cat: string) {
    setBusyKey(cat);
    setError(null);
    setStatus(null);
    try {
      await onDelete(cat);
      if (editingCat === cat) {
        setEditingCat(null);
        setRenameDraft("");
      }
      setStatus(
        `Deleted ${getCategoryVisual(cat).label}. Past entries moved to Uncategorised.`,
      );
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not delete category.",
      );
    } finally {
      setBusyKey(null);
    }
  }

  function confirmDelete(cat: string) {
    const label = getCategoryVisual(cat).label;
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

  const limitNote =
    categories.length >= 20
      ? ` (${categories.length} of ${MAX_HOUSEHOLD_CATEGORIES} used.)`
      : "";

  return (
    <View style={styles.root}>
      <View style={styles.group}>
        <View style={styles.addRow}>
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
        <View style={styles.group}>
          {categories.map((cat, idx) => {
            const vis = getCategoryVisual(cat);
            const isProtected = cat.trim().toUpperCase() === PROTECTED_CATEGORY;
            const isEditing = editingCat === cat;
            const isBusy = busyKey === cat;
            const isLast = idx === categories.length - 1;

            return (
              <View key={cat}>
                <View style={styles.row}>
                  <View
                    style={[styles.iconBadge, { backgroundColor: vis.bg }]}
                  >
                    <Ionicons name={vis.icon} size={15} color={vis.color} />
                  </View>

                  {isEditing ? (
                    <View style={styles.renameWrap}>
                      <TextInput
                        value={renameDraft}
                        onChangeText={(t) => {
                          setRenameDraft(t);
                          setError(null);
                        }}
                        maxLength={40}
                        autoFocus
                        onSubmitEditing={() => void handleSaveRename(cat)}
                        returnKeyType="done"
                        style={styles.renameInput}
                        accessibilityLabel={`Rename ${vis.label}`}
                      />
                      <Pressable
                        onPress={() => {
                          setEditingCat(null);
                          setRenameDraft("");
                          setError(null);
                        }}
                        disabled={isBusy}
                        style={({ pressed }) => [
                          styles.inlineTextBtn,
                          pressed && styles.pressed,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel="Cancel rename"
                      >
                        <Text style={styles.cancelText}>Cancel</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => void handleSaveRename(cat)}
                        disabled={isBusy}
                        style={({ pressed }) => [
                          styles.inlineTextBtn,
                          pressed && styles.pressed,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel="Save category rename"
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
                      {isProtected ? (
                        <Text style={styles.defaultText}>Default</Text>
                      ) : (
                        <View style={styles.actions}>
                          <Pressable
                            onPress={() => {
                              setEditingCat(cat);
                              setRenameDraft(vis.label);
                              setError(null);
                              setStatus(null);
                            }}
                            disabled={busyKey !== null}
                            style={({ pressed }) => [
                              styles.iconBtn,
                              pressed && styles.iconBtnPressed,
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel={`Rename ${vis.label}`}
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
                {!isLast ? <View style={styles.separator} /> : null}
              </View>
            );
          })}
        </View>
        <Text style={styles.footnote}>
          Changes update sorting, budgets, and summary for everyone. Deleting a
          category moves its past entries to Uncategorised.{limitNote}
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
  group: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    overflow: "hidden",
  },
  addRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 50,
    paddingLeft: SPACING.lg,
    paddingRight: SPACING.xs,
  },
  addInput: {
    flex: 1,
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
    paddingLeft: SPACING.lg,
    paddingRight: SPACING.xs,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.divider,
    marginLeft: 56,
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
    marginLeft: SPACING.md,
    fontSize: 16,
    fontWeight: "400",
    color: COLORS.ink,
  },
  defaultText: {
    fontSize: 14,
    color: COLORS.inkMuted,
    paddingRight: SPACING.md,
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
    flexDirection: "row",
    alignItems: "center",
    marginLeft: SPACING.md,
  },
  renameInput: {
    flex: 1,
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
