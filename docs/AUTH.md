# Authentication

Uses **Supabase Auth** for identity and a **Zero-Knowledge** vault for custom user data (e.g. custom foods and protocols).

## 1. Tool Architectures

### A. Zero-Knowledge Tools (Encrypted)

- **Examples:** OIT Calculator, OFC Index.
- **Requirement:** Requires a Supabase session (Identity) **and** a decrypted Data Encryption Key (DEK) in memory.
- **Logic:** Use `determineVaultState()` from `_ts/core/auth/login-client.ts`. It handles the transition between `UNAUTHENTICATED`, `LOCKED` (Identity only), and `UNLOCKED` (Identity + Decryption).

### B. Auth-Only Tools (Verified Identity)

- **Requirement:** Only needs to verify who the user is (e.g., to fetch a repository-managed asset via a Netlify Function).
- **Logic:**
  1. Check for a session via `supabase.auth.getSession()`.
  2. If `data.session` exists, the user is authenticated. You can ignore the `LOCKED` vault state.
  3. **For Netlify Edge Functions (Reads):** execute a `fetch()`. Browser natively attaches the Supabase HTTP cookies.
  4. **For Standard Functions (Mutations):** Manually include the token in requests: `Authorization: Bearer ${session.access_token}` for CSRF protection.
  5. If no session, trigger `renderAuthUI("LOGIN", ...)` but do not proceed to `UNLOCK`.

### C. Gated Pages

`/members/<page>/` needs a session and `<page>` in the user's `pages` config list; the vault isn't involved. See "Gated pages" in [DEVELOPMENT.md](DEVELOPMENT.md).

---

## 2. Cryptographic Branching

The user's password is branched into two distinct keys via PBKDF2 using salts fetched from the `get_user_salts(email)` RPC:

1. **Auth Hash:** Sent to Supabase as the login password.
2. **KEK (Key Encryption Key):** Stays in RAM; used to unwrap the **DEK**.
3. **DEK (Data Encryption Key):** Used to encrypt/decrypt user documents in Postgres.

---

## 3. Server-Side Verification

All protected backend routes must verify the Supabase token:

### Edge Functions

Edge functions (`netlify/edge-functions/`) reconstruct the session natively from the browser's chunked HTTP cookies using `@supabase/ssr`:

```ts
import { createServerClient } from "@supabase/ssr";

// Initialize SSR client parsing req.headers.get("Cookie")
const ssrClient = createServerClient(...)
// Edge verification with getClaims()
const { data, error } = await ssrClient.auth.getClaims();
const uuid = data.claims?.sub; // User's unique ID
```

### Standard Functions (Bearer Headers)

Standard serverless functions (`netlify/functions/`) parse the manually injected JWT header:

```ts
const authHeader = event.headers.authorization || "";
const token = authHeader.replace("Bearer ", "");
const { data, error } = await supabase.auth.getClaims(token);
const uuid = data.claims.sub;
```

**Asset Mapping:** Use the `uuid` to locate user-specific configuration `user_configs/${uuid}_config.json`.

### Building New Auth-Gated Tools

For everything a new gated tool needs, including the account page and user configs, follow the checklist in [TS_TOOL_WORKFLOW.md](TS_TOOL_WORKFLOW.md#5-if-the-tool-needs-login).

When building backends for new tools or migrating old ones:

1. **Use Edge Functions for Latency:** Use Netlify Edge Functions (`netlify/edge-functions/`) instead of standard serverless functions for tasks that block UI rendering (like bootstrapping tool data on login).
2. **Use Netlify Blobs for Storage:** Private assets (JSON configs, PDFs) are pushed to Netlify Blobs at build-time. Retrieve them using the shared store client:
   ```ts
   import { getBlobStore } from "./_lib/store.ts";
   const store = getBlobStore();
   const file = await store.get("path/to/asset.json", { type: "json" });
   ```
3. **Register Edge Routes:** Edge functions must be explicitly mapped in `netlify.toml` under the `[[edge_functions]]` directive (unlike standard functions which are auto-discovered).

---

## 4. User Management

- **Invite-Only:** Admins invite users with `_internal-tools/users.ts`, which also provisions their config.json file. Schema, RLS and project setup are in `docs/SUPABASE.md`.
- **Onboarding:** Users set their password at `/signup/`, which initializes their salts and encrypted DEK.
- **Tab Sync:** The active DEK is stored in `sessionStorage` and synced across tabs using `BroadcastChannel`.
- **Wiping:** `lockAndSignOut()` clears all local session data and terminates the Supabase session.

---

## 5. Performance & Network Orchestration

To prevent a "waterfall" latency delay during tool initialization, **network fetching is decoupled from vault decryption**:

1. **Pre-fetching:** To mask RPC latency, salts are speculatively prefetched (`prefetchSalts()`) as soon as the user types a valid email or when the auth modal is opened for the first time. Tool pages also `<link rel="preconnect">` to Supabase so the TLS connection opens while JS loads. Each tool's `startUserFetches()` fires the background requests for encrypted Supabase rows (`fetchAllEncryptedDocuments`) and the Netlify bootstrap config. They only need the session cookie, not the DEK, so they run _in parallel_ with DEK retrieval:
   - **Existing session (page load):** fired as soon as `supabase.auth.getSession()` confirms a session, alongside `determineVaultState()`.
   - **Fresh login:** each tool registers `startUserFetches` via `setSignedInHook()`. `loginAndUnlock()` calls the hook right after `signInWithPassword` succeeds and before fetching the encrypted DEK. The hook overwrites any promises left over from an earlier failed attempt.
2. **In-Memory Caching:** The resulting Promises are cached at the module level (`bootstrapPromise`, `encryptedDocsPromise`) and given a dummy catch handler to suppress unhandled promise rejection warnings in the browser.
3. **Persistent SWR Caching:** Non-sensitive provisioned assets (like tool configurations fetched via edge functions) are cached in `localStorage` using a Stale-While-Revalidate pattern (`withSWRCache`). This provides instant UI rendering on subsequent page loads while revalidating silently in the background.
4. **Decryption:** Once the vault transitions to `UNLOCKED` (either immediately via `sessionStorage` or after user password entry), the cached background promise is awaited and the resulting rows are passed to `decryptDocuments`.
5. **Cleanup:** `bootstrapPromise` and `encryptedDocsPromise` are cleared in a `finally` block to ensure subsequent auth changes (like switching users or retrying after a network failure) always trigger a fresh network fetch and prevent soft-locks. Local SWR caches are also securely wiped during `lockAndSignOut()`.
