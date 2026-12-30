# Supabase

For what the project is, the schema, and managing users, see `docs/SUPABASE.md`.

## Setup

Install with `brew install supabase/tap/supabase`, then:

```sh
supabase login
supabase link --project-ref rauunumfuqftwgsjhfdu
```

**Every command needs three variables set,** or the CLI can't parse `config.jsonc`. Placeholders are fine for commands that don't write auth settings:

```sh
export SUPABASE_AUTH_SMTP_ENABLED=false SUPABASE_AUTH_SMTP_PASS=x SUPABASE_AUTH_CAPTCHA_SECRET=x
```

For the **local stack**, use Turnstile's test secret instead of `x`, or every sign-in (including the security checks) is rejected by the captcha:

```sh
export SUPABASE_AUTH_SMTP_ENABLED=false SUPABASE_AUTH_SMTP_PASS=x SUPABASE_AUTH_CAPTCHA_SECRET=1x0000000000000000000000000000000AA
```

With SMTP disabled, the local stack delivers every email to Mailpit.

- `db push` targets the **local** stack unless you pass `--remote`.
- `config push` sends **every** declared setting. Before a real push, set the real Resend key and Turnstile secret, plus `SUPABASE_AUTH_SMTP_ENABLED=true`. A placeholder would overwrite the live secret.

## Changing the schema

1. `supabase migration new <name>` and write the SQL. Enable RLS and add explicit grants and policies for any new table.
2. Test on the local stack (with the local exports above): `supabase start`, then `supabase db reset --local`. This rebuilds from all migrations plus `seed.sql`.
3. Run the security checks (below). If the new table holds user data, add isolation checks for it to the script first.
4. `supabase db push --remote --dry-run`, then `supabase db push --remote`.
5. `supabase stop` when you're done locally.

The local stack serves the API at `http://127.0.0.1:54321`, Postgres at port 54322, and a test inbox (Mailpit) at `http://127.0.0.1:54324`. The first `supabase start` downloads several GB of Docker images.

## Changing auth settings

Edit `config.jsonc` (or `templates/invite.html`), then:

```sh
supabase config diff     # read-only preview
supabase config push     # shows the diff and asks before writing
```

`config diff` can miss email template changes: on CLI 3.8.0 it reported no differences for an edited `templates/invite.html`, while `config push` listed it. After editing a template, go by the preview that `config push` shows before you confirm.

Avoid changing auth settings in the dashboard. If you do, run `supabase config pull` to stay in sync.

## Security checks

`_internal-tools/check-db-security.ts` creates three throwaway users and checks:

- that users can't read or change each other's rows;
- that a completed vault is locked while an unfinished signup can be retried;
- that anonymous visitors can't read anything;
- that real and fake salts look the same;
- a full signup → login → unlock round trip.

Then it deletes the test users.

```sh
# Local stack (default)
DB_TEST_URL=http://127.0.0.1:54321 DB_TEST_PUBLISHABLE_KEY=<local publishable> DB_TEST_SECRET_KEY=<local secret> \
  npx tsx _internal-tools/check-db-security.ts
```

`supabase status` prints the local keys. Run the script against the local stack after every migration.

To run it against the hosted project, add `--allow-remote` and use that project's keys. Its sign-ins use Turnstile's test token, so either temporarily `config push` the Turnstile test secret (`1x0000000000000000000000000000000AA`) and then push the real one back, or pass a real token in `DB_TEST_CAPTCHA_TOKEN`.

## Rebuilding the project

For a new region, a staging copy, or disaster recovery:

1. Create the project (Data API on, auto-RLS on, auto-grant on new tables off), then `supabase link --project-ref <ref>`.
2. `supabase db push --remote`.
3. `supabase config push`, with the real secrets set.
4. In the SQL editor, create the Vault secret. Use a fresh random value, never a committed one:
   ```sql
   select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'get_user_salts_pepper', 'HMAC key for get_user_salts fake salts');
   ```
5. Check that the JWT signing keys are ECC (P-256) and legacy keys are disabled.
6. Run the security checks with `--allow-remote`.
7. Update the project ref in the `netlify.toml` CSP and the preconnect links in `templates/components/oit_calculator.html` and `ofc_index.html`, then the three env vars in Netlify and `.env`.
8. Users don't carry over: re-invite each one with `users.ts invite`.
