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

/**
 * Harmonious deep-teal, coral, terracotta, and sage chart/icon palette aligned
 * with the soft cream canvas while keeping canonical uppercase sheet keys.
 */
const CATEGORY_VISUALS: Record<string, CategoryVisual> = {
  GROCERIES: {
    label: "Groceries",
    shortLabel: "Groceries",
    icon: "basket-outline",
    color: "#0D4F52",
    bg: "#E6F2F2",
  },
  "DINING OUT": {
    label: "Dining Out",
    shortLabel: "Dining",
    icon: "restaurant-outline",
    color: "#E86F52",
    bg: "#FDF0EC",
  },
  SHOPPING: {
    label: "Shopping",
    shortLabel: "Shopping",
    icon: "bag-handle-outline",
    color: "#D98A3E",
    bg: "#FCF3E7",
  },
  TRAVEL: {
    label: "Travel",
    shortLabel: "Travel",
    icon: "airplane-outline",
    color: "#1F7A7E",
    bg: "#E6F4F4",
  },
  AUTO: {
    label: "Auto",
    shortLabel: "Auto",
    icon: "car-outline",
    color: "#3A687A",
    bg: "#EAF1F4",
  },
  ENTERTAINMENT: {
    label: "Entertainment",
    shortLabel: "Fun",
    icon: "film-outline",
    color: "#D15B6B",
    bg: "#FCEEEF",
  },
  "PERSONAL CARE": {
    label: "Personal Care",
    shortLabel: "Care",
    icon: "sparkles-outline",
    color: "#43876A",
    bg: "#E8F4EE",
  },
  UNCATEGORISED: {
    label: "Uncategorised",
    shortLabel: "Other",
    icon: "ellipsis-horizontal-circle-outline",
    color: "#7C766E",
    bg: "#F1EDE6",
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
  return {
    label: titled,
    shortLabel: titled.length > 10 ? `${titled.slice(0, 9)}…` : titled,
    icon: "pricetag-outline",
    color: "#3A687A",
    bg: "#EAF1F4",
  };
}

/** Formats a canonical uppercase sheet category string into Title Case UI copy. */
export function formatCategoryLabel(
  category: string | null | undefined,
): string {
  return getCategoryVisual(category).label;
}

/**
 * Picks a lightweight smart default category for Tinder-style right-swipe triage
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
