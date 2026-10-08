# API Key System (Least-Privilege) — Implementation Plan

## Status: ⚠️  Pre-Implementation (Design Complete)

**Build status**: ~50% done. 12 scopes, self-mint, expiry all work. Restrictions, limits, lifecycle, safety gate, and templates are unbuilt.

### Documents

| # | Document | Coverage |
|---|----------|----------|
| 1 | [Surface Mapping](01-surface-mapping.md) | All key surfaces: Better Auth apikey plugin, self-mint, scope enforcement, spawn flow |
| 2 | [Flow Analysis](02-flow-analysis.md) | Key creation, spawn auth, scope resolution, revocation paths |
| 3 | [Gap Analysis](03-gap-analysis.md) | 6 verified gaps with severity, root cause, fix direction |
| 4 | [Scoring](04-scoring.md) | 8 criteria, current score, target 9.5+ |
| 5 | [Design & Roadmap](05-design-and-roadmap.md) | Design decisions, wave plan (ordered safety gate first), effort |
| 6 | [Parallelization & Coordination](06-parallelization.md) | What can run in parallel with other subsystems |

### TL;DR

1. ✅ **12 scopes** — `sessions:*`, `runs:*`, `secrets:*`, `audit:read`, `environments:*`, `keys:mint`
2. ✅ **Self-mint** — `POST /api/me/api-key` with safe defaults (sessions+runs only)
3. ✅ **Mandatory 90-day expiry** — Enforced at mint time
4. ❌ **No restrictions/limits** — `restrictions_json` (repo allowlist, env restriction, agent-mode) and `limits_json` (per-run budget, concurrency cap) not wired
5. ❌ **No ordered safety gate** — Steps 4-13 of the spawn checklist unimplemented
6. ❌ **No key lifecycle** — No suspended/revoked states, no revocation cascade
7. ❌ **No key templates** — Read-only, Draft PR, CI repair, Eval runner keys

**Design refs**: `docs/design/background-agent-platform/03-api-keys/api-key-system-design.md`, `03-api-keys/key-scopes-and-restrictions.md`, `03-api-keys/api-key-spawn-flow.md`, `03-api-keys/key-lifecycle-and-incident-response.md`
