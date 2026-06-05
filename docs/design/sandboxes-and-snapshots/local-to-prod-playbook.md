# Local → Prod Playbook — Testing & Stability for the Sandbox Loop

> **Status:** Working playbook (2026-06-05). The integration-layer unlock (Cloudflare dev
> tunnels) is verified; the local-Docker-bridge and contract-test recipes are **pending a
> second research pass** and marked below. Companion to `./provider-mechanics-and-selection.md`.

The pain this solves: **a cloud Modal sandbox can't dial back to `localhost` `wrangler dev`,
so the full WS loop was untestable locally** (see `real-modal-loop-proven` memory — "local
wrangler-dev can't tunnel WS"). That limitation is now retired. This doc is the ladder from a
laptop edit to a stable production deploy, with the testability gap closed at each rung.

---

## 0. The testing pyramid (which layer needs what)

The loop has four independently testable seams. Most of it should be testable with **no cloud
sandbox at all** — push cloud-dependence to the very top.

```
        ┌────────────────────────────────────────────┐
  L4    │  Real cloud smoke  (deployed Worker + Modal) │  ← gated to deployed env, not CI-blocking
        ├────────────────────────────────────────────┤
  L3    │  Full loop, LOCAL  (dev tunnel OR Docker)    │  ← the unlock; real WS handshake
        ├────────────────────────────────────────────┤
  L2    │  Bridge contract tests  (fake WS client)     │  ← no sandbox; pending recipe
        ├────────────────────────────────────────────┤
  L1    │  DO + D1 unit tests  (vitest-pool-workers)   │  ← already in place
        └────────────────────────────────────────────┘
```

- **L1 — DO/D1 unit (have it):** `@cloudflare/vitest-pool-workers` runs every test in a real
  workerd isolate + miniflare with real DO + D1. This already exercises the `SessionDO`
  message queue, ack logic, and routing. Keep new bridge-protocol changes covered here.
- **L2 — Bridge contract tests:** a fake sandbox WS client that speaks the bridge wire
  protocol (`ready`/`heartbeat`/`token`/`execution_complete`/`ack`…) against the DO's
  `ctx.acceptWebSocket()` server — no Modal, no Python. The test *is* the fake client: in
  `@cloudflare/vitest-pool-workers`, `SELF.fetch(url, {headers:{Upgrade:"websocket", …}})`
  returns a real `101` + a live `WebSocket`; send bridge frames, assert the DO's ACK. Mirror it
  on the Python side with a fake DO via `websockets.serve()` to test the bridge client in
  isolation. Pin both sides to a shared JSON-Schema of the wire messages (`ajv` in TS,
  `jsonschema` in Python) — lighter than Pact, 90% of the protection. See §4.
- **L3 — Full loop, local (the unlock):** §1 below. Either a **real cloud sandbox dialing a
  dev-tunnel'd local control plane** (Modal/E2B force this), or — fully offline — the
  **sandbox runtime in local Docker**, or a **real Daytona OSS sandbox** (the only provider
  that runs locally), dialing the local control plane.
- **L4 — Real cloud smoke (have it):** `test/e2e/*.sh` against a deployed env. Keep these
  **out of the CI gate** (deployed-env-dependent → inherently flakier); run on a schedule or
  pre-release.

---

## 1. THE UNLOCK — local full-loop testing with a public URL

### 1a. Cloudflare dev tunnel (first-party, recommended) — VERIFIED

As of May 2026, Cloudflare Tunnel is **built into Wrangler** — no separately installed
`cloudflared`:

```bash
npm run dev          # wrangler dev — control plane on :8789
# in the wrangler dev TUI, press:  t
# → prints  https://<random>.trycloudflare.com   (a public Quick Tunnel)
```

Then point the sandbox at the tunnel host so its bridge dials back to **your laptop**:

```bash
# when spawning the sandbox (Modal create payload / SESSION_CONFIG):
CONTROL_PLANE_URL = https://<random>.trycloudflare.com
# the bridge rewrites https→wss and connects to
#   wss://<random>.trycloudflare.com/api/sessions/<id>/ws?type=sandbox
```

A real cloud Modal sandbox now completes the WSS handshake back to local code. **Caveats
(verified):** Quick Tunnels cap at **200 concurrent requests** and **don't support SSE** —
perfect for single-session bridge testing, useless for load/concurrency tests (do those at L4).

### 1b. Alternatives — ngrok / Tailscale Funnel

The Wrangler Quick Tunnel's weakness is a **random URL that changes across restarts** — fine
for a one-off manual smoke, painful when a sandbox must reconnect to the *same* URL or a CI
fixture bakes the URL in. Two alternatives give a **stable** URL:

| | Stable URL | WSS | Query params preserved | Free-tier catch |
|---|---|---|---|---|
| **Wrangler Quick Tunnel** | ❌ random `*.trycloudflare.com` | ✅ | ✅ | 200 concurrent, no SSE |
| **ngrok** | ✅ permanent `*.ngrok-free.dev` (since 2023) | ✅ | ✅ | 20k HTTP req/mo, 3 endpoints; browser interstitial (does **not** affect WS upgrades) |
| **Tailscale Funnel** | ✅ `*.ts.net` | ✅ | ❌ **STRIPS them** (bug #18651) | bandwidth-gated; ports 443/8443/10000 only |

- **ngrok** is the best "stable URL" pick: `ngrok http --domain=<slug>.ngrok-free.dev 8789`,
  then point the sandbox at `wss://<slug>.ngrok-free.dev/...`. WS upgrades skip the interstitial
  (it only hits `Accept: text/html` GETs). Each reconnect burns one upgrade request against the
  20k/mo cap — fine for single-sandbox dev, not a fleet.
- **Tailscale Funnel has a live blocker for us:** issue #18651 — Funnel **strips the query
  string from WebSocket upgrades**, so `?type=sandbox` vanishes and the DO can't tell a sandbox
  from a client. **Only adopt Funnel if you move the discriminator to a header** (e.g.
  `X-Client-Type: sandbox`, consistent with the existing `X-Sandbox-ID`). Until then, prefer
  Wrangler's built-in tunnel or ngrok.

### 1c. No-cloud full loop — sandbox runtime in local Docker

The cheapest L3: run the **Python `sandbox-runtime` + bridge in a local Docker container**
that dials the **local control plane on the host** — zero cloud spend, fully offline, CI-able.

**The recipe (3 gotchas):**
1. **Bind wrangler to all interfaces** — a container can't reach the host's `127.0.0.1`:
   `wrangler dev --ip 0.0.0.0 --port 8789`.
2. **Resolve the host from the container** — `host.docker.internal` works on Mac/Windows
   automatically; on **Linux you must add it**: `--add-host host.docker.internal:host-gateway`
   (Docker 20.10+), or `--network host` (Linux only, breaks isolation, no-op on Mac).
3. **Use `ws://` not `wss://` locally** — `wrangler dev` serves plain HTTP/WS, no TLS. Make the
   bridge honor a `WS_SCHEME` env var so the same code does `ws://` locally and `wss://` in prod.

```yaml
# tests/integration/docker-compose.test.yaml
services:
  bridge:
    build: packages/sandbox-runtime
    extra_hosts: ["host.docker.internal:host-gateway"]   # Linux; no-op on Mac
    environment:
      CONTROL_PLANE_URL: "ws://host.docker.internal:8789"
      WS_SCHEME: "ws"
      SESSION_ID: "${SESSION_ID}"
      SANDBOX_AUTH_TOKEN: "${AUTH_TOKEN}"
      SANDBOX_ID: "${SANDBOX_ID}"
```

**Even cheaper iteration:** run the bridge directly on the host (no Docker) —
`uv run python -m agent_coordinator_sandbox_runtime.bridge --control-plane ws://localhost:8789 …`
— for the fastest edit loop; Docker only adds container-fidelity.

#### Provider local-run modes (which providers can run on the laptop at all)

| Provider | Sandbox runs locally? | Notes |
|---|---|---|
| **Modal** | ❌ **never** | `modal run` executes your *local entrypoint* locally, but the sandbox always boots in Modal's cloud. So a local control plane needs a **public tunnel** (§1a/1b) to test against real Modal. |
| **E2B** | ❌ no | infra is open-source (e2b-dev/infra) but no dev-machine deploy; self-host = full GCP/AWS Terraform. |
| **Daytona** | ✅ **yes (Docker Compose)** | `docker compose -f docker/docker-compose.yaml up` runs the whole stack + a Docker-in-Docker runner locally. The **only** one of the four with a true local sandbox — a real testability advantage. |
| **Beam** | ⚠️ server-only | beta9 is AGPL self-hostable, but on a server, not a laptop. |

**Implication:** for a fully-offline local full loop with a *real provider* (not just the bare
runtime in Docker), **Daytona OSS is uniquely capable.** Modal/E2B force the tunnel-to-cloud
path. This is a point worth weighing in the swap decision, not just a testing detail.

---

## 2. Step-by-step: local → staging → prod

A promotion ladder where each rung adds confidence and the cloud dependency appears as late
as possible.

### Rung 1 — Pure local, no sandbox (every commit)
1. `npm test` — L1 DO/D1 unit + L2 bridge contract tests. **Must be green; CI-blocking.**
2. `npm run typecheck`, lint, Python `pytest packages/*/tests`. The Python suites cover the
   bridge/supervisor logic in isolation (event transform, reconnect/ack, git sync).
3. **Goal:** every protocol change is proven at the wire level before any sandbox boots.

### Rung 2 — Local full loop, real WS handshake (per feature / pre-merge)
1. `npm run dev:local` (control plane :8789 + chat :5174).
2. Either: **(a)** `wrangler dev` → press `t` → spawn a **real cloud Modal sandbox** pointed
   at the `*.trycloudflare.com` host (proves the real provider + real network), **or**
   **(b)** run the **sandbox runtime in local Docker** against `:8789` (proves the protocol,
   no cloud).
3. Drive one real prompt end-to-end; watch the bridge `ready → heartbeat → token →
   execution_complete → ack` sequence land in the DO. Snapshot + restore once to confirm the
   socket drops and **reconnects** (the §1 invariant) and that restore re-fetches secrets.
4. **Goal:** the full loop works against a real WS server before staging.

### Rung 3 — Staging deploy (pre-release)
1. Deploy control plane to a staging Worker (`npm run deploy:control-plane` to a staging env)
   and deploy Modal (`modal deploy deploy.py` to a staging app).
2. Run `test/e2e/*.sh` (L4 smoke) against staging: create session → spawn → prompt → push →
   snapshot → restore → teardown. Confirm **cleanup revokes** the sandbox auth token + GitHub
   token (the teardown checklist in `./target-architecture.md` §6).
3. **Goal:** a deployed-but-not-prod environment proves spawn/snapshot/restore/cleanup with
   real anycast networking (the thing dev tunnels can't fully model).

### Rung 4 — Production (release)
1. `npm run deploy:all`. Verify health endpoints + one canary session.
2. Watch the join: control-plane Worker+DO via `npm run logs` (trace_id) and Modal sandbox via
   `modal app logs`. The two planes join on **trace_id** (custom correlation, not OTel — see
   `docs/debugging.md`).
3. **Goal:** a canary run is green and observable end-to-end before announcing.

---

## 3. Stability — the failure modes to engineer against

Grounded in the verified mechanism facts (`./provider-mechanics-and-selection.md`) and the
existing bridge/DO code.

| Failure mode | Why it happens | Mitigation (where) |
|---|---|---|
| **Outbound WS dies on snapshot** | universal — no provider keeps live connections (§1) | bridge reconnect + event-buffer + ack-resend (`bridge.py`) — *keep it, it's load-bearing* |
| **Modal reaps an "idle" sandbox** | an outbound WS does **not** count as `idle_timeout` activity | the 30 s heartbeat loop is the liveness signal — don't let it lapse |
| **24 h Modal lifetime cap** | hard ceiling | snapshot-restore **relay** for long sessions, not one immortal sandbox |
| **DO evicted mid-step** | hibernation resets in-memory state | persist to DO SQLite; critical events carry `ackId` + re-send (already done) |
| **Daytona can't reach control plane** | egress tier-gated (tiers 1-2), CIDR-only allowlist | reject unsupported provider/tier at spawn via an explicit egress-capability field |
| **Restore uses stale secrets** | memory snapshot bakes in old env | adapter **re-fetches current secrets** on restore (don't trust baked env) |
| **Orphaned sandbox after crash** | teardown only flips status today | cleanup must revoke tokens + apply snapshot retention (target §6) |

### Observability checklist
- **trace_id on everything:** injected at spawn (`TRACE_ID`), bound in the bridge logger, sent
  on the WS handshake (`X-Trace-ID`) so Worker/DO/Modal logs join. Verify a new path carries it.
- **A failed run logs at `info`/`warn`, not `error`** (`execution.complete success:false` +
  `prompt.provider_error`). `--level error` alone will miss it — don't build alerts on that
  assumption (gotcha from `docs/debugging.md`).
- **Durable post-mortem** lives in `audit_log` + `agent_runs`/`agent_run_events` (Postgres),
  queryable long after the DO is gone.

---

## 4. CI strategy

- **CI-blocking (no cloud):** L1 DO/D1 unit + L2 bridge contract tests + Python unit + typecheck.
  Everything that can be proven without a sandbox runs here and gates merges.
- **Local full-loop (L3):** runnable in CI via the **local-Docker bridge** (no cloud creds) once
  the recipe lands — proves the real WS handshake deterministically.
- **Cloud smoke (L4):** gated to a deployed env, **off the merge path** — scheduled or
  pre-release, with retries, so real-Modal flakiness never red-bars a PR.

### Two hard testing gotchas (verified)
- **DO WebSocket tests need `--max-workers=1 --no-isolate`.** vitest-pool-workers' default
  per-file storage isolation **breaks DO WebSocket connections** (documented known issue). Run
  the WS suites single-worker, non-isolated.
- **You cannot simulate hibernation *eviction* locally.** miniflare delivers the hibernation
  event handlers (`webSocketMessage`/`webSocketClose`) but **never actually evicts the DO from
  memory** — there's no API to force an evict→wake cycle. So test the
  `serializeAttachment`/`deserializeAttachment` round-trip and constructor-rebuilds-from-`ctx.getWebSockets()`
  **directly** via `runInDurableObject()`, and assert the reconstructed state. The real
  evict→wake path is only exercised at L4 (deployed). This is a genuine coverage gap to accept,
  not engineer around. Also note: outbound-WS hibernation is unimplemented (workerd #4864) but
  **irrelevant here** — your bridge dials *in*, so `ctx.acceptWebSocket()` is the right path.

### The contract-test harness (no sandbox needed)
- **TS side (DO server):** drive the DO with `SELF.fetch` upgrades + a fixture list of bridge
  events; assert ACKs and state. Or `jest-websocket-mock` for a Node bridge-client double
  (note: it uses real `setTimeout`, so don't enable fake timers).
- **Python side (bridge client):** `websockets.serve()` a fake control plane that runs the
  handshake → queued-message → expect-ACK script; point the bridge at `ws://localhost:9999`.
- **Shared contract:** one `bridge-protocol.schema.json`, validated on both sides. Reserve full
  Pact (WebSocket plugin exists) for when multiple teams consume the protocol — overkill for one team.
