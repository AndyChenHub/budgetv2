-- =============================================================================
-- Self-Serve Apple Pay Shortcut Ingest Token Rotation (strictly auth.uid())
-- =============================================================================
-- Lets each signed-in household member rotate THEIR OWN SHA-256 hashed
-- `members.ingest_token_hash` right from the in-app "Connect Apple Wallet"
-- popup without exposing plaintext tokens to Postgres logs, PostgREST payloads,
-- or other household members.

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

  -- Reject SHA-256 of the empty string so no blank token can ever be enrolled.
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

revoke execute on function public.rotate_my_ingest_token(text) from public, anon;
grant execute on function public.rotate_my_ingest_token(text) to authenticated;
