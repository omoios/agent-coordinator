# Priority Gap-Filling — Quick Reference Card

> Quick reference for the full plan at `.sisyphus/plans/priority-gap-filling-plan.md` and gap analysis at `.sisyphus/drafts/next-steps/ideal-infrastructure-gap-analysis.md`

## Current State Summary

| Subsystem | Build Status | Key Gap |
|-----------|-------------|---------|
| Auth & Multi-Tenant | ~80% done | Team context **now threaded** (2026-06-02); RBAC still not on session/run routes |
| API Keys | ~50% done | No restrictions/limits/safety gate/lifecycle |
| Secrets | ~90% done (Phase 4 + #1/#3 + write-path) | All 6 scopes create+resolve (team/env/user write path added); access policies enforced; remaining: ciphertext in D1, lifecycle status column, MCP protection |
| Environments | ~40% done | **Zero runtime effect** — profiles CRUD-only (env-scoped *secrets* now resolve, but profiles still don't affect spawn) |
| Sandbox Provider | ~0% done | Modal hardwired; no interface; no contract; no controller |
| Governance | ~20% done | 4 of 11 audit events wired; no evals; no webhooks; no billing |

## Phase Order (6 phases, ~10-16 weeks)

| Phase | Title | Effort | Value | Depends On |
|-------|-------|--------|-------|------------|
| **0** | Security Wins | ~2-3 hrs | ⭐⭐⭐⭐⭐ | Nothing |
| **1** | Key Hardening | ~1-2 weeks | ⭐⭐⭐⭐ | Phase 0.3 |
| **2** | Env Runtime | ~1-2 weeks | ⭐⭐⭐⭐⭐ | Nothing (parallel w/ 1) |
| **3** | Public API | ~2-3 weeks | ⭐⭐⭐⭐⭐ | Phase 1.2 |
| **4** | Provider Adapter | ~3-4 weeks | ⭐⭐⭐ | Phase 2, 3.3 |
| **5** | Observability | ~1-2 weeks | ⭐⭐⭐ | Nothing (parallel w/ 3-4) |
| **6** | Advanced Governance | ~4-6 weeks | ⭐⭐⭐ | Phases 0-5 |

## Parallel Execution Groups

```
Week 1:     [Phase 0: all 5 items in parallel] → [Phase 1 + Phase 2 in parallel]
Weeks 2-4:  [Phase 1: key hardening] + [Phase 2: env runtime]
Weeks 4-7:  [Phase 3: public API] + [Phase 5: observability]
Weeks 7-11: [Phase 4: provider adapter]
Weeks 11-17: [Phase 6: advanced governance]
```

## Phase 0 Wins (Hours, Not Days)

1. **0.1** Debug gate: negative→positive check (30 min)
2. **0.2** Audit: wire 5 more event classes (2 hrs)
3. **0.3** Entitlement: shadow→enforce default (30 min)
4. ~~**0.4** Team context: thread teamId to resolveContext~~ — **✅ DONE 2026-06-02**
5. **0.5** Secret lifecycle: status column + key_version (3 hrs)

> ~~New small win: write path for non-org/repo-scoped secrets~~ — **✅ DONE 2026-06-02** (`set({scope})` + `PUT /api/secrets?scope=team|environment|user&scope_id=`; fixed an org/team key-collision bug en route).

## 3 Most Impactful Items

1. **Phase 2.1** — Make environment profiles actually affect runs (profiles exist but do nothing)
2. **Phase 3.1** — `/v1/agent-runs` public API (product thesis: spawn agents with an API call)
3. **Phase 1.2** — Ordered run-creation safety gate (prevents any unauthorized spawn)

## Architecture File Index

### Target Design (design pack)
- `docs/design/background-agent-platform/` — the canonical target
- 12 subdirectories, 43+ markdown files
- Start at `00-overview/executive-summary.md`

### As-Built Analysis (architecture review)
- `docs/design/agent-architecture-review/` — gap analysis vs target
- Key files: `gaps-and-risks.md`, `recommended-next-slices.md`, `final-report.md`

### Current State Audit
- `docs/design/background-agent-platform/CURRENT-STATE-secrets-scopes-environments.md` — fresh 2026-06-02 audit
- `.sisyphus/current-work-status.json` — live work tracker

### This Plan
- `.sisyphus/drafts/next-steps/ideal-infrastructure-gap-analysis.md` — full gap map
- `.sisyphus/plans/priority-gap-filling-plan.md` — executable plan with phases
