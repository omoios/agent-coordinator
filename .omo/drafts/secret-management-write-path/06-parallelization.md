# Parallelization & Coordination — Secret Management Write Path

## Parallel Execution

| Wave | Can run with | File overlap |
|------|--------------|--------------|
| Wave 1: Write path for team/env scopes | Identity Wave 1, API Key Wave 1 | `src/lib/secret-repo.ts`, `src/index.ts` |
| Wave 2: Lifecycle status | Anything | `src/db/app-schema.ts`, `src/lib/secret-repo.ts` |
| Wave 3: MCP protection | Anything | `src/lib/mcp-config.ts` |
| Wave 4: Dynamic provider keys | After Wave 1 | `src/lib/crypto.ts` |

## File Contention

| File | Waves | Risk |
|------|-------|------|
| `src/lib/secret-repo.ts` | 1, 2 | HIGH — both touch `set()` and `get*()` methods |
| `src/index.ts` | 1 | MEDIUM — new route params for scope |
| `src/db/app-schema.ts` | 2 | LOW — new status column |
| `src/lib/mcp-config.ts` | 3 | LOW — new scan logic |
| `src/lib/crypto.ts` | 4 | LOW — dynamic key list |

## Coordination Notes

- **Wave 1 is the most valuable piece** — It completes the Phase 4 scope model by enabling creation of team/env/user-scoped secrets. Without it, the scope tuple is read-only for non-org/repo scopes.
- **Wave 2 (lifecycle) is completely independent** — It's a new column and filter. No code dependency on Wave 1.
- **Wave 3 (MCP protection) is independent** — It only touches mcp-config.ts, which has no overlap with secret-repo.ts.
- **Wave 4 depends on understanding the current key list usage** — Do after Wave 1 to avoid changing crypto.ts while the write path is being modified.
- **The highest-value parallel group**: Wave 2 (lifecycle) + Wave 3 (MCP) + Identity Wave 1 (RBAC). All three touch different files and are completely independent.
