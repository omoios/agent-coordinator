# Parallelization & Coordination — API Key System

## Parallel Execution

| Wave | Can run with | File overlap |
|------|--------------|--------------|
| Wave 1: Restrictions + limits | Env Wave 1, Identity Wave 1 | `src/lib/auth.ts`, `src/index.ts` |
| Wave 2: Safety gate | Env Wave 2, Governance Wave 1 | `src/index.ts`, NEW: `src/lib/run-safety-gate.ts` |
| Wave 3: Key lifecycle | Env Wave 3, Governance Wave 2 | `src/lib/auth.ts`, `src/index.ts` |
| Wave 4: Templates + scopes | Anything | `src/lib/require-scope.ts` |

## File Contention

| File | Waves | Risk |
|------|-------|------|
| `src/index.ts` | 1, 2, 3 | HIGH — self-mint, spawn route, new lifecycle endpoints |
| `src/lib/auth.ts` | 1, 3 | MEDIUM — key config, lifecycle hooks |
| `src/do/session-do.ts` | 2 | MEDIUM — safety gate invoked before spawn |
| `src/lib/require-scope.ts` | 4 | LOW — new scope definitions |

## Coordination Notes

- **Wave 1 (restrictions) needs Phase 0.3 (entitlement enforce) first** — Because repo restrictions depend on repo entitlement being enforced.
- **Wave 2 (safety gate) depends on Wave 1** — The gate checks restrictions and limits. Without the data, the gate can't check.
- **Waves 1-2 are the critical path** for Public API (Phase 3). If Public API is the goal, focus here.
- **File contention on `src/index.ts`**: New self-mint restrictions in Wave 1, new safety gate route in Wave 2, new lifecycle endpoints in Wave 3. Sequence carefully or use feature flags.
