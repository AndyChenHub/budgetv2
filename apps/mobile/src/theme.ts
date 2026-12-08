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
} as const;

export const SPACING = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

export const RADIUS = {
  xs: 6,
  sm: 9,
  md: 12,
  lg: 16,
  xl: 20,
  card: 22,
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
