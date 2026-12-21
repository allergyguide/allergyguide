-- get_user_salts: check the Vault secret before looking the email up
--
-- PREREQUISITE: see supabase/README.md, "Rebuilding the project".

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
	select ds.decrypted_secret
	into pepper
	from vault.decrypted_secrets ds
	where ds.name = 'get_user_salts_pepper'
	limit 1;

	-- Fail loudly, and identically for every email, if the environment is misconfigured
	if pepper is null or pepper = '' then
		raise exception 'get_user_salts: Vault secret get_user_salts_pepper is not configured';
	end if;

	select jsonb_build_object('auth_salt', au.auth_salt, 'kek_salt', au.kek_salt)
	into result
	from public.authorized_users au
	join auth.users u on au.id = u.id
	where u.email = normalized_email;

	if result is not null then
		return result;
	end if;

	-- Fake salts for unknown emails: 16 bytes -> 32 hex chars, the same format setup-account.ts generates for real salts
	return jsonb_build_object(
		'auth_salt',
		encode(substring(extensions.hmac('auth:' || normalized_email, pepper, 'sha256') from 1 for 16), 'hex'),
		'kek_salt',
		encode(substring(extensions.hmac('kek:' || normalized_email, pepper, 'sha256') from 1 for 16), 'hex')
	);
end;
$$;

-- create or replace keeps the existing owner and grants. Restated so this file stands alone.
revoke all on function public.get_user_salts(text) from public;
grant execute on function public.get_user_salts(text) to anon, authenticated, service_role;
