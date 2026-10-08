# Scoring — Governance & Observability

## Criteria

| # | Criterion | Score | Evidence |
|---|-----------|-------|----------|
| 1 | **Audit Coverage** — All 11+ event classes wired to audit_log | 3 | 4 of 11 wired. `AuditActions` constants defined but mostly unused. |
| 2 | **Debug-Action Gate** — Positive, config-safe production gate | 3 | Exists but uses negative check (config-fragile). |
| 3 | **Durable Runs** — Run records and events survive DO reclamation | 9 | Postgres `agent_runs`/`agent_run_events`. Flush on terminal transitions. Queryable at `GET /api/runs`. |
| 4 | **Run History UI** — Web page showing runs with costs | 8 | `/runs` + `/runs/$runId` routed. SDK exists. Diff viewer is placeholder. |
| 5 | **Public API** — /v1/agent-runs endpoints | 0 | No public API surface. |
| 6 | **Webhooks** — Webhook CRUD, delivery, retry, signing | 0 | Not started. |
| 7 | **Internal Agent API** — Sandbox bootstrap endpoint | 0 | Not started. |
| 8 | **Eval System** — Eval definitions, runs, verdicts | 0 | Not started. |
| 9 | **Memory/Policy/Skill** — Propose→approve flow | 0 | Not started. |
| 10 | **R2 Artifact Storage** — Logs, diffs in object storage | 0 | Not started. |
| 11 | **OTel Traces** — trace_id/span_id through event model | 0 | Not started. |
| 12 | **Billing Attribution** — Per-key usage, rollup | 1 | provider_usage exists but keyed by org/session only. No per-key. |

**Overall**: **2.0/10** (weighted: Public API and Audit get highest weight as product/security essentials)

## Target: 9.5+

| Fix | Expected Delta |
|-----|----------------|
| Full audit coverage (wire 7 more event classes) | +2.0 |
| Positive debug-action gate | +0.5 |
| Public API surface | +2.5 |
| Webhook system | +1.0 |
| Internal Agent API | +1.0 |
| Eval system | +1.0 |
| R2 artifact storage | +0.5 |
| Per-key billing attribution | +0.5 |
| Memory/policy/skill model | +0.3 |
| OTel trace structure | +0.2 |
| **Projected** | **~9.5/10** |
