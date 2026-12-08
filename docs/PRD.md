# Product Requirements Document — Budget App

**Version:** 1.0 (MVP)  
**Date:** 2026-12-08  
**Target Users:** Small trusted household (2–10 people on iPhones sharing one Google Sheet)

## 1. Problem & Goal

Household members pay throughout the day with Apple Pay and want every purchase tracked in a shared **Google Sheet** workbook (`budget`, per-member monthly tabs `{Mmm}{YY} {sheetCode}`) **and** visible immediately inside an iOS app — without manually copying numbers from bank apps or creating duplicates on flaky connections.

## 2. Core User Journey

1. **Capture (Automatic):** Member taps Apple Pay on iPhone or Apple Watch → iOS Shortcuts *Transaction (Wallet)* automation (`Run Immediately`) sends an HTTPS `POST` to `ingest-apple-pay`. Transaction lands in that member's **Transactions** list under **To Sort** (DB `status = 'inbox'`).
2. **Capture (Manual Fallback):** Member uses **Quick Add** in-app for online/in-app Apple Pay checkouts, cash, refunds, or bank transfers.
3. **Sort / Manage:** Member opens **Transactions** (scoped strictly to their own entries — filter: *All*, *To Sort*, or *Logged*, plus month, search, and category chips), confirms/edits **Date**, **Transaction**, **Category**, and **Amount** (expense or refund), and taps **Approve & Log to Sheet** (or **Dismiss** for false/declined taps).
4. **Commit & Mirror:** Approval writes atomically to Postgres (`status = 'logged'`) and queues a transactional outbox job that mirrors the row to that member's monthly tab in Google Sheets (`1MKB4Z9grRqxhlQsW4uMg8wGWnQU_-A0idoMVQaFt1gs`, columns `J:M`, `{Mmm}{YY} {sheetCode}`).
5. **View Shared Summary:** Every connected iPhone can inspect per-row sync status badges + retry on their own **Transactions**, and view the combined household monthly **Summary** (spend vs budget caps by `CATEGORY` and by member for everyone, with budget cap edits restricted to the active member).

## 3. Target Sheet Fields

| Field | Required while Unsorted (`inbox`) | Required on Approve (`logged`) | Target Sheet Column (Verified `J:M`) |
|---|---|---|---|
| `tx_date` | Yes (defaults to `occurred_at` date) | Yes | `J` (`DATE`) |
| `description` | Yes (from Apple Pay `merchant`) | Yes | `K` (`TRANSACTION`) |
| `category_type` | No (`null` until sorted) | Yes | `L` (`CATEGORY`) |
| `amount_cents` | Yes (signed non-zero integer minor units; negative = refund) | Yes | `M` (`ACTUAL`) |

## 4. Scope Boundaries

### In Scope (MVP)
- 3-tab iOS app (Expo / React Native): personal **Transactions** (`All` / `To Sort` / `Logged`), household **Summary** (for everyone), and **Settings**.
- Apple Pay NFC tap webhook ingestion via iOS Shortcuts with per-member bearer token.
- Offline-resilient mutation queue and optimistic UI updates.
- One-way idempotent Google Sheets mirror (only approved `logged` rows hit Sheets).
- Member attribution via lightweight profile picker (full auth UI deferred).

### Out of Scope (MVP)
- Two-way sync from edits made directly inside Google Sheets.
- Full login / registration UI (schema includes `auth_user_id` for drop-in addition later).
- Direct bank Open Banking feeds or Apple FinanceKit entitlements.
- Receipt scanning / OCR, split-line sub-transactions, multi-currency FX conversion.

## 5. Known Platform Constraints

- iOS does **not** permit third-party apps to read other apps' notifications or general Apple Wallet bank card transaction history.
- iOS Shortcuts *Transaction* automations fire on **physical NFC contactless taps only**, not in-app or Safari Apple Pay purchases.
- Live spreadsheet inspection via `gsheets` CLI was blocked by a local TLS untrusted-root error (`SEC_E_UNTRUSTED_ROOT`); exact column letters, header row count, `Type` dropdown options, and formula columns are stored in configurable `households.sheet_config` and must be verified before enabling live writes.
