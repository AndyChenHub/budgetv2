import {
  CATEGORY_ICON_KEYS,
  type CategoryIconKey,
  type CategoryStyle,
} from "@budget-app/shared";

export type CategoryIconName = CategoryIconKey;

export interface CategoryColorSwatch {
  id: string;
  label: string;
  color: string;
  /** Vivid Apple HIG dark-mode graphic hue for bar segments on obsidian (#111214) cards only. */
  darkColor: string;
  bg: string;
}

export interface CategoryIconOption {
  name: CategoryIconName;
  label: string;
}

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
 * Curated 16-swatch AA-accessible category colour palette.
 * Includes the exact 8 canonical default hues so every built-in category
 * highlights its matching swatch when edited.
 */
export const CATEGORY_COLOR_SWATCHES: ReadonlyArray<CategoryColorSwatch> = [
  { id: "green", label: "Green", color: "#1B6E30", darkColor: "#30D158", bg: "#EAF7ED" },
  { id: "emerald", label: "Emerald", color: "#0D6B4B", darkColor: "#34D399", bg: "#E7F7F1" },
  { id: "teal", label: "Teal", color: "#0C6962", darkColor: "#2DD4BF", bg: "#E6F7F5" },
  { id: "cyan", label: "Cyan", color: "#066788", darkColor: "#64D2FF", bg: "#E8F6FC" },
  { id: "sky", label: "Sky", color: "#045E91", darkColor: "#38BDF8", bg: "#E8F5FD" },
  { id: "blue", label: "Blue", color: "#005EC4", darkColor: "#0A84FF", bg: "#EBF3FF" },
  { id: "indigo", label: "Indigo", color: "#423EB5", darkColor: "#5E5CE6", bg: "#EFEFFD" },
  { id: "violet", label: "Violet", color: "#6D28D9", darkColor: "#A78BFA", bg: "#F2ECFE" },
  { id: "purple", label: "Purple", color: "#7C369E", darkColor: "#BF5AF2", bg: "#F5ECFC" },
  { id: "magenta", label: "Magenta", color: "#A21CAF", darkColor: "#E879F9", bg: "#FAEFFC" },
  { id: "rose", label: "Rose", color: "#B81845", darkColor: "#FF375F", bg: "#FFEBF0" },
  { id: "red", label: "Red", color: "#B91C1C", darkColor: "#FF453A", bg: "#FEECEC" },
  { id: "orange", label: "Orange", color: "#B5390A", darkColor: "#FF6933", bg: "#FFF0E8" },
  { id: "amber", label: "Amber", color: "#9E4F00", darkColor: "#FF9F0A", bg: "#FFF4E5" },
  { id: "brown", label: "Brown", color: "#7C4A21", darkColor: "#C68B59", bg: "#F6EFE9" },
  { id: "slate", label: "Slate", color: "#545458", darkColor: "#98989D", bg: "#EEEEF0" },
];

/**
 * Curated 41 verified Ionicons outline icons grouped across everyday
 * household spending domains.
 */
export const CATEGORY_ICON_OPTIONS: ReadonlyArray<CategoryIconOption> = [
  // Food & drink
  { name: "basket-outline", label: "Basket" },
  { name: "cart-outline", label: "Trolley" },
  { name: "restaurant-outline", label: "Dining" },
  { name: "cafe-outline", label: "Coffee" },
  { name: "fast-food-outline", label: "Takeaway" },
  { name: "wine-outline", label: "Drinks" },
  // Shopping & gifts
  { name: "bag-handle-outline", label: "Shopping bag" },
  { name: "shirt-outline", label: "Clothing" },
  { name: "gift-outline", label: "Gifts" },
  { name: "pricetag-outline", label: "Price tag" },
  // Home & utilities
  { name: "home-outline", label: "Home" },
  { name: "bed-outline", label: "Furniture" },
  { name: "flash-outline", label: "Electricity" },
  { name: "water-outline", label: "Water" },
  { name: "wifi-outline", label: "Internet" },
  { name: "hammer-outline", label: "Repairs" },
  { name: "leaf-outline", label: "Garden" },
  // Transport & travel
  { name: "car-outline", label: "Car" },
  { name: "train-outline", label: "Transit" },
  { name: "airplane-outline", label: "Flights" },
  { name: "bicycle-outline", label: "Bike" },
  // Entertainment & leisure
  { name: "film-outline", label: "Movies" },
  { name: "musical-notes-outline", label: "Music" },
  { name: "game-controller-outline", label: "Gaming" },
  { name: "book-outline", label: "Books" },
  { name: "ticket-outline", label: "Events" },
  // Wellness, pets & family
  { name: "sparkles-outline", label: "Personal care" },
  { name: "fitness-outline", label: "Fitness" },
  { name: "medkit-outline", label: "Health" },
  { name: "heart-outline", label: "Charity" },
  { name: "paw-outline", label: "Pets" },
  { name: "happy-outline", label: "Kids" },
  // Education, work & tech
  { name: "school-outline", label: "Education" },
  { name: "briefcase-outline", label: "Work" },
  { name: "laptop-outline", label: "Tech" },
  { name: "phone-portrait-outline", label: "Phone" },
  // Finance & misc
  { name: "card-outline", label: "Subscriptions" },
  { name: "cash-outline", label: "Cash" },
  { name: "shield-checkmark-outline", label: "Insurance" },
  { name: "receipt-outline", label: "Bills" },
  { name: "ellipsis-horizontal-circle-outline", label: "Other" },
];

const VALID_ICON_SET: ReadonlySet<string> = new Set(CATEGORY_ICON_KEYS);
const SWATCH_BY_HEX = new Map(
  CATEGORY_COLOR_SWATCHES.map((s) => [s.color.toUpperCase(), s]),
);
const HEX_COLOR_RE = /^#[0-9A-F]{6}$/;

/** Runtime guard verifying an arbitrary icon key is in the supported outline icon set. */
export function isValidCategoryIcon(raw: string): raw is CategoryIconName {
  return VALID_ICON_SET.has(raw);
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgbToHex(r: number, g: number, b: number): string {
  const toPair = (v: number) => clampByte(v).toString(16).padStart(2, "0");
  return `#${toPair(r)}${toPair(g)}${toPair(b)}`.toUpperCase();
}

function relativeLuminance(r: number, g: number, b: number): number {
  const linear = (channel: number) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/**
 * Resolves a stored `#RRGGBB` hex to matching light/dark/soft-background tones.
 * Exact curated swatches return their hand-tuned tokens; arbitrary valid hex
 * values derive luminance-clamped tones so badges stay legible on light and
 * dark surfaces. Returns `null` when `hex` is malformed.
 */
export function resolveCategorySwatch(
  hex: string | null | undefined,
): Pick<CategoryVisual, "color" | "darkColor" | "bg"> | null {
  const clean = (hex ?? "").trim().toUpperCase();
  if (!HEX_COLOR_RE.test(clean)) return null;
  const preset = SWATCH_BY_HEX.get(clean);
  if (preset) {
    return {
      color: preset.color,
      darkColor: preset.darkColor,
      bg: preset.bg,
    };
  }
  const r = Number.parseInt(clean.slice(1, 3), 16);
  const g = Number.parseInt(clean.slice(3, 5), 16);
  const b = Number.parseInt(clean.slice(5, 7), 16);

  let lr = r;
  let lg = g;
  let lb = b;
  // Darken pale colours so light-surface icons and labels maintain contrast.
  for (let i = 0; i < 8 && relativeLuminance(lr, lg, lb) > 0.16; i += 1) {
    lr *= 0.84;
    lg *= 0.84;
    lb *= 0.84;
  }

  let dr = r;
  let dg = g;
  let db = b;
  // Lift dark colours for visibility on obsidian summary bars.
  for (let i = 0; i < 8 && relativeLuminance(dr, dg, db) < 0.28; i += 1) {
    dr = dr + (255 - dr) * 0.24;
    dg = dg + (255 - dg) * 0.24;
    db = db + (255 - db) * 0.24;
  }

  const bg = rgbToHex(
    255 * 0.91 + r * 0.09,
    255 * 0.91 + g * 0.09,
    255 * 0.91 + b * 0.09,
  );

  return {
    color: rgbToHex(lr, lg, lb),
    darkColor: rgbToHex(dr, dg, db),
    bg,
  };
}

/**
 * Semantic iOS category palette used solely for category badges, donut arcs,
 * and spending mix bars while preserving canonical uppercase storage keys.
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

const EMPTY_STYLES: Record<string, CategoryStyle> = {};
let activeCategoryStyles: Record<string, CategoryStyle> = EMPTY_STYLES;

function normalizeStyleMap(
  styles?: Record<string, CategoryStyle> | null,
): Record<string, CategoryStyle> {
  if (!styles) return EMPTY_STYLES;
  const entries = Object.entries(styles);
  if (entries.length === 0) return EMPTY_STYLES;
  const normalized: Record<string, CategoryStyle> = {};
  for (const [key, value] of entries) {
    const upper = key.trim().toUpperCase();
    if (!upper || !value || typeof value !== "object") continue;
    const entry: CategoryStyle = {};
    if (typeof value.color === "string" && HEX_COLOR_RE.test(value.color.trim().toUpperCase())) {
      entry.color = value.color.trim().toUpperCase();
    }
    if (typeof value.icon === "string") {
      const trimmedIcon = value.icon.trim();
      if (isValidCategoryIcon(trimmedIcon)) {
        entry.icon = trimmedIcon;
      }
    }
    if (entry.color || entry.icon) {
      normalized[upper] = entry;
    }
  }
  return normalized;
}

/**
 * Synchronizes the active household's saved category styles so leaf components
 * calling `getCategoryVisual(category)` render custom colours and icons without
 * prop drilling across every list item.
 */
export function setActiveCategoryStyles(
  styles?: Record<string, CategoryStyle> | null,
): void {
  activeCategoryStyles = normalizeStyleMap(styles);
}

/** Returns the built-in or deterministic hashed visual ignoring household overrides. */
export function getDefaultCategoryVisual(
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

/**
 * Returns icon, refined accent color, soft background, and friendly Title Case
 * labels while merging either explicit `overrides` or the active household's
 * saved `categoryStyles`.
 */
export function getCategoryVisual(
  category: string | null | undefined,
  overrides?: Record<string, CategoryStyle> | null,
): CategoryVisual {
  const clean = (category ?? "").trim();
  const upper = clean.length === 0 ? "UNCATEGORISED" : clean.toUpperCase();
  const base = getDefaultCategoryVisual(clean);
  const styleSource =
    overrides !== undefined ? normalizeStyleMap(overrides) : activeCategoryStyles;
  const override = styleSource[upper];
  if (!override) return base;

  const resolvedSwatch = override.color
    ? resolveCategorySwatch(override.color)
    : null;
  const resolvedIcon =
    override.icon && isValidCategoryIcon(override.icon)
      ? override.icon
      : base.icon;

  if (!resolvedSwatch && resolvedIcon === base.icon) return base;

  return {
    ...base,
    icon: resolvedIcon,
    color: resolvedSwatch ? resolvedSwatch.color : base.color,
    darkColor: resolvedSwatch ? resolvedSwatch.darkColor : base.darkColor,
    bg: resolvedSwatch ? resolvedSwatch.bg : base.bg,
  };
}

/** Formats a canonical uppercase category string into Title Case UI copy. */
export function formatCategoryLabel(
  category: string | null | undefined,
): string {
  return getDefaultCategoryVisual(category).label;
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
