# Budget App

Fast, personal-first iOS budgeting app for households (2–10 people). Captures Apple Pay NFC taps via **iOS Shortcuts** (native `Log Apple Pay Tap` action or webhook), lists each person's own pending (`To Sort`) and logged items in **Transactions** with instant background syncing, and shows combined household spending & category budgets in **Summary** for everyone.

## Stack

- **Mobile (iOS, Windows-friendly dev):** Expo SDK 58 / React Native / TypeScript (`apps/mobile`)
- **Shared Domain Logic:** TypeScript + Zod (`packages/shared`)
- **Backend:** Supabase (Postgres + Auth + Realtime + Edge Functions in `supabase/`)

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

## Live Supabase Setup

1. Create a Supabase project and apply the migrations in `supabase/migrations/` (through `20261209000008_remove_google_sheets.sql`) plus `supabase/seed.sql`.
2. Deploy the `ingest-apple-pay` Edge Function (`verify_jwt: false`).
3. Create Supabase Auth users for each household member, link `members.auth_user_id`, and run [supabase/hardening/enable_auth_rls.sql](supabase/hardening/enable_auth_rls.sql).
4. Configure the iOS Shortcuts *Transaction* automation on each household member's iPhone following [docs/ios-shortcut-setup.md](docs/ios-shortcut-setup.md).

## Documentation

- [AGENTS.md](AGENTS.md) — project conventions & invariants
- [docs/PRD.md](docs/PRD.md) — product requirements & scope
- [docs/architecture.md](docs/architecture.md) — architecture, concurrency & idempotency
- [docs/acceptance-criteria.md](docs/acceptance-criteria.md) — verifiable acceptance criteria
- [docs/adr/README.md](docs/adr/README.md) — architecture decision records
- [docs/ios-shortcut-setup.md](docs/ios-shortcut-setup.md) — Apple Pay Shortcuts automation guide
- [docs/ios-ipa-sideload.md](docs/ios-ipa-sideload.md) — free unsigned iOS `.ipa` cloud build & sideload guide
- [docs/CODEMAPS/overview.md](docs/CODEMAPS/overview.md) — module-by-module architecture codemap
- [docs/tasks.md](docs/tasks.md) — implementation status & checklist
