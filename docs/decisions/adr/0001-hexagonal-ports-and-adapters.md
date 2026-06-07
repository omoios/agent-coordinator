# ADR-0001 — Hexagonal ports & adapters as the architecture

- **Status:** Accepted (already realized in code; recording the decision)
- **Source:** commit `a312ead`; recovered pack `04-port-registry.md`, `01-system-frame.md`
- **Date:** 2026-06-05

## Context

The system was super-coupled: components only talked through live infra (bridge → real
DO over real WSS → real Modal → real D1 → real provider). There were no seams. Symptom:
nothing could be tested in isolation, flakiness was undiagnosable, and "a lot of the shit
didn't even conform" — the two sides didn't agree on what they were saying to each other
(recovered pack M7, M1). The right mental frame turned out to be **ports & adapters
(hexagonal)**: fixed in/out boundaries, everything external behind an interface.

## Decision

Every cross-process boundary is a **port**. The application core depends only on port
interfaces; concrete systems (Modal, D1, OpenCode, LiteLLM, GitHub) are **adapters** behind
them. ~14 ports across 5 planes (edge/tenancy, coordination, execution, resource,
cross-cutting) + a Conformance Registry meta-layer. The full registry is
`docs/design/architecture-retrospective/04-port-registry.md`; the code is `src/lib/ports/`
+ the per-plane folders under `src/lib/`.

## Consequences

- Flow is knowable at all times; a failure localizes to one named seam instead of "somewhere
  in the stack."
- Dev and prod become the *same shape*: in-process vs WebSocket, SQLite vs Postgres,
  local-process vs Modal — all behind one interface, all asserted by one contract test.
- Cost: discipline. A port is only real if it's a full bundle (ADR-0002). A half-built
  port (interface with no fake + no fault catalog) buys nothing and hides risk.
- This unblocks ADR-0004 (swap Modal out) and ADR-0003 (own interfaces) — both are just
  "author the port, write a second adapter."
