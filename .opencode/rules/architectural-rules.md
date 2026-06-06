# Architectural Rules — Skeleton vs Motion

> **Tier: INVARIANT (load-bearing).**

The port/adapter layer enforces a strict separation: interfaces,
storage, and rules (what the system IS) live apart from events, state,
transitions, and observations (what the system DOES). Mixing them in one class
is a regression. These distill `docs/design/architecture-retrospective/port-layer-session-summary.md`
and the mentor's 34-rule charter — they don't replace them; read them for the "why."

## Port layer invariants

### Interfaces only at the boundary
- `DoAgentController` (`src/lib/controller/controller-impl.ts`) imports port
  interfaces ONLY — never a concrete adapter. **No `import { ModalProvider }`
  in any file outside the composition root.**
- Every port has a Fake. Every Fake is registered in `PORT_REGISTRY`
  (`src/lib/ports/registry.ts`). Adding a port without a Fake + fault catalog
  entry is a red build.

### Events are the source of truth
- State is derived from events, never stored independently. `EventSink.append()`
  is the single write path for run history. **No side-channel state writes.**
- Events are immutable, append-only, monotonically sequenced per `(runId, seq)`.
  Duplicate seq is rejected, not silently accepted.
- Projections (the folds that derive state from events) are pure: no `Date.now()`,
  `Math.random()`, uuid generation, or I/O. Those live behind injected ports.

### Nondeterminism behind ports
- `Clock`, `Rng`, `IdGen`, `Network` are injected. The domain is deterministic.
  **No direct `Date.now()` or `crypto.randomUUID()` in domain code.**
- Ordering uses logical `seq`, never wall-clock timestamps.

### Every effect is idempotent and keyed
- PR creation, message send, snapshot store, meter charge, sandbox spawn — each
  carries an `idempotencyKey` and is safe to retry. **No effect without a key.**
- Multi-step workflows have compensation: if step k fails, steps 1..k-1 are
  undone. **No orphaned resources on partial failure.**

### Lifecycle is explicit
- Every stateful entity declares its states + legal transitions. Illegal
  transitions are rejected with a typed error. The `SandboxProvider` lifecycle
  (states enumerated in the registry) is the template.
- Terminal states are immutable — a terminal run/sandbox rejects further mutation.
- Every resource acquire has a guaranteed release (RAII / `finally` / compensation).

### Tenancy is structural
- Every port carries `tenantId`. Cross-tenant access fails closed. **Never
  return or mutate another tenant's data.**
- A marker injected in tenant A must never appear in tenant B's artifacts
  (events, blobs, PRs, metering, logs). **Negative propagation test catches this.**

### Observability is part of the contract
- Every run emits a defined set of spans/events. Absence is a failure — "if it
  isn't logged, it didn't happen." The `Observability` port is the single
  injection point for tracing.
- This is the **completeness** half. The **redaction** half — no secret value in
  any telemetry channel (logs, span attributes, baggage, metrics, exceptions,
  Sentry events) — is in `multi-tenant-invariants.md` §7. When wiring OTel/Sentry,
  satisfy both: emit the spans, and keep secrets out of them.

## Registry governance (quick reference)

- `PORT_REGISTRY` (`src/lib/ports/registry.ts`) is the enforced source of truth.
  Code ↔ registry bijection: rename a Fake, add a port without faults, or leave
  an adapter undeclared → red build (`conformance-registry.test.ts`).
- The composition root (one file) wires adapters. The W1b cutover swaps Fake →
  real one port at a time, gated by conformance + disruption + propagation.
- Every documented interaction-flow seam has ≥1 disruption or propagation test.
  New seam without covering test → red build.

## Verify
- `npx vitest run test/ports/conformance-registry.test.ts` — registry bijection
- `npx vitest run test/integration/walking-skeleton.test.ts` — full lifecycle, all fakes
- `npx vitest run test/integration/disruption.test.ts` — every seam fail-closed
- Grep guard before merge: no `import.*ModalProvider\|import.*DaytonaProvider` in
  `src/lib/controller/` or `src/lib/agent/` outside the composition root.
