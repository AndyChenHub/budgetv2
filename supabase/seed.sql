-- =============================================================================
-- Seed data for initial household setup (no personal financial amounts included;
-- configure each member's monthly category budget caps in-app on the Summary tab).
--
-- IMPORTANT: Replace the placeholder SHA-256 token hashes below and set
-- `is_active = true` before enabling Apple Pay webhook ingestion!
-- Generate a 32-byte random token + SHA-256 hash in PowerShell:
--   $bytes = New-Object byte[] 32
--   [Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
--   $token = [Convert]::ToHexString($bytes).ToLower()
--   $hash  = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($token))).ToLower()
--   "TOKEN (put in iOS Shortcut): $token"
--   "HASH  (put in members.ingest_token_hash): $hash"
-- =============================================================================

insert into public.households (id, name, currency_code, categories, sheet_config)
values (
  '00000000-0000-4000-8000-000000000001',
  'Household Budget',
  'AUD',
  array[
    'SHOPPING',
    'GROCERIES',
    'DINING OUT',
    'ENTERTAINMENT',
    'TRAVEL',
    'PERSONAL CARE',
    'AUTO',
    'UNCATEGORISED'
  ],
  '{
    "spreadsheetId": "1MKB4Z9grRqxhlQsW4uMg8wGWnQU_-A0idoMVQaFt1gs",
    "tabRoutingMode": "monthly_member",
    "sheetGid": 1364416681,
    "tabName": "budget",
    "headerRowCount": 37,
    "headerMarker": "DATE",
    "footerMarker": "Total",
    "autoInsertAboveTotal": true,
    "columns": {
      "date": "J",
      "transaction": "K",
      "type": "L",
      "amount": "M"
    },
    "dateMode": "serial",
    "amountSign": "positive",
    "trackingMode": "developer_metadata",
    "deleteMode": "clear_mapped_cells",
    "verifiedLayout": true
  }'::jsonb
)
on conflict (id) do nothing;

-- Placeholder disabled hashes (replace with real SHA-256 digests and set is_active = true)
insert into public.members (
  id, household_id, display_name, sheet_code, category_budgets, avatar_color, ingest_token_hash, is_active
)
values
  (
    '00000000-0000-4000-8000-000000000010',
    '00000000-0000-4000-8000-000000000001',
    'Annie',
    'AQ',
    '{}'::jsonb,
    '#0F766E',
    '0000000000000000000000000000000000000000000000000000000000000001',
    false
  ),
  (
    '00000000-0000-4000-8000-000000000011',
    '00000000-0000-4000-8000-000000000001',
    'Andrew',
    'AC',
    '{}'::jsonb,
    '#2563EB',
    '0000000000000000000000000000000000000000000000000000000000000002',
    false
  )
on conflict (id) do nothing;
