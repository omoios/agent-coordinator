# Registry governance — legitimizing the registry

The conformance registry (`src/lib/ports/registry.ts`) is already a tripwire.
"Legitimizing" it means making it the **enforced source of truth for what the
system is** — so that what exists in code, what it promises, and what proves it
can never silently diverge. Six mechanisms, each a CI gate.

---

## 1. The registry is law: code ↔ registry bijection

CI asserts a two-way mapping with no orphans on either side:

- Every port in the registry has: an interface, a Fake, ≥1 declared real adapter,
  a conformance binding, and a **non-empty** fault catalog.
- Every adapter class in the codebase is declared in the registry — no orphan
  adapters that escaped the contract.
- Every declared fault has an exercising test — no faults claimed but never proven.
- A rename or removal that isn't reflected in the registry is a red build.

This is the "error correction and recognition" guarantee, made total: the
registry can't lie about what exists. The existing `conformance-registry.test.ts`
already enforces this partially — extend it to cover fault coverage and adapter
declaration completeness.

## 2. Architecture boundary enforcement (the keystone)

A static dependency test forbids importing a concrete adapter anywhere except the
composition root. The controller and domain may import **port interfaces only**.

This converts the strongest design decision — "the controller never imports a
concrete adapter" — from a thing humans verify into a thing the build enforces.
Use `eslint-plugin-import` with custom boundary rules or a dependency-cruiser
config. A domain file importing `ModalProvider` directly is a red build.

Without this rule, the hexagon erodes one "just this once" import at a time.
With it, the hexagon is structural.

## 3. The composition root: one place adapters are named

Exactly one module wires the controller and names adapters (the DI assembly).
Nowhere else constructs an adapter.

This is where the **W1b cutover lives**: swap Fake → real one port at a time,
each swap gated by conformance + disruption + propagation before the next.
Because adapters are named in exactly one place, the cutover is a sequence of
small, reviewable diffs in a single file — not a scattered hunt.

Currently the composition root is the test files themselves (walking-skeleton
and disruption tests construct `DoAgentController` with Fakes). In production,
it will be `src/do/session-do.ts` — the cutover target.

## 4. Seam coverage

The interaction-flows doc (`docs/design/sandboxes-and-snapshots/interaction-flows.md`,
26 seams across 4 flows) is an artifact the registry references. A coverage test
asserts every seam id has ≥1 disruption or propagation test. A new seam added to
a flow without a covering test is a red build (R25).

## 5. Drift detection & versioning

- The registry is a versioned artifact with a changelog.
- Changes are additive (new ports / adapters / faults) or go through a documented
  migration. Event-schema, envelope, and registry changes are reviewed as
  **contract changes**, not ordinary code (they affect replay and cross-language
  parity in the bridge protocol).
- A "registry changed" diff in a PR triggers the contract-review checklist
  (see `cross-file-sync.md` for the bridge protocol half).

## 6. The merge gate vs the release gate

Compose the gates explicitly so agents know what "green" means at each cadence.

### Must be green to merge (per-commit, fast, < 2 min)

| Gate | What it checks |
|------|---------------|
| Typecheck | `tsc --noEmit` clean |
| Conformance | All adapters pass contract tests |
| Fault catalog | All declared faults exercised |
| Disruption | All seams, single-seam fail-closed |
| Propagation (positive) | Marker flows through every hop |
| Propagation (negative) | Zero cross-tenant bleed |
| Replay-equivalence | State rebuilds from events |
| Registry bijection | Code ↔ registry no orphans (mechanism 1) |
| Architecture boundary | No concrete adapter imports in domain (mechanism 2) |
| Secret-in-logs scan | No secret material in log output |

### Must be green to release (nightly / pre-release, slow, can run hours)

| Gate | What it checks |
|------|---------------|
| Property-based / model-based | Random operation sequences, invariants hold |
| Load | N concurrent runs × M tenants → isolation, throughput |
| Soak | Hours of continuous runs → flat memory, no leaks |
| Combinatorial fault | k≥2 simultaneous disrupted seams → still fail-closed |
| Reconnect storm | Drop transport for many sessions → all replay, no duplicates |
| Backpressure | Throttle slowest port → bounded buffers, degraded-not-dead |
| Golden masters | Fragile transforms (SSE → AgentEvent) don't drift |

## Make the registry self-describing

The registry should be able to emit its own catalog — ports, planes, adapters,
faults, and the tests that cover each — as CSV artifacts. The existing
`port-registry.csv`, `disruption-seams.csv`, and `port-connectivity.csv` are the
format. That output is the legitimized governance artifact: a single place that
knows what exists, what it promises, and what proves it, scannable by both
humans and agents.

When the registry can answer "what are all the ports, what can each fail at,
and which test proves it doesn't" — and CI guarantees that answer is true —
the registry is legitimate.
