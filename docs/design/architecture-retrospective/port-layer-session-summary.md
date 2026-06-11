# Port/Adapter Layer — Session Retrospective

**Session:** "Skill Health Check" (`019e9587`, 2026-06-05T02:06Z, 4.5MB, 889 entries)
**Outcome:** 96 files / 1070 tests (+275), merged to `main` via PR #25 (`d869d70`)

---

## What was built

A hexagonal port/adapter layer for the agent-coordinator control plane.
15 ports across 5 planes, each with an interface, an in-memory Fake, a fault
catalog of failure modes, and a conformance registry tripwire that turns
contract breakage into a red build.

### Architecture

```
                    DoAgentController (DI constructor)
                    ────────────────────────────────
         depends on 15 ports, never on concrete adapters

  Edge & Tenancy          Coordination              Execution
  ───────────────         ────────────              ─────────
  IdentityTenancy         SessionStateLog           SandboxProvider
  IngressTrigger          EventSink                 CodingAgent
                          TransportChannel          ToolPort

  Resource                                        Cross-cutting
  ────────                                        ─────────────
  ModelGateway            SecretsManager           Observability
  SourceControl           Repository               Metering
  BlobStore
```

Each port maps to an industry standard where one exists (Daytona-shape for
SandboxProvider, ACP for CodingAgent, MCP for ToolPort, OpenAI-shape for
ModelGateway, ESO-GenericStore for SecretsManager, OpenTelemetry for
Observability).

**Key invariant:** Every port carries a `tenantId` parameter. Implementations
MUST fail closed on cross-tenant access — the adversarial reviewer caught
violations of this in the initial Fake implementations (SCM/Blob/Tool/Metering
were fail-open; fixed with proving tests).

### Port count: 15

| # | Port | Plane | Fake | Real adapters |
|---|------|-------|------|---------------|
| 1 | IdentityTenancy | edge-tenancy | StaticIdentity | BetterAuthIdentity |
| 2 | IngressTrigger | edge-tenancy | FakeIngress | WebIngress, SlackIngress, GitHubWebhookIngress, CronIngress |
| 3 | SessionStateLog | coordination | MemorySessionState | DoSqliteSessionState, PostgresSessionState |
| 4 | EventSink | coordination | MemoryEventSink | SqlEventSink, PgEventSink |
| 5 | TransportChannel | coordination | InProcessChannel | WebSocketChannel, SsePostChannel |
| 6 | SandboxProvider | execution | FakeProvider | ModalProvider, DaytonaProvider, LocalDockerProvider |
| 7 | CodingAgent | execution | FakeCodingAgent | OpenCodeAgent, DirectLlmAgent |
| 8 | ToolPort | execution | FakeToolPort | LocalMcp, RemoteMcp |
| 9 | ModelGateway | resource | FakeGateway | LiteLLMGateway, DirectProviderGateway |
| 10 | SecretsManager | resource | FakeSecrets | AesGcmSecrets, KmsSecrets |
| 11 | SourceControl | resource | FakeSourceControl | GitHubAppScm, GitLabScm |
| 12 | Repository | resource | MemoryRepository | D1Repository, PostgresRepository |
| 13 | BlobStore | resource | MemoryBlobStore | ModalImageStore, R2BlobStore |
| 14 | Observability | cross-cutting | MemoryObservability | OtlpObservability |
| 15 | Metering | cross-cutting | MemoryMetering | UsageStoreMetering |

---

## How it was built (layered approach)

### Layer 1: Foundation verification
Validated the existing schema migrations (M0: `0000→0011` replays clean on
fresh DB, 8 schema tests pass). Confirmed the topology decision (T1:
DO-hosted controller, sandbox dials in — the conservative no-new-infra choice).

### Layer 2: Controller + EventSink (DI-based)
Built `DoAgentController` (`src/lib/controller/controller-impl.ts`) with
constructor DI — no globals, no ambient bindings, all collaborators injected.
`MemoryEventSink` provides the in-memory event store with `(runId, seq)`
deduplication.

### Layer 3: Conformance suites
24 conformance tests that bind the port registry to real code. **Immediately
caught a real bug:** `FakeProvider.stop()` threw on a second call, violating
conformance invariant C4 (idempotent stop). Fixed before any dependent code
could be built on the broken contract.

### Layer 4: Walking skeleton
Full run lifecycle end-to-end, in memory, zero infrastructure:

```
parse contract → spawn → prompt → golden event stream → sink → snapshot → cancel
```

No Modal, no LLM, no network, no Postgres. 24 tests. Proves the domain is
exercised end-to-end — a real adapter is "fill the slot."

### Layer 5: 15-port registry + fault catalog
`src/lib/ports/registry.ts` — declarative ledger of every port, its plane,
fake, real adapters, and fault catalog. `src/lib/ports/disruptor.ts` —
`DisruptingProvider`, `DisruptingCodingAgent`, `DisruptingEventSink` — chaos
wrappers that delegate normally but fail on a configured seam.

### Layer 6: Disruption suite
`test/integration/disruption.test.ts` — breaks each seam of the core run flow
and asserts fail-closed. **Surfaced 2 real findings:**

| Seam | Target | Finding |
|------|--------|---------|
| 8 | `CodingAgent.startSession` failure | Sandbox was orphaned (no destroy). Fixed: `startRun` now destroys the sandbox when the agent fails to attach. |
| 14 | `EventSink.append` failure | Entire prompt pump aborts when one event write fails. Documented as "not resilient" — needs per-event retry/dead-letter. |

### Layer 7: Adversarial reviewer
19-minute review flagged the layer as **"incorrect"** — caught fail-open
tenant-isolation bugs in 5 ports (SCM `createPR` ACL, Blob cross-tenant read,
Tool tenant-tool-leak, Metering double-count-on-retry, cancel resilience). All
5 fixed with proving tests.

### Layer 8: Full-suite gate
96 files / 1070 tests pass (+275 over the 795 baseline), typecheck clean.
Everything integrates.

---

## Key architectural decisions

1. **SOLID-first.** Every port is an interface. Every implementation is injected.
   The controller never imports a concrete adapter. Adding a new provider is:
   implement the interface, register the adapter, pass the conformance suite.

2. **Event-driven, sequential.** The controller's `prompt()` is an async
   generator: `CodingAgent.prompt() → for each AgentEvent → EventSink.append().
   Sequential, readable, debuggable. No callback chains, no pub/sub indirection.

3. **Conformance Registry as meta-layer.** The registry (`PORT_REGISTRY`) is the
   source of truth. Tests bind it to real code: rename a Fake or add a port
   without its faults → red build. This is the "error correction and
   recognition" guarantee.

4. **Fault Catalog per port.** Each port declares its failure modes in the
   registry. The disruptor (`DisruptingProvider` etc.) exercises them in
   composed flows. The per-port suites exercise them in isolation. Together they
   prove fail-closed at every seam.

5. **Walking skeleton first.** The full lifecycle runs on fakes before any real
   adapter is wired. This means any point of failure in a real adapter is
   isolated to that adapter — the domain logic is already proven.

---

## Where it sits vs production (the W1b cutover)

**What's built and green:**
- All 15 port interfaces + Fakes
- Conformance Registry + Fault Catalog
- DoAgentController (DI-based, provider-neutral)
- Walking skeleton (full lifecycle, zero infra)
- Disruption suite (fail-closed at every seam)
- Memory-only event sink, session state, transport

**What's NOT wired (the gap):**
- `src/do/session-do.ts` still calls Modal's HTTP API directly in `doSpawn`
- `src/index.ts` doesn't import `DoAgentController`
- Real adapters for Postgres (PgEventSink), WebSocket (WebSocketChannel),
  LiteLLM (LiteLLMGateway), etc. exist but aren't plugged in
- The cutover means: construct a `DoAgentController` in the DO, swap Fakes for
  real adapters one port at a time, route spawn/prompt/cancel through the
  controller

The approach: **start with fakes for a local frontend→domain E2E, then swap
real adapters one port at a time, gated by conformance + disruption at every
step.**

---

## Key files

| File | Role |
|------|------|
| `src/lib/ports/registry.ts` | 15-port declarative ledger |
| `src/lib/ports/disruptor.ts` | Chaos wrappers (DisruptingProvider, DisruptingCodingAgent, DisruptingEventSink) |
| `src/lib/controller/controller-impl.ts` | DoAgentController — DI-based, provider-neutral |
| `src/lib/controller/event-sink.ts` | MemoryEventSink — in-memory event store |
| `src/lib/sandbox/provider.ts` | SandboxProvider interface (13-state lifecycle) |
| `src/lib/agent/coding-agent.ts` | CodingAgent interface (async generator for events) |
| `src/lib/sandbox/fake-provider.ts` | FakeProvider — in-memory sandbox |
| `src/lib/agent/fake-coding-agent.ts` | FakeCodingAgent — scripted event replay |
| `test/integration/walking-skeleton.test.ts` | Full lifecycle, zero infra |
| `test/integration/disruption.test.ts` | Break each seam, assert fail-closed |
| `test/ports/conformance-registry.test.ts` | Registry ↔ code binding tripwire |
| `docs/design/sandboxes-and-snapshots/interaction-flows.md` | 26 seams across 4 flows |
| `docs/design/sandboxes-and-snapshots/port-catalog.md` | Port specification |

## CSVs for independent scanning

| File | Contents |
|------|----------|
| `port-registry.csv` | 15 ports with plane, fake, real adapters, faults |
| `disruption-seams.csv` | 6 seams with behavior and findings |
| `session-segments.csv` | 7 segments with themes, message counts, models |
| `port-connectivity.csv` | 18 edges of port dependencies |
