# Decoupled Data Plane — Implementation Plan (parallelizable)

> **Status:** Proposed plan (authored 2026-06-05). Execution decomposition for
> `./decoupled-architecture.md`. Optimized for **maximum parallel subagent execution with
> zero hand-resolution at merge** (the standing merge rule): each parallel task owns either a
> brand-new module OR a single existing non-red file with exactly one writer in its batch;
> shared hotspots (`src/do/session-do.ts`, `src/index.ts`, schema + migrations) are
> **orchestrator-only**, wired serially in the M*/W* steps after each parallel batch lands.

## Merge-safety model (READ FIRST)

- **Green files (parallel-safe):** a brand-new module a task creates and owns, OR a single
  existing **non-red** file with exactly one writer in the batch (e.g. F1 adds a deprecation
  note to `src/lib/sandbox-provider.ts`; F2 extends `src/contracts/agent-run-contract.ts`).
  No two tasks in a group touch the same file.
- **Red files (orchestrator-serial):** `src/do/session-do.ts` (the single most contended file,
  large-on-purpose single actor), `src/index.ts` (~2700-line Hono entry), `src/db/pg/schema.ts`
  + `drizzle-pg/*` migrations (claim the next number in `.sisyphus/notepads/migration-registry.md`),
  `packages/sandbox-runtime/.../entrypoint.py` + `bridge.py`, `packages/modal-infra/.../manager.py`.
  These are wired by the orchestrator in serial wiring steps (W*), never by parallel tasks.
- A task NEVER edits a red file. If a task needs a red-file change, it states the required
  edit in its output and the orchestrator applies it during the matching W step.

## Dependency DAG (groups run top-to-bottom; tasks within a group run in parallel)

```
S0 Spike / decision-gate (orchestrator; BEFORE any build)
   Verify a CF DO holds a stable OUTBOUND WS across hibernation (FM5) → selects T1 vs T2/T3.
        │
G0 Foundation interfaces (all green, fully parallel)
   F1 provider.ts   F2 contract ext   F3 coding-agent.ts   F4 controller.ts
        │
G1 Adapters + registry + fakes (green, parallel; depend on G0)
   A1 modal-provider  A2 daytona-provider  A3 fake-provider  A4 opencode-agent
   A5 fake-coding-agent  A6 registry        (A1,A2,A3,A6 ← F1 ; A4,A5 ← F3)
        │
M0 Schema migration (orchestrator-serial, RED; BEFORE G2 — the sink + durability tests need it)
   UNIQUE index agent_run_events(run_id, seq) + backfill/dedup · snapshot-ledger + lifecycle
   columns · drop default('modal') on agent_runs.sandbox_provider
        │
G2 Controller impl + event sink (green core; depends on G0+G1+M0)
   C1 controller-impl   C2 event-sink-writer (PG ingestion-time)
        │
G3 Contract + fault tests (green; depend on G0/G1/G2)
   T1 provider-conformance  T2 coding-agent-conformance  T3 fault-injection
        │
W  Orchestrator-serial wiring (red files; AFTER G0–G3, one at a time)
   W1 session-do→controller   W2 index routes   W4 thin-the-sandbox(Python)
```

## S0 — Hibernation spike / topology decision gate (orchestrator; before any build)

The hibernation question is **largely answered** by `decoupled-architecture.md §2`
(Connectivity invariants) / `provider-mechanics-and-selection.md`: CF DOs hibernate INBOUND
(sandbox-dials-in) WS but NOT an outbound `new WebSocket()` from the DO. So S0 is no longer an
open unknown — it (a) confirms the inbound-hibernation behavior in our exact wrangler/workerd
version, and (b) picks the topology: **T1** = keep sandbox-dials-IN with a thin in-sandbox
connector; the controller extracts only the heavy logic and NEVER dials out from the DO. **T2**
= always-on controller dials OUT and fully thins the sandbox. Do NOT wire C1/W1 to a DO that
dials out. Done-criteria: recorded confirmation + chosen topology in the decision registry.

## G0 — Foundation interfaces (parallel; 4 tasks)

| Task | Owns (green) | Depends | Done-criteria |
|---|---|---|---|
| **F1** | `src/lib/sandbox/provider.ts` (reconciled `SandboxProvider`, `SandboxHandle`, `SnapshotRef`, `SnapshotReason`, `CreateOpts`, `SandboxStatus`, 13-state `SandboxState` incl. `snapshotting`, `SandboxCommand`, `CommandEnvelope`) | — | Compiles; exports match `decoupled-architecture.md §3`; `reattach` present, `sendCommand` ABSENT (commands go over the WS hub); no `any`; provider field is `string` (never defaults to "modal"). Add a deprecation note on `src/lib/sandbox-provider.ts` pointing here. |
| **F2** | extend `src/contracts/agent-run-contract.ts` (add `policy.agentMode`, `policy.allowNetwork`, `callbacks.eventsWs?`, `callbacks.contractFetchUrl?`, and an `environment.egress: "open" \| "control-plane-only"` capability field) | — | `parseRunContract` still enforces `defaultRoute ∈ allowedRoutes`; new fields validated; the spawn path can reject a provider/tier that cannot reach the control plane (Daytona tiers 1-2); existing tests still pass; no provider/model default introduced. |
| **F3** | `src/lib/agent/coding-agent.ts` (`CodingAgent`, `AgentEvent`) | — | Compiles; `prompt` returns `AsyncIterable<AgentEvent>`; `AgentEvent.seq` monotonic-per-message documented; provider derived `model.split("/")[0]`. |
| **F4** | `src/lib/controller/agent-controller.ts` (`AgentController` interface) | — | Compiles; methods match `decoupled-architecture.md §5`; imports the F1/F3 types via `import type`. |

## G1 — Adapters, registry, fakes (parallel; 6 tasks; depend on G0)

| Task | Owns (green) | Depends | Done-criteria |
|---|---|---|---|
| **A1** | `src/lib/sandbox/modal-provider.ts` | F1 | Implements `SandboxProvider`; **absorbs all Modal vocabulary** (snake_case payload from `session-do.ts:2352-…`, `generateModalToken`, `modalEndpointUrl`, the create/restore/snapshot/stop HTTP calls). Uses the canonical `src/lib/modal-auth.ts` generator (delete the inline dupes during W1). `reattach` via `Sandbox.from_id`. NO Modal types leak past this file. |
| **A2** | `src/lib/sandbox/daytona-provider.ts` | F1 | Compiles against the interface (real if `@daytona/sdk` is justified, else a typed stub that throws `not_configured`); proves the seam with a second provider; GPU via `daytona-gpu` snapshot. **Egress caveat (`provider-mechanics-and-selection.md §4`): Daytona tiers 1-2 cannot hold an outbound WS to a CF anycast endpoint (CIDR-only allowlist) — the adapter advertises `egress: "control-plane-only"` so the spawn gate rejects it; viable only on tiers 3-4.** |
| **A3** | `src/lib/sandbox/fake-provider.ts` | F1 | In-memory provider: deterministic state transitions, snapshot→ref→restore round-trip, reattach. Powers unit tests with NO network. |
| **A4** | `src/lib/agent/opencode-agent.ts` | F3 | Ports the OpenCode SSE/prompt/part-mapping logic (from `bridge.py:960-1135,1028-1090`) into a TS `CodingAgent` driving OpenCode over the tunnel via HTTP. |
| **A5** | `src/lib/agent/fake-coding-agent.ts` | F3 | Scripted event stream for controller tests; no OpenCode. |
| **A6** | `src/lib/sandbox/registry.ts` (`selectProvider(env, contract)`) | F1 | Default from `env.SANDBOX_PROVIDER`; per-run override `contract.metadata.provider`; **throws** if unset (no hardcoded default). |

## M0 — Schema migration (orchestrator-serial, RED; before G2)

Runs before G2 because C2 (event sink) and the T3 / durability tests depend on it. Touches
`src/db/pg/schema.ts` + a new `drizzle-pg/00NN_*` (claim the number in the migration registry).
Changes:
- **UNIQUE index on `agent_run_events (run_id, seq)`** — today it is a NON-unique `index`
  (`src/db/pg/schema.ts:106`); `seq` already exists (`:97`). The migration adds the unique index
  AND first backfills/dedups any rows sharing a `(run_id, seq)` from the current best-effort
  terminal flush, else the unique build fails.
- **Snapshot-ledger + lifecycle columns** the sink/controller read (`SnapshotRef` fields, the
  13-state lifecycle).
- **Drop `default('modal')` on `agent_runs.sandbox_provider`** (`src/db/pg/schema.ts:65`) — a
  provider-neutrality violation; set it explicitly from the resolved adapter name (or derive it).
Verify: fresh-DB suite (CI path) green; the test migrator's deferred-FK loop still replays.

## G2 — Controller impl + event sink (depends G0+G1)

| Task | Owns (green) | Depends | Done-criteria |
|---|---|---|---|
| **C1** | `src/lib/controller/controller-impl.ts` (T1 impl) | F1,F3,F4,A1,A3,A4,A5,A6 | Implements `AgentController`: provider-select→create|restore, bind CodingAgent, heartbeat-loss protocol (reconnect window ≥ provider reconnect ceiling), `reattach`/respawn, `recoverOrphans`. Unit-tested against FakeProvider + FakeCodingAgent. |
| **C2** | `src/lib/controller/event-sink.ts` (ingestion-time PG append) | F4, M0 | Pure writer: each `AgentEvent` → `agent_run_events` append-on-arrival, idempotent via `ON CONFLICT (run_id, seq) DO NOTHING` (needs the **M0** unique index); exposes `resumeFrom(seq)`; order reconstructed at read time (`ORDER BY seq`), gaps tolerated — no in-memory contiguity gate (FM9). |

## G3 — Contract + fault tests (depends G0–G2)

| Task | Owns (green) | Depends | Done-criteria |
|---|---|---|---|
| **T1** | `test/sandbox/provider-conformance.test.ts` | F1,A3 | One conformance suite run against FakeProvider (and Modal/Daytona behind an env flag): create→running, snapshot→restorable, restore→state marker, idempotent stop, 13-state transitions, opaque `SnapshotRef` (`ref`) round-trip. |
| **T2** | `test/agent/coding-agent-conformance.test.ts` | F3,A5 | FakeCodingAgent passes the prompt/stream/stop/status invariants; event `seq` monotonic. |
| **T3** | `test/controller/fault-injection.test.ts` | C1,C2 | The `./failure-modes.md` matrix as deterministic tests: drop WS, kill sandbox mid-prompt, stall SSE, expired/cross-provider snapshot, 4xx storm, heartbeat-window race, buffer overflow, double-spawn, controller-restart replay. |

## W — Orchestrator-serial wiring (red files; AFTER G0–G3, one at a time)

| Step | Red file(s) | Change | Verify |
|---|---|---|---|
| **W1** | `src/do/session-do.ts` | Route `doSpawn` through `registry.selectProvider().create/restore` + the controller; delete the 3 inlined `generateModalToken` dupes (use `modal-auth.ts`); add the 13-state shim; replace `stopSandbox` with cleanup-revokes. | full `npm test`; run-spawn FSM tests stay green |
| **W2** | `src/index.ts`, `routes/` | Add a controller status/error endpoint to replace the dead `POST /sandbox/:id/error`; wire run/event read endpoints to the ingestion sink. | route-auth + surface-contract tests |
| **W4** | `packages/sandbox-runtime/.../entrypoint.py`,`bridge.py`; `packages/modal-infra/.../manager.py` | Thin the sandbox. **Under T1 the sandbox KEEPS a thin dial-IN connector with the reconnect + event-buffer + ack-resend loop — load-bearing: the WS drops on EVERY snapshot (`provider-mechanics-and-selection.md §1`) and inbound-WS is what lets the DO hibernate.** What extracts is the heavy logic (durability, lifecycle, git-push orchestration). Remove the dead `_report_fatal_error` HTTP path. Under T2 the controller dials out and the sandbox is a pure CodingAgent host. Keep a compat mode until W1 is live. | `uv run pytest` both packages; ruff clean |

## Suggested batch calls (how the orchestrator fans out)

1. Spike S0 (orchestrator): hibernation gate → pick topology. Barrier.
2. Batch G0: 4 subagents (F1–F4). Barrier.
3. Batch G1: 6 subagents (A1–A6). Barrier.
4. M0 (orchestrator-serial): schema migration. Barrier (fresh-DB suite green).
5. Batch G2: 2 subagents (C1, C2). Barrier.
6. Batch G3: 3 subagents (T1–T3). Barrier.
7. Orchestrator does W1, W2, W4 serially, running the gate after each (node 22 via mise,
   `SHARP_IGNORE_GLOBAL_LIBVIPS=1`, `env -u DATABASE_URL`), then a `reviewer` pass over the union.

## Sequencing notes / coordination

- **Contention:** all W steps touch red files reserved for the orchestrator; G0–G3 never do.
  This is the zero-hand-resolution guarantee.
- **Order vs other plans:** the spawn-path region of `session-do.ts` is also touched by the
  multi-tenant/secrets plans (see `./README.md §6`). W1 must land after those, or rebase onto
  them; the adapter extraction (A1+W1) is the convergence point that *reduces* future contention.
- **Provider-neutrality gate:** every task's done-criteria includes "no hardcoded model/provider
  default; `provider = model.split('/')[0]`, bare → 'unknown'." A reviewer pass asserts it.
- **Don't ship stubs as features:** A2 (Daytona) may be a typed stub that throws
  `not_configured` — that is acceptable ONLY because it exists to prove the seam (T1 runs it
  behind a flag); it is not presented as a working second provider until wired.
