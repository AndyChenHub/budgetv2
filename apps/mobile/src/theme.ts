import { Platform } from "react-native";

/**
 * Native iOS light-mode grouped design tokens.
 * - Grouped canvas: `#F2F2F7`
 * - Elevated card surface: `#FFFFFF`
 * - Neutral fills & separators: `#E5E5EA`, `#EEEEF0`, `#D1D1D6`
 * - Single system interactive tint: `#007AFF` (graphic/UI marks) and `#0066D6`
 *   (accessible text links and filled action buttons, >= 4.8:1 WCAG AA contrast).
 * - Secondary ink `#636366` meets WCAG AA (>= 5.4:1) on both `#FFFFFF` and `#F2F2F7`.
 */
export const COLORS = {
  // Grouped canvas & layered neutral surfaces
  bg: "#F2F2F7",
  surface: "#FFFFFF",
  surfaceSubtle: "#EEEEF0",
  surfaceMuted: "#F6F6F9",
  surfaceTinted: "#FAFAFC",
  border: "#E5E5EA",
  divider: "#E5E5EA",
  separator: "#D1D1D6",

  // Label / ink scale
  ink: "#000000",
  inkPrimary: "#1C1C1E",
  inkSecondary: "#48484A",
  inkMuted: "#636366",
  /** Non-text decorative cues (chevrons, disabled icons, muted glyphs) only. */
  inkSubtle: "#8E8E93",

  // System blue interactive tint
  tint: "#007AFF",
  primary: "#0066D6",
  primaryBright: "#007AFF",
  primarySoft: "#EBF3FF",
  primaryBorder: "#C2DCFF",
  primaryText: "#0066D6",

  // Semantic statuses (AA-verified on white and paired soft surfaces)
  danger: "#C41E24",
  dangerMark: "#FF3B30",
  dangerSoft: "#FEECEE",
  dangerBorder: "#F7C5C8",
  warning: "#9A5100",
  warningSoft: "#FFF4E5",
  success: "#1B7A34",
  successMark: "#30B050",
  successSoft: "#EAF7ED",
  info: "#005EA8",
  infoSoft: "#EAF3FB",

  white: "#FFFFFF",
  scrim: "rgba(0, 0, 0, 0.36)",

  // Inverted obsidian hero card tokens (Apple Card flagship slab; AA/AAA verified on #111214)
  obsidian: "#111214",
  obsidianRaised: "#18191D",
  obsidianRim: "rgba(255, 255, 255, 0.09)",
  obsidianRimTop: "rgba(255, 255, 255, 0.19)",
  obsidianDivider: "rgba(255, 255, 255, 0.11)",
  obsidianTrack: "rgba(255, 255, 255, 0.14)",
  obsidianPillTrack: "rgba(255, 255, 255, 0.11)",
  obsidianInk: "#FFFFFF",
  obsidianInkSecondary: "#D1D1D8",
  /** Cool-slate secondary ink on #111214 (~8.0:1 contrast). */
  obsidianInkMuted: "#A8A8B2",
  obsidianSuccess: "#7AE596",
  obsidianSuccessSoft: "rgba(48, 209, 88, 0.19)",
  obsidianDanger: "#FF8A82",
  obsidianDangerSoft: "rgba(255, 69, 58, 0.22)",
  obsidianTint: "#0A84FF",
  obsidianInfo: "#70B8FF",
  obsidianInfoSoft: "rgba(10, 132, 255, 0.22)",
  obsidianWarning: "#FFD60A",
  obsidianWarningSoft: "rgba(255, 214, 10, 0.2)",

  // Stacked triage card deck edges & inactive trend chart bars
  cardDeckMidBg: "#F9F9FB",
  cardDeckMidBorder: "#DCDCE2",
  cardDeckBackBg: "#EAEAEF",
  cardDeckBackBorder: "#DADAE0",
  cardHairline: "rgba(0, 0, 0, 0.06)",
  chartBarMuted: "#D8D8DF",
  chartBarOverMuted: "#F5B8BC",
} as const;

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

/** Extracts the display currency prefix (e.g. `"$"`, `"£"`, `"€"`) via Intl formatting. */
export function getCurrencySymbol(currencyCode = "AUD", locale = "en-AU"): string {
  try {
    const parts = new Intl.NumberFormat(locale, {
      style: "currency",
      currency: currencyCode,
    }).formatToParts(0);
    return parts.find((p) => p.type === "currency")?.value ?? "$";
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
