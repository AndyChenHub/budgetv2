# Implementation Tasks

## Phase 0 — Repo & ECC Docs
- [x] Initialize `git` repo on `main`, `.gitignore`, `.env.example`, `README.md`, `AGENTS.md`
- [x] Write `docs/PRD.md`, `docs/architecture.md`, `docs/acceptance-criteria.md`, `docs/ios-shortcut-setup.md`
- [x] Initialize `docs/adr/` (`README.md`, `template.md`, `0001-expo-supabase-outbox-sheets-sync.md`)
- [x] Verify exact workbook layout from user CSV export: multi-tab per-member monthly routing (`{Mmm}{YY} AQ` for Annie, `{Mmm}{YY} AC`/`{Mmm}{YY}AC` for Andrew), columns `J=DATE, K=TRANSACTION, L=CATEGORY, M=ACTUAL`, header `DATE` (row 37) → footer `Total` (auto-insert above `Total`), 8 uppercase categories, `AUD`, positive expenses + negative refunds (`verifiedLayout: true`).

## Phase 1 — Shared Domain Package (TDD) & Postgres Schema
- [x] Workspace root `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `vitest.config.ts`
- [x] `packages/shared` tests (RED) → implementation (GREEN) with 97%+ coverage
- [x] `supabase/config.toml`, `supabase/migrations/20261208000001_initial_schema.sql`, `supabase/seed.sql`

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
- [ ] Before live sync: set `households.sheet_config.verifiedLayout = true` after confirming `budget` tab columns & configure Supabase + GCP Service Account secrets
- [ ] Before public distribution: enable Supabase Auth, replace `mvp_v0_*` RLS policies, filter `members_public`, revoke `anon` execute on client RPCs, and add `auth.uid()` guards inside all 6 `SECURITY DEFINER` RPCs
- [ ] Follow-up: upgrade `zod` (`3.x` → `4.6.7+`) & `vitest` (`3.x` → `5.x`) to clear advisory notices (`GHSA-mrhx-c7xc-m3w5` and dev-only `tinypool` advisories) and add pagination beyond 500 transactions in `SupabaseBudgetRepository.listTransactions()`
