# Observable Acceptance Criteria

Prepared using ECC's **Intent-Driven Development** conventions.

- **AC-001 — Apple Pay Webhook Ingestion**
  - *Scenario:* Active household member with valid `X-Ingest-Token`.
  - *Action:* `POST /ingest-apple-pay` with `{ merchant, amount, occurred_at, card_label }`.
  - *Expected:* Returns HTTP `201` with created transaction (`status = 'inbox'`, `amount_cents` integer, attributed to the token's member).
  - *Must not:* Enqueue a `sheet_sync_outbox` job or write to Google Sheets while in `inbox`.
  - *Verification:* Automated handler test (`tests/edge-functions/ingest-apple-pay.test.ts`).

- **AC-002 — Ingestion Idempotency**
  - *Scenario:* Same Apple Pay webhook payload retried due to client timeout.
  - *Action:* Send identical `POST /ingest-apple-pay` twice.
  - *Expected:* First returns HTTP `201`, second returns HTTP `200` with `deduplicated: true` and the identical transaction ID; exactly 1 DB row exists.
  - *Must not:* Create duplicate inbox transactions.
  - *Verification:* Automated handler test + SQL `UNIQUE (ingest_dedupe_key)` constraint.

- **AC-003 — Unauthorized Webhook Rejection**
  - *Scenario:* Missing, empty, or wrong `X-Ingest-Token` header.
  - *Action:* `POST /ingest-apple-pay`.
  - *Expected:* Returns HTTP `401` with generic error message.
  - *Must not:* Leak whether a token prefix matched, or insert any DB row.
  - *Verification:* Automated handler test.

- **AC-004 — Inbox Triage Atomic Outbox Enqueue**
  - *Scenario:* Transaction exists with `status = 'inbox'`, `version = 1`.
  - *Action:* Member calls `approve_inbox_tx` with `(tx_date, description, category_type, amount_cents, expected_version = 1, idempotency_key)`.
  - *Expected:* Transitions to `status = 'logged'`, `version = 2`, and inserts exactly 1 `sheet_sync_outbox` row (`op = 'insert'`, `target_version = 2`) in the same transaction.
  - *Must not:* Succeed without non-empty `category_type`, or leave `logged` row without an outbox record.
  - *Verification:* SQL RPC + repository tests.

- **AC-005 — Optimistic Concurrency Control**
  - *Scenario:* Two household members load the same transaction at `version = 1`.
  - *Action:* Both concurrently submit `approve_inbox_tx` or `edit_logged_tx` with `expected_version = 1`.
  - *Expected:* First succeeds (`version = 2`); second receives a conflict error (`409 Conflict` / `CONFLICT`) carrying the latest committed row.
  - *Must not:* Silently overwrite the first user's edit.
  - *Verification:* Automated concurrency test in offline/in-memory repo + SQL `WHERE id = $1 AND version = $2`.

- **AC-006 — Crash-Safe, Serialized Google Sheets Sync**
  - *Scenario:* `sync-sheets` runs for an `insert` outbox job after a prior attempt committed to Google Sheets right before timing out.
  - *Action:* Run `sync-sheets` twice with `developerMetadata:search` returning the existing `t=<sync_tag>` row on retry.
  - *Expected:* Zero duplicate rows appended; `sheet_row_map` reconciled; outbox job marked `done`; concurrent run blocked cleanly when advisory lock is held.
  - *Must not:* Overwrite cells outside the 4 configured column indices.
  - *Verification:* Automated worker test (`tests/edge-functions/sync-sheets.test.ts`).

- **AC-007 — Spreadsheet Formula Injection Neutralization**
  - *Scenario:* Merchant or description begins with `=`, `+`, `-`, `@`, `\t`, or `\r` (e.g., `=CMD|'/C calc'!A0`).
  - *Action:* Map row for Google Sheets export.
  - *Expected:* Raw text preserved accurately in Postgres; Sheet value prefixed with `'` and written as explicit `stringValue` (never `formulaValue`).
  - *Must not:* Emit executable spreadsheet formulas.
  - *Verification:* Automated unit test (`packages/shared/src/__tests__/sheets.test.ts`).

- **AC-008 — Offline Mutation Queue & Sync Visibility**
  - *Scenario:* Device is offline when member submits Quick Add or approves an inbox item.
  - *Action:* Queue mutation locally, then flush queue twice after reconnecting.
  - *Expected:* Mutation persists with stable UUID `idempotency_key`, replays cleanly on reconnect, removes itself on success, and shows `Pending` / `Synced` / `Failed` status in Transactions.
  - *Must not:* Drop queued edits on app reload or duplicate rows on double-flush.
  - *Verification:* Automated queue unit test (`apps/mobile/src/lib/__tests__/offlineQueue.test.ts`).
