# Implementation Tasks

## Phase 0 — Repo & ECC Docs
- [x] Initialize `git` repo on `main`, `.gitignore`, `.env.example`, `README.md`, `AGENTS.md`
- [x] Write `docs/PRD.md`, `docs/architecture.md`, `docs/acceptance-criteria.md`, `docs/ios-shortcut-setup.md`
- [x] Initialize `docs/adr/` (`README.md`, `template.md`, `0001-expo-supabase-outbox-sheets-sync.md`)
- [ ] **Manual / Blocked:** Verify exact column letters, header row count, `Type` dropdown values, date format, and adjacent formulas on Google Sheet `1MKB4Z9grRqxhlQsW4uMg8wGWnQU_-A0idoMVQaFt1gs` tab `budget` (`gid=1364416681`) once `gsheets` CLI TLS issue is resolved or layout is pasted.

## Phase 1 — Shared Domain Package (TDD) & Postgres Schema
- [ ] Workspace root `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `vitest.config.ts`
- [ ] `packages/shared` tests (RED) → implementation (GREEN) with >= 80% coverage:
  - money parser & formatter (`amount_cents` integer minor units)
  - spreadsheet formula-injection sanitizer
  - column letter conversion & Google Sheets serial date calculation
  - compact base36 `sync_tag` encoder/decoder
  - `zod` schemas for webhook, mutations, and `sheet_config`
  - deterministic ingestion dedupe payload builder
- [ ] `supabase/config.toml`, `supabase/migrations/20261208000001_initial_schema.sql`, `supabase/seed.sql`

## Phase 2 — Edge Functions & Outbox Sync Tests (TDD)
- [ ] `supabase/functions/_shared/` (`crypto.ts`, `google-auth.ts`, `sheets-client.ts`, `ingest-handler.ts`, `sync-handler.ts`)
- [ ] `supabase/functions/ingest-apple-pay/index.ts`
- [ ] `supabase/functions/sync-sheets/index.ts`
- [ ] Automated unit & concurrency/idempotency tests for `ingest-apple-pay` & `sync-sheets` (AC-001 to AC-007)

## Phase 3 — Expo React Native iOS App (`apps/mobile`)
- [ ] Expo Router layout + 4 tabs (`Inbox`, `Ledger`, `Summary`, `Settings`) + `Quick Add` modal
- [ ] Repository abstraction (`SupabaseBudgetRepository` + `DemoBudgetRepository`)
- [ ] Persisted offline mutation queue with stable UUID `idempotency_key`s + unit tests (AC-008)
- [ ] Optimistic concurrency `409 Conflict` UX resolution
- [ ] Realtime subscription for multi-user live sync
- [ ] iOS Shortcut setup guide card inside Settings

## Phase 4 — Verification & Review
- [ ] Run `pnpm test:coverage` (verify >= 80%) and `pnpm typecheck`
- [ ] Run ECC `code-reviewer` and `security-reviewer` reviews
- [ ] Checkpoint commits with conventional commit format
