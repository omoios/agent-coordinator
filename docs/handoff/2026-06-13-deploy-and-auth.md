# Session handoff — 2026-06-13 (deploy + real-auth pivot)

Branch `main`, tree clean. This session took the project from "8 workstreams of
doc/infra cleanup" through to **a live, real-auth chat app on `omoios.dev`**.

## What is LIVE right now

| Thing | URL / id | State |
|---|---|---|
| Control plane (`agent-coordinator` worker) | `https://agents.omoios.dev` (also `agent-coordinator.kevin-c73.workers.dev`) | deployed v`5375d7e6` (2026-06-13 16:02); `/health` → 200 |
| Chat SPA (`agent-coordinator-chat` worker) | `https://app.omoios.dev` | deployed v`7c32f319` (2026-06-13 ~17:05); 200 + valid cert; SSR-clean |
| Modal data plane (`open-inspect`) | `https://omoios--open-inspect-*.modal.run` | 6 web fns, **no cron** (redeployed earlier today) |

**Domain scheme** (Cloudflare zone `omoios.dev` = `1e364696…`, account `c73ac474…`):
- CP = `agents.omoios.dev` (Workers custom domain → `agent-coordinator`).
- Chat = `app.omoios.dev` (Workers custom domain → `agent-coordinator-chat`, added via CF API).
- `api.omoios.dev` is taken (Railway). GitHub App slug = `omoios-bg-plane` (id 3939828), installed on the `omoios` org (all repos, installation_id 137816898).

## What I changed this session (commits, newest first)
- `3f9dd99` fix(chat): bare composer routes to `/start?task=` when no repo-bound session (the 409 fix).
- `faf4188` feat(auth): **real GitHub-OAuth login** — CP `/api/github/setup` redirects back to the SPA via a trusted `state` (open-redirect-guarded `trustedReturnUrl`, unit-tested `test/github-redirect.test.ts`); SPA login gate + per-user `ac_` key mint (`mintAppKey`), generic install URL (`githubInstallUrl`), `?return=` handling.
- `f42415c`/`5eed9ae`/`426987d` chat deploy + CORS/domain decisions.
- `007d9b0` WS3: Modal redeployed, killed the `*/30` cron + dead endpoints.
- `877574f`/`959714e` WS4: boot-time env validator (`src/lib/env-validator.ts`, **shadow** mode in prod) + deploy preflight secret check.
- `a62e521`/`98aadab`/`c882c7f`/`0396d11` WS2: sandbox tool routes (`/media`, `/pr`, `/openai-token-refresh`) + URL-prefix fix; `/children` scoped, not built.

## The architecture shift (IMPORTANT for next session)
The chat was first deployed with a **baked `VITE_API_KEY`** (single-tenant throwaway org). It is now **pivoted to real GitHub-OAuth login**:
- The SPA is built **without** `VITE_API_KEY`. On load (real mode), `pages/layout.tsx` gate: signed-out → redirect to `/signin?return=…`; signed-in → `mintAppKey()` (cookie-authed `POST /api/me/api-key`) → cache in `localStorage["ac-spa-key"]` → `setChatMode("real",{apiKey})`. So the SDK runs as **the logged-in user's org**.
- After login as an `omoios` member, you have the App-installed repos immediately → the **Start flow** (`/start`: pick repo + task → session WITH repo → auto-send) works. The backend **requires** a repo (`session-do.ts:3346`); repo-less sessions 409 by design.

## VERIFIED (autonomously)
- `app.omoios.dev` 200, full SSR UI, **zero console errors**.
- Login gate redirects unauthed → `/signin?return=%2F` (calls `/api/auth/get-session`).
- `/signin` renders; GitHub OAuth URL is correct: `github.com/login/oauth/authorize?client_id=…&scope=read:user user:email repo&redirect_uri=…/api/auth/callback/github`.
- CORS preflight from `app.omoios.dev` → 204, `allow-origin: https://app.omoios.dev`, `x-api-key` allowed (CP `ALLOWED_ORIGINS` updated + redeployed).
- Full suite **1363 passed / 8 skipped**; both packages typecheck clean.

## ✅ VERIFIED END-TO-END this checkpoint (via email/password — no GitHub creds needed)
Drove the live `app.omoios.dev` as a fresh user (`POST /api/auth/sign-up/email`):
- Login gate bounces unauthed → `/signin?return=…`; signup → `200` session → **`POST /api/me/api-key → 200` (per-user key mint works)** → `localStorage["ac-spa-key"]` set → landed back logged-in. Zero console errors.
- Bare Chat composer (type+send on `/`) → routes to `/start?task=Add%20a%20README%20badge` with the task **prefilled** (the 409 fix, confirmed).
- **All 10 routes return 200** (`/ /start /runs /repos /account /settings/{models,api-keys,org} /audit /signin`) — no SSR crashes.
- `/onboarding/github` renders; install link = `https://github.com/apps/omoios-bg-plane/installations/new?state=https://app.omoios.dev/onboarding/github` (correct absolute origin).
- GitHub OAuth URL correct (repo scope + `…/api/auth/callback/github`); CORS preflight 204.

**Two SSR bugs the e2e CAUGHT and I FIXED (commits `4644e17`, `ec369bc`):** `githubInstallUrl()` read `window` during the Void worker's SSR render → `/onboarding/github` threw a 1101 Worker exception; and the window-guard then rendered a *relative* `state` that React hydration kept. Fix: resolve the install URL in a mount effect (bare URL on SSR/first render, upgraded client-side). Re-verified green.

## ⏳ STILL NEEDS A HUMAN — only the GitHub-identity paths
The email/password path is fully proven above. What I genuinely cannot do (needs real GitHub creds):
1. **GitHub OAuth login**: open `app.omoios.dev` → "Continue with GitHub" → authorize → should land back logged-in (the OAuth URL is verified correct; only the click+authorize is human).
2. **A real repo run**: log in as an `omoios` member (that org has the App on all repos) → **Start** → pick a repo + task → run → confirm a session spawns + streams. (A fresh email account has no installed repos, so this can't be machine-tested.)
3. **External GitHub-App config** (on github.com, not in code): the `omoios-bg-plane` App's **Setup URL** must be `{BETTER_AUTH_URL}/api/github/setup` (currently `agent-coordinator.kevin-c73.workers.dev`) for the post-install redirect to reach our handler.

## Known caveats / smaller follow-ups
- **`BETTER_AUTH_URL`/`CONTROL_PLANE_URL` still point at `agent-coordinator.kevin-c73.workers.dev`**, not `agents.omoios.dev`. Login works (that domain is the OAuth callback), but migrating them to `agents.omoios.dev` (same-site cookies) needs the **GitHub OAuth app callback URL updated** — deferred, not blocking.
- **First-load race**: stores may fire before the gate finishes minting the key on first load → transient 401s that resolve on refetch. Minor; a loading-gate would fix it.
- Footer "Automation Workz · demo" is a **hardcoded placeholder** (`app-shell.tsx:233`), not the runtime mode.
- **`/children`** (WS2b) is scoped but NOT built — needs a product decision (max spawn depth, per-parent cap, prod-enabled?). See MASTER-FIX-PLAN WS2.
- The earlier baked-key throwaway org (`AZAV4A9x2CUojRd5utNUxc0ADv51KOHv`) still exists with an `ac_` key; harmless now that the build no longer bakes it, but revoke if you want it gone.

## Deploy commands (for next time)
```bash
# Chat (Void app → wrangler-deployable; NO Void login needed):
cd packages/chat
VITE_BASE_URL=https://agents.omoios.dev VITE_CHAT_MODE=real npx vite build   # no VITE_API_KEY → real login
mv .wrangler/deploy/config.json .wrangler/deploy/config.json.bak             # avoid CP wrangler.jsonc collision
cd dist/ssr && npx wrangler deploy
cd ../.. && mv .wrangler/deploy/config.json.bak .wrangler/deploy/config.json # restore

# Control plane:
npm run deploy   # wrangler deploy; ALLOWED_ORIGINS is a var (not a secret) → redeploy to change it
```

Authoritative backlog: `docs/MASTER-FIX-PLAN.md`. This session's detail lives in its WS2/WS3/WS4 progress notes.
