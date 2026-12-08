# Product

<!-- impeccable:product-schema 1 -->

## Platform

ios

## Users

Household members (2–10 people, currently 2 active members in Australia using AUD) tracking everyday personal and shared spending directly from their iPhone. Primary moment of use: opening the app after one or more Apple Pay NFC taps (captured automatically via iOS Shortcuts Transaction Automation) to quickly categorize pending purchases in seconds, then reviewing monthly spend and household totals.

## Product Purpose

Remove friction from household budgeting by turning raw Apple Pay taps into categorized, spreadsheet-ready monthly records in seconds. Success means zero backlog of uncategorized receipts, instant one-handed categorization of the newest pending transaction first on launch, trustworthy personal visibility without exposing one member's individual transactions to others, and accurate shared household totals.

## Positioning

A private-by-default household ledger that automates Apple Pay capture via iOS Shortcuts, requires one-at-a-time load-up triage before dropping into the monthly overview, and mirrors approved rows one-way into the household's existing multi-tab Google Sheets workbook—without overwriting workbook formulas or replacing a familiar spreadsheet source of truth.

## Operating Context

- **Capture ritual:** iOS Shortcuts fires on Apple Pay NFC tap and posts idempotently to Supabase (`ingest-apple-pay`) using a per-member hashed `X-Ingest-Token` header.
- **Launch triage ritual:** Opening the app checks the signed-in member's pending `inbox` queue, presenting the most recent uncategorized transaction first, advancing one card at a time until finished (or skipped temporarily), then revealing the main budgeting tabs.
- **Manual & offline entry:** Members can also log expenses or refunds manually (including offline queueing with client-generated idempotency keys).
- **Spreadsheet mirroring:** Approved entries sync one-way into each member's monthly Google Sheets tab (`{Mmm}{YY} {sheetCode}`), creating a new monthly tab automatically from a template when a new month starts, and writing only mapped columns (`DATE`, `TRANSACTION`, `CATEGORY`, `ACTUAL`) strictly inside the header-to-footer table bounds. Historical rows pulled from Sheets (`sheet_import`) appear for reference across available past months through the current month.
- **Runtime:** Portrait-only iPhone app (`Expo` / `React Native`, sideloaded via unsigned `.ipa` workflow); Web export is used only for local preview and verification. Supports live Supabase Auth mode (email/password bound to `members.auth_user_id`) and local Demo Mode with member switching.

## Capabilities and Constraints

- **Currency & precision:** Signed integer minor units (`amount_cents: BIGINT`, AUD). Positive values represent expenses; negative values represent refunds/credit vouchers (`<> 0`). Zero floating-point money storage or arithmetic.
- **Personal isolation:** Each member sees only their own pending (`inbox`) and logged/recent transactions (including drill-downs), even when viewing household-level summary scopes. The **Summary** tab aggregates shared household totals.
- **Read-only historical imports:** Rows imported from Google Sheets (`sheet_import`) are strictly read-only in the app.
- **Fixed categories:** Exact 8 uppercase categories required for workbook `SUMIF`/`SUMIFS` formulas: `SHOPPING`, `GROCERIES`, `DINING OUT`, `ENTERTAINMENT`, `TRAVEL`, `PERSONAL CARE`, `AUTO`, `UNCATEGORISED`.
- **Idempotency & concurrency:** Deterministic webhook deduplication, client UUID mutation keys, optimistic locking (`version` mismatch → `409 Conflict`), Postgres advisory locks for Sheets sync, and formula-injection sanitization on outbound strings.
- **Preserved core features:**
  - Load-up sequential transaction categorization deck ordered most recent first until finished.
  - Home monthly overview: compact balance/spend summary, monthly spending breakdown chart, personal monthly savings goal tracker, **Recent Transactions** feed (`View All`, circular icon badge, merchant + timestamp, right-aligned signed amount), and expense category breakdown.
  - **Month & Year** selector spanning all available historical data through the current month (plus quick jump to current month).
  - Shared household **Summary** tab, **Settings** tab (auth/profile, sync status, Google Sheets pull, shortcut setup info), and **Quick Add / Edit** transaction modal.
- **Build constraint:** Avoid adding new CocoaPods native dependencies (e.g. `react-native-svg`) so the unsigned GitHub Actions iOS `.ipa` workflow stays clean and reliable.
- **Privacy constraint:** Never commit personal financial figures, real merchant entries, `.env` files, or server-side secrets into the repository.

## Brand Commitments

- **App name:** `Budget App` (`budgetapp://`, `com.household.budgetapp`).
- **Binding layout reference:** The **Recent Transactions** row structure matches the user-supplied layout reference: section title left + `View All` link right, circular icon badge left, merchant name stacked over timestamp (`Today, HH:mm` / `Mon D, HH:mm`, omitting fabricated midnight times on date-only sheet imports), and right-aligned signed currency amount.
- **User-stated direction intent:** Minimalistic and modern interface where the launch screen prioritizes categorizing the most recent pending transaction one card at a time until finished, then reveals the rest of the budgeting app.
- **Standing visual preference:** Execute the native iOS category standard cleanly without irony or visual gimmicks, benchmarked to the craft bar of **Apple Wallet & Apple Card** (confirmed standing commitment).

## Evidence on Hand

- Live Supabase project holds historical read-only imported transactions spanning multiple years through the current month (exact personal amounts intentionally excluded from repository files).
- Demo Mode (`apps/mobile/src/lib/repository.ts`) supplies synthetic sample transactions across current and prior years for local preview, offline inspection, and QA screenshots.
- User-uploaded layout reference for the **Recent Transactions** list anatomy.
- No marketing testimonials, external press, or third-party app store copy exist; do not fabricate claims or customer counts.

## Product Principles

1. **Clear the queue first:** Every launch removes ambiguity by placing the newest uncategorized tap immediately under the thumb before showing retrospective charts.
2. **One-handed speed over form sprawl:** Categorizing a routine Apple Pay purchase takes a single tap or gesture, never a multi-field accounting form.
3. **Personal privacy with shared awareness:** Individual receipts remain private to the spender while household health stays transparent to everyone.
4. **Spreadsheet fidelity without formula risk:** The app accelerates the household's real workbook rather than fighting its schema, categories, or formulas.
5. **Restraint builds financial trust:** Calm structure, exact currency math, and native iOS familiarity matter more than ornamental chrome.

## Accessibility & Inclusion

- Primary target is one-handed iPhone portrait use; minimum 44×44 pt touch targets on all interactive controls, semantic roles/labels across inputs and pickers, clear color-independent positive/negative sign formatting (`-` prefix on outflows), and reduced-motion friendliness.
- Dynamic Type scaling and Dark Mode parity are standard iOS expectations; `app.json` currently sets `"userInterfaceStyle": "light"` (undecided whether to add full Dark Mode support in a future release).
