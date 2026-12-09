-- =============================================================================
-- Migration 000010: Per-Member One-Time Setup Flag & Joint Yearly Savings Goal
-- =============================================================================
-- Appends `setup_completed_at` to `public.members` / `public.members_public`
-- so each household member (Andrew, Annie, etc.) is guided through a one-time
-- budgeting setup wizard persisted across reinstalls. Also enforces that the
-- household yearly savings goal is always joint (`scope = 'all'`).
-- =============================================================================

alter table public.members
  add column if not exists setup_completed_at timestamptz null;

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
  m.category_budgets,
  m.setup_completed_at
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

create or replace function public.complete_my_setup()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated public.members_public%rowtype;
begin
  update public.members
  set setup_completed_at = coalesce(setup_completed_at, now())
  where auth_user_id = (select auth.uid())
    and is_active = true;

  if not found then
    raise exception 'Forbidden or inactive member: could not mark setup complete' using errcode = '42501';
  end if;

  select * into v_updated
  from public.members_public
  where auth_user_id = (select auth.uid())
    and is_active = true
  limit 1;

  return to_jsonb(v_updated);
end;
$$;

revoke execute on function public.complete_my_setup() from public, anon;
grant execute on function public.complete_my_setup() to authenticated;

-- Keep the yearly savings goal strictly joint across the entire household.
alter table public.households
  alter column yearly_savings_goal set default
    '{"name":"Joint Yearly Savings Goal","targetCents":1200000,"savedOverrideCents":null,"scope":"all"}'::jsonb;

update public.households
set yearly_savings_goal = jsonb_set(
  case
    when yearly_savings_goal ->> 'name' = 'Yearly Savings Goal'
      then jsonb_set(yearly_savings_goal, '{name}', '"Joint Yearly Savings Goal"'::jsonb, true)
    else yearly_savings_goal
  end,
  '{scope}',
  '"all"'::jsonb,
  true
);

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

  update public.households
  set yearly_savings_goal = jsonb_build_object(
    'name', v_name,
    'targetCents', p_target_cents,
    'savedOverrideCents', p_saved_override_cents,
    'scope', 'all'
  )
  where id = p_household_id;

  if not found then
    raise exception 'Household not found';
  end if;

  return public.household_json_public(p_household_id);
end;
$$;

revoke execute on function public.set_yearly_savings_goal(uuid, text, bigint, bigint, text) from public, anon;
grant execute on function public.set_yearly_savings_goal(uuid, text, bigint, bigint, text) to authenticated;
