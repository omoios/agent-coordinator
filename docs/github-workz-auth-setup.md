# GitHub + Workz Auth — Setup & Verification Sheet

This sheet is the "do not let anything get out of whack" checklist for the GitHub
sign-in / account-linking work. It tells you exactly what credentials to create,
where to put them, and how to walk the two flows (normal email/password "Workz"
auth, and the GitHub OAuth flow) once you're back.

**TL;DR of what was built**
- A sign-in page, an account page (shows your stored GitHub token), and a repos
  page (list + create your own repos) live in **`packages/chat`** (the Void app)
  at `/signin`, `/account`, `/repos`.
- The control-plane worker (`src/`) now: encrypts OAuth tokens at rest, requests
  the GitHub `repo` scope, exposes a public `/api/config` capability probe, and
  serves `/api/me/github`, `/api/me/github/token`, `/api/me/github/repos`.
- **Everything works before you add GitHub credentials.** The page loads, and
  email/password sign-up/sign-in is fully functional. The GitHub button is shown
  but disabled, with a pointer to this sheet, until `GITHUB_CLIENT_ID` is set.

---

## 1. What you need to provide

| Thing | Used for | Where it goes |
|-------|----------|---------------|
| **GitHub OAuth App** client ID + secret | Sign in with GitHub, link GitHub, repo create/view | `GITHUB_CLIENT_ID` (var), `GITHUB_CLIENT_SECRET` (secret) |
| **GitHub App** id + private key + webhook secret | Repo clone/push (data plane) + inbound webhooks | `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET` |
| LiteLLM base URL + master key | The model gateway you're testing | `LITELLM_BASE_URL`, `LITELLM_MASTER_KEY` |

> The OAuth App and the GitHub App are two **different** GitHub objects. Sign-in
> uses the **OAuth App**. Clone/push + webhooks use the **GitHub App**. You need
> the OAuth App for the sign-in feature; the GitHub App is for the webhook/repo
> data-plane piece that already existed.

---

## 2. Create the GitHub OAuth App (required for sign-in)

1. GitHub → **Settings → Developer settings → OAuth Apps → New OAuth App**.
2. Fill in:
   - **Application name**: `Workz (dev)` (anything).
   - **Homepage URL**: your chat app origin.
     - Local: `http://localhost:5174`
     - Prod: your deployed chat origin.
   - **Authorization callback URL** — this must point at the **worker**, not the
     chat app, and the path is fixed by Better Auth:
     - Local: `http://localhost:8789/api/auth/callback/github`
     - Prod: `https://agent-coordinator.kevin-c73.workers.dev/api/auth/callback/github`
3. Create it, then **Generate a new client secret**.
4. Copy the **Client ID** and **Client secret**.

The app requests these scopes (configured in `src/lib/auth.ts`):
`read:user`, `user:email` (identity) and **`repo`** (so the stored token can list
and create your repositories). The GitHub consent screen will show `repo`.

---

## 3. Put the credentials in place

### Local development (`.dev.vars`)

`.dev.vars` already has `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` placeholders —
replace them with your OAuth App values:

```sh
GITHUB_CLIENT_ID=<your oauth app client id>
GITHUB_CLIENT_SECRET=<your oauth app client secret>
BETTER_AUTH_URL=http://localhost:8789
ALLOW_LOCAL_ORIGIN=1
# LiteLLM (already present if you set up infra/docker-compose.dev.yml)
LITELLM_BASE_URL=http://localhost:4000
LITELLM_MASTER_KEY=<your litellm master key>
```

`wrangler.jsonc` `vars.ALLOWED_ORIGINS` now includes `http://localhost:5174`
(the chat dev port) so the browser can talk to the worker with cookies.

### Production (Cloudflare secrets)

```sh
wrangler secret put GITHUB_CLIENT_SECRET
wrangler secret put GITHUB_APP_PRIVATE_KEY
wrangler secret put GITHUB_WEBHOOK_SECRET
wrangler secret put BETTER_AUTH_SECRET
# non-secret vars (GITHUB_CLIENT_ID, GITHUB_APP_ID, ALLOWED_ORIGINS, BETTER_AUTH_URL)
# live in wrangler.jsonc → vars. Set ALLOWED_ORIGINS to your prod chat origin.
```

> Set `BETTER_AUTH_URL` to the worker's own origin in every environment — it's the
> base for the OAuth callback. Set `ALLOWED_ORIGINS` to the chat app origin(s).

---

## 4. GitHub App — webhooks + clone/push (the "make sure webhooks work" part)

This is the existing GitHub-App path (`/api/github/setup`, `/api/webhooks/github`).
Nothing here changed; this is the verification checklist.

1. GitHub → **Settings → Developer settings → GitHub Apps →** your app
   (App ID `3542682` is already wired in `wrangler.jsonc`, or create a new one).
2. **Webhook URL**:
   - Local (needs a tunnel, e.g. `cloudflared tunnel --url http://localhost:8789`):
     `https://<tunnel-host>/api/webhooks/github`
   - Prod: `https://agent-coordinator.kevin-c73.workers.dev/api/webhooks/github`
3. **Webhook secret**: generate a random string; set it as `GITHUB_WEBHOOK_SECRET`
   (the worker verifies the `X-Hub-Signature-256` HMAC against it — see
   `src/lib/github-webhook.ts`). Without it, `/api/webhooks/github` returns `503`.
4. **Subscribe to events**: `installation`, `installation_repositories`,
   `repository` (these keep repo entitlement fresh — see `handleGithubWebhookEvent`).
5. **Permissions**: Repository → Contents (read/write) and Metadata (read) for
   clone/push; the App also issues installation tokens (`github-token-resolver.ts`).
6. Install the App on your account/org, then hit `/api/github/setup?installation_id=<id>`
   **while signed in** (cookie session) to bind the installation to your org.

**Verify the webhook:** GitHub App → **Advanced → Recent Deliveries**. Redeliver a
`ping` or `installation` event; you want a `200 {"ok":true}`. The worker logs
`github.webhook` with the event type and delivery id (`npm run logs`). A `401`
means the secret doesn't match; `503` means `GITHUB_WEBHOOK_SECRET` isn't set.

---

## 5. Run it locally

Two processes:

```sh
# terminal 1 — control plane worker (http://localhost:8789)
npm run dev

# terminal 2 — chat app (http://localhost:5174)
cd packages/chat && npm run dev
```

If your worker runs on a non-default port, point the chat app at it:
`VITE_BASE_URL=http://localhost:8789 npm run dev` (the client defaults to
`http://localhost:8789` in dev already).

---

## 6. Walk the flows

### A. Normal "Workz" flow (no GitHub needed)
1. Open `http://localhost:5174/signin`.
2. Click **Create one**, enter name/email/password → **Create account**.
3. You're redirected to `/account` and shown your identity. GitHub shows **Not linked**.

This works **before** you add any GitHub credentials — that's the
"functions as much as possible before I enter the credentials" requirement.

### B. GitHub OAuth flow (after step 2–3 credentials are set)
1. On `/signin`, click **Continue with GitHub** (or, if already signed in with
   email, go to `/account` → **Link GitHub**).
2. Approve the GitHub consent screen (note the `repo` scope).
3. You land back on `/account`. GitHub now shows **Linked** with the granted scopes.
4. Click **Reveal stored token** — this calls `/api/me/github/token`, which
   decrypts the token server-side and returns it to you (the owner) so you can
   confirm it was stored. It is stored **encrypted** (AES-256-GCM), never plaintext.
5. Go to `/repos`: your repositories list, and you can **create** a new one.

---

## 7. Security notes

- **Tokens are encrypted at rest.** `account.encryptOAuthTokens: true` in
  `src/lib/auth.ts` makes Better Auth store the GitHub access/refresh tokens
  ciphered (AES-256-GCM, keyed by `BETTER_AUTH_SECRET`). The DB never holds the
  raw token. Reading it back goes through `auth.api.getAccessToken`, which
  decrypts (and refreshes if needed).
- **The raw-token and repo endpoints are human-only.** `/api/me/github/token`,
  `GET/POST /api/me/github/repos` reject api-key principals (`403`) — a
  least-privilege machine key cannot read your GitHub token or mint repos. This
  mirrors the existing `/api/github/setup` rule.
- **`BETTER_AUTH_SECRET` is now load-bearing for token decryption.** If you rotate
  it, previously stored OAuth tokens can't be decrypted and users must re-link
  GitHub. (Same property the session signing already had.)
- **Auth cookies are `SameSite=None; Secure`** (`advanced.defaultCookieAttributes`
  in `src/lib/auth.ts`). Required because the chat app and worker are different
  origins: the OAuth `state` cookie has to survive GitHub's cross-site redirect
  back to the worker. With `SameSite=Lax` it was dropped → "State not found".
  Chrome treats `http://localhost` as a secure context so this works in dev too.

---

## 8. Assumptions made (tell me if any are wrong)

- **"a key that has access to their stuff"** = the GitHub OAuth token (stored,
  encrypted, viewable on `/account`). The separate Better-Auth **api-key** for the
  SDK/CLI is unchanged and still minted via `POST /api/me/api-key`.
- **"webhooks"** = the existing GitHub **App** webhook (`/api/webhooks/github`).
  I verified/ documented it rather than adding a new webhook system.
- **Placement** = `packages/chat` (the Void app), as new pages. It's the
  lowest-risk path to a working demo; it can be extracted into its own package
  later (the auth backend stays in the control-plane worker either way).
- The chat app talks to the worker **cross-origin** with cookies. Cookies are now
  set `SameSite=None; Secure` (see §7), so this works locally AND will work for a
  hosted demo — just add the chat origin to `ALLOWED_ORIGINS`. Verified end-to-end
  locally on 2026-06-02 (email/password + full GitHub OAuth + repo list).

## 9. What's deferred / known rough edges

- Cross-site cookies are handled (`SameSite=None; Secure`). For a hosted demo over
  HTTPS this is correct as-is; just ensure `ALLOWED_ORIGINS` lists the prod chat
  origin and `BETTER_AUTH_URL` is the prod worker origin.
- **GitHub's "Authorize" button can't be clicked by browser automation** (GitHub
  blocks the final authorize submit for detected agents). A human completes that
  one click; everything else is automatable.
- No automated E2E of the live OAuth round-trip (it needs a real GitHub app).
  Backend contract + GitHub REST helpers are unit/integration tested
  (`test/github-user.test.ts`, `test/github-account-api.test.ts`).
- The pages are functional-first, not design-polished — refactor later per your note.
