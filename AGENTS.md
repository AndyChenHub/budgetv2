# AGENTS.md — Budget App

Household iOS budgeting app (2–10 users) built with **Expo / React Native (TypeScript)** and **Supabase (Postgres + Realtime + Edge Functions)**. Captures Apple Pay NFC taps via **iOS Shortcuts Transaction Automation**, lets users triage/sort transactions in a shared Inbox, shows full household spending in-app, and mirrors approved rows one-way into Google Sheets (`budget` tab, `gid=1364416681`).

## Repository Map

- `apps/mobile/` — Expo Router React Native iOS app (Inbox, Ledger, Summary, Settings, Quick Add, offline queue)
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
8. **Auth status:** User login UI is intentionally deferred in MVP v0, **but** `ingest-apple-pay` requires per-member SHA-256 hashed `X-Ingest-Token` headers. Require real auth + strict JWT RLS before any public distribution.

## Spreadsheet Target (Verify Exact Columns Before Enabling Live Sync)

- Spreadsheet ID: `1MKB4Z9grRqxhlQsW4uMg8wGWnQU_-A0idoMVQaFt1gs`
- Tab Name: `budget` (`gid=1364416681`)
- Default column mapping (configurable in `households.sheet_config`): `A=Date`, `B=Transaction`, `C=Type`, `D=Amount`, `headerRowCount=1`. Verify exact letters, dropdown `Type` values, and formula columns before turning on live sync.
