# HANDOFF — Bifrost gateway experiment (2026-06-10)

> **Status: external side-experiment, not an in-repo integration.** This documents a
> sandboxed Docker container running **Bifrost** (Maxim, Apache 2.0) on this machine,
> plus the lessons learned while exploring it. Bifrost is an LLM gateway from a
> **different vendor** and is **not part of the agent-coordinator codebase**. Do not
> treat this as architecture — it's a working experiment, recorded so the next session
> can resume or tear it down cleanly.

> **For the agent-coordinator current state, read [`../README.md`](../README.md).**
> This file is "what's running on my laptop right now, separate from the repo."

## TL;DR

| Field | Value |
|---|---|
| Container | `bifrost` (Docker, `--restart unless-stopped`) |
| Image | `maximhq/bifrost:latest` (203 MB, pulled 2026-06-10) |
| Bind | `0.0.0.0:8080 → 8080/tcp` (host + LAN — **no auth**) |
| Health | `GET http://localhost:8080/health` → 200 in ~6ms |
| Web UI | `http://localhost:8080/` (React SPA, port-exposed, no auth) |
| Data persistence | **None.** Writes go to in-container `/app/data/`; container death = full state loss. |
| Live as of | 2026-06-10 ~03:00 UTC, 20 min uptime, healthy |
| Providers configured | 1 — `zai-coding` (custom provider, OpenAI base type) |
| Virtual keys | 1 — `dave` (`is_active=true`, $0.30/hr, allow-list 7 GLM models) |
| Secrets in use | z.ai API key (49 chars, `93b001…`) — **currently in this transcript; rotate after** |

## Why this experiment exists

User wanted to explore: "can I run an LLM gateway that routes calls for many users,
each with their own budget, all from one shared upstream key?" This is the SaaS-proxy
shape — Bifrost's virtual-keys feature claims to support it. We verified the shape
end-to-end against Z.ai's GLM models, then explored the multi-tenant boundaries.

## What we proved (Bifrost OSS, custom-provider pattern)

```
┌────────────────────┐  ┌──────────────────────┐  ┌────────────────────┐
│  admin (you)       │  │  Bifrost gateway     │  │  z.ai (Zhipu)      │
│  z.ai key          │─▶│  zai-coding provider │─▶│  glm-5.1, glm-4.6  │
│  (1 secret)        │  │                      │  │  glm-4.5, glm-5,   │
│                    │  │  virtual keys:       │  │  glm-5-turbo,      │
│                    │  │   • dave (active)    │  │  glm-5.1,          │
│                    │  │   • budget $0.30/1h  │  │  glm-4.5-air,      │
│                    │  │   • 7 models allowed │  │  glm-4.7           │
│                    │  │   • kill switch      │  │                    │
└────────────────────┘  └──────────┬───────────┘  └────────────────────┘
                                   │ (x-bf-vk: sk-bf-…)
                                   ▼
                            ┌──────────────┐
                            │   dave       │
                            │  (one human) │
                            └──────────────┘
```

**Verified during the experiment:**

| Check | Result |
|---|---|
| Bifrost boots from `docker run maximhq/bifrost`, no config needed | ✅ |
| Web UI serves at `/`, OpenAI-compat API at `/v1/chat/completions` | ✅ |
| Custom provider with `base_provider_type=openai` + `request_path_overrides` | ✅ (had to use full URLs to override path) |
| Z.ai GLM models route through custom provider | ✅ |
| Virtual keys (`POST /api/governance/virtual-keys`) mint `sk-bf-…` tokens | ✅ |
| VKs with `provider_configs[].key_ids=["*"]` + explicit `allowed_models` route correctly | ✅ |
| VK budget enforcement is deny-by-default on out-of-list models | ✅ ("Model 'gpt-4o-mini' is not allowed for this virtual key") |
| Admin kill switch via `is_active=false` stops calls instantly (no upstream charge) | ✅ |
| Admin can revive the same VK with `is_active=true` (no new token issued) | ✅ |
| Per-VK model allow-list is enforced at gateway layer | ✅ |
| First call to cold GLM-4.6 took 30s+ (cold start); second call ~11s | ✅ observed |

**Verified but flagged as overstated earlier:**

- ❌ The earlier "Pattern B (per-call direct-keys) works" claim was wrong. The
  `PATCH /api/config` endpoint returns 405 in this build — the `allow_direct_keys`
  toggle cannot be flipped at runtime. What worked was a *no-VK admin-style call*,
  enabled by `enforce_auth_on_inference=false`. **Do not rely on the body-key
  pattern for end-user BYOK in this build.**

**Not verified (open):**

- ⚠️ **Cost / budget decrement.** No z.ai pricing sheet registered → every VK
  shows `$0.00000` of `$0.30` even after many successful calls. The token counts
  are real and in the request logs; only the dollar conversion is missing. Fix
  by adding a custom pricing entry per GLM model (see "Open items" below).
- ⚠️ **Cold-start budget impact.** 30s+ cold starts could blow through per-minute
  rate limits; not tested.
- ⚠️ **`enforce_auth_on_inference=true`.** Currently `false` → no-VK calls reach
  the provider. Flipping it is required for any non-toy deploy.
- ⚠️ **Streaming responses** (`chat_completion_stream`) — enabled in the
  `allowed_requests` config but not exercised in the experiment.

## Three multi-tenant patterns (decision table)

| | Pattern A — shared admin key (what's running) | Pattern B — per-call direct keys | Pattern C — SaaS wrapper |
|---|---|---|---|
| Works in OSS Bifrost? | ✅ | ⚠️ in spec, not runtime-toggleable in this build | ✅ (you write the wrapper) |
| Each user has own provider key? | ❌ (you pay) | supposed to be yes, doesn't actually work yet | optional |
| Per-user budget / kill switch? | ✅ | ❌ | ✅ |
| Admin sees per-user spend? | ✅ | ❌ | ✅ |
| Works without backend code? | ✅ | ✅ | ❌ |

**Current running state is Pattern A.** Pattern C is the path forward for a real
product; Pattern B is not viable in this build.

## Architecture gotchas (re-learned the hard way)

1. **`/api/providers` POST does NOT accept `keys` inline.** The provider object
   accepts network/concurrency config only. Keys go on the **subresource**:
   `POST /api/providers/{provider}/keys`. The response from `POST /api/providers`
   is the *provider config only*; the `keys` array is hidden (and rightly so —
   secrets are redacted on read).

2. **Wildcard `allowed_models: ["*"]` is not honored for custom providers in this
   build.** It fell back to deny-by-default. Workaround: send the explicit list
   of model IDs in the VK's `provider_configs[].allowed_models`.

3. **`base_url` path-prefix bug.** When `base_url=https://api.z.ai/api/coding/paas/v4`,
   Bifrost appended `/v1/chat/completions` → got `/v4/v1/chat/completions` (404).
   Fix: use full-URL `request_path_overrides` (e.g. `"chat_completion":
   "https://api.z.ai/api/coding/paas/v4/chat/completions"`) so Bifrost skips the
   path composition.

4. **Default 30s timeout is too tight for cold starts on reasoning models.** GLM-4.6
   timed out on first call. Bumped `default_request_timeout_in_seconds: 120` in
   the provider's `network_config`.

5. **GLM "completion_tokens" include hidden reasoning.** 84–97% of every reply's
   `completion_tokens` is `reasoning_tokens` (internal chain-of-thought). If you
   register pricing, use a rate that accounts for this — billing per visible-token
   will be wildly under-projected.

6. **Provider state lives in `/app/data/config.db` inside the container.** No
   volume was mounted in this experiment, so the moment the container is removed
   for any reason, **all VKs and the registered admin key vanish.** For a real
   deploy, mount `-v bifrost-data:/app/data`.

7. **Update-while-running caveats.** `PUT /api/providers/{name}` is not a thing
   for the `custom_provider_config` shape — to change `base_url` or timeouts you
   must `DELETE` the provider, recreate, and re-attach the keys.

## Live state right now

```
$ docker ps --filter name=bifrost
NAMES     STATUS                    PORTS
bifrost   Up 20 minutes (healthy)   0.0.0.0:8080->8080/tcp, [::]:8080->8080/tcp

$ curl -s http://localhost:8080/api/providers | jq '.[].name'
"zai-coding"

$ curl -s http://localhost:8080/api/governance/virtual-keys
1 VK: dave, is_active=true, budget=$0.0000/$0.30, VK=sk-bf-07a21e9e-...
```

## Hygiene (do these when you wrap up)

```bash
# 1. Stop and remove container
docker stop bifrost && docker rm bifrost

# 2. Drop the image
docker rmi maximhq/bifrost

# 3. (No host data dir to wipe — see gotcha #6. State is in the container.)

# 4. Rotate the z.ai key on the Z.ai dashboard.
#    The key was posted in chat as part of this experiment; the `zai-coding` provider
#    in the live container holds a copy. Stop the container FIRST so the key is gone
#    from memory, THEN rotate on the dashboard.
```

## Open items / next steps (NOT committed in this repo)

If the user wants to actually productize this, here's the path that would have
to land elsewhere (a `services/bifrost` package, an Hono handler, etc.):

| # | Open item | Where it would live | Why |
|---|---|---|---|
| 1 | Mounted persistent volume + restart policy | `docker-compose.yml` (new) | Survive reboot, no state loss |
| 2 | `enforce_auth_on_inference=true` + admin auth | env vars / `wrangler`-equivalent | Without this, no-VK calls reach the provider |
| 3 | Custom pricing for the 7 GLM models | `POST /api/config` (pricing section) | So budgets actually decrement |
| 4 | User-portal wrapper (signup, key-mint, kill) | new service in `packages/` | OSS has no signup UI; this is Pattern C |
| 5 | A conformance test: VK routes to right provider + right allow-list | `test/integration/` | Locks the multi-tenant shape down |
| 6 | Cold-start budget guard: detect 30s+ latency, surface to user | Bifrost logs + a watcher | UX safety |
| 7 | Streaming smoke (`chat_completion_stream`) | `scripts/` | Confirms SSE path works through custom provider |

**None of these are in the agent-coordinator codebase right now.** They are
backlog items if the user decides to keep going.

## One-paragraph summary for the next agent

> A Docker container named `bifrost` is running on this host at port 8080, exposing
> Maxim's Bifrost gateway (Apache 2.0). It has one custom provider (`zai-coding`)
> pointed at Z.ai's GLM API and one active virtual key (`dave`, $0.30/hr budget,
> 7 GLM models allowed). The pattern A flow works end-to-end: VK mint → routed call
> → admin kill switch → admin revive. The container has no persistent volume and no
> admin auth — both are required before this leaves the laptop. The z.ai API key
> is in this conversation transcript and in the live container; rotate it when
> you're done. To stop it: `docker stop bifrost && docker rm bifrost`.
