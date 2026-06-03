# Parallelization & Coordination — Governance & Observability

## Parallel Execution

| Wave | Can run with | File overlap |
|------|--------------|--------------|
| Wave 1: Audit + debug gate | EVERYTHING (Phase 0 items) | `src/index.ts`, `src/lib/debug-action-gate.ts` |
| Wave 2: Per-key attribution | API Key Wave 1, Env Wave 1 | `src/db/app-schema.ts`, `src/do/session-do.ts` |
| Wave 3: Public API | Sandbox Wave 1, Env Wave 1 | `src/index.ts` (HIGH — dozens of new routes) |
| Wave 4: Webhooks | Env Wave 2, Identity Wave 2 | NEW: `src/lib/webhook-delivery.ts` |
| Wave 5: Internal Agent API | Sandbox Wave 2 | NEW: `/internal/runs/:id/bootstrap` |
| Wave 6: Billing rollup | After Wave 2 | NEW: billing tables |
| Wave 7: Eval system | After Wave 3 | NEW: eval tables, UI |
| Wave 8: R2 storage | After Wave 5 | `wrangler.jsonc` |
| Wave 9: Memory model | After Wave 7 | NEW: memory tables, UI |

## File Contention

| File | Waves | Risk |
|------|-------|------|
| `src/index.ts` | 1, 3 | HIGH — audit wiring + ~12 new public API routes |
| `src/do/session-do.ts` | 2 | MEDIUM — key_id threaded into usage |
| `src/db/app-schema.ts` | 2, 6, 7, 8 | MEDIUM — several schema additions over time |

## Coordination Notes

- **Wave 1 (audit + debug gate) is the highest-leverage item in the entire portfolio** — 2 hours of work, wires 7 audit event classes, and eliminates a config-fragile production gate. Do first, before anything else.
- **Wave 2 (per-key attribution) is independent and tiny (~2 hours)** — Do in parallel with Wave 1.
- **Wave 3 (public API) depends on API Key Wave 2** — The safety gate must exist before public API can accept external requests. This is the critical-path dependency.
- **Waves 1-2 (audit + attribution) together take ~1 day** — After these, Governance goes from 20% → 40% coverage with minimal effort.
- **Waves 7-9 (evals, R2, memory) are large and deferrable** — Only start after the public API and webhook infrastructure is stable.
- **Best parallel group**: Governance Waves 1-2 + Identity Wave 1 + API Key Wave 1 + Env Wave 1. All are independent and high value.
