# Architectural Rules — Full Reference

The complete 34-rule engineering charter with context. The always-on rule block
in `.opencode/rules/architectural-rules.md` distills the invariants into
imperatives. This document provides the full reference, the classification
system, verification techniques, and registry governance.

---

## Classification system

Every concern belongs to exactly one layer. They MUST NOT be mixed.

### Layer 1: The skeleton (changes at deploy time)

| Concern | Definition | Example |
|---------|-----------|---------|
| **Interface** | A contract. Method signatures, types, invariants. | `SandboxProvider`, `CodingAgent`, `EventSink` |
| **Storage** | Persistence rules. Schema, constraints, migrations. | D1 schema, Postgres schema, blob TTL policies |
| **Rule** | Static policy that gates behavior. | "A tenant can never read another tenant's data." |

### Layer 2: The motion (changes at runtime)

| Concern | Definition | Example |
|---------|-----------|---------|
| **Event** | Something that happened. Immutable fact. | `AgentEvent` — `execution_complete`, `error`, `token` |
| **State** | The accumulated result of events. | `SandboxState` (13-state), `RunState` |
| **Transition** | A state change triggered by an event. | `queued → allocating → booting → running` |
| **Observation** | A side-effect of a transition. Non-blocking. | `EventSink.append()`, `Metering.meter()` |
| **Action / Workflow** | A grouping of transitions + conditionals + observations. | `startRun()`, `prompt()`, `cancel()` |

---

## A. Specifications & contracts

**R1 — Every port has an invariant sheet.** Pre/postconditions, ordering
guarantees, idempotency, error set. Specific, not formal.

**R2 — Contracts are executable, run against every adapter.** Conformance suite
binds to Fake and every real adapter.

**R3 — Make illegal states unrepresentable.** Types and parsing over runtime checks.

**R4 — Every error is enumerated.** Each port method declares its error set.

---

## B. Inputs & outputs

**R5 — Parse, don't validate, at every boundary.** Raw input → typed domain value or reject.

**R6 — Every cross-boundary message is a versioned envelope.** `type`, `schemaVersion`,
`tenantId`, `correlationId`, `idempotencyKey`.

**R7 — Maintain an I/O catalog.** Every input source and output effect sink declared.

**R8 — No unbounded input is trusted.** Size, rate, shape limits at ingress.

---

## C. Lifecycle & state

**R9 — Every stateful entity declares states + legal-transition table.**

**R10 — Terminal states are immutable.**

**R11 — Resource ownership is explicit; every acquire has guaranteed release.**

**R12 — Lifecycle survives hibernation/restart.** State from durable store, not process memory.

---

## D. Events, logging & replay

**R13 — The event log is the source of truth; state is a projection.**

**R14 — Projections are deterministic and pure.** No wall-clock, rng, uuid, I/O in folds.

**R15 — Replay-equivalence.** Snapshot at seq N, replay 0..N, assert identical state.

**R16 — Events are immutable, append-only, monotonically sequenced per stream.**

**R17 — Events are versioned and upcast forward.** Old events replay forever.

**R18 — Observability is part of the contract.** Every run emits defined spans/events.

---

## E. Effects, idempotency & consistency

**R19 — Every external effect is idempotent and keyed.**

**R20 — Solve the dual-write with an outbox.** Persist state + intent-to-emit in one transaction.

**R21 — Multi-step effects have compensation (saga).** Step k fails → 1..k-1 undone.

**R22 — Design for at-least-once, not exactly-once.** Idempotent consumers, not magic transport.

---

## F. Finish lines

**R23 — "Done" is a tiered, enforced checklist.** Conformance + faults + propagation +
replay + no fail-open + typecheck + registry updated.

**R24 — Every work item names its acceptance test before implementation.**

**R25 — Every interaction-flow seam maps to ≥1 disruption/propagation test.**

---

## G. Resilience & limits

**R26 — Every queue/buffer/pool is bounded with declared overflow policy.**

**R27 — Every external call has timeout, backoff retry, circuit breaker.**

**R28 — Partial failure degrades; it does not abort the world.**

**R29 — Backpressure is explicit.**

---

## H. Tenancy & safety

**R30 — Every port carries `tenantId`; cross-tenant access fails closed.**

**R31 — Negative propagation.** Tenant A's marker never appears in tenant B's artifacts.

**R32 — Secrets never widen scope.** Run-scoped, TTL'd, revoked, never logged.

---

## I. Determinism & time

**R33 — Nondeterminism lives behind ports.** `Clock`, `Rng`, `IdGen`, `Network` injected.

**R34 — Ordering uses logical sequence, not wall-clock.**

---

## Verification techniques

| Technique | Proves | Covers |
|-----------|--------|--------|
| **Conformance** | Each adapter obeys its contract | R1–R4 |
| **Disruptor** | Single-seam fail-closed | R11, R25 |
| **Propagation (+)** | Data flows intact through every hop | R6, R7, R18 |
| **Propagation (−)** | Zero cross-tenant bleed | R30, R31 |
| **Metamorphic** | Invariants hold under transformation | R15, R19, R22 |
| **Property-based** | Invariants hold under generated chaos | R9, R10, R11, R16 |
| **Replay-equivalence** | State rebuilds from events | R13–R17 |
| **Golden masters** | Fragile transforms don't drift | R6 |
| **Stress tiers** | All of the above at scale | R26–R29 |

See `docs/design/architecture-retrospective/verification-techniques.md` for
implementation details of each technique.

## Registry governance

See `docs/design/architecture-retrospective/registry-governance.md` for the six
mechanisms that make the registry the enforced source of truth.

## How this composes with existing invariants

| Existing rule block | This adds |
|---------------------|-----------|
| `multi-tenant-invariants.md` | R30, R31 — cross-tenant denial + negative propagation |
| `provider-neutrality.md` | R2 — contracts against every adapter; R33 — nondeterminism behind ports |
| `cross-file-sync.md` | R6 — versioned envelopes; R17 — upcast-forward events |
| Conformance suite | R1–R4, R9–R10 — invariant sheets, error enumeration, transition tables |
| Disruption suite | R11, R25, R28 — guaranteed release, seam coverage, partial degradation |
| Walking skeleton | R13–R17 — replay-equivalence, event-sourced state |
