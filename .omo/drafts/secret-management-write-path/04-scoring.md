# Scoring — Secret Management Write Path

## Criteria

| # | Criterion | Score | Evidence |
|---|-----------|-------|----------|
| 1 | **Scope Resolution** — 6-level scope tuple with precedence (org→team→repo→environment→user→run) | 9 | Phase 4: scope tuple, precedence resolver, exclusions, all work. Scope injection at spawn works |
| 2 | **Value Versioning** — secret_versions table, rollback, key_version increment | 9 | Phase 4: version table, rollback API, audit trail on version changes |
| 3 | **Access Policies** — Per-capability allowlist enforcement at runtime injection | 8 | Phase 4 #1: spawn threads `[user, role, team]` principals. Policy narrowing works |
| 4 | **Write Path** — Can create secrets for all 6 scope types | 3 | Only org and repo scope writes work. Team/env/user/run-scoped secrets resolve but can't be created |
| 5 | **Lifecycle** — Status column (active/disabled/revoked) | 0 | No status column. Disable requires delete. |
| 6 | **MCP Protection** — Secret-shaped values in MCP env/headers are protected | 0 | MCP config validates shell metachars but passes through cred-like values unencrypted |
| 7 | **PROVIDER_API_KEYS** — Dynamic provider key list | 3 | Hardcoded 10-entry set. New providers silently skipped on decrypt failure |

**Overall**: **4.6/10** (weighted: Write Path and Scope Resolution are the most impactful)

## Target: 9.5+

| Fix | Expected Delta |
|-----|----------------|
| Write path for team/env/user scopes | +2.5 |
| Lifecycle status column | +1.0 |
| MCP env/headers protection | +0.8 |
| Dynamic PROVIDER_API_KEYS | +0.6 |
| **Projected** | **~9.5/10** |
