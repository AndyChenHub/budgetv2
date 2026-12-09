-- =============================================================================
-- Migration 000011: Bank Statement Import Support (Zero File Storage)
-- =============================================================================
-- Allows importing ephemerally parsed bank statement rows straight into the
-- caller's private `To Sort` (`inbox`) queue with exact statement calendar
-- dates (`tx_date`), strict integer minor units (`amount_cents`), occurrence-
-- indexed SHA-256 `ingest_dedupe_key` idempotency, and race-safe 1-to-1
-- multiset deduplication against the member's existing `inbox`/`logged` rows.
-- Raw statement files are never stored in Postgres or Supabase Storage.
-- =============================================================================

alter table public.transactions
  drop constraint if exists transactions_source_check,
  add constraint transactions_source_check
    check (source in ('apple_pay_shortcut', 'manual', 'bank_statement'));

create index if not exists idx_tx_member_date_amount_active
  on public.transactions (household_id, member_id, tx_date, amount_cents)
  where status in ('inbox', 'logged');

create or replace function public.import_bank_statement_txs(
  p_household_id uuid,
  p_items        jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member_id       uuid := public.caller_member_id(p_household_id);
  v_item_count      int;
  v_item            jsonb;
  v_tx_date_raw     text;
  v_tx_date         date;
  v_description     text;
  v_merchant_raw    text;
  v_norm_desc       text;
  v_norm_raw        text;
  v_amount_text     text;
  v_amount_cents    bigint;
  v_card_label      text;
  v_dedupe_key      text;
  v_existing_id     uuid;
  v_inserted_id     uuid;
  v_consumed_ids    uuid[] := array[]::uuid[];
  v_inserted_rows   jsonb := '[]'::jsonb;
  v_inserted_count  int := 0;
  v_duplicate_count int := 0;
begin
  if v_member_id is null then
    raise exception 'Forbidden: not an active household member' using errcode = '42501';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'p_items must be a JSON array';
  end if;

  v_item_count := jsonb_array_length(p_items);
  if v_item_count < 1 or v_item_count > 500 then
    raise exception 'Import batch must contain between 1 and 500 items';
  end if;

  -- Transaction-scoped lock (safe with PgBouncer transaction pooling) prevents
  -- concurrent double-imports by the same member from bypassing multiset checks.
  perform pg_advisory_xact_lock(
    hashtext('import_bank_statement'),
    hashtext(v_member_id::text)
  );

  for v_item in
    select value from jsonb_array_elements(p_items)
  loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'Each statement item must be a JSON object';
    end if;

    v_tx_date_raw := btrim(coalesce(v_item ->> 'tx_date', ''));
    if v_tx_date_raw !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'Invalid tx_date format';
    end if;
    v_tx_date := v_tx_date_raw::date;
    if to_char(v_tx_date, 'YYYY-MM-DD') <> v_tx_date_raw then
      raise exception 'Invalid calendar date';
    end if;

    v_description := btrim(coalesce(v_item ->> 'description', ''));
    if char_length(v_description) < 1 or char_length(v_description) > 200 then
      raise exception 'description must be between 1 and 200 characters';
    end if;

    v_merchant_raw := nullif(btrim(coalesce(v_item ->> 'merchant_raw', '')), '');
    if v_merchant_raw is not null and char_length(v_merchant_raw) > 200 then
      raise exception 'merchant_raw must be 200 characters or fewer';
    end if;

    if jsonb_typeof(v_item -> 'amount_cents') <> 'number' then
      raise exception 'amount_cents must be an integer';
    end if;
    v_amount_text := btrim(v_item ->> 'amount_cents');
    if v_amount_text !~ '^-?\d{1,12}$' then
      raise exception 'amount_cents must be an exact integer';
    end if;
    v_amount_cents := v_amount_text::bigint;
    if v_amount_cents = 0 or abs(v_amount_cents) > 9999999999 then
      raise exception 'amount_cents must be non-zero and within supported bounds';
    end if;

    v_card_label := nullif(btrim(coalesce(v_item ->> 'card_label', '')), '');
    if v_card_label is not null and char_length(v_card_label) > 100 then
      raise exception 'card_label must be 100 characters or fewer';
    end if;

    v_dedupe_key := lower(btrim(coalesce(v_item ->> 'ingest_dedupe_key', '')));
    if v_dedupe_key !~ '^[0-9a-f]{64}$' then
      raise exception 'ingest_dedupe_key must be a 64-character lowercase SHA-256 hex digest';
    end if;

    -- 1. Idempotent re-import check (never re-inserts previously imported rows).
    --    Record the matched row ID in v_consumed_ids so a second genuine
    --    same-day repeat purchase (occurrence #2) is not doubly suppressed.
    select t.id into v_existing_id
    from public.transactions t
    where t.ingest_dedupe_key = v_dedupe_key
    limit 1;

    if v_existing_id is not null then
      v_consumed_ids := array_append(v_consumed_ids, v_existing_id);
      v_duplicate_count := v_duplicate_count + 1;
      continue;
    end if;

    -- 2. 1-to-1 multiset exact check against the member's active stored rows
    --    (e.g. matching manual entries or same-day Apple Pay taps).
    v_norm_desc := lower(regexp_replace(v_description, '\s+', ' ', 'g'));
    v_norm_raw := case
      when v_merchant_raw is not null
        then lower(regexp_replace(v_merchant_raw, '\s+', ' ', 'g'))
      else null
    end;

    select t.id into v_existing_id
    from public.transactions t
    where t.household_id = p_household_id
      and t.member_id = v_member_id
      and t.status in ('inbox', 'logged')
      and t.tx_date = v_tx_date
      and t.amount_cents = v_amount_cents
      and not (t.id = any(v_consumed_ids))
      and (
        lower(regexp_replace(btrim(t.description), '\s+', ' ', 'g')) = v_norm_desc
        or (
          t.merchant_raw is not null
          and lower(regexp_replace(btrim(t.merchant_raw), '\s+', ' ', 'g')) = v_norm_desc
        )
        or (
          v_norm_raw is not null
          and (
            lower(regexp_replace(btrim(t.description), '\s+', ' ', 'g')) = v_norm_raw
            or (
              t.merchant_raw is not null
              and lower(regexp_replace(btrim(t.merchant_raw), '\s+', ' ', 'g')) = v_norm_raw
            )
          )
        )
      )
    order by t.created_at asc, t.id asc
    limit 1;

    if v_existing_id is not null then
      v_consumed_ids := array_append(v_consumed_ids, v_existing_id);
      v_duplicate_count := v_duplicate_count + 1;
      continue;
    end if;

    -- Date-only UTC midnight avoids fabricating a local clock time on display.
    insert into public.transactions (
      household_id,
      member_id,
      source,
      status,
      budget_scope,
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
      v_member_id,
      'bank_statement',
      'inbox',
      'personal',
      v_tx_date,
      (v_tx_date_raw || 'T00:00:00Z')::timestamptz,
      v_merchant_raw,
      v_description,
      null,
      v_amount_cents,
      v_card_label,
      v_dedupe_key
    )
    on conflict (ingest_dedupe_key) do nothing
    returning id into v_inserted_id;

    if v_inserted_id is null then
      v_duplicate_count := v_duplicate_count + 1;
    else
      v_consumed_ids := array_append(v_consumed_ids, v_inserted_id);
      v_inserted_count := v_inserted_count + 1;
      v_inserted_rows := v_inserted_rows || jsonb_build_array(public.tx_json_with_sync(v_inserted_id));
    end if;
  end loop;

  return jsonb_build_object(
    'insertedCount', v_inserted_count,
    'duplicateCount', v_duplicate_count,
    'transactions', v_inserted_rows
  );
end;
$$;

revoke execute on function public.import_bank_statement_txs(uuid, jsonb) from public, anon;
grant execute on function public.import_bank_statement_txs(uuid, jsonb) to authenticated;
