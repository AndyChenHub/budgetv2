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

1. Create a Supabase project and apply `supabase/migrations/20261208000001_initial_schema.sql` and `supabase/seed.sql`.
2. Create a Google Cloud Service Account, enable the **Google Sheets API**, and share spreadsheet `1MKB4Z9grRqxhlQsW4uMg8wGWnQU_-A0idoMVQaFt1gs` as **Editor** with the service account email.
3. Verify `households.sheet_config` column letters (`A=Date`, `B=Transaction`, `C=Type`, `D=Amount`), date mode, and `categories` list match your `budget` tab (`gid=1364416681`).
4. Set Edge Function secrets (see `.env.example`) and deploy `ingest-apple-pay` and `sync-sheets`.
5. Configure the iOS Shortcuts *Transaction* automation on each household member's iPhone following [docs/ios-shortcut-setup.md](docs/ios-shortcut-setup.md).

## Documentation

- [AGENTS.md](AGENTS.md) — project conventions & invariants
- [docs/PRD.md](docs/PRD.md) — product requirements & scope
- [docs/architecture.md](docs/architecture.md) — architecture, concurrency & idempotency
- [docs/acceptance-criteria.md](docs/acceptance-criteria.md) — verifiable acceptance criteria (`AC-001`–`AC-008`)
- [docs/adr/README.md](docs/adr/README.md) — architecture decision records
- [docs/ios-shortcut-setup.md](docs/ios-shortcut-setup.md) — Apple Pay Shortcuts automation guide
- [docs/tasks.md](docs/tasks.md) — implementation status & checklist
