-- =============================================================================
-- DEPRECATED: Superseded by `supabase/migrations/20261209000015_enforce_auth_rls_and_privacy.sql`
-- =============================================================================
-- The historical standalone pre-000008 hardening script referenced removed
-- Google Sheets sync tables and legacy RPC signatures. Auth RLS enforcement,
-- strict table/view grants, privacy-scoped transaction policies, and hardened
-- SECURITY DEFINER RPC definitions now live directly in the ordered migration:
--
--   supabase/migrations/20261209000015_enforce_auth_rls_and_privacy.sql
--
-- Apply migrations with `supabase db push` (or execute migration 000015 in the
-- Supabase SQL Editor) after linking `public.members.auth_user_id`.
-- This file is retained strictly as an idempotent, non-destructive notice.
-- =============================================================================

do $$
begin
  raise notice 'supabase/hardening/enable_auth_rls.sql is deprecated. Apply supabase/migrations/20261209000015_enforce_auth_rls_and_privacy.sql instead.';

  if exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and policyname in ('mvp_v0_read_households', 'mvp_v0_read_transactions')
  ) then
    raise warning 'Legacy permissive mvp_v0_* RLS policies are still active! Apply supabase/migrations/20261209000015_enforce_auth_rls_and_privacy.sql immediately.';
  end if;
end;
$$;
