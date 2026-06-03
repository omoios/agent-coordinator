# Parallelization & Coordination — Sandbox Provider Adapter

## Parallel Execution

| Wave | Can run with | File overlap |
|------|--------------|--------------|
| Wave 1: Provider interface | Governance Wave 3-4, Env Wave 1 | `src/do/session-do.ts` (HIGH — refactors spawn) |
| Wave 2: Signed contract | API Key Wave 3, Env Wave 2 | NEW: `src/lib/agent-run-contract.ts` |
| Wave 3: Lifecycle states | Governance Wave 5, Identity Wave 3 | `src/do/session-do.ts`, `src/lib/types.ts` |
| Wave 4: Command approvals | After Wave 2 | `bridge.py`, `src/do/session-do.ts` |
| Wave 5: Controller + snapshots | After Wave 1 | NEW: controller service |

## File Contention

| File | Waves | Risk |
|------|-------|------|
| `src/do/session-do.ts` | 1, 3, 4 | EXTREME — all three touch the DO spawn and lifecycle logic |
| `src/lib/modal.ts` | 1 | HIGH — moved to adapter |
| `src/lib/agent-run-contract.ts` | 2 | NEW — no contention |
| `packages/sandbox-runtime/bridge.py` | 2, 4 | MEDIUM — contract verification, new commands |

## Coordination Notes

- **Wave 1 is the foundation** — Everything else builds on it. It's the largest single item in the entire subsystem portfolio (~2 weeks).
- **Wave 1 has EXTREME file contention on session-do.ts** — It refactors `doSpawn` from Modal-hardwired to provider-agnostic. This is the biggest refactor in the entire plan. Schedule when session-do.ts has no other in-flight changes.
- **Wave 2 (contract) creates a new file** — No contention. Can start once the interface contract types are defined (end of Wave 1).
- **Waves 3-4 should NOT run in parallel with Wave 1** — They all touch the same sections of session-do.ts. Sequence: Wave 1 → Wave 3 → Wave 4.
- **Wave 5 (controller) creates new files** — Can start once the provider interface is stable (Wave 1 complete).
- **Best approach**: Dedicate a single developer or agent to Waves 1-4 in sequence. Don't parallelize within this subsystem.
