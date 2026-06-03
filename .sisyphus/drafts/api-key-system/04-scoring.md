# Scoring — API Key System

## Criteria

| # | Criterion | Score | Evidence |
|---|-----------|-------|----------|
| 1 | **Scope Enforcement** — 12 scopes enforced on route-level for API key principals | 8 | Scopes work for api-key principals; humans bypass (`scopes=null`). Grandfathered keys are an edge case |
| 2 | **Self-Mint** — Key creation with safe defaults, no-escalation | 9 | Default scopes are minimal (sessions+runs). Key can't escalate past own grant. 90-day default expiry |
| 3 | **Restrictions** — Repo allowlist, env restriction, agent-mode, model-route | 0 | No restrictions_json column, no enforcement |
| 4 | **Limits** — Per-run budget, concurrency cap | 0 | No limits_json column, no enforcement |
| 5 | **Safety Gate** — Ordered pre-spawn gate (scope→repo→env→budget→secrets→contract→tokens) | 0 | No gate exists. Spawn path skips steps 4-13 of checklist |
| 6 | **Lifecycle** — Active/suspended/expired/revoked states, revocation cascade | 2 | Expiry exists. No suspend/revoke. No cascade. |
| 7 | **Key Templates** — Read-only, draft PR, CI repair, eval runner | 0 | No templates |
| 8 | **Scope Taxonomy** — All designed scopes defined | 6 | 12 of ~20 designed scopes exist. Missing: repos:*, approve, evals:* |

**Overall**: **3.1/10** (weighted by production risk: Safety Gate and Restrictions get highest weight)

## Target: 9.5+

| Fix | Expected Delta |
|-----|----------------|
| restrictions_json + limits_json | +2.5 |
| Ordered safety gate | +2.5 |
| Key lifecycle + revocation cascade | +1.5 |
| Additional scopes (repos:*, approve) | +0.5 |
| Key templates | +0.3 |
| **Projected** | **~9.4/10** |
