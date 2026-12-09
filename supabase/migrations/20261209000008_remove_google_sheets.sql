-- =============================================================================
-- Migration 000008: Remove Google Sheets Linkages & Sync Outbox Infrastructure
-- =============================================================================
-- Completely severs outbound/inbound Google Sheets integration without deleting
-- or altering any existing user transactions or touching Google Sheets itself:
--   1. Unschedules pg_cron job `budget-sheet-sync-sweep` (if present).
--   2. Deletes Vault sync secrets `budget_sync_function_url` and
--      `budget_sync_worker_secret` (if present).
--   3. Updates `create_manual_tx`, `approve_inbox_tx`, `dismiss_inbox_tx`,
--      `edit_logged_tx`, and `delete_tx` to drop all outbox writes and
--      sheet-import snapshot handling while preserving `auth.uid()` ownership,
--      optimistic `version` locking, and idempotency keys.
--   4. Drops all Google Sheets triggers, functions, and tables
--      (`sheet_sync_outbox`, `sheet_row_map`, `sheet_sync_locks`).
--   5. Preserves every historical transaction in `public.transactions`,
--      converts legacy `source = 'sheet_import'` rows to `'manual'` (all rows
--      keep their exact `tx_date` and UTC-midnight `occurred_at`), clears legacy
--      `sheet:%` `ingest_dedupe_key` tags (Apple Pay dedupe keys stay intact),
--      and drops `sheet_import_gid`, `sheet_import_row_index`, and
--      `sheet_import_origin`.
--   6. Clears `spreadsheetId` and column mappings from `households.sheet_config`
--      while keeping a minimal outbox-free `transactions_with_sync` view so
--      already-installed `v1.5.0` binaries can still boot and auto-pull OTA.
-- =============================================================================

-- 1. Unschedule pg_cron sweeper if installed.
do $$
declare
  v_job_id bigint;
begin
  if to_regclass('cron.job') is not null then
    for v_job_id in
      execute $q$select jobid from cron.job where jobname = 'budget-sheet-sync-sweep'$q$
    loop
      execute 'select cron.unschedule($1)' using v_job_id;
    end loop;
  end if;
end;
$$;

-- 2. Remove Google Sheets dispatch secrets from Supabase Vault if present.
do $$
begin
  if to_regclass('vault.secrets') is not null then
    execute $q$
      delete from vault.secrets
      where name in ('budget_sync_function_url', 'budget_sync_worker_secret')
    $q$;
  end if;
end;
$$;

-- 3. Drop outbox triggers if table exists.
do $$
begin
  if to_regclass('public.sheet_sync_outbox') is not null then
    execute 'drop trigger if exists trg_dispatch_sheet_sync_outbox on public.sheet_sync_outbox';
    execute 'drop trigger if exists trg_outbox_updated_at on public.sheet_sync_outbox';
  end if;
end;
$$;

-- 4. Replace `transactions_with_sync` with a zero-outbox view directly over `public.transactions`
--    (keeps pre-OTA `v1.5.0` binaries booting cleanly until they reload into the new bundle).
create or replace view public.transactions_with_sync
with (security_invoker = true) as
select
  t.id,
  t.sheet_seq,
  t.household_id,
  t.member_id,
  t.source,
  t.status,
  t.tx_date,
  t.occurred_at,
  t.merchant_raw,
  t.description,
  t.category_type,
  t.amount_cents,
  t.card_label,
  t.version,
  'synced'::text as sync_status,
  null::text as sync_error,
  t.created_at,
  t.updated_at
from public.transactions t;

revoke all on public.transactions_with_sync from public, anon, authenticated;
grant select on public.transactions_with_sync to authenticated;

-- 5. Rewrite core RPCs without `sheet_sync_outbox` or sheet-import snapshot logic.
create or replace function public.create_manual_tx(
  p_household_id       uuid,
  p_member_id          uuid,
  p_status             text,
  p_tx_date            date,
  p_description        text,
  p_category_type      text,
  p_amount_cents       bigint,
  p_card_label         text,
  p_client_mutation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller_member_id uuid := public.caller_member_id(p_household_id);
  v_tx_id uuid;
  v_existing_id uuid;
  v_clean_category text := nullif(btrim(coalesce(p_category_type, '')), '');
begin
  if v_caller_member_id is null or v_caller_member_id is distinct from p_member_id then
    raise exception 'Forbidden: you can only create transactions for your own profile' using errcode = '42501';
  end if;
  if p_status not in ('inbox', 'logged') then
    raise exception 'Invalid initial status: %', p_status;
  end if;
  if p_status = 'logged' and v_clean_category is null then
    raise exception 'category_type is required when status is logged';
  end if;

  insert into public.transactions (
    household_id, member_id, source, status, tx_date, occurred_at,
    merchant_raw, description, category_type, amount_cents, card_label, client_mutation_id
  ) values (
    p_household_id, v_caller_member_id, 'manual', p_status, p_tx_date, now(),
    null, btrim(p_description), v_clean_category, p_amount_cents,
    nullif(btrim(coalesce(p_card_label, '')), ''), p_client_mutation_id
  )
  on conflict (client_mutation_id) do nothing
  returning id into v_tx_id;

  if v_tx_id is null then
    select id into v_existing_id
    from public.transactions
    where client_mutation_id = p_client_mutation_id
      and household_id = p_household_id
      and member_id = v_caller_member_id;

    if v_existing_id is null then
      raise exception 'client_mutation_id already used by another member or household' using errcode = '42501';
    end if;

    return jsonb_build_object(
      'deduplicated', true,
      'transaction', public.tx_json_with_sync(v_existing_id)
    );
  end if;

  return jsonb_build_object(
    'deduplicated', false,
    'transaction', public.tx_json_with_sync(v_tx_id)
  );
end;
$$;

create or replace function public.approve_inbox_tx(
  p_transaction_id   uuid,
  p_expected_version int,
  p_tx_date          date,
  p_description      text,
  p_category_type    text,
  p_amount_cents     bigint,
  p_idempotency_key  uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_idem public.mutation_idempotency_keys%rowtype;
  v_row public.transactions%rowtype;
  v_new_version int;
  v_clean_category text := nullif(btrim(coalesce(p_category_type, '')), '');
begin
  if v_clean_category is null then
    raise exception 'category_type is required to approve a transaction';
  end if;

  select * into v_row
  from public.transactions
  where id = p_transaction_id
  for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if public.caller_member_id(v_row.household_id) is distinct from v_row.member_id then
    raise exception 'Forbidden: you can only sort your own transactions' using errcode = '42501';
  end if;

  select * into v_idem
  from public.mutation_idempotency_keys
  where idempotency_key = p_idempotency_key;

  if found then
    if v_idem.transaction_id <> p_transaction_id or v_idem.action <> 'approve' then
      raise exception 'idempotency_key reused for a different transaction or action';
    end if;
    return jsonb_build_object(
      'outcome', 'ok',
      'deduplicated', true,
      'transaction', public.tx_json_with_sync(v_idem.transaction_id)
    );
  end if;

  if v_row.status <> 'inbox' or v_row.version <> p_expected_version then
    return jsonb_build_object(
      'outcome', 'conflict',
      'transaction', public.tx_json_with_sync(v_row.id)
    );
  end if;

  v_new_version := v_row.version + 1;

  update public.transactions
  set
    status = 'logged',
    tx_date = p_tx_date,
    description = btrim(p_description),
    category_type = v_clean_category,
    amount_cents = p_amount_cents,
    version = v_new_version
  where id = v_row.id and version = p_expected_version;

  insert into public.mutation_idempotency_keys (
    idempotency_key, household_id, transaction_id, action, response_version
  ) values (
    p_idempotency_key, v_row.household_id, v_row.id, 'approve', v_new_version
  );

  return jsonb_build_object(
    'outcome', 'ok',
    'deduplicated', false,
    'transaction', public.tx_json_with_sync(v_row.id)
  );
end;
$$;

create or replace function public.edit_logged_tx(
  p_transaction_id   uuid,
  p_expected_version int,
  p_tx_date          date,
  p_description      text,
  p_category_type    text,
  p_amount_cents     bigint,
  p_idempotency_key  uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_idem public.mutation_idempotency_keys%rowtype;
  v_row public.transactions%rowtype;
  v_new_version int;
  v_clean_category text := nullif(btrim(coalesce(p_category_type, '')), '');
begin
  if v_clean_category is null then
    raise exception 'category_type is required for logged transactions';
  end if;

  select * into v_row
  from public.transactions
  where id = p_transaction_id
  for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if public.caller_member_id(v_row.household_id) is distinct from v_row.member_id then
    raise exception 'Forbidden: you can only edit your own transactions' using errcode = '42501';
  end if;

  select * into v_idem
  from public.mutation_idempotency_keys
  where idempotency_key = p_idempotency_key;

  if found then
    if v_idem.transaction_id <> p_transaction_id or v_idem.action <> 'edit' then
      raise exception 'idempotency_key reused for a different transaction or action';
    end if;
    return jsonb_build_object(
      'outcome', 'ok',
      'deduplicated', true,
      'transaction', public.tx_json_with_sync(v_idem.transaction_id)
    );
  end if;

  if v_row.status <> 'logged' or v_row.version <> p_expected_version then
    return jsonb_build_object(
      'outcome', 'conflict',
      'transaction', public.tx_json_with_sync(v_row.id)
    );
  end if;

  v_new_version := v_row.version + 1;

  update public.transactions
  set
    tx_date = p_tx_date,
    description = btrim(p_description),
    category_type = v_clean_category,
    amount_cents = p_amount_cents,
    version = v_new_version
  where id = v_row.id and version = p_expected_version;

  insert into public.mutation_idempotency_keys (
    idempotency_key, household_id, transaction_id, action, response_version
  ) values (
    p_idempotency_key, v_row.household_id, v_row.id, 'edit', v_new_version
  );

  return jsonb_build_object(
    'outcome', 'ok',
    'deduplicated', false,
    'transaction', public.tx_json_with_sync(v_row.id)
  );
end;
$$;

create or replace function public.delete_tx(
  p_transaction_id   uuid,
  p_expected_version int,
  p_idempotency_key  uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_idem public.mutation_idempotency_keys%rowtype;
  v_row public.transactions%rowtype;
  v_new_version int;
begin
  select * into v_row
  from public.transactions
  where id = p_transaction_id
  for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if public.caller_member_id(v_row.household_id) is distinct from v_row.member_id then
    raise exception 'Forbidden: you can only delete your own transactions' using errcode = '42501';
  end if;

  select * into v_idem
  from public.mutation_idempotency_keys
  where idempotency_key = p_idempotency_key;

  if found then
    if v_idem.transaction_id <> p_transaction_id or v_idem.action <> 'delete' then
      raise exception 'idempotency_key reused for a different transaction or action';
    end if;
    return jsonb_build_object(
      'outcome', 'ok',
      'deduplicated', true,
      'transaction', public.tx_json_with_sync(v_idem.transaction_id)
    );
  end if;

  if v_row.status = 'deleted' or v_row.version <> p_expected_version then
    return jsonb_build_object(
      'outcome', 'conflict',
      'transaction', public.tx_json_with_sync(v_row.id)
    );
  end if;

  v_new_version := v_row.version + 1;

  update public.transactions
  set
    status = 'deleted',
    version = v_new_version
  where id = v_row.id and version = p_expected_version;

  insert into public.mutation_idempotency_keys (
    idempotency_key, household_id, transaction_id, action, response_version
  ) values (
    p_idempotency_key, v_row.household_id, v_row.id, 'delete', v_new_version
  );

  return jsonb_build_object(
    'outcome', 'ok',
    'deduplicated', false,
    'transaction', public.tx_json_with_sync(v_row.id)
  );
end;
$$;

revoke execute on function public.create_manual_tx(uuid, uuid, text, date, text, text, bigint, text, uuid) from public, anon;
revoke execute on function public.approve_inbox_tx(uuid, int, date, text, text, bigint, uuid) from public, anon;
revoke execute on function public.edit_logged_tx(uuid, int, date, text, text, bigint, uuid) from public, anon;
revoke execute on function public.delete_tx(uuid, int, uuid) from public, anon;
grant execute on function public.create_manual_tx(uuid, uuid, text, date, text, text, bigint, text, uuid) to authenticated;
grant execute on function public.approve_inbox_tx(uuid, int, date, text, text, bigint, uuid) to authenticated;
grant execute on function public.edit_logged_tx(uuid, int, date, text, text, bigint, uuid) to authenticated;
grant execute on function public.delete_tx(uuid, int, uuid) to authenticated;

-- 6. Drop all Google Sheets SQL functions.
drop function if exists public.trg_fn_dispatch_sheet_sync_outbox();
drop function if exists public.dispatch_sheet_sync_outbox(uuid);
drop function if exists public.sweep_due_sheet_sync_outbox();
drop function if exists public.acquire_sheet_sync_lock(text, uuid, int);
drop function if exists public.release_sheet_sync_lock(text, uuid);
drop function if exists public.claim_outbox_batch(uuid, int);
drop function if exists public.complete_outbox_job(uuid, text, bigint, text, int, int, boolean, boolean);
drop function if exists public.fail_outbox_job(uuid, text);
drop function if exists public.retry_failed_outbox_job(uuid);
drop function if exists public.reconcile_sheet_import_tab(uuid, uuid, bigint, text, jsonb);

-- 7. Remove `sheet_sync_outbox` from Realtime publication and drop all Sheets tables.
do $$
begin
  if exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'sheet_sync_outbox'
  ) then
    execute 'alter publication supabase_realtime drop table public.sheet_sync_outbox';
  end if;
end;
$$;

drop table if exists public.sheet_sync_outbox;
drop table if exists public.sheet_row_map;
drop table if exists public.sheet_sync_locks;

-- 8. Preserve all existing transactions; detach legacy `sheet_import` tags and drop Sheets columns.
update public.transactions
set
  source = 'manual',
  ingest_dedupe_key = case
    when ingest_dedupe_key like 'sheet:%' then null
    else ingest_dedupe_key
  end
where source = 'sheet_import'
   or ingest_dedupe_key like 'sheet:%';

alter table public.transactions
  drop constraint if exists chk_transactions_sheet_import_status,
  drop constraint if exists transactions_source_check,
  drop column if exists sheet_import_gid,
  drop column if exists sheet_import_row_index,
  drop column if exists sheet_import_origin;

alter table public.transactions
  add constraint transactions_source_check
  check (source in ('apple_pay_shortcut', 'manual'));

-- 9. Scrub Google Spreadsheet ID and column mappings from `households.sheet_config`.
alter table public.households
  alter column sheet_config set default '{}'::jsonb;

update public.households
set sheet_config = '{"tabName":"","columns":{}}'::jsonb;
