-- =============================================================================
-- Opt-In Hardening Script: Enable Supabase Auth + Strict JWT RLS + Ownership
-- =============================================================================
-- DO NOT place in `supabase/migrations/` until you add a Supabase Auth login
-- screen to `apps/mobile/` and populate `public.members.auth_user_id` for each
-- household member (`auth.users.id`).
--
-- Once Auth is enabled, promote this file into `supabase/migrations/` (with a
-- timestamp after `20261208000003`) and apply it. It:
--   1. Drops all permissive `mvp_v0_*` anon read policies.
--   2. Restricts table/view reads to `authenticated` members of the SAME household.
--      (Note: `transactions` allows household reads so `Summary` can sum everyone;
--       if you later want row-level privacy on other members' individual items,
--       restrict `transactions` SELECT to own `member_id` and expose Summary via
--       an aggregate SECURITY DEFINER RPC.)
--   3. Filters `members_public` to the caller's household via `auth.uid()`.
--   4. Revokes `EXECUTE` from `public, anon` on all 7 client SECURITY DEFINER
--      RPCs, granting only to `authenticated`.
--   5. Replaces all 7 client RPCs to enforce `auth.uid()` active-member ownership
--      (each user can only create, approve, dismiss, edit, delete, retry sync,
--       or update category budget caps for THEIR OWN `member_id`).
--
-- Pre-flight check before applying:
--   select id, display_name, auth_user_id from public.members where is_active = true;
--   -- Every active member row MUST have a non-null `auth_user_id`.
--
-- Rollback checklist:
--   Re-apply the MVP v0 read policies & RPC definitions from
--   `20261208000001_initial_schema.sql` and `20261208000002_monthly_tabs_budgets_refunds.sql`.
-- =============================================================================

begin;

-- Fail closed if NO active member has an auth_user_id mapping (allows progressive onboarding).
do $$
declare
  v_linked int;
begin
  select count(*) into v_linked
  from public.members
  where is_active = true and auth_user_id is not null;

  if v_linked = 0 then
    raise exception 'Aborting auth hardening: 0 active members have a linked auth_user_id. Populate auth_user_id first.';
  end if;
end;
$$;

-- Helper: returns the caller's active member row id for a household (or NULL).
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

-- 1. Drop MVP v0 permissive anon read policies.
drop policy if exists "mvp_v0_read_households" on public.households;
drop policy if exists "mvp_v0_read_transactions" on public.transactions;
drop policy if exists "mvp_v0_read_outbox_status" on public.sheet_sync_outbox;

revoke all on table
  public.households,
  public.members,
  public.transactions,
  public.sheet_sync_outbox,
  public.mutation_idempotency_keys,
  public.sheet_row_map,
  public.sheet_sync_locks
from public, anon, authenticated;

revoke all on public.transactions_with_sync from public, anon, authenticated;

grant select on table
  public.households,
  public.transactions,
  public.sheet_sync_outbox
to authenticated;

grant select on public.transactions_with_sync to authenticated;

-- 2. Strict authenticated household JWT RLS policies.
drop policy if exists "auth_read_own_household" on public.households;
create policy "auth_read_own_household" on public.households
  for select to authenticated
  using (public.caller_member_id(id) is not null);

drop policy if exists "auth_read_household_transactions" on public.transactions;
create policy "auth_read_household_transactions" on public.transactions
  for select to authenticated
  using (public.caller_member_id(household_id) is not null);

drop policy if exists "auth_read_household_outbox" on public.sheet_sync_outbox;
create policy "auth_read_household_outbox" on public.sheet_sync_outbox
  for select to authenticated
  using (public.caller_member_id(household_id) is not null);

-- 3. Scope `members_public` strictly to the caller's own household (still omits `ingest_token_hash`).
create or replace view public.members_public
with (security_barrier = true) as
select
  m.id,
  m.household_id,
  m.auth_user_id,
  m.display_name,
  m.avatar_color,
  m.is_active,
  m.created_at,
  m.sheet_code,
  m.category_budgets
from public.members m
where exists (
  select 1
  from public.members me
  where me.household_id = m.household_id
    and me.auth_user_id = (select auth.uid())
    and me.is_active = true
);

revoke all on public.members_public from public, anon, authenticated;
grant select on public.members_public to authenticated;

-- 4. Replace all 7 client SECURITY DEFINER RPCs with strict `auth.uid()` ownership checks.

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

  if p_status = 'logged' then
    insert into public.sheet_sync_outbox (household_id, transaction_id, op, target_version)
    values (p_household_id, v_tx_id, 'insert', 1);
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
  set status = 'logged', tx_date = p_tx_date, description = btrim(p_description),
      category_type = v_clean_category, amount_cents = p_amount_cents, version = v_new_version
  where id = v_row.id and version = p_expected_version;

  insert into public.mutation_idempotency_keys (
    idempotency_key, household_id, transaction_id, action, response_version
  ) values (
    p_idempotency_key, v_row.household_id, v_row.id, 'approve', v_new_version
  );

  insert into public.sheet_sync_outbox (household_id, transaction_id, op, target_version)
  values (v_row.household_id, v_row.id, 'insert', v_new_version);

  return jsonb_build_object(
    'outcome', 'ok',
    'deduplicated', false,
    'transaction', public.tx_json_with_sync(v_row.id)
  );
end;
$$;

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
  set source = v_next_source, tx_date = p_tx_date, description = btrim(p_description),
      category_type = v_clean_category, amount_cents = p_amount_cents,
      sheet_import_origin = v_origin, version = v_new_version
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
  set source = v_next_source, status = 'deleted',
      sheet_import_origin = v_origin, version = v_new_version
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

create or replace function public.retry_failed_outbox_job(p_transaction_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.transactions%rowtype;
  v_job_id uuid;
begin
  select * into v_row
  from public.transactions
  where id = p_transaction_id;

  if not found then
    return false;
  end if;

  if public.caller_member_id(v_row.household_id) is distinct from v_row.member_id then
    raise exception 'Forbidden: you can only retry sync for your own transactions' using errcode = '42501';
  end if;

  select id into v_job_id
  from public.sheet_sync_outbox
  where transaction_id = p_transaction_id and status = 'failed'
  order by created_at desc, target_version desc
  limit 1;

  if v_job_id is null then
    return false;
  end if;

  update public.sheet_sync_outbox
  set status = 'pending', attempt_count = 0, next_attempt_at = now(),
      locked_at = null, last_error = null
  where id = v_job_id;

  return true;
end;
$$;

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
  where id = p_member_id
    and auth_user_id = (select auth.uid())
    and is_active = true;

  if not found then
    raise exception 'Forbidden or inactive member: you can only update your own budget caps' using errcode = '42501';
  end if;

  select * into v_updated from public.members_public where id = p_member_id;
  return to_jsonb(v_updated);
end;
$$;

create or replace function public.rotate_my_ingest_token(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid        uuid := (select auth.uid());
  v_clean_hash text := lower(btrim(coalesce(p_token_hash, '')));
  v_member_id  uuid;
begin
  if v_uid is null then
    raise exception 'Authentication required to rotate ingest token'
      using errcode = '42501';
  end if;

  if v_clean_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid token hash (expected 64 lowercase hex characters)'
      using errcode = '22023';
  end if;

  if v_clean_hash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' then
    raise exception 'Token hash cannot correspond to an empty token'
      using errcode = '22023';
  end if;

  begin
    update public.members
       set ingest_token_hash = v_clean_hash
     where auth_user_id = v_uid
       and is_active = true
    returning id into v_member_id;
  exception
    when unique_violation then
      raise exception 'Could not store token hash; please generate a fresh token'
        using errcode = '22023';
  end;

  if v_member_id is null then
    raise exception 'No active household member linked to your account'
      using errcode = '42501';
  end if;

  return jsonb_build_object(
    'member_id', v_member_id,
    'rotated_at', now()
  );
end;
$$;

-- 5. Revoke anon/public execution and grant authenticated only on all client RPCs.
revoke execute on function public.create_manual_tx(uuid, uuid, text, date, text, text, bigint, text, uuid) from public, anon;
revoke execute on function public.approve_inbox_tx(uuid, int, date, text, text, bigint, uuid) from public, anon;
revoke execute on function public.dismiss_inbox_tx(uuid, int, uuid) from public, anon;
revoke execute on function public.edit_logged_tx(uuid, int, date, text, text, bigint, uuid) from public, anon;
revoke execute on function public.delete_tx(uuid, int, uuid) from public, anon;
revoke execute on function public.retry_failed_outbox_job(uuid) from public, anon;
revoke execute on function public.set_member_category_budget(uuid, text, bigint) from public, anon;
revoke execute on function public.rotate_my_ingest_token(text) from public, anon;
revoke execute on function public.tx_json_with_sync(uuid) from public, anon;

grant execute on function public.create_manual_tx(uuid, uuid, text, date, text, text, bigint, text, uuid) to authenticated;
grant execute on function public.approve_inbox_tx(uuid, int, date, text, text, bigint, uuid) to authenticated;
grant execute on function public.dismiss_inbox_tx(uuid, int, uuid) to authenticated;
grant execute on function public.edit_logged_tx(uuid, int, date, text, text, bigint, uuid) to authenticated;
grant execute on function public.delete_tx(uuid, int, uuid) to authenticated;
grant execute on function public.retry_failed_outbox_job(uuid) to authenticated;
grant execute on function public.set_member_category_budget(uuid, text, bigint) to authenticated;
grant execute on function public.rotate_my_ingest_token(text) to authenticated;
grant execute on function public.tx_json_with_sync(uuid) to authenticated;

commit;
