# Runbook — GitHub OAuth live-credential verification

> **✅ VERIFIED 2026-06-11 — gap `github-oauth-unverified` CLOSED.** Live round-trip completed on the
> local stack (`:8789`/`:5174`) with a real account (`kivo360@gmail.com`, GitHub id `2403240`):
> `/signin` → "Continue with GitHub" (`scope=read:user user:email repo`, PKCE+state) → authorized →
> `/account` **Linked** (`scopes: read:user,repo,user:email`), signed in after the cross-site redirect
> (fresh 7-day session) → `/repos` listed real repos (`OmoiOS`, `decentralized-ai-wiki`) via
> `api.github.com` with the decrypted token. pg0 confirms `account.access_token` is ciphertext
> (160-char blob, NOT `gho_`; `encryptOAuthTokens` at rest) and was refreshed by the callback
> (`updated_at` = sign-in instant). Only the trivial sign-out box (step 8) is untested. The procedure
> below remains the repeatable recipe.

> **Gap**: `github-oauth-unverified`. The GitHub OAuth sign-in + per-user account
> linking is wired in code, and the post-callback **data flow** is covered by an
> automated seeded integration test (`test/github-oauth-flow.test.ts`). The one
> piece that cannot be automated — the live OAuth round-trip with **real GitHub
> credentials** — is the manual procedure below.

## What's already proven (no action needed)

`test/github-oauth-flow.test.ts` seeds the exact rows Better Auth writes on a
successful callback (the `account` row with `providerId="github"`, scope, expiry;
plus the org-scoped `github_installation` + `installation_repository`) and asserts:

- `GET /api/me/github` reports `linked:true` with the seeded scope / accountId /
  expiry, and `linked:false` before any link.
- The per-user OAuth link and the org-scoped App installation compose correctly
  (both render on `/account`).
- The link/installation are **org-scoped** — a stranger never sees another org's
  data.
- `/api/me/github/token`, `/api/me/github/repos` (GET + POST) **refuse a
  least-privilege api-key principal** (403, human-only) and **401 unauthenticated**.

What that test **cannot** prove (and is why this manual step exists):

1. The real redirect → `github.com` → callback → token mint handshake.
2. **Token decryption**: `GET /api/me/github/token` decrypts the AES-256-GCM
   ciphertext Better Auth stored (`encryptOAuthTokens: true`, keyed by
   `BETTER_AUTH_SECRET`). A hand-seeded ciphertext can't round-trip, so only a
   token minted by the real callback proves the reveal-token path end to end.
3. **Live repo listing**: `GET /api/me/github/repos` calling `api.github.com` with
   the decrypted token (scope `repo`).
4. Session persistence across the cross-site redirect (the `SameSite=None; Secure`
   cookie surviving the bounce back from GitHub).

---

## Prerequisites — secrets you must supply

These are **not** in the repo (and must never be committed). You need a real GitHub
**OAuth App** (this is the per-user sign-in/link flow; the GitHub **App** is the
separate org-installation flow and is not required to verify OAuth sign-in).

### 1. Create / locate a GitHub OAuth App

GitHub → Settings → Developer settings → **OAuth Apps** → New OAuth App (or reuse
an existing one). Set:

| Field | Value |
|---|---|
| Homepage URL | `http://localhost:5174` |
| **Authorization callback URL** | `http://localhost:8789/api/auth/callback/github` |

> The callback **must** point at the worker (`:8789`), not the chat dev server
> (`:5174`). Better Auth builds the redirect URI from `BETTER_AUTH_URL` (see
> `src/lib/auth.ts` → `socialProviders.github.redirectURI`). A mismatch here is the
> #1 cause of `redirect_uri` errors.

Copy the **Client ID** and generate a **Client secret**.

### 2. Set the secrets in `.dev.vars` (local) — names only, never commit values

| Key | Where it's read | Notes |
|---|---|---|
| `GITHUB_CLIENT_ID` | `src/lib/auth.ts`, `GET /api/config` | Drives `githubConfigured:true` so the "Continue with GitHub" button enables. Must **not** be the literal `"stub"`. |
| `GITHUB_CLIENT_SECRET` | `src/lib/auth.ts` | The OAuth App client secret. |
| `BETTER_AUTH_SECRET` | `src/lib/auth.ts` | Encrypts the stored OAuth token at rest (AES-256-GCM). Must be stable across restarts or stored tokens won't decrypt. |
| `BETTER_AUTH_URL` | `src/lib/auth.ts`, callback origin | Must be `http://localhost:8789` locally so the GitHub callback origin matches the OAuth App config above. |
| `ALLOW_LOCAL_ORIGIN=1` | `src/index.ts` | Enables the local-dev pg-no-pool-cache path (gotcha 1) — without it, auth DB writes hang. |

`.dev.vars` already lists these keys (placeholders). Replace the GitHub ones with
your real OAuth App values. Confirm with `npm run doctor` (read-only; verifies
`.dev.vars`, pg0, ports) before starting.

> **Footgun (gotcha 2):** keep `DATABASE_URL` **unset** in your shell — an ambient
> prod Neon URL makes local migrations target prod. `npm run doctor` warns if it's
> non-local.

---

## Procedure

1. **Boot the full local stack:**

   ```bash
   npm run dev:local        # control plane :8789 + chat :5174
   ```

   (Prereq: `./dev.sh up` for pg0 + a migrated `agent_coordinator` db. If this is a
   fresh DB, see gotcha 3 — clone an already-migrated db, don't replay from scratch.)

2. **Verify capability probe** — open `http://localhost:8789/api/config` and confirm:

   ```json
   { "emailPassword": true, "githubConfigured": true, "githubAppConfigured": <bool> }
   ```

   `githubConfigured` MUST be `true`. If it's `false`, `GITHUB_CLIENT_ID` is missing
   or set to `"stub"` — the GitHub button stays disabled (see `signin.tsx` →
   `githubReady`).

3. **Start sign-in** — go to `http://localhost:5174/signin`. The
   "Continue with GitHub" button must be **enabled**. Click it.

   - The page calls `signInGithubUrl()` → the worker returns the GitHub authorize
     URL → browser redirects to `github.com`.
   - **Verify:** you land on GitHub's consent screen and the requested scopes
     include **`repo`** (plus the identity scopes `read:user`, `user:email`). The
     `repo` scope is what makes the stored token able to list/create repos.

4. **Authorize** — approve on GitHub. GitHub redirects back to
   `…:8789/api/auth/callback/github`, which completes the handshake and bounces you
   to `http://localhost:5174/account`.

   - **Verify (session persistence):** you arrive on `/account` already signed in —
     no "not signed in" card. This proves the `SameSite=None; Secure` auth cookie
     (and the short-lived OAuth `state` cookie) survived the cross-site redirect.
     If you get **"State not found"**, the cookie attributes or
     `BETTER_AUTH_URL`/callback origin are mismatched.

5. **Verify the account-link status** — on `/account`, the "GitHub connection" card
   shows the **Linked** badge with `scopes: repo,read:user,user:email` and (if
   GitHub returned one) an `expires:` timestamp.

   - This is the `GET /api/me/github` `linked:true` path the automated test seeds —
     here it's driven by a **real** callback row, not a seed.

6. **Verify token storage + decryption** — click **"Reveal stored token"**.

   - **Verify:** a `gho_…` token renders. This proves `GET /api/me/github/token`
     decrypted the AES-256-GCM ciphertext (the one thing the seeded test can't do).
   - **Sanity-check encryption at rest** (optional): query pg0 directly and confirm
     the raw `account.access_token` column is **ciphertext, not** the `gho_…` value
     you just saw:

     ```bash
     psql "postgres://postgres:postgres@127.0.0.1:5440/agent_coordinator" \
       -c "select provider_id, left(access_token, 12) as token_prefix, scope \
           from account where provider_id = 'github';"
     ```

     The `token_prefix` must NOT start with `gho_` — it's the encrypted blob.

7. **Verify live repo listing** — go to `http://localhost:5174/repos`.

   - **Verify:** your real GitHub repositories load (this is
     `GET /api/me/github/repos` → `api.github.com` with the decrypted token).
   - **Verify create (optional):** create a test repo from the page
     (`POST /api/me/github/repos`) and confirm it appears on GitHub, then delete it.

8. **Verify sign-out** — click **Sign out** on `/account`. You're redirected to
   `/signin`; reloading `/account` shows the "not signed in" card.

---

## Pass criteria checklist

- [ ] `/api/config` → `githubConfigured: true`.
- [ ] GitHub consent screen requested the `repo` scope.
- [ ] Redirected back to `/account` **already signed in** (no "State not found").
- [ ] `/account` shows **Linked** with `scopes: repo,…`.
- [ ] "Reveal stored token" returns a `gho_…` token (decryption works).
- [ ] Raw `account.access_token` in pg0 is ciphertext, not the plaintext token.
- [ ] `/repos` lists real repositories (live token → GitHub API).
- [ ] Sign-out clears the session.

If every box is checked, the `github-oauth-unverified` gap is fully closed.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| GitHub button disabled | `GITHUB_CLIENT_ID` unset or `"stub"` → `githubConfigured:false`. |
| `redirect_uri` mismatch on GitHub | OAuth App callback URL ≠ `BETTER_AUTH_URL`/api/auth/callback/github. |
| "State not found" after authorize | Cross-site cookie dropped — verify `SameSite=None; Secure` (`src/lib/auth.ts` `advanced.defaultCookieAttributes`) and that you used `http://localhost` (a secure context in Chrome). |
| Worker hangs on the first auth DB write | `ALLOW_LOCAL_ORIGIN=1` missing → pg pool caches a dead socket (gotcha 1). |
| Reveal-token errors with a decryption failure | `BETTER_AUTH_SECRET` changed between mint and reveal. |
| `/repos` returns 401 from GitHub | Stored token lacks `repo` scope, or was revoked on GitHub — re-link. |

## Related code

- Routes: `src/index.ts` — `GET /api/config`, `GET /api/me/github`,
  `/api/me/github/{token,repos,installations}`, `GET /api/github/setup`.
- Auth config: `src/lib/auth.ts` (`socialProviders.github`, `encryptOAuthTokens`,
  cross-site cookie attributes).
- Frontend: `packages/chat/pages/{signin,account,repos}.tsx`,
  `packages/chat/src/lib/control-plane.ts`.
- Automated coverage of the post-callback data flow: `test/github-oauth-flow.test.ts`,
  `test/github-installation-render.test.ts`, `test/github-account-api.test.ts`.
