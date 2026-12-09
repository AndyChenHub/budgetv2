# AGENTS.md — Budget App

Household iOS budgeting app (2–10 users) built with **Expo / React Native (TypeScript)** and **Supabase (Postgres + Realtime + Edge Functions)**. Captures Apple Pay NFC taps via **iOS Shortcuts Transaction Automation** (native `LogApplePayTapIntent` or webhook), keeps each user's pending (`To Sort`) inbox private, lets household members view each other's logged `Personal` entries (read-only) and collaboratively manage shared `Together` entries/budgets, custom categories, recurring monthly income & expenses, and a synced yearly savings goal.

## Repository Map

- `apps/mobile/` — Expo Router React Native iOS app (3 tabs: personal `Transactions`, household `Summary`, `Settings` + `Quick Add` modal & local-first background mutation queue)
- `packages/shared/` — Pure TypeScript domain logic, `zod` schemas, money parser (integer cents), ISO date validator & dedupe key builder
- `supabase/migrations/` — Postgres schema + atomic RPC functions (optimistic locking, idempotency keys, per-member budgets, ingest token rotation)
- `supabase/functions/` — Deno Edge Function (`ingest-apple-pay`) with pure injectable handler module tested under Vitest
- `docs/` — Canonical docs (`PRD.md`, `architecture.md`, `acceptance-criteria.md`, `tasks.md`, `ios-shortcut-setup.md`, `adr/`)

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
   - App mutations carry a client UUID `client_mutation_id` / `idempotency_key` inside the persisted background queue.
3. **Optimistic concurrency:** Updates/approvals/deletes require matching `version` (`WHERE id = $1 AND version = $2`), returning `409 Conflict` on mismatch.
4. **Secrets stay server-side:** Never commit `.env` or private keys, and never bundle Supabase service-role keys into `apps/mobile/`.
5. **Auth status:** Live Supabase mode requires email/password **Supabase Auth** sign-in (`AuthScreen`) bound strictly to `members.auth_user_id` (`auth.uid()`); Demo Mode keeps the local profile switcher. `ingest-apple-pay` requires per-member SHA-256 hashed `X-Ingest-Token` headers. Apply `supabase/hardening/enable_auth_rls.sql` after linking `members.auth_user_id` to enforce strict server-side JWT RLS.
6. **Household categories & privacy:** Default uppercase categories are `SHOPPING`, `GROCERIES`, `DINING OUT`, `ENTERTAINMENT`, `TRAVEL`, `PERSONAL CARE`, `AUTO`, `UNCATEGORISED`. Positive `amount_cents` for expenses, negative `amount_cents` for refunds / credit vouchers (`<> 0`). Never commit personal financial figures into git.
