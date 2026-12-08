# Implementation Tasks

## Phase 0 — Repo & ECC Docs
- [x] Initialize `git` repo on `main`, `.gitignore`, `.env.example`, `README.md`, `AGENTS.md`
- [x] Write `docs/PRD.md`, `docs/architecture.md`, `docs/acceptance-criteria.md`, `docs/ios-shortcut-setup.md`
- [x] Initialize `docs/adr/` (`README.md`, `template.md`, `0001-expo-supabase-outbox-sheets-sync.md`)
- [x] Verify exact workbook layout from user CSV export: multi-tab per-member monthly routing (`{Mmm}{YY} AQ` for Annie, `{Mmm}{YY} AC`/`{Mmm}{YY}AC` for Andrew), columns `J=DATE, K=TRANSACTION, L=CATEGORY, M=ACTUAL`, header `DATE` (row 37) → footer `Total` (auto-insert above `Total`), 8 uppercase categories, `AUD`, positive expenses + negative refunds (`verifiedLayout: true`).

## Phase 1 — Shared Domain Package (TDD) & Postgres Schema
- [x] Workspace root `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `vitest.config.ts`
- [x] `packages/shared` tests (RED) → implementation (GREEN) with 97%+ coverage
- [x] `supabase/config.toml`, `supabase/migrations/20261208000001_initial_schema.sql`, `20261208000002_monthly_tabs_budgets_refunds.sql`, `20261208000003_outbox_sync_trigger.sql`, `supabase/seed.sql`

## Phase 2 — Edge Functions & Outbox Sync Tests (TDD)
- [x] `supabase/functions/_shared/` (`crypto.ts`, `domain.ts`, `google-auth.ts`, `sheets-client.ts`, `ingest-handler.ts`, `sync-handler.ts`)
- [x] `supabase/functions/ingest-apple-pay/index.ts`
- [x] `supabase/functions/sync-sheets/index.ts`
- [x] Automated unit & concurrency/idempotency tests (`AC-001`–`AC-007`)

## Phase 3 — Expo React Native iOS App (`apps/mobile`)
- [x] Expo SDK 58 Router layout + 3 tabs (personal `Transactions` combining `To Sort` & `Logged`, household `Summary`, `Settings`) + `Quick Add` modal
- [x] Repository abstraction (`SupabaseBudgetRepository` + `DemoBudgetRepository`)
- [x] Persisted offline mutation queue with stable UUID `idempotency_key`s, serialized storage mutex, mid-flush enqueue safety, and optimistic UI overlay (`AC-008`)
- [x] Optimistic concurrency `409 Conflict` UX resolution
- [x] Debounced + monotonic-sequence Realtime subscription for multi-user live sync
- [x] iOS Shortcut setup guide card inside Settings

## Phase 4 — Verification & Review
- [x] Run `pnpm test:coverage` (>= 80% verified) and `pnpm typecheck` (0 errors)
- [x] Run parallel ECC `code-reviewer` and `security-reviewer` reviews and fix all HIGH + actionable MEDIUM issues
- [x] Run live Browser QA (`browser-qa`) on Expo Web (`http://localhost:8089`), fix nested `<button>` console error on failed-sync rows (extract `TransactionRow.tsx`), add missing `accessibilityRole` attributes, and clean duplicate `"Apple Pay ·"` demo card label
- [x] Upgrade `zod` (`^4.6.7`) & `vitest` / `@vitest/coverage-v8` (`^5.1.2`) and add chunked `.range()` pagination beyond 500 transactions in `SupabaseBudgetRepository.listTransactions()`
- [x] Add automated outbox trigger migration (`20261208000003_outbox_sync_trigger.sql` via `pg_net` + Vault), opt-in production auth/RLS script (`supabase/hardening/enable_auth_rls.sql`), `docs/CODEMAPS/overview.md`, `docs/growth-log/2026-12-08.md`, and `docs/ecc-agent-sort.md`
- [x] Live cloud deployment & E2E sync verified on Supabase project `evjfkesmesbqnlxzdnip`: migrations `000001`–`000003` + `seed.sql` with active SHA-256 member hashes, `pg_net` + `pg_cron` (`budget-sheet-sync-sweep`), Vault secrets, GCP Service Account secrets, `ingest-apple-pay` + `sync-sheets` deployed, `apps/mobile/.env` written (gitignored), and live `$0.01` dedupe → approve → insert (`Dec26AC` `J50:M50`) → delete (`clear_mapped_cells`) verified (`HTTP 200`, `processed: 1, failed: 0`)
- [ ] On both physical iPhones: configure the Apple Pay iOS Shortcuts *Transaction* automation (`docs/ios-shortcut-setup.md`) using each member's raw `X-Ingest-Token` and send a quick throwaway tap test
- [x] Supabase Auth email/password login screen (`AuthScreen`), `AsyncStorage` session persistence, `AppState` token auto-refresh, strict `auth.uid()` profile binding, and per-user offline queue isolation in `apps/mobile/`
- [x] Strict server-side JWT RLS (`enable_auth_rls`) applied on `evjfkesmesbqnlxzdnip` (`anon` HTTP `401`/`404` lockout verified; Andrew `AC` linked)
- [ ] Create Annie's (`AQ`) email/password user in Supabase Auth and link `members.auth_user_id`
- [x] Read-only historical Google Sheets pull (`pull-sheets` Edge Function + `20261208000004_sheet_import.sql` `reconcile_sheet_import_tab` RPC) with read-only imported row guards and duplicate-safe content+occurrence dedupe keys
- [x] UI/UX redesign: 1-tap `QuickTriageCard` pending classification deck → monthly spend hero → `MonthStrip` historical navigation → date-grouped inset ledger → `MonthlyTrendChart` & category icons/mix bar in Summary
