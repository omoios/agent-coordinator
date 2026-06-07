# Port Contracts — R1, R2, R3, R4, R5, R6, R7, R8, R9, R10, R11, R12

> **Tier: INVARIANT. Loads when you touch: port, adapter, interface, fake,
> registry, parser, boundary, lifecycle, state machine.**

When M7 happened (everything coupled through live infra, no test seams), the fix
was ports. These rules make sure we don't regress.

## Ports & adapters (R1–R4)

- **R1**: Every port has a Fake. Every Fake is in `PORT_REGISTRY`
  (`src/lib/ports/registry.ts`). Adding a port without a Fake + fault catalog →
  red build.
- **R2**: `DoAgentController` imports port interfaces ONLY. **No
  `import { ModalProvider }` outside the composition root**
  (`src/lib/controller/create-controller.ts`).
- **R3**: Make illegal states unrepresentable through types, not runtime checks.
- **R4**: Every port method declares its error set; no surprise throw crosses a
  boundary.

## Boundaries (R5–R8)

M3 happened because sandbox URL prefixes weren't centralized — WS worked, HTTP
tools 404'd. R5 catches this. Five of 13 recent bug fixes involved a boundary
failing to reject bad input. This is the #1 recurring pattern.

- **R5**: Parse, don't validate, at every boundary. Raw input → typed domain
  value or reject. Bad input fails closed.
- **R6**: Every cross-boundary message carries: `type`, `schemaVersion`,
  `tenantId`, `correlationId`/`traceId`, `idempotencyKey`.
- **R7**: Every effect sink is declared in the I/O catalog. Undeclared effect →
  red build.
- **R8**: No unbounded input is trusted. Size, rate, shape limits at ingress.

## Lifecycle (R9–R12)

The sandbox FSM (13 states) is the template. M6 happened because a resource
handle wasn't persisted before spawn returned.

- **R9**: Every stateful entity declares states + legal transitions. Illegal
  transitions are rejected with a typed error.
- **R10**: Terminal states are immutable — a terminal run/sandbox rejects
  further mutation.
- **R11**: Every resource acquire has a guaranteed release (RAII / `finally` /
  compensation). The disruption suite proves this.
- **R12**: Lifecycle survives hibernation/restart. State from durable store, not
  process memory.

## Test command

```bash
npx vitest run test/ports/conformance-registry.test.ts   # R1, R2 — registry bijection
npx vitest run test/sandbox/provider-conformance.test.ts  # R9, R10 — 13-state FSM
npx vitest run -t disruption                              # R11 — every seam fail-closed
```

## Search breadcrumbs

- Search `test/` for `@rule R1\|R2\|R3\|R4\|R9\|R10` to find enforcement tests
- Full rationale: `docs/design/architecture-retrospective/architectural-rules-reference.md`
- Fault catalog: `docs/decisions/fault-catalog.md`
