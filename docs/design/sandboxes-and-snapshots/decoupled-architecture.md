# Decoupled Data Plane — Architecture

> **Status:** Proposed design (authored 2026-06-05). Builds on `./target-architecture.md`
> and the as-built review in `../agent-architecture-review/`. Reconciles the two existing
> starter artifacts (`src/lib/sandbox-provider.ts`, `src/contracts/agent-run-contract.ts`)
> which currently disagree with each other and with `target-architecture.md`.
> Companion docs: `./provider-landscape.md`, `./failure-modes.md`, `./testability.md`,
> `./implementation-plan.md`.

## 1. Problem in one paragraph

The bridge — the thing that holds the live connection, streams events, and pushes git —
runs **inside the ephemeral sandbox** (`Modal.Sandbox.create("python","-m","sandbox_runtime.entrypoint")`,
`packages/modal-infra/src/sandbox/manager.py:429-434`). So the connection is only as durable
as the sandbox, and the sandbox is capped (Modal 24h; configured 2h at `manager.py:52`),
crash-prone (5-restart budget then the whole sandbox exits, `entrypoint.py:931-985`), and has
no external monitor. The only permanent-ish actor — the `SessionDO` — hibernates, and its
watchdog windows are misaligned with the bridge's reconnect backoff (30s vs ~62s). Net:
"connections drop all the time" and "nothing knows the status of the system at all times."
Per-event data lives only in DO SQLite and reaches Postgres ("the mobile database") only via
a best-effort terminal flush, so abnormal deaths lose runs.

The fix is structural, not a patch: **make one part permanent and turn the rest into
interfaces.**

## 2. Three planes, each behind an interface

```
            ┌──────────────────────── Control Plane (PERMANENT, client-facing) ────────────────────────┐
 Browser ⇄  │  CF Worker + SessionDO: auth, tenant routing (org:session DO-id), client WS hub,          │
 Mobile  ⇄  │  durable event-sink WRITER (Postgres). NEVER holds the only copy of run state.             │
            └───────────────────────────────────────────┬──────────────────────────────────────────────┘
                                                         │  internal, authenticated
            ┌────────────────────────── Agent Controller (PERMANENT, sandbox-facing) ───────────────────┐
            │  Owns: provider selection · sandbox lifecycle (13-state) · REATTACH to running sandboxes · │
            │  heartbeat monitor · orphan cleanup · the EXTRACTED bridge logic (CodingAgent HTTP client + │
            │  SSE parse + event format + git push) · ingestion-time event writes.                        │
            │  Implements `AgentController`; WHERE it runs is a topology choice (§6), not a rewrite.       │
            └───────────────┬───────────────────────────────────────────────┬──────────────────────────┘
                            │ SandboxProvider (create/restore/snapshot/…)     │ CodingAgent (prompt/stream/…)
            ┌───────────────┴───────────────┐                 ┌───────────────┴──────────────────────────┐
            │  Provider adapters:            │                 │  Sandbox (EPHEMERAL, THIN):                │
            │  Modal · Daytona · e2b · Fly · │  ── tunnel ──▶  │  just a CodingAgent host (OpenCode :4096). │
            │  local-docker · k8s · Fake     │                 │  No bridge, no reconnection, no streaming. │
            └────────────────────────────────┘                │  Death is survivable: reattach or respawn  │
                                                               │  + restore from snapshot.                  │
                                                               └────────────────────────────────────────────┘
```

The single most important inversion: **the bridge moves from inside the sandbox to inside
the permanent controller.** The sandbox stops being the holder of the durable connection. A
sandbox dying becomes an expected, recoverable event instead of a session-ending failure.

### Connectivity direction & the snapshot/hibernation invariants

Two verified platform facts (see `./provider-mechanics-and-selection.md`, adversarially
researched) constrain HOW the connection is held — the diagram above shows the **T2 dial-out**
model; T1 differs:

- **Every snapshot/pause/resume drops the live WS** on every provider (Modal/e2b/Blaxel
  verified). A reconnect + event-buffer + ack-resend loop is therefore **mandatory wherever the
  connection lives** — it is the portable invariant, not removable cruft. "Thin the sandbox"
  (W4) RELOCATES the heavy logic; it must NOT delete this reconnect loop.
- **CF Durable Objects hibernate only INBOUND (server-accepted) WebSockets; an outbound
  `new WebSocket()` from a DO cannot hibernate and pins the DO in memory** (workerd #4864). The
  current design — **sandbox dials IN, the DO is the server** — is the hibernatable one.

Resolution by topology:
- **T1 (DO controller):** keep **sandbox-dials-IN**. A *thin* sandbox connector retains the
  dial-in + reconnect/ack loop; what extracts to the controller is the heavy/fragile logic
  (ingestion-time durability, lifecycle/heartbeat, and reattach-for-STATUS via provider HTTP
  APIs like `Sandbox.from_id` — NOT a held outbound WS). Hibernation is preserved.
- **T2 (always-on controller):** the controller MAY dial **OUT** to the sandbox tunnel and
  drive the CodingAgent directly, fully thinning the sandbox. This is the "bridge-as-a-service /
  run Python anywhere" model; T2 does not hibernate, so the outbound-WS limit does not bite.

This **largely answers the S0 gate**: never run a controller that dials *out* from a
hibernatable DO. The choice is "thin dial-in connector (T1)" vs "dial-out always-on controller
(T2)", not an open unknown.

## 3. Interface 1 — `SandboxProvider` (reconciled)

Merges the two stubs. `src/lib/sandbox-provider.ts` had the command/lifecycle surface but
**no `snapshot`/`restore`** (re-baking the snapshot gap); `target-architecture.md` had
snapshot/restore but a divergent shape. Reconciled (decisions R2–R5 in the brief):

```ts
// src/lib/sandbox/provider.ts  (target home; supersedes src/lib/sandbox-provider.ts)
import type { AgentRunContract } from "../../contracts/agent-run-contract";

/** 13-state lifecycle (sandbox-lifecycle.md + the snapshot phase). Canonical; a shim maps
 *  the DO's 8 operational states. */
export type SandboxState =
  | "queued" | "allocating" | "booting" | "bootstrapping" | "running"
  | "snapshotting" | "awaiting_approval" | "cancelling"
  | "completed" | "failed" | "timed_out" | "cleanup_pending" | "destroyed";

export type SnapshotReason = "inactivity" | "pre_timeout" | "execution_complete" | "manual";

/** Provider-OPAQUE snapshot reference. `ref` is a Modal Image id OR a Daytona snapshot id
 *  OR an e2b paused-sandbox id OR a Fly Sprite id — the controller never interprets it. */
export interface SnapshotRef {
  provider: string;
  ref: string;
  runId: string;
  takenAt: number;
  reason: SnapshotReason;
}

export interface SandboxHandle {
  provider: string;            // adapter name; never assume "modal"
  sandboxId: string;           // control-plane id
  providerObjectId: string;    // provider-opaque (Modal object_id, Daytona/e2b id, Fly machine id)
  tunnelUrl?: string;          // where the controller reaches the CodingAgent (e.g. OpenCode)
  codeServerUrl?: string;
  ttydUrl?: string;
}

/** Non-contract runtime bits the create/restore call needs. Secrets ride the provider env
 *  path (P1) or the gateway (later) — NEVER the contract. */
export interface CreateOpts {
  sandboxAuthToken: string;
  cloneToken?: string;
  userEnvVars?: Readonly<Record<string, string>>;
  timeoutSeconds: number;
  codeServerEnabled?: boolean;
  settings?: Readonly<Record<string, unknown>>;
  repoImageId?: string;
  snapshotRef?: SnapshotRef;   // present ⇒ restore-to-resume path
}

export interface SandboxStatus {
  state: SandboxState;
  lastHeartbeatAt: number | null;
  detail?: string;
}

export interface SandboxProvider {
  readonly name: string;
  create(contract: AgentRunContract, opts: CreateOpts): Promise<SandboxHandle>;
  restore(contract: AgentRunContract, snapshot: SnapshotRef, opts: CreateOpts): Promise<SandboxHandle>;
  snapshot(handle: SandboxHandle, reason: SnapshotReason): Promise<SnapshotRef>;
  /** Reattach to an ALREADY-RUNNING sandbox after a controller restart (Modal `from_id`,
   *  e2b auto-resume, Daytona reconnect, Fly by machine id). Returns null if gone. */
  reattach(handle: SandboxHandle): Promise<SandboxHandle | null>;
  stop(handle: SandboxHandle): Promise<void>;     // graceful; cleanup revokes creds (§7)
  destroy(handle: SandboxHandle): Promise<void>;  // hard teardown
  getStatus(handle: SandboxHandle): Promise<SandboxStatus>;
}
```

`reattach` is **new** versus both stubs and is the linchpin of durability: it is what lets a
permanent controller survive its own restart without killing live sandboxes. Provider support
is confirmed (see `./provider-landscape.md`).

Command delivery stays separate from lifecycle (commands flow over the WS hub today). Keep the
stub's envelope for the command-channel guarantees:

```ts
export type SandboxCommand =
  | { type: "start" } | { type: "cancel"; reason?: string }
  | { type: "approve"; approvalId: string } | { type: "reject"; approvalId: string; reason?: string }
  | { type: "run_command"; command: string } | { type: "open_pr"; draft: boolean }
  | { type: "request_changes"; notes: string };

export interface CommandEnvelope {
  sequence: number;        // monotonic per run — ordering guaranteed, not best-effort
  idempotencyKey: string;  // exactly-once
  command: SandboxCommand;
}
```

## 4. Interface 2 — `CodingAgent` (new; "abstract any coding agent")

OpenCode is one implementation. The user runs claude/codex/crush/opencode/omp locally and
wants none of them hardwired. The bridge's OpenCode-specific logic (SSE parsing
`bridge.py:1092-1135`, prompt body `:1028-1090`, part→event mapping `:960-1026`, session
create/load/save `:876-2010`) becomes one adapter behind:

```ts
// src/lib/agent/coding-agent.ts (new)
export interface AgentEvent {
  kind: "token" | "reasoning" | "tool_call" | "tool_result" | "step_finish"
      | "execution_complete" | "error";
  messageId: string;
  seq: number;                         // monotonic per message
  payload: Readonly<Record<string, unknown>>;
}

export interface CodingAgent {
  readonly name: string;               // "opencode" | "claude-code" | …; never a default provider
  startSession(handle: SandboxHandle): Promise<{ agentSessionId: string }>;
  /** Drive a prompt and stream normalized events. `model` is "provider/id"; provider is
   *  derived as model.split("/")[0], bare → "unknown" (provider-neutrality). */
  prompt(input: { content: string; model: string | null; messageId: string }): AsyncIterable<AgentEvent>;
  stop(reason: string): Promise<void>;
  status(): Promise<{ healthy: boolean; detail?: string }>;
}
```

The controller depends on `CodingAgent`, not on OpenCode. The sandbox just needs to expose
*some* agent over the tunnel; swapping agents is an adapter, not a rewrite.

## 5. Interface 3 — `AgentController` (the permanent service)

```ts
// src/lib/controller/agent-controller.ts (new)
import type { AgentRunContract } from "../../contracts/agent-run-contract";
import type { SandboxHandle, SnapshotReason } from "../sandbox/provider";

export interface AgentController {
  /** Provider-select → create|restore → bind a CodingAgent → begin heartbeat + event pump. */
  startRun(contract: AgentRunContract): Promise<{ runId: string; handle: SandboxHandle }>;
  prompt(runId: string, content: string, model: string | null): Promise<{ messageId: string }>;
  cancel(runId: string, reason: string): Promise<void>;
  snapshot(runId: string, reason: SnapshotReason): Promise<void>;
  /** Proactively re-mint a still-live run's short-lived creds (run token, LiteLLM virtual
   *  key, GitHub token) BEFORE expiry — prevents mid-run credential death (FM14). Distinct
   *  from cleanup-revoke, which is terminal. */
  refreshCredentials(runId: string): Promise<void>;
  /** Heartbeat-loss protocol: degrade → reconnect window → getStatus → reattach|respawn|cancel. */
  onHeartbeatLost(runId: string): Promise<void>;
  /** Recover after the CONTROLLER restarts: reattach to live sandboxes + resume pumps from the
   *  last persisted seq. Under T1 (per-session DO) this is per-session reattach-on-connect; a
   *  GLOBAL sweep of all non-terminal runs requires the out-of-band run registry (§8.5). */
  recoverOrphans(): Promise<void>;
}
```

Responsibilities (from `agent-controller.md`): consume run requests, choose provider, start
sandbox, monitor heartbeat, stream events, cancel, **clean up orphans**, update run state,
collect artifacts. This is the "permanent service" the user asked for and the thing that
"knows the status of the system at all times."

## 6. Where the controller runs — topology options (DECISION FOR THE USER)

These have materially different tradeoffs; presenting rather than unilaterally choosing.

| | **T1: CF-native (hardened DO)** | **T2: Always-on service (Railway/container)** | **T3: Hybrid** |
|---|---|---|---|
| Controller host | DO logic, hardened | Node/TS or Python service, always-on | CF edge + thin always-on "connection keeper" |
| New infra | none | Railway/Fly/container + deploy | one small service |
| Tenant isolation | free (DO-id `org:session`) | must re-implement | CF keeps it; service is stateless-per-call |
| Long-lived sandbox link | sandbox dials IN (hibernatable); thin in-sandbox connector | controller dials OUT (always-on, unbounded) | dials out from the keeper |
| Python agent SDKs | no (Workers) | yes | yes (in keeper) |
| Direct Postgres | via Hyperdrive | native pooled | native in keeper |
| Risk | low (reuse stack) | medium (new platform, re-auth) | medium |
| Hibernation | preserved (inbound WS, verified) | n/a (always-on) | preserved at edge |

**Recommendation to defend:** build `AgentController` as an **interface now and ship the T1
implementation first** (lowest risk, reuses isolation, no platform decision blocks progress).
Because the controller is an interface, moving the impl to T2 later is an adapter swap, not a
rewrite — which is exactly the interchangeability requirement. Railway/Fly become a deploy
target for the *same* controller, chosen when CF runtime limits (long-lived outbound sockets,
**Decision (mostly settled by `./provider-mechanics-and-selection.md`):** a hibernatable DO
must NOT hold an outbound WS to the sandbox, so T1 keeps sandbox-dials-IN with a thin connector
and extracts only the heavy logic; choose T2 if you want the sandbox fully thin (controller
dials out). Spike S0 just confirms the inbound-hibernation finding in our exact wrangler version
and picks T1-thin-connector vs T2 before C1/W1 commit.

## 7. Lifecycle, heartbeat, cleanup (formalized)

- **13-state machine** (§3) replaces the 8 operational DO states (`session-do.ts:108`); a
  compat shim maps persisted values. `snapshotting` (used at `:843` but previously absent from
  the union) is the transient phase `running → snapshotting → running`.
- **Heartbeat-loss protocol** (`sandbox-lifecycle.md:22-32`): heartbeat lost → mark
  `degraded` → wait a *configurable* reconnect window that is **≥ the provider/agent reconnect
  ceiling** (today 30s < 62s causes the race, failure mode #4) → `getStatus`/`reattach` →
  cancel only if truly dead. The controller, not the sandbox, owns this loop.
- **Cleanup revokes** on every terminal transition (today `stopSandbox` only flips status,
  `session-do.ts:1685-1690`): revoke sandbox auth token, run token, LiteLLM virtual key,
  GitHub token; `destroy` provider runtime; apply snapshot retention; `cleanup_pending →
  destroyed`. The dead `POST /sandbox/{id}/error` reporter (`entrypoint.py:1072-1077`, no
  route exists) is replaced by controller-owned status — the sandbox no longer needs to phone
  home.
- **Credential lifetime (FM14):** the controller calls `refreshCredentials(runId)` to re-mint
  the run token / LiteLLM virtual key / GitHub token before expiry, so a long run does not die
  on a mid-run credential expiry (distinct from terminal cleanup-revoke).
- **Circuit breaker (FM15):** the controller's spawn/respawn loop uses a breaker that
  **half-opens** after a cooldown and probes, so a provider outage that trips it self-heals
  instead of latching open.
- **Clock skew (FM8):** the surviving Modal HMAC callbacks (image build, env validation) keep
  the ±5-min token window; drift is handled operationally (NTP + drift alerting), not by the
  redesign — tracked as ops-only.

## 8. Event durability — the "controlled path into the mobile database"

Today: events live only in DO SQLite (`session-do.ts:740-758`); PG gets a best-effort
terminal snapshot (`:1293-1362`). Target:

1. The controller writes each event to Postgres **on ingestion** (append-only
   `agent_run_events`), not only at terminal flush. PG is the source of truth from event #1.
2. DO SQLite (or an in-controller buffer) becomes a low-latency relay cache for client
   broadcast, not the system of record.
3. Exactly-once + ordering: each `agent_run_events` row is written **append-on-arrival**,
   idempotent via `ON CONFLICT (run_id, seq) DO NOTHING` — which requires a **UNIQUE index on
   `(run_id, seq)`** (today it is a NON-unique index, `src/db/pg/schema.ts:106`; the migration
   must add the unique index + backfill/dedup rows from the current best-effort flush). Order is
   reconstructed at READ time (`ORDER BY seq`); gaps are tolerated and never block the write —
   no in-memory contiguity gate (that would head-of-line-block, FM9). `seq` is the
   per-`AgentEvent` monotonic counter; it supersedes the best-effort dedup-key ACK
   (`eventType:messageId`).
4. On controller restart, recovery reattaches and resumes the pump from the last persisted
   `seq`. Because PG is written on arrival, no in-flight event is lost on a clean reattach.
5. **Orphan recovery needs an out-of-band registry under T1.** A per-session DO only knows its
   own run, so `recoverOrphans()` cannot globally sweep abandoned runs from inside one DO. A
   small **run registry + sweeper** (a CF cron/queue enumerating non-terminal `agent_runs` and
   nudging their DOs to reattach, or the T2 service holding the global view) delivers "always
   knows status" for idle/abandoned runs (FM7). Without it, T1 degrades to per-session
   reattach-on-next-connect, and the "no loss across controller restart" guarantee is scoped to
   the registry+sweeper (or T2/T3).

This is what makes ingestion into the mobile DB "so controlled we won't have problems."

## 9. The contract (extend the existing Zod schema — do not fork)

`src/contracts/agent-run-contract.ts` (Zod) is the single source of truth (brief R1). Extend,
don't replace: add `policy.agentMode: "read_only"|"draft_pr"|"open_pr"`,
`policy.allowNetwork: boolean`, `callbacks.eventsWs?`, `callbacks.contractFetchUrl?`, and an
**egress/provider-capability** field (e.g. `environment.egress: "open" | "control-plane-only"`)
so the spawn path can reject a provider/account-tier that cannot reach the control plane BEFORE
booting a doomed sandbox — Daytona tiers 1-2 cannot hold an outbound WS to a CF anycast endpoint
(`./provider-mechanics-and-selection.md` §4). Keep
gateway-only model access (no provider key in the contract); `parseRunContract` already
enforces `defaultRoute ∈ allowedRoutes`. Provider derivation everywhere:
`provider = route.split("/")[0]`, bare → `"unknown"`. Delivery stays phased: inline (now) →
signed reference `{runId, contractFetchUrl, runToken}` (later).

## 10. Separate JS package (optional, recommended boundary)

The controller + provider adapters + CodingAgent adapters form a cohesive unit with no CF
dependency in their core. Packaging them as `packages/agent-controller` (TS) gives:
- a clean interface boundary (imports are the contract, not CF globals),
- testability in plain Node (the `FakeProvider`/`FakeCodingAgent` suites in `./testability.md`),
- a path to run the SAME code under T1 (imported by the Worker/DO) or T2 (its own service).
This honors "build it as a JS package" without committing to the platform.

## 11. What stays as-is (do not rebuild)
- Modal `snapshot_filesystem`/`restore_from_snapshot`/`take_snapshot` — wrapped by the Modal
  adapter, not changed.
- The outbound-connect WS hub + ackable critical-event resend (kept; upgraded with seq #s).
- Per-tenant AES-GCM secret crypto + tenant-key-vs-shared-fallback precedence (`manager.py`).
- DO-id tenant isolation (`org:session`).
- The repo-image-build cron's `repo_image_id` role (distinct from fs snapshots).
```
