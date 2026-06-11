# Event Sourcing — R13, R14, R15, R16, R17, R18, R33, R34

> **Tier: INVARIANT. Loads when you touch: event, sink, replay, snapshot,
> projection, seq, append, clock, rng, uuid, deterministic.**

The walking skeleton was built to prove these rules. M6 (Modal ephemerality)
happened because state lived in process memory, not a durable event log. F1–F10
(flakes) are violations of event-ordering invariants dressed as protocol bugs.

## Events as source of truth (R13–R17)

- **R13**: State is derived from events. `EventSink.append()` is the single
  write path. **No side-channel state writes.**
- **R14**: Projections are pure. No `Date.now()`, `Math.random()`,
  `crypto.randomUUID()`, or I/O inside a fold. Those live behind injected ports.
- **R15**: Replay-equivalence. Snapshot at seq N, replay 0..N → identical state.
  This is the hardest rule to enforce and the most load-bearing.
- **R16**: Events are immutable, append-only, monotonically sequenced per
  `(runId, seq)`. Duplicate seq is rejected, not silently accepted.
- **R17**: Events are versioned and upcast forward. Never rewrite history;
  upgrade the reader.

## Determinism (R33–R34)

R33 is the keystone — without it, replay (R15) is impossible. Projects must be
deterministic, so nondeterminism lives behind injected ports.

- **R33**: `Clock`, `Rng`, `IdGen`, `Network` are injected. **No direct
  `Date.now()`, `Math.random()`, or `crypto.randomUUID()` in domain code.**
  3 known violations tracked as debt in `opencode-agent.ts` and
  `controller-impl.ts`.
- **R34**: Ordering uses logical `seq`, never wall-clock timestamps.

## Observability (R18)

F5 (silent pending-part drop) happened because a bounded buffer overflow was
logged at debug level. "If it isn't logged, it didn't happen."

- **R18**: Every run emits a defined set of spans/events. Absence is a failure.
  The redaction half is in `multi-tenant-invariants.md` §7.

## Test command

```bash
npx vitest run test/integration/walking-skeleton.test.ts   # R13–R17 — event integrity
npx vitest run test/agent/coding-agent-conformance.test.ts  # R16, R34 — monotonic seq
npx vitest run test/observability-redaction.test.ts         # R18, R32 — secret-free logs
npx tsx scripts/check-architectural-rules.ts                # R33, R14 — lint gate
```

## Search breadcrumbs

- Search `test/` for `@rule R13\|R14\|R15\|R16\|R17\|R18\|R33\|R34`
- Full rationale: `docs/design/architecture-retrospective/architectural-rules-reference.md`
- Flake catalog (F1–F10): `docs/design/coding-agent-seam/current-reality-and-flake-catalog.md`
