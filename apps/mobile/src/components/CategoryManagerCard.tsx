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
import { COLORS, RADIUS, SHADOWS, SPACING } from "../theme";

interface CategoryManagerCardProps {
  categories: ReadonlyArray<string>;
  onAdd: (name: string) => Promise<void>;
  onRename: (oldName: string, newName: string) => Promise<void>;
  onDelete: (name: string) => Promise<void>;
}

/**
 * Household-wide category editor rendered inside Settings. Adding, renaming,
 * or deleting a category dynamically updates chips on the triage deck, Quick
 * Add / edit modal, Monthly Budgets, Home, and Summary across both devices.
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

  async function handleAdd() {
    const clean = normalizeCategoryName(newName);
    if (!clean) {
      setError("Enter a category name to add.");
      return;
    }
    if (clean.length > 40) {
      setError("Category name must be 40 characters or fewer.");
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
      setError("Category name must be 40 characters or fewer.");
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
      setStatus(
        `Renamed to ${getCategoryVisual(clean).label} across all entries.`,
      );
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
        `Deleted ${getCategoryVisual(cat).label}. Existing items moved to Uncategorised.`,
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
    const message = `Delete "${label}"? Any existing transactions in this category will move to Uncategorised and its monthly cap will be removed.`;
    if (Platform.OS === "web" && typeof window !== "undefined") {
      if (window.confirm(message)) {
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

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.cardTitle}>Categories</Text>
        <Text style={styles.countPill}>
          {categories.length} / {MAX_HOUSEHOLD_CATEGORIES}
        </Text>
      </View>
      <Text style={styles.cardSub}>
        Add, rename, or remove categories. Buttons across sorting, quick add,
        budgets, and summary update automatically for everyone.
      </Text>

      <View style={styles.addRow}>
        <TextInput
          value={newName}
          onChangeText={(t) => {
            setNewName(t);
            setError(null);
            setStatus(null);
          }}
          placeholder="New category (e.g. Pets, Utilities)"
          placeholderTextColor={COLORS.inkMuted}
          maxLength={40}
          editable={!atLimit && busyKey === null}
          onSubmitEditing={() => void handleAdd()}
          returnKeyType="done"
          style={styles.addInput}
          accessibilityLabel="New category name"
        />
        <Pressable
          onPress={() => void handleAdd()}
          disabled={atLimit || busyKey !== null || newName.trim().length === 0}
          style={({ pressed }) => [
            styles.addBtn,
            (atLimit || busyKey !== null || newName.trim().length === 0) &&
              styles.btnDisabled,
            pressed && styles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Add category"
        >
          {busyKey === "__add__" ? (
            <ActivityIndicator size="small" color={COLORS.white} />
          ) : (
            <>
              <Ionicons name="add" size={17} color={COLORS.white} />
              <Text style={styles.addBtnText}>Add</Text>
            </>
          )}
        </Pressable>
      </View>

      <View style={styles.list}>
        {categories.map((cat, idx) => {
          const vis = getCategoryVisual(cat);
          const isProtected = cat.trim().toUpperCase() === PROTECTED_CATEGORY;
          const isEditing = editingCat === cat;
          const isBusy = busyKey === cat;
          const isLast = idx === categories.length - 1;

          return (
            <View
              key={cat}
              style={[styles.row, !isLast && styles.rowDivider]}
            >
              <View style={[styles.iconCircle, { backgroundColor: vis.bg }]}>
                <Ionicons name={vis.icon} size={16} color={vis.color} />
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
                    onPress={() => void handleSaveRename(cat)}
                    disabled={isBusy}
                    style={styles.iconActionSave}
                    accessibilityRole="button"
                    accessibilityLabel="Save category rename"
                  >
                    {isBusy ? (
                      <ActivityIndicator size="small" color={COLORS.white} />
                    ) : (
                      <Ionicons
                        name="checkmark"
                        size={16}
                        color={COLORS.white}
                      />
                    )}
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      setEditingCat(null);
                      setRenameDraft("");
                      setError(null);
                    }}
                    disabled={isBusy}
                    style={styles.iconActionBtn}
                    accessibilityRole="button"
                    accessibilityLabel="Cancel rename"
                  >
                    <Ionicons
                      name="close"
                      size={16}
                      color={COLORS.inkSecondary}
                    />
                  </Pressable>
                </View>
              ) : (
                <>
                  <Text style={styles.catLabel} numberOfLines={1}>
                    {vis.label}
                  </Text>
                  {isProtected ? (
                    <Text style={styles.defaultPill}>Default</Text>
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
                        style={styles.iconActionBtn}
                        accessibilityRole="button"
                        accessibilityLabel={`Rename ${vis.label}`}
                      >
                        <Ionicons
                          name="pencil-outline"
                          size={15}
                          color={COLORS.inkSecondary}
                        />
                      </Pressable>
                      <Pressable
                        onPress={() => confirmDelete(cat)}
                        disabled={busyKey !== null}
                        style={styles.iconActionDanger}
                        accessibilityRole="button"
                        accessibilityLabel={`Delete ${vis.label}`}
                      >
                        {isBusy ? (
                          <ActivityIndicator size="small" color={COLORS.danger} />
                        ) : (
                          <Ionicons
                            name="trash-outline"
                            size={15}
                            color={COLORS.danger}
                          />
                        )}
                      </Pressable>
                    </View>
                  )}
                </>
              )}
            </View>
          );
        })}
      </View>

      {error ? (
        <View style={styles.warnBox} accessibilityRole="alert">
          <Ionicons
            name="alert-circle-outline"
            size={16}
            color={COLORS.danger}
          />
          <Text style={styles.errText}>{error}</Text>
        </View>
      ) : null}

      {status ? (
        <View style={styles.okBox} accessibilityRole="status">
          <Ionicons
            name="checkmark-circle-outline"
            size={16}
            color={COLORS.success}
          />
          <Text style={styles.okText}>{status}</Text>
        </View>
      ) : null}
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
  countPill: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.inkSecondary,
    backgroundColor: COLORS.surfaceMuted,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    overflow: "hidden",
    fontVariant: ["tabular-nums"],
  },
  cardSub: {
    fontSize: 13,
    color: COLORS.inkMuted,
    lineHeight: 18,
  },
  addRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    marginTop: 4,
  },
  addInput: {
    flex: 1,
    minHeight: 42,
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 12,
    fontSize: 14,
    color: COLORS.ink,
  },
  addBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    minHeight: 42,
    paddingHorizontal: 14,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.ink,
  },
  addBtnText: {
    fontSize: 14,
    fontWeight: "700",
    color: COLORS.white,
  },
  btnDisabled: {
    opacity: 0.42,
  },
  pressed: {
    opacity: 0.8,
  },
  list: {
    marginTop: 4,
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
    paddingVertical: 10,
    backgroundColor: COLORS.surface,
    minHeight: 50,
  },
  rowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.divider,
  },
  iconCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  catLabel: {
    flex: 1,
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.ink,
  },
  defaultPill: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.inkMuted,
    backgroundColor: COLORS.surfaceMuted,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    overflow: "hidden",
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  iconActionBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.surfaceMuted,
  },
  iconActionSave: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.success,
  },
  iconActionDanger: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.dangerSoft,
  },
  renameWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  renameInput: {
    flex: 1,
    minHeight: 34,
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.primaryBorder,
    paddingHorizontal: 10,
    fontSize: 14,
    color: COLORS.ink,
  },
  warnBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.dangerSoft,
    borderRadius: RADIUS.md,
    padding: 10,
  },
  errText: {
    flex: 1,
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.danger,
  },
  okBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.successSoft,
    borderRadius: RADIUS.md,
    padding: 10,
  },
  okText: {
    flex: 1,
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.success,
  },
});
