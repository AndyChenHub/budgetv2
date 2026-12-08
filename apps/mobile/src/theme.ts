import { Platform } from "react-native";

/**
 * Light-mode soft cream, deep teal, and coral fintech palette.
 * Contrast checked for WCAG AA legibility across hero, cards, and chips.
 */
export const COLORS = {
  // Soft cream canvas & warm crisp surfaces
  bg: "#FBF8F3",
  surface: "#FFFFFF",
  surfaceSubtle: "#F3EFE7",
  surfaceMuted: "#FAF7F2",
  border: "#EAE3D7",
  divider: "#F1ECE3",

  // Deep charcoal-teal typography
  ink: "#122427",
  inkSecondary: "#45585B",
  inkMuted: "#6F7F82",
  inkSubtle: "#9AA6A8",

  // Deep teal primary accent & hero card
  heroBg: "#0D4F52",
  heroSurface: "#146063",
  heroBorder: "#1E7275",
  heroMuted: "#A9CECF",
  heroSub: "#D3E7E7",
  heroPositive: "#7CE8B5",
  heroNegative: "#FFB4A2",

  primary: "#0D4F52",
  primaryBright: "#1F7A7E",
  primarySoft: "#E6F2F2",
  primaryBorder: "#B5D6D6",
  primaryText: "#0A3F42",

  // Coral accent for charts, progress highlights, badges & triage stamps
  coral: "#E86F52",
  coralDark: "#C75136",
  coralSoft: "#FDF0EC",
  coralBorder: "#F5C8BC",
  amber: "#D98A3E",
  amberSoft: "#FCF3E7",

  // Semantic statuses
  danger: "#C43E3E",
  dangerSoft: "#FDECEC",
  warning: "#B2621A",
  warningSoft: "#FDF3E3",
  success: "#177245",
  successSoft: "#E7F5EE",
  info: "#1D5E8C",
  infoSoft: "#E8F2F9",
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

export const RADIUS = {
  xs: 6,
  sm: 10,
  md: 14,
  lg: 18,
  xl: 24,
  pill: 999,
} as const;

export const SHADOWS = {
  card: Platform.select({
    ios: {
      shadowColor: "#122427",
      shadowOpacity: 0.055,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: 4 },
    },
    android: {
      elevation: 2,
    },
    default: {
      shadowColor: "#122427",
      shadowOpacity: 0.055,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 4 },
    },
  }),
  elevated: Platform.select({
    ios: {
      shadowColor: "#0D3A3D",
      shadowOpacity: 0.12,
      shadowRadius: 22,
      shadowOffset: { width: 0, height: 10 },
    },
    android: {
      elevation: 4,
    },
    default: {
      shadowColor: "#0D3A3D",
      shadowOpacity: 0.11,
      shadowRadius: 24,
      shadowOffset: { width: 0, height: 10 },
    },
  }),
  pill: Platform.select({
    ios: {
      shadowColor: "#122427",
      shadowOpacity: 0.06,
      shadowRadius: 6,
      shadowOffset: { width: 0, height: 2 },
    },
    android: {
      elevation: 1,
    },
    default: {
      shadowColor: "#122427",
      shadowOpacity: 0.055,
      shadowRadius: 6,
      shadowOffset: { width: 0, height: 2 },
    },
  }),
} as const;
