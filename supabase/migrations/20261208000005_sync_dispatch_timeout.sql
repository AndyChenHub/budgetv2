-- =============================================================================
-- Migration 000005: Raise pg_net sync dispatch timeout to 25s
-- =============================================================================
-- Edge Function cold starts and automatic first-of-month Google Sheet tab
-- duplication (`duplicateSheet` + `J:M` cleanup + `insertRowAtomic`) can take
-- more than 5 seconds round-trip. Raising `timeout_milliseconds` to 25000 keeps
-- `net._http_response` statuses accurate without changing trigger semantics.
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
      timeout_milliseconds := 25000
    )
  $q$ into v_request_id using btrim(v_url), p_household_id, btrim(v_secret);

  return v_request_id;
exception
  when others then
    raise log 'dispatch_sheet_sync_outbox skipped for household %: %', p_household_id, sqlerrm;
    return null;
end;
$$;

revoke execute on function public.dispatch_sheet_sync_outbox(uuid) from public, anon, authenticated;
