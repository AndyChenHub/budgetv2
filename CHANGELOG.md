# Changelog

All notable changes to **Budget App** are documented in this file.
This project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.2.0] - 2026-12-09

Custom household-synced category colours (16 AA-accessible swatches) and 41 outline icons, plus hardened concurrency, offline queue safety, deduplication, and global bank statement parsing.

### Features
- feat(categories): add custom colour picker and 41 outline icons (00eac4e)

### Fixes
- fix: harden concurrency, offline queue safety, dedupe, and global bank statement parsing (8008ec4)

## [2.1.0] - 2026-12-09

Import bank statements (PDF, CSV, TSV, OFX, QFX, QIF) from Settings with instant temporary-file removal, automatic duplicate & card-settlement detection, preserved statement dates, and sorting in To Sort.

### Features
- feat(mobile): add ephemeral bank statement import with deduplication (10d5600)
- feat: add interactive drill-down sheet for Joint Yearly Savings (1cbc0a7)
- feat: add one-time budget setup wizard, fix joint yearly goal progress, and flag zero-cap overspend (fb3ce6d)
- feat: release v2.0.0 with custom categories, recurring items, Together budget, and yearly goal (4e49f4c)
- feat(summary): make Annie blue, Andrew green, and color-separate combined totals (a847617)

### Fixes
- fix(ota): resolve bundled iOS fonts and assets from main app bundle (99d3323)

### Maintenance
- polish(mobile): harden onboarding setup and refine entire app UI (7d46890)
- refactor(mobile): quiet and clarify Settings as inset-grouped index (3ff9d28)
- refactor: remove Google Sheets integration and sync code (1c36b0f)
- perf(mobile): make transaction triage and edits instant with background queue sync (d9e9639)

## [1.5.0] - 2026-12-09

Native iOS Log Apple Pay Tap AppIntent with Keychain token storage (zero URL/token/JSON in Shortcuts), simplified 1-action webhook + AI prompt fallback, and fix for fake 11:00 UTC-midnight timestamp on edited dates

### Features
- feat(mobile): add native iOS Log Apple Pay Tap AppIntent and Keychain bridge (bf3cedc)

### Fixes
- fix(mobile): omit fake 11:00 UTC-midnight times and simplify Apple Wallet shortcut setup (e004007)

## [1.4.1] - 2026-12-08

Include BudgetGithubOta native Swift & Podspec sources in release archive

### Fixes
- fix(mobile): track local Expo module ios/ sources for BudgetGithubOta (f1c400f)

## [1.4.0] - 2026-12-08

Native GitHub Over-The-Air (OTA) auto-updater with CryptoKit SHA-256 verification, 2-strike crash rollback, instant reload banner, and Obsidian Update from GitHub modal

### Features
- feat(mobile): add native GitHub OTA instant auto-updater and rollback (65966f9)

## [1.3.0] - 2026-12-08

Self-serve personal X-Ingest-Token generator backed by strict auth.uid()-bound rotate_my_ingest_token Supabase RPC storing only SHA-256 hashes (zero new native pods)

### Features
- feat(mobile): add guided Apple Wallet Shortcuts connect popup and token rotation (08ca3d0)

## [1.2.0] - 2026-12-08

Crisp iOS spring motion (150-400ms) with rolling currency counters, sliding segmented controls, interactive donut slice focus, baseline-anchored trend bars, scroll-linked header chips, and full Reduce Motion support

### Features
- feat(mobile): obsidian hero overdrive and crisp iOS motion on Home and Summary (74c0d46)

## [1.1.0] - 2026-12-08

Move all monthly budgets and savings goal editing into Settings, add tappable Category Breakdown sheets in Summary, and unlock editing/deleting historical Google Sheets transactions with safe in-place and cross-month sync.

### Features
- feat: centralize monthly budgets in Settings, add Summary category breakdown, and enable historical Sheet row editing (5095c2d)

## [1.0.1] - 2026-12-08

Fix iOS Hermes 'Cryptographically secure random source unavailable' error when logging, sorting, editing, or deleting transactions.

### Fixes
- fix(mobile): wire expo-crypto CSPRNG for iOS Hermes UUID generation (137b52a)

## [1.0.0] - 2026-12-08

First complete release of **Budget App** for private-by-default household budgeting on iOS with automated Apple Pay capture and one-way monthly Google Sheets sync.

### Features
- **Apple Pay Shortcuts Capture:** Idempotent webhook Edge Function (`ingest-apple-pay`) using per-member SHA-256 hashed `X-Ingest-Token` headers and deterministic deduplication.
- **Launch Transaction Sorting Deck:** Sequential card stack ordered strictly newest-first (`Sort (1 of N)`) with 1-tap 4×2 category chips, swipe gestures (`Ignore` / `Approve`), quick edit sheet, Reduce Motion support, and completion summary before entering the dashboard.
- **Personal Home Dashboard:** Compact balance card with `You | All` scope toggle and multi-segment category capacity bar, pure React Native spending donut chart, customizable personal monthly savings goal tracker, inset-grouped **Recent Transactions** feed (`View All`, signed `-$` / `+$` amounts, clean timestamps), and category breakdown drill-downs strictly isolated to the signed-in member.
- **Historical Month & Year Selector:** Continuous month range picker spanning earliest available transaction history through the current month with year tabs, 3×4 grid, data-indicator dots, and quick `This month` jump.
- **Shared Household Summary:** Aggregated household spend across members, month-over-month deltas, interactive monthly trend bar chart with explicit multi-month gap indicators, and per-category monthly budget caps.
- **Google Sheets Sync & Auto Monthly Tabs:** Atomic transactional outbox (`sync-sheets`) with Postgres advisory locks, compact base36 Developer Metadata tracking, formula-injection defense, narrow `DATE`/`NUMBER` cell formatting, automatic duplication of new monthly member tabs from templates (with rollback safety), and read-only historical pull (`pull-sheets`).
- **Auth & Offline Support:** Live Supabase Auth email/password sign-in bound to `members.auth_user_id`, local Demo Mode with member switcher, optimistic concurrency (`version` locking), and UUID-keyed offline mutation queue.
- **In-App Updates & Sideloading:** GitHub Releases automation publishing versioned unsigned arm64 `.ipa` bundles, `SHA256SUMS.txt` checksums, and FlareStore/AltStore `source.json` feeds.

### UI & Design
- Full native iOS light-mode grouped design system (`#F2F2F7` canvas, `#FFFFFF` cards, `#007AFF` / `#0066D6` system blue tint, WCAG AA-verified labels, placeholders, and semantic category badges, `44×44pt` touch targets) documented in `apps/mobile/DESIGN.md` and `apps/mobile/.impeccable/design.json`.
