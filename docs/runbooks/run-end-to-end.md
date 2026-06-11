# Runbook — run the pipeline start to finish (message in → agent → message back)

> Verified live 2026-06-09. The goal: a prompt enters, credentials ride through the
> control plane to a real AI coding agent, the agent runs, and a reply streams back.

## The pipeline (what actually happens)

```
chat SPA ──POST /api/sessions (x-api-key)──────────────▶ control plane (Worker)  → Postgres row + SessionDO
   │     ──POST /api/sessions/:id/start───────────────▶ SessionDO.spawnSandbox → doSpawn
   │     ──WS  /api/sessions/:id/ws?key=<apiKey>──────▶ SessionDO WS hub (inline auth on the upgrade)
   │     ──POST /api/sessions/:id/messages (x-api-key)▶ SessionDO: enqueue (FIFO messages table)
   │                                                          │
   │                                          doSpawn assembles credentials + spawns the sandbox:
   │                                          - SANDBOX_AUTH_TOKEN (bare) + SHA-256 stored as auth_token_hash
   │                                          - CONTROL_PLANE_URL (the sandbox dials BACK to this)
   │                                          - model cred: LiteLLM run-scoped virtual key OR BYOK provider key
   │                                          - clone token (only if a repo is attached)
   │                                                          ▼
   │                                          sandbox boots OpenCode + bridge → dials CONTROL_PLANE_URL
   │                                          over WSS, Authorization: Bearer <SANDBOX_AUTH_TOKEN>
   │                                          (DO checks SHA-256 == auth_token_hash) → status `ready`
   │                                          → processMessageQueue dispatches the prompt to the agent
   │                                                          │
   ◀── sandbox_event frames (token / reasoning / tool_call / execution_complete) ── DO broadcasts to the FE WS
        SDK maps → StreamEvent → assistant-adapter → chat store → Thread renders tokens + tool cards
```

**Credentials** (frontend → server): `x-api-key` header on every REST call; browser WebSocket
can't set headers, so the same key rides as `?key=` on the WS URL. The key is a Better-Auth
`ac_...` api-key scoped to `(userId, organizationId)`. Source in the SPA: `VITE_API_KEY`
(`packages/chat/src/lib/config.ts`). Base URL: `controlPlaneUrl()` = `http://localhost:8789`
in dev, `VITE_BASE_URL` in prod (`packages/chat/src/lib/control-plane.ts`).

**Credentials** (server → agent): assembled in `src/do/session-do.ts:doSpawn` (~2075), injected as
sandbox env. A **bare prompt with no repo works** — only git ops need a GitHub token. Minimum to
get one real model reply:
- Control plane: `ENCRYPTION_KEY`, `CONTROL_PLANE_URL`, `MODAL_API_URL`, `MODAL_API_SECRET`.
- **One** model credential, either:
  - **Gateway**: `LITELLM_BASE_URL` + `LITELLM_MASTER_KEY` set → DO mints a run-scoped virtual key,
    injects `OPENAI_BASE_URL` + `OPENAI_API_KEY`. No provider key needed.
  - **BYOK**: a provider key stored as a tenant secret — `PUT /api/provider-keys/anthropic`
    (or `PUT /api/secrets/ANTHROPIC_API_KEY`). Injected verbatim; OpenCode's `write-auth.js`
    maps it into `~/.local/share/opencode/auth.json`.

## The one gap to know

`npm run dev:local` starts the control plane (:8789) + chat (:5174) **but wires no sandbox**.
With no `SANDBOX_RUNTIME` set, `doSpawn` falls through to the **Modal** path, which can't run
against localhost (Modal is cloud; it dials back to `CONTROL_PLANE_URL`, which must be publicly
reachable). So a prompt from the local SPA **queues but never gets a reply** unless you pick one
of the tiers below.

## Tier A — local frontend loop, echo agent (no LLM, proves FE↔creds↔DO↔reply)

Make the chat round-trip locally with zero cloud deps. The "agent" is an in-DO echo.
**Use wrangler's `--var` (NOT `.dev.vars`)** — the vitest suite reads `.dev.vars`, so a
persisted `SANDBOX_RUNTIME=controller` there breaks tests that assume the default (no
sandbox). Set it on the dev process only:

```bash
npm run setup                                             # one-time: deps + pg0 + local migrations
# control plane in controller (echo) mode — flag scoped to THIS process, .dev.vars untouched:
npx wrangler dev --port 8789 --var SANDBOX_RUNTIME:controller
# (for the full stack incl. chat SPA: run `npm run dev:local` in another shell, or point the
#  SPA at http://localhost:8789 with VITE_CHAT_MODE=real + VITE_API_KEY=<ac_ key>.)
```

Then either drive it headlessly (the SPA's exact request sequence) or from the browser:

```bash
# headless driver — create session → auth'd WS → POST message → stream the reply:
npx tsx scripts/demo-frontend-roundtrip.ts
#   PROMPT  -> "Hello pipeline — echo this back so I can see the loop."
#   REPLY   <- "Hello pipeline — echo this back so I can see the loop."
#   tokens: 12 total, 12 correlate to messageId=… → SDK/SPA-renderable.  VERIFIED 2026-06-09.
```

This exercises the entire frontend → control-plane → DO → stream-back loop and the credential
plumbing (real `?key=`/Bearer auth, real WS) — only the model is replaced by an echo. Gated in
`doSpawn` (~2088) / `processMessageQueue` (~1714); `SANDBOX_RUNTIME` is read in `src/env.ts`.

**Two gotchas this slice surfaced (both fixed/handled):**
- The create handler only seeds the DO's session row when the session has BOTH `repo_owner` +
  `repo_name` (sessions.ts ~509) — a title-only session never spawns. The SPA's /start page always
  carries a repo; the driver does too.
- The SDK filters stream tokens by `messageId` (streaming-core.ts:141). The controller now threads
  the POSTed message id into `ctrl.prompt` (controller-impl.ts) so echo/controller tokens correlate
  and render in the SPA — previously it minted its own id and the SPA dropped them.

## Tier B — real agent locally (PROVEN 2026-06-09, no cloud, no frontend)

Real `opencode`/`omp` runs and replies over a real authenticated control-plane WebSocket. Prereqs:
`opencode` on PATH with a configured `~/.local/share/opencode/auth.json` (verify: `command -v opencode`).

```bash
# fastest: real agent over stdio (ACP), single turn
npx tsx scripts/acp-harness.ts opencode --compact --prompt "Reply: PIPELINE IS OK"
#   → reply: "PIPELINE IS OK"  (real model)

# full local control-plane WS stack: provider spawns the sandbox runtime, it dials back over a
# real WS with the Bearer auth-token-hash handshake, runs the real agent, survives a WS drop:
ACP_AGENT=opencode npx tsx scripts/local-acp-process-e2e.ts
#   → control plane up at ws://… ; sandbox connected ; turn 1 end_turn (real reply) ;
#     socket killed → re-dial (connectCount=2) → turn 2 end_turn → clean teardown.

# real agent through the hexagonal controller composition (LocalProvider + AcpAgent + DoAgentController):
npx tsx scripts/acp-full-flow.ts        # multi-turn
npx tsx scripts/opencode-acp-conformance.ts   # asserts the CodingAgent contract

# zero-dep transport/lifecycle proof (no binaries, instant):
npx tsx scripts/acp-flow-watch.ts
```
This proves the half that matters most: **credentials carried to a real agent that runs and streams
back over an authenticated, reconnect-surviving WebSocket** — exactly the DO↔sandbox contract Modal uses.

## Tier C — the real full thing (frontend → real agent in a cloud sandbox)

This is the literal end-to-end and requires a **deployed, publicly reachable** control plane (the Modal
sandbox dials back to `CONTROL_PLANE_URL`; localhost is unreachable from Modal). **Deploy target: push
to Cloudflare on the omoios domain** (the domain is already in Cloudflare — pick the Omoi OS / omoios
setup so `CONTROL_PLANE_URL`/`BETTER_AUTH_URL` resolve to a public origin Modal can reach back).

1. **Model credential** — the gateway is a swappable port (`MODEL_GATEWAY`, `src/lib/model-gateway/`).
   Pick one:
   - **`MODEL_GATEWAY=direct` (BYOK-direct — recommended; no LiteLLM Enterprise, no gateway to run):**
     mint an api-key, then `PUT /api/provider-keys/anthropic` (or `openai`/`openrouter`) with your
     provider key — stored encrypted per-tenant and injected into the sandbox; the agent calls the
     provider directly. For an OpenAI-compatible provider (e.g. OpenRouter) also set
     `MODEL_PROVIDER_BASE_URL` (e.g. `https://openrouter.ai/api/v1`). No key minting/orgs needed.
   - **`MODEL_GATEWAY=bifrost` (self-hosted OSS gateway, BYOK-capable):** set `BIFROST_BASE_URL`
     (+`BIFROST_API_KEY`); the control plane mints run-scoped virtual keys + meters spend.
   - **`MODEL_GATEWAY=litellm` (default):** `LITELLM_BASE_URL` + `LITELLM_MASTER_KEY`. NOTE: BYOK
     provider-key registration + org/key management is LiteLLM **Enterprise**-gated, so prefer
     `direct` or `bifrost`. Your own gateway = a new adapter implementing `ModelGateway`
     (`src/lib/model-gateway/types.ts`) + a `case` in `selectModelGateway`, verified by
     `test/model-gateway.test.ts`.
2. **Secrets present** on the deployed Worker: `ENCRYPTION_KEY`, `BETTER_AUTH_SECRET`, `MODAL_API_SECRET`
   (must match the deployed Modal app's secret), `GITHUB_*` (only if cloning repos). `MODAL_API_URL`
   is already `https://omoios--open-inspect` and the Modal app is deployed.
3. **Deploy** the control plane: `npm run deploy` (or `npm run deploy:control-plane`). Confirm
   `CONTROL_PLANE_URL` / `BETTER_AUTH_URL` point at the deployed origin (`wrangler.jsonc` vars).
4. **Mint an api-key** (Better Auth `POST /api/auth/api-key/create`, or the SPA settings) and build the
   chat with `VITE_CHAT_MODE=real`, `VITE_API_KEY=ac_...`, `VITE_BASE_URL=<deployed origin>`.
5. Open the SPA → type a task (no repo needed for a bare prompt) → watch real tokens stream from a real
   OpenCode sandbox.

Smoke the deployed Modal leg directly with `npm run smoke:gateway` / `test/e2e/*.sh` (manual scripts).

## Environment proof — clone + install + run a real test suite (VERIFIED 2026-06-10)

The sandbox is a real dev environment, not just a file editor — proven against a real
public repo's actual test suite (via `scripts/prod-tier-c.ts` against the deployed prod):
```
repo octocat/Hello-World  → agent read README → "Hello World!"            (clone + read)
sandbox                   → npm install left-pad + node --test → # pass 1  (deps + run)
repo expressjs/express    → npm install (devDeps) + npm test → 1249 passing (real suite)
```
Recipe (any public repo with a self-contained suite):
```bash
# NB: strip surrounding quotes — a quoted `.dev.vars` line (OPENROUTER_API_KEY="sk-or-…") via a bare
# `cut -d= -f2-` keeps the quotes, and a `Bearer "sk-or-…"` token → OpenRouter 401 "Missing Authentication
# header". (prod-tier-c.ts / prod-spa-provision.ts also strip defensively.)
KEY=$(grep -E '^OPENROUTER_API_KEY=' .dev.vars | head -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//")
OPENROUTER_API_KEY="$KEY" TIERC_OWNER=<org> TIERC_REPO=<repo> TIERC_BRANCH=<default-branch> \
  TIERC_MODEL=openrouter/openai/gpt-4o \
  PROMPT="install dependencies and run the test suite; paste the raw output" \
  npx tsx scripts/prod-tier-c.ts
# watch the sandbox shell in another terminal: modal app logs open-inspect
```
Notes / known gaps (capability proven; productization remains):
- **Private repos** (e.g. `omoios/agent-coordinator`) need the **GitHub App installed** on the
  org so the spawn mints a clone token; public repos clone unauthenticated (no token).
- **Clone-failure is silent**: `entrypoint.py:perform_git_sync` returning False only aborts in
  validation/build mode — a normal session proceeds on an empty workspace and the agent
  hallucinates (the earlier "Zod" answer). Fix pending: make a configured-repo clone failure
  fatal + surfaced (`packages/sandbox-runtime/.../entrypoint.py` → `modal deploy deploy.py`).
- **Setup autodiscovery** (environment-profiles) + **pre-built repo images** (cron, gated off)
  are unbuilt — today setup is agent-prompted, not auto-detected, and every spawn is a cold install.

## Verify the wiring (no cloud needed)
```bash
npm test                                  # full suite incl. ws-streaming + surface-contract + run-flush
npx tsx scripts/acp-flow-watch.ts         # transport/lifecycle, instant
ACP_AGENT=opencode npx tsx scripts/local-acp-process-e2e.ts   # real agent + WS + auth + reconnect
```

## Where each piece lives
- Frontend send/stream: `packages/chat/src/lib/{control-plane,sdk,real-adapter,chat-runtime-store}.ts`,
  `packages/sdk/src/{streaming-core,streaming.browser,sessions,client}.ts`, `packages/assistant-adapter/src/index.ts`.
- Server routes + WS upgrade + inline auth: `src/routes/sessions.ts`; auth resolver: `src/lib/{route-auth,resolve-context}.ts`.
- Spawn + credential assembly: `src/do/session-do.ts:doSpawn`; env build: `src/do/session/sandbox-env.ts`;
  model gateway: `src/lib/{litellm,model-gateway/*}.ts`; GitHub token: `src/lib/github-token-resolver.ts`.
- Sandbox runtime (real agent): `scripts/*acp*`, `packages/sandbox-runtime/` (bridge + supervisor),
  `packages/modal-infra/` (the cloud data plane).