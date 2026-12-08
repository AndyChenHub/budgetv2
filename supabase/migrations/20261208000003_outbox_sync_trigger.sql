-- =============================================================================
-- Migration 000003: Automated Outbox Sync Dispatch Trigger (pg_net + Vault)
-- =============================================================================
-- Fires an asynchronous HTTPS POST to the `sync-sheets` Edge Function whenever
-- a `sheet_sync_outbox` row is inserted or re-queued as `'pending'`.
--
-- Prerequisites in Supabase Dashboard (or SQL Editor) before live dispatch runs:
--   1. Enable extensions `pg_net` (and `pg_cron` for backoff retry sweeps).
--   2. Store two secrets in Supabase Vault (never hardcode keys in SQL):
--        select vault.create_secret(
--          'https://<YOUR_PROJECT_REF>.supabase.co/functions/v1/sync-sheets',
--          'budget_sync_function_url',
--          'Edge Function URL for sync-sheets'
--        );
--        select vault.create_secret(
--          '<YOUR_SYNC_WORKER_SECRET>',
--          'budget_sync_worker_secret',
--          'Must match SYNC_WORKER_SECRET Edge Function secret'
--        );
--
-- When `pg_net`, `vault`, or the two secrets are absent (e.g. fresh local DB or
-- staging before secrets are provisioned), the dispatcher safely no-ops and
-- leaves the outbox job `'pending'` for manual or `pg_cron` execution.
--
-- Rollback:
--   drop trigger if exists trg_dispatch_sheet_sync_outbox on public.sheet_sync_outbox;
--   drop function if exists public.trg_fn_dispatch_sheet_sync_outbox();
--   drop function if exists public.dispatch_sheet_sync_outbox(uuid);
--   drop function if exists public.sweep_due_sheet_sync_outbox();
-- =============================================================================

create or replace function public.dispatch_sheet_sync_outbox(p_household_id uuid)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text;
  v_secret text;
  v_request_id bigint;
begin
  if p_household_id is null then
    return null;
  end if;

  -- Skip gracefully if pg_net or Supabase Vault are not installed yet.
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null
     or to_regclass('vault.decrypted_secrets') is null then
    return null;
  end if;

  execute $q$
    select decrypted_secret
    from vault.decrypted_secrets
    where name = 'budget_sync_function_url'
    order by created_at desc
    limit 1
  $q$ into v_url;

  execute $q$
    select decrypted_secret
    from vault.decrypted_secrets
    where name = 'budget_sync_worker_secret'
    order by created_at desc
    limit 1
  $q$ into v_secret;

  if v_url is null or btrim(v_url) = '' or v_secret is null or btrim(v_secret) = '' then
    return null;
  end if;

  execute $q$
    select net.http_post(
      url := $1,
      body := jsonb_build_object('householdId', $2::text),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'X-Sync-Secret', $3
      ),
      timeout_milliseconds := 5000
    )
  $q$ into v_request_id using btrim(v_url), p_household_id, btrim(v_secret);

  return v_request_id;
exception
  when others then
    -- Never roll back an approved transaction because of a dispatch network enqueue glitch.
    raise log 'dispatch_sheet_sync_outbox skipped for household %: %', p_household_id, sqlerrm;
    return null;
end;
$$;

revoke execute on function public.dispatch_sheet_sync_outbox(uuid) from public, anon, authenticated;

-- Trigger wrapper invoked after inserting or manually retrying a pending outbox row.
create or replace function public.trg_fn_dispatch_sheet_sync_outbox()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Only trigger immediately when the job is due now (delayed exponential-backoff
  -- retries with future next_attempt_at are picked up by `sweep_due_sheet_sync_outbox`).
  if new.status = 'pending' and new.next_attempt_at <= now() then
    perform public.dispatch_sheet_sync_outbox(new.household_id);
  end if;
  return new;
end;
$$;

revoke execute on function public.trg_fn_dispatch_sheet_sync_outbox() from public, anon, authenticated;

drop trigger if exists trg_dispatch_sheet_sync_outbox on public.sheet_sync_outbox;

create trigger trg_dispatch_sheet_sync_outbox
  after insert or update of status, next_attempt_at
  on public.sheet_sync_outbox
  for each row
  when (new.status = 'pending')
  execute function public.trg_fn_dispatch_sheet_sync_outbox();

-- Sweeper for delayed backoff retries and expired `'processing'` leases (> 2 min).
-- Schedule once in Supabase SQL Editor after enabling `pg_cron`:
--   select cron.schedule(
--     'budget-sheet-sync-sweep',
--     '* * * * *',
--     $$select public.sweep_due_sheet_sync_outbox();$$
--   );
create or replace function public.sweep_due_sheet_sync_outbox()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hh uuid;
  v_count int := 0;
begin
  for v_hh in
    select distinct o.household_id
    from public.sheet_sync_outbox o
    where (o.status = 'pending' and o.next_attempt_at <= now())
       or (o.status = 'processing' and o.locked_at < now() - interval '2 minutes')
  loop
    if public.dispatch_sheet_sync_outbox(v_hh) is not null then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

revoke execute on function public.sweep_due_sheet_sync_outbox() from public, anon, authenticated;
