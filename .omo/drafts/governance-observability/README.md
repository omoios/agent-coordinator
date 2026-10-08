# Governance & Observability — Implementation Plan

## Status: ⚠️  Pre-Implementation (Design Complete)

**Build status**: ~20% done. Durable run records + Run History page complete. Everything else (full audit, public API, webhooks, evals, memory, R2, OTel, billing) is unbuilt or partial.

### Documents

| # | Document | Coverage |
|---|----------|----------|
| 1 | [Surface Mapping](01-surface-mapping.md) | All governance surfaces: audit, API, webhooks, evals, memory, storage, OTel, billing |
| 2 | [Flow Analysis](02-flow-analysis.md) | End-to-end audit, public API call, webhook delivery, eval execution flows |
| 3 | [Gap Analysis](03-gap-analysis.md) | 10 verified gaps with severity, root cause, fix direction |
| 4 | [Scoring](04-scoring.md) | 8 criteria, current score, target 9.5+ |
| 5 | [Design & Roadmap](05-design-and-roadmap.md) | Design decisions, wave plan (cheapest first, foundational before advanced), effort |
| 6 | [Parallelization & Coordination](06-parallelization.md) | What can run in parallel with other subsystems |

### TL;DR

1. ✅ **Durable run records + events** — Postgres `agent_runs`/`agent_run_events`; flush on terminal transitions
2. ✅ **Run History page** — `/runs` + `/runs/$runId` routed; SDK `runs` resource
3. ❌ **Full audit coverage** — 4 of 11 event classes wired; 7 unaudited
4. ❌ **Positive debug-action gate** — Currently negative check (config-fragile)
5. ❌ **Public API surface** — No `/v1/agent-runs` endpoints
6. ❌ **Webhook system** — No webhook CRUD or delivery
7. ❌ **Internal Agent API** — No `/internal/runs/:id/bootstrap`
8. ❌ **Eval system** — No eval_definitions, eval_runs, verdicts
9. ❌ **Memory/policy/skill model** — No propose→approve flow
10. ❌ **R2 artifact storage** — No object storage wired
11. ❌ **OTel trace structure** — No trace_id/span_id through event model
12. ❌ **Billing rollup** — No per-key attribution or aggregation

**Design refs**: `docs/design/background-agent-platform/09-observability/audit-and-compliance.md`, `09-observability/billing-and-metering.md`, `09-observability/otel-and-events.md`, `08-evals/eval-system.md`, `08-evals/quality-gates.md`, `07-storage-memory-policies-skills/*`, `11-api-surface/*`
