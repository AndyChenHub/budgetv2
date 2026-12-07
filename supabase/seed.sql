-- =============================================================================
-- Seed data for initial household setup.
-- IMPORTANT: Replace the placeholder SHA-256 token hashes below before deploying!
-- Generate a 32-byte random token + SHA-256 hash in PowerShell:
--   $bytes = New-Object byte[] 32
--   [Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
--   $token = [Convert]::ToHexString($bytes).ToLower()
--   $hash  = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($token))).ToLower()
--   "TOKEN (put in iOS Shortcut): $token"
--   "HASH  (put in members.ingest_token_hash): $hash"
-- =============================================================================

insert into public.households (id, name, currency_code, sheet_config)
values (
  '00000000-0000-4000-8000-000000000001',
  'Household Budget',
  'AUD',
  '{
    "spreadsheetId": "1MKB4Z9grRqxhlQsW4uMg8wGWnQU_-A0idoMVQaFt1gs",
    "sheetGid": 1364416681,
    "tabName": "budget",
    "headerRowCount": 1,
    "columns": {
      "date": "A",
      "transaction": "B",
      "type": "C",
      "amount": "D"
    },
    "dateMode": "serial",
    "amountSign": "positive",
    "trackingMode": "developer_metadata",
    "deleteMode": "clear_mapped_cells",
    "verifiedLayout": false
  }'::jsonb
)
on conflict (id) do nothing;

-- Placeholder disabled hashes (replace with real SHA-256 digests and set is_active = true)
insert into public.members (id, household_id, display_name, avatar_color, ingest_token_hash, is_active)
values
  (
    '00000000-0000-4000-8000-000000000010',
    '00000000-0000-4000-8000-000000000001',
    'Andy',
    '#0F766E',
    '0000000000000000000000000000000000000000000000000000000000000001',
    false
  ),
  (
    '00000000-0000-4000-8000-000000000011',
    '00000000-0000-4000-8000-000000000001',
    'Partner',
    '#2563EB',
    '0000000000000000000000000000000000000000000000000000000000000002',
    false
  )
on conflict (id) do nothing;
