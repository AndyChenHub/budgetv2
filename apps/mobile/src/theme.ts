import { Platform } from "react-native";

export {
  ANDREW_ACCENT,
  ANNIE_ACCENT,
  COLORS,
  EXTRA_MEMBER_ACCENTS,
  FALLBACK_MEMBER_ACCENT,
  TOGETHER_ACCENT,
  type MemberAccentPalette,
} from "./tokens";

/** Maximum readable column width (pt/px) for centered wide-viewport/tablet containers. */
export const pageMaxWidth = 600;

export const LAYOUT = {
  pageMaxWidth,
} as const;

/** Shared semantic SF typography scale with an 11pt legibility floor. */
export const TYPOGRAPHY = {
  heroDisplay: {
    fontSize: 42,
    lineHeight: 46,
    fontWeight: "700" as const,
    letterSpacing: -1.2,
  },
  largeTitle: {
    fontSize: 34,
    lineHeight: 40,
    fontWeight: "700" as const,
    letterSpacing: -0.8,
  },
  title1: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: "700" as const,
    letterSpacing: -0.6,
  },
  title2: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: "700" as const,
    letterSpacing: -0.4,
  },
  title3: {
    fontSize: 20,
    lineHeight: 25,
    fontWeight: "600" as const,
    letterSpacing: -0.3,
  },
  headline: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: "600" as const,
    letterSpacing: -0.2,
  },
  body: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: "400" as const,
    letterSpacing: -0.2,
  },
  bodyMedium: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: "500" as const,
    letterSpacing: -0.2,
  },
  callout: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "400" as const,
    letterSpacing: -0.1,
  },
  calloutSemibold: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "600" as const,
    letterSpacing: -0.1,
  },
  subhead: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: "400" as const,
    letterSpacing: 0,
  },
  subheadSemibold: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: "600" as const,
    letterSpacing: 0,
  },
  footnote: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "400" as const,
    letterSpacing: 0,
  },
  footnoteSemibold: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "600" as const,
    letterSpacing: 0,
  },
  caption1: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "500" as const,
    letterSpacing: 0.05,
  },
  caption1Bold: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "600" as const,
    letterSpacing: 0.05,
  },
  caption2: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: "500" as const,
    letterSpacing: 0.15,
  },
  sectionLabel: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: "600" as const,
    letterSpacing: 0.6,
  },
} as const;

export interface TabBarMetrics {
  height: number;
  paddingTop: number;
  paddingBottom: number;
}

/**
 * Computes bottom tab bar height & padding dynamically from the active safe-area
 * bottom inset so Home-indicator devices, iPhone SE, Android, and web stay aligned.
 */
export function getTabBarMetrics(
  bottomInset: number,
  platformOs: string = Platform.OS,
): TabBarMetrics {
  const safeBottom = Number.isFinite(bottomInset) ? Math.max(0, bottomInset) : 0;
  if (platformOs === "ios") {
    const paddingBottom = Math.max(safeBottom, 8);
    return {
      paddingTop: 6,
      paddingBottom,
      height: 50 + paddingBottom,
    };
  }
  const paddingBottom = Math.max(safeBottom, 10);
  const baseHeight = platformOs === "android" ? 54 : 56;
  return {
    paddingTop: 6,
    paddingBottom,
    height: baseHeight + paddingBottom,
  };
}

/** Shared crisp iOS spring & timing calibration (150–400ms). */
export const MOTION = {
  pressTension: 320,
  pressFriction: 22,
  pillTension: 260,
  pillFriction: 26,
  barDuration: 340,
  counterDuration: 320,
  donutDuration: 360,
  fastMs: 140,
} as const;

export const SPACING = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  chip: 14,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

export const RADIUS = {
  xs: 6,
  sm: 9,
  md: 12,
  chip: 14,
  lg: 16,
  xl: 20,
  card: 22,
  hero: 26,
  pill: 999,
} as const;

/** Soft offset elevation calibrated for iOS grouped surfaces. */
export const SHADOWS = {
  card: Platform.select({
    ios: {
      shadowColor: "#000000",
      shadowOpacity: 0.05,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 2 },
    },
    android: {
      elevation: 2,
    },
    default: {
      shadowColor: "#000000",
      shadowOpacity: 0.05,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: 3 },
    },
  }),
  cardExit: Platform.select({
    ios: {
      shadowColor: "#000000",
      shadowOpacity: 0.14,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 8 },
    },
    android: {
      elevation: 10,
    },
    default: {
      shadowColor: "#000000",
      shadowOpacity: 0.14,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 8 },
    },
  }),
  elevated: Platform.select({
    ios: {
      shadowColor: "#000000",
      shadowOpacity: 0.08,
      shadowRadius: 20,
      shadowOffset: { width: 0, height: 6 },
    },
    android: {
      elevation: 4,
    },
    default: {
      shadowColor: "#000000",
      shadowOpacity: 0.08,
      shadowRadius: 20,
      shadowOffset: { width: 0, height: 6 },
    },
  }),
  obsidian: Platform.select({
    ios: {
      shadowColor: "#000000",
      shadowOpacity: 0.2,
      shadowRadius: 24,
      shadowOffset: { width: 0, height: 10 },
    },
    android: {
      elevation: 8,
    },
    default: {
      shadowColor: "#000000",
      shadowOpacity: 0.18,
      shadowRadius: 28,
      shadowOffset: { width: 0, height: 12 },
    },
  }),
  dock: Platform.select({
    ios: {
      shadowColor: "#000000",
      shadowOpacity: 0.07,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 2 },
    },
    android: {
      elevation: 2,
    },
    default: {
      shadowColor: "#000000",
      shadowOpacity: 0.065,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 2 },
    },
  }),
  pill: Platform.select({
    ios: {
      shadowColor: "#000000",
      shadowOpacity: 0.06,
      shadowRadius: 3,
      shadowOffset: { width: 0, height: 1 },
    },
    android: {
      elevation: 1,
    },
    default: {
      shadowColor: "#000000",
      shadowOpacity: 0.06,
      shadowRadius: 4,
      shadowOffset: { width: 0, height: 1 },
    },
  }),
} as const;

/** Splits a formatted currency string like `"$894.70"` into `{ whole: "$894", cents: ".70" }`. */
export function splitFormattedCurrency(formatted: string): {
  whole: string;
  cents: string;
} {
  const dotIdx = formatted.lastIndexOf(".");
  if (dotIdx === -1) return { whole: formatted, cents: "" };
  return {
    whole: formatted.slice(0, dotIdx),
    cents: formatted.slice(dotIdx),
  };
}

const MAX_CURRENCY_FORMATTER_CACHE = 32;
const currencyFormatterCache = new Map<string, Intl.NumberFormat>();
const currencySymbolCache = new Map<string, string>();

function setBoundedCache<V>(map: Map<string, V>, key: string, value: V): void {
  if (map.size >= MAX_CURRENCY_FORMATTER_CACHE) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

/** Extracts the display currency prefix (e.g. `"$"`, `"£"`, `"€"`) via cached `Intl.NumberFormat`. */
export function getCurrencySymbol(currencyCode = "AUD", locale = "en-AU"): string {
  const cacheKey = `${locale}::${currencyCode}`;
  const cachedSymbol = currencySymbolCache.get(cacheKey);
  if (cachedSymbol !== undefined) return cachedSymbol;
  try {
    let formatter = currencyFormatterCache.get(cacheKey);
    if (!formatter) {
      formatter = new Intl.NumberFormat(locale, {
        style: "currency",
        currency: currencyCode,
      });
      setBoundedCache(currencyFormatterCache, cacheKey, formatter);
    }
    const symbol =
      formatter.formatToParts(0).find((p) => p.type === "currency")?.value ?? "$";
    setBoundedCache(currencySymbolCache, cacheKey, symbol);
    return symbol;
  } catch {
    return "$";
  }
}

/**
 * Returns crisp, unique pill labels for household members (uses first name when
 * unique, appending the last initial or member code if two members share one).
 */
export function buildUniqueMemberLabels(
  members: ReadonlyArray<{ id: string; displayName: string; memberCode?: string | null }>,
): Map<string, string> {
  const firstCounts = new Map<string, number>();
  const firstNames = new Map<string, string>();
  for (const m of members) {
    const trimmed = m.displayName.trim();
    const first = trimmed.split(/\s+/)[0] || trimmed;
    firstNames.set(m.id, first);
    const key = first.toLowerCase();
    firstCounts.set(key, (firstCounts.get(key) ?? 0) + 1);
  }
  const labels = new Map<string, string>();
  for (const m of members) {
    const first = firstNames.get(m.id) ?? m.displayName;
    if ((firstCounts.get(first.toLowerCase()) ?? 0) <= 1) {
      labels.set(m.id, first);
      continue;
    }
    const parts = m.displayName.trim().split(/\s+/);
    const secondInitial = parts.length > 1 ? parts[1]?.slice(0, 1).toUpperCase() : "";
    if (secondInitial) {
      labels.set(m.id, `${first} ${secondInitial}.`);
    } else if (m.memberCode) {
      labels.set(m.id, `${first} (${m.memberCode})`);
    } else {
      labels.set(m.id, m.displayName.trim());
    }
  }
  return labels;
}
