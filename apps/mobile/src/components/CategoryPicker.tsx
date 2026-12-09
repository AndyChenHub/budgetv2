import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { getCategoryVisual } from "../lib/categories";
import { COLORS, RADIUS, SPACING } from "../theme";

interface CategoryPickerProps {
  categories: ReadonlyArray<string>;
  selected: string | null;
  onSelect: (category: string) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
}

export function CategoryPicker({
  categories,
  selected,
  onSelect,
  disabled = false,
  accessibilityLabel = "Category",
}: CategoryPickerProps) {
  return (
    <View
      style={styles.wrap}
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
    >
      {categories.map((cat) => {
        const active = selected === cat;
        const vis = getCategoryVisual(cat);
        return (
          <Pressable
            key={cat}
            onPress={() => onSelect(cat)}
            disabled={disabled}
            style={({ pressed }) => [
              styles.chip,
              active && {
                borderColor: vis.color,
                backgroundColor: vis.bg,
              },
              pressed && !disabled && styles.chipPressed,
            ]}
            accessibilityRole="radio"
            aria-checked={active}
            accessibilityState={{ checked: active, disabled }}
            accessibilityLabel={vis.label}
          >
            <Ionicons
              name={vis.icon}
              size={15}
              color={active ? vis.color : COLORS.inkMuted}
            />
            <Text
              numberOfLines={1}
              style={[
                styles.chipText,
                active && { color: vis.color, fontWeight: "700" },
              ]}
            >
              {vis.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: SPACING.sm,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
    minHeight: 44,
    maxWidth: "100%",
  },
  chipPressed: {
    opacity: 0.72,
  },
  chipText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
});
