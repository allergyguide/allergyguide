-- Harden auth (see docs/SUPABASE.md)
--
-- 1. get_user_salts: fake salts for unknown emails now look exactly like real ones
--    (16 bytes = 32 hex chars) and are keyed by a secret stored in Supabase Vault, so they
--    can't be told apart from real salts or predicted from this (public) source.
-- 2. authorized_users: a narrow UPDATE policy so signup can be retried safely
--    (only the user's own row, and only while setup_complete = false).
--
-- PREREQUISITE (every environment, done by hand, never in git):
--   select vault.create_secret('<long random value>', 'get_user_salts_pepper',
--     'HMAC key for get_user_salts fake salts');
-- Locally, supabase/seed.sql creates a throwaway value.

-- 1. get_user_salts -----------------------------------------------------------------------

create or replace function public.get_user_salts(user_email text)
returns jsonb
language plpgsql
stable
strict
security definer
set search_path = ''
as $$
declare
	result jsonb;
	normalized_email text := lower(user_email);
	pepper text;
begin
	select jsonb_build_object('auth_salt', au.auth_salt, 'kek_salt', au.kek_salt)
	into result
	from public.authorized_users au
	join auth.users u on au.id = u.id
	where u.email = normalized_email;

	if result is not null then
		return result;
	end if;

	select ds.decrypted_secret
	into pepper
	from vault.decrypted_secrets ds
	where ds.name = 'get_user_salts_pepper'
	limit 1;

	-- Fail loudly, not silently, if the environment is misconfigured. Known users are unaffected.
	if pepper is null or pepper = '' then
		raise exception 'get_user_salts: Vault secret get_user_salts_pepper is not configured';
	end if;

	-- 16 bytes -> 32 hex chars, the same format setup-account.ts generates for real salts.
	return jsonb_build_object(
		'auth_salt',
		encode(substring(extensions.hmac('auth:' || normalized_email, pepper, 'sha256') from 1 for 16), 'hex'),
		'kek_salt',
		encode(substring(extensions.hmac('kek:' || normalized_email, pepper, 'sha256') from 1 for 16), 'hex')
	);
end;
$$;

-- create or replace keeps the existing owner and grants. Restated here so this file stands alone.
revoke all on function public.get_user_salts(text) from public;
grant execute on function public.get_user_salts(text) to anon, authenticated, service_role;

-- 2. authorized_users UPDATE policy -------------------------------------------------------

-- Lets signup.ts upsert/retry the row and then mark setup_complete = true.
-- Once setup_complete is true, USING no longer matches, so salts and the wrapped DEK can't
-- change again (a later password-change flow must be built deliberately).
create policy "Users can update their own metadata until setup is complete"
	on public.authorized_users
	for update
	to authenticated
	using ((select auth.uid()) = id and setup_complete = false)
	with check ((select auth.uid()) = id);
