# Budget App — Architecture Codemap

**Updated:** 2026-12-08  
**Monorepo:** `pnpm` workspaces (`packages/shared`, `apps/mobile`) + Supabase (`supabase/`) + Vitest (`tests/`).

## End-to-End Data Flow

```text
iPhone Apple Pay NFC tap
  └─ iOS Shortcuts Transaction Automation (Run Immediately)
       └─ POST /functions/v1/ingest-apple-pay  [X-Ingest-Token (SHA-256)]
            └─ supabase/functions/_shared/ingest-handler.ts
                 └─ RPC: ingest_apple_pay_tx  [ON CONFLICT (ingest_dedupe_key) DO NOTHING]
                      └─ public.transactions (status = 'inbox')
                           └─ Supabase Realtime (300ms debounce, monotonic seq)
                                └─ apps/mobile (Transactions → To Sort, personal-only)

User sorts / quick-adds / edits / deletes in apps/mobile
  └─ BudgetContext (ownership check + OfflineMutationQueue UUID fallback)
       └─ SupabaseBudgetRepository (or DemoBudgetRepository in Demo Mode)
            └─ Versioned SECURITY DEFINER RPC (FOR UPDATE lock + idempotency_key + outbox insert)
                 └─ trg_dispatch_sheet_sync_outbox (pg_net + Vault) / pg_cron sweep
                      └─ POST /functions/v1/sync-sheets  [X-Sync-Secret]
                           └─ supabase/functions/_shared/sync-handler.ts
                                ├─ acquire_sheet_sync_lock (TTL lease renewed per job)
                                ├─ resolveMonthlySheetTab ({Mmm}{YY} {sheetCode}, space-insensitive)
                                ├─ locateBoundedTableSlot (DATE → Total, 1-row blank buffer)
                                └─ Google Sheets API v4 batchUpdate (J:M cells + metadata key "t")
```

## Module Index

### Shared Domain (`packages/shared/src/`)
| File | Responsibility |
|---|---|
| `money.ts` | Strict integer-cent parsing (`parseCurrencyToCents`), formatting (`formatCents`), and decimal conversion (`centsToDecimalNumber`) |
| `sheets.ts` | Formula-injection sanitizer (`sanitizeSheetText`), A1 column conversion, ISO date serials, base36 `sync_tag`, space-insensitive monthly tab resolver (`resolveMonthlySheetTab`), bounded table slot locator (`locateBoundedTableSlot`) |
| `dedupe.ts` | Merchant normalization, timestamp truncation, deterministic `ingest_dedupe_key` input builder |
| `schemas.ts` | Zod v4 validation schemas, `DEFAULT_CATEGORIES` (8 uppercase), `DEFAULT_SHEET_CONFIG` (`J:M`, `monthly_member`, `verifiedLayout: true`) |
| `types.ts` | Core domain interfaces (`Household`, `Member`, `BudgetTransaction`, `OptimisticConcurrencyError`) |

### Mobile Client (`apps/mobile/src/`)
| File | Responsibility |
|---|---|
| `app/_layout.tsx` | Root `SafeAreaProvider` + `BudgetProvider` + Expo Router `Stack` |
| `app/(tabs)/_layout.tsx` | 3-tab bottom bar: `Transactions` (personal badge `myUnsortedCount`), `Summary`, `Settings` |
| `app/(tabs)/index.tsx` | Personal `Transactions` screen (`All` / `To Sort` / `Logged`, month switcher, search, category chips, `SectionList`, Demo tap trigger) |
| `app/(tabs)/summary.tsx` | Shared household `Summary` (`Everyone` default + per-member views, net actuals w/ refunds, editable own caps / read-only other member caps) |
| `app/(tabs)/settings.tsx` | Deferred-auth `Your Profile` selector, active monthly sheet tab preview, offline queue status, Shortcuts copy cards |
| `components/TransactionRow.tsx` | Unsorted & logged row renderers (keeps failed-sync retry button as a sibling to avoid nested `<button>` in HTML) |
| `components/TransactionEditorModal.tsx` | Create / Approve / Edit modal with `Expense (+)` / `Refund / Credit (−)` toggle, validation, dismiss & web-safe delete confirmation |
| `components/SyncBadge.tsx` | Per-row Sheets sync pill (`Sheet synced`, `Pending sync`, `Syncing`, `Sync failed · Retry`, `Unsorted`) |
| `components/CategoryPicker.tsx` | Pill selector for the 8 uppercase workbook categories |
| `context/BudgetContext.tsx` | Household + personal (`myTransactions`) state, debounced Realtime sync, offline optimistic overlay, active-member ownership guards |
| `lib/repository.ts` | `BudgetRepository` contract, `SupabaseBudgetRepository` (paginated `.range()` fetch up to 10k rows with deduplication), `DemoBudgetRepository` |
| `lib/offlineQueue.ts` | Promise-mutex serialized `AsyncStorage` queue, mid-flush snapshot safety, `applyQueuedMutationsOverlay` |
| `lib/transactions.ts` | Pure single-member filtering, unsorted counters, available months, `SectionList` section builder, tab label formatter |
| `lib/summary.ts` | Pure integer-cent monthly aggregation, refunds, budget vs actual vs left-to-spend, member breakdown |
| `lib/supabase.ts` & `lib/id.ts` | Environment detection (`EXPO_PUBLIC_DEMO_MODE` fallback), singleton client, UUID & local date helpers |

### Backend & Sync (`supabase/`)
| File | Responsibility |
|---|---|
| `migrations/20261208000001_initial_schema.sql` | Tables, `members_public` & `transactions_with_sync` views, atomic RPCs, TTL lease lock, MVP v0 RLS, Realtime publication |
| `migrations/20261208000002_monthly_tabs_budgets_refunds.sql` | `members.sheet_code`, `members.category_budgets`, non-zero signed `amount_cents`, cross-month `sheet_gid` update, `set_member_category_budget` |
| `migrations/20261208000003_outbox_sync_trigger.sql` | `pg_net` + Supabase Vault `trg_dispatch_sheet_sync_outbox` trigger and `sweep_due_sheet_sync_outbox()` for `pg_cron` |
| `hardening/enable_auth_rls.sql` | Opt-in production script enabling strict authenticated JWT RLS + `auth.uid()` ownership checks on all 7 client RPCs |
| `seed.sql` | Neutral household + placeholder Annie (`AQ`) / Andrew (`AC`) rows (`is_active = false`, zero real personal data) |
| `functions/_shared/domain.ts` | Self-contained Deno copy of `@budget-app/shared` pure helpers (parity-tested in `tests/edge-functions/`) |
| `functions/_shared/ingest-handler.ts` | Streaming 16 KB limit, SHA-256 `X-Ingest-Token` verification, deterministic dedupe webhook (`201`/`200`) |
| `functions/_shared/sync-handler.ts` | Constant-time `X-Sync-Secret`, lease renewal, monthly routing, crash-safe cross-month move |
| `functions/_shared/sheets-client.ts` | Google Sheets API v4 wrapper (pre-append `sync_tag` search, atomic `insertDimension` + mapped-cell `updateCells` + metadata) |
| `functions/_shared/google-auth.ts` & `crypto.ts` | RS256 Service Account JWT minting (`jose`), token cache, SHA-256 & constant-time compare |

## Test Suites (`vitest.config.ts`)
- `packages/shared/src/__tests__/` — `money`, `sheets`, `dedupe`, `schemas`
- `apps/mobile/src/lib/__tests__/` — `transactions`, `summary`, `offlineQueue`, `repository`
- `tests/edge-functions/` — `ingest-apple-pay`, `sync-sheets`, `sheets-gateway-and-parity`
