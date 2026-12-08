# System Architecture — Budget App

## Overview

```mermaid
flowchart LR
  AP["Apple Pay NFC Tap"] --> SC["iOS Shortcuts (Run Immediately)"]
  SC -->|"POST + X-Ingest-Token"| ING["Edge Function: ingest-apple-pay"]
  APP["Expo React Native iOS App"] -->|"Optimistic UI + Offline Queue"| DB[("Supabase Postgres + Realtime")]
  ING -->|"Atomic RPC (status = inbox)"| DB
  DB -->|"Same-TX Insert"| OB["sheet_sync_outbox"]
  OB -->|"Advisory Lock (1 writer/sheet)"| SYNC["Edge Function: sync-sheets"]
  SYNC -->|"RS256 JWT (jose) + batchUpdate"| GS["Google Sheets API v4 (tab: budget)"]
  DB -->|"Realtime Push"| APP
```

## Components

1. **`packages/shared` (`@budget-app/shared`)**
   - `zod` schemas for webhook payloads, transaction mutations, and `sheet_config`.
   - `parseCurrencyToCents` / `formatCents` (strict integer minor units, no float arithmetic).
   - `sanitizeSheetText` (formula-injection neutralization for leading `=`, `+`, `-`, `@`, `\t`, `\r`).
   - `buildIngestDedupeInput` (canonical normalized input for SHA-256 ingestion deduplication).
   - `encodeSyncTag` (compact base36 tag from monotonic `sheet_seq` to stay well inside Google Sheets' 30,000-character Developer Metadata quota per sheet).
   - `dateToSheetsSerial` / `columnLetterToIndex` for typed `spreadsheets:batchUpdate` requests.

2. **Supabase Postgres (`supabase/migrations/20261208000001_initial_schema.sql`)**
   - Tables: `households`, `members`, `transactions`, `sheet_sync_outbox`, `sheet_row_map`, `mutation_idempotency_keys`.
   - Atomic RPCs:
     - `ingest_apple_pay_tx` — idempotent insert using `UNIQUE (ingest_dedupe_key)`.
     - `create_manual_tx` — idempotent insert (`status = 'logged'` or `'inbox'`) + outbox enqueue in one transaction.
     - `approve_inbox_tx` — checks `version`, validates category, transitions `inbox -> logged`, increments `version`, enqueues `insert` outbox job.
     - `dismiss_inbox_tx` — checks `version`, transitions `inbox -> dismissed`, increments `version` (no Sheet write).
     - `edit_logged_tx` — checks `version`, updates fields, increments `version`, enqueues `update` outbox job.
     - `delete_tx` — checks `version`, transitions to `deleted` (soft delete for auditability/idempotency), increments `version`, enqueues `delete` outbox job if previously logged.
     - `retry_failed_outbox_job` — resets a failed outbox row back to `pending`.
     - `acquire_sheet_sync_lock` / `release_sheet_sync_lock` / `claim_outbox_batch` / `complete_outbox_job` / `fail_outbox_job` — serialized outbox processing using a PgBouncer-safe TTL lease table (`sheet_sync_locks`) per `spreadsheet_id` and exponential backoff (`2^attempt * 15s`, capped at 1 hour, dead-lettered after 8 attempts).

3. **Supabase Edge Functions (`supabase/functions/`)**
   - `ingest-apple-pay`: verifies `X-Ingest-Token` via SHA-256 lookup against `members.ingest_token_hash`, validates body, normalizes amount to `amount_cents`, computes deterministic `ingest_dedupe_key`, invokes `ingest_apple_pay_tx`. Returns `201` on create, `200` on replay, `401` on invalid token, `400` on validation error.
   - `sync-sheets`: verified via constant-time `X-Sync-Secret` comparison (or service role authorization). Acquires spreadsheet advisory lock, claims pending outbox jobs, mints Google OAuth2 token via `jose` RS256 Service Account JWT, and performs crash-safe atomic writes to Google Sheets API v4.

4. **Crash-Safe Google Sheets API v4 Sync Protocol**
   - **Pre-check (`developerMetadata:search`):** Before inserting, searches `metadataKey = "t"`, `metadataValue = <base36 sync_tag>`, `locationType = "ROW"`. If already present (previous timeout after Google committed), skips insert and reconciles `sheet_row_map`.
   - **Atomic insert (`spreadsheets:batchUpdate`):** Writes **only** the 4 configured individual column cells (`Date`, `Transaction`, `Type`, `Amount` — never touching adjacent/intermediate formula columns) **and** attaches `createDeveloperMetadata` in the **same** `batchUpdate` request.
   - **Quota protection (30,000 chars/sheet):** `"t"` (1 char) + base36 `sync_tag` (`1`–`6` chars) uses ~5–7 chars/row (~4,200+ rows per sheet). Optional `trackingMode: 'hidden_column'` removes the 30k-char cap for unbounded single-tab ledgers.
   - **Safe update & delete:** Re-resolves current row index via `developerMetadata:search` (moves automatically when users sort/insert/delete rows above). Deletes default to `clear_mapped_cells` (never shifting unrelated summary tables on the same tab).

5. **Expo React Native App (`apps/mobile/`)**
   - File-based routing via **Expo Router** with 3 tabs (personal `Transactions`, shared household `Summary`, `Settings`) + `Quick Add` modal.
   - Optimistic state + persisted offline mutation queue (`AsyncStorage` wrapper) with stable UUID `idempotency_key`s.
   - Supabase Realtime listener on `transactions` and `sheet_sync_outbox`.
   - Built-in **Demo Mode** (`EXPO_PUBLIC_DEMO_MODE=true` when Supabase URL is not yet configured) using the exact same repository contract so the app is immediately testable on iPhone via Expo Go.
