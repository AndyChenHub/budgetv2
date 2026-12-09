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
  /** Vivid Apple HIG dark-mode graphic hue for bar segments on obsidian (#111214) cards only. */
  darkColor: string;
  bg: string;
}

/**
 * Semantic iOS category palette used solely for category badges, donut arcs,
 * and spending mix bars while preserving canonical uppercase sheet keys.
 */
const CATEGORY_VISUALS: Record<string, CategoryVisual> = {
  GROCERIES: {
    label: "Groceries",
    shortLabel: "Groceries",
    icon: "basket-outline",
    color: "#1B6E30",
    darkColor: "#30D158",
    bg: "#EAF7ED",
  },
  "DINING OUT": {
    label: "Dining Out",
    shortLabel: "Dining",
    icon: "restaurant-outline",
    color: "#9E4F00",
    darkColor: "#FF9F0A",
    bg: "#FFF4E5",
  },
  SHOPPING: {
    label: "Shopping",
    shortLabel: "Shopping",
    icon: "bag-handle-outline",
    color: "#B81845",
    darkColor: "#FF375F",
    bg: "#FFEBF0",
  },
  TRAVEL: {
    label: "Travel",
    shortLabel: "Travel",
    icon: "airplane-outline",
    color: "#005EC4",
    darkColor: "#0A84FF",
    bg: "#EBF3FF",
  },
  AUTO: {
    label: "Auto",
    shortLabel: "Auto",
    icon: "car-outline",
    color: "#423EB5",
    darkColor: "#5E5CE6",
    bg: "#EFEFFD",
  },
  ENTERTAINMENT: {
    label: "Entertainment",
    shortLabel: "Fun",
    icon: "film-outline",
    color: "#7C369E",
    darkColor: "#BF5AF2",
    bg: "#F5ECFC",
  },
  "PERSONAL CARE": {
    label: "Personal Care",
    shortLabel: "Care",
    icon: "sparkles-outline",
    color: "#066788",
    darkColor: "#64D2FF",
    bg: "#E8F6FC",
  },
  UNCATEGORISED: {
    label: "Uncategorised",
    shortLabel: "Other",
    icon: "ellipsis-horizontal-circle-outline",
    color: "#545458",
    darkColor: "#98989D",
    bg: "#EEEEF0",
  },
};

const SUGGESTION_RULES: ReadonlyArray<{
  category: string;
  pattern: RegExp;
}> = [
  {
    category: "GROCERIES",
    pattern:
      /\b(grocer|groceries|supermarket|market|woolworths|coles|aldi|iga|costco|mart|butcher|fruit|fresh)\b/i,
  },
  {
    category: "DINING OUT",
    pattern:
      /\b(coffee|cafe|roaster|bakery|bistro|restaurant|ramen|sushi|pizza|burger|brunch|lunch|dinner|bar|pub|thai|kitchen|ubereats|doordash|menulog|tea|espresso)\b/i,
  },
  {
    category: "AUTO",
    pattern:
      /\b(petrol|fuel|servo|ampol|caltex|bp|shell|7-eleven|parking|toll|mechanic|car\s*wash|tyre|rego|auto)\b/i,
  },
  {
    category: "TRAVEL",
    pattern:
      /\b(train|opal|transit|uber|taxi|flight|airline|qantas|jetstar|virgin|hotel|airbnb|ferry|bus|airport)\b/i,
  },
  {
    category: "ENTERTAINMENT",
    pattern:
      /\b(cinema|movie|hoyts|event|netflix|spotify|disney|apple\s*music|steam|ticket|concert|game|bowling)\b/i,
  },
  {
    category: "PERSONAL CARE",
    pattern:
      /\b(pharmacy|chemist|priceline|barber|salon|hair|gym|fitness|dental|physio|medical|doctor|spa|skincare|beauty)\b/i,
  },
  {
    category: "SHOPPING",
    pattern:
      /\b(amazon|kmart|target|big\s*w|bunnings|ikea|jb\s*hi|apple\s*store|uniqlo|zara|david\s*jones|myer|homeware|store|return|shop)\b/i,
  },
];

function toTitleCase(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(
      /(^|\s|[/&-])([a-z])/g,
      (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`,
    );
}

/**
 * Returns icon, refined accent color, soft background, and friendly Title Case
 * labels while preserving exact uppercase storage keys (`SUMIF` match).
 */
const CUSTOM_CATEGORY_PALETTES: ReadonlyArray<{
  color: string;
  darkColor: string;
  bg: string;
}> = [
  { color: "#0066D6", darkColor: "#0A84FF", bg: "#EBF3FF" },
  { color: "#0F766E", darkColor: "#2DD4BF", bg: "#E6F7F5" },
  { color: "#B45309", darkColor: "#FBBF24", bg: "#FEF6E4" },
  { color: "#6D28D9", darkColor: "#A78BFA", bg: "#F2ECFE" },
  { color: "#BE123C", darkColor: "#FB7185", bg: "#FDECEF" },
  { color: "#0369A1", darkColor: "#38BDF8", bg: "#E8F5FD" },
  { color: "#15803D", darkColor: "#4ADE80", bg: "#EAF8EE" },
  { color: "#C2410C", darkColor: "#FB923C", bg: "#FFF1E8" },
];

function pickCustomPalette(upperName: string) {
  let hash = 0;
  for (let i = 0; i < upperName.length; i += 1) {
    hash = (hash * 31 + upperName.charCodeAt(i)) >>> 0;
  }
  return CUSTOM_CATEGORY_PALETTES[hash % CUSTOM_CATEGORY_PALETTES.length]!;
}

export function getCategoryVisual(
  category: string | null | undefined,
): CategoryVisual {
  const clean = (category ?? "").trim();
  if (clean.length === 0) {
    return CATEGORY_VISUALS.UNCATEGORISED!;
  }
  const upper = clean.toUpperCase();
  const known = CATEGORY_VISUALS[upper];
  if (known) return known;
  const titled = toTitleCase(clean);
  const swatch = pickCustomPalette(upper);
  return {
    label: titled,
    shortLabel: titled.length > 10 ? `${titled.slice(0, 9)}…` : titled,
    icon: "pricetag-outline",
    color: swatch.color,
    darkColor: swatch.darkColor,
    bg: swatch.bg,
  };
}

/** Formats a canonical uppercase sheet category string into Title Case UI copy. */
export function formatCategoryLabel(
  category: string | null | undefined,
): string {
  return getCategoryVisual(category).label;
}

/**
 * Picks a lightweight smart default category for one-tap and right-swipe sorting
 * using merchant keywords, strictly returning one of `availableCategories`.
 */
export function suggestCategoryForMerchant(
  description: string | null | undefined,
  availableCategories: ReadonlyArray<string>,
): string {
  const fallback =
    availableCategories.find((c) => c.toUpperCase() === "UNCATEGORISED") ??
    availableCategories[0] ??
    "UNCATEGORISED";
  const text = (description ?? "").trim();
  if (text.length === 0 || availableCategories.length === 0) {
    return fallback;
  }
  const byUpper = new Map(availableCategories.map((c) => [c.toUpperCase(), c]));
  for (const rule of SUGGESTION_RULES) {
    if (rule.pattern.test(text)) {
      const match = byUpper.get(rule.category);
      if (match) return match;
    }
  }
  return fallback;
}
