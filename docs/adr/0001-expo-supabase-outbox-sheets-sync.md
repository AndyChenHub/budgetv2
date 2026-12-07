# ADR-0001: Use Expo React Native + Supabase Postgres with Transactional Outbox for Google Sheets Sync

**Date**: 2026-12-08  
**Status**: accepted  
**Deciders**: User, Antigravity

## Context

We are building a shared iOS budgeting app for a trusted household (2–10 members) from a Windows development workstation (no local Xcode). Apple Pay purchases must be captured into an app inbox, sorted by household members (`Date`, `Transaction`, `Type`, `Amount`), displayed quickly across all connected phones, and mirrored into an existing Google Sheet (`1MKB4Z9grRqxhlQsW4uMg8wGWnQU_-A0idoMVQaFt1gs`, tab `budget`, `gid=1364416681`). The user prioritizes speed, concurrency safety, and idempotency; authentication UI is deferred for MVP v0.

## Decision

We build the iOS client with **Expo / React Native (TypeScript)**, use **Supabase (Postgres + Realtime + Edge Functions)** as the primary datastore, ingest Apple Pay NFC taps via **iOS Shortcuts Transaction Automation → HTTPS webhook**, and mirror approved transactions one-way to Google Sheets via a **serialized transactional outbox worker** using a Google Service Account (`jose` RS256 JWT) and atomic `spreadsheets:batchUpdate` requests. For row tracking, we default to Google Sheets **Developer Metadata** with a compact key `"t"` and base36 monotonic `sync_tag` (~5–7 chars/row to respect Google's 30,000-character per-sheet limit), with an optional `hidden_column` mode for ledgers exceeding ~3,000 rows on one tab.

## Alternatives Considered

### Alternative 1: Direct Google Sheets API writes from the iOS app
- **Pros**: Zero database or backend infrastructure.
- **Cons**: `values.append` has no native idempotency key (mobile retries create duplicate rows), concurrent edits/deletes shift row indices, 300–1200 ms+ latency, no realtime push, and per-user Google OAuth scope friction.
- **Why not**: Fails core speed, concurrency, and idempotency requirements.

### Alternative 2: Google Apps Script webhook (`LockService`) without a database
- **Pros**: Minimal hosting footprint bound directly to the spreadsheet.
- **Cons**: High cold/warm latency (~500–1500 ms), no realtime multi-user push, awkward inbox triage & offline retry semantics.
- **Why not**: Too slow and fragile for a responsive multi-user mobile app.

### Alternative 3: Native Swift / SwiftUI
- **Pros**: Direct native iOS APIs and smallest runtime overhead.
- **Cons**: Cannot compile or run in a simulator locally on Windows without a Mac/Xcode.
- **Why not**: Development happens on Windows; Expo Go + EAS cloud builds remove the local Mac blocker.

### Alternative 4: Firebase Firestore + Cloud Functions
- **Pros**: Strong realtime listeners and offline SDK caching.
- **Cons**: Lacks native relational `UNIQUE` constraints on arbitrary idempotency keys without auxiliary sentinel documents, and lacks Postgres advisory locks for single-writer Sheet serialization.
- **Why not**: Postgres enforces transactional outbox, optimistic locking, and idempotency constraints natively with less glue code.

## Consequences

### Positive
- Duplicate-free ingestion and app mutations via Postgres `UNIQUE` constraints (`ingest_dedupe_key`, `client_mutation_id`).
- Safe multi-user editing via optimistic concurrency (`version` checks returning `409 Conflict`).
- Atomic `spreadsheets:batchUpdate` writes cells + Developer Metadata together after pre-checking `developerMetadata:search`, eliminating half-written untagged rows on crash/timeout.
- Only approved transactions hit Google Sheets, keeping the `budget` tab clean and leaving formula columns untouched.
- Fast optimistic UI + sub-second Realtime sync across all connected phones.

### Negative
- Requires provisioning a Supabase project and a Google Cloud Service Account shared as Editor on the spreadsheet.
- iOS Shortcuts *Transaction* trigger fires only on physical NFC taps (in-app/online Apple Pay requires Quick Add).
- Developer Metadata supports up to 30,000 characters per sheet (~4,200+ rows with compact base36 tags; larger single-tab ledgers must switch `trackingMode` to `hidden_column` or roll sheets yearly).

### Risks
- Deferred login UI could expose endpoints if dev tokens leak. **Mitigation:** Per-member SHA-256 hashed `X-Ingest-Token` headers on `ingest-apple-pay`, constant-time `X-Sync-Secret` on `sync-sheets`, server-only Service Account secrets, and strict JWT-based RLS required before any public TestFlight/App Store release.
