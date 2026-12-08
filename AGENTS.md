# AGENTS.md — Budget App

Household iOS budgeting app (2–10 users) built with **Expo / React Native (TypeScript)** and **Supabase (Postgres + Realtime + Edge Functions)**. Captures Apple Pay NFC taps via **iOS Shortcuts Transaction Automation**, shows each user **only their own** pending (`To Sort`) and logged entries in **Transactions**, provides a shared household **Summary** for everyone, and mirrors approved rows one-way into each member's monthly Google Sheets tab.

## Repository Map

- `apps/mobile/` — Expo Router React Native iOS app (3 tabs: personal `Transactions`, household `Summary`, `Settings` + `Quick Add` modal & offline queue)
- `packages/shared/` — Pure TypeScript domain logic, `zod` schemas, money parser (integer cents), formula-injection sanitizer, dedupe key & sheet row mappers
- `supabase/migrations/` — Postgres schema + atomic RPC functions (transactional outbox, optimistic locking, advisory lock)
- `supabase/functions/` — Deno Edge Functions (`ingest-apple-pay`, `sync-sheets`) with pure injectable handler modules tested under Vitest
- `docs/` — Canonical ECC docs (`PRD.md`, `architecture.md`, `acceptance-criteria.md`, `tasks.md`, `ios-shortcut-setup.md`, `adr/`)

## Commands

- Install dependencies: `pnpm install`
- Run all tests: `pnpm test`
- Run coverage report: `pnpm test:coverage`
- Typecheck all packages: `pnpm typecheck`
- Start Expo dev server: `pnpm --filter @budget-app/mobile start`

## Non-Negotiable Invariants

1. **Integer minor units only:** Store money strictly as integer cents (`amount_cents: BIGINT`). Never use IEEE-754 floats for storage or arithmetic.
2. **Idempotent writes everywhere:**
   - Apple Pay webhook writes require deterministic `ingest_dedupe_key` (`ON CONFLICT DO NOTHING`).
   - App mutations carry a client UUID `client_mutation_id` / `idempotency_key`.
   - Google Sheets writes acquire a Postgres advisory lock per `spreadsheet_id` and pre-check `tx_id` (`sync_tag`) before appending.
3. **Optimistic concurrency:** Updates/approvals/deletes require matching `version` (`WHERE id = $1 AND version = $2`), returning `409 Conflict` on mismatch.
4. **Never write unverified ranges over formulas:** `sync-sheets` updates only individual mapped column cells (`Date`, `Transaction`, `Type`, `Amount`) and defaults deletes to clearing only mapped cells (`clear_mapped_cells`).
5. **Formula injection defense:** Sanitize leading `=`, `+`, `-`, `@`, `\t`, `\r` in merchant/description strings written to Sheets.
6. **Compact Developer Metadata:** Google Sheets enforces a 30,000-character per-sheet limit on Developer Metadata; use key `"t"` + short base36 `sync_tag` (or switch `trackingMode` to `'hidden_column'` for >3,000 rows on one tab).
7. **Secrets stay server-side:** Never commit `.env` or GCP private keys, and never bundle Google Service Account credentials or Supabase service-role keys into `apps/mobile/`.
8. **Auth status:** Live Supabase mode requires email/password **Supabase Auth** sign-in (`AuthScreen`) bound strictly to `members.auth_user_id` (`auth.uid()`); Demo Mode keeps the local profile switcher. `ingest-apple-pay` requires per-member SHA-256 hashed `X-Ingest-Token` headers. Apply `supabase/hardening/enable_auth_rls.sql` after linking `members.auth_user_id` to enforce strict server-side JWT RLS.

## Spreadsheet Target (Verified Multi-Tab Workbook Structure)

- Spreadsheet ID: `1MKB4Z9grRqxhlQsW4uMg8wGWnQU_-A0idoMVQaFt1gs` (workbook `budget`)
- Routing (`tabRoutingMode: "monthly_member"`): routes approved transactions automatically to each member's monthly tab using whitespace- and case-insensitive matching against `{Mmm}{YY} {sheetCode}` (e.g. `Dec26 AQ` for Annie, `Dec26AC` / `Jul26 AC` for Andrew).
- Mapped table columns: `J=DATE`, `K=TRANSACTION`, `L=CATEGORY`, `M=ACTUAL` (header row ~37 matched dynamically via `headerMarker: "DATE"`, bounded strictly above `footerMarker: "Total"`, keeping a 1-row blank buffer inside `SUM` via atomic `insertDimension` with `inheritFromBefore: true`).
- Exact uppercase categories (`SUMIF` match): `SHOPPING`, `GROCERIES`, `DINING OUT`, `ENTERTAINMENT`, `TRAVEL`, `PERSONAL CARE`, `AUTO`, `UNCATEGORISED`.
- Signed integer minor units: positive `amount_cents` for expenses, negative `amount_cents` for refunds / credit vouchers (`<> 0`). Never commit personal financial figures from spreadsheet exports into git.
