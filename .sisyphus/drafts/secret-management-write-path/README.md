# Secret Management Write Path — Implementation Plan

## Status: ⚠️  Pre-Implementation (Design Complete)

**Build status**: ~85% done (Phase 4 core + follow-ups #1/#3). Scope tuple, versions, policies, access enforcement, team/env scope resolution all work. **Critical remaining gap: no write path for non-org/repo scopes.** Plus three smaller hardening gaps.

### Documents

| # | Document | Coverage |
|---|----------|----------|
| 1 | [Surface Mapping](01-surface-mapping.md) | All secret surfaces: schema, CRUD, scope tuple, versioning, policies, runtime delivery |
| 2 | [Flow Analysis](02-flow-analysis.md) | Write flows (create/set), read flows (getEffectiveSecrets), runtime injection path |
| 3 | [Gap Analysis](03-gap-analysis.md) | 4 verified gaps with severity, root cause, fix direction |
| 4 | [Scoring](04-scoring.md) | 6 criteria, current score, target 9.5+ |
| 5 | [Design & Roadmap](05-design-and-roadmap.md) | Design decisions, wave plan, effort |
| 6 | [Parallelization & Coordination](06-parallelization.md) | What can run in parallel with other subsystems |

### TL;DR

1. ✅ **Scope tuple** — `(scope_type, scope_id, exclusions)` with 6-level precedence
2. ✅ **Value versioning + rollback** — `secret_versions` table, rollback API
3. ✅ **Access policies** — Per-capability allowlist enforcement at runtime injection
4. ✅ **Team/env resolution** — `session.team_id`/`environment_profile_id` threaded through spawn
5. ❌ **Write path for non-org/repo scopes** — `set()` only writes `org`/`repo`. Team/env/user/run-scoped secrets resolve but can't be created. **THE CRITICAL GAP**
6. ❌ **Secret lifecycle status** — No active/disabled/revoked column
7. ❌ **MCP env/headers protection** — Secret-shaped values in MCP config unencrypted + unredacted
8. ❌ **Dynamic PROVIDER_API_KEYS** — Currently hardcoded 10-entry set

**Design refs**: `docs/design/background-agent-platform/04-secrets-byok-litellm/secrets-management.md`, `12-data-models/conceptual-schema.md`
