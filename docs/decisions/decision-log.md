# Decision log — ADR index

> One row per Architecture Decision Record. Status: **Proposed** (drafted, awaiting
> Kevin) · **Accepted** (confirmed / already true in code) · **Superseded** (replaced by a
> later ADR). Everything below is **DRAFT — confirm** unless marked Accepted with a source.

| ADR | Title | Status | Source |
|---|---|---|---|
| [0001](adr/0001-hexagonal-ports-and-adapters.md) | Hexagonal ports & adapters as the architecture | Accepted | `a312ead` + recovered pack `04` |
| [0002](adr/0002-port-is-a-bundle-dod.md) | A port is a bundle; DoD = passing contract + fault tests | Accepted | recovered pack `03`/`05` |
| [0003](adr/0003-own-interfaces-shaped-by-standards.md) | Author our own interfaces, shaped by ACP/MCP/OTel/OpenAI | Proposed | Kevin 2026-06-05 + pack `03` |
| [0004](adr/0004-scrap-modal-coupling.md) | Scrap hard Modal coupling; Modal is one adapter; local-disk first | Proposed | Kevin 2026-06-05 |
| [0005](adr/0005-layered-memory-system.md) | Layered memory; repo docs are source of truth | Proposed | Kevin 2026-06-05 |
| [0006](adr/0006-walking-skeleton-grow-outward.md) | Walking skeleton on disk, grown outward through the same contracts | Proposed | Kevin 2026-06-05 + pack `06` |
| [0007](adr/0007-controller-flag-context.md) | `SANDBOX_RUNTIME=controller` — adopt the intent, hold the context | Accepted | S1 landed 2026-06-05 |
| [0008](adr/0008-ci-gate-and-conformance-prevention.md) | CI gate parity + conformance-coverage prevention layer | Accepted | WS5 2026-06-12 (`cbec281`) |
| [0009](adr/0009-run-store-and-data-boundary.md) | Run store + Postgres data boundary (run == session) | Accepted | as-built Slice 4; moved from `docs/adr/0001` 2026-06-12 |

  
| Date | Event | Details |
|---|---|---|
| 2026-06-05 | S1 bridgehead landed | controller-mode cutover through real DO with fakes; all tests green; handoff integrity check passed; ADR-0007 promoted to Accepted |

## Decisions still open (need Kevin)

- **D-a · How hard do we scrap Modal?** Delete `packages/modal-infra` now, or keep it as a
  deprecated adapter behind the Compute/Sandbox port until the local-disk + one cloud
  adapter prove the seam? (ADR-0004 leans: keep as adapter, default off.)
- **D-b · Which gateway interface do we "steal"?** LiteLLM is the OpenAI-compatible shape
  but restricted. Candidate swap-ins to evaluate (ADR-0003).
- **D-c · Memory layers.** What are the exact tiers (in-context AGENTS.md · repo docs ·
  local index · remote)? ADR-0005 proposes a shape; confirm.
- **D-d · Frontend reach.** What's the minimum the controller path must surface to the
  chat UI to call the skeleton "closed"? (current-state.md §next.)
