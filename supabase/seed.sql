-- LOCAL DEVELOPMENT ONLY. Runs on `supabase start` / `supabase db reset` against the local Docker stack.
-- `supabase db push` does NOT run this (unless --include-seed is passed: never do for a hosted project).
--
-- Throwaway HMAC key for get_user_salts fake salts. Hosted projects get their own long random value, created in the dashboard (Vault) and never to public repo
select vault.create_secret(
	'local-dev-only-not-a-real-secret',
	'get_user_salts_pepper',
	'HMAC key for get_user_salts fake salts (LOCAL DEV ONLY)'
);
