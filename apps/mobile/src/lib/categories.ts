import {
  CATEGORY_ICON_KEYS,
  INCOME_CATEGORY,
  type CategoryIconKey,
  type CategoryStyle,
} from "@budget-app/shared";

export type CategoryIconName = CategoryIconKey;

export interface CategoryColorSwatch {
  id: string;
  label: string;
  /** Accessible primary category hue used consistently on swatches, icons, and light bars (>= 4.5:1 on white and bg). */
  color: string;
  /** Same-hue partner (<= 4° drift) lifted strictly for >= 5:1 legibility on obsidian (#111214) hero bars. */
  darkColor: string;
  /** Soft light-surface tint derived from `color`. */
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
  /** Same-hue tone for bar segments on obsidian (#111214) cards only. */
  darkColor: string;
  bg: string;
}

/**
 * Curated 16-swatch spectrum palette spaced for clear visual separation.
 * Every swatch meets WCAG AA (>= 4.5:1 on `#FFFFFF` and its paired `bg`),
 * and pairs with a same-hue `darkColor` (>= 5:1 on `#111214`, <= 4° hue shift)
 * so categories stay recognisable and identical in hue on every screen.
 */
export const CATEGORY_COLOR_SWATCHES: ReadonlyArray<CategoryColorSwatch> = [
  { id: "red", label: "Red", color: "#C81E1E", darkColor: "#F05252", bg: "#FDE8E8" },
  { id: "coral", label: "Coral", color: "#C23B22", darkColor: "#F47158", bg: "#FDECE8" },
  { id: "orange", label: "Orange", color: "#BD4B00", darkColor: "#FB8C3C", bg: "#FFF0E3" },
  { id: "gold", label: "Gold", color: "#8F6200", darkColor: "#EAB308", bg: "#FCF5DC" },
  { id: "olive", label: "Olive", color: "#4E6B0A", darkColor: "#A3C93A", bg: "#F1F7E1" },
  { id: "green", label: "Green", color: "#157A36", darkColor: "#34C769", bg: "#E6F7EC" },
  { id: "pine", label: "Pine", color: "#0F6248", darkColor: "#2EB88B", bg: "#E4F5EF" },
  { id: "teal", label: "Teal", color: "#0B6E75", darkColor: "#2CC4CF", bg: "#E4F6F7" },
  { id: "sky", label: "Sky", color: "#0369A1", darkColor: "#38BDF8", bg: "#E6F4FD" },
  { id: "blue", label: "Blue", color: "#0B57D0", darkColor: "#4C8DF6", bg: "#E8F0FE" },
  { id: "indigo", label: "Indigo", color: "#3F38C7", darkColor: "#7C75FA", bg: "#ECEBFE" },
  { id: "purple", label: "Purple", color: "#7928CA", darkColor: "#B56CF5", bg: "#F4EAFC" },
  { id: "magenta", label: "Magenta", color: "#AD1488", darkColor: "#EC5EC9", bg: "#FCE8F7" },
  { id: "pink", label: "Pink", color: "#C2185B", darkColor: "#F4629B", bg: "#FDE8F1" },
  { id: "brown", label: "Brown", color: "#6E4123", darkColor: "#B9815A", bg: "#F4ECE6" },
  { id: "slate", label: "Slate", color: "#4B5563", darkColor: "#9CA3AF", bg: "#ECEFF2" },
];

const SWATCH_BY_ID = new Map(CATEGORY_COLOR_SWATCHES.map((s) => [s.id, s]));
const swatchOf = (id: string): CategoryColorSwatch => SWATCH_BY_ID.get(id)!;

/** Maps earlier palette hex values cleanly onto the aligned 16-swatch tokens. */
const LEGACY_SWATCH_ALIASES: Readonly<Record<string, string>> = {
  "#1B6E30": "green",
  "#15803D": "green",
  "#0D6B4B": "pine",
  "#0C6962": "teal",
  "#0F766E": "teal",
  "#066788": "teal",
  "#045E91": "sky",
  "#005EC4": "blue",
  "#0066D6": "blue",
  "#423EB5": "indigo",
  "#6D28D9": "purple",
  "#7C369E": "purple",
  "#A21CAF": "magenta",
  "#B81845": "pink",
  "#BE123C": "pink",
  "#B91C1C": "red",
  "#B5390A": "coral",
  "#C2410C": "orange",
  "#9E4F00": "orange",
  "#B45309": "gold",
  "#7C4A21": "brown",
  "#545458": "slate",
};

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
 * Exact and legacy curated swatches resolve to their canonical aligned tokens so
 * pickers always highlight the active colour and all surfaces share one hue.
 * Arbitrary valid hex values derive luminance-clamped tones preserving hue.
 */
export function resolveCategorySwatch(
  hex: string | null | undefined,
): Pick<CategoryVisual, "color" | "darkColor" | "bg"> | null {
  const clean = (hex ?? "").trim().toUpperCase();
  if (!HEX_COLOR_RE.test(clean)) return null;
  const aliasId = LEGACY_SWATCH_ALIASES[clean];
  const preset = SWATCH_BY_HEX.get(clean) ?? (aliasId ? SWATCH_BY_ID.get(aliasId) : undefined);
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
  // Lift dark colours proportionally toward white to keep the same hue angle on obsidian cards.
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

function makeVisual(
  label: string,
  shortLabel: string,
  icon: CategoryIconName,
  swatchId: string,
): CategoryVisual {
  const s = swatchOf(swatchId);
  return {
    label,
    shortLabel,
    icon,
    color: s.color,
    darkColor: s.darkColor,
    bg: s.bg,
  };
}

/**
 * Canonical category visuals anchored directly to widely spaced swatches
 * (`green` 140°, `orange` 24°, `pink` 336°, `blue` 217°, `indigo` 243°,
 * `purple` 270°, `teal` 184°, `slate` neutral) so every default category
 * matches its picker dot identically and stands apart in bars and rows.
 */
const CATEGORY_VISUALS: Record<string, CategoryVisual> = {
  GROCERIES: makeVisual("Groceries", "Groceries", "basket-outline", "green"),
  "DINING OUT": makeVisual("Dining Out", "Dining", "restaurant-outline", "orange"),
  SHOPPING: makeVisual("Shopping", "Shopping", "bag-handle-outline", "pink"),
  TRAVEL: makeVisual("Travel", "Travel", "airplane-outline", "sky"),
  AUTO: makeVisual("Auto", "Auto", "car-outline", "indigo"),
  ENTERTAINMENT: makeVisual("Entertainment", "Fun", "film-outline", "purple"),
  "PERSONAL CARE": makeVisual("Personal Care", "Care", "sparkles-outline", "teal"),
  UNCATEGORISED: makeVisual(
    "Uncategorised",
    "Other",
    "ellipsis-horizontal-circle-outline",
    "slate",
  ),
  [INCOME_CATEGORY]: makeVisual("Income", "Income", "cash-outline", "green"),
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
 * Fallback colours for custom categories without an explicit saved override.
 * Drawn directly from the 8 non-default swatches in `CATEGORY_COLOR_SWATCHES`
 * so custom categories stay distinct from built-ins and always highlight their
 * matching dot inside `CategoryStylePicker`.
 */
const CUSTOM_CATEGORY_PALETTES: ReadonlyArray<CategoryColorSwatch> = [
  swatchOf("olive"),
  swatchOf("gold"),
  swatchOf("magenta"),
  swatchOf("brown"),
  swatchOf("coral"),
  swatchOf("pine"),
  swatchOf("blue"),
  swatchOf("red"),
];

function pickCustomPalette(upperName: string): CategoryColorSwatch {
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
      const upperHex = value.color.trim().toUpperCase();
      const aliasId = LEGACY_SWATCH_ALIASES[upperHex];
      entry.color = aliasId ? swatchOf(aliasId).color : upperHex;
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
  if (upper === INCOME_CATEGORY) return base;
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
