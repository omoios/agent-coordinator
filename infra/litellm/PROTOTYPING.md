# LiteLLM local prototyping — fast, iterative loop

How to prototype LiteLLM routing **against this repo's existing dev stack**, quickly
and one change at a time. The general LiteLLM playbook (master vs virtual keys,
routing strategies, fallbacks, adaptive router, per-key experiments) is in
[§ Reference playbook](#reference-playbook) at the bottom; the top of this doc is
the concrete loop you actually run here.

> **You already have the runtime.** `infra/docker-compose.dev.yml` runs the
> `litellm-database` proxy on `:4000` with its own state Postgres (virtual keys +
> spend), driven by `acdev` (`./dev.sh up | verify | down`). This doc adds the
> *iteration* layer on top: hot-restart on config save + a live debug log +
> a virtual-key smoke harness. It does not replace `acdev`.

## The mental model (don't skip)

Two key types, never mixed:

| Key | Source | Who uses it |
|---|---|---|
| **Master key** | `LITELLM_MASTER_KEY` (`infra/litellm/.env`) | admin only — mints virtual keys via `POST /key/generate`, manages models |
| **Virtual key** | minted from the master key, scoped + budgeted | everything that calls models: the smoke harness, and in prod the **per-run key** `doSpawn` mints (`src/lib/litellm.ts:mintRunVirtualKey`) |

In this repo the spawn path already follows that rule — `isGatewayConfigured()` →
`doSpawn` mints a run-scoped virtual key and points the sandbox's `OPENAI_BASE_URL`
at the gateway. So **prototype with virtual keys** (`smoke.sh` does), because that
is what production does. Never wire app/sandbox code to the master key.

## Three terminals

```bash
# 1. Runtime (once). pg0 + LiteLLM + its Postgres + migrations.
./dev.sh up

# 2. The iteration harness — hot-restart on config save + live --detailed_debug log.
./infra/litellm/watch.sh

# 3. Exercise each change. Mints a virtual key, then calls as the app would.
./infra/litellm/smoke.sh dev-mock          # keyless mock, zero provider spend
./infra/litellm/smoke.sh glm-5.1 "ping"    # real Z.ai route (incurs spend)
```

The loop is: **edit `infra/litellm/config.dev.yaml` → save** (terminal 2 restarts
the proxy and the new config is live in ~2–4 s) **→ run `smoke.sh <model>`**
(terminal 3) **→ read the debug log** (terminal 2) to see which route/fallback/key
decision fired. One change at a time.

### Why watch + log as separate processes

LiteLLM does **not** hot-reload a mounted config (and uvicorn `--reload` watches
Python source, not the YAML) — the container must restart to re-read it. The
restart trigger is **native Docker Compose `watch`**, declared in
`docker-compose.watch.yml` (`action: restart` on `config.dev.yaml`) — no external
file-watcher.

- `watch.sh` runs two long-lived `docker compose` processes in one group:
  1. `compose … watch --no-up litellm` — restarts the proxy on every
     `config.dev.yaml` save (the rule from `docker-compose.watch.yml`).
  2. `compose … logs -f litellm` (with `--detailed_debug` via the
     `docker-compose.debug.yml` overlay — routing, fallback, and virtual-key
     auth decisions print here).
- `./infra/litellm/watch.sh --logs` streams the debug log only (no restarts) when
  you just want to watch traffic.
- Ctrl-C stops both but **leaves the proxy running** — `acdev`/`dev.sh` owns the
  stack's up/down. To return to the quiet (non-debug) baseline:
  `docker compose -f infra/docker-compose.dev.yml up -d litellm`.

> **One-command variant:** `docker compose -f infra/docker-compose.dev.yml -f
> infra/docker-compose.debug.yml -f infra/docker-compose.watch.yml up --watch
> litellm` does logs + restart-on-save in a single attached process. The only
> difference: because `up` is attached, Ctrl-C tears the proxy down (vs `watch.sh`
> leaving it running).

> **Faster than restart, no save needed:** `POST /model/new` and the
> fallback-management endpoints add/patch models on the live proxy without a
> bounce (see [§ Reference playbook](#7-addupdate-models-without-restarting)). Use
> those for throwaway experiments; commit to `config.dev.yaml` once a route earns
> its place.

## smoke.sh — the regression harness

`./infra/litellm/smoke.sh [model] [prompt]`

1. Mints a virtual key **scoped to `model`** with `max_budget: 1` (caps blast
   radius of a runaway loop).
2. Calls `/v1/chat/completions` as that virtual key.
3. Prints the response + the `x-litellm-model-id` / `x-litellm-adaptive-router-model`
   header so you see **which** deployment actually served it.

Master key resolves from `infra/litellm/.env` (the same key the container boots
with), or `LITELLM_MASTER_KEY` / `LITELLM_BASE_URL` env overrides. `dev-mock`
returns `pong-from-litellm` without calling any provider — use it for everything
that isn't specifically testing a real model, to keep the loop free and fast.

Grow it into a real suite by adding prompts that stress the behavior you're
changing (a long-context prompt for latency routing, a tool-call prompt for the
coding route, etc.) and running the **same** prompts across keys/models so the
only variable is the routing config.

## Recommended prototype sequence (this repo)

Map of the generic ladder onto our routes. Do these in order; verify each rung
with `smoke.sh` before climbing.

| Stage | Goal | Change | Verify |
|---|---|---|---|
| 0 | Runtime healthy | `./dev.sh up && ./dev.sh verify` | `verify` green |
| 1 | One real route answers | uncomment a route in `config.dev.yaml`, add key to `.env` | `smoke.sh <model>` |
| 2 | Stable aliases | name routes by **role** (`coding.default`, `planning.deep`) not provider — see `docs/design/background-agent-platform/04-secrets-byok-litellm/model-routing-policy.md` | sandbox/app calls the alias |
| 3 | Fallbacks | `litellm_settings.fallbacks: [{coding.default: [planning.deep]}]` | kill the primary's key → smoke still answers |
| 4 | Load-balance / strategy | two deployments behind one `model_name` + `router_settings.routing_strategy` | header shows alternating `x-litellm-model-id` |
| 5 | Per-key experiments | mint keys with different router settings; A/B the same prompts | compare headers + latency across keys |
| 6 | Adaptive router | `auto_router/adaptive_router` alias with quality/cost weights | `x-litellm-adaptive-router-model` header |
| 7 | Wire to spawn | set the alias as the sandbox's model; gateway already mints the per-run key | a real governed run routes through the proxy |

Stage 7 is where prototyping meets production: the gateway plumbing
(`LITELLM_BASE_URL` + `LITELLM_MASTER_KEY` → `isGatewayConfigured()`) is **already
wired** locally (`.dev.vars`) and in prod (Railway `litellm.omoios.dev`). What you
prototype here in `config.dev.yaml` is promoted by mirroring the routes into
`infra/litellm-railway/config.prod.yaml` and redeploying the Railway service.

## Multi-tenant: org → team → per-person keys, and BYOK

The gateway is also where "route other people's keys" lives. LiteLLM's identity
hierarchy maps 1:1 onto the control plane's Better-Auth model:

```
Better Auth organization  →  LiteLLM organization   (/organization/new)
Better Auth team          →  LiteLLM team           (/team/new, organization_id=…)
Better Auth member/user   →  LiteLLM virtual key     (/key/generate, team_id + user_id)
```

`./infra/litellm/tenant-keys.sh provision <org> <team> <person...>` prototypes
exactly this — it mints a key per person, scoped to the team's allowed models,
with spend attributable person → team → org. Those keys are what you "send out"
(each is a gateway `OPENAI_API_KEY`). All open-source — **confirmed on
`main-stable`**: `/organization/new`, `/team/new`, `/key/generate` (with
`team_id`/`user_id`), org/team/key budgets, and `models:[…]` route-scoping per
team/key all work without a license.

### BYOK constraint (read before designing registration)

Registering each tenant's **own provider key** as a routable model has a hard
fork, confirmed against our build:

- **`POST /model/new` is LiteLLM Enterprise-gated** — it returns *"You must be a
  LiteLLM Enterprise user… set `LITELLM_LICENSE`"*. So dynamic, per-tenant BYOK
  route registration via the API is **not available on the open-source build**.
- Open-source paths for BYOK instead:
  1. **Config-file routes** — tenant provider keys become `model_list` deployments
     in `config.dev.yaml` / `config.prod.yaml`; the proxy reloads (our watch
     harness locally; a redeploy on Railway). Needs `LITELLM_SALT_KEY` set so the
     stored keys are encrypted at rest. Awkward at many-tenant scale (a config
     change per registration).
  2. **Enterprise license** — unlocks `/model/new` + team-scoped model add for
     clean runtime registration.
  3. **Pass-through / clientside provider key** — keep the BYOK key in the vault
     (per `secrets-management.md`) and inject it per-run as the upstream
     credential, rather than persisting a deployment. (OSS support TBD — verify.)

The org/team/person key hierarchy above is unaffected by this fork — only *how a
tenant's provider key becomes a route* is.

### Gateway layer (swappable)

The app never calls this proxy directly — it goes through the neutral
`ModelGateway` interface in **`src/lib/model-gateway/`** (see its `README.md`).
`selectModelGateway(env)` picks the adapter by `MODEL_GATEWAY`: **`litellm`**
(default, `byok:false`, this proxy) or **`bifrost`** (`byok:true`, the OSS gateway
that *can* register tenant provider keys at runtime — the BYOK fork above). The
org→team→key hierarchy is the neutral Tenant→Group→Principal mapping the adapters
hide; LiteLLM revokes by the key value (`ref === secret`), Bifrost by the VK id.

Switch gateways with the `MODEL_GATEWAY` env var (`.dev.vars` / `wrangler` vars).
Smoke the layer with:

- `npx vitest run test/model-gateway.test.ts` — the contract suite (stubbed fetch).
- `npm run smoke:gateway` — **live integration** of the real module against `:4000`
  (mint → `dev-mock` completion → revoke → BYOK-rejected). `test/e2e/gateway-smoke.ts`.
- `npx tsx test/e2e/gateway-smoke-bifrost.ts` — live integration of the Bifrost
  adapter (boot Bifrost first via `infra/bifrost/probe.sh`).

## Tunnel to a real sandbox (Slice 6)

A Modal sandbox can't reach `localhost:4000`. LiteLLM is plain HTTPS, so a
cloudflared quick tunnel works (the WS callback path can't use this; LiteLLM can):

```bash
cloudflared tunnel --url http://localhost:4000
# → use the https URL as the sandbox's LITELLM_BASE_URL
```

## Files

| File | Role |
|---|---|
| `infra/docker-compose.dev.yml` | proxy + state Postgres (owned by `acdev`) |
| `infra/docker-compose.debug.yml` | opt-in overlay: appends `--detailed_debug` |
| `infra/docker-compose.watch.yml` | opt-in overlay: native Compose `watch` rule (restart proxy on config save) |
| `infra/litellm/config.dev.yaml` | model list — **the file you iterate on** |
| `infra/litellm/.env` | master key + provider keys (gitignored) |
| `infra/litellm/watch.sh` | compose-watch restart-on-save + live debug log |
| `infra/litellm/smoke.sh` | mint virtual key → completion → served-model header |
| `infra/litellm/tenant-keys.sh` | provision org → team → per-person keys (the multi-tenant hierarchy) |

---

# Reference playbook

The generic, provider-agnostic LiteLLM prototyping notes the above is built on.
Read a section when you reach that rung.

## 1. Master key vs virtual keys

- **Master key** is the Proxy Admin key; must start with `sk-`; set via
  `general_settings.master_key` or `LITELLM_MASTER_KEY`. Only for bootstrapping
  and management.
- **Virtual keys** are what apps use — they track spend, gate model access, set
  rate limits, and scope per-user/team. Require Postgres + a master key; minted
  via `POST /key/generate`.

## 2. Smallest config that returns a response

`model_name` is the user-facing alias clients call; `litellm_params.model` is the
real provider/model. Config supports `model_list`, `router_settings`,
`litellm_settings`, `general_settings`. Run with `--detailed_debug` for full logs.
Test with the master key **only** to prove a route answers, then immediately move
to a virtual key.

## 3. Generate a virtual key immediately

```bash
curl -sS $BASE/key/generate -H "Authorization: Bearer $MASTER_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"models":["fast","smart"],"max_budget":5,"metadata":{"purpose":"proto"}}'
```

Use the returned `key` for all app/test calls.

## 4. Stable aliases

Apps call role aliases (`app-default`, `coding.default`, `router-balanced`), never
provider names. Swap the backend without touching app code.

## 5. Built-in routing strategies

Multiple deployments sharing one `model_name` load-balance. Default
`simple-shuffle`; also `least-busy`, `usage-based-routing`, `latency-based-routing`,
`cost-based-routing`. Prototype in that order: prove multi-deployment → concurrency
→ latency → cost → adaptive.

## 6. Fallbacks before fancy routing

```yaml
litellm_settings:
  fallbacks:
    - cheap-primary: [quality-fallback]
router_settings:
  num_retries: 2
  timeout: 30
```

Fallback-management endpoints can configure fallbacks separately from the config
file (require DB + models already in the router).

## 7. Add/update models without restarting

`POST /model/new` adds a model to the live proxy with no restart; the Admin UI
(master key + DB) does the same plus key/spend management.

## 8. Adaptive router (beta)

`model: auto_router/adaptive_router` with `adaptive_router_config.available_models`
+ `weights: {quality, cost}`. Per-model `model_info.adaptive_router_preferences`
(`quality_tier`, `strengths`) tune it. Response carries
`x-litellm-adaptive-router-model` (model picked) and honors a
`x-litellm-min-quality-tier` request header. Inspect learned state at
`GET /adaptive_router/<alias>/state`. Needs Postgres to persist across restarts.

## 9. Per-key routing experiments

Router settings apply at key/team/global scope with precedence
**key > team > global**. Mint one key per strategy
(`sk-dev-latency`, `sk-dev-cost`, `sk-dev-adaptive`), run the same prompt suite
against each, compare correctness / latency / selected model / cost / fallback
behavior. The recommended path for gradual rollout and A/B before going global.

## 10. Regression harness

A repeatable script (here: `smoke.sh`) that mints a key and fires a fixed prompt
set, printing body + headers. Change one routing setting → run it → read the
result. Never change everything at once.

## 11. OpenAI SDK client

LiteLLM is OpenAI-compatible — point any OpenAI client at `…/v1` with a virtual
key as `api_key`. Keep `temperature: 0` + stable system prompts + stable aliases
while prototyping; loosen once routing is trustworthy.

## Sources

LiteLLM docs: [virtual keys](https://docs.litellm.ai/docs/proxy/virtual_keys) ·
[config](https://docs.litellm.ai/docs/proxy/configs) ·
[load balancing](https://docs.litellm.ai/docs/proxy/load_balancing) ·
[reliability/fallbacks](https://docs.litellm.ai/docs/proxy/reliability) ·
[fallback management](https://docs.litellm.ai/docs/proxy/fallback_management) ·
[model management](https://docs.litellm.ai/docs/proxy/model_management) ·
[adaptive router](https://docs.litellm.ai/docs/adaptive_router) ·
[key/team router settings](https://docs.litellm.ai/docs/proxy/keys_teams_router_settings) ·
[docker quick start](https://docs.litellm.ai/docs/proxy/docker_quick_start).
