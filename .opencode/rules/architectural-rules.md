# Architectural Rules — Routing Table

> **Tier: INVARIANT. 34 enforceable rules (R1–R34). This file is the directory.
> The rules themselves live in the domain files below. Full detail:
> `docs/design/architecture-retrospective/architectural-rules-reference.md`.**

## When you touch these...                  Read this file...

| Situation | Rule file | Rules |
|-----------|-----------|-------|
| Ports, adapters, interfaces, fakes, registry | `port-contracts.md` | R1–R4 |
| Boundaries, parsing, message envelopes, I/O catalog, input limits | `port-contracts.md` | R5–R8 |
| State machines, lifecycle, terminal states, resource cleanup, hibernation | `port-contracts.md` | R9–R12 |
| Events, sinks, snapshots, projections, replay, sequencing, upcast | `event-sourcing.md` | R13–R17 |
| Observability, spans, event completeness | `event-sourcing.md` | R18 |
| Nondeterminism (`Date.now`, `Math.random`, `crypto.randomUUID`), logical ordering | `event-sourcing.md` | R33–R34 |
| External effects, idempotency keys, outbox, dual-write | `effects-outbox.md` | R19–R22 |
| Compensation, sagas, at-least-once delivery | `effects-outbox.md` | R19–R22 |
| Timeouts, retries, circuit breakers, bounded queues, backpressure | `resilience.md` | R26–R29 |
| Tenant isolation, cross-tenant fail-closed, secret scope | `multi-tenant-invariants.md` | R30–R32 |
| Provider/model neutrality, no hardcoded defaults | `provider-neutrality.md` | R2, R33 |
| Bridge protocol, generated files, Modal deploy, HMAC token sync | `cross-file-sync.md` | R6, R17 |

## Process rules (no domain file — read the reference)

| Rule | What it means |
|------|--------------|
| R23 | "Done" = conformance green + faults + propagation + replay + no fail-open + typecheck + registry updated |
| R24 | Every work item names its acceptance test before implementation |
| R25 | Every interaction-flow seam maps to ≥1 disruption or propagation test |

## Pre-flight — run before merge

```bash
npx vitest run test/ports/conformance-registry.test.ts   # R1, R2 — registry bijection
npx vitest run test/integration/walking-skeleton.test.ts # R9–R22 — full lifecycle
npx vitest run test/integration/disruption.test.ts       # R11, R21, R25, R28 — fail-closed
npx tsx scripts/check-composition-root.ts                # R2 — no adapter leak
npx tsx scripts/check-adapter-coverage.ts                # R1 — every REACHABLE real adapter is covered or waived
```

> **Registry bijection vs adapter coverage — two halves.** `conformance-registry.test.ts`
> proves every port has a **fake**. `check-adapter-coverage.ts` proves every **real**
> adapter that is **reachable from a composition root** (`new X(` in a
> `create-*controller`) is run through a conformance suite or carries a written waiver.
> The boundary is **reachability, not existence**: a new adapter wired nowhere is 🆕 WIP
> (tracked, non-fatal) — agents may scaffold freely — but it **auto-escalates to a red
> build the instant a composition root constructs it uncovered.** Without this gate the
> suite stays green on fakes while a real adapter goes live unverified — a false sense of
> safety.

## CI-lintable gates

These patterns MUST NOT appear in domain/controller files:

| Pattern | Guarded files | Rule |
|---------|--------------|------|
| `import.*ModalProvider\|DaytonaProvider` | `src/lib/controller/`, `src/lib/agent/` | R2 |
| `Date\.now\(\)` | `src/lib/controller/`, `src/lib/agent/`, `src/lib/session/` | R33 |
| `Math\.random\(\)` | `src/lib/controller/`, `src/lib/agent/`, `src/lib/session/` | R33 |
| `crypto\.randomUUID\(\)` | `src/lib/controller/`, `src/lib/agent/`, `src/lib/session/` | R33 |

Run: `npx tsx scripts/check-architectural-rules.ts`

## Search breadcrumbs

- Search `test/` for `@rule R-N` to find enforcement tests
- Search `.opencode/rules/` for `R-N` to find the rule definition
- Search `docs/design/architecture-retrospective/` for war stories (M1–M7, F1–F10)
- Search `docs/decisions/fault-catalog.md` for per-port failure modes

> **When you fix a bug, check whether a rule caught it.** If it slipped past
> every rule, add a test that would have caught it and update the rule.
