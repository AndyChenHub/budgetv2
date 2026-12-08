---
name: Budget App
description: Quiet native iOS light-mode grouped design system for one-handed Apple Pay launch triage and private-first household monthly budgeting.
colors:
  primary: "#0066D6"
  tint: "#007AFF"
  primary-soft: "#EBF3FF"
  primary-border: "#C2DCFF"
  grouped-canvas: "#F2F2F7"
  elevated-surface: "#FFFFFF"
  surface-tinted: "#FAFAFC"
  surface-muted: "#F6F6F9"
  surface-subtle: "#EEEEF0"
  hairline-divider: "#E5E5EA"
  separator-strong: "#D1D1D6"
  ink-black: "#000000"
  ink-primary: "#1C1C1E"
  ink-secondary: "#48484A"
  ink-muted: "#636366"
  ink-subtle: "#8E8E93"
  danger: "#C41E24"
  danger-mark: "#FF3B30"
  danger-soft: "#FEECEE"
  danger-border: "#F7C5C8"
  warning: "#9A5100"
  warning-soft: "#FFF4E5"
  success: "#1B7A34"
  success-mark: "#30B050"
  success-soft: "#EAF7ED"
  info: "#005EA8"
  info-soft: "#EAF3FB"
  category-groceries: "#1B6E30"
  category-dining: "#9E4F00"
  category-shopping: "#B81845"
  category-shopping-soft: "#FFEBF0"
  category-travel: "#005EC4"
  category-auto: "#423EB5"
  category-auto-soft: "#EFEFFD"
  category-entertainment: "#7C369E"
  category-entertainment-soft: "#F5ECFC"
  category-personal-care: "#066788"
  category-personal-care-soft: "#E8F6FC"
  category-uncategorised: "#545458"
  modal-scrim: "rgba(0, 0, 0, 0.36)"
  tab-bar-ios: "rgba(255, 255, 255, 0.94)"
typography:
  display:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Display\", \"SF Pro Text\", system-ui, sans-serif"
    fontSize: "46px"
    fontWeight: 700
    letterSpacing: "-1.5px"
    fontFeature: "\"tnum\" 1"
  display-summary:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Display\", \"SF Pro Text\", system-ui, sans-serif"
    fontSize: "40px"
    fontWeight: 700
    letterSpacing: "-1.4px"
    fontFeature: "\"tnum\" 1"
  display-balance:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Display\", \"SF Pro Text\", system-ui, sans-serif"
    fontSize: "36px"
    fontWeight: 700
    letterSpacing: "-1.3px"
    fontFeature: "\"tnum\" 1"
  headline:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Display\", \"SF Pro Text\", system-ui, sans-serif"
    fontSize: "30px"
    fontWeight: 700
    letterSpacing: "-0.7px"
  title-merchant:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Display\", \"SF Pro Text\", system-ui, sans-serif"
    fontSize: "21px"
    fontWeight: 600
    lineHeight: "26px"
    letterSpacing: "-0.35px"
  title-section:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Display\", \"SF Pro Text\", system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 700
    letterSpacing: "-0.4px"
  title-card:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Display\", \"SF Pro Text\", system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 600
    letterSpacing: "-0.25px"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Display\", \"SF Pro Text\", system-ui, sans-serif"
    fontSize: "15.5px"
    fontWeight: 500
    letterSpacing: "-0.2px"
  body-secondary:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Display\", \"SF Pro Text\", system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 500
    letterSpacing: "-0.1px"
  body-compact:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Display\", \"SF Pro Text\", system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: "19px"
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Display\", \"SF Pro Text\", system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 600
    fontFeature: "\"tnum\" 1"
  label-micro:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Display\", \"SF Pro Text\", system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 500
    lineHeight: "15px"
    letterSpacing: "0.05px"
rounded:
  xs: "6px"
  sm: "9px"
  md: "12px"
  chip: "14px"
  lg: "16px"
  xl: "20px"
  card: "22px"
  pill: "999px"
spacing:
  xxs: "2px"
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  xxl: "24px"
  xxxl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.elevated-surface}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "12px 18px"
    height: "46px"
  button-primary-triage:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.elevated-surface}"
    typography: "{typography.body}"
    rounded: "{rounded.chip}"
    padding: "14px 20px"
    height: "50px"
  button-destructive-soft:
    backgroundColor: "{colors.danger-soft}"
    textColor: "{colors.danger}"
    typography: "{typography.body-secondary}"
    rounded: "{rounded.md}"
    padding: "12px 16px"
    height: "46px"
  button-circle-dock:
    backgroundColor: "{colors.elevated-surface}"
    textColor: "{colors.ink-muted}"
    rounded: "{rounded.pill}"
    size: "56px"
  button-circle-dock-approve:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.elevated-surface}"
    rounded: "{rounded.pill}"
    size: "56px"
  button-header-icon:
    backgroundColor: "{colors.elevated-surface}"
    textColor: "{colors.primary}"
    rounded: "{rounded.pill}"
    size: "36px"
  button-header-add:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.elevated-surface}"
    rounded: "{rounded.pill}"
    size: "36px"
  chip-category:
    backgroundColor: "{colors.elevated-surface}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.label-micro}"
    rounded: "{rounded.chip}"
    padding: "9px 4px"
    height: "62px"
  chip-category-active:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.elevated-surface}"
    typography: "{typography.label-micro}"
    rounded: "{rounded.chip}"
    padding: "9px 4px"
    height: "62px"
  chip-picker:
    backgroundColor: "{colors.elevated-surface}"
    textColor: "{colors.ink-secondary}"
    typography: "{typography.body-compact}"
    rounded: "{rounded.pill}"
    padding: "10px 13px"
    height: "44px"
  card-hero:
    backgroundColor: "{colors.elevated-surface}"
    textColor: "{colors.ink-black}"
    rounded: "{rounded.card}"
    padding: "14px 18px"
  card-grouped:
    backgroundColor: "{colors.elevated-surface}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.xl}"
    padding: "16px"
  card-goal-dock:
    backgroundColor: "{colors.surface-tinted}"
    textColor: "{colors.ink-primary}"
    padding: "10px 18px"
  input-field:
    backgroundColor: "{colors.elevated-surface}"
    textColor: "{colors.ink-black}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "12px 14px"
    height: "48px"
  pill-month-selector:
    backgroundColor: "{colors.elevated-surface}"
    textColor: "{colors.ink-black}"
    typography: "{typography.body-secondary}"
    rounded: "{rounded.pill}"
    padding: "6px 13px"
    height: "36px"
  segmented-control:
    backgroundColor: "{colors.surface-subtle}"
    textColor: "{colors.ink-muted}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "2px"
  nav-tab-bar:
    backgroundColor: "{colors.tab-bar-ios}"
    textColor: "{colors.ink-muted}"
    typography: "{typography.label-micro}"
    padding: "6px 0 24px 0"
    height: "86px"
  badge-sync:
    backgroundColor: "{colors.surface-subtle}"
    textColor: "{colors.ink-muted}"
    typography: "{typography.label-micro}"
    rounded: "{rounded.pill}"
    padding: "3px 8px"
---

# Design System: Budget App

## Overview

**Creative North Star: "The Quiet Wallet Ledger"**

Budget App executes the native iOS Human Interface Guidelines category standard without irony or ornamental fintech chrome, benchmarked to Apple Wallet and Apple Card (`seed:25a4097e8b201ee7`). Grounded in a cool grouped light canvas (`#F2F2F7`) populated by crisp white inset cards (`#FFFFFF`), whisper-soft offset shadows, and native SF Pro typography, the system prioritizes calm readability and financial trust over branded decoration. It explicitly rejects warm-cream, dark-teal, and coral palettes, neon gradients, promotional hero banners, and multi-field forms on the hot path.

Every session begins with speed under the thumb: when uncategorized Apple Pay taps wait in the signed-in member's inbox, a full-screen sequential triage card deck occupies the entire viewport so the member clears the newest purchase first via one tap or damped horizontal swipe before entering the three-tab monthly workspace (`Home`, `Summary`, `Settings`). Because the app ships as a portrait-only iPhone binary in Light Mode (`userInterfaceStyle: "light"` in `app.json`) built via an unsigned `.ipa` workflow, charts and depth cues are composed from pure React Native views with zero extra native drawing libraries (`react-native-svg` is excluded by constraint).

**Key Characteristics:**
- Native iOS light-mode grouped hierarchy: cool light-gray canvas (`#F2F2F7`) separating elevated pure white cards (`#FFFFFF`) and recessed neutral tracks (`#EEEEF0`, `#F6F6F9`).
- Single interactive accent family in system blue, intentionally split between `#007AFF` (graphic marks and active icons) and `#0066D6` (WCAG AA-compliant text links and filled action controls).
- Restrained semantic category hues confined strictly to circular category icon badges, the monthly donut ring, category progress fills, and multi-segment capacity bars.
- Native SF Pro typography relying on tight negative display tracking, `tabular-nums` alignment across every monetary figure and timestamp, and split whole-dollar/cents sizing on primary balance figures.
- Damped, interruptible gesture physics (`185ms` card fly-out, `210ms` progress rail interpolation) paired with `expo-haptics` confirmation and immediate snapping when iOS Reduce Motion is enabled.

## Colors

An achromatic iOS neutral shell paired with one calibrated system-blue interactive voice and eight high-contrast semantic category hues. Source tokens live in `apps/mobile/src/theme.ts` (`COLORS`, 32 keys covering 28 unique values) and `apps/mobile/src/lib/categories.ts` (`CATEGORY_VISUALS`, 8 fixed uppercase spreadsheet keys adding 12 unique hex values). All non-decorative text pairings meet WCAG 2.1 AA (`>= 4.5:1`).

### Primary
- **Accessible System Blue** (`primary`, `#0066D6` — also exported as `primaryText`): All interactive text links (`Skip`, `Trends`, `Sort`, `All (N)`, `Done`, `Cancel`, `Pull sheets`, `This month`), filled primary CTA buttons, active/suggested triage category chips, active calendar picker tiles, and the circular `+` header button. Achieves `5.42:1` against `#FFFFFF` (and white text on `#0066D6`) and `4.86:1` against both `#F2F2F7` and `#EBF3FF`.
- **iOS System Blue** (`tint`, `#007AFF` — also exported as `primaryBright`): Non-text graphical marks only — active bottom tab icons, triage progress bar fill, incomplete savings goal fill, selected under-budget trend bar, pending-strip indicator dot, calendar icon in `MonthStrip`, and the `58pt` completion checkmark circle. Measures `4.02:1` against `#FFFFFF` (passes WCAG 1.4.11 non-text `>= 3.0:1`, never used for body-sized text).
- **System Blue Wash** (`primary-soft`, `#EBF3FF`): Tinted fill for confirmation toasts, `This month` jump buttons, active profile rows in `Settings`, triage approve gesture stamp, update callout boxes, `TRAVEL` category badge background, and read-only info banners.
- **System Blue Hairline** (`primary-border`, `#C2DCFF`): `1pt` border framing `primary-soft` surfaces (`toastOk`, `todayBtn`, `unsortedRow`, `infoBanner`).

### Neutral
- **iOS Grouped Canvas** (`grouped-canvas`, `#F2F2F7` — `COLORS.bg`, also `app.json` splash background): Root viewport backdrop on every screen, modal drawer backdrop, `RecentTransactionsCard` circular icon wells (`42pt`), and copyable snippet boxes in `Settings`.
- **Pure Card White** (`elevated-surface`, `#FFFFFF` — `COLORS.surface` / `COLORS.white`): Primary card containers, triage front card, resting triage category chips, resting circular dock buttons, active segmented control thumbs, modal dialogs, and text on solid filled buttons.
- **Docked Whisper Gray** (`surface-tinted`, `#FAFAFC` — `COLORS.surfaceTinted`): Subtle stepped background differentiating the docked Savings Goal footer inside the unified `Monthly Spending` module without detaching it into a separate card.
- **Recessed Mist** (`surface-muted`, `#F6F6F9` — `COLORS.surfaceMuted`): Pressed state fill for inset-grouped list rows, calendar picker month tiles, year pills, and modal numeric/text inputs.
- **Segmented Track Gray** (`surface-subtle`, `#EEEEF0` — `COLORS.surfaceSubtle`): Recessed pill/bar tracks (`scopeToggle`, `segmented`, `capacityTrack`, `heroTrack`, `catTrack`, `DonutChart` empty track), secondary pill badges (`legend`, `catCount`, `SyncBadge` neutral/sheet states), modal close circle, and `UNCATEGORISED` badge background.
- **Hairline Mist** (`hairline-divider`, `#E5E5EA` — `COLORS.border` / `COLORS.divider`): Inset horizontal row dividers (`StyleSheet.hairlineWidth`), card internal rule separators, `1pt` input/chip outlines, triage progress track, savings goal track, and neutral `Demo` / `Live` mode pill backgrounds.
- **System Separator Gray** (`separator-strong`, `#D1D1D6` — `COLORS.separator`): Top hairline edge of the bottom tab bar, page-sheet modal header bottom border, unselected under-budget bars in `MonthlyTrendChart`, and skipped-month dashed guide lines.
- **Pure Black Ink** (`ink-black`, `#000000` — `COLORS.ink`): Large titles (`30pt`), hero currency amounts, section/card titles, right-aligned debit amounts, and active segmented labels (`21.00:1` on `#FFFFFF`).
- **Charcoal Label Ink** (`ink-primary`, `#1C1C1E` — `COLORS.inkPrimary`): Transaction merchant titles, category row names, triage merchant heading, docked goal title, metric values, and resting triage chip labels (`17.01:1` on `#FFFFFF`).
- **Graphite Body Ink** (`ink-secondary`, `#48484A` — `COLORS.inkSecondary`): Multi-line descriptive copy in `Settings`, modal field labels, inactive `CategoryPicker` text, active `MonthStrip` chevron arrows, and neutral tag labels (`9.12:1` on `#FFFFFF`).
- **Accessible Slate Ink** (`ink-muted`, `#636366` — `COLORS.inkMuted`): Secondary metadata, row timestamps, inactive tab bar labels/icons, card captions, split `.00` cents, placeholders, and chart axis labels. Achieves `5.99:1` on `#FFFFFF`, `5.37:1` on `#F2F2F7`, and `5.17:1` on `#EEEEF0`.
- **Decorative Chrome Gray** (`ink-subtle`, `#8E8E93` — `COLORS.inkSubtle`): Strictly non-text decorative affordances — row disclosure chevrons, disabled navigation arrows, empty-state receipt icons, and dashed budget reference line (`3.26:1` on `#FFFFFF`).
- **Modal Backdrop Scrim** (`modal-scrim`, `rgba(0, 0, 0, 0.36)` — `COLORS.scrim`): Full-screen overlay behind centered fade dialogs (`MonthStrip` calendar picker, Savings Goal modal, Category Budget Cap modal).
- **iOS Translucent Tab Bar** (`tab-bar-ios`, `rgba(255, 255, 255, 0.94)`): Native iOS bottom tab bar background surface (falls back to solid `#FFFFFF` on non-iOS platforms).

### Semantic Status
- **Accessible Crimson** (`danger`, `#C41E24`): Over-budget numerals, upward month-over-month delta text, error alerts, failed sync text, ignore swipe stamp, destructive Sign Out / Delete labels, and the `Home` tab bar unread badge (`5.90:1` on `#FFFFFF`; `5.18:1` on `#FEECEE`).
- **iOS Signal Red** (`danger-mark`, `#FF3B30`): Non-text graphical warning indicators — over-budget capacity/hero/category bar fills, selected over-budget trend bar, and the `6pt` failed-sync dot in `RecentTransactionsCard` (`3.55:1` on `#FFFFFF`).
- **Crimson Wash** (`danger-soft`, `#FEECEE`) & **Crimson Hairline** (`danger-border`, `#F7C5C8`): Soft container and `1pt` border for error banners, failed-sync cards, upward MoM pill, ignore swipe stamp, and Sign Out button.
- **Accessible Amber** (`warning`, `#9A5100`) & **Amber Wash** (`warning-soft`, `#FFF4E5`): Conflict notices, pull-error callouts, safety-gate warnings, near-cap (`>= 85%`) category progress bar fill in `Summary`, and `Queued` sync badge (`5.44:1` paired).
- **Accessible Credit Green** (`success`, `#1B7A34`) & **Credit Green Wash** (`success-soft`, `#EAF7ED`): Refund/credit currency values (prefixed with `+`), downward month-over-month delta pill, under-budget `Left` stat, completed goal percentage, `Signed in` / `Synced` pills, and verified layout callouts (`5.41:1` on `#FFFFFF`; `4.90:1` paired).
- **Goal Completion Green** (`success-mark`, `#30B050`): Filled progress bar stroke exclusively when a personal monthly Savings Goal reaches `100%` (paired with `success` `#1B7A34` text readout).
- **Accessible Info Blue** (`info`, `#005EA8`) & **Info Blue Wash** (`info-soft`, `#EAF3FB`): Offline mutation queue banner, `Syncing` badge, and informational pull/release notes (`5.91:1` paired).

### Semantic Categories
Mapped 1:1 to the eight canonical uppercase Google Sheets `SUMIF` keys in `apps/mobile/src/lib/categories.ts` (rendered in friendly Title Case in UI copy; fallback unknown category uses `pricetag-outline`, `#0066D6` on `#EBF3FF`).

| Sheet Key | UI Label (`shortLabel`) | Ionicons Glyph | Foreground Token | Soft Background | Paired Contrast |
|---|---|---|---|---|---|
| `GROCERIES` | Groceries (`Groceries`) | `basket-outline` | `category-groceries` (`#1B6E30`) | `success-soft` (`#EAF7ED`) | `5.73:1` |
| `DINING OUT` | Dining Out (`Dining`) | `restaurant-outline` | `category-dining` (`#9E4F00`) | `warning-soft` (`#FFF4E5`) | `5.41:1` |
| `SHOPPING` | Shopping (`Shopping`) | `bag-handle-outline` | `category-shopping` (`#B81845`) | `category-shopping-soft` (`#FFEBF0`) | `5.65:1` |
| `TRAVEL` | Travel (`Travel`) | `airplane-outline` | `category-travel` (`#005EC4`) | `primary-soft` (`#EBF3FF`) | `5.53:1` |
| `AUTO` | Auto (`Auto`) | `car-outline` | `category-auto` (`#423EB5`) | `category-auto-soft` (`#EFEFFD`) | `7.12:1` |
| `ENTERTAINMENT` | Entertainment (`Fun`) | `film-outline` | `category-entertainment` (`#7C369E`) | `category-entertainment-soft` (`#F5ECFC`) | `6.35:1` |
| `PERSONAL CARE` | Personal Care (`Care`) | `sparkles-outline` | `category-personal-care` (`#066788`) | `category-personal-care-soft` (`#E8F6FC`) | `5.76:1` |
| `UNCATEGORISED` | Uncategorised (`Other`) | `ellipsis-horizontal-circle-outline` | `category-uncategorised` (`#545458`) | `surface-subtle` (`#EEEEF0`) | `6.51:1` |

*Note on member avatars:* In Demo Mode (`repository.ts`), the two synthetic member avatars reuse `#1B6E30` (`category-groceries`) and `#0066D6` (`primary`) with white initials.

### Named Rules
**The Dual-Blue Accessibility Rule.** Never set readable text links or filled button backgrounds to `#007AFF` (`4.02:1` on white). Reserve `#007AFF` for non-text icons, progress bars, chart bars, and dots; use `#0066D6` (`5.42:1` on white, `4.86:1` on grouped canvas) for every interactive label and filled blue control.

**The Category Chroma Containment Rule.** Restrict the eight semantic category hues strictly to category icon badges, donut chart arcs, category progress fills, and multi-segment capacity bars. Navigation chrome, screen canvases, and card shells remain achromatic neutral plus single system blue.

**The Non-Text Ink Floor Rule.** `#636366` is the lightest ink permitted for readable copy on `#FFFFFF`, `#F2F2F7`, or `#EEEEF0`. Restrict `#8E8E93` exclusively to decorative chevrons, disabled controls, empty-state icons, and dashed chart reference lines.

## Typography

**Display Font:** Native iOS SF Pro Display (`fontFamily` omitted in React Native `StyleSheet` so iOS resolves the system optical display cut automatically at `>= 20pt`; web fallback `-apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif`).
**Body Font:** Native iOS SF Pro Text (resolved automatically below `20pt`; web fallback `-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif`).
**Label/Mono Font:** SF Pro Text with `fontVariant: ["tabular-nums"]` for aligned currency figures, percentages, dates, and counters. No custom third-party fonts are bundled.

**Character:** Calm, crisp, and instrument-grade. Hierarchy comes from decisive scale jumps (`46pt` / `36pt` currency heroes against `13pt` metadata), tight negative tracking on large figures, and restrained weights (`400`–`700`) rather than uppercase kickers or decorative styling.

### Hierarchy
- **Display — Triage Hero** (`display`, weight `700`, `46pt`, tracking `-1.5pt`, `tabular-nums`): Primary transaction amount on the front triage card (`adjustsFontSizeToFit`, steps down to `38pt` / `-1.1pt` when formatted string exceeds 8 characters).
- **Display — Summary Hero** (`display-summary`, weight `700`, `40pt`, tracking `-1.4pt`, `tabular-nums`): Household or member total spend on the `Summary` tab; fractional `.00` cents render at `24pt`, weight `500`, tracking `-0.4pt`, in `#636366`.
- **Display — Balance Hero** (`display-balance`, weight `700`, `36pt`, tracking `-1.3pt`, `tabular-nums`): `Available Balance` / `Over Monthly Budget` / `Monthly Spend` on `Home`; fractional `.00` cents render at `22pt`, weight `500`, tracking `-0.35pt`, in `#636366`.
- **Headline — Large Title** (`headline`, weight `700`, `30pt`, tracking `-0.7pt`): Top-level navigation title on `Home` (member display name), `Summary`, and `Settings`.
- **Title — Triage Merchant** (`title-merchant`, weight `600`, `21pt`, line-height `26pt`, tracking `-0.35pt`): Centered merchant name inside the launch triage card (max 2 lines); completion state title uses `22pt`, weight `700`, tracking `-0.4pt`.
- **Title — Section** (`title-section`, weight `700`, `20pt`, tracking `-0.4pt`): Triage top bar `Sort (1 of N)` (`tabular-nums`) and Home `Categories` heading. `Recent Transactions` uses `19pt`, weight `700`, tracking `-0.35pt`.
- **Title — Card** (`title-card`, weight `600`, `17pt`, tracking `-0.25pt`): Inset module headers (`Monthly Spending`, modal headers, `Settings` card titles at `16.5pt`, `Summary` / `MonthlyTrendChart` headers at `16pt` weight `700`).
- **Body** (`body`, weight `500`, `15.5pt`, tracking `-0.2pt`): Transaction merchant titles in `RecentTransactionsCard`; right-aligned amounts pair at `15.5pt`, weight `600`, `tabular-nums`. Modal inputs use `16pt` to avoid iOS webview zoom.
- **Body — Secondary** (`body-secondary`, weight `500`, `14pt`, tracking `-0.1pt`): Card labels (`Available Balance`, `Household Spend`), docked savings goal title (`600`), pending-strip prompt, metric values (`600`, `tabular-nums`), and `Home` link actions (`14–14.5pt`).
- **Body — Compact** (`body-compact`, weight `400`, `13pt`, line-height `19pt`): Transaction timestamps (`tabular-nums`), empty-state copy, `Settings` card subtitles, and key-value rows. Triage meta line (`card · timestamp`) uses `13.5pt`.
- **Label** (`label`, weight `600`, `12pt`, `tabular-nums`): Metric captions (`400`), segmented control tabs (`12–13pt`), donut legend (`12–12.5pt`), status banner copy (`12–12.5pt`), and modal helper subtitles.
- **Label — Micro** (`label-micro`, weight `500`, `11pt`, line-height `15pt`, tracking `0.05pt`): Bottom tab bar labels (`11pt` / `500`), triage chip short labels (`11.5pt` / `600`), `Demo` / `Live` / `SyncBadge` pills (`11–11.5pt` / `600`), MoM delta pills (`11.5pt` / `600`), and trend chart axis labels (`11pt`).

### Named Rules
**The Tabular Currency Rule.** Every numeric display — currency amounts, timestamps, percentages, progress fractions, transaction counts, and chart axis ticks — must enable `fontVariant: ["tabular-nums"]` so columns align vertically and triage counters never jitter during rapid sorting.

**The Split-Cents Hierarchy Rule.** Hero monthly totals on `Home` (`36pt` / `22pt`) and `Summary` (`40pt` / `24pt`) split whole dollars from `.xx` cents via `splitFormattedCurrency`, softening cents to weight `500` in `#636366` (or `#C41E24` when over budget) so the eye reads magnitude first. Triage single-purchase amounts stay uniform (`46pt` bold) for instant exact-receipt verification.

## Layout

Designed strictly for **portrait iPhone** (`390×844` design baseline; `app.json` locks `"orientation": "portrait"` and `"supportsTablet": false`). Local web export centers content cleanly inside responsive `maxWidth` containers on `#F2F2F7`.

- **Container Max Widths:**
  - Centered fade modals (`MonthStrip`, Savings Goal, Category Budget): `360pt`
  - Launch Triage Deck (`TriageDeckScreen`): `440pt` (with `18pt` horizontal gutters, `8pt` top, `24pt` bottom padding)
  - `Home` tab header & scroll column: `600pt` (`16pt` horizontal gutters)
  - `Summary` & `Settings` tab headers & scroll columns: `680pt` (`16pt` horizontal gutters)
- **Compact Height Adaptation:** When `windowHeight < 720`, `TriageDeckScreen` compresses `cardStage` height from `356pt` to `284pt`, top margin from `28pt` to `14pt`, and bottom margin from `16pt` to `10pt` so the 4×2 category matrix and `56pt` circular dock stay visible above the bottom safe area without scrolling.
- **Vertical Stack Rhythm:**
  - `Home` scroll content: `gap: 11pt`, `paddingTop: 2pt`, `paddingBottom: 28pt` (`Categories` adds `marginTop: 8pt`; `Recent Transactions` adds `marginTop: 4pt`).
  - `Summary` scroll content: `gap: 12pt` (`SPACING.md`), `paddingTop: 2pt`, `paddingBottom: 36pt`.
  - `Settings` scroll content: `gap: 16pt` (`SPACING.lg`), `paddingTop: 6pt`, `paddingBottom: 44pt`.
  - `TriageDeckScreen`: `justifyContent: "space-between"` pins top header + `4pt` progress rail + card stack upward (`upperGroup`) and anchors the 4×2 chip grid + 3-button circular dock (`gap: 16pt`) cleanly in the bottom thumb zone.
- **Safe Area & Navigation Chrome:** Full `SafeAreaView` on `TriageDeckScreen`; top-only `edges={["top"]}` on tab screens because the bottom tab bar absorbs the home indicator (`paddingBottom: 24pt` on iOS, `8pt` non-iOS). Top headers enforce `minHeight: 48pt` on tabs (`44pt` on `TriageDeckScreen`).
- **Spacing Scale (`SPACING` in `src/theme.ts`):** `xxs` (`2pt`), `xs` (`4pt`), `sm` (`8pt`), `md` (`12pt`), `lg` (`16pt`), `xl` (`20pt`), `xxl` (`24pt`), `xxxl` (`32pt`).

### Named Rules
**The One-Handed Thumb Reach Rule.** Primary sorting interactions (the 4×2 category grid and `56pt` circular ignore/edit/approve dock) live anchored to the lower third of the screen; retrospective controls (`Skip`, `Pull sheets`, `+`) occupy the top bar.

**The 44-Point Touch Floor Rule.** Every interactive control must provide at least a `44×44 pt` hit region — directly via dimensions/minHeight (`62pt` triage chips, `56pt` dock circles, `58pt` recent rows, `56pt` category rows, `44pt` legend rows) or via `hitSlop` around visually compact controls (`36pt` header circles with `hitSlop={4}`, `32pt` month chevrons with `hitSlop={7}`, `36pt` month pill with vertical `hitSlop={5}`, `34pt` `This month` pill with vertical `hitSlop={5}`, `26pt` `You`/`All` toggle buttons with vertical `hitSlop={9}`, `38pt` `Summary` scope segments with vertical `hitSlop={3}`).

## Elevation & Depth

A **hybrid tonal-layering and whisper-shadow system** modeled on iOS inset-grouped surfaces. Primary separation comes from contrasting crisp `#FFFFFF` containers against `#F2F2F7` canvas; soft ambient black shadows (`opacity: 0.05–0.08`) add tactile lift without dark drop halos or hard borders.

### Shadow Vocabulary
Defined in `apps/mobile/src/theme.ts` (`SHADOWS`, black `#000000` shadow color across all tiers):

- **Card (`SHADOWS.card`)** — CSS equivalent `0 2px 12px rgba(0, 0, 0, 0.05)` (iOS: `offset (0, 2)`, `radius 12`, `opacity 0.05`; Android: `elevation 2`; default/web: `offset (0, 3)`, `radius 14`, `opacity 0.05`). Used on all primary cards (`balanceCard`, `overviewModule`, `RecentTransactionsCard`, `catGroupCard`, `heroCard`, `MonthlyTrendChart`, `Settings` cards, pending banners, triage `frontCard`, completion `doneCard`). `frontCard` adds a `hairlineWidth` stroke of `rgba(0, 0, 0, 0.06)` to keep its edge crisp over peeking back cards.
- **Elevated (`SHADOWS.elevated`)** — CSS equivalent `0 6px 20px rgba(0, 0, 0, 0.08)` (iOS & web: `offset (0, 6)`, `radius 20`, `opacity 0.08`; Android: `elevation 4`). Used strictly on centered modal dialogs floating above `modal-scrim` (`MonthStrip` picker, Savings Goal editor, Category Budget Cap dialog).
- **Dock (`SHADOWS.dock`)** — CSS equivalent `0 2px 10px rgba(0, 0, 0, 0.07)` (iOS: `offset (0, 2)`, `radius 10`, `opacity 0.07`; Android: `elevation 2`; web: `opacity 0.065`). Used on the `56pt` circular triage action dock buttons.
- **Pill (`SHADOWS.pill`)** — CSS equivalent `0 1px 3px rgba(0, 0, 0, 0.06)` (iOS: `offset (0, 1)`, `radius 3`, `opacity 0.06`; Android: `elevation 1`; web: `radius 4`). Used on compact floating controls: active segmented thumbs, triage 4×2 category chips, header action circles, `MonthStrip` stepper buttons and selector pill, `Pull sheets` header pill, and active calendar month tiles.

**Deck Stacking Depth (`TriageDeckScreen`):** Up to three pending cards compose the launch stack inside `cardStage` (`356pt` tall; front card insets `bottom: 28pt` to reveal peeking layers). The second card scales horizontally only (`scaleX: 0.935 -> 1`) so its `translateY` (`14pt -> 0`) produces a crisp `14pt` bottom peek, interpolating smoothly with `opacity` (`0.82 -> 1`) as the front card drags across `±0.65 × screenW`. A third card peeks below (`left/right: 22pt`, `top: 26pt`, `bottom: 2pt`) when `pendingItems.length >= 3`.

### Named Rules
**The Whisper Elevation Rule.** Shadow opacity never exceeds `0.08`. Rest state relies on luminance contrast (`#FFFFFF` over `#F2F2F7`) paired with diffuse ambient blur; hard offset shadows are forbidden.

**The Tonal Separation Rule.** Inside an elevated card, differentiate secondary docked zones (like the Savings Goal footer in `#FAFAFC` or segmented tracks in `#EEEEF0`) with a subtle tonal step and a hairline `#E5E5EA` divider instead of nesting shadowed cards inside cards.

## Shapes

Generously rounded, concentric iOS silhouettes anchored to `RADIUS` in `apps/mobile/src/theme.ts`:

- **Corner Radius Scale:**
  - `xs` (`6pt`): Minor micro badges and tight inner frames.
  - `sm` (`9pt`): Compact segmented control outer track (`You` / `All`), active inner segment inside `12pt` tracks (`Summary` scope toggle, goal mode toggle, Expense/Refund toggle), and triage gesture confirmation stamps.
  - `md` (`12pt`): Full-width primary buttons, form inputs, alert/status callout boxes, search bar, calendar month tiles, `Settings` profile rows, and `Summary` segmented track.
  - `chip` (`14pt`, recurring component literal in `TriageDeckScreen`): 4×2 category triage chips and completion card primary button.
  - `lg` (`16pt`): Compact single-row cards (`pendingStrip`, `failedCard`, `demoSwipeBtn`, grouped `TransactionRow` top/bottom ends, read-only detail card).
  - `xl` (`20pt`): Standard inset-grouped containers (`overviewModule`, `RecentTransactionsCard`, `catGroupCard`, `MonthlyTrendChart`, `Summary` sections, `Settings` cards, centered modal dialogs).
  - `card` (`22pt`): Hero display cards (`TriageDeckScreen` stacked cards & completion card, `Home` Balance card, `Summary` Hero spend card).
  - `pill` (`999pt`): Pills, capsules, tags, `CategoryPicker` radio chips, `MonthStrip` trigger, progress bar ends, and circles.
- **Concentric Nesting:** Inner rounded segments subtract their container padding (`scopeToggle`: `9pt` outer - `2pt` padding = `7pt` inner thumb; `segmented` / `goalModeRow`: `12pt` outer - `3pt` padding = `9pt` inner thumb).
- **Circular Badges:** Always exact half-dimension radii (`58pt/29pt` done badge, `56pt/28pt` dock & detail icon, `52pt/26pt` triage icon, `42pt/21pt` Recent Transactions icon well, `38pt/19pt` drawer row icon, `36pt/18pt` header & category icons, `34pt/17pt` member avatars, `32pt/16pt` stepper arrows).
- **Inset Hairline Dividers:** `StyleSheet.hairlineWidth` `#E5E5EA` rules align with row text, clearing circular icons (`marginLeft: 70pt` in `RecentTransactionsCard` = `15pt` pad + `42pt` icon + `13pt` gap; `marginLeft: 63pt` in Home `Categories` = `15pt` pad + `36pt` icon + `12pt` gap).
- **Bars & Capsules:** Progress tracks use exact half-height radii (`4pt/2pt` category bars, `6pt/3pt` savings goal & Summary category bars, `7pt/3.5pt` balance capacity & hero bars, `9pt/4.5pt` Summary mix bar). `MonthlyTrendChart` vertical bars use asymmetric rounding (`7pt` top corners, `3pt` bottom corners).

## Components

Tactile, crisp, and restrained — every control exposes clear pressed feedback (opacity dip, subtle tint fill, or gentle `0.95` press scale on dock circles) and semantic accessibility roles/labels. Icons come exclusively from `@expo/vector-icons` (`Ionicons`).

### Buttons
- **Shape:** Gently rounded (`12pt` standard, `14pt` triage completion CTA) or full circles/pills (`999pt`).
- **Primary (`button-primary` / `button-primary-triage`):** Solid `#0066D6` background, `#FFFFFF` label (`15–16pt`, weight `600–700`), `minHeight: 46pt` (`Settings`), `50pt` (`TriageDeckScreen` `Open Home`), or `52pt` (`TransactionEditorModal` save; switches to `#1B7A34` for refunds). Disabled lowers opacity to `0.6–0.65`.
- **Circular Action Dock (`button-circle-dock` / `button-circle-dock-approve`):** `56×56pt` circles spaced `20pt` apart with `SHADOWS.dock`. Ignore (`close`, `23pt`) and Edit (`create-outline`, `21pt`) rest on `#FFFFFF` with `#636366` icons; Approve (`checkmark`, `25pt`, swaps to white `ActivityIndicator` while busy) fills `#0066D6`. Pressing scales to `0.95` (white fills shift to `#EEEEF0`; blue drops to `opacity: 0.88`).
- **Circular Header Buttons (`button-header-icon` / `button-header-add`):** `36×36pt` circles (`hitSlop={4}` for `44pt` target) with `SHADOWS.pill`. Cloud pull is `#FFFFFF` with `#0066D6` icon; Quick Add (`+`) is `#0066D6` with `#FFFFFF` icon.
- **Soft Destructive (`button-destructive-soft`):** `#FEECEE` fill, `#C41E24` icon and `14pt` bold label, `12pt` radius, `minHeight: 46pt` (`Sign Out` in `Settings`).
- **Header & Inline Text Links:** `Skip` / `Done` (`16pt`, weight `500–600`, `#0066D6`), `Trends` / `Sort` / `All (N)` (`14–14.5pt`, `#0066D6`), `View All` (`14.5pt`, `#636366`). Pressed opacity `0.55–0.72`.

### Chips
- **Triage Category Chip (`chip-category` / `chip-category-active`):** Arranged in an explicit symmetric 4×2 grid (`gap: 8pt`). Each chip has `minHeight: 62pt`, `14pt` radius, `padding: 9pt 4pt`, `gap: 5pt`, `SHADOWS.pill`, stacked `17pt` `Ionicons` icon over `11.5pt` weight `600` `shortLabel`. Resting: `#FFFFFF` fill, category-colored icon, `#1C1C1E` text (pressed: `#EEEEF0`). Suggested/Active: `#0066D6` fill, `#FFFFFF` icon and text (pressed: `opacity: 0.88`).
- **Form Radio Chip (`chip-picker`, `CategoryPicker`):** Horizontal wrapping `radiogroup`, pill radius (`999pt`), `minHeight: 44pt`, `padding: 10pt 13pt`, `1pt` `#E5E5EA` border on `#FFFFFF`. Active state applies the category's `color` border/icon/label (`weight: 700`) over its paired soft `bg`.
- **Sync Status Badge (`badge-sync`, `SyncBadge`):** Pill (`padding: 3pt 8pt`, `gap: 5pt`) pairing a `5pt` circle dot with `11pt` weight `600` text: `Synced` (`#1B7A34`/`#EAF7ED`), `Queued` (`#9A5100`/`#FFF4E5`), `Syncing` (`#005EA8`/`#EAF3FB`), `Retry sync` (pressable, `#C41E24`/`#FEECEE`), `Pending` (`#636366`/`#EEEEF0`), `Sheet` (`#48484A`/`#EEEEF0` with `#0066D6` dot).
- **MoM Delta & Mode Pills:** Month-over-month trend pills (`padding: 4pt 9pt`, `999pt` radius, `12pt` trend icon + `11.5pt` `tabular-nums` label) map down → green wash, up → red wash, flat → `#EEEEF0`. `Demo`/`Live` pills use `#E5E5EA` with `#48484A` text (`11–11.5pt`, `600`).

### Cards / Containers
- **Compact Balance Card (`Home`, `card-hero`):** `#FFFFFF`, `22pt` radius, `padding: 14pt 18pt`, `SHADOWS.card`, `gap: 6pt`. Top row pairs `Available Balance` (or `Over Monthly Budget` / `Monthly Spend`) left with the compact `You` / `All` segmented toggle right (`#EEEEF0` track, `9pt` radius, `2pt` pad, `7pt` white active thumb). Middle row displays split-cents `36pt`/`22pt` balance (`#C41E24` when over) alongside optional MoM delta pill. Below sits the `7pt` multi-segment spending capacity bar (`#EEEEF0` track, proportional `flexGrow` category-colored segments separated by `1.5pt` gaps, turning `#FF3B30` when over budget). Bottom 3-column metrics strip separated by a hairline `#E5E5EA` top border shows `Budget`, `Spent`, and right-aligned `Sheet` tab label (`{Mmm}{YY} {code}`).
- **Summary Hero Card (`Summary`, `card-hero`):** `#FFFFFF`, `22pt` radius, `padding: 20pt`, `SHADOWS.card`. Displays `Household Spend` (or `{Name}'s Spend`) + MoM pill, `40pt`/`24pt` split-cents total, subtitle with count/refunds/pending summary, `7pt` single-color progress fill (`#007AFF`, or `#FF3B30` over cap), and a 3-column stat bar (`Budget` | `Used` | `Left`/`Over`) divided by `28pt`-tall hairline vertical rules.
- **Unified Monthly Spending Donut + Docked Savings Goal (`Home`):** Single `20pt`-radius white `overviewModule` (`overflow: "hidden"`, `SHADOWS.card`). Upper section (`padding: 13pt 18pt 11pt`) pairs `Monthly Spending` + transaction count and a `Trends >` link above a horizontal row: `104pt` `DonutChart` (`14pt` stroke) left + up to 3 tap-to-inspect top category legend rows right (`minHeight: 44pt`, `8pt` dot, label, `%`, compact amount) plus `+{n} more categories` note. Lower docked `Pressable` footer (`card-goal-dock`, `#FAFAFC`, hairline `#E5E5EA` top border, `padding: 10pt 18pt`) holds goal name, percentage (`#0066D6`, or `#1B7A34` at 100%) + chevron, `6pt` capsule bar (`#E5E5EA` track, `#007AFF` or `#30B050` fill), and `saved` vs `left of target` footer row.
- **Inset-Grouped `Categories` List (`Home`):** External section header (`20pt` bold `Categories` left, `All (N)` link right) above a `20pt`-radius white container (`SHADOWS.card`). Rows (`minHeight: 56pt`, `padding: 11pt 15pt`, `gap: 12pt`) hold a `36pt` soft-tinted circular icon, category name + count pill over a `4pt` bar (turns `#FF3B30` at `>= 85%` or over budget), right-aligned exact amount + `of $cap` or `%`, and `#8E8E93` disclosure chevron. Separated by `63pt` inset hairline dividers.
- **Summary `Category Breakdown` & `Household Split`:** `20pt`-radius white sections (`padding: 16pt`). `Category Breakdown` opens with a `9pt` full-width multi-segment mix bar (`gap: 2pt`) followed by tap-to-edit rows (`36pt` icon, `6pt` budget progress bar turning `#9A5100` at `>= 85%` and `#C41E24` over budget, `% of cap` & `left`/`Over` footer). `Household Split` shows `34pt` member initial avatars with member-colored progress tracks.

### Inputs / Fields
- **Standard Modal Field (`input-field`):** `12pt` radius, `1pt` `#E5E5EA` border, `#FFFFFF` (`TransactionEditorModal`, `minHeight: 48pt`, `padding: 12pt 14pt`) or `#F6F6F9` (centered modals, `minHeight: 44pt`, `padding: 11pt 12pt`), `16pt` `#000000` text, `#636366` placeholder.
- **Hero Amount Input (`TransactionEditorModal`):** `minHeight: 62pt`, `#FFFFFF`, `1pt` `#E5E5EA` border, `12pt` radius, `$` (or `+$` green) prefix (`28pt` bold) alongside `32pt` `tabular-nums` input (`#1B7A34` in refund mode).
- **Drawer Search Bar (`Home`):** Recessed `#EEEEF0` container, `12pt` radius, `minHeight: 40pt`, `16pt` `search-outline` glyph, `16pt` input, conditional `close-circle` clear button.

### Navigation
- **Bottom Tab Bar (`nav-tab-bar`):** 3 tabs (`Home`, `Summary`, `Settings`) with `headerShown: false`. Background `rgba(255, 255, 255, 0.94)` on iOS (`#FFFFFF` non-iOS), top hairline border `#D1D1D6`, height `86pt` on iOS (`68pt` non-iOS), `paddingTop: 6pt`, `paddingBottom: 24pt` iOS (`8pt` non-iOS). Inactive icons/labels use `#636366`; active labels use `#0066D6` (`primary`) and active icons use `#007AFF` (`tint`). Icon glyph pairs switch from outline to filled (`wallet-outline`/`wallet` `23pt`, `stats-chart-outline`/`stats-chart` `22pt`, `settings-outline`/`settings` `22pt`). `Home` shows a circular `#C41E24` badge (`minWidth: 18pt`, `height: 18pt`, `11pt` bold white) whenever `myUnsortedCount > 0`.
- **Large Title Screen Headers:** `minHeight: 48pt`, `30pt` bold `#000000` title left (plus optional `#E5E5EA` `Demo`/`Live` pill), trailing action buttons right (`Home`: cloud pull + blue `+`; `Summary`: `Pull sheets` white pill; `Settings`: mode pill).
- **Modal Presentations:** Full drill-down list (`All Transactions` / category drawer) and `TransactionEditorModal` use native `animationType="slide"` with `presentationStyle="pageSheet"`. Compact pickers/editors (`MonthStrip`, Savings Goal, Category Budget Cap) use transparent `animationType="fade"` over `rgba(0, 0, 0, 0.36)`.

### Launch Triage Deck (`TriageDeckScreen`)
Full-screen launch gate rendered in `src/app/_layout.tsx` whenever the signed-in member has pending `inbox` transactions (or cleared items in the current session), sorted newest-first.

- **Anatomy:**
  1. Top bar (`minHeight: 44pt`): `Sort (X of N)` (`20pt` bold `tabular-nums`) + optional `Demo` tag left; `Skip` button (`16pt` medium `#0066D6`) right.
  2. Slim `4pt` horizontal progress rail (`#E5E5EA` track, `#007AFF` animated fill, `accessibilityRole="progressbar"`).
  3. Stacked `cardStage` (`356pt` tall; `284pt` when `windowHeight < 720`): up to 3 stacked `22pt`-radius cards. Front card centers a `52pt` soft-tinted category badge (`24pt` icon), `46pt` bold tabular amount (`+` green on refunds), `21pt` semibold merchant title, and `13.5pt` `card · timestamp` meta line (`· Refund` suffix on credits). Dragging or approving reveals top-corner tilted confirmation stamps (`stampApprove` top-left `#0066D6`/`#EBF3FF`; `stampIgnore` top-right `#C41E24`/`#FEECEE`, `1.5pt` border, `9pt` radius).
  4. Bottom thumb cluster (`gap: 16pt`): optional inline error alert, symmetric 4×2 grid of `62pt` category chips (`suggestedCategory` highlighted solid `#0066D6`), and centered 3-button `56pt` circular dock (`✕`, `✎`, blue `✓`).
  5. Completion state (`All sorted` / `All caught up`): `100%` progress rail, white `22pt`-radius card with `58pt` `#007AFF` checkmark circle, session count/total summary, full-width `50pt` `Open Home` CTA (`#0066D6`), and Demo-only `Simulate another tap` secondary link.
- **Gesture, Motion & Haptic Timings:**
  - Drag activation: `|dx| > 10pt && |dx| > |dy|`; vertical movement damped `dy * 0.2`.
  - Release threshold: `SWIPE_THRESHOLD = 88pt` (right approves suggested category; left dismisses/ignores).
  - Rotation: `pan.x` across `[-screenW, 0, screenW]` interpolates `[-11deg, 0deg, 11deg]`.
  - Stamp fade: opacity `0 -> 1` across `24pt -> 88pt` drag distance (`1` immediately on chip/dock press).
  - Fly-out exit: `FLY_OUT_MS = 185ms`, `Easing.out(Easing.cubic)` to `x = ±1.25 × screenW, y = 18pt` (`useNativeDriver: false`).
  - Snap-back spring: release under threshold `friction: 7, tension: 76`; async error rebound `friction: 8, tension: 80`; gesture terminate `friction: 7`.
  - Next-card lift: across `±0.65 × screenW`, `scaleX: 0.935 -> 1`, `translateY: 14pt -> 0`, `opacity: 0.82 -> 1`.
  - Progress rail update: `210ms`, `Easing.out(Easing.cubic)`.
  - Haptics: `NotificationFeedbackType.Success` on approve/pull-sync; `ImpactFeedbackStyle.Light` on dismiss/simulate.
  - **Reduce Motion (`AccessibilityInfo.isReduceMotionEnabled` + `reduceMotionChanged`):** Skips the `185ms` fly-out delay, pins card `rotate` to `0deg`, snaps `pan` directly to `{ x: 0, y: 0 }` on cancel/error, and snaps `progressAnim` immediately without cubic timing.

### Recent Transactions (`RecentTransactionsCard`)
Matches the binding layout reference: external header (`19pt` bold `Recent Transactions` left, `View All` `#636366` link right, `minHeight: 44pt`) above a `20pt`-radius white card (`SHADOWS.card`, default `maxItems = 5`, strictly scoped to `activeMember`). Each row (`minHeight: 58pt`, `padding: 10pt 15pt`, `gap: 13pt`) lays out a `42pt` circular `#F2F2F7` icon well (`20pt` category-colored icon, or `#C41E24` when sync failed), merchant (`15.5pt` weight `500` `#1C1C1E`) stacked over timestamp (`13pt` `#636366` `tabular-nums`, preceded by a `6pt` `#FF3B30` dot if sync failed; omits fabricated midnight timestamps on date-only sheet imports), and right-aligned signed currency amount (`-` black debit / `+` `#1B7A34` credit, `15.5pt` weight `600` `tabular-nums`). Separated by `70pt` left-inset hairline `#E5E5EA` dividers.

### Month & Year Selector (`MonthStrip`)
Compact single-line stepper spanning every month continuously from earliest available transaction data through the current month: `32pt` circular prev/next chevron buttons (`hitSlop={7}`, disabled `opacity: 0.38`), `36pt` white pill trigger (`calendar-outline` in `#007AFF`, `13.5pt` semibold tabular month label, `chevron-down`), and trailing `This month` soft-blue pill (`34pt`, shown off current month) or `{N} mo` muted caption. Tapping the pill opens a centered `360pt`-max fade modal with horizontal year pill tabs (`minHeight: 36pt`, active `#0066D6`), an explicit 3×4 grid of `48pt` month tiles (`5pt` `#007AFF` / white data indicator dot), range caption, legend, and `This Month` / `Done` (`minHeight: 44pt`) footer actions.

### Monthly Trend Chart (`MonthlyTrendChart`)
Pure React Native vertical bar chart rendered inside a `20pt`-radius white card (`padding: 16pt`, `SHADOWS.card`) comparing up to 12 historical months with data. Bar plotting area is `128pt` tall (plus `20pt` compact value label stack). A horizontal dashed `#8E8E93` cap line (`opacity: 0.7`) appears whenever `budgetCents > 0 && maxActual >= 0.45 * budgetCents`. Non-contiguous empty gaps insert a `24pt` dashed vertical separator labeled `{n}m`. Automatically enables horizontal scrolling with `52pt` fixed columns when `points.length > 6` (otherwise flex-fits). Bar widths expand from `68%` (`18–34pt`) resting to `76%` (`max 38pt`) when selected; active fill uses `#007AFF` (or `#FF3B30` over cap), resting under-budget bars use `#D1D1D6`. Tapping any column selects that month across `Summary`.

### Pure RN Donut Chart (`DonutChart`)
Zero-dependency multi-segment ring built from antialiased half-plane clipped circular border layers (`gapDeg: 2.2`, empty track `#EEEEF0`, center cutout `#FFFFFF`). Instantiated at `104pt` diameter / `14pt` stroke on `Home` (component defaults: `118pt` / `17pt`). Displays centered compact tabular spend (`16pt` bold, steps down to `13pt` when `> 6` chars) stacked over a `11pt` `#636366` `spent` label.

## Do's and Don'ts

### Do:
- **Do** route interactive text links and filled blue surfaces through `#0066D6` (`COLORS.primary` / `COLORS.primaryText`) and reserve `#007AFF` (`COLORS.tint`) strictly for non-text icons, dots, progress bars, and active chart marks.
- **Do** enable `fontVariant: ["tabular-nums"]` on every monetary amount, percentage, timestamp, count, and axis tick.
- **Do** express money strictly with signed integer minor units (`amount_cents`) and color-independent signs (`-` on debits in `Recent Transactions`, `+` on refunds paired with `#1B7A34` green).
- **Do** maintain at least a `44×44 pt` hit region on every interactive control using `minHeight` or `hitSlop`, and pair all controls with explicit `accessibilityRole` and `accessibilityLabel`.
- **Do** honor `AccessibilityInfo.isReduceMotionEnabled()` and `reduceMotionChanged` on every animated gesture or progress transition by snapping positions immediately and disabling card rotation.
- **Do** use pure React Native views and `Ionicons` glyphs so the unsigned iOS `.ipa` workflow remains free of extra CocoaPods native dependencies such as `react-native-svg`.
- **Do** map every transaction category to one of the exact 8 canonical uppercase Google Sheets keys while displaying friendly Title Case labels in the interface.
- **Do** isolate personal transactions (`inbox` and `logged` rows, including `All`-scope drill-downs) strictly to the signed-in member, reserving cross-member aggregation for totals and `Summary`.

### Don't:
- **Don't** introduce warm-cream, dark-teal, coral, or neon-gradient surfaces into this native iOS grouped light-mode palette (`#F2F2F7` canvas, `#FFFFFF` cards, single system blue).
- **Don't** place `#007AFF` (`4.02:1`) or `#8E8E93` (`3.26:1`) on body text, links, or secondary captions against white or light-gray surfaces.
- **Don't** nest shadowed cards inside other shadowed cards; use tonal steps (`#FAFAFC`, `#EEEEF0`) and `StyleSheet.hairlineWidth` `#E5E5EA` dividers instead.
- **Don't** bleed semantic category hues onto navigation bars, primary action buttons, or screen backgrounds outside badges, donut arcs, and spending progress bars.
- **Don't** invent uppercase kicker/eyebrow labels above section titles, hard offset shadows, or raw emoji icons in place of `Ionicons`.
- **Don't** hardcode raw hex literals inside component stylesheets when an equivalent token exists in `apps/mobile/src/theme.ts` or `apps/mobile/src/lib/categories.ts`.
- **Don't** fabricate midnight timestamps (`00:00`) on date-only Google Sheets imported rows (`sheet_import`), and never unlock read-only imported rows for editing.
- **Don't** allow nested interactive `<Pressable>`/`<button>` controls (keep action siblings like failed-sync `SyncBadge` retries beside the row button).
