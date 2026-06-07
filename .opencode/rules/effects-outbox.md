# Effects & Outbox — R19, R20, R21, R22

> **Tier: INVARIANT. Loads when you touch: idempotent, outbox, effect, retry,
> compensation, saga, dual-write, spawn, snapshot, charge, PR.**

M6 happened because a snapshot was taken but `image_id` was never persisted —
the effect fired but the state didn't record it. R19–R21 prevent that class of
bug. Every external effect must survive a crash between "did it" and "recorded
that it did."

## Idempotent effects (R19)

- **R19**: Every external effect (PR, message, snapshot, charge, spawn) carries
  an `idempotencyKey` and is safe to retry. **No effect without a key.**
  Call-twice-same-key → exactly one effect.

## Outbox (R20)

The dual-write problem: you must persist state AND the intent-to-emit in one
transaction. A relay emits the effect afterward.

- **R20**: Persist state + intent-to-emit atomically. Crash between write and
  emit → effect still emitted exactly once on recovery.

## Compensation (R21)

If a multi-step workflow fails at step k, steps 1..k-1 are undone. No orphaned
resources. The disruption suite proves this for the spawn→prompt→teardown path.

- **R21**: Multi-step effects have compensation. Inject failure at each step →
  assert no orphan, no leak, no partial effect.

## At-least-once (R22)

The bridge already does ACK-replay for critical events. This rule generalizes
it: design consumers to be idempotent, don't rely on magic transport.

- **R22**: Design for at-least-once, not exactly-once. Idempotent consumers.

## Test command

```bash
npx vitest run test/integration/walking-skeleton.test.ts   # R19–R22 — full lifecycle
npx vitest run test/integration/disruption.test.ts          # R11, R21 — orphan cleanup
npx vitest run -t disruption                                # R21 — every seam fail-closed
```

## Search breadcrumbs

- Search `test/` for `@rule R19\|R20\|R21\|R22`
- Full rationale: `docs/design/architecture-retrospective/architectural-rules-reference.md`
- M1–M7 war stories: `docs/design/architecture-retrospective/02-mistakes-and-root-causes.md`
