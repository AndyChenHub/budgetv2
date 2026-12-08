-- =============================================================================
-- Migration 000004: Read-Only Historical Google Sheets Pull (`sheet_import`)
-- =============================================================================
-- Adds support for pulling historical rows from each member's monthly Google
-- Sheets tab (`{Mmm}{YY} {code}`, columns J:M) into `public.transactions` with:
--   - `source = 'sheet_import'` (never enqueues `sheet_sync_outbox` rows)
--   - `sheet_import_gid` column + partial index for idempotent per-tab reconciliation
--   - `transactions_with_sync` reporting `sync_status = 'synced'` for imported rows
--   - `service_role`-only `reconcile_sheet_import_tab(...)` RPC guarded by a
--     PgBouncer-safe transaction-scoped advisory lock (`pg_advisory_xact_lock`)
--   - Server-side read-only guard on `edit_logged_tx` and `delete_tx` so imported
--     rows cannot be edited in-app and accidentally duplicated back to Sheets
-- =============================================================================

-- 1. Allow `source = 'sheet_import'` alongside `'apple_pay_shortcut'` and `'manual'`.
alter table public.transactions
  drop constraint if exists transactions_source_check;

alter table public.transactions
  add constraint transactions_source_check
    check (source in ('apple_pay_shortcut', 'manual', 'sheet_import'));

alter table public.transactions
  drop constraint if exists chk_transactions_sheet_import_status;

alter table public.transactions
  add constraint chk_transactions_sheet_import_status
    check (source <> 'sheet_import' or status in ('logged', 'deleted'));

-- 2. Track originating Google Sheet tab gid on imported historical rows.
alter table public.transactions
  add column if not exists sheet_import_gid bigint
    check (sheet_import_gid is null or sheet_import_gid >= 0);

create index if not exists idx_tx_sheet_import_tab
  on public.transactions (household_id, member_id, sheet_import_gid)
  where source = 'sheet_import' and status = 'logged';

-- 3. Update `transactions_with_sync` so imported sheet rows report `synced`.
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
  case
    when t.source = 'sheet_import' then 'synced'
    else coalesce(
      case ob.status
        when 'done' then 'synced'
        when 'pending' then 'pending'
        when 'processing' then 'processing'
        when 'failed' then 'failed'
      end,
      'not_synced'
    )
  end as sync_status,
  ob.last_error as sync_error,
  t.created_at,
  t.updated_at
from public.transactions t
left join lateral (
  select o.status, o.last_error
  from public.sheet_sync_outbox o
  where o.transaction_id = t.id
  order by o.created_at desc, o.target_version desc
  limit 1
) ob on true;

revoke all on public.transactions_with_sync from public, anon, authenticated;
grant select on public.transactions_with_sync to authenticated;

-- 4. Atomic, idempotent per-tab sheet import reconciliation (service_role only).
create or replace function public.reconcile_sheet_import_tab(
  p_household_id uuid,
  p_member_id    uuid,
  p_sheet_gid    bigint,
  p_tab_title    text,
  p_rows         jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member_ok boolean;
  v_row_count int;
  v_inserted int := 0;
  v_restored int := 0;
  v_removed int := 0;
  v_active_keys text[] := array[]::text[];
  v_clean_tab text := nullif(left(btrim(coalesce(p_tab_title, '')), 100), '');
begin
  if p_sheet_gid is null or p_sheet_gid < 0 then
    raise exception 'p_sheet_gid must be a non-negative integer';
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'p_rows must be a JSON array';
  end if;

  v_row_count := jsonb_array_length(p_rows);
  if v_row_count > 2000 then
    raise exception 'Too many rows in single tab reconciliation (max 2000, got %)', v_row_count;
  end if;

  select exists(
    select 1
    from public.members m
    where m.id = p_member_id
      and m.household_id = p_household_id
      and m.is_active = true
  ) into v_member_ok;

  if not v_member_ok then
    raise exception 'Member not found or inactive in household';
  end if;

  -- Serialize concurrent pulls of the exact same (household, member, tab) cleanly under PgBouncer.
  perform pg_advisory_xact_lock(
    hashtextextended(p_household_id::text || ':' || p_member_id::text || ':' || p_sheet_gid::text, 0)
  );

  with parsed as (
    select
      btrim(elem->>'dedupe_key') as dedupe_key,
      (elem->>'tx_date')::date as tx_date,
      left(btrim(elem->>'description'), 200) as description,
      coalesce(nullif(left(btrim(elem->>'category_type'), 80), ''), 'UNCATEGORISED') as category_type,
      (elem->>'amount_cents')::bigint as amount_cents
    from jsonb_array_elements(p_rows) as elem
    where nullif(btrim(elem->>'dedupe_key'), '') is not null
      and nullif(btrim(elem->>'description'), '') is not null
      and (elem->>'amount_cents')::bigint <> 0
      and (elem->>'amount_cents')::bigint between -9999999999 and 9999999999
  ),
  deduped as (
    select distinct on (dedupe_key)
      dedupe_key,
      tx_date,
      description,
      category_type,
      amount_cents
    from parsed
    order by dedupe_key
  ),
  restored as (
    update public.transactions t
    set
      status = 'logged',
      tx_date = d.tx_date,
      description = d.description,
      category_type = d.category_type,
      amount_cents = d.amount_cents,
      card_label = v_clean_tab,
      sheet_import_gid = p_sheet_gid
    from deduped d
    where t.ingest_dedupe_key = d.dedupe_key
      and t.household_id = p_household_id
      and t.member_id = p_member_id
      and t.source = 'sheet_import'
      and t.status <> 'logged'
    returning t.ingest_dedupe_key
  ),
  inserted as (
    insert into public.transactions (
      household_id,
      member_id,
      source,
      status,
      tx_date,
      occurred_at,
      merchant_raw,
      description,
      category_type,
      amount_cents,
      card_label,
      ingest_dedupe_key,
      sheet_import_gid
    )
    select
      p_household_id,
      p_member_id,
      'sheet_import',
      'logged',
      d.tx_date,
      (d.tx_date::timestamp at time zone 'UTC'),
      null,
      d.description,
      d.category_type,
      d.amount_cents,
      v_clean_tab,
      d.dedupe_key,
      p_sheet_gid
    from deduped d
    where not exists (
      select 1 from restored r where r.ingest_dedupe_key = d.dedupe_key
    )
    on conflict (ingest_dedupe_key) do nothing
    returning id
  )
  select
    (select count(*) from inserted),
    (select count(*) from restored),
    coalesce((select array_agg(dedupe_key) from deduped), array[]::text[])
  into v_inserted, v_restored, v_active_keys;

  -- Soft-delete previously imported rows from this exact tab that were edited or removed in Sheets.
  -- Never touches `manual` or `apple_pay_shortcut` rows, and never enqueues outbox deletes.
  update public.transactions
  set status = 'deleted'
  where household_id = p_household_id
    and member_id = p_member_id
    and source = 'sheet_import'
    and sheet_import_gid = p_sheet_gid
    and status = 'logged'
    and not (ingest_dedupe_key = any(v_active_keys));

  get diagnostics v_removed = row_count;

  return jsonb_build_object(
    'inserted', v_inserted,
    'restored', v_restored,
    'removed', v_removed,
    'active', coalesce(array_length(v_active_keys, 1), 0)
  );
end;
$$;

revoke execute on function public.reconcile_sheet_import_tab(uuid, uuid, bigint, text, jsonb) from public, anon, authenticated;
grant execute on function public.reconcile_sheet_import_tab(uuid, uuid, bigint, text, jsonb) to service_role;

-- 5. Guard `edit_logged_tx` and `delete_tx` so imported sheet rows remain read-only
--    (prevents enqueuing outbox updates that would duplicate untagged historical rows).
create or replace function public.caller_member_id(p_household_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select m.id
  from public.members m
  where m.household_id = p_household_id
    and m.auth_user_id = (select auth.uid())
    and m.is_active = true
  limit 1;
$$;

revoke execute on function public.caller_member_id(uuid) from public, anon;
grant execute on function public.caller_member_id(uuid) to authenticated;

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

  if v_row.source = 'sheet_import' then
    raise exception 'Imported Google Sheets rows are read-only in the app. Edit in Google Sheets and pull again.' using errcode = '42501';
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
  set tx_date = p_tx_date, description = btrim(p_description),
      category_type = v_clean_category, amount_cents = p_amount_cents, version = v_new_version
  where id = v_row.id and version = p_expected_version;

  insert into public.mutation_idempotency_keys (
    idempotency_key, household_id, transaction_id, action, response_version
  ) values (
    p_idempotency_key, v_row.household_id, v_row.id, 'edit', v_new_version
  );

  insert into public.sheet_sync_outbox (household_id, transaction_id, op, target_version)
  values (v_row.household_id, v_row.id, 'update', v_new_version);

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

  if v_row.source = 'sheet_import' then
    raise exception 'Imported Google Sheets rows are read-only in the app. Delete in Google Sheets and pull again.' using errcode = '42501';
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
  set status = 'deleted', version = v_new_version
  where id = v_row.id and version = p_expected_version;

  insert into public.mutation_idempotency_keys (
    idempotency_key, household_id, transaction_id, action, response_version
  ) values (
    p_idempotency_key, v_row.household_id, v_row.id, 'delete', v_new_version
  );

  if v_row.status = 'logged' then
    insert into public.sheet_sync_outbox (household_id, transaction_id, op, target_version)
    values (v_row.household_id, v_row.id, 'delete', v_new_version);
  end if;

  return jsonb_build_object(
    'outcome', 'ok',
    'deduplicated', false,
    'transaction', public.tx_json_with_sync(v_row.id)
  );
end;
$$;

revoke execute on function public.edit_logged_tx(uuid, int, date, text, text, bigint, uuid) from public, anon;
revoke execute on function public.delete_tx(uuid, int, uuid) from public, anon;
grant execute on function public.edit_logged_tx(uuid, int, date, text, text, bigint, uuid) to authenticated;
grant execute on function public.delete_tx(uuid, int, uuid) to authenticated;
