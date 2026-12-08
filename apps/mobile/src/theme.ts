import { Platform } from "react-native";

export const COLORS = {
  bg: "#F3F5F8",
  surface: "#FFFFFF",
  surfaceSubtle: "#ECEFF4",
  surfaceMuted: "#F8FAFC",
  border: "#E5E8EF",
  divider: "#EEF1F6",
  ink: "#0F172A",
  inkSecondary: "#475569",
  inkMuted: "#64748B",
  inkSubtle: "#94A3B8",
  heroBg: "#0D1B2A",
  heroSurface: "#16263A",
  heroBorder: "#24374E",
  heroMuted: "#94A3B8",
  heroSub: "#CBD5E1",
  heroPositive: "#4ADE80",
  heroNegative: "#FB7185",
  primary: "#0F766E",
  primaryBright: "#14B8A6",
  primarySoft: "#E6F6F4",
  primaryBorder: "#99DFD6",
  primaryText: "#0B5D56",
  danger: "#C81E3A",
  dangerSoft: "#FDECEF",
  warning: "#B45309",
  warningSoft: "#FEF4DF",
  success: "#15803D",
  successSoft: "#E7F7ED",
  info: "#1D4ED8",
  infoSoft: "#E8F0FE",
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
  xl: 22,
  pill: 999,
} as const;

export const SHADOWS = {
  card: Platform.select({
    ios: {
      shadowColor: "#0F172A",
      shadowOpacity: 0.045,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 3 },
    },
    android: {
      elevation: 1,
    },
    default: {
      shadowColor: "#0F172A",
      shadowOpacity: 0.04,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 2 },
    },
  }),
  elevated: Platform.select({
    ios: {
      shadowColor: "#0D1B2A",
      shadowOpacity: 0.09,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 8 },
    },
    android: {
      elevation: 3,
    },
    default: {
      shadowColor: "#0D1B2A",
      shadowOpacity: 0.08,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 6 },
    },
  }),
  pill: Platform.select({
    ios: {
      shadowColor: "#0F172A",
      shadowOpacity: 0.07,
      shadowRadius: 4,
      shadowOffset: { width: 0, height: 1 },
    },
    android: {
      elevation: 1,
    },
    default: {
      shadowColor: "#0F172A",
      shadowOpacity: 0.06,
      shadowRadius: 4,
      shadowOffset: { width: 0, height: 1 },
    },
  }),
} as const;
