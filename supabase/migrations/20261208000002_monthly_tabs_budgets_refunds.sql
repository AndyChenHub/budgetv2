-- =============================================================================
-- Migration 000002: Monthly per-member tab routing, category budgets, refunds
-- =============================================================================

-- 1. Member sheet tab code (e.g. 'AQ', 'AC') and editable monthly category budget caps (cents)
alter table public.members
  add column if not exists sheet_code text not null default ''
    check (sheet_code = '' or sheet_code ~ '^[A-Za-z0-9]{1,12}$');

alter table public.members
  add column if not exists category_budgets jsonb not null default '{}'::jsonb
    check (jsonb_typeof(category_budgets) = 'object');

create unique index if not exists idx_members_household_sheet_code
  on public.members (household_id, lower(sheet_code))
  where sheet_code <> '';

-- Append new safe columns to `members_public` (still strictly omits `ingest_token_hash`).
create or replace view public.members_public as
select
  id,
  household_id,
  auth_user_id,
  display_name,
  avatar_color,
  is_active,
  created_at,
  sheet_code,
  category_budgets
from public.members;

grant select on public.members_public to anon, authenticated;

-- 2. Align default categories to the 8 exact uppercase workbook categories (SUMIF match)
alter table public.households
  alter column categories set default array[
    'SHOPPING',
    'GROCERIES',
    'DINING OUT',
    'ENTERTAINMENT',
    'TRAVEL',
    'PERSONAL CARE',
    'AUTO',
    'UNCATEGORISED'
  ];

-- 3. Allow negative refund / credit-voucher amounts while still forbidding zero
do $$
declare
  v_conname text;
begin
  for v_conname in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'transactions'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%amount_cents > 0%'
  loop
    execute format('alter table public.transactions drop constraint %I', v_conname);
  end loop;
end;
$$;

alter table public.transactions
  drop constraint if exists chk_transactions_amount_cents_nonzero;

alter table public.transactions
  add constraint chk_transactions_amount_cents_nonzero
    check (amount_cents <> 0 and abs(amount_cents) <= 9999999999);

-- 4. Update `claim_outbox_batch` to include `member_sheet_code` for monthly tab routing
drop function if exists public.claim_outbox_batch(uuid, int);

create function public.claim_outbox_batch(
  p_household_id uuid,
  p_limit        int default 25
)
returns table (
  job_id            uuid,
  household_id      uuid,
  transaction_id    uuid,
  op                text,
  target_version    int,
  attempt_count     int,
  max_attempts      int,
  sheet_seq         bigint,
  member_sheet_code text,
  tx_date           date,
  description       text,
  category_type     text,
  amount_cents      bigint,
  tx_status         text,
  tx_version        int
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
    t.version as tx_version
  from updated u
  join public.transactions t on t.id = u.transaction_id
  join public.members m on m.id = t.member_id
  order by u.created_at asc, u.target_version asc;
end;
$$;

revoke execute on function public.claim_outbox_batch(uuid, int) from public, anon, authenticated;

-- 5. Update `complete_outbox_job` so cross-month tab moves update `sheet_gid` cleanly
create or replace function public.complete_outbox_job(
  p_job_id           uuid,
  p_spreadsheet_id   text,
  p_sheet_gid        bigint,
  p_sync_tag         text,
  p_sheet_row_number int,
  p_synced_version   int,
  p_remove_mapping   boolean default false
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
end;
$$;

revoke execute on function public.complete_outbox_job(uuid, text, bigint, text, int, int, boolean) from public, anon, authenticated;

-- 6. Client RPC to update a single monthly category budget cap (integer cents)
-- NOTE (Production Auth checklist): When enabling Supabase Auth, REVOKE EXECUTE
-- from `public, anon` and verify caller `auth.uid()` belongs to target household.
create or replace function public.set_member_category_budget(
  p_member_id     uuid,
  p_category_type text,
  p_budget_cents  bigint
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cat text := btrim(coalesce(p_category_type, ''));
  v_updated public.members_public%rowtype;
begin
  if char_length(v_cat) < 1 or char_length(v_cat) > 80 then
    raise exception 'category_type must be 1..80 characters';
  end if;
  if p_budget_cents is null or p_budget_cents < 0 or p_budget_cents > 9999999999 then
    raise exception 'budget_cents must be between 0 and 9999999999';
  end if;

  update public.members
  set category_budgets = jsonb_set(
    coalesce(category_budgets, '{}'::jsonb),
    array[v_cat],
    to_jsonb(p_budget_cents),
    true
  )
  where id = p_member_id and is_active = true;

  if not found then
    raise exception 'Active member not found';
  end if;

  select * into v_updated from public.members_public where id = p_member_id;
  return to_jsonb(v_updated);
end;
$$;
