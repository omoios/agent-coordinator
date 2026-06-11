# Resilience — R26, R27, R28, R29

> **Tier: INVARIANT. Loads when you touch: timeout, retry, circuit, backpressure,
> bounded, queue, buffer, pool, overflow, degrade.**

F5 (silent pending-part drop) happened because a bounded buffer overflow was
silent. F9 (SSE inactivity timeout) happened because a static 120s timeout
didn't match slow provider cadence. These rules exist because unbounded things
break silently.

## Bounded everything (R26)

- **R26**: Every queue/buffer/pool is bounded with a declared overflow policy
  (drop-oldest, block, or dead-letter). The EventSink-abort finding was a
  direct hit: unbounded growth → OOM.

## External calls (R27)

The bridge/supervisor already model this pattern. Every new external call must
follow it.

- **R27**: Every external call has a timeout, backoff retry, and circuit
  breaker. No fire-and-forget calls to external services.

## Partial failure (R28)

One event-write failure must not kill the prompt pump. The open finding is that
a single `EventSink.append()` failure can abort the run.

- **R28**: Partial failure degrades; it does not abort the world. Per-event
  retry or dead-letter, not global abort.

## Backpressure (R29)

- **R29**: Backpressure is explicit. A slow consumer signals upstream; producers
  respect it. Assert bounded memory, not unbounded growth.

## Test commands

```bash
# These are aspirational — most resilience rules lack dedicated tests today.
# The disruption suite partially covers R28 (single-append failure survives).
npx vitest run test/integration/disruption.test.ts   # R28 — partial degradation
```

## Search breadcrumbs

- Search `test/` for `@rule R26\|R27\|R28\|R29`
- Full rationale: `docs/design/architecture-retrospective/architectural-rules-reference.md`
- F5 and F9 war stories: `docs/design/coding-agent-seam/current-reality-and-flake-catalog.md`
