-- Household category reordering RPC and reserved `INCOME` category guard
-- so logged one-off income entries (`category_type = 'INCOME'`, `amount_cents < 0`)
-- never collide with user-created spending categories.

create or replace function public.reorder_household_categories(
  p_household_id uuid,
  p_categories   text[]
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current text[];
  v_item text;
  v_matched text;
  v_key text;
  v_seen text[] := '{}'::text[];
  v_reordered text[] := '{}'::text[];
  v_fallback text := null;
  v_next text[];
begin
  if public.caller_member_id(p_household_id) is null then
    raise exception 'Forbidden: not an active household member' using errcode = '42501';
  end if;
  if p_categories is null or coalesce(array_length(p_categories, 1), 0) < 1 then
    raise exception 'Category order list is required' using errcode = '22023';
  end if;

  select categories
  into v_current
  from public.households
  where id = p_household_id
  for update;

  if not found then
    raise exception 'Household not found';
  end if;

  if coalesce(array_length(p_categories, 1), 0) <> coalesce(array_length(v_current, 1), 0) then
    raise exception 'Category order must include every existing household category' using errcode = '22023';
  end if;

  foreach v_item in array p_categories loop
    v_key := upper(btrim(coalesce(v_item, '')));
    if v_key = '' or v_key = any(v_seen) then
      raise exception 'Category order contains blank or duplicate entries' using errcode = '22023';
    end if;

    select c into v_matched
    from unnest(v_current) as c
    where upper(btrim(c)) = v_key
    limit 1;

    if v_matched is null then
      raise exception 'Unknown category "%" in reorder list', v_item using errcode = '22023';
    end if;

    v_seen := array_append(v_seen, v_key);
    if v_key = 'UNCATEGORISED' then
      v_fallback := v_matched;
    else
      v_reordered := array_append(v_reordered, v_matched);
    end if;
  end loop;

  if v_fallback is not null then
    v_next := array_append(v_reordered, v_fallback);
  else
    v_next := v_reordered;
  end if;

  update public.households
  set categories = v_next
  where id = p_household_id;

  return public.household_json_public(p_household_id);
end;
$$;

revoke all on function public.reorder_household_categories(uuid, text[]) from public, anon, authenticated;
grant execute on function public.reorder_household_categories(uuid, text[]) to authenticated;

-- Guard `INCOME` as a reserved name in add/rename while preserving exact signatures from 000013.
create or replace function public.add_household_category(
  p_household_id uuid,
  p_name         text,
  p_color        text default null,
  p_icon         text default null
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
  v_styles jsonb;
  v_entry jsonb;
begin
  if public.caller_member_id(p_household_id) is null then
    raise exception 'Forbidden: not an active household member' using errcode = '42501';
  end if;
  if char_length(v_clean) < 1 or char_length(v_clean) > 40 then
    raise exception 'Category name must be 1 to 40 characters';
  end if;
  if v_clean = 'INCOME' then
    raise exception 'Income is reserved for logged income entries' using errcode = '22023';
  end if;

  v_entry := public.merge_category_style('{}'::jsonb, p_color, p_icon);

  select categories, coalesce(category_styles, '{}'::jsonb)
  into v_current, v_styles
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

  v_styles := v_styles - v_clean;
  if v_entry <> '{}'::jsonb then
    v_styles := jsonb_set(v_styles, array[v_clean], v_entry, true);
  end if;

  update public.households
  set
    categories = v_next,
    category_styles = v_styles
  where id = p_household_id;

  return public.household_json_public(p_household_id);
end;
$$;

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
  v_old text := btrim(coalesce(p_old_name, ''));
  v_new text := upper(regexp_replace(btrim(coalesce(p_new_name, '')), '\s+', ' ', 'g'));
  v_current text[];
  v_matched text;
  v_matched_key text;
  v_next text[];
  v_shared jsonb;
  v_orig_styles jsonb;
  v_styles jsonb;
  v_entry jsonb;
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
  if v_new = 'INCOME' then
    raise exception 'Income is reserved for logged income entries' using errcode = '22023';
  end if;

  perform public.merge_category_style('{}'::jsonb, p_color, p_icon);

  select categories, shared_category_budgets, coalesce(category_styles, '{}'::jsonb)
  into v_current, v_shared, v_orig_styles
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

  v_matched_key := upper(btrim(v_matched));
  v_entry := public.merge_category_style(
    coalesce(v_orig_styles -> v_matched, v_orig_styles -> v_matched_key),
    p_color,
    p_icon
  );
  v_styles := v_orig_styles - v_matched - v_matched_key;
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
    category_styles = v_styles,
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
    and upper(btrim(category_type)) = v_matched_key;

  update public.recurring_items
  set category_type = v_new
  where household_id = p_household_id
    and category_type is not null
    and upper(btrim(category_type)) = v_matched_key;

  return public.household_json_public(p_household_id);
end;
$$;
