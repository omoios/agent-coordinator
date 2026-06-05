# Testability & Fault-Injection Strategy

> Status: Proposed design (authored 2026-06-05)

The decoupled data plane replaces hardwired Modal calls with an interface seam
(`SandboxProvider`, §2), a `CodingAgent` abstraction, and an event-ingestion path
that writes to Postgres inline rather than only on terminal flush. Every seam is a
test surface. This doc maps each failure mode from `failure-modes.md` to a
deterministic test, proposes shared conformance suites for adapters and coding
agents, and inventories existing coverage to protect against regression.

---

## Table of Contents

1. [Why the abstraction makes it testable](#1-why-the-abstraction-makes-it-testable)
2. [Provider contract tests](#2-provider-contract-tests)
3. [Fault-injection matrix](#3-fault-injection-matrix)
4. [CodingAgent contract tests](#4-codingagent-contract-tests)
5. [Event-durability tests](#5-event-durability-tests)
6. [What to keep](#6-what-to-keep)

---

## 1. Why the abstraction makes it testable

The provider-stub `SandboxProvider` (R2, `src/lib/sandbox-provider.ts:76-87`)
already defines `create`/`sendCommand`/`stop`/`destroy`/`getStatus`. The reconciled
interface (R2 — `failure-modes.md` §3) **adds `snapshot` and `restore`**, making
every lifecycle action — including snapshot/restore — a method call on a TS
interface.

This lets the suite replace the real provider with a test double at **three
seams**:

| Seam | What it controls | Bound in |
|---|---|---|
| **`SandboxProvider` on the controller** | Provider lifecycle. A `FakeProvider` in memory exercises every state transition, command envelope, and fault path without Modal, without Docker, without network. | `SandboxProvider.create(input)`, `.stop()`, `.destroy()`, `.getStatus()`, `.snapshot()`, `.restore()` |
| **Agent Controller → CodingAgent** | The controller drives OpenCode (or any coding agent) over an interface. A `FakeCodingAgent` returns canned SSE events, stalls, or disconnects, proving the controller's prompt/stream/stop loop — no OpenCode required. | `CodingAgent.startSession()`, `.prompt()`, `.stop()`, `.status()` |
| **DO ↔ controller event wire** | The bridge-out-of-sandbox path. The existing harness already drives raw WS frames against the real DO (`test/bridge-do-integration.test.ts`, `test/integration/do-bridge-events.test.ts`). The controller's event-ingester replaces the DO as the WS peer; the same frame-sending pattern remains. | WS upgrade at `session-do.ts` `?type=sandbox` |

**Consequence:** the controller's orchestration logic (start → resume-from-snapshot → prompt → stream → stop → snapshot-on-timeout → cleanup-revoke) is exercised in a sub-second test that never touches a real cloud provider. Integration tests for a specific provider (Modal, Daytona) confirm the adapter translation layer only; they do not re-test the lifecycle invariants.

---

## 2. Provider contract tests

One shared conformance suite (`test/sandbox/provider-conformance.test.ts`) runs
against every `SandboxProvider` adapter: `FakeProvider` first (fast, in CI), then
`ModalProvider`, `DaytonaProvider`, etc. as they land.

### Invariants (the minimum conformance surface)

| # | Invariant | Method under test | Assertion |
|---|---|---|---|
| C1 | **create → running** | `provider.create(contract, opts)` → `SandboxHandle` followed by `getStatus()` | state eventually `"running"` (within adapter-defined poll window). The handle has a non-empty `sandboxId` and `providerObjectId`. |
| C2 | **snapshot → restorable ref** | `provider.snapshot(handle, reason)` → `SnapshotRef` | `ref.provider === provider.name`; `ref.ref` is a non-empty, provider-opaque string (for e2b/Fly the ref is the sandbox/machine id, not an image id); `ref.takenAt` is within 5s of `Date.now()`; `ref.reason` matches the reason argument. |
| C3 | **restore → same state marker** | `provider.restore(contract, ref, opts)` → `SandboxHandle` | The new sandbox's environment contains `RESTORED_FROM_SNAPSHOT=true`. For Modal/Fly: the restored sandbox lists the same files as the original at snapshot time (checked via `sendCommand` `run_command` → `ls`). For FakeProvider: the in-memory store tracks a `restoredFrom` field equal to the snapshot ref. |
| C4 | **idempotent stop** | Two consecutive `provider.stop(handle)` calls | First call resolves without error. Second call resolves without error (no double-kill, no exception). `getStatus()` after either returns a terminal state (`"completed"`, `"failed"`, `"timed_out"`, or `"destroyed"`). |
| C5 | **status transitions follow the 13-state machine** | `provider.getStatus(handle)` at each lifecycle phase | Every state returned is a member of `SandboxState`. Allowed transitions include: `queued → allocating → booting → bootstrapping → running → cleanup_pending → destroyed`, with terminal sinks (`completed`, `failed`, `timed_out`). Legitimate cycles: `awaiting_approval → running` and `running → snapshotting → running`. The SandboxState DAG defines the allowed edges, not strict string monotonicity. |
| C6 | **opaque SnapshotRef round-trips** | `provider.snapshot()` → provider-opaque ref → `provider.restore()` → `provider.snapshot()` → second ref | The second `SnapshotRef.ref` is a different opaque string from the first (each snapshot produces a new provider-opaque id). Restoring from either ref works. This proves `SnapshotRef` is a first-class, self-describing reference, not a recycled id that aliases old state. |
| C7 | **destroy after stop is safe** | `provider.stop(h)` then `provider.destroy(h)` | `destroy()` resolves without error even though the provider resource is already stopped. `getStatus()` after destroy returns `"destroyed"` (or equivalent terminal state). |
| C8 | **command channel enforces ordering and dedup** | Send two commands with the same `idempotencyKey` and a third with a sequence number that creates a gap, all over the WS hub. | Both unique commands are delivered in sequence order (by ack). The duplicate command is silently dropped (idempotency key dedup). The command with a sequence gap is held without blocking and delivered once the gap fills or times out. |

### Test harness structure

```ts
// test/sandbox/provider-conformance.test.ts (shared driver)

export function runProviderConformanceSuite(
  label: string,
  factory: () => SandboxProvider,
  contract: AgentRunContract,
  opts: CreateOpts,
) {
  describe(`SandboxProvider conformance — ${label}`, () => {
    let provider: SandboxProvider;
    let handle: SandboxHandle;

    beforeAll(async () => {
      provider = factory();
      handle = await provider.create(contract, opts);
    });

    afterAll(async () => {
      await provider.stop(handle).catch(() => {});
      await provider.destroy(handle).catch(() => {});
    });

    // C1–C8 as above
  });
}
```

Each adapter's conformance test lives as a describe block within the shared driver:

```ts
// test/sandbox/provider-conformance.test.ts
import { FakeProvider } from "../../src/lib/sandbox/fake-provider";

export function runProviderConformanceSuite(…) { … }

describe("FakeProvider", () => {
  runProviderConformanceSuite("FakeProvider", () => new FakeProvider(), …);
});
```

When new adapters land (ModalProvider, DaytonaProvider), they add a describe
block in the same file.

### FakeProvider design

A `FakeProvider` lives in `src/lib/sandbox/fake-provider.ts` (NOT in test helper
dir — the controller impl imports it as its default test double). It stores
sandboxes in a `Map<string, SimulatedSandbox>`:

```
SimulatedSandbox {
  id: string;
  state: SandboxState;        // cycles through the happy-path DAG
  snapshots: SnapshotRef[];
  restoredFrom: SnapshotRef | null;
  commands: CommandEnvelope[];
  lastEnvelopeSeq: number;
}
```

A per-create `delayMs` option lets the test observe intermediate states
(listening to `"allocating"` → `"booting"`). A `failOnAction` option makes a
specific method throw deterministically (used for the fault-injection matrix §3).

---

## 3. Fault-injection matrix

Each row maps to a failure mode from `failure-modes.md`. The seam/mock column
names the double used and the specific trigger.

| Failure mode | Layer | Seam / mock | Test pattern | Assertion |
|---|---|---|---|---|
| **Drop WS mid-stream** (brief §2.5 — DO hibernation races WS ping/pong) | Integration | `SandboxProvider` replaced by `FakeProvider` that produces a live WS to the DO. After N frames, the FakeProvider's WS closes. | Open sandbox WS, stream 5 `{type:"token"}` events, then close WS. Controller must reconnect (FakeProvider second WS accept) and resume streaming. | All 5 token events delivered to client WS; reconnection timestamp logged; no duplicate or missing events at the client. |
| **Kill sandbox during prompt** (brief §2.1 — Modal timeout / 2.2 — bridge crash) | Unit | `FakeProvider` whose `getStatus()` returns `"failed"` after a `sendCommand()` call. Controller calls `prompt()` on `FakeCodingAgent`, which begins streaming, then the provider signals the sandbox is dead. | Controller's heartbeat monitor triggers `provider.getStatus()` → failed. Controller must abort the coding-agent prompt, snapshot, and initiate respawn/restore. | `CodingAgent.stop()` called; `provider.snapshot()` called before cleanup; controller transitions to `restore-or-create` flow; client receives `{type:"sandbox_died"}` error event. |
| **Stall SSE past `SSE_INACTIVITY_TIMEOUT`** (brief §2.5 — no keepalive from OC) | Unit | `FakeCodingAgent` whose `prompt()` starts streaming but then holds for 120s without sending events (past `SSE_INACTIVITY_TIMEOUT`). Controller wraps the SSE stream with a timeout. | Fire `prompt()`, let the fake OC stall. | Controller sends `{type:"tool_call_timeout", ...}` to the client, calls `CodingAgent.stop()`, and surfaces a timeout status on `getStatus()`. |
| **Expired snapshot on restore** | Unit | `FakeProvider.snapshot()` returns a `SnapshotRef` with `takenAt` older than 7 days. Controller's `restore-or-create` calls `isSnapshotValid(ref)`. | Controller selects restore path with an expired ref. | Controller falls back to `provider.create()`; logs a `snapshot.expired` warning; never calls `provider.restore()`. |
| **Cross-provider snapshot on restore** | Unit | Provider registry has two providers registered. Snapshot's `ref.provider` is `"daytona"` but current adapter is `"modal"`. | Controller attempts to restore a snapshot from a different provider. | Controller rejects the snapshot (`provider mismatch`), falls back to cold `provider.create()`. |
| **401/403/410 storms** (brief §2.6 — 4xx → bridge exits) | Integration | `FakeProvider` whose WS upgrade responds with 401 on the first attempt, then 200 on retry. Controller drives sandbox WS connection with exponential backoff. | Controller receives 401 on WS upgrade, backoffs, retries. | Controller does NOT terminate the run on 401; it retries up to N times (configurable). Only a terminal 401 after all retries triggers run failure. Retry count and timestamps are in the audit log. |
| **Heartbeat-window race** (brief §2.4 — 30s DO window > 62s bridge max backoff) | Unit | `FakeProvider` whose WS closes spontaneously. `CONNECTING_TIMEOUT_MS` is set to 5s (compressed), bridge backoff to max ~10s. Controller's watchdog fires. | Controller detects WS loss, arms reconnect timer, bridge reconnects after 7s (inside the compressed window). | Controller does NOT mark sandbox stale; reconnected WS resumes normal event flow. Audit shows a `reconnect` event but NO `sandbox.failed` or `stale` transition. |
| **Event-buffer overflow** (brief §2.7 — no external monitor / all-local buffer) | Unit | `FakeProvider` whose WS channel is dead (closed). Controller's buffer fills to `MAX_EVENT_BUFFER_SIZE` (configurable low, e.g. 5). | Bridge produces 20 events while WS is dead. Controller must evict non-critical events first. | Buffer never exceeds `MAX_EVENT_BUFFER_SIZE`. Non-critical events (`token`, `reasoning`) are evicted before critical events (`error`, `execution_complete`, `push_complete`). The oldest critical event is evicted only when all buffered events are critical. |
| **Double-spawn** (race: two concurrent `doSpawn` for the same session) | Integration | `FakeProvider` with an intentional 100ms delay in `create()`. Two controller calls to `create()` arrive before the first resolves. | Fire two `provider.create(contract, opts)` concurrently with the same `runId`. | The second `create()` rejects with a `SandboxAlreadyExistsError`. Only one sandbox handle is active. The DO's `sandbox_state` row tracks exactly one handle. |
| **Credential refresh before expiry** (FM14) | Unit | `FakeProvider` with a short credential TTL (configurable, e.g. 60s). Controller's credential-watchdog timer fires before the TTL elapses. | Run starts, watchdog fires at 45s. Controller proactively refreshes the still-live run's credentials. | Credentials are renewed before expiry; provider returns fresh credentials; WS stays connected. Audit log records `credential.refresh`; no `credential.expired` or reconnect event. |
| **Circuit breaker half-open recovery** (FM15) | Unit | `FakeProvider` whose `create()` fails 3 times consecutively (trips circuit breaker), then succeeds on the next attempt after cooldown. | Controller calls `provider.create()` → trips breaker → waits for cooldown → retries. | After the cooldown, the circuit breaker transitions to half-open; the probe (`create()`) succeeds; the breaker resets to closed. Subsequent `create()` calls succeed immediately. |


### Running the matrix

Every fault-injection row lives in `test/controller/fault-injection.test.ts`,
organized as describe-block sections:

```
lifecycle-faults   ← FakeProvider + FakeCodingAgent unit tests
provider-faults    ← FakeProvider integration tests with real DO
event-durability   ← PG ingestion, replay, and idempotency (§5)
buffer-overflow    ← Dead WS buffer eviction
```

**Scope notes (not in the automated suite):**
- **FM5** (CF DO hibernation outbound-WS survival) is a MANUAL platform spike —
  real wrangler/Miniflare or a deployed-DO test, not a FakeProvider test.
- **FM8** (HMAC clock-skew) is ops-only — NTP discipline for the surviving Modal
  callbacks; not exercised by the provider adapter tests.

---

## 4. CodingAgent contract tests

The `CodingAgent` abstraction (`startSession / prompt(stream) / stop / status`)
lets the controller drive any code agent behind one interface. A
`FakeCodingAgent` replaces OpenCode for controller-unit tests.

### `FakeCodingAgent` behavior

```
FakeCodingAgent {
  startSession():   returns ocSessionId, sets status → "ready"
  prompt(fn):       yields a configurable sequence of SSE-like events
                    (type: "token"|"reasoning"|"tool_call"|"tool_result"|"step_finish"|"execution_complete"|"error")
                    with configurable inter-event delay;
                    optionally stalls forever.
  stop():           interrupts prompt in-flight, sets status → "stopped"
  status():         returns { state, ocSessionId, lastActivityAt }
}
```

### Conformance invariants

| # | Invariant | Test | Assertion |
|---|---|---|---|
| K1 | `startSession` sets state to `"ready"` | call `startSession()` then `status()` | `status.state === "ready"` |
| K2 | `prompt` yields events in order | `prompt()` with 3 events → iterate | Events arrive in declared order, each one parseable as an `AgentEvent` |
| K3 | `prompt` respects stop | call `stop()` while prompt is mid-stream | `prompt()` iterator terminates cleanly (no exception); last yielded event before the stop point; `status()` returns `"stopped"` |
| K4 | Idempotent stop | two consecutive `stop()` calls | Both resolve; second is a no-op |
| K5 | Error propagation | `prompt()` with a `"throwAfter": 2` config: third event raises | Controller receives the error, calls `stop()`, logs failure, and initiates recovery |
| K6 | Stall detection | `FakeCodingAgent` with `stallMs: 150_000` | Controller's `SSE_TIMEOUT_MS` (configurable, e.g. 60s) fires before prompt returns. Controller cancels and drops to degraded mode. |

These invariants are driven by the same pattern as §2: a shared conformance
driver that every CodingAgent adapter must pass.

```ts
// test/agent/coding-agent-conformance.test.ts
export function runCodingAgentConformanceSuite(
  label: string,
  factory: () => CodingAgent,
) { … }
```

---

## 5. Event-durability tests

The controller writes events to Postgres on ingestion (not only at terminal
flush). These tests assert that the path into PG is reliable, ordered, and
survives restarts.

### 5.1 Ingestion-time PG writes (not just terminal flush)

| Test | What it proves | Mechanic |
|---|---|---|
| `streaming writes hit PG before terminal` | Start `FakeCodingAgent` prompt → produce 10 token events → `SELECT count(*) FROM agent_run_events WHERE run_id = …` returns 10 before `execution_complete`. | Use `withTestDb` from `test/helpers/auth.ts:42` to read the PG table directly in the test. Controller ingests via the real event-ingester module (not mocked). |
| `partial stream survives controller kill` | The controller's event buffer is flushed to PG every N events (configurable batch, e.g. 5). Kill the controller in-process (throw from the harness), then re-create it with the same `runId`. On startup, the controller reads the last sequence number from PG and resumes. | `FakeCodingAgent` yields 7 events. After receiving 5, the test simulates a controller crash (reject the `SandboxProvider` handle). Fresh controller instance reads existing events from PG, continues from seq 6. PG has exactly 5 events from the first incarnation. |

### 5.2 Exactly-once via sequence numbers + idempotency keys

The command channel already carries idempotency keys
(`src/do/session-do.ts:745-748`, `INSERT OR IGNORE` on `events_ack_id_uidx`).
The controller's event sink extends this to monotonic per-run sequence numbers.

| Test | What it proves | Mechanic |
|---|---|---|---|
| `same sequence number inserts only once` | Controller receives the same event (same `runId` + `seq`) twice. | The second `INSERT` hits the `ON CONFLICT DO NOTHING` on `(run_id, seq)` and is silently dropped. `SELECT count(*)` returns 1 for that seq. |
| `reordered delivery is handled via PG ORDER BY` | Controller receives event seq=8 before seq=7. | Controller writes each event to PG on arrival, append-only, idempotent via `ON CONFLICT (run_id, seq) DO NOTHING`. Order is reconstructed at read time with `ORDER BY seq`. Gaps are tolerated — no contiguity gate, no in-memory priority queue, no head-of-line blocking (per FM9). |
| `idempotency key dedup across restarts` | Controller receives event with `idempotencyKey: "exec_complete:msg-42"`. Before it ACKs, controller crashes. On restart, the event is replayed with the same key. | The ACK table (`pending_acks` or equivalent) shows the key was handled. The controller skips it on replay. `agent_run_events` has exactly one row for that key. |

### 5.3 Replay after simulated controller restart

| Test | What it proves | Mechanic |
|---|---|---|
| `replay from PG on cold start` | A run has 100 events in PG. A fresh controller instance for that `runId` reads the last-acked seq (`SELECT MAX(seq) FROM agent_run_events WHERE run_id = …`) and starts consuming from the event bus at seq+1. | `FakeCodingAgent` is told to produce events starting at `seq=31` (the resumed range). Controller calls `eventSink.resumeFrom(runId)` which returns seq=30, so no events are lost or duplicated. |
| `snapshot-and-restore keeps sequence continuity` | After `FakeProvider.snapshot()` + `FakeProvider.restore()`, output events continue from the same `runId` sequence namespace. | `agent_run_events` for `runId` has seq 1…40 before restore, 41…80 after. Total count = 80, seqs are contiguous. |

### Implementation sketch

The controller's event sink is itself testable:

```ts
// src/lib/controller/event-sink.ts
export class EventSink {
  // Append-event writer: idempotent via ON CONFLICT (run_id, seq) DO NOTHING
  async append(runId: string, event: AgentEvent, seq: number): Promise<void>;
  // Read from a given seq onward; returns events ordered by seq, tolerating gaps
  async resumeFrom(runId: string, seq: number): Promise<AgentEvent[]>;
}
```

The single sink replaces the old 3-file split (`EventStore` interface, pg variant,
memory variant). The Postgres schema (`src/db/agent-runs-schema.ts`) already has
`agent_run_events`. The test creates a Neon branch via `pg-global-setup.ts`,
migrates it, and runs the suite against it — exactly the pattern the existing
`agent-runs-schema.test.ts` uses.

---

## 6. What to keep

The following existing tests already cover parts of the decoupled plane. They are
cited here so the redesign does not regress or duplicate them.

### TypeScript suite (vitest, `test/`)

| File | Covers | Keep as |
|---|---|---|
| `test/integration/do-bridge-events.test.ts` | ackId persistence on critical events (`processAgentEvent` → `ackId`), push_complete → artifacts row, idempotent dedup (INSERT OR IGNORE on ack_id) | Integration contract test for the DO's event surface. After the controller replaces the DO as event-ingester, this pattern moves to `test/controller/fault-injection.test.ts` (event-durability section). |
| `test/bridge-do-integration.test.ts` | Real WS upgrade from bridge simulation, event broadcast, execution_complete lifecycle | Integration contract for the sandbox→DO WS wire. The controller will accept the same WS protocol; re-target or port. |
| `test/ws-streaming.test.ts` | Worker-level WS route (`/api/sessions/:id/ws`, `/api/events/ws`), auth via `?key=`, sandbox→client event broadcast over the public route surface | Keep as regression. The route signature does not change in the decoupled design. |
| `test/session-do-queue-watchdog.test.ts` | FIFO queue ordering, prompt dispatch on WS connect, watchdog alarm for execution timeout, connecting timeout detection, stale-heartbeat false-positive guard | Keep as-is (the DO retains the message queue for client-connect ordering). The controller will interoperate with it. |
| `test/session-do.test.ts` | Basic DO CRUD (messages), WS upgrade, validation | Keep as baseline. |
| `test/integration/do-spawn-auth-fsm.test.ts` | Auth token hash (sha256) is never readable back, sandbox FSM `pending→ready`, `connecting→failed` watchdog | Keep; the controller adopts the same FSM states. |
| `test/run-flush.test.ts` | `__flush_preview` action: run record builder mapping, terminal flush snapshots session to agent_runs + agent_run_events | The terminal flush becomes complementary to ingestion-time writes. The builder test remains valid. Keep; the controller adds incremental flush. |
| `test/agent-runs-schema.test.ts` | Drizzle schema for `agent_runs` and `agent_run_events`, `parseRunContract` validation | Keep as schema contract test. The event-sink uses the same drizzle models. |
| `test/integration/surface-contract.test.ts` | Anonymous posture, api-key scope enforcement, GitHub-only routes, fixture-driven route sweep | Keep as the API contract test. New routes (event store, controller status) must be added to `test/fixtures/expected-surface.ts`. |

### Python suite (pytest, `packages/sandbox-runtime/tests/`)

| File | Covers | Keep as |
|---|---|---|
| `test_bridge_reconnection.py` | `_is_fatal_connection_error`: 401/403/404/410 are fatal, 500/network-error/timeout are not | Unit test for the bridge's own retry-or-die logic. The controller will own retry decisions, but this test validates the bridge's fail-fast for truly auth-fatal responses. Keep as adapter-specific contract test. |
| `test_bridge_ack.py` | `_make_ack_id` determinism, `_send_event` attaches ackId, `ACK` command handling, `_flush_pending_acks` on reconnect | Unit test for the bridge's ack protocol. The command channel keeps idempotency keys; this test remains the canonical spec for the ack-id format. Keep. |
| `test_bridge_event_buffer.py` | Event buffering on WS loss, overflow eviction by criticality, prompt-task decoupling from WS | Unit test for bridge-side buffer. The controller will also buffer at the sandbox→controller hop; this stays as the bridge-side contract. |
| `test_bridge_websocket_integration.py` | `MockControlPlane` WS server that exercises full bridge connect→event→disconnect→reconnect loop | Integration test that proves the bridge WS loop works against a real (mock) WS server. The controller can eventually replace `MockControlPlane` as the test peer. Keep. |
| `test_bridge_sse.py` | SSE parsing, token delta accumulation, session completion detection, fallback to polling | Unit test for the bridge's OpenCode SSE consumer. The controller takes over SSE parsing, but this is the reference for the SSE wire format. Keep. |
| `test_supervisor_monitor.py` | Bridge graceful shutdown (exit 0), crash restart with backoff, max restarts, signal-killed restart | Unit test for the sandbox supervisor's restart logic. In the decoupled design the sandbox has no bridge — the supervisor is obsoleted. Until then, this test protects the current behavior. **Eventually delete** when supervisor code is removed. |
| `test_bridge_stop.py` | Stop command handling, session cleanup | Keep; the stop path moves to the controller but the bridge's WS-level handling is the reference. |
| `test_bridge_push.py` | Git push flow (PR creation, error handling) | Keep; push remains a capability the coding agent provides. |
| `test_bridge_message_tracking.py` | Message dedup, pending-message tracking | Keep; message tracking overlaps with the command channel. |

### Python suite (`packages/modal-infra/tests/`)

| File | Covers | Keep as |
|---|---|---|
| `test_web_api.py` | Modal HTTP endpoints (`api_create_sandbox`, `api_snapshot_sandbox`, `api_restore_sandbox`, `api_delete_image`, etc.) | Adapter-specific conformance test. After extraction to `ModalProvider`, this test validates the Python side of the adapter. Keep. |
| `test_sandbox_http_and_errors.py` | Sandbox HTTP error handling, Modal API error codes, retry logic | Keep as Modal-adapter-level integration test. |
| `test_build_sandbox.py` | `build_sandbox` image construction | Keep; image building is not part of the SandboxProvider interface (it is a cron concern, `cron/repo-image-build.ts`). |
| `test_environment_validator.py` | Validation sandbox lifecycle | Keep; environment validation is orthogonal to the data plane. |
| `test_callback.py` | Callback URL delivery | Keep; callback routing stays in the control plane. |
| `test_gen_token.py` | Token generation | Keep as Modal-adapter unit test. |
| `test_scheduler.py` | Warm-pool scheduler | Keep; warm pools are a Modal-specific optimization the controller may call through the adapter. |

### Existing test doubles already usable

- **`test/helpers/auth.ts`**: `signupPrincipal`, `mintApiKey`, `withTestDb`, `authFetch`, `keyFetch`, `resetSchema` — all reusable by the event-durability tests.
- **`test/helpers/test-client.ts`**: `TestKit`, `TestUser`, `Caller` — fluent ergonomics for integration tests.
- **`packages/sandbox-runtime/tests/conftest.py`**: `MockResponse` — the shared mock HTTP response class used by the bridge SSE and event-buffer tests.
- **`packages/sandbox-runtime/tests/test_bridge_websocket_integration.py`**: `MockControlPlane` — a full async WS server that simulates the control plane. This is the most valuable existing double for the controller→sandbox integration test; the new controller controller should be able to run against the same `MockControlPlane`.

---

## Appendix: File layout (summary of proposed new files)

```
src/lib/
  sandbox/
    fake-provider.ts              ← FakeProvider (test double, importable by impl)
  agent/
    fake-coding-agent.ts           ← FakeCodingAgent (test double)
  controller/
    event-sink.ts                  ← single append-on-arrival writer + resumeFrom(seq) reader

test/
  sandbox/
    provider-conformance.test.ts   ← shared driver for C1–C8 + adapter describe blocks
  agent/
    coding-agent-conformance.test.ts ← shared driver for K1–K6
  controller/
    fault-injection.test.ts        ← all §3 fault-injection rows: lifecycle-faults,
                                       provider-faults, event-durability, buffer-overflow
```

No merge conflicts with the other design docs; every path is disjoint from the
files other agents create.
