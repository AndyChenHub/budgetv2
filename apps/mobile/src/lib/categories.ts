export type CategoryIconName =
  | "bag-handle-outline"
  | "basket-outline"
  | "restaurant-outline"
  | "film-outline"
  | "airplane-outline"
  | "sparkles-outline"
  | "car-outline"
  | "ellipsis-horizontal-circle-outline"
  | "pricetag-outline";

export interface CategoryVisual {
  label: string;
  shortLabel: string;
  icon: CategoryIconName;
  color: string;
  bg: string;
}

const CATEGORY_VISUALS: Record<string, CategoryVisual> = {
  SHOPPING: {
    label: "Shopping",
    shortLabel: "Shopping",
    icon: "bag-handle-outline",
    color: "#6D28D9",
    bg: "#F3EEFF",
  },
  GROCERIES: {
    label: "Groceries",
    shortLabel: "Groceries",
    icon: "basket-outline",
    color: "#047857",
    bg: "#E6F7F0",
  },
  "DINING OUT": {
    label: "Dining Out",
    shortLabel: "Dining",
    icon: "restaurant-outline",
    color: "#C2410C",
    bg: "#FFF0E6",
  },
  ENTERTAINMENT: {
    label: "Entertainment",
    shortLabel: "Fun",
    icon: "film-outline",
    color: "#BE185D",
    bg: "#FCEBF3",
  },
  TRAVEL: {
    label: "Travel",
    shortLabel: "Travel",
    icon: "airplane-outline",
    color: "#0369A1",
    bg: "#E6F4FC",
  },
  "PERSONAL CARE": {
    label: "Personal Care",
    shortLabel: "Care",
    icon: "sparkles-outline",
    color: "#0F766E",
    bg: "#E6F6F4",
  },
  AUTO: {
    label: "Auto",
    shortLabel: "Auto",
    icon: "car-outline",
    color: "#4338CA",
    bg: "#EEF0FE",
  },
  UNCATEGORISED: {
    label: "Uncategorised",
    shortLabel: "Other",
    icon: "ellipsis-horizontal-circle-outline",
    color: "#475569",
    bg: "#EEF1F6",
  },
};

function toTitleCase(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/(^|\s|[/&-])([a-z])/g, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
}

/**
 * Returns icon, refined muted accent colors, and friendly Title Case labels
 * for a category while preserving exact uppercase storage keys (`SUMIF` match).
 */
export function getCategoryVisual(category: string | null | undefined): CategoryVisual {
  const clean = (category ?? "").trim();
  if (clean.length === 0) {
    return CATEGORY_VISUALS.UNCATEGORISED!;
  }
  const upper = clean.toUpperCase();
  const known = CATEGORY_VISUALS[upper];
  if (known) return known;
  const titled = toTitleCase(clean);
  return {
    label: titled,
    shortLabel: titled.length > 10 ? `${titled.slice(0, 9)}…` : titled,
    icon: "pricetag-outline",
    color: "#334155",
    bg: "#EEF1F6",
  };
}

/** Formats a canonical uppercase sheet category string into Title Case UI copy. */
export function formatCategoryLabel(category: string | null | undefined): string {
  return getCategoryVisual(category).label;
}
