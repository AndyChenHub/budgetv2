/**
 * Pure runtime-agnostic color and member-accent tokens (zero `react-native`
 * imports so domain modules under `src/lib/` remain Node/Vitest-safe).
 * Re-exported verbatim from `src/theme.ts`.
 *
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
  tabBarIos: "rgba(255, 255, 255, 0.94)",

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
  /** In-progress / submitting primary button fill (>= 7.8:1 with white text at opacity 1). */
  primaryBusy: "#004FA6",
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
  /** In-progress / submitting success button fill (>= 8.0:1 with white text at opacity 1). */
  successBusy: "#135D28",
  /** Verified green completion/status mark (>= 4.5:1 on `#FFFFFF`). */
  successMark: "#1F883D",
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

  // Stacked triage card deck edges & inactive trend chart bars (>= 3.0:1 SC 1.4.11 on #FFFFFF)
  cardDeckMidBg: "#F9F9FB",
  cardDeckMidBorder: "#DCDCE2",
  cardDeckBackBg: "#EAEAEF",
  cardDeckBackBorder: "#DADAE0",
  cardHairline: "rgba(0, 0, 0, 0.06)",
  chartBarMuted: "#8E939E",
  chartBarOverMuted: "#D96262",
  scrollEdgeLight: "rgba(238, 238, 240, 0.9)",
  scrollEdgeObsidian: "rgba(24, 25, 29, 0.88)",
} as const;

export interface MemberAccentPalette {
  /** Accessible saturated accent for light surfaces (`#FFFFFF` / `#F2F2F7` / `softBg`, >= 4.5:1). */
  color: string;
  /** High-contrast accent lifted for `#111214` Obsidian cards (>= 4.5:1 on obsidian). Use `.color` on white charts. */
  vivid: string;
  /** Explicit foreground/indicator accent for `#111214` Obsidian hero surfaces (>= 4.5:1 on obsidian). */
  obsidianColor: string;
  /** High-contrast text color on `#111214` Obsidian cards and `darkBg` pills. */
  darkText: string;
  /** Soft fill for subtle member pills on `#111214` Obsidian cards. */
  darkBg: string;
  /** Subtle border for member pills on `#111214` Obsidian cards. */
  darkBorder: string;
  /** Muted bar tint for unselected trend chart columns (>= 3.0:1 on `#FFFFFF`). */
  muted: string;
  /** Soft tint background on light surfaces. */
  softBg: string;
}

/**
 * Shared `Together` household bucket palette anchored to Graphite Slate
 * (deliberately off indigo so it never collides with the `AUTO` category `#3F38C7`).
 */
export const TOGETHER_ACCENT: MemberAccentPalette = {
  color: "#2C3545",
  vivid: "#94A3B8",
  obsidianColor: "#B8C4D6",
  darkText: "#B8C4D6",
  darkBg: "rgba(184, 196, 214, 0.16)",
  darkBorder: "rgba(184, 196, 214, 0.36)",
  muted: "#7F8A9C",
  softBg: "#ECEFF4",
};

export const ANNIE_ACCENT: MemberAccentPalette = {
  color: COLORS.primary,
  vivid: COLORS.obsidianTint,
  obsidianColor: COLORS.obsidianTint,
  darkText: "#66B2FF",
  darkBg: "rgba(10, 132, 255, 0.17)",
  darkBorder: "rgba(10, 132, 255, 0.36)",
  muted: "#4F92E4",
  softBg: COLORS.primarySoft,
};

export const ANDREW_ACCENT: MemberAccentPalette = {
  color: COLORS.success,
  vivid: "#30D158",
  obsidianColor: "#30D158",
  darkText: COLORS.obsidianSuccess,
  darkBg: "rgba(48, 209, 88, 0.17)",
  darkBorder: "rgba(48, 209, 88, 0.36)",
  muted: "#43A05B",
  softBg: COLORS.successSoft,
};

/** Neutral accessible fallback palette when a member record is unavailable or unnamed. */
export const FALLBACK_MEMBER_ACCENT: MemberAccentPalette = {
  color: "#475569",
  vivid: "#9CA3AF",
  obsidianColor: "#9CA3AF",
  darkText: COLORS.obsidianInkSecondary,
  darkBg: "rgba(255, 255, 255, 0.10)",
  darkBorder: "rgba(255, 255, 255, 0.18)",
  muted: "#888D98",
  softBg: COLORS.surfaceSubtle,
};

/**
 * Deterministic WCAG-verified accents for additional household members (3rd–10th)
 * without a saved `avatarColor`, avoiding Annie blue, Andrew green, and Together slate.
 */
export const EXTRA_MEMBER_ACCENTS: ReadonlyArray<MemberAccentPalette> = [
  {
    color: "#0B6E75",
    vivid: "#2CC4CF",
    obsidianColor: "#2CC4CF",
    darkText: "#6FE2EA",
    darkBg: "rgba(44, 196, 207, 0.17)",
    darkBorder: "rgba(44, 196, 207, 0.36)",
    muted: "#499EA4",
    softBg: "#E4F6F7",
  },
  {
    color: "#7928CA",
    vivid: "#B56CF5",
    obsidianColor: "#B56CF5",
    darkText: "#CFA0FA",
    darkBg: "rgba(181, 108, 245, 0.17)",
    darkBorder: "rgba(181, 108, 245, 0.36)",
    muted: "#A16AD9",
    softBg: "#F4EAFC",
  },
  {
    color: "#8F6200",
    vivid: "#EAB308",
    obsidianColor: "#EAB308",
    darkText: "#F5CF4E",
    darkBg: "rgba(234, 179, 8, 0.17)",
    darkBorder: "rgba(234, 179, 8, 0.36)",
    muted: "#B18824",
    softBg: "#FCF5DC",
  },
  {
    color: "#C2185B",
    vivid: "#F4629B",
    obsidianColor: "#F4629B",
    darkText: "#F994BC",
    darkBg: "rgba(244, 98, 155, 0.17)",
    darkBorder: "rgba(244, 98, 155, 0.36)",
    muted: "#DA6090",
    softBg: "#FDE8F1",
  },
  {
    color: "#C23B22",
    vivid: "#F47158",
    obsidianColor: "#F47158",
    darkText: "#F89B89",
    darkBg: "rgba(244, 113, 88, 0.17)",
    darkBorder: "rgba(244, 113, 88, 0.36)",
    muted: "#DC6E5A",
    softBg: "#FDECE8",
  },
  {
    color: "#0F6248",
    vivid: "#2EB88B",
    obsidianColor: "#2EB88B",
    darkText: "#6ED8B6",
    darkBg: "rgba(46, 184, 139, 0.17)",
    darkBorder: "rgba(46, 184, 139, 0.36)",
    muted: "#459B7F",
    softBg: "#E4F5EF",
  },
  {
    color: "#6E4123",
    vivid: "#B9815A",
    obsidianColor: "#B9815A",
    darkText: "#D4A889",
    darkBg: "rgba(185, 129, 90, 0.17)",
    darkBorder: "rgba(185, 129, 90, 0.36)",
    muted: "#9E7356",
    softBg: "#F4ECE6",
  },
  {
    color: "#0369A1",
    vivid: "#38BDF8",
    obsidianColor: "#38BDF8",
    darkText: "#7DD3FC",
    darkBg: "rgba(56, 189, 248, 0.17)",
    darkBorder: "rgba(56, 189, 248, 0.36)",
    muted: "#489CC9",
    softBg: "#E6F4FD",
  },
];
