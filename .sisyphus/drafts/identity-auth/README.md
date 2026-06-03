# Identity & Multi-Tenant Auth — Implementation Plan

## Status: ⚠️  Pre-Implementation (Design Complete)

**Build status**: ~80% done. Team context threaded (2026-06-02). RBAC partial. Two small gaps remain.

### Documents

| # | Document | Coverage |
|---|----------|----------|
| 1 | [Surface Mapping](01-surface-mapping.md) | All identity/auth layers: Better Auth, resolveContext, RBAC, session, middleware |
| 2 | [Flow Analysis](02-flow-analysis.md) | End-to-end auth flows: login, API key auth, team resolution, org switching |
| 3 | [Gap Analysis](03-gap-analysis.md) | 4 verified gaps with severity, root cause, fix direction |
| 4 | [Scoring](04-scoring.md) | 7 criteria, current score, target 9.5+ |
| 5 | [Design & Roadmap](05-design-and-roadmap.md) | Design decisions, sequenced work plan, effort |
| 6 | [Parallelization & Coordination](06-parallelization.md) | What can run in parallel with other subsystems |

### TL;DR

1. ✅ **Team context** — Threaded (2026-06-02): `index.ts:302`,`:349` pass `activeTeamId`. Fail-closed on stale team.
2. ❌ **RBAC enforcement gap** — `requireCapability` only on secret+environment routes. Session/run/key routes have no role check.
3. ❌ **Personal workspace race** — Two divergent auto-create paths (auth.ts hook vs resolveContext fallback) can race or create duplicates.
4. ❌ **Team membership auto-provisioning** — No auto-add on org join; tests manually insert `team_member`.

**Design refs**: `docs/design/background-agent-platform/01-product/actor-map.md`, `10-security/permission-model.md`, `12-data-models/conceptual-schema.md`
