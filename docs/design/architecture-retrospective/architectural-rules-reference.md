# Architectural Rules — Full Reference

The complete 34-rule engineering charter with context, rationale, and enforcement
mechanisms. The always-on rule block in `.opencode/rules/architectural-rules.md`
distills these into session-loaded imperatives. This document is the canonical
source — every rule names its test.

These extend — they do not replace — what exists (conformance suite, fault
catalog, disruptor, walking skeleton, DI/SOLID, tenant fail-closed). Where a rule
restates an existing practice it says so and makes it law.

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

**R1 — Every port has an invariant sheet.**
Pre/postconditions, ordering guarantees, idempotency, error set. Specific, not formal (no TLA+).
- *Why:* "Specific but not formal" is exactly the spec depth this system needs.
- *Enforce:* Conformance suite asserts each invariant; a presence test fails if a port has no invariant sheet.

**R2 — Contracts are executable, run against every adapter.**
The shared conformance suite binds to Fake and every real adapter alike.
- *Enforce:* Registry binds the suite to all declared adapters (already in place — keep it law).

**R3 — Make illegal states unrepresentable.**
Prefer types and parsing over runtime checks.
- *Enforce:* Typecheck; boundary parsers (R5).

**R4 — Every error is enumerated.**
Each port method declares its error set; no surprise throw crosses a boundary.
- *Enforce:* Conformance asserts only-declared errors surface; lint bans untyped throws across ports.

---

## B. Inputs & outputs

**R5 — Parse, don't validate, at every boundary.**
Raw input becomes a typed domain value at the edge, or is rejected. Bad input fails closed.
- *Enforce:* Fuzz the parser; assert malformed input is rejected, never half-processed.

**R6 — Every cross-boundary message is a versioned envelope.**
Fields: `type`, `schemaVersion`, `tenantId`, `correlationId`/`traceId`, `idempotencyKey`.
- *Why:* This is what makes propagation, replay, idempotency, and tracing all possible at once.
- *Enforce:* Envelope schema test; a missing required field is a red build.

**R7 — Maintain an I/O catalog.**
Enumerate every input *source* and every output *effect sink* (PR created, message sent, snapshot stored, money metered, sandbox spawned).
- *Enforce:* Catalog ⇄ code bijection test, same shape as the port registry — an undeclared effect is a red build.

**R8 — No unbounded input is trusted.**
Size, rate, and shape limits at ingress.
- *Enforce:* Limit tests at each ingress adapter.

---

## C. Lifecycle & state

**R9 — Every stateful entity declares states + a legal-transition table.**
Illegal transitions are rejected, not ignored. The 13-state `SandboxProvider` is the template.
- *Enforce:* Transition-table test; each illegal transition returns a typed error and has a test.

**R10 — Terminal states are immutable.**
A run or sandbox in a terminal state rejects further mutation.
- *Enforce:* Post-terminal mutation test asserts rejection.

**R11 — Resource ownership is explicit; every acquire has a guaranteed release.**
RAII / `finally` / compensation. This is the orphaned-sandbox fix generalized.
- *Enforce:* A disruption test per failure branch asserts the owner releases the resource.

**R12 — Lifecycle survives hibernation/restart.**
State is recoverable from the durable store, never from process memory.
- *Enforce:* Kill-and-resume test asserts state intact (also covers the Modal-ephemerality class).

---

## D. Events, logging & replay

**R13 — The event log is the source of truth; state is a projection.**
State is a fold over events.
- *Enforce:* Replay-equivalence (R15).

**R14 — Projections are deterministic and pure.**
No wall-clock, rng, uuid, or I/O inside a fold — those live behind ports (R33).
- *Enforce:* Lint bans `Date.now()`/`Math.random()`/`crypto.randomUUID()` in projection code; determinism test.

**R15 — Replay-equivalence.**
Snapshot at seq N, replay events 0..N, assert identical state. Snapshot→restore→continue must equal an uninterrupted run.
- *Enforce:* Property test over randomly generated event sequences.

**R16 — Events are immutable, append-only, monotonically sequenced per stream.**
`(runId, seq)` dedup already exists — make it a rule.
- *Enforce:* Append-only test; duplicate seq rejected.

**R17 — Events are versioned and upcast forward.**
Old events replay forever; you never rewrite history, you upgrade the reader.
- *Enforce:* Replay an old-version fixture stream and assert it still folds.

**R18 — Observability is part of the contract.**
Every run emits a defined set of spans/events; absence is a failure. "If it isn't logged, it didn't happen."
- *Enforce:* Per-flow test asserts the expected span/event set was emitted.

---

## E. Effects, idempotency & consistency

**R19 — Every external effect is idempotent and keyed.**
PR, message, snapshot, charge, spawn — each goes through a port, carries an `idempotencyKey`, is safe to retry. Fixes the double-count-on-retry class.
- *Enforce:* Call-twice-same-key test asserts exactly one effect.

**R20 — Solve the dual-write with an outbox.**
Persist state *and* the intent-to-emit in one transaction; a relay emits the effect afterward. Directly fixes "snapshot taken but `image_id` never persisted" (M6) and "PR created but not recorded."
- *Enforce:* Crash-between-write-and-emit test → the effect is still emitted exactly once on recovery.

**R21 — Multi-step effects have compensation (saga).**
If step k fails, steps 1..k-1 are undone or reconciled. Generalizes the orphan-sandbox fix.
- *Enforce:* Inject failure at each step; assert no orphan, no leak, no partial effect.

**R22 — Design for at-least-once, not exactly-once.**
Idempotent consumers, not magic transport. You already do ACK-replay on the bridge.
- *Enforce:* Duplicate-delivery test asserts a single logical outcome.

---

## F. Finish lines

**R23 — "Done" is a tiered, enforced checklist, not a judgment.**
Green conformance + fault catalog + propagation + replay + no new fail-open + typecheck + registry updated.
- *Enforce:* A meta-gate fails the build if any tier is skipped (see registry-governance).

**R24 — Every work item names its acceptance test before implementation.**
The test is the spec.
- *Enforce:* PR template requires the test id; review rejects "looks done."

**R25 — Every interaction-flow seam maps to ≥1 disruption/propagation test.**
The 26 documented seams are the floor.
- *Enforce:* Seam ⇄ test coverage report; an uncovered seam is a red build.

---

## G. Resilience & limits

**R26 — Every queue/buffer/pool is bounded with a declared overflow policy.**
Drop-oldest, block, or dead-letter — chosen, not accidental. (The EventSink-abort finding.)
- *Enforce:* Overflow test asserts the policy fires, not OOM.

**R27 — Every external call has a timeout, backoff retry, and circuit breaker.**
The bridge/supervisor already model this.
- *Enforce:* Slow-dependency and repeated-failure tests.

**R28 — Partial failure degrades; it does not abort the world.**
One event-write failure must not kill the prompt pump (the open finding) — per-event retry / dead-letter.
- *Enforce:* Single-append-failure test asserts the run survives.

**R29 — Backpressure is explicit.**
A slow consumer signals upstream; producers respect it.
- *Enforce:* Slow-sink test asserts bounded memory, not unbounded growth.

---

## H. Tenancy & safety

**R30 — Every port carries `tenantId`; cross-tenant access fails closed.**
Already an invariant — keep it law across all ports.
- *Enforce:* Cross-tenant denial test on every port (the adversarial-review set).

**R31 — Negative propagation.**
A marker injected in tenant A must never appear in any tenant B artifact (event, blob, PR, metering, log).
- *Enforce:* The propagation test, negative direction (see verification-techniques).

**R32 — Secrets never widen scope.**
Run-scoped, TTL'd, revoked on teardown, never logged.
- *Enforce:* Secret-in-log scanner; revoke-on-teardown test.

---

## I. Determinism & time

**R33 — Nondeterminism lives behind ports.**
`Clock`, `Rng`, `IdGen`, `Network` are injected. The domain is deterministic.
- *Why:* This is the keystone — it's what makes replay (D) and propagation/property tests (verification) possible at all.
- *Enforce:* Domain tests run with fake Clock/Rng and are reproducible; lint bans direct nondeterminism in the domain.

**R34 — Ordering uses logical sequence, not wall-clock.**
- *Enforce:* Out-of-order-timestamp test still orders correctly by `seq`.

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
