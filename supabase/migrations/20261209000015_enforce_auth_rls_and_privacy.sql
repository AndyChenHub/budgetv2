-- =============================================================================
-- Migration 000015: Enforce Auth RLS, Privacy Boundaries, RPC Ownership,
-- Category Allowlists, Income Sign Constraint & Cascade Version Bumps
-- =============================================================================
-- Idempotent security & data-integrity migration promoting auth hardening
-- directly into `supabase/migrations/` (superseding the pre-000008 standalone
-- script `supabase/hardening/enable_auth_rls.sql`).
--
-- Preserves ALL existing Postgres RPC parameter signatures and trailing
-- defaults so already-installed v2.1.0 / v2.2.0 iOS builds stay compatible.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Auth helper (idempotent; callable by authenticated for RLS predicates)
-- -----------------------------------------------------------------------------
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

revoke all on function public.caller_member_id(uuid) from public, anon, authenticated;
grant execute on function public.caller_member_id(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 2. Drop legacy MVP v0 permissive anon read policies & lock down grants (SD1)
-- -----------------------------------------------------------------------------
drop policy if exists "mvp_v0_read_households" on public.households;
drop policy if exists "mvp_v0_read_transactions" on public.transactions;

alter table public.households enable row level security;
alter table public.members enable row level security;
alter table public.mutation_idempotency_keys enable row level security;
alter table public.recurring_items enable row level security;
alter table public.transactions enable row level security;

revoke all on table
  public.households,
  public.members,
  public.mutation_idempotency_keys,
  public.recurring_items,
  public.transactions
from public, anon, authenticated;

revoke all on public.members_public from public, anon, authenticated;
revoke all on public.transactions_with_sync from public, anon, authenticated;

grant select on table
  public.households,
  public.recurring_items,
  public.transactions
to authenticated;

grant select on public.members_public to authenticated;
grant select on public.transactions_with_sync to authenticated;

-- Internal JSON helper is only invoked inside SECURITY DEFINER RPCs (SD2).
revoke all on function public.tx_json_with_sync(uuid) from public, anon, authenticated;

drop policy if exists "auth_read_own_household" on public.households;
create policy "auth_read_own_household" on public.households
  for select to authenticated
  using (public.caller_member_id(id) is not null);

-- Prevent peers from reading another member's private inbox, dismissed taps,
-- deleted inbox items, or soft-deleted personal entries while still allowing
-- deleted shared Together logged entries to propagate over Realtime (SD3).
drop policy if exists "auth_read_household_transactions" on public.transactions;
create policy "auth_read_household_transactions" on public.transactions
  for select to authenticated
  using (
    public.caller_member_id(household_id) is not null
    and (
      member_id = public.caller_member_id(household_id)
      or status = 'logged'
      or (
        status = 'deleted'
        and budget_scope = 'together'
        and category_type is not null
      )
    )
  );

drop policy if exists "auth_read_household_recurring_items" on public.recurring_items;
create policy "auth_read_household_recurring_items" on public.recurring_items
  for select to authenticated
  using (public.caller_member_id(household_id) is not null);

-- -----------------------------------------------------------------------------
-- 3. Data hygiene & table-level constraints (SD8, SD11)
-- -----------------------------------------------------------------------------
-- Ensure any legacy unsorted inbox row stays strictly personal.
update public.transactions
set budget_scope = 'personal'
where status = 'inbox'
  and budget_scope <> 'personal';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'chk_transactions_income_negative'
      and conrelid = 'public.transactions'::regclass
  ) then
    alter table public.transactions
      add constraint chk_transactions_income_negative
      check (upper(btrim(coalesce(category_type, ''))) <> 'INCOME' or amount_cents < 0);
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Hardened transaction RPCs (preserving exact signatures)
-- -----------------------------------------------------------------------------

-- Exact 3-arg signature from 000001 (SD2).
create or replace function public.dismiss_inbox_tx(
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
    raise exception 'Forbidden: you can only dismiss your own transactions' using errcode = '42501';
  end if;

  select * into v_idem
  from public.mutation_idempotency_keys
  where idempotency_key = p_idempotency_key;

  if found then
    if v_idem.transaction_id <> p_transaction_id or v_idem.action <> 'dismiss' then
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
  set status = 'dismissed', version = v_new_version
  where id = v_row.id and version = p_expected_version;

  insert into public.mutation_idempotency_keys (
    idempotency_key, household_id, transaction_id, action, response_version
  ) values (
    p_idempotency_key, v_row.household_id, v_row.id, 'dismiss', v_new_version
  );

  return jsonb_build_object(
    'outcome', 'ok',
    'deduplicated', false,
    'transaction', public.tx_json_with_sync(v_row.id)
  );
end;
$$;

-- Exact 10-arg signature from 000009 (SD6, SD8, SD11).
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
  v_existing_household_id uuid;
  v_existing_member_id uuid;
  v_categories text[];
  v_clean_category text := nullif(
    upper(regexp_replace(btrim(coalesce(p_category_type, '')), '\s+', ' ', 'g')),
    ''
  );
  v_scope text := coalesce(nullif(btrim(coalesce(p_budget_scope, '')), ''), 'personal');
begin
  if v_caller_member_id is null or v_caller_member_id is distinct from p_member_id then
    raise exception 'Forbidden: you can only create transactions under your own profile' using errcode = '42501';
  end if;
  if p_status not in ('inbox', 'logged') then
    raise exception 'Invalid initial status: %', p_status using errcode = '22023';
  end if;
  if v_scope not in ('personal', 'together') then
    raise exception 'Invalid budget_scope: %', v_scope using errcode = '22023';
  end if;
  if p_status = 'inbox' then
    v_scope := 'personal';
  end if;
  if p_status = 'logged' and v_clean_category is null then
    raise exception 'category_type is required when status is logged' using errcode = '22023';
  end if;
  if v_clean_category is not null and char_length(v_clean_category) > 80 then
    raise exception 'category_type must be 1..80 characters' using errcode = '22023';
  end if;
  if v_clean_category = 'INCOME' and (p_amount_cents is null or p_amount_cents >= 0) then
    raise exception 'Income entries must have a negative amount' using errcode = '22023';
  end if;

  -- Check prior idempotent commit before allowlist check so retries survive concurrent category renames.
  if p_client_mutation_id is not null then
    select id, household_id, member_id
    into v_existing_id, v_existing_household_id, v_existing_member_id
    from public.transactions
    where client_mutation_id = p_client_mutation_id;

    if v_existing_id is not null then
      if v_existing_household_id is distinct from p_household_id
         or v_existing_member_id is distinct from v_caller_member_id then
        raise exception 'client_mutation_id already used by another member or household' using errcode = '42501';
      end if;

      return jsonb_build_object(
        'deduplicated', true,
        'transaction', public.tx_json_with_sync(v_existing_id)
      );
    end if;
  end if;

  if v_clean_category is not null
     and v_clean_category <> 'INCOME'
     and v_clean_category <> 'UNCATEGORISED' then
    select categories into v_categories
    from public.households
    where id = p_household_id
    for share;

    if not exists (
      select 1
      from unnest(coalesce(v_categories, '{}'::text[])) as c
      where upper(regexp_replace(btrim(c), '\s+', ' ', 'g')) = v_clean_category
    ) then
      raise exception 'Unknown category "%"', v_clean_category using errcode = '22023';
    end if;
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

-- Exact 8-arg signature from 000009 (SD6, SD11).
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
  v_categories text[];
  v_new_version int;
  v_clean_category text := nullif(
    upper(regexp_replace(btrim(coalesce(p_category_type, '')), '\s+', ' ', 'g')),
    ''
  );
  v_scope text := coalesce(nullif(btrim(coalesce(p_budget_scope, '')), ''), 'personal');
begin
  if v_clean_category is null then
    raise exception 'category_type is required to approve a transaction' using errcode = '22023';
  end if;
  if char_length(v_clean_category) > 80 then
    raise exception 'category_type must be 1..80 characters' using errcode = '22023';
  end if;
  if v_scope not in ('personal', 'together') then
    raise exception 'Invalid budget_scope: %', v_scope using errcode = '22023';
  end if;
  if v_clean_category = 'INCOME' and (p_amount_cents is null or p_amount_cents >= 0) then
    raise exception 'Income entries must have a negative amount' using errcode = '22023';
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

  if v_clean_category <> 'INCOME' and v_clean_category <> 'UNCATEGORISED' then
    select categories into v_categories
    from public.households
    where id = v_row.household_id;

    if not exists (
      select 1
      from unnest(coalesce(v_categories, '{}'::text[])) as c
      where upper(regexp_replace(btrim(c), '\s+', ' ', 'g')) = v_clean_category
    ) then
      raise exception 'Unknown category "%"', v_clean_category using errcode = '22023';
    end if;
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

-- Exact 8-arg signature from 000009 (SD6, SD8, SD11).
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
  v_categories text[];
  v_new_version int;
  v_clean_category text := nullif(
    upper(regexp_replace(btrim(coalesce(p_category_type, '')), '\s+', ' ', 'g')),
    ''
  );
  v_next_scope text;
begin
  if v_clean_category is null then
    raise exception 'category_type is required for logged transactions' using errcode = '22023';
  end if;
  if char_length(v_clean_category) > 80 then
    raise exception 'category_type must be 1..80 characters' using errcode = '22023';
  end if;
  if v_clean_category = 'INCOME' and (p_amount_cents is null or p_amount_cents >= 0) then
    raise exception 'Income entries must have a negative amount' using errcode = '22023';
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

  if v_caller_member_id is distinct from v_row.member_id
     and not (v_row.status = 'logged' and v_row.budget_scope = 'together') then
    raise exception 'Forbidden: you can only edit your own transactions or logged shared Together entries' using errcode = '42501';
  end if;

  v_next_scope := coalesce(nullif(btrim(coalesce(p_budget_scope, '')), ''), v_row.budget_scope);
  if v_next_scope not in ('personal', 'together') then
    raise exception 'Invalid budget_scope: %', v_next_scope using errcode = '22023';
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

  if v_clean_category <> 'INCOME' and v_clean_category <> 'UNCATEGORISED' then
    select categories into v_categories
    from public.households
    where id = v_row.household_id;

    if not exists (
      select 1
      from unnest(coalesce(v_categories, '{}'::text[])) as c
      where upper(regexp_replace(btrim(c), '\s+', ' ', 'g')) = v_clean_category
    ) then
      raise exception 'Unknown category "%"', v_clean_category using errcode = '22023';
    end if;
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

-- Exact 3-arg signature from 000009 (SD9: allow idempotent partner retry on shared Together delete).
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
  v_idem_found boolean := false;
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

  select * into v_idem
  from public.mutation_idempotency_keys
  where idempotency_key = p_idempotency_key;
  v_idem_found := found;

  if v_idem_found
     and v_idem.transaction_id = p_transaction_id
     and v_idem.action = 'delete'
     and (
       v_caller_member_id = v_row.member_id
       or (v_row.budget_scope = 'together' and v_row.category_type is not null)
     ) then
    return jsonb_build_object(
      'outcome', 'ok',
      'deduplicated', true,
      'transaction', public.tx_json_with_sync(v_idem.transaction_id)
    );
  end if;

  if v_caller_member_id is distinct from v_row.member_id
     and not (v_row.status = 'logged' and v_row.budget_scope = 'together') then
    raise exception 'Forbidden: you can only delete your own transactions or shared Together entries' using errcode = '42501';
  end if;

  if v_idem_found then
    raise exception 'idempotency_key reused for a different transaction or action';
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

-- -----------------------------------------------------------------------------
-- 5. Hardened budget, recurring & category cascade RPCs (SD2, SD6, SD11, SD21b)
-- -----------------------------------------------------------------------------

-- Exact 3-arg signature from 000002 (SD2, SD11).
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
  v_cat text := upper(regexp_replace(btrim(coalesce(p_category_type, '')), '\s+', ' ', 'g'));
  v_household_id uuid;
  v_categories text[];
  v_updated public.members_public%rowtype;
begin
  if char_length(v_cat) < 1 or char_length(v_cat) > 80 then
    raise exception 'category_type must be 1..80 characters' using errcode = '22023';
  end if;
  if v_cat = 'INCOME' then
    raise exception 'Income cannot have a spending budget cap' using errcode = '22023';
  end if;
  if p_budget_cents is null or p_budget_cents < 0 or p_budget_cents > 9999999999 then
    raise exception 'budget_cents must be between 0 and 9999999999' using errcode = '22023';
  end if;

  select household_id into v_household_id
  from public.members
  where id = p_member_id
    and auth_user_id = (select auth.uid())
    and is_active = true;

  if not found then
    raise exception 'Forbidden or inactive member: you can only update your own budget caps' using errcode = '42501';
  end if;

  select categories into v_categories
  from public.households
  where id = v_household_id
  for share;

  if not exists (
    select 1
    from unnest(coalesce(v_categories, '{}'::text[])) as c
    where upper(regexp_replace(btrim(c), '\s+', ' ', 'g')) = v_cat
  ) then
    raise exception 'Unknown category "%"', v_cat using errcode = '22023';
  end if;

  update public.members m
  set category_budgets = jsonb_set(
    coalesce(
      (
        select jsonb_object_agg(e.key, e.value)
        from jsonb_each(coalesce(m.category_budgets, '{}'::jsonb)) as e(key, value)
        where upper(regexp_replace(btrim(e.key), '\s+', ' ', 'g')) <> v_cat
      ),
      '{}'::jsonb
    ),
    array[v_cat],
    to_jsonb(p_budget_cents),
    true
  )
  where m.id = p_member_id
    and m.auth_user_id = (select auth.uid())
    and m.is_active = true;

  if not found then
    raise exception 'Forbidden or inactive member: you can only update your own budget caps' using errcode = '42501';
  end if;

  select * into v_updated from public.members_public where id = p_member_id;
  return to_jsonb(v_updated);
end;
$$;

-- Exact 3-arg signature from 000009 (SD11).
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
  v_cat text := upper(regexp_replace(btrim(coalesce(p_category_type, '')), '\s+', ' ', 'g'));
  v_categories text[];
  v_shared jsonb;
begin
  if public.caller_member_id(p_household_id) is null then
    raise exception 'Forbidden: not an active household member' using errcode = '42501';
  end if;
  if char_length(v_cat) < 1 or char_length(v_cat) > 80 then
    raise exception 'category_type must be 1..80 characters' using errcode = '22023';
  end if;
  if v_cat = 'INCOME' then
    raise exception 'Income cannot have a spending budget cap' using errcode = '22023';
  end if;
  if p_budget_cents is null or p_budget_cents < 0 or p_budget_cents > 9999999999 then
    raise exception 'budget_cents must be between 0 and 9999999999' using errcode = '22023';
  end if;

  select categories, coalesce(shared_category_budgets, '{}'::jsonb)
  into v_categories, v_shared
  from public.households
  where id = p_household_id
  for update;

  if not found then
    raise exception 'Household not found';
  end if;

  if not exists (
    select 1
    from unnest(coalesce(v_categories, '{}'::text[])) as c
    where upper(regexp_replace(btrim(c), '\s+', ' ', 'g')) = v_cat
  ) then
    raise exception 'Unknown category "%"', v_cat using errcode = '22023';
  end if;

  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
  into v_shared
  from jsonb_each(v_shared) as e(key, value)
  where upper(regexp_replace(btrim(e.key), '\s+', ' ', 'g')) <> v_cat;

  update public.households
  set shared_category_budgets = jsonb_set(v_shared, array[v_cat], to_jsonb(p_budget_cents), true)
  where id = p_household_id;

  return public.household_json_public(p_household_id);
end;
$$;

-- Exact 8-arg signature from 000009 (SD11).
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
    else nullif(upper(regexp_replace(btrim(coalesce(p_category_type, '')), '\s+', ' ', 'g')), '')
  end;
  v_categories text[];
  v_existing public.recurring_items%rowtype;
  v_saved public.recurring_items%rowtype;
begin
  if v_caller_member_id is null then
    raise exception 'Forbidden: not an active household member' using errcode = '42501';
  end if;
  if p_kind not in ('expense', 'income') then
    raise exception 'Invalid recurring item kind: %', p_kind using errcode = '22023';
  end if;
  if p_budget_scope not in ('personal', 'together') then
    raise exception 'Invalid budget_scope: %', p_budget_scope using errcode = '22023';
  end if;
  if char_length(v_clean_name) < 1 or char_length(v_clean_name) > 120 then
    raise exception 'Name must be 1 to 120 characters' using errcode = '22023';
  end if;
  if v_clean_category is not null and char_length(v_clean_category) > 80 then
    raise exception 'Category must be at most 80 characters' using errcode = '22023';
  end if;
  if p_amount_cents is null or p_amount_cents <= 0 or p_amount_cents > 9999999999 then
    raise exception 'amount_cents must be between 1 and 9999999999' using errcode = '22023';
  end if;

  if p_kind = 'expense' and v_clean_category is not null then
    if v_clean_category = 'INCOME' then
      raise exception 'Income is reserved for income entries' using errcode = '22023';
    end if;

    select categories into v_categories
    from public.households
    where id = p_household_id
    for share;

    if not exists (
      select 1
      from unnest(coalesce(v_categories, '{}'::text[])) as c
      where upper(regexp_replace(btrim(c), '\s+', ' ', 'g')) = v_clean_category
    ) then
      raise exception 'Unknown category "%"', v_clean_category using errcode = '22023';
    end if;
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

-- Exact 5-arg signature from 000014 (SD6: bump version on cascade; SD21b: case-insensitive JSONB key rewrite).
create or replace function public.rename_household_category(
  p_household_id uuid,
  p_old_name     text,
  p_new_name     text,
  p_color        text default null,
  p_icon         text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old text := upper(regexp_replace(btrim(coalesce(p_old_name, '')), '\s+', ' ', 'g'));
  v_new text := upper(regexp_replace(btrim(coalesce(p_new_name, '')), '\s+', ' ', 'g'));
  v_current text[];
  v_matched text;
  v_matched_key text;
  v_next text[];
  v_shared jsonb;
  v_orig_styles jsonb;
  v_existing_style jsonb;
  v_styles jsonb;
  v_entry jsonb;
  v_old_cap jsonb;
begin
  if public.caller_member_id(p_household_id) is null then
    raise exception 'Forbidden: not an active household member' using errcode = '42501';
  end if;
  if v_old = 'UNCATEGORISED' then
    raise exception 'Uncategorised is the default fallback category and cannot be renamed';
  end if;
  if char_length(v_new) < 1 or char_length(v_new) > 40 then
    raise exception 'Category name must be 1 to 40 characters';
  end if;
  if v_new = 'INCOME' then
    raise exception 'Income is reserved for logged income entries' using errcode = '22023';
  end if;

  perform public.merge_category_style('{}'::jsonb, p_color, p_icon);

  select categories, coalesce(shared_category_budgets, '{}'::jsonb), coalesce(category_styles, '{}'::jsonb)
  into v_current, v_shared, v_orig_styles
  from public.households
  where id = p_household_id
  for update;

  if not found then
    raise exception 'Household not found';
  end if;

  select c into v_matched
  from unnest(v_current) as c
  where upper(regexp_replace(btrim(c), '\s+', ' ', 'g')) = v_old
  limit 1;

  if v_matched is null then
    raise exception 'Category not found';
  end if;

  v_matched_key := upper(regexp_replace(btrim(v_matched), '\s+', ' ', 'g'));

  select e.value into v_existing_style
  from jsonb_each(v_orig_styles) as e(key, value)
  where upper(regexp_replace(btrim(e.key), '\s+', ' ', 'g')) = v_matched_key
  order by (e.key = v_matched_key) desc, (e.key = v_matched) desc, e.key asc
  limit 1;

  v_entry := public.merge_category_style(v_existing_style, p_color, p_icon);

  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
  into v_styles
  from jsonb_each(v_orig_styles) as e(key, value)
  where upper(regexp_replace(btrim(e.key), '\s+', ' ', 'g')) <> v_matched_key;

  if v_entry <> '{}'::jsonb then
    v_styles := jsonb_set(v_styles, array[v_new], v_entry, true);
  end if;

  if v_matched_key = v_new then
    if v_styles is distinct from v_orig_styles then
      update public.households
      set category_styles = v_styles
      where id = p_household_id;
    end if;
    return public.household_json_public(p_household_id);
  end if;

  if exists (
    select 1 from unnest(v_current) as c
    where upper(regexp_replace(btrim(c), '\s+', ' ', 'g')) = v_new
  ) then
    raise exception 'Category "%" already exists', v_new;
  end if;

  select coalesce(
    array_agg(case when c = v_matched then v_new else c end order by ord),
    '{}'::text[]
  )
  into v_next
  from unnest(v_current) with ordinality as t(c, ord);

  select e.value into v_old_cap
  from jsonb_each(v_shared) as e(key, value)
  where upper(regexp_replace(btrim(e.key), '\s+', ' ', 'g')) = v_matched_key
  order by (e.key = v_matched_key) desc, (e.key = v_matched) desc, e.key asc
  limit 1;

  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
  into v_shared
  from jsonb_each(v_shared) as e(key, value)
  where upper(regexp_replace(btrim(e.key), '\s+', ' ', 'g')) <> v_matched_key;

  if v_old_cap is not null then
    v_shared := jsonb_set(v_shared, array[v_new], v_old_cap, true);
  end if;

  update public.households
  set
    categories = v_next,
    category_styles = v_styles,
    shared_category_budgets = v_shared
  where id = p_household_id;

  update public.members m
  set category_budgets = jsonb_set(
    coalesce(
      (
        select jsonb_object_agg(e.key, e.value)
        from jsonb_each(coalesce(m.category_budgets, '{}'::jsonb)) as e(key, value)
        where upper(regexp_replace(btrim(e.key), '\s+', ' ', 'g')) <> v_matched_key
      ),
      '{}'::jsonb
    ),
    array[v_new],
    (
      select e.value
      from jsonb_each(coalesce(m.category_budgets, '{}'::jsonb)) as e(key, value)
      where upper(regexp_replace(btrim(e.key), '\s+', ' ', 'g')) = v_matched_key
      order by (e.key = v_matched_key) desc, (e.key = v_matched) desc, e.key asc
      limit 1
    ),
    true
  )
  where m.household_id = p_household_id
    and exists (
      select 1
      from jsonb_each(coalesce(m.category_budgets, '{}'::jsonb)) as e(key, value)
      where upper(regexp_replace(btrim(e.key), '\s+', ' ', 'g')) = v_matched_key
    );

  update public.transactions
  set
    category_type = v_new,
    version = version + 1
  where household_id = p_household_id
    and category_type is not null
    and upper(regexp_replace(btrim(category_type), '\s+', ' ', 'g')) = v_matched_key;

  update public.recurring_items
  set category_type = v_new
  where household_id = p_household_id
    and category_type is not null
    and upper(regexp_replace(btrim(category_type), '\s+', ' ', 'g')) = v_matched_key;

  return public.household_json_public(p_household_id);
end;
$$;

-- Exact 2-arg signature from 000013 (SD6: bump version on cascade; SD21b: case-insensitive JSONB key removal).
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
  v_old text := upper(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'));
  v_current text[];
  v_matched text;
  v_matched_key text;
  v_next text[];
begin
  if public.caller_member_id(p_household_id) is null then
    raise exception 'Forbidden: not an active household member' using errcode = '42501';
  end if;
  if v_old = 'UNCATEGORISED' then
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
  where upper(regexp_replace(btrim(c), '\s+', ' ', 'g')) = v_old
  limit 1;

  if v_matched is null then
    raise exception 'Category not found';
  end if;

  v_matched_key := upper(regexp_replace(btrim(v_matched), '\s+', ' ', 'g'));

  select coalesce(array_agg(c order by ord), '{}'::text[])
  into v_next
  from unnest(v_current) with ordinality as t(c, ord)
  where upper(regexp_replace(btrim(c), '\s+', ' ', 'g')) <> v_matched_key;

  if not ('UNCATEGORISED' = any(v_next)) then
    v_next := array_append(v_next, 'UNCATEGORISED');
  end if;

  update public.households h
  set
    categories = v_next,
    category_styles = coalesce(
      (
        select jsonb_object_agg(e.key, e.value)
        from jsonb_each(coalesce(h.category_styles, '{}'::jsonb)) as e(key, value)
        where upper(regexp_replace(btrim(e.key), '\s+', ' ', 'g')) <> v_matched_key
      ),
      '{}'::jsonb
    ),
    shared_category_budgets = coalesce(
      (
        select jsonb_object_agg(e.key, e.value)
        from jsonb_each(coalesce(h.shared_category_budgets, '{}'::jsonb)) as e(key, value)
        where upper(regexp_replace(btrim(e.key), '\s+', ' ', 'g')) <> v_matched_key
      ),
      '{}'::jsonb
    )
  where h.id = p_household_id;

  update public.members m
  set category_budgets = coalesce(
    (
      select jsonb_object_agg(e.key, e.value)
      from jsonb_each(coalesce(m.category_budgets, '{}'::jsonb)) as e(key, value)
      where upper(regexp_replace(btrim(e.key), '\s+', ' ', 'g')) <> v_matched_key
    ),
    '{}'::jsonb
  )
  where m.household_id = p_household_id
    and exists (
      select 1
      from jsonb_each(coalesce(m.category_budgets, '{}'::jsonb)) as e(key, value)
      where upper(regexp_replace(btrim(e.key), '\s+', ' ', 'g')) = v_matched_key
    );

  update public.transactions
  set
    category_type = 'UNCATEGORISED',
    version = version + 1
  where household_id = p_household_id
    and category_type is not null
    and upper(regexp_replace(btrim(category_type), '\s+', ' ', 'g')) = v_matched_key;

  update public.recurring_items
  set category_type = null
  where household_id = p_household_id
    and category_type is not null
    and upper(regexp_replace(btrim(category_type), '\s+', ' ', 'g')) = v_matched_key;

  return public.household_json_public(p_household_id);
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Strict function execute grants (authenticated only)
-- -----------------------------------------------------------------------------
revoke all on function public.dismiss_inbox_tx(uuid, integer, uuid) from public, anon, authenticated;
grant execute on function public.dismiss_inbox_tx(uuid, integer, uuid) to authenticated;

revoke all on function public.create_manual_tx(uuid, uuid, text, date, text, text, bigint, text, uuid, text) from public, anon, authenticated;
grant execute on function public.create_manual_tx(uuid, uuid, text, date, text, text, bigint, text, uuid, text) to authenticated;

revoke all on function public.approve_inbox_tx(uuid, integer, date, text, text, bigint, uuid, text) from public, anon, authenticated;
grant execute on function public.approve_inbox_tx(uuid, integer, date, text, text, bigint, uuid, text) to authenticated;

revoke all on function public.edit_logged_tx(uuid, integer, date, text, text, bigint, uuid, text) from public, anon, authenticated;
grant execute on function public.edit_logged_tx(uuid, integer, date, text, text, bigint, uuid, text) to authenticated;

revoke all on function public.delete_tx(uuid, integer, uuid) from public, anon, authenticated;
grant execute on function public.delete_tx(uuid, integer, uuid) to authenticated;

revoke all on function public.set_member_category_budget(uuid, text, bigint) from public, anon, authenticated;
grant execute on function public.set_member_category_budget(uuid, text, bigint) to authenticated;

revoke all on function public.set_shared_category_budget(uuid, text, bigint) from public, anon, authenticated;
grant execute on function public.set_shared_category_budget(uuid, text, bigint) to authenticated;

revoke all on function public.upsert_recurring_item(uuid, uuid, text, text, text, text, bigint, boolean) from public, anon, authenticated;
grant execute on function public.upsert_recurring_item(uuid, uuid, text, text, text, text, bigint, boolean) to authenticated;

revoke all on function public.rename_household_category(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.rename_household_category(uuid, text, text, text, text) to authenticated;

revoke all on function public.delete_household_category(uuid, text) from public, anon, authenticated;
grant execute on function public.delete_household_category(uuid, text) to authenticated;
