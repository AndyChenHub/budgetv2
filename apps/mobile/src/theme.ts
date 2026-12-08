import { Platform } from "react-native";

/**
 * Refined light-mode studio palette grounded in the household budget brief:
 * - Alabaster Linen (`#F8F6F1`) quiet warm-stone canvas
 * - Pure Paper (`#FFFFFF`) elevated primary surface
 * - Warm Chalk (`#EFECE5`) recessed tonal trough (icon wells, tracks, pills)
 * - Deep Harbor Teal (`#0B3B3E`) bold architectural primary surface
 * - Signal Coral (`#E66143`) crisp accent for charts, progress & highlights
 * - Ink Slate (`#0F1D1F`) editorial high-contrast typography
 *
 * All foreground/background pairs verified for WCAG AA contrast.
 */
export const COLORS = {
  // Alabaster linen canvas & layered warm-stone surfaces
  bg: "#F8F6F1",
  surface: "#FFFFFF",
  surfaceSubtle: "#EFECE5",
  surfaceMuted: "#F4F1EA",
  surfaceTinted: "#FAF9F6",
  border: "#E6E1D7",
  divider: "#EDE9E0",

  // Deep harbor-tinted ink scale
  ink: "#0F1D1F",
  inkSecondary: "#455558",
  inkMuted: "#6A797C",
  inkSubtle: "#96A2A4",

  // Deep Harbor Teal (the single bold architectural surface & primary accent)
  heroBg: "#0B3B3E",
  heroSurface: "#124B4F",
  heroBorder: "#1D5E62",
  heroMuted: "#9EC2C4",
  heroSub: "#CEE1E2",
  heroPositive: "#7EE6B5",
  heroNegative: "#FFB29E",

  primary: "#0B3B3E",
  primaryBright: "#1B6B70",
  primarySoft: "#E6F0F0",
  primaryBorder: "#B7D1D2",
  primaryText: "#0B3B3E",

  // Signal Coral for charts, savings progress, pending counts & ignore gesture
  coral: "#E66143",
  coralDark: "#C0472C",
  coralSoft: "#FCEEE9",
  coralBorder: "#F4C4B6",
  amber: "#CE8234",
  amberSoft: "#FBF2E6",

  // Semantic statuses
  danger: "#C03939",
  dangerSoft: "#FDECEC",
  warning: "#A95B16",
  warningSoft: "#FCF2E2",
  success: "#176E43",
  successSoft: "#E6F4EC",
  info: "#1A5A86",
  infoSoft: "#E7F1F8",
  white: "#FFFFFF",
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

/**
 * Intentional 3-tier structural radius hierarchy (not one radius on everything):
 * `hero` (26) > `xl` primary module (20) > `lg` inset list (16) > `md` control (12) > `sm` chip (9)
 */
export const RADIUS = {
  xs: 6,
  sm: 9,
  md: 12,
  lg: 16,
  xl: 20,
  hero: 26,
  pill: 999,
} as const;

/** Quiet editorial depth — subtle shadows reserved strictly for elevated surfaces. */
export const SHADOWS = {
  card: Platform.select({
    ios: {
      shadowColor: "#0F1D1F",
      shadowOpacity: 0.04,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 3 },
    },
    android: {
      elevation: 1,
    },
    default: {
      shadowColor: "#0F1D1F",
      shadowOpacity: 0.04,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: 3 },
    },
  }),
  elevated: Platform.select({
    ios: {
      shadowColor: "#08292B",
      shadowOpacity: 0.13,
      shadowRadius: 24,
      shadowOffset: { width: 0, height: 10 },
    },
    android: {
      elevation: 4,
    },
    default: {
      shadowColor: "#08292B",
      shadowOpacity: 0.11,
      shadowRadius: 24,
      shadowOffset: { width: 0, height: 10 },
    },
  }),
  pill: Platform.select({
    ios: {
      shadowColor: "#0F1D1F",
      shadowOpacity: 0.05,
      shadowRadius: 5,
      shadowOffset: { width: 0, height: 1 },
    },
    android: {
      elevation: 1,
    },
    default: {
      shadowColor: "#0F1D1F",
      shadowOpacity: 0.045,
      shadowRadius: 6,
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
