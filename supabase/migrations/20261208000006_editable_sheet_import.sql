-- =============================================================================
-- Migration 000006: Editable Historical Google Sheets Rows (`sheet_import`)
-- =============================================================================
-- Allows members to edit or delete their own imported historical transactions
-- (`source = 'sheet_import'`) in the app and mirror those changes back to
-- Google Sheets safely WITHOUT duplicating untagged legacy rows:
--   1. Adds `sheet_import_row_index` (0-based row hint populated by `pull-sheets`)
--      and `sheet_import_origin` (JSONB snapshot of the pre-edit sheet row).
--   2. Updates `reconcile_sheet_import_tab(...)` to persist and refresh
--      `sheet_import_row_index` when rows shift.
--   3. Updates `edit_logged_tx(...)` and `delete_tx(...)` (preserving strict
--      `auth.uid()` ownership, optimistic `version` locking, and idempotency):
--        - On first edit/delete of a `sheet_import` row, records the original
--          `sheet_import_origin` snapshot, promotes `source` to `'manual'` so
--          concurrent pulls never soft-delete the edited row, keeps the
--          `sheet:...` `ingest_dedupe_key` locked while sync is in flight, and
--          enqueues an `update` / `delete` outbox job.
--   4. Updates `claim_outbox_batch(...)` to return `sheet_import_origin`.
--   5. Updates `complete_outbox_job(...)` with `p_clear_import_origin` to clear
--      `sheet_import_origin` and release the `sheet:%` `ingest_dedupe_key` ONLY
--      after `sync-sheets` has tagged, moved, or cleared the original Sheet row.
-- =============================================================================

-- 1. Columns on `public.transactions`
alter table public.transactions
  add column if not exists sheet_import_row_index int
    check (sheet_import_row_index is null or sheet_import_row_index >= 0);

alter table public.transactions
  add column if not exists sheet_import_origin jsonb
    check (sheet_import_origin is null or jsonb_typeof(sheet_import_origin) = 'object');

-- 2. Keep `transactions_with_sync` accurate if a `sheet_import` row ever has an outbox entry.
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
    when t.source = 'sheet_import' and ob.status is null then 'synced'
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

-- 3. Update `reconcile_sheet_import_tab` to store & refresh `sheet_import_row_index`.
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

  perform pg_advisory_xact_lock(
    hashtextextended(p_household_id::text || ':' || p_member_id::text || ':' || p_sheet_gid::text, 0)
  );

  with parsed as (
    select
      btrim(elem->>'dedupe_key') as dedupe_key,
      (elem->>'tx_date')::date as tx_date,
      left(btrim(elem->>'description'), 200) as description,
      coalesce(nullif(left(btrim(elem->>'category_type'), 80), ''), 'UNCATEGORISED') as category_type,
      (elem->>'amount_cents')::bigint as amount_cents,
      case
        when (elem ? 'row_index')
          and (elem->>'row_index') ~ '^\d{1,7}$'
          and (elem->>'row_index')::int >= 0
        then (elem->>'row_index')::int
        else null
      end as row_index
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
      amount_cents,
      row_index
    from parsed
    order by dedupe_key
  ),
  refreshed_positions as (
    update public.transactions t
    set
      sheet_import_row_index = d.row_index,
      card_label = v_clean_tab
    from deduped d
    where t.ingest_dedupe_key = d.dedupe_key
      and t.household_id = p_household_id
      and t.member_id = p_member_id
      and t.source = 'sheet_import'
      and t.status = 'logged'
      and (
        t.sheet_import_row_index is distinct from d.row_index
        or t.card_label is distinct from v_clean_tab
      )
    returning t.id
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
      sheet_import_gid = p_sheet_gid,
      sheet_import_row_index = d.row_index,
      sheet_import_origin = null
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
      sheet_import_gid,
      sheet_import_row_index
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
      p_sheet_gid,
      d.row_index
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

  -- Soft-delete previously imported (unpromoted) rows that were removed in Sheets.
  -- Promoted rows (`source = 'manual'`) are managed by app + `sync-sheets` metadata.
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

-- 4. Allow editing own `sheet_import` rows (captures original snapshot + promotes to app-tracked).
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
  v_origin jsonb;
  v_next_source text;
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
  v_origin := v_row.sheet_import_origin;
  v_next_source := v_row.source;

  if v_row.source = 'sheet_import' then
    if v_origin is null then
      v_origin := jsonb_build_object(
        'sheet_gid', v_row.sheet_import_gid,
        'tx_date', v_row.tx_date::text,
        'description', v_row.description,
        'category_type', coalesce(v_row.category_type, 'UNCATEGORISED'),
        'amount_cents', v_row.amount_cents,
        'row_index', v_row.sheet_import_row_index
      );
    end if;
    v_next_source := 'manual';
  end if;

  update public.transactions
  set
    source = v_next_source,
    tx_date = p_tx_date,
    description = btrim(p_description),
    category_type = v_clean_category,
    amount_cents = p_amount_cents,
    sheet_import_origin = v_origin,
    version = v_new_version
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

-- 5. Allow deleting own `sheet_import` rows (captures original snapshot + clears J:M via outbox).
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
  v_origin jsonb;
  v_next_source text;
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
  v_origin := v_row.sheet_import_origin;
  v_next_source := v_row.source;

  if v_row.source = 'sheet_import' then
    if v_origin is null then
      v_origin := jsonb_build_object(
        'sheet_gid', v_row.sheet_import_gid,
        'tx_date', v_row.tx_date::text,
        'description', v_row.description,
        'category_type', coalesce(v_row.category_type, 'UNCATEGORISED'),
        'amount_cents', v_row.amount_cents,
        'row_index', v_row.sheet_import_row_index
      );
    end if;
    v_next_source := 'manual';
  end if;

  update public.transactions
  set
    source = v_next_source,
    status = 'deleted',
    sheet_import_origin = v_origin,
    version = v_new_version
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

-- 6. Expose `sheet_import_origin` to `sync-sheets` worker via `claim_outbox_batch`.
drop function if exists public.claim_outbox_batch(uuid, int);

create function public.claim_outbox_batch(
  p_household_id uuid,
  p_limit        int default 25
)
returns table (
  job_id              uuid,
  household_id        uuid,
  transaction_id      uuid,
  op                  text,
  target_version      int,
  attempt_count       int,
  max_attempts        int,
  sheet_seq           bigint,
  member_sheet_code   text,
  tx_date             date,
  description         text,
  category_type       text,
  amount_cents        bigint,
  tx_status           text,
  tx_version          int,
  sheet_import_origin jsonb
)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with picked as (
    select o.id
    from public.sheet_sync_outbox o
    where o.household_id = p_household_id
      and (
        (o.status = 'pending' and o.next_attempt_at <= now())
        or (o.status = 'processing' and o.locked_at < now() - interval '2 minutes')
      )
    order by o.created_at asc, o.target_version asc
    limit greatest(1, least(p_limit, 100))
    for update skip locked
  ),
  updated as (
    update public.sheet_sync_outbox o
    set status = 'processing', locked_at = now()
    from picked
    where o.id = picked.id
    returning o.*
  )
  select
    u.id as job_id,
    u.household_id,
    u.transaction_id,
    u.op,
    u.target_version,
    u.attempt_count,
    u.max_attempts,
    t.sheet_seq,
    m.sheet_code as member_sheet_code,
    t.tx_date,
    t.description,
    t.category_type,
    t.amount_cents,
    t.status as tx_status,
    t.version as tx_version,
    t.sheet_import_origin
  from updated u
  join public.transactions t on t.id = u.transaction_id
  join public.members m on m.id = t.member_id
  order by u.created_at asc, u.target_version asc;
end;
$$;

revoke execute on function public.claim_outbox_batch(uuid, int) from public, anon, authenticated;
grant execute on function public.claim_outbox_batch(uuid, int) to service_role;

-- 7. Update `complete_outbox_job` to release `sheet_import_origin` & `sheet:%` dedupe key
--    once the row is tagged/moved/cleared in Google Sheets.
drop function if exists public.complete_outbox_job(uuid, text, bigint, text, int, int, boolean);

create function public.complete_outbox_job(
  p_job_id              uuid,
  p_spreadsheet_id      text,
  p_sheet_gid           bigint,
  p_sync_tag            text,
  p_sheet_row_number    int,
  p_synced_version      int,
  p_remove_mapping      boolean default false,
  p_clear_import_origin boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tx_id uuid;
begin
  update public.sheet_sync_outbox
  set status = 'done', locked_at = null, last_error = null
  where id = p_job_id
  returning transaction_id into v_tx_id;

  if v_tx_id is null then
    return;
  end if;

  if p_remove_mapping then
    delete from public.sheet_row_map where transaction_id = v_tx_id;
  elsif p_sheet_row_number is not null then
    insert into public.sheet_row_map (
      transaction_id, spreadsheet_id, sheet_gid, sync_tag, sheet_row_number, synced_version, synced_at
    ) values (
      v_tx_id, p_spreadsheet_id, p_sheet_gid, p_sync_tag, p_sheet_row_number, p_synced_version, now()
    )
    on conflict (transaction_id) do update
      set
        spreadsheet_id = excluded.spreadsheet_id,
        sheet_gid = excluded.sheet_gid,
        sheet_row_number = excluded.sheet_row_number,
        synced_version = greatest(public.sheet_row_map.synced_version, excluded.synced_version),
        synced_at = now();
  end if;

  if p_clear_import_origin then
    update public.transactions
    set
      sheet_import_origin = null,
      sheet_import_row_index = null,
      ingest_dedupe_key = case
        when source = 'manual' and ingest_dedupe_key like 'sheet:%' then null
        else ingest_dedupe_key
      end
    where id = v_tx_id;
  end if;
end;
$$;

revoke execute on function public.complete_outbox_job(uuid, text, bigint, text, int, int, boolean, boolean) from public, anon, authenticated;
grant execute on function public.complete_outbox_job(uuid, text, bigint, text, int, int, boolean, boolean) to service_role;
