# Product

<!-- impeccable:product-schema 1 -->

## Platform

ios

## Users

Household members (2–10 people, currently 2 active members in Australia using AUD and `en-AU` formatting) tracking everyday personal and shared spending directly from their iPhone. Primary moment of use: opening the app after one or more Apple Pay NFC taps (captured automatically via iOS Shortcuts Transaction Automation) to categorise pending purchases one-handed in seconds, then checking monthly category caps, household splits, recurring cashflow, and progress toward the joint yearly savings goal.

## Product Purpose

Remove friction from household budgeting by turning raw Apple Pay taps, manual entries, and imported bank statements into clean, categorised monthly records inside a shared Supabase ledger in seconds. Success means zero backlog of uncategorised receipts, instant one-handed triage of the newest pending tap first on launch, private pending review without blocking transparent household awareness, and reliable integer-cent shared budgets and yearly savings tracking.

## Positioning

A calm, native-iOS household wallet ledger backed directly by **Supabase (Postgres + Realtime + Edge Functions)** as the sole source of truth. It automates Apple Pay capture via a native iOS App Intent (`LogApplePayTapIntent`) with write-only Keychain credential storage, opens straight into a one-at-a-time launch triage deck whenever pending taps wait in `To Sort`, keeps each member's pending inbox private while making logged `Personal` entries view-only across the household, and lets members collaborate seamlessly on shared `Together` spending, budgets, custom categories, recurring income and fixed bills, and a joint yearly savings goal.

## Operating Context

- **Release & runtime stack (`v2.2.0`):** Portrait-only iPhone application (`com.household.budgetapp`, URL scheme `budgetapp://`, `orientation: "portrait"`, `supportsTablet: false`, `userInterfaceStyle: "light"`) built with **Expo SDK 58** (`expo ~58.1.1`) and **React Native 0.88.1** (React 19.3.0, **Hermes** JS engine, **New Architecture**), sideloaded via an unsigned GitHub Actions `.ipa` workflow and updated in-app with self-hosted Hermes OTA bundles. Web export (`react-native-web`) is used strictly for local preview and verification.
- **Backend & authentication:** **Supabase Postgres + Realtime + Edge Functions** (`ingest-apple-pay`, `parse-bank-statement`). Live mode requires email/password Supabase Auth sign-in (`AuthScreen`, including non-enumerating password-reset flow) bound strictly to `members.auth_user_id` (`auth.uid()`). Local Demo Mode ships an offline profile switcher seeded with synthetic sample records for preview and QA. The `members` table stays excluded from Realtime; clients query `members_public`.
- **Capture ritual:** On every Apple Pay NFC tap, iOS Shortcuts invokes the native `LogApplePayTapIntent` (or fallback webhook) to post idempotently to `ingest-apple-pay` using a per-member SHA-256 hashed `X-Ingest-Token` header stored write-only in the iOS Keychain.
- **Launch triage ritual:** Opening the app checks the signed-in member's private pending `To Sort` (`inbox`) queue, presents the newest uncategorised tap first, allows instant `Personal | Together` and `Expense | Refund` selection plus one-tap categorisation (or swipe/dock approve when a confident keyword rule matches, ignore, or edit), offers a 5-second floating `Undo` snackbar over a single deferred commit, and transitions cleanly into the three-tab workspace (`Home`, `Summary`, `Settings`) once finished or skipped.
- **Manual & offline-first writes:** Members can log expenses, refunds, or one-off income manually from `Home → + Quick Add` (hidden when inspecting another member's read-only view). Writes enqueue locally in a persisted background queue with client-generated UUID idempotency keys (`OfflineMutationQueue`), featuring structural validation on load, duplicate suppression, in-place coalescing of pending `edit_logged` mutations sharing `(transactionId, expectedVersion)`, cascading quarantine of queued follow-ups after `409 Conflict` or permanent rejection, jittered exponential backoff (capped at 60 seconds and 8 transient attempts), automatic category remapping on rename/delete, and pause/refresh handling on persistent `401` responses.

## Privacy Model

Enforced server-side via Supabase Row-Level Security migration `20261209000015_enforce_auth_rls_and_privacy.sql` (`000015`, promoting strict authenticated RLS directly into `supabase/migrations/` and superseding the pre-`000008` standalone hardening script):

- **Private `To Sort` inbox (owner-only):** Each member's pending `inbox` taps, dismissed/ignored taps, deleted inbox items, and soft-deleted `Personal` entries are readable and mutable strictly by their owning member — never exposed to household peers.
- **Logged `Personal` entries (read-only to household):** Once approved or logged under `Personal` scope, transactions remain editable and deletable only by their owner, while other active members of the same household can inspect them read-only across `Home`, `Summary`, and drill-downs.
- **Shared `Together` entries (collaborative read/write):** Transactions, category budgets, custom categories, recurring monthly items, and the joint yearly savings goal scoped to `Together` (or the household) are collaboratively readable and editable by every active member (deleted shared `Together` logged entries also propagate over Realtime).
- **Zero-secret repository rule:** Never commit personal financial figures, real merchant entries, `.env` files, or server-side secrets (such as Supabase service-role keys) into git or bundle secrets into `apps/mobile/`.

## Capabilities and Constraints

- **Currency & precision:** Signed integer minor units (`amount_cents: BIGINT`, default `AUD`, display symbol resolved via bounded cached `Intl.NumberFormat`). Positive amounts represent expenses; negative amounts represent refunds / credit vouchers or logged `INCOME` (`<> 0`). `parseSafeAmountCents` enforces `Number.isSafeInteger` on repository mapping. Zero IEEE-754 floating-point money storage or arithmetic.
- **Explicit `$0` category budget rule:** Category budgets default to and honour `$0` literally — there is no implicit "unlimited" bypass. Spending `$0.01` or more in a category budgeted at `$0` marks it as over budget (`isOverBudget = totalCents > budgetCents`) and renders crimson over-budget styling (`$0 cap` displays in the Category Breakdown detail modal's `Used` slot for clarity).
- **Idempotency & optimistic concurrency:** Apple Pay webhook writes require deterministic `ingest_dedupe_key` (`ON CONFLICT DO NOTHING`); app mutations carry client UUID `client_mutation_id` / `idempotency_key`; updates, approvals, and deletes check matching row `version` (`409 Conflict` on mismatch).
- **Shipped `v2.2.0` capabilities:**
  1. **Native iOS `LogApplePayTapIntent` & Apple Pay Shortcuts automation:** Config plugin (`withWalletAppIntent`) exposes `LogApplePayTapIntent` backed by write-only iOS Keychain storage so members never have to paste private connection keys repeatedly into Shortcut text fields. Guided setup (`AppleWalletConnectModal`) keeps plain-English copy, handles write-only Keychain revisits calmly (reserving `"Apple Pay connected!"` strictly for an observed Shortcut tap rather than an internal ping), and tucks manual webhook URL/JSON/header instructions behind a collapsed `Troubleshooting & manual setup` disclosure.
  2. **Custom categories (up to 30) & reserved `INCOME`:** Households support up to 30 uppercase expense categories (`MAX_HOUSEHOLD_CATEGORIES = 30`), seeded with 8 canonical defaults (`SHOPPING`, `GROCERIES`, `DINING OUT`, `ENTERTAINMENT`, `TRAVEL`, `PERSONAL CARE`, `AUTO`, plus protected non-deletable `UNCATEGORISED`). Members can add, rename, delete (remapping queued offline mutations seamlessly), and reorder categories via staged local swaps (`Save order` / `Cancel`). Each category can be styled with 16 unified WCAG AA colour swatches (plus arbitrary contrast-clamped `#RRGGBB` hex values via `resolveCategorySwatch`) and 41 Ionicons outline icons grouped across 8 everyday spending domains. `INCOME` is a reserved negative-only category for logged income entries and cannot be added or restyled as an expense category.
  3. **Recurring monthly income & fixed bills + one-off `Income` logging:** Configured under `Settings → Income & bills` (`Fixed bills` default to `Together` scope; paused rows stay fully legible with a neutral `Paused` pill). One-off income entries (e.g. refunds of income, windfalls, or bonuses) are logged with negative `amount_cents` via `Home → + Quick Add → Income` (cross-noted quietly on the recurring `Income` tab). Note: recurring monthly items reflect current settings rather than effective-dated historical snapshots; Levels 1 and 2 of the yearly breakdown surface that note directly.
  4. **Joint yearly savings goal with 4-level breakdown modal:** Shared household annual savings target (`Settings → Yearly savings goal`), shown as a standalone `Household · {year} Goal` inset card beneath `Home`'s monthly spending module and previewed on Step 4 of onboarding. Tapping opens `YearlySavingsBreakdownModal` for a 4-level drill-down (`Year Overview` → `Month` → `Category` [virtualised `SectionList`] → `Transaction Detail`, including tappable `Additional Income` rows), complete with scrollable `44pt`-column monthly net spark-bars (`Jan`–`Dec`) and direct contextual links back to `Settings` sheets. Any manual `Saved so far` override applies strictly when `year === currentYear` so prior years reflect calculated cashflow.
  5. **4-step Guided Setup Wizard (`Income`, `Bills`, `Budgets`, `Goal`):** Walks household members through configuring recurring monthly income (including a `Dividends` preset), fixed monthly bills, `Personal` and `Together` monthly category budgets (plus non-destructive category pills with dedicated trailing `×` remove buttons and explicit `$0` cap guidance), and the joint yearly savings goal (10% / 20% / 30% suggested presets derived from annual income after bills, falling back to gross income when bills meet or exceed income, paired with a live obsidian progress preview).
  6. **Ephemeral Bank Statement Import (`/import-statement`):** Accepts `CSV`, `TSV`, `OFX`, `QFX`, and `QIF` statements parsed 100% client-side on iPhone, pasted statement text processed strictly in memory, and `PDF` statements transmitted temporarily (filename stripped to `statement.pdf`) to the stateless `parse-bank-statement` Edge Function solely to extract text lines — never persisted to server storage or database. Rejects unsupported file types, empty files, and oversized payloads; locks exact duplicates (`lock-closed-outline`); supports `DD/MM` / `MM/DD` date ordering, per-row and global sign inversion with discard/reset confirmation guards whenever manual edits exist; wipes raw source text and parsed rows on completion, dismissal, or member switch; and distinguishes confirmed temporary-file removal from unconfirmed cache cleanup with an honest amber iOS cache-purge notice.
  7. **In-app GitHub OTA auto-updates:** Self-hosted OTA delivery (`withGithubOta` config plugin, runtime key `rt-bca0ef6b8cb0`) fetching compiled **Hermes** bytecode bundles verified via **SHA-256** digest checks and strict GitHub repository/release URL allowlisting, with native healthy-boot confirmation, automatic rollback on boot failure, downgrade protection (`up_to_date` with reason `ota_newer`), plain-English error translation (`friendlyOtaError`), a floating `OtaUpdateBanner` prompt (`"Update ready · Applies next launch"`), collapsed `Technical details` (repository link, 7-character SHAs, raw rollback/error strings), and a 3-step manual sideload reinstall guide (SideStore, AltStore, FlareStore) inside `Settings → App updates`.
- **Preserved core workspace (`Home`, `Summary`, `Settings`):**
  - `Home` tab: member / `Together` scope switcher, obsidian balance hero slab (`Budget | Spent | Month` stepped deck), continuous **Month & Year** selector spanning earliest transaction data through the latest logged or current month (up to 60 months ahead / 120-month cap), **Monthly Spending** donut module, standalone **Household Yearly Savings Goal** card (`Household · {year} Goal`), **Recent Transactions** feed (matching the binding layout reference), custom-ordered **Categories** breakdown, and virtualised `SectionList` transaction drill-down modal with live deferred search.
  - `Summary` tab: `All | Together | {members}` scope switcher, obsidian spend hero slab (per-member segments and tappable member pills in multi-member scope, `Budget | Used | Left/Over` stepped deck), recurring baseline cashflow strip, `Top category` and `Avg purchase` 2-up highlight tiles, pure React Native `MonthlyTrendChart` (single-series and stacked multi-member modes), `Category Breakdown` (each row tinted in its own category hue, collapsing idle `$0` rows behind `Show N unused`), `Household Split`, empty-month card linking to `/import-statement`, and virtualised Category Breakdown detail `pageSheet`.
  - `Settings` tab: flat shadowless iOS inset-grouped index with labelled sections (`HOUSEHOLD` in live mode showing household name, currency, and member roster; `PLANNING`; `LEDGER`; `APP`), `Sign Out` with confirmation prompt, clean `Version X.Y.Z` footer, contextual deep-link query param routing (`sheet`, `tab`, `scope`), and direct launch of the `Apple Pay` and `App updates` modals.
- **Build constraint:** Keep rendering pure React Native views and `Ionicons` (avoiding extra CocoaPods drawing libraries such as `react-native-svg`) so the unsigned GitHub Actions iOS `.ipa` workflow remains clean and repeatable.

## Deferred Native-Binary Roadmap (`v2.3.0`)

Capabilities intentionally deferred because they require a fresh signed/sideloaded native binary build (new runtime key or native modules beyond the shipped `v2.2.0` OTA shell):

- Full **Dark Mode** appearance support via `useColorScheme` / `PlatformColor` (currently locked to `"userInterfaceStyle": "light"` in `app.json`).
- Native iOS **`UIDatePicker`** control replacing the `YYYY-MM-DD` text input paired with `Today` / `Yesterday` chips and `en-AU` preview.
- **Ed25519** cryptographic signature verification on GitHub OTA bundle manifests (complementing current HTTPS + URL allowlist + SHA-256 verification).
- **Keychain-backed Supabase Auth session adapter** replacing `AsyncStorage` session persistence on iOS.
- **Swift native write-only test tap `POST`** allowing the `Apple Pay` modal to verify the stored Keychain key end-to-end without asking the user to paste a key.
- **`expo-blur`** native UIVisualEffectView vibrancy on translucent bars and chrome.
- **`expo-symbols`** native SF Symbols integration replacing `Ionicons` approximations on iOS.
- **iPad & landscape** responsive layout support (`supportsTablet: false`, portrait-locked in `v2.2.0`).

## Brand Commitments

- **App name:** `Budget App` (`budgetapp://`, `com.household.budgetapp`).
- **Binding layout reference:** The **Recent Transactions** section matches the supplied layout reference: section heading left + system-blue `View All` link right (hidden when empty), `42pt` circular neutral icon well left, merchant name stacked over concise subtitle (`Category · timestamp`, adding `· Refund` / payer label where relevant, `Today, HH:mm` / `Mon D, HH:mm`), and right-aligned signed tabular currency amount.
- **User-stated direction intent:** Minimalistic, modern interface where the launch screen prioritises categorising the newest pending Apple Pay tap one card at a time until finished, then reveals the monthly budgeting workspace.
- **Standing visual preference:** Execute the native iOS category standard cleanly without irony or visual gimmicks, benchmarked to the craft bar of **Apple Wallet & Apple Card** (confirmed standing commitment).

## Evidence on Hand

- Live Supabase project stores household transactions, budgets, custom categories and styles, recurring items, and the joint yearly savings goal across multiple months and years (exact personal amounts and real merchants are intentionally excluded from repository files).
- Demo Mode (`apps/mobile/src/lib/repository.ts`) supplies synthetic sample transactions across current and prior years for local preview, offline inspection, and QA screenshots.
- Automated Vitest suites cover domain calculations, WCAG contrast helpers, offline queue semantics, repository mapping, OTA manifest/URL validation, statement parsing/hashing, and Edge Function handlers.
- No marketing testimonials, external press, or App Store listing copy exist; do not fabricate claims or user counts.

## Product Principles

1. **Clear the queue first:** Every launch removes ambiguity by placing the newest uncategorised tap immediately under the thumb before showing retrospective charts.
2. **One-handed speed with reversible safety:** Categorising a routine Apple Pay purchase takes a single tap or gesture, never a multi-field form — and every approve or ignore offers a 5-second `Undo` buffer.
3. **Private inbox, transparent household:** Unsorted `To Sort` taps and dismissed items stay strictly private to their owner; logged `Personal` entries give household peers calm read-only visibility; shared `Together` budgets and entries invite effortless collaboration.
4. **Honest status and privacy boundaries:** Never overstate network, cache-cleanup, or Shortcut-verification outcomes; separate everyday plain-English flows from collapsed troubleshooting and technical details.
5. **Restraint builds financial trust:** Calm structure, exact integer-cent arithmetic, explicit `$0` budget rules, and native iOS familiarity matter more than ornamental chrome.

## Accessibility & Inclusion

- Primary target is one-handed iPhone portrait use (`390×844` baseline, unified `600pt` max column width on wide/web viewports). All interactive controls maintain minimum `44×44 pt` hit targets (directly or via non-overlapping `hitSlop`), semantic `accessibilityRole` (including `"header"` on screen/section/sheet titles and `"radiogroup"`/`"radio"`/`"button"` on pickers and controls), `accessibilityState` (`disabled`, `busy`, `checked`, `expanded`), `accessibilityViewIsModal` on modal roots, and colour-independent positive/negative sign formatting (`-` on debits in feeds, `+` on refunds and income).
- All readable text and filled controls meet WCAG 2.1 AA (`>= 4.5:1`), verified with the standard `0.04045` sRGB linearisation threshold (including busy button fills at `opacity: 1` and clamped arbitrary category/member accent hex values). Non-text graphical indicators and inactive trend bars meet WCAG 1.4.11 (`>= 3.0:1`).
- Large-text resilience (`fontScale >= 1.35` row stacking and scrollable triage stage) and single-listener `useReducedMotion()` support are wired throughout animated surfaces. Full Dark Mode remains scheduled for the `v2.3.0` native-binary release.
