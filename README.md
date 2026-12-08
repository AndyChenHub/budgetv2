# Budget App

Fast, personal-first iOS budgeting app for households (2–10 people). Captures Apple Pay NFC taps via **iOS Shortcuts**, lists each person's own pending (`To Sort`) and logged items in **Transactions** (with per-row Google Sheets sync badges), shows combined household spending & category budgets in **Summary** for everyone, and mirrors approved rows (`DATE`, `TRANSACTION`, `CATEGORY`, `ACTUAL` in columns `J:M`) into each member's monthly Google Sheets tab.

## Stack

- **Mobile (iOS, Windows-friendly dev):** Expo SDK 58 / React Native / TypeScript (`apps/mobile`)
- **Shared Domain Logic:** TypeScript + Zod (`packages/shared`)
- **Backend & Sync:** Supabase (Postgres + Realtime + Edge Functions) + Google Sheets API v4 via Service Account (`supabase/`)

## Quick Start

```powershell
pnpm install
pnpm test
pnpm typecheck
```

Run the iOS app in **Demo Mode** (no Supabase required yet):

```powershell
pnpm --filter @budget-app/mobile start
```

Scan the QR code with **Expo Go** on your iPhone.

## Live Supabase + Google Sheets Setup

1. Create a Supabase project and apply `supabase/migrations/20261208000001_initial_schema.sql`, `20261208000002_monthly_tabs_budgets_refunds.sql`, `20261208000003_outbox_sync_trigger.sql`, and `supabase/seed.sql` (replacing placeholder member token hashes with real SHA-256 digests and `is_active = true`).
2. Create a Google Cloud Service Account, enable the **Google Sheets API**, and share spreadsheet `1MKB4Z9grRqxhlQsW4uMg8wGWnQU_-A0idoMVQaFt1gs` as **Editor** with the service account email.
3. Set Edge Function secrets (see `.env.example`), deploy `ingest-apple-pay` and `sync-sheets`, enable `pg_net` + `pg_cron`, and add `budget_sync_function_url` and `budget_sync_worker_secret` to Supabase Vault so outbox writes auto-dispatch.
4. Configure the iOS Shortcuts *Transaction* automation on each household member's iPhone following [docs/ios-shortcut-setup.md](docs/ios-shortcut-setup.md).
5. Before any public release, enable Supabase Auth in `apps/mobile/`, populate `members.auth_user_id`, and run [supabase/hardening/enable_auth_rls.sql](supabase/hardening/enable_auth_rls.sql).

## Documentation

- [AGENTS.md](AGENTS.md) — project conventions & invariants
- [docs/PRD.md](docs/PRD.md) — product requirements & scope
- [docs/architecture.md](docs/architecture.md) — architecture, concurrency & idempotency
- [docs/acceptance-criteria.md](docs/acceptance-criteria.md) — verifiable acceptance criteria (`AC-001`–`AC-008`)
- [docs/adr/README.md](docs/adr/README.md) — architecture decision records
- [docs/ios-shortcut-setup.md](docs/ios-shortcut-setup.md) — Apple Pay Shortcuts automation guide
- [docs/ios-ipa-sideload.md](docs/ios-ipa-sideload.md) — free unsigned iOS `.ipa` cloud build & sideload guide
- [docs/CODEMAPS/overview.md](docs/CODEMAPS/overview.md) — module-by-module architecture codemap
- [docs/growth-log/2026-12-08.md](docs/growth-log/2026-12-08.md) — reusable engineering patterns captured via ECC
- [docs/ecc-agent-sort.md](docs/ecc-agent-sort.md) — DAILY vs LIBRARY ECC skill & agent map
- [docs/tasks.md](docs/tasks.md) — implementation status & checklist
