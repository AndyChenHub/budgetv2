-- =============================================================================
-- Budget App — Initial Schema, Outbox, Distributed Lease Lock & Atomic RPCs
-- Note: Uses table-based TTL lease locking (`sheet_sync_locks`) instead of
-- session-scoped pg_advisory_lock so single-writer serialization remains safe
-- across stateless HTTP/PostgREST calls and PgBouncer transaction pooling.
-- =============================================================================

create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. Core Tables
-- -----------------------------------------------------------------------------

create table if not exists public.households (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (char_length(btrim(name)) between 1 and 120),
  currency_code text not null default 'AUD' check (currency_code ~ '^[A-Z]{3}$'),
  categories    text[] not null default array[
    'Groceries',
    'Dining',
    'Transport',
    'Bills & Utilities',
    'Shopping',
    'Entertainment',
    'Health',
    'Travel',
    'Home',
    'Other'
  ],
  sheet_config  jsonb not null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists public.members (
  id                uuid primary key default gen_random_uuid(),
  household_id      uuid not null references public.households(id) on delete cascade,
  auth_user_id      uuid unique, -- Populated when login/auth UI is enabled
  display_name      text not null check (char_length(btrim(display_name)) between 1 and 80),
  avatar_color      text not null default '#0F766E' check (avatar_color ~ '^#[0-9A-Fa-f]{6}$'),
  ingest_token_hash text not null unique check (ingest_token_hash ~ '^[0-9a-f]{64}$'),
  is_active         boolean not null default true,
  created_at        timestamptz not null default now()
);

create index if not exists idx_members_household on public.members (household_id);

-- Safe projection omitting `ingest_token_hash` so client reads never expose hashes.
create or replace view public.members_public as
select
  id,
  household_id,
  auth_user_id,
  display_name,
  avatar_color,
  is_active,
  created_at
from public.members;

create table if not exists public.transactions (
  id                 uuid primary key default gen_random_uuid(),
  sheet_seq          bigint generated always as identity unique,
  household_id       uuid not null references public.households(id) on delete cascade,
  member_id          uuid not null references public.members(id) on delete restrict,
  source             text not null check (source in ('apple_pay_shortcut', 'manual')),
  status             text not null check (status in ('inbox', 'logged', 'dismissed', 'deleted')),
  tx_date            date not null,
  occurred_at        timestamptz not null,
  merchant_raw       text check (merchant_raw is null or char_length(merchant_raw) <= 200),
  description        text not null check (char_length(btrim(description)) between 1 and 200),
  category_type      text check (category_type is null or char_length(btrim(category_type)) between 1 and 80),
  amount_cents       bigint not null check (amount_cents > 0 and amount_cents <= 9999999999),
  card_label         text check (card_label is null or char_length(card_label) <= 100),
  ingest_dedupe_key  text unique,
  client_mutation_id uuid unique,
  version            int not null default 1 check (version >= 1),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint chk_logged_requires_category
    check (status <> 'logged' or (category_type is not null and char_length(btrim(category_type)) > 0))
);

create index if not exists idx_tx_household_status_date
  on public.transactions (household_id, status, tx_date desc, created_at desc);

create index if not exists idx_tx_household_member_status
  on public.transactions (household_id, member_id, status);

-- Ensures retrying approve/edit/dismiss/delete with the same idempotency key
-- returns the committed transaction instead of a spurious 409 Conflict.
create table if not exists public.mutation_idempotency_keys (
  idempotency_key  uuid primary key,
  household_id     uuid not null references public.households(id) on delete cascade,
  transaction_id   uuid not null references public.transactions(id) on delete cascade,
  action           text not null check (action in ('approve', 'dismiss', 'edit', 'delete')),
  response_version int not null check (response_version >= 1),
  created_at       timestamptz not null default now()
);

create index if not exists idx_mut_idem_tx on public.mutation_idempotency_keys (transaction_id);

create table if not exists public.sheet_sync_outbox (
  id              uuid primary key default gen_random_uuid(),
  household_id    uuid not null references public.households(id) on delete cascade,
  transaction_id  uuid not null references public.transactions(id) on delete cascade,
  op              text not null check (op in ('insert', 'update', 'delete')),
  target_version  int not null check (target_version >= 1),
  status          text not null default 'pending' check (status in ('pending', 'processing', 'done', 'failed')),
  attempt_count   int not null default 0 check (attempt_count >= 0),
  max_attempts    int not null default 8 check (max_attempts >= 1),
  next_attempt_at timestamptz not null default now(),
  locked_at       timestamptz,
  last_error      text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (transaction_id, op, target_version)
);

create index if not exists idx_outbox_ready
  on public.sheet_sync_outbox (household_id, next_attempt_at, created_at)
  where status in ('pending', 'processing');

create index if not exists idx_outbox_tx_latest
  on public.sheet_sync_outbox (transaction_id, created_at desc, target_version desc);

create table if not exists public.sheet_row_map (
  transaction_id   uuid primary key references public.transactions(id) on delete cascade,
  spreadsheet_id   text not null,
  sheet_gid        bigint not null,
  sync_tag         text not null,
  sheet_row_number int not null check (sheet_row_number >= 1),
  synced_version   int not null check (synced_version >= 1),
  synced_at        timestamptz not null default now()
);

create unique index if not exists idx_sheet_row_map_tag
  on public.sheet_row_map (spreadsheet_id, sheet_gid, sync_tag);

-- PgBouncer-safe single-writer distributed lease per Google Spreadsheet.
create table if not exists public.sheet_sync_locks (
  spreadsheet_id   text primary key,
  owner_token      uuid not null,
  lease_expires_at timestamptz not null,
  acquired_at      timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 2. Triggers & Read View
-- -----------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_households_updated_at on public.households;
create trigger trg_households_updated_at
  before update on public.households
  for each row execute function public.set_updated_at();

drop trigger if exists trg_transactions_updated_at on public.transactions;
create trigger trg_transactions_updated_at
  before update on public.transactions
  for each row execute function public.set_updated_at();

drop trigger if exists trg_outbox_updated_at on public.sheet_sync_outbox;
create trigger trg_outbox_updated_at
  before update on public.sheet_sync_outbox
  for each row execute function public.set_updated_at();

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
  coalesce(
    case ob.status
      when 'done' then 'synced'
      when 'pending' then 'pending'
      when 'processing' then 'processing'
      when 'failed' then 'failed'
    end,
    'not_synced'
  ) as sync_status,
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

-- -----------------------------------------------------------------------------
-- 3. Atomic RPC Functions (Idempotency + Optimistic Locking + Outbox)
-- -----------------------------------------------------------------------------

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

-- Called by `ingest-apple-pay` Edge Function using service_role.
create or replace function public.ingest_apple_pay_tx(
  p_household_id      uuid,
  p_member_id         uuid,
  p_tx_date           date,
  p_occurred_at       timestamptz,
  p_merchant_raw      text,
  p_description       text,
  p_amount_cents      bigint,
  p_card_label        text,
  p_ingest_dedupe_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tx_id uuid;
  v_existing_id uuid;
begin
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
    ingest_dedupe_key
  ) values (
    p_household_id,
    p_member_id,
    'apple_pay_shortcut',
    'inbox',
    p_tx_date,
    p_occurred_at,
    p_merchant_raw,
    btrim(p_description),
    null,
    p_amount_cents,
    nullif(btrim(coalesce(p_card_label, '')), ''),
    p_ingest_dedupe_key
  )
  on conflict (ingest_dedupe_key) do nothing
  returning id into v_tx_id;

  if v_tx_id is not null then
    return jsonb_build_object(
      'deduplicated', false,
      'transaction', public.tx_json_with_sync(v_tx_id)
    );
  end if;

  select id into v_existing_id
  from public.transactions
  where ingest_dedupe_key = p_ingest_dedupe_key;

  return jsonb_build_object(
    'deduplicated', true,
    'transaction', public.tx_json_with_sync(v_existing_id)
  );
end;
$$;

-- Manual transaction entry (Quick Add) — idempotent via client_mutation_id.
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
  v_tx_id uuid;
  v_existing_id uuid;
  v_clean_category text := nullif(btrim(coalesce(p_category_type, '')), '');
begin
  if p_status not in ('inbox', 'logged') then
    raise exception 'Invalid initial status: %', p_status;
  end if;
  if p_status = 'logged' and v_clean_category is null then
    raise exception 'category_type is required when status is logged';
  end if;

  -- Confirm member belongs to household.
  if not exists (
    select 1 from public.members
    where id = p_member_id and household_id = p_household_id and is_active = true
  ) then
    raise exception 'Active member does not belong to household';
  end if;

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
    client_mutation_id
  ) values (
    p_household_id,
    p_member_id,
    'manual',
    p_status,
    p_tx_date,
    now(),
    null,
    btrim(p_description),
    v_clean_category,
    p_amount_cents,
    nullif(btrim(coalesce(p_card_label, '')), ''),
    p_client_mutation_id
  )
  on conflict (client_mutation_id) do nothing
  returning id into v_tx_id;

  if v_tx_id is null then
    select id into v_existing_id
    from public.transactions
    where client_mutation_id = p_client_mutation_id
      and household_id = p_household_id;

    if v_existing_id is null then
      raise exception 'client_mutation_id already used by another household';
    end if;

    return jsonb_build_object(
      'deduplicated', true,
      'transaction', public.tx_json_with_sync(v_existing_id)
    );
  end if;

  if p_status = 'logged' then
    insert into public.sheet_sync_outbox (
      household_id,
      transaction_id,
      op,
      target_version
    ) values (
      p_household_id,
      v_tx_id,
      'insert',
      1
    );
  end if;

  return jsonb_build_object(
    'deduplicated', false,
    'transaction', public.tx_json_with_sync(v_tx_id)
  );
end;
$$;

-- Approve/sort an inbox transaction -> logged + enqueue Google Sheets insert.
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

  -- Lock transaction row FIRST so concurrent retries carrying the exact same
  -- idempotency_key serialize before inspecting mutation_idempotency_keys.
  select * into v_row
  from public.transactions
  where id = p_transaction_id
  for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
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

  insert into public.sheet_sync_outbox (
    household_id, transaction_id, op, target_version
  ) values (
    v_row.household_id, v_row.id, 'insert', v_new_version
  );

  return jsonb_build_object(
    'outcome', 'ok',
    'deduplicated', false,
    'transaction', public.tx_json_with_sync(v_row.id)
  );
end;
$$;

-- Dismiss a false/declined inbox tap (never hits Google Sheets).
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

-- Edit an already-logged transaction + enqueue Google Sheets update.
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

  insert into public.sheet_sync_outbox (
    household_id, transaction_id, op, target_version
  ) values (
    v_row.household_id, v_row.id, 'update', v_new_version
  );

  return jsonb_build_object(
    'outcome', 'ok',
    'deduplicated', false,
    'transaction', public.tx_json_with_sync(v_row.id)
  );
end;
$$;

-- Soft-delete a transaction; enqueues Sheet delete only if previously logged.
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
    insert into public.sheet_sync_outbox (
      household_id, transaction_id, op, target_version
    ) values (
      v_row.household_id, v_row.id, 'delete', v_new_version
    );
  end if;

  return jsonb_build_object(
    'outcome', 'ok',
    'deduplicated', false,
    'transaction', public.tx_json_with_sync(v_row.id)
  );
end;
$$;

-- Manual retry trigger for dead-lettered failed sync rows.
create or replace function public.retry_failed_outbox_job(p_transaction_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_job_id uuid;
begin
  select id into v_job_id
  from public.sheet_sync_outbox
  where transaction_id = p_transaction_id and status = 'failed'
  order by created_at desc, target_version desc
  limit 1;

  if v_job_id is null then
    return false;
  end if;

  update public.sheet_sync_outbox
  set
    status = 'pending',
    attempt_count = 0,
    next_attempt_at = now(),
    locked_at = null,
    last_error = null
  where id = v_job_id;

  return true;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Single-Writer Distributed Lease & Outbox Claim RPCs (service_role only)
-- -----------------------------------------------------------------------------

create or replace function public.acquire_sheet_sync_lock(
  p_spreadsheet_id text,
  p_owner_token    uuid,
  p_ttl_seconds    int default 60
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
begin
  insert into public.sheet_sync_locks (spreadsheet_id, owner_token, lease_expires_at, acquired_at)
  values (p_spreadsheet_id, p_owner_token, now() + make_interval(secs => greatest(p_ttl_seconds, 10)), now())
  on conflict (spreadsheet_id) do update
    set
      owner_token = excluded.owner_token,
      lease_expires_at = excluded.lease_expires_at,
      acquired_at = now()
    where public.sheet_sync_locks.lease_expires_at < now()
       or public.sheet_sync_locks.owner_token = excluded.owner_token
  returning owner_token into v_owner;

  return v_owner = p_owner_token;
end;
$$;

create or replace function public.release_sheet_sync_lock(
  p_spreadsheet_id text,
  p_owner_token    uuid
)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.sheet_sync_locks
  where spreadsheet_id = p_spreadsheet_id and owner_token = p_owner_token;
$$;

create or replace function public.claim_outbox_batch(
  p_household_id uuid,
  p_limit        int default 25
)
returns table (
  job_id         uuid,
  household_id   uuid,
  transaction_id uuid,
  op             text,
  target_version int,
  attempt_count  int,
  max_attempts   int,
  sheet_seq      bigint,
  tx_date        date,
  description    text,
  category_type  text,
  amount_cents   bigint,
  tx_status      text,
  tx_version     int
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
    t.tx_date,
    t.description,
    t.category_type,
    t.amount_cents,
    t.status as tx_status,
    t.version as tx_version
  from updated u
  join public.transactions t on t.id = u.transaction_id
  order by u.created_at asc, u.target_version asc;
end;
$$;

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
        sheet_row_number = excluded.sheet_row_number,
        synced_version = greatest(public.sheet_row_map.synced_version, excluded.synced_version),
        synced_at = now();
  end if;
end;
$$;

create or replace function public.fail_outbox_job(
  p_job_id uuid,
  p_error  text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_attempts int;
  v_max int;
  v_delay_secs int;
begin
  select attempt_count + 1, max_attempts
  into v_attempts, v_max
  from public.sheet_sync_outbox
  where id = p_job_id
  for update;

  if not found then
    return;
  end if;

  v_delay_secs := least(3600, 15 * (2 ^ least(v_attempts, 8))::int);

  update public.sheet_sync_outbox
  set
    attempt_count = v_attempts,
    status = case when v_attempts >= v_max then 'failed' else 'pending' end,
    next_attempt_at = now() + make_interval(secs => v_delay_secs),
    locked_at = null,
    last_error = left(coalesce(p_error, 'Unknown sync error'), 1000)
  where id = p_job_id;
end;
$$;

-- Restrict service-only RPCs so `anon`/`authenticated` clients cannot call them directly.
revoke execute on function public.ingest_apple_pay_tx(uuid, uuid, date, timestamptz, text, text, bigint, text, text) from public, anon, authenticated;
revoke execute on function public.acquire_sheet_sync_lock(text, uuid, int) from public, anon, authenticated;
revoke execute on function public.release_sheet_sync_lock(text, uuid) from public, anon, authenticated;
revoke execute on function public.claim_outbox_batch(uuid, int) from public, anon, authenticated;
revoke execute on function public.complete_outbox_job(uuid, text, bigint, text, int, int, boolean) from public, anon, authenticated;
revoke execute on function public.fail_outbox_job(uuid, text) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 5. Row-Level Security (MVP v0 — Auth Deferred)
-- WARNING: Replace the permissive MVP v0 `anon` read policies below with the
-- authenticated JWT household policies before any public TestFlight/App Store release!
-- -----------------------------------------------------------------------------

alter table public.households enable row level security;
alter table public.members enable row level security;
alter table public.transactions enable row level security;
alter table public.mutation_idempotency_keys enable row level security;
alter table public.sheet_sync_outbox enable row level security;
alter table public.sheet_row_map enable row level security;
alter table public.sheet_sync_locks enable row level security;

-- Block direct client access to raw `members` (protects `ingest_token_hash`),
-- internal lock/idempotency tables, and row maps.
revoke all on public.members from anon, authenticated;
grant select on public.members_public to anon, authenticated;
grant select on public.transactions_with_sync to anon, authenticated;

-- MVP v0 trusted-household dev read policies (writes happen via SECURITY DEFINER RPCs):
create policy "mvp_v0_read_households" on public.households
  for select to anon, authenticated using (true);

create policy "mvp_v0_read_transactions" on public.transactions
  for select to anon, authenticated using (true);

create policy "mvp_v0_read_outbox_status" on public.sheet_sync_outbox
  for select to anon, authenticated using (true);

-- Production Auth & RLS Migration Checklist (REQUIRED before public release):
-- IMPORTANT: Enabling table RLS alone is NOT sufficient because the 6 client
-- RPCs (`create_manual_tx`, `approve_inbox_tx`, `dismiss_inbox_tx`,
-- `edit_logged_tx`, `delete_tx`, `retry_failed_outbox_job`) are SECURITY DEFINER
-- (bypassing RLS), and `members_public` runs as owner to hide `ingest_token_hash`.
-- When enabling Supabase Auth in a follow-up migration, you MUST:
--   1. Drop all `mvp_v0_*` policies and add `to authenticated` JWT RLS policies
--      on `households`, `transactions`, and `sheet_sync_outbox`.
--   2. Update `members_public` to filter by caller membership:
--      `where exists (select 1 from public.members me where me.household_id = members.household_id and me.auth_user_id = (select auth.uid()) and me.is_active = true)`
--   3. REVOKE EXECUTE on all 6 client RPCs from `public, anon` (grant only to `authenticated`),
--      and add an `auth.uid()` active-household-membership guard inside every RPC
--      before modifying or returning any row.

-- -----------------------------------------------------------------------------
-- 6. Realtime Publication
-- -----------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.transactions;
    alter publication supabase_realtime add table public.sheet_sync_outbox;
  end if;
exception
  when duplicate_object then null;
end;
$$;
