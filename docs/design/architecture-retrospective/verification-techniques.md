# Verification techniques

The methods that turn the rules in `architectural-rules.md` into red builds.
Conformance proves each adapter obeys its contract; the disruptor proves
single-seam fail-closed. These add the dimensions those two miss: **data that
must flow**, **state you must rebuild**, and **behavior under generated chaos
and scale**.

---

## 1. Propagation (marker) test — "enter it once, watch it travel"

Two directions. You need both.

### Positive propagation (wiring is intact)

Inject a unique marker at ingress — a tagged `correlationId` and/or a known
token inside the prompt — and assert it appears, intact or correctly
transformed, at **every named hop**: ingress → controller → event sink →
sandbox → coding agent → output projection. A hop that silently drops or mutates
it is a wiring bug.

- Thread the marker as `correlationId` in the envelope (R6).
- Assert presence at each seam by reading the event log.
- This is the spine test of the walking skeleton — run it first, on fakes.

### Negative propagation (no cross-talk)

Inject tenant A's marker; assert it appears in **zero** tenant B artifacts —
events, blobs, PRs, metering rows, logs. This catches shared mutable state,
cache-key collisions, and fail-open tenancy bugs (R30, R31).

### The "keep entering it" loop

Inject a *stream* of distinct markers across many runs/tenants and assert each
propagates and none cross. A single marker proves wiring; a stream proves
there's no state bleed *between* runs — the failure mode a one-shot test misses.

---

## 2. Metamorphic relations — assert relations, not exact outputs

When you can't pin the exact output (LLM responses vary), assert relations that
must hold regardless:

- **Determinism:** same `(prompt, seed, fake Clock, fake Rng)` → identical event
  stream modulo timestamps. (Requires R33.)
- **Non-interference:** interleaving two tenants' runs produces the same result
  as running them separately. The cross-tenant safety property as an equation.
- **Idempotency:** applying a command twice == once (R19, R22).
- **Cancel safety:** prompt then immediate cancel → terminal state, no orphan,
  bounded event count.

---

## 3. Property-based / model-based testing — generated chaos

Generate random valid operation sequences over
`{spawn, prompt, stop, cancel, disconnect, reconnect, snapshot, restore}` and
assert the global invariants hold after every step:

- state machine never enters an illegal transition (R9),
- no orphaned resource (R11),
- no cross-tenant leak (R30),
- event log monotonic (R16),
- memory bounded (R26/R29).

Use the **Fake as the oracle**: the real adapter must produce the same observable
behavior as the Fake for the same sequence. This generalizes the disruptor from
hand-picked seams to a generator that finds the seams you didn't think of.

---

## 4. Replay-equivalence — prove you can rebuild

- Snapshot at seq N, replay 0..N, assert deep-equal state (R15).
- Snapshot → restore → continue == one uninterrupted run.
- Run both over generated event sequences, not just one fixture.

This is the test that makes "rebuild things as events occur" a guarantee, and
it's the real-world insurance for the Modal-ephemerality class: kill the
sandbox, replay, resume.

---

## 5. Golden masters — pin the fragile transforms

For deterministic transforms where exact output matters — above all the
OpenCode SSE → AgentEvent mapping that already bit on a version bump — record
`input → expected event stream` and diff against it. A diff is a deliberate,
versioned decision, not a silent drift. This is your early-warning when an
upstream protocol shifts.

---

## 6. Stress tiers — beyond the happy path, at scale

The disruptor breaks one seam at a time. These break the system as a whole. Run
them on a slower cadence (nightly / pre-release), gating *releases*, not commits.

| Tier | What it does | Asserts |
|------|--------------|---------|
| **Load** | N concurrent runs × M tenants | isolation, throughput, no leak |
| **Soak** | hours of continuous runs | flat memory, no fd/handle leak, snapshot GC behaves |
| **Combinatorial fault** | the disruptor with k≥2 simultaneous seams | still fail-closed under compound failure |
| **Reconnect storm / partition** | drop transport for many sessions at once | all replay correctly, no duplicate effects (R20/R22) |
| **Backpressure** | throttle the slowest port (EventSink / Repository) | bounded buffers, degraded-not-dead (R26/R28/R29) |

---

## How the techniques compose

| Technique | Proves | Covers |
|-----------|--------|--------|
| **Conformance** | Each adapter obeys its contract | R1–R4 |
| **Disruptor** | Single-seam fail-closed | R11, R25 |
| **Propagation (positive)** | Data flows intact through every hop | R6, R7, R18 |
| **Propagation (negative)** | Zero cross-tenant bleed | R30, R31 |
| **Metamorphic** | Invariants hold under transformation | R15, R19, R22 |
| **Property-based** | Invariants hold under generated chaos | R9, R10, R11, R16 |
| **Replay-equivalence** | State rebuilds from events | R13–R17 |
| **Golden masters** | Fragile transforms don't drift | R6 |
| **Stress tiers** | All of the above at scale | R26–R29 |

The registry (`src/lib/ports/registry.ts`) is the index of which technique
covers which port and seam — a gap (a port with no propagation test, a seam with
no disruption test) is visible and enforceable.
