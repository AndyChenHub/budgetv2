-- =============================================================================
-- Migration 000009: Custom Categories, Recurring Monthly Items, Personal vs
-- Together Budget Scope, Shared Transaction Visibility/Editing, & Yearly Goal
-- =============================================================================
-- Preserves 100% of existing transactions (defaulting `budget_scope` to
-- 'personal') and stays backward-compatible with pre-OTA `v1.5.0` binaries via
-- defaulted trailing RPC parameters and appending `budget_scope` at the end of
-- `public.transactions_with_sync`.
-- =============================================================================

-- 1. Household customization columns: shared Together budgets & yearly savings goal.
alter table public.households
  add column if not exists shared_category_budgets jsonb not null default '{}'::jsonb,
  add column if not exists yearly_savings_goal jsonb not null default
    '{"name":"Yearly Savings Goal","targetCents":1200000,"savedOverrideCents":null,"scope":"all"}'::jsonb;

alter table public.households
  drop constraint if exists chk_households_shared_category_budgets_obj,
  add constraint chk_households_shared_category_budgets_obj
    check (jsonb_typeof(shared_category_budgets) = 'object');

alter table public.households
  drop constraint if exists chk_households_yearly_savings_goal_obj,
  add constraint chk_households_yearly_savings_goal_obj
    check (jsonb_typeof(yearly_savings_goal) = 'object');

-- Ensure 'UNCATEGORISED' exists as the protected fallback category for every household.
update public.households
set categories = array_append(categories, 'UNCATEGORISED')
where not ('UNCATEGORISED' = any(categories));

-- 2. Transaction budget scope (`personal` vs `together`).
alter table public.transactions
  add column if not exists budget_scope text not null default 'personal';

alter table public.transactions
  drop constraint if exists chk_transactions_budget_scope,
  add constraint chk_transactions_budget_scope
    check (budget_scope in ('personal', 'together'));

create index if not exists idx_transactions_household_scope_date
  on public.transactions (household_id, budget_scope, tx_date desc)
  where status in ('inbox', 'logged');

-- Append `budget_scope` at the end so `create or replace view` preserves column order.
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
  t.updated_at,
  t.budget_scope
from public.transactions t;

revoke all on public.transactions_with_sync from public, anon, authenticated;
grant select on public.transactions_with_sync to authenticated;

-- Re-bind SQL helper to pick up the appended `budget_scope` column on the view rowtype.
create or replace function public.tx_json_with_sync(p_tx_id uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
  select to_jsonb(v.*)
  from public.transactions_with_sync v
  where v.id = p_tx_id;
$$;

-- Keep each member's To Sort (`inbox`) private while letting household members
-- read each other's logged Personal and Together transactions.
drop policy if exists "auth_read_household_transactions" on public.transactions;
create policy "auth_read_household_transactions" on public.transactions
  for select to authenticated
  using (
    public.caller_member_id(household_id) is not null
    and (
      status <> 'inbox'
      or member_id = public.caller_member_id(household_id)
    )
  );

-- 3. Recurring monthly expenses and income (auto-applied monthly baseline).
create table if not exists public.recurring_items (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references public.households(id) on delete cascade,
  member_id     uuid not null references public.members(id) on delete cascade,
  kind          text not null check (kind in ('expense', 'income')),
  budget_scope  text not null default 'personal' check (budget_scope in ('personal', 'together')),
  name          text not null check (char_length(btrim(name)) between 1 and 120),
  category_type text null check (category_type is null or char_length(btrim(category_type)) between 1 and 80),
  amount_cents  bigint not null check (amount_cents > 0 and amount_cents <= 9999999999),
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint chk_recurring_income_no_category check (kind <> 'income' or category_type is null)
);

create index if not exists idx_recurring_items_household
  on public.recurring_items (household_id, kind, is_active);

drop trigger if exists trg_recurring_items_updated_at on public.recurring_items;
create trigger trg_recurring_items_updated_at
  before update on public.recurring_items
  for each row execute function public.set_updated_at();

alter table public.recurring_items enable row level security;

revoke all on table public.recurring_items from public, anon, authenticated;
grant select on table public.recurring_items to authenticated;

drop policy if exists "auth_read_household_recurring_items" on public.recurring_items;
create policy "auth_read_household_recurring_items" on public.recurring_items
  for select to authenticated
  using (public.caller_member_id(household_id) is not null);

-- Publish `households` and `recurring_items` to Realtime (neither holds secrets).
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'households'
  ) then
    execute 'alter publication supabase_realtime add table public.households';
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'recurring_items'
  ) then
    execute 'alter publication supabase_realtime add table public.recurring_items';
  end if;
end;
$$;

-- Safe projection helper for household customization RPC responses.
create or replace function public.household_json_public(p_household_id uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
  select jsonb_build_object(
    'id', h.id,
    'name', h.name,
    'currency_code', h.currency_code,
    'categories', h.categories,
    'shared_category_budgets', h.shared_category_budgets,
    'yearly_savings_goal', h.yearly_savings_goal,
    'created_at', h.created_at
  )
  from public.households h
  where h.id = p_household_id;
$$;

revoke execute on function public.household_json_public(uuid) from public, anon, authenticated;

-- 4. Update transaction RPCs with `budget_scope` and shared `together` edit/delete rights.
--    Drop previous narrower signatures so PostgREST resolves uniquely while keeping
--    trailing `default` values compatible with pre-OTA `v1.5.0` clients.
drop function if exists public.create_manual_tx(uuid, uuid, text, date, text, text, bigint, text, uuid);
create or replace function public.create_manual_tx(
  p_household_id       uuid,
  p_member_id          uuid,
  p_status             text,
  p_tx_date            date,
  p_description        text,
  p_category_type      text,
  p_amount_cents       bigint,
  p_card_label         text,
  p_client_mutation_id uuid,
  p_budget_scope       text default 'personal'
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
  v_scope text := coalesce(nullif(btrim(coalesce(p_budget_scope, '')), ''), 'personal');
begin
  if v_caller_member_id is null or v_caller_member_id is distinct from p_member_id then
    raise exception 'Forbidden: you can only create transactions under your own profile' using errcode = '42501';
  end if;
  if p_status not in ('inbox', 'logged') then
    raise exception 'Invalid initial status: %', p_status;
  end if;
  if v_scope not in ('personal', 'together') then
    raise exception 'Invalid budget_scope: %', v_scope;
  end if;
  if p_status = 'logged' and v_clean_category is null then
    raise exception 'category_type is required when status is logged';
  end if;

  insert into public.transactions (
    household_id, member_id, source, status, tx_date, occurred_at,
    merchant_raw, description, category_type, amount_cents, card_label,
    client_mutation_id, budget_scope
  ) values (
    p_household_id, v_caller_member_id, 'manual', p_status, p_tx_date, now(),
    null, btrim(p_description), v_clean_category, p_amount_cents,
    nullif(btrim(coalesce(p_card_label, '')), ''),
    p_client_mutation_id, v_scope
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

drop function if exists public.approve_inbox_tx(uuid, int, date, text, text, bigint, uuid);
create or replace function public.approve_inbox_tx(
  p_transaction_id   uuid,
  p_expected_version int,
  p_tx_date          date,
  p_description      text,
  p_category_type    text,
  p_amount_cents     bigint,
  p_idempotency_key  uuid,
  p_budget_scope     text default 'personal'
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
  v_scope text := coalesce(nullif(btrim(coalesce(p_budget_scope, '')), ''), 'personal');
begin
  if v_clean_category is null then
    raise exception 'category_type is required to approve a transaction';
  end if;
  if v_scope not in ('personal', 'together') then
    raise exception 'Invalid budget_scope: %', v_scope;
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
    budget_scope = v_scope,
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

drop function if exists public.edit_logged_tx(uuid, int, date, text, text, bigint, uuid);
create or replace function public.edit_logged_tx(
  p_transaction_id   uuid,
  p_expected_version int,
  p_tx_date          date,
  p_description      text,
  p_category_type    text,
  p_amount_cents     bigint,
  p_idempotency_key  uuid,
  p_budget_scope     text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_idem public.mutation_idempotency_keys%rowtype;
  v_row public.transactions%rowtype;
  v_caller_member_id uuid;
  v_new_version int;
  v_clean_category text := nullif(btrim(coalesce(p_category_type, '')), '');
  v_next_scope text;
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

  v_caller_member_id := public.caller_member_id(v_row.household_id);
  if v_caller_member_id is null then
    raise exception 'Forbidden: not an active household member' using errcode = '42501';
  end if;

  if v_row.budget_scope = 'personal' and v_caller_member_id is distinct from v_row.member_id then
    raise exception 'Forbidden: you can only edit your own personal transactions' using errcode = '42501';
  end if;

  v_next_scope := coalesce(nullif(btrim(coalesce(p_budget_scope, '')), ''), v_row.budget_scope);
  if v_next_scope not in ('personal', 'together') then
    raise exception 'Invalid budget_scope: %', v_next_scope;
  end if;

  if v_row.budget_scope = 'together'
     and v_next_scope = 'personal'
     and v_caller_member_id is distinct from v_row.member_id then
    raise exception 'Forbidden: only the member who logged this entry can move it back to Personal' using errcode = '42501';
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
    budget_scope = v_next_scope,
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
  v_caller_member_id uuid;
  v_new_version int;
begin
  select * into v_row
  from public.transactions
  where id = p_transaction_id
  for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  v_caller_member_id := public.caller_member_id(v_row.household_id);
  if v_caller_member_id is null then
    raise exception 'Forbidden: not an active household member' using errcode = '42501';
  end if;

  if v_caller_member_id is distinct from v_row.member_id
     and not (v_row.status = 'logged' and v_row.budget_scope = 'together') then
    raise exception 'Forbidden: you can only delete your own transactions or shared Together entries' using errcode = '42501';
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

-- 5. Household category management RPCs (add / rename / delete with atomic cascade).
create or replace function public.add_household_category(
  p_household_id uuid,
  p_name         text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean text := upper(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'));
  v_current text[];
  v_next text[];
  v_without_fallback text[];
  v_has_fallback boolean;
begin
  if public.caller_member_id(p_household_id) is null then
    raise exception 'Forbidden: not an active household member' using errcode = '42501';
  end if;
  if char_length(v_clean) < 1 or char_length(v_clean) > 40 then
    raise exception 'Category name must be 1 to 40 characters';
  end if;

  select categories into v_current
  from public.households
  where id = p_household_id
  for update;

  if not found then
    raise exception 'Household not found';
  end if;

  if coalesce(array_length(v_current, 1), 0) >= 30 then
    raise exception 'Maximum of 30 household categories reached';
  end if;

  if exists (
    select 1 from unnest(v_current) as c
    where upper(btrim(c)) = v_clean
  ) then
    raise exception 'Category "%" already exists', v_clean;
  end if;

  v_has_fallback := exists (
    select 1 from unnest(v_current) as c
    where upper(btrim(c)) = 'UNCATEGORISED'
  );

  select coalesce(array_agg(c order by ord), '{}'::text[])
  into v_without_fallback
  from unnest(v_current) with ordinality as t(c, ord)
  where upper(btrim(c)) <> 'UNCATEGORISED';

  if v_has_fallback then
    v_next := v_without_fallback || array[v_clean, 'UNCATEGORISED'];
  else
    v_next := v_current || array[v_clean];
  end if;

  update public.households
  set categories = v_next
  where id = p_household_id;

  return public.household_json_public(p_household_id);
end;
$$;

create or replace function public.rename_household_category(
  p_household_id uuid,
  p_old_name     text,
  p_new_name     text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old text := btrim(coalesce(p_old_name, ''));
  v_new text := upper(regexp_replace(btrim(coalesce(p_new_name, '')), '\s+', ' ', 'g'));
  v_current text[];
  v_matched text;
  v_next text[];
  v_shared jsonb;
  v_old_cap jsonb;
begin
  if public.caller_member_id(p_household_id) is null then
    raise exception 'Forbidden: not an active household member' using errcode = '42501';
  end if;
  if upper(v_old) = 'UNCATEGORISED' then
    raise exception 'Uncategorised is the default fallback category and cannot be renamed';
  end if;
  if char_length(v_new) < 1 or char_length(v_new) > 40 then
    raise exception 'Category name must be 1 to 40 characters';
  end if;

  select categories, shared_category_budgets
  into v_current, v_shared
  from public.households
  where id = p_household_id
  for update;

  if not found then
    raise exception 'Household not found';
  end if;

  select c into v_matched
  from unnest(v_current) as c
  where upper(btrim(c)) = upper(v_old)
  limit 1;

  if v_matched is null then
    raise exception 'Category not found';
  end if;

  if upper(btrim(v_matched)) = v_new then
    return public.household_json_public(p_household_id);
  end if;

  if exists (
    select 1 from unnest(v_current) as c
    where upper(btrim(c)) = v_new
  ) then
    raise exception 'Category "%" already exists', v_new;
  end if;

  select coalesce(
    array_agg(case when c = v_matched then v_new else c end order by ord),
    '{}'::text[]
  )
  into v_next
  from unnest(v_current) with ordinality as t(c, ord);

  v_old_cap := coalesce(v_shared, '{}'::jsonb) -> v_matched;
  if v_old_cap is not null then
    v_shared := jsonb_set(coalesce(v_shared, '{}'::jsonb) - v_matched, array[v_new], v_old_cap, true);
  end if;

  update public.households
  set
    categories = v_next,
    shared_category_budgets = coalesce(v_shared, '{}'::jsonb)
  where id = p_household_id;

  update public.members
  set category_budgets = jsonb_set(category_budgets - v_matched, array[v_new], category_budgets -> v_matched, true)
  where household_id = p_household_id
    and category_budgets ? v_matched;

  update public.transactions
  set category_type = v_new
  where household_id = p_household_id
    and category_type is not null
    and upper(btrim(category_type)) = upper(btrim(v_matched));

  update public.recurring_items
  set category_type = v_new
  where household_id = p_household_id
    and category_type is not null
    and upper(btrim(category_type)) = upper(btrim(v_matched));

  return public.household_json_public(p_household_id);
end;
$$;

create or replace function public.delete_household_category(
  p_household_id uuid,
  p_name         text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old text := btrim(coalesce(p_name, ''));
  v_current text[];
  v_matched text;
  v_next text[];
begin
  if public.caller_member_id(p_household_id) is null then
    raise exception 'Forbidden: not an active household member' using errcode = '42501';
  end if;
  if upper(v_old) = 'UNCATEGORISED' then
    raise exception 'Uncategorised is the default fallback category and cannot be deleted';
  end if;

  select categories into v_current
  from public.households
  where id = p_household_id
  for update;

  if not found then
    raise exception 'Household not found';
  end if;

  select c into v_matched
  from unnest(v_current) as c
  where upper(btrim(c)) = upper(v_old)
  limit 1;

  if v_matched is null then
    raise exception 'Category not found';
  end if;

  select coalesce(array_agg(c order by ord), '{}'::text[])
  into v_next
  from unnest(v_current) with ordinality as t(c, ord)
  where upper(btrim(c)) <> upper(btrim(v_matched));

  if not ('UNCATEGORISED' = any(v_next)) then
    v_next := array_append(v_next, 'UNCATEGORISED');
  end if;

  update public.households
  set
    categories = v_next,
    shared_category_budgets = coalesce(shared_category_budgets, '{}'::jsonb) - v_matched
  where id = p_household_id;

  update public.members
  set category_budgets = coalesce(category_budgets, '{}'::jsonb) - v_matched
  where household_id = p_household_id
    and category_budgets ? v_matched;

  update public.transactions
  set category_type = 'UNCATEGORISED'
  where household_id = p_household_id
    and category_type is not null
    and upper(btrim(category_type)) = upper(btrim(v_matched));

  update public.recurring_items
  set category_type = null
  where household_id = p_household_id
    and category_type is not null
    and upper(btrim(category_type)) = upper(btrim(v_matched));

  return public.household_json_public(p_household_id);
end;
$$;

-- 6. Shared Together monthly category budget RPC.
create or replace function public.set_shared_category_budget(
  p_household_id  uuid,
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
begin
  if public.caller_member_id(p_household_id) is null then
    raise exception 'Forbidden: not an active household member' using errcode = '42501';
  end if;
  if char_length(v_cat) < 1 or char_length(v_cat) > 80 then
    raise exception 'category_type must be 1..80 characters';
  end if;
  if p_budget_cents is null or p_budget_cents < 0 or p_budget_cents > 9999999999 then
    raise exception 'budget_cents must be between 0 and 9999999999';
  end if;

  update public.households
  set shared_category_budgets = jsonb_set(
    coalesce(shared_category_budgets, '{}'::jsonb),
    array[v_cat],
    to_jsonb(p_budget_cents),
    true
  )
  where id = p_household_id;

  if not found then
    raise exception 'Household not found';
  end if;

  return public.household_json_public(p_household_id);
end;
$$;

-- 7. Synced yearly savings goal RPC.
create or replace function public.set_yearly_savings_goal(
  p_household_id         uuid,
  p_name                 text,
  p_target_cents         bigint,
  p_saved_override_cents bigint default null,
  p_scope                text default 'all'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_scope text := btrim(coalesce(p_scope, 'all'));
  v_member_uuid uuid;
begin
  if public.caller_member_id(p_household_id) is null then
    raise exception 'Forbidden: not an active household member' using errcode = '42501';
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 60 then
    raise exception 'Goal name must be 1 to 60 characters';
  end if;
  if p_target_cents is null or p_target_cents < 100 or p_target_cents > 9999999999 then
    raise exception 'target_cents must be between 100 and 9999999999';
  end if;
  if p_saved_override_cents is not null and (p_saved_override_cents < 0 or p_saved_override_cents > 9999999999) then
    raise exception 'saved_override_cents must be between 0 and 9999999999';
  end if;
  if v_scope not in ('all', 'together') then
    begin
      v_member_uuid := v_scope::uuid;
    exception when invalid_text_representation then
      raise exception 'Invalid savings goal scope';
    end;
    if not exists (
      select 1 from public.members
      where id = v_member_uuid
        and household_id = p_household_id
        and is_active = true
    ) then
      raise exception 'Savings goal member scope not found in household';
    end if;
    v_scope := v_member_uuid::text;
  end if;

  update public.households
  set yearly_savings_goal = jsonb_build_object(
    'name', v_name,
    'targetCents', p_target_cents,
    'savedOverrideCents', p_saved_override_cents,
    'scope', v_scope
  )
  where id = p_household_id;

  if not found then
    raise exception 'Household not found';
  end if;

  return public.household_json_public(p_household_id);
end;
$$;

-- 8. Recurring monthly expense / income RPCs.
create or replace function public.upsert_recurring_item(
  p_household_id  uuid,
  p_id            uuid default null,
  p_kind          text default 'expense',
  p_budget_scope  text default 'personal',
  p_name          text default '',
  p_category_type text default null,
  p_amount_cents  bigint default 0,
  p_is_active     boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller_member_id uuid := public.caller_member_id(p_household_id);
  v_clean_name text := btrim(coalesce(p_name, ''));
  v_clean_category text := case
    when p_kind = 'income' then null
    else nullif(btrim(coalesce(p_category_type, '')), '')
  end;
  v_existing public.recurring_items%rowtype;
  v_saved public.recurring_items%rowtype;
begin
  if v_caller_member_id is null then
    raise exception 'Forbidden: not an active household member' using errcode = '42501';
  end if;
  if p_kind not in ('expense', 'income') then
    raise exception 'Invalid recurring item kind: %', p_kind;
  end if;
  if p_budget_scope not in ('personal', 'together') then
    raise exception 'Invalid budget_scope: %', p_budget_scope;
  end if;
  if char_length(v_clean_name) < 1 or char_length(v_clean_name) > 120 then
    raise exception 'Name must be 1 to 120 characters';
  end if;
  if v_clean_category is not null and char_length(v_clean_category) > 80 then
    raise exception 'Category must be at most 80 characters';
  end if;
  if p_amount_cents is null or p_amount_cents <= 0 or p_amount_cents > 9999999999 then
    raise exception 'amount_cents must be between 1 and 9999999999';
  end if;

  if p_id is null then
    insert into public.recurring_items (
      household_id, member_id, kind, budget_scope, name, category_type, amount_cents, is_active
    ) values (
      p_household_id, v_caller_member_id, p_kind, p_budget_scope,
      v_clean_name, v_clean_category, p_amount_cents, coalesce(p_is_active, true)
    )
    returning * into v_saved;
    return to_jsonb(v_saved);
  end if;

  select * into v_existing
  from public.recurring_items
  where id = p_id
    and household_id = p_household_id
  for update;

  if not found then
    raise exception 'Recurring item not found';
  end if;

  if v_existing.budget_scope = 'personal' and v_existing.member_id is distinct from v_caller_member_id then
    raise exception 'Forbidden: you can only edit your own personal recurring items' using errcode = '42501';
  end if;

  if v_existing.budget_scope = 'together'
     and p_budget_scope = 'personal'
     and v_existing.member_id is distinct from v_caller_member_id then
    raise exception 'Forbidden: only the member who created this recurring item can move it back to Personal' using errcode = '42501';
  end if;

  update public.recurring_items
  set
    kind = p_kind,
    budget_scope = p_budget_scope,
    name = v_clean_name,
    category_type = v_clean_category,
    amount_cents = p_amount_cents,
    is_active = coalesce(p_is_active, true)
  where id = v_existing.id
  returning * into v_saved;

  return to_jsonb(v_saved);
end;
$$;

create or replace function public.delete_recurring_item(
  p_item_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing public.recurring_items%rowtype;
  v_caller_member_id uuid;
begin
  select * into v_existing
  from public.recurring_items
  where id = p_item_id
  for update;

  if not found then
    return jsonb_build_object('deleted', false, 'id', p_item_id);
  end if;

  v_caller_member_id := public.caller_member_id(v_existing.household_id);
  if v_caller_member_id is null then
    raise exception 'Forbidden: not an active household member' using errcode = '42501';
  end if;

  if v_existing.budget_scope = 'personal' and v_existing.member_id is distinct from v_caller_member_id then
    raise exception 'Forbidden: you can only delete your own personal recurring items' using errcode = '42501';
  end if;

  delete from public.recurring_items where id = v_existing.id;
  return jsonb_build_object('deleted', true, 'id', p_item_id);
end;
$$;

-- 9. Strict execute grants (authenticated only).
revoke execute on function public.create_manual_tx(uuid, uuid, text, date, text, text, bigint, text, uuid, text) from public, anon;
revoke execute on function public.approve_inbox_tx(uuid, int, date, text, text, bigint, uuid, text) from public, anon;
revoke execute on function public.edit_logged_tx(uuid, int, date, text, text, bigint, uuid, text) from public, anon;
revoke execute on function public.delete_tx(uuid, int, uuid) from public, anon;
revoke execute on function public.add_household_category(uuid, text) from public, anon;
revoke execute on function public.rename_household_category(uuid, text, text) from public, anon;
revoke execute on function public.delete_household_category(uuid, text) from public, anon;
revoke execute on function public.set_shared_category_budget(uuid, text, bigint) from public, anon;
revoke execute on function public.set_yearly_savings_goal(uuid, text, bigint, bigint, text) from public, anon;
revoke execute on function public.upsert_recurring_item(uuid, uuid, text, text, text, text, bigint, boolean) from public, anon;
revoke execute on function public.delete_recurring_item(uuid) from public, anon;

grant execute on function public.create_manual_tx(uuid, uuid, text, date, text, text, bigint, text, uuid, text) to authenticated;
grant execute on function public.approve_inbox_tx(uuid, int, date, text, text, bigint, uuid, text) to authenticated;
grant execute on function public.edit_logged_tx(uuid, int, date, text, text, bigint, uuid, text) to authenticated;
grant execute on function public.delete_tx(uuid, int, uuid) to authenticated;
grant execute on function public.add_household_category(uuid, text) to authenticated;
grant execute on function public.rename_household_category(uuid, text, text) to authenticated;
grant execute on function public.delete_household_category(uuid, text) to authenticated;
grant execute on function public.set_shared_category_budget(uuid, text, bigint) to authenticated;
grant execute on function public.set_yearly_savings_goal(uuid, text, bigint, bigint, text) to authenticated;
grant execute on function public.upsert_recurring_item(uuid, uuid, text, text, text, text, bigint, boolean) to authenticated;
grant execute on function public.delete_recurring_item(uuid) to authenticated;
