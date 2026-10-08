# 00 — System Architecture

> One-page map of the multi-tenant background coding-agent platform this pack specifies.
> Every component here has a dedicated slice; links point at the file that owns the pseudocode.

## Control plane / data plane split

The platform is a **trusted control plane** that owns identity, authorization, secrets, and run metadata, plus a **disposable data plane** of per-run agent sandboxes that receive a narrow signed contract and stream events back.

```mermaid
flowchart TD
  U[User / API Client] --> API[Control Plane API<br/>FastAPI]

  API --> AUTH[Auth + Tenant Resolver<br/>04]
  API --> POLICY[Policy Engine<br/>04, 06]
  API --> PG[(Postgres<br/>02)]
  API --> SEC[Secrets Service<br/>06]
  API --> Q[Durable Run Queue<br/>10]
  API --> EV[Event Stream<br/>11]
  API --> WH[Webhook Ingest<br/>05, 11]
  API --> STORE[Virtual FS / Storage<br/>13]

  Q --> DISP[Dispatcher + Alarms<br/>10]
  DISP --> PROV{SandboxProvider<br/>09}
  PROV --> DOCKER[Local Docker]
  PROV --> MODAL[Modal]
  PROV --> DAYT[Daytona]
  PROV --> K8S[Kubernetes]

  DOCKER & MODAL & DAYT & K8S --> SBX[In-Sandbox Runtime<br/>08]
  SBX --> GH[GitHub<br/>05]
  SBX --> MP[Model Proxy<br/>03, 08]
  MP --> LLM[LLM Provider<br/>BYOK or platform key]
  SBX --> EV
  SBX --> STORE
  EV --> U
```

## Request → run lifecycle

Every state change is durable: idempotent writes, ack-required effects, sequence cursors, alarm-driven watchdogs.

```mermaid
sequenceDiagram
  autonumber
  participant C as Client
  participant API as Control Plane
  participant Q as Run Queue (10)
  participant D as Dispatcher (10)
  participant P as Provider (09)
  participant S as Sandbox (08)
  participant GH as GitHub (05)
  participant EV as Events (11)

  C->>API: POST /v1/agent-runs (auth: cookie or ak_live_*)
  API->>API: require_auth → resolve_context → current_tenant (04)
  API->>API: resolve secrets refs, build AgentRunContract (03, 06)
  API->>Q: enqueue (idempotency-key)
  API-->>C: 202 { run_id, stream_url }

  Q->>D: claim (SELECT FOR UPDATE SKIP LOCKED)
  D->>P: create_run_sandbox (RUN_TOKEN + CONTROL_PLANE_URL + RUN_ID only)
  D->>Q: state=booting, arm exec_timeout alarm
  P->>S: container starts
  S->>API: GET /internal/agent-runs/{id}/bootstrap (RUN_TOKEN)
  API->>API: verify token, mint ghs_* + model_proxy_*
  API-->>S: SignedContract + github_token + model_proxy_token
  S->>GH: clone repo, create branch (ghs_*)
  S->>EV: stream AgentEvents (sequence monotonic)
  EV-->>C: SSE fan-out
  S->>API: POST /internal/agent-runs/{id}/events (ack-required on critical)
  Note over S,EV: ackId resent until ACKed; cursor = resume point
```

## Tenant isolation — six layers

| Layer | Enforcement | Owner |
|---|---|---|
| Database | `tenant_id` on every row; indexes start with it | [`02`](./02-data-models.md) |
| Application | every query tenant-scoped via `current_tenant` Depends | [`04`](./04-auth-and-api-keys.md) |
| Secret | per-tenant AES-GCM data key (HKDF of `ENCRYPTION_KEY` + `organization_id`) | [`06`](./06-secrets-service.md) |
| Sandbox | one tenant/run per sandbox; contract pins `tenant_id` | [`03`](./03-run-contract.md) [`09`](./09-sandbox-providers.md) |
| GitHub | per-tenant installation; short-lived `ghs_*` tokens | [`05`](./05-github-integration.md) |
| Event | run streams require `tenant_id` + `run_id` match | [`11`](./11-event-stream.md) |

Cross-tenant decrypt, cross-tenant event read, and cross-tenant sandbox access are all **impossible by construction**, not by policy. Tripwire tests in [`16`](./16-test-harness.md) prove it.

## Storage split — different lifetimes, different stores

| Store | Owns | Lifetime |
|---|---|---|
| **Postgres** | tenants, users, memberships, API keys, GitHub installations, repositories, secret metadata, environment profiles, agent_runs, audit_logs, evals, agent_files (durable markdown) | forever |
| **SQLite / DO-private** | chat sessions, messages, message chunks, session UI state, event cursors | session |
| **Object storage (R2/S3)** | terminal logs, diffs, patches, screenshots, tarballs via `agent_artifacts` | retention-bounded |
| **Vector index** | `memory_chunks` with embeddings over memories / run summaries / policies | rebuildable |
| **Secrets vault** | encrypted secret values + versions; plaintext only ever lives in a sandbox bootstrap response | rotate-able |

Rule: **the sandbox never talks to any of these directly.** It calls `/internal/agent-runs/{id}/bootstrap` with `RUN_TOKEN` and receives only what its contract allows. See [`03`](./03-run-contract.md) §"Two-stage secret delivery".

## The durable-cue mechanics (load-bearing)

Three patterns make the system crash-safe without distributed locks:

1. **Idempotency keys** — every state-changing write accepts `Idempotency-Key`; replays return the original result. [`10`](./10-durable-queues.md) §3, [`14`](./14-api-routes.md).
2. **Ack-required events** — `execution_complete`, `error`, `snapshot_ready`, `push_complete`, `push_error` carry an `ackId`; the outbox re-sends until the receiver ACKs. [`10`](./10-durable-queues.md) §4, [`11`](./11-event-stream.md).
3. **Sequence cursors** — every `AgentEvent` has a per-run monotonic `sequence`; after a controller crash, replay from `last_acked_seq`. [`10`](./10-durable-queues.md) §4.

And one **alarm table** replaces every `asyncio.sleep` poll loop: `exec_timeout 5min`, `heartbeat_stale 1min`, `connecting_timeout 30s`, `inactivity 30min → snapshot/cleanup`. Alarms are rows in Postgres; a single dispatcher claims them via `SKIP LOCKED`. See [`10`](./10-durable-queues.md) §3-4.

## Component → file map

| Concern | File |
|---|---|
| System map (this page) | `00-architecture.md` |
| Terms + cross-refs | [`01`](./01-glossary.md) |
| All data shapes + DDL | [`02`](./02-data-models.md) |
| Signed run contract + bootstrap | [`03`](./03-run-contract.md) |
| Auth precedence + API keys | [`04`](./04-auth-and-api-keys.md) |
| GitHub OAuth + App + webhooks | [`05`](./05-github-integration.md) |
| Secrets resolution + KMS + JIT | [`06`](./06-secrets-service.md) |
| Repo environment profiles + 3 setup agents | [`07`](./07-environment-profiles.md) |
| In-sandbox runtime + tool loop | [`08`](./08-agent-runtime.md) |
| SandboxProvider port + 4 adapters | [`09`](./09-sandbox-providers.md) |
| Durable queue + alarms + FSM + cascade | [`10`](./10-durable-queues.md) |
| Event schema + WS hub + SSE + webhooks | [`11`](./11-event-stream.md) |
| Eval registry + grader loop | [`12`](./12-evals.md) |
| Virtual FS + policies + memories + skills | [`13`](./13-storage-layer.md) |
| Full v1 router map | [`14`](./14-api-routes.md) |
| UI page contracts (5 pages) | [`15`](./15-ui-contracts.md) |
| Test harness + fixtures + scenarios | [`16`](./16-test-harness.md) |
| Auth → run → cancel walkthrough | [`17`](./17-end-to-end-walkthrough.md) |

## Tech choices

- **Python 3.12 + FastAPI + Pydantic v2 + asyncio** — the pseudocode language. The real codebase is Hono/Cloudflare Workers; this pack is a spec, not a port.
- **Postgres 15+** — single source of truth for everything except ephemeral chat state.
- **Redis** — token-bucket rate limits for API keys; optionally the run queue if Postgres `SKIP LOCKED` becomes contended.
- **Object storage** — R2/S3/GCS for artifacts.
- **pgvector** (or external) — embeddings for memory recall.
- **Better Auth** — the real auth system; in this pseudocode it's an HTTP sidecar the `require_auth` dependency calls.
