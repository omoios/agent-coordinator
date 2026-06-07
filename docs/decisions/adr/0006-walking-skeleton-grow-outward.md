# ADR-0006 — Walking skeleton on disk, grown outward through the same contracts

- **Status:** Proposed — **DRAFT, confirm**
- **Source:** Kevin 2026-06-05; recovered pack `06-action-sequence.md`
- **Date:** 2026-06-05

## Context

Kevin's growth ladder, verbatim intent: get it working **locally on disk** first; then grow
"until we get to the point where it works — these two services, three services at all times;
and all these errors we added in, it *still* works; and because of the way we did it we were
able to store all these values." That is the walking-skeleton → multi-service → fault-injection
ladder. The point is to **never break shit on the way** and always know the flow works.

## Decision (proposed)

Build outward in rungs, each rung gated by the same contract + fault tests (ADR-0002):

1. **Rung 0 — in-process skeleton.** Full loop (prompt → stream → `execution_complete`) with
   all fakes, zero infra. *Already green:* `test/integration/walking-skeleton.test.ts`.
2. **Rung 1 — on disk.** Swap the Compute fake for a `LocalProcessSandbox` adapter and the
   event sink for on-disk SQLite. Loop runs against real local processes, still no cloud.
3. **Rung 2 — two services.** Split one seam across a real boundary (e.g. DO over real WS to
   a local control plane). Same contract test must pass across the wire.
4. **Rung 3 — three services + disruptions.** Add a third real service; turn on the
   fault-injection matrix (disruptor) *while it runs* and assert it either keeps working or
   fails at the named seam — and that all values were stored (event log durable).
5. **Rung N — prod adapters.** Swap in Modal/cloud adapters one at a time; each must pass the
   identical contract + fault suite before it's the default.

**Invariant across all rungs:** the interfaces are the same at all times (minus deliberate
changes). Only adapters change. If a rung goes red, the failing seam is named.

## Consequences

- Local-to-prod parity is structural, not hoped-for: the same suite gates every rung.
- This is the concrete realization of ADR-0004 (Modal off the critical path) and ADR-0001.
- Open — **D-d:** define the minimum frontend reach that makes Rung 0/1 "closed" for a demo
  (the chat UI must show the streamed loop end-to-end). See `current-state.md`.
