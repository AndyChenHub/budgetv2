---
version: 1
slug: "src-components-triagedeckscreen-tsx"
primary_target: "src/components/TriageDeckScreen.tsx"
related_targets: ["src/app/_layout.tsx","src/app/(tabs)/index.tsx","src/app/(tabs)/summary.tsx","src/app/(tabs)/settings.tsx","src/app/(tabs)/_layout.tsx","src/theme.ts"]
---

# Surface Brief: Launch Triage Deck & Budgeting App Shell

- **Scope:** Primary mobile screens inside `apps/mobile` (`src/app/_layout.tsx`, `src/components/TriageDeckScreen.tsx`, `src/app/(tabs)/index.tsx`, `src/app/(tabs)/summary.tsx`, `src/app/(tabs)/settings.tsx`, `src/app/(tabs)/_layout.tsx`, and shared UI components).
- **Visitor mode:** `Operate` (code-led; `buildPath: code`).
- **Audience & job:** Signed-in household member opening iPhone after Apple Pay taps to categorize newest pending transactions one card at a time in seconds, then inspect monthly balance, spending breakdown, savings goal, personal Recent Transactions, historical months, and shared household Summary.
- **Craft bar:** Apple Wallet & Apple Card (native iOS HIG minimalism).
- **Chosen sketch reference:** `.impeccable/mocks/decision/canon.html` (`390x844`).
- **Key constraints:** Integer cents (`amount_cents`), exact 8 uppercase spreadsheet categories, personal transaction isolation (even under `All` scope), read-only `sheet_import` rows, newest-first pending sort (`sortRecentTransactions`), photo-matched `Recent Transactions` row structure, Month & Year continuous range picker, minimum 44x44 pt touch targets, WCAG AA text contrast, zero new CocoaPods native dependencies, honor Reduce Motion.
- **Unresolved decisions:** Full Dark Mode appearance toggle deferred while `app.json` remains `"userInterfaceStyle": "light"`.

## Direction contract

**THESIS:** Turn Apple Pay launch triage and monthly budgeting into a quiet, native iOS Apple Wallet experience—one newest-first transaction card cleared at a time before revealing inset-grouped monthly clarity, refusing the incumbent warm-cream/dark-teal/coral theme and ornamental fintech card clutter.

**OWN-WORLD:** iOS system grouped light canvas (`#F2F2F7`), crisp rounded white cards (`#FFFFFF`), neutral hairline separators (`#E5E5EA`), pure black/near-black SF Pro typography (`#000000` / `#1C1C1E`) with AA-verified slate secondary labels (`#636366`), single system blue interactive tint (`#007AFF` non-text marks, `#0066D6` accessible text and filled action surfaces), and restrained Apple Card semantic hues confined strictly to category badges, donut ring, and the multi-segment budget bar.

**STORY:** On launch the member sees their most recent uncategorized tap immediately, assigns one of the eight fixed categories with one thumb tap or right-swipe (or ignores/edits it), advances smoothly through the remaining queue until finished, then lands on their private monthly overview and shared household totals knowing every logged entry mirrors cleanly to Google Sheets.

**FIRST VIEWPORT:** Matches `canon.html` (`390x844`): top row with bold `Sort (1 of N)` left and system-blue `Skip` right; slim `4pt` `#007AFF` progress track below; centered stacked `#FFFFFF` transaction card (`22pt` radius, subtle shadow, translucent next cards peeking below) holding a `52pt` circular soft-tinted category badge, `46pt` bold tabular amount, `21pt` semibold merchant title, and `card · timestamp` meta line; symmetric 4x2 grid of `14pt`-radius category chips (`#FFFFFF` resting, solid blue active/suggested); centered 3-button circular `56pt` dock (`✕` ignore, `✎` edit, blue `✓` approve). Signature interaction: damped horizontal card release and 1-tap category fly-out with immediate next-card scale lift in 185ms (snapped under Reduce Motion), unlocking the Large Title Home dashboard on completion.

**FORM:** The category standard (canon standing exit from the bolder re-roll round, benchmarked to Apple Wallet & Apple Card; code-led, sketch `.impeccable/mocks/decision/canon.html`); seed:25a4097e8b201ee7.

**FINISH:** unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.
