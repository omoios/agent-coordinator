# Background Agent Platform — FastAPI Pseudocode Pack

A complete FastAPI-style pseudocode specification of a **multi-tenant background coding-agent platform**: GitHub-connected, sandbox-isolated, durable-by-construction, and testable end-to-end with auth.

**Source of truth:** [`../background-agent-design-chatgpt.md`](../background-agent-design-chatgpt.md) (23.5k-line design handoff).
**Plan + conventions:** [`./_PLAN.md`](./_PLAN.md).

This pack is a **spec**, not a port — the real codebase is Hono on Cloudflare Workers. The pseudocode here is FastAPI/Pydantic v2 so you can read it as Python and test the contracts directly.

---

## Read order

1. [`00-architecture.md`](./00-architecture.md) — one-page system map + the six tenant-isolation layers + the durable-cue concept.
2. [`01-glossary.md`](./01-glossary.md) — terms you'll meet, with the file that owns each.
3. [`17-end-to-end-walkthrough.md`](./17-end-to-end-walkthrough.md) — the signup → API key → run → stream → cancel happy path, narrated with file/section pointers at every step.
4. Dive into any slice from the file map below.

## File map

### Integration (the spine — read first)

| File | Owns |
|---|---|
| [`00-architecture.md`](./00-architecture.md) | system map, control/data plane, tenant isolation, storage split |
| [`01-glossary.md`](./01-glossary.md) | terms + cross-reference table |
| [`17-end-to-end-walkthrough.md`](./17-end-to-end-walkthrough.md) | auth → run → cancel walkthrough |
| [`_PLAN.md`](./_PLAN.md) | plan, conventions, generation strategy |

### Contracts & data

| File | Owns |
|---|---|
| [`02-data-models.md`](./02-data-models.md) | all Pydantic v2 models + SQL DDL (Postgres + SQLite split) |
| [`03-run-contract.md`](./03-run-contract.md) | signed `AgentRunContract` + bootstrap endpoint + revocation cascade |

### Identity & access

| File | Owns |
|---|---|
| [`04-auth-and-api-keys.md`](./04-auth-and-api-keys.md) | Better Auth bridge, session cookies, `ak_live_*` keys, `resolve_context` |
| [`05-github-integration.md`](./05-github-integration.md) | OAuth login, App install, `ghs_*` installation tokens, webhook ingest |

### Resources

| File | Owns |
|---|---|
| [`06-secrets-service.md`](./06-secrets-service.md) | resolution, per-tenant AES-GCM, JIT decrypt, redaction |
| [`07-environment-profiles.md`](./07-environment-profiles.md) | repo env profiles + Detective/Builder/Verifier setup agents |
| [`13-storage-layer.md`](./13-storage-layer.md) | virtual filesystem, policies/memories/skills, memory candidates |

### Execution

| File | Owns |
|---|---|
| [`08-agent-runtime.md`](./08-agent-runtime.md) | in-sandbox FastAPI app, tool loop, event bridge, hooks |
| [`09-sandbox-providers.md`](./09-sandbox-providers.md) | `SandboxProvider` port + Docker/Modal/Daytona/K8s adapters |
| [`10-durable-queues.md`](./10-durable-queues.md) | run queue, alarm watchdogs, ack-required events, FSM, cancellation cascade |
| [`11-event-stream.md`](./11-event-stream.md) | unified event schema, WS hub, SSE fan-out, webhook signer |
| [`12-evals.md`](./12-evals.md) | eval registry, grader loop, verdict injection, bindings |

### Surface

| File | Owns |
|---|---|
| [`14-api-routes.md`](./14-api-routes.md) | full v1 FastAPI router map (all endpoints) |
| [`15-ui-contracts.md`](./15-ui-contracts.md) | 5 product pages with TS-shape data contracts |
| [`16-test-harness.md`](./16-test-harness.md) | pytest layout, auth fixtures, mock providers, scenario library |

---

## The durable-cue concept (the spine of the whole pack)

> "Durable cues" = durable queues + the durable execution cues that make the control plane crash-safe without distributed locks.

Four patterns together make every run crash-safe:

```mermaid
flowchart LR
  W[Idempotency-Key<br/>on every write] --> Q[Run queue row<br/>SELECT FOR UPDATE SKIP LOCKED]
  Q --> A[Alarm row<br/>NOT a sleep loop]
  A --> O[Ack-required event outbox<br/>resent until ACKed]
  O --> C[Sequence cursor<br/>resume after crash]
```

- **Idempotency-Key** — every state-changing write replays to the same result. [`10`](./10-durable-queues.md) §3
- **Run queue** — `queued` runs claimed by exactly one dispatcher via `SKIP LOCKED`. [`10`](./10-durable-queues.md) §3
- **Alarm table** — `exec_timeout 5min`, `heartbeat_stale 1min`, `connecting_timeout 30s`, `inactivity 30min`. [`10`](./10-durable-queues.md) §3
- **Ack-required events** — `execution_complete | error | snapshot_ready | push_complete | push_error` carry `ackId`, resent until ACKed. [`10`](./10-durable-queues.md) §4, [`11`](./11-event-stream.md)
- **Sequence cursor** — per-run monotonic counter; `last_acked_seq` is the resume point. [`10`](./10-durable-queues.md) §4

---

## Testable with auth — the traceable path

The pack is laid out so you can trace one happy path through it. The walkthrough ([`17`](./17-end-to-end-walkthrough.md)) narrates it; here is the skeleton:

```
1. signup                       POST /v1/auth/signup                    → cookie      [04 §3]
2. install GitHub App           GET  /v1/auth/github/install            → install row [05 §3]
3. create API key               POST /v1/api-keys                       → ak_live_*   [04 §3, 14]
4. spawn run                    POST /v1/agent-runs   (Bearer ak_live_*) → 202 run_id  [14, 03 §3]
5. enqueue + dispatch           run_queue → dispatcher → provider                     [10 §3, 09]
6. sandbox bootstrap            GET  /internal/agent-runs/{id}/bootstrap              [03 §3]
                                 → SignedContract + ghs_* + model_proxy_*
7. clone + run + stream events  sandbox → GitHub + model proxy + WS                   [08, 05, 11]
8. SSE to browser               GET  /v1/agent-runs/{id}/events                       [11 §3, 14]
9. cancel                       POST /v1/agent-runs/{id}/cancel                       [10 §4, 14]
                                 → cascade: stop sandbox, revoke tokens, audit
```

Every bracketed pointer resolves to a section in this pack that shows the actual FastAPI pseudocode. The test harness in [`16`](./16-test-harness.md) exercises this exact path with `MockSandboxProvider` + scripted event scenarios.

## Conventions (every file follows these)

- **Python 3.12 + FastAPI + Pydantic v2 + asyncio.** SQL as DDL. UI snippets as TS-shape interfaces.
- **Every model carries `tenant_id`.** Every router depends on `current_actor` and `current_tenant`.
- **Auth precedence** (single dependency, `require_auth`): `x-api-key` → `Authorization: Bearer` → session cookie.
- **`resolve_context`** is the single org resolver. No second resolver anywhere.
- **Durable execution:** idempotency keys, ack-required events, sequence cursors, alarm-driven watchdogs. No `asyncio.sleep` poll loops.
- **No real secrets.** Pseudocode tokens only: `ak_live_*`, `ghs_*`, `run_*`, `model_proxy_*`.
- **Cross-links** are relative (`./02-data-models.md`).

## How the pack was generated

Per the `workflowz` pattern: a single shared-contracts file (`local://shared-contracts.md`), then 15 parallel `smol`-tier generators — one per slice — each reading the contracts + a line range of the source design doc + the conventions, and writing its file with all 7 mandatory sections. The 4 integration files were written after, against the 15 generated files. Spot-checks confirmed quality: real Pydantic v2 types, SQL DDL with indexes, extends-not-redefines the shared contracts.
