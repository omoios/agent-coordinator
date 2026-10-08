# Parallelization & Coordination — Identity & Multi-Tenant Auth

## Parallel Execution

| Wave | Can run with | File overlap |
|------|--------------|--------------|
| Wave 1: RBAC wiring | API Key Wave 1, Env Wave 1 | `src/index.ts` (high — adds requireCapability to routes) |
| Wave 2: Personal workspace | Anything | `src/lib/resolve-context.ts`, `src/lib/auth.ts` |
| Wave 3: Team membership | After Wave 1 | `src/lib/auth.ts` |
| Wave 4: CLI stub | Anything | `auth.ts` (root) |

## File Contention

| File | Phases | Risk |
|------|--------|------|
| `src/index.ts` | Wave 1 | HIGH — adds new requireCapability calls to existing routes |
| `src/lib/permissions.ts` | Wave 1 | LOW — adds new resource actions |
| `src/lib/resolve-context.ts` | Wave 2 | LOW — adds dedup check |
| `src/lib/auth.ts` | Wave 2, 3 | MEDIUM — hooks, personal workspace logic |

## Coordination Notes

- **Wave 1 should go first** — RBAC is a security must-fix. It's independent of all other subsystems and can run in parallel with any Phase 1 or Phase 2 work.
- **Wave 2 (personal workspace) can merge any time** — It touches only resolve-context.ts and auth.ts, which are low-contention files.
- **After all 4 waves**: Identity/Auth is ~9.7/10. The only remaining work would be new role types or custom permission statements, which is product-driven, not infrastructure.
