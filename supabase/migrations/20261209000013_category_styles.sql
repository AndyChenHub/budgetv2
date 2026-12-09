-- Custom household-synced category colours and icons stored on `public.households.category_styles`.
-- Additive & backward-compatible with pre-OTA v2.1.0 clients (trailing DEFAULT NULL params).

alter table public.households
  add column if not exists category_styles jsonb not null default '{}'::jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_households_category_styles_object'
      and conrelid = 'public.households'::regclass
  ) then
    alter table public.households
      add constraint chk_households_category_styles_object
      check (jsonb_typeof(category_styles) = 'object');
  end if;
end;
$$;

-- Safe internal helper: validates optional #RRGGBB colour and outline icon key and merges into entry.
create or replace function public.merge_category_style(
  p_existing jsonb,
  p_color    text default null,
  p_icon     text default null
)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  v_entry jsonb := case
    when jsonb_typeof(p_existing) = 'object' then p_existing
    else '{}'::jsonb
  end;
  v_color text := nullif(btrim(coalesce(p_color, '')), '');
  v_icon  text := nullif(btrim(coalesce(p_icon, '')), '');
begin
  if v_color is not null then
    if v_color !~ '^#[0-9A-Fa-f]{6}$' then
      raise exception 'Category colour must be a #RRGGBB hex value' using errcode = '22023';
    end if;
    v_entry := jsonb_set(v_entry, '{color}', to_jsonb(upper(v_color)), true);
  end if;

  if v_icon is not null then
    if v_icon !~ '^[a-z0-9-]{1,48}$' then
      raise exception 'Invalid category icon key' using errcode = '22023';
    end if;
    v_entry := jsonb_set(v_entry, '{icon}', to_jsonb(v_icon), true);
  end if;

  return v_entry;
end;
$$;

revoke all on function public.merge_category_style(jsonb, text, text) from public, anon, authenticated;

-- Include `category_styles` in the safe household JSON projection helper.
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
    'category_styles', coalesce(h.category_styles, '{}'::jsonb),
    'shared_category_budgets', h.shared_category_budgets,
    'yearly_savings_goal', h.yearly_savings_goal,
    'created_at', h.created_at
  )
  from public.households h
  where h.id = p_household_id;
$$;

revoke all on function public.household_json_public(uuid) from public, anon, authenticated;

-- Drop narrower 2-arg signature so PostgREST resolves uniquely while keeping defaults backward-compatible.
drop function if exists public.add_household_category(uuid, text);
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

-- Drop narrower 3-arg signature so PostgREST resolves uniquely while supporting simultaneous rename + style edit.
drop function if exists public.rename_household_category(uuid, text, text);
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

  -- Validate optional colour/icon syntax upfront before mutating state.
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

-- Update colour/icon for any existing household category (including UNCATEGORISED).
create or replace function public.set_category_style(
  p_household_id  uuid,
  p_category_type text,
  p_color         text default null,
  p_icon          text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target text := btrim(coalesce(p_category_type, ''));
  v_current text[];
  v_matched text;
  v_key text;
  v_styles jsonb;
  v_entry jsonb;
begin
  if public.caller_member_id(p_household_id) is null then
    raise exception 'Forbidden: not an active household member' using errcode = '42501';
  end if;
  if char_length(v_target) < 1 or char_length(v_target) > 80 then
    raise exception 'Category is required';
  end if;

  perform public.merge_category_style('{}'::jsonb, p_color, p_icon);

  select categories, coalesce(category_styles, '{}'::jsonb)
  into v_current, v_styles
  from public.households
  where id = p_household_id
  for update;

  if not found then
    raise exception 'Household not found';
  end if;

  select c into v_matched
  from unnest(v_current) as c
  where upper(btrim(c)) = upper(v_target)
  limit 1;

  if v_matched is null then
    raise exception 'Category not found';
  end if;

  v_key := upper(btrim(v_matched));
  v_entry := public.merge_category_style(
    coalesce(v_styles -> v_matched, v_styles -> v_key),
    p_color,
    p_icon
  );

  v_styles := v_styles - v_matched - v_key;
  if v_entry <> '{}'::jsonb then
    v_styles := jsonb_set(v_styles, array[v_key], v_entry, true);
  end if;

  update public.households
  set category_styles = v_styles
  where id = p_household_id;

  return public.household_json_public(p_household_id);
end;
$$;

-- Also prune deleted category entry from `category_styles`.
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
  v_matched_key text;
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

  v_matched_key := upper(btrim(v_matched));

  select coalesce(array_agg(c order by ord), '{}'::text[])
  into v_next
  from unnest(v_current) with ordinality as t(c, ord)
  where upper(btrim(c)) <> v_matched_key;

  if not ('UNCATEGORISED' = any(v_next)) then
    v_next := array_append(v_next, 'UNCATEGORISED');
  end if;

  update public.households
  set
    categories = v_next,
    category_styles = coalesce(category_styles, '{}'::jsonb) - v_matched - v_matched_key,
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
    and upper(btrim(category_type)) = v_matched_key;

  update public.recurring_items
  set category_type = null
  where household_id = p_household_id
    and category_type is not null
    and upper(btrim(category_type)) = v_matched_key;

  return public.household_json_public(p_household_id);
end;
$$;

revoke all on function public.add_household_category(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.add_household_category(uuid, text, text, text) to authenticated;

revoke all on function public.rename_household_category(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.rename_household_category(uuid, text, text, text, text) to authenticated;

revoke all on function public.set_category_style(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.set_category_style(uuid, text, text, text) to authenticated;

revoke all on function public.delete_household_category(uuid, text) from public, anon, authenticated;
grant execute on function public.delete_household_category(uuid, text) to authenticated;
