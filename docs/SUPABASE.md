# Supabase

Supabase provides identity (Supabase Auth) and the encrypted data storage.

## The project

|                  |                                            |
| ---------------- | ------------------------------------------ |
| Name / ref       | `allergyguide-ca` / `rauunumfuqftwgsjhfdu` |
| Postgres         | 17                                         |
| JWT signing keys | ECC (P-256).                               |

## `supabase/`

The dashboard should match these files:

| Path                    |                                                                                                                         |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `README.md`             | CLI runbook: schema and auth changes, security checks, rebuilding the project.                                          |
| `migrations/*.sql`      | Database schema, applied in order. Source of truth for tables, RLS policies, grants and functions.                      |
| `config.jsonc`          | Auth settings (sign-ups, URLs, captcha, SMTP, email templates, token expiry). Secrets are `env(...)` placeholders only. |
| `templates/invite.html` | Body of the invite email; upload by `supabase config push`.                                                             |
| `seed.sql`              | **Local stack only.** Creates a throwaway Vault secret. Never run against a hosted project.                             |
| `.temp/`, `.branches/`  | CLI state, gitignored.                                                                                                  |

## Schema

Two tables in `public`. Both reference `auth.users(id)` with `ON DELETE CASCADE`, so deleting a user in Auth deletes their rows.

**`authorized_users`**: one row per user holding their vault metadata: `auth_salt`, `kek_salt`, `encrypted_dek`, `dek_iv`, `setup_complete`.

- Select and insert: own row only.
- Update: own row only, and **only while `setup_complete = false`**. This lets a failed signup be retried, but once setup is done the salts and wrapped key can't be changed.
- No delete policy. Rows go away with the auth user.

**`user_documents`**: encrypted documents (`doc_type`, `encrypted_blob`, `iv`). All operations limited to `user_id = auth.uid()`.

**`get_user_salts(email)`**: the RPC that the login form calls before the user is signed in. It raises an error if a Vault secret is missing, so a new project needs it created before anyone logs in (see "Rebuilding the project" in `supabase/README.md`).

## Auth settings: `config.jsonc`:

- Public sign-up **off**: accounts are created only by invite.
- Site URL `https://allergyguide.ca`. Allowed redirects: `https://allergyguide.ca`, `/signup`, and `http://localhost:8888/**` for local testing.
- Captcha: Cloudflare Turnstile.
- SMTP: Resend (`smtp.resend.com:465`, user `resend`, from `noreply@allergyguide.ca`). The password is a sending-only Resend API key.
- Invite links expire after 24 hours (`otp_expiry` 86400).
- Only the invite email template is customized for now.

## Managing users

Use `_internal-tools/users.ts`. It checks each account's current state before acting:

```sh
npx tsx _internal-tools/users.ts list
npx tsx _internal-tools/users.ts invite <email>   # new user, or re-send / recreate if signup never finished
npx tsx _internal-tools/users.ts reset  <email>   # lost password: wipes the vault, sends a fresh invite
npx tsx _internal-tools/users.ts revoke <email>   # deletes the account and its config
```

- Each user needs `user_configs/<uuid>_config.json` in the private repo.
- A lost password can't be recovered, because the vault key is derived from it. `reset` deletes the account and re-invites the email, so the user starts with an empty vault and gets a **new UUID**.
- Invite links are single-use. The email links to `/signup#token_hash=...`, and the token is only spent when the person clicks **Continue** there, because sometimes mail scanners (i.e. hospital or university emails) open links before the recipient does. Don't switch `templates/invite.html` back to `{{ .ConfirmationURL }}`. If someone clicks Continue and doesn't finish, run `invite` again.
- `--local` targets the local stack, and the invite email lands in Mailpit. `--redirect=http://localhost:8888/signup` sends a production invite to a local `npm run serve`.

## Changing the database or auth settings

See `supabase/README.md` for the CLI runbook: setup, changing the schema, changing auth settings, running the security checks (`_internal-tools/check-db-security.ts`), and rebuilding the project.
