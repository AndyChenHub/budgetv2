# Product Requirements Document — Budget App

**Version:** 1.0 (MVP)  
**Date:** 2026-12-08  
**Target Users:** Small trusted household (2–10 people on iPhones sharing one Google Sheet)

## 1. Problem & Goal

Household members pay throughout the day with Apple Pay and want every purchase tracked in a shared **Google Sheet** (`budget` tab) **and** visible immediately inside an iOS app — without manually copying numbers from bank apps or creating duplicates on flaky connections.

## 2. Core User Journey

1. **Capture (Automatic):** Member taps Apple Pay on iPhone or Apple Watch → iOS Shortcuts *Transaction (Wallet)* automation (`Run Immediately`) sends an HTTPS `POST` to `ingest-apple-pay`. Transaction lands in the shared **Inbox** (`status = 'inbox'`).
2. **Capture (Manual Fallback):** Member uses **Quick Add** in-app for online/in-app Apple Pay checkouts, cash, or bank transfers.
3. **Sort / Triage:** Member opens **Inbox** (filter: *Mine* or *Everyone*), confirms/edits **Date**, **Transaction**, **Type**, and **Amount**, and taps **Approve & Log** (or **Dismiss** for false/declined taps).
4. **Commit & Mirror:** Approval writes atomically to Postgres (`status = 'logged'`) and queues a transactional outbox job that mirrors the row to Google Sheets (`1MKB4Z9grRqxhlQsW4uMg8wGWnQU_-A0idoMVQaFt1gs`, tab `budget`, `gid=1364416681`).
5. **View Everything:** Every connected iPhone sees the live household **Ledger** (with per-row Google Sheets sync status badges + retry) and monthly **Summary** (spend by `Type` and member).

## 3. Target Sheet Fields

| Field | Required on Inbox | Required on Approve (`logged`) | Target Sheet Column (Default; Verify Before Live Sync) |
|---|---|---|---|
| `tx_date` | Yes (defaults to `occurred_at` date) | Yes | `A` (`Date`) |
| `description` | Yes (from Apple Pay `merchant`) | Yes | `B` (`Transaction`) |
| `category_type` | No (`null` until sorted) | Yes | `C` (`Type`) |
| `amount_cents` | Yes (positive integer minor units) | Yes | `D` (`Amount`) |

## 4. Scope Boundaries

### In Scope (MVP)
- Multi-user shared Inbox, Ledger, Summary, and Settings tabs on iOS (Expo / React Native).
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
