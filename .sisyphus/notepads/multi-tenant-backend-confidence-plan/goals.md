# Goals & Plan Structure

## Core Mission
Make every backend path multi-tenant for LLM provider credentials with no gaps.
Target: risk-weighted score >= 9.5/10 from 3.94/10 baseline.

## 5 Required Outcomes
- O1 Provider-neutral credential injection
- O2 Repo-scoped secret filtering
- O3 Observability and conflict detection
- O4 Eliminate shared-key SPOF
- O5 Production-grade error surfaces

## 14 Tasks Over 5 Waves
Wave 1 (parallel): T1 schema, T4 Modal isolation, T6 routing invariants, T7 observability
Wave 2 (blocked by W1): T2 repo API, T3 spawn injection, T5 write-auth, T9 errors
Wave 3 (blocked by W2): T8 smoke test, T10 audit tests, T11 CI
Wave 4 (blocked by W3): T12 evidence audit, T13 adversarial verification
Wave 5 (blocked by all): T14 docs/scorecard

## Guardrails
- No RBAC redesign
- No per-tenant Modal secrets
- No client-side encryption
- No unrelated chat work
- Port from multi-tenant-model-analysis but revalidate everything
- Evidence in .sisyphus/evidence/ for every task
