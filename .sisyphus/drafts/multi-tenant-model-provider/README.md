# Multi-Tenant Model Provider Architecture — Comprehensive Analysis

## Status: ⚠️  Pre-Implementation (Research Complete)

**No production code changes have been committed.** The analysis below reflects the
current state of the codebase with partial fixes applied (see § Veracity Notes).

### Veracity Notes

This document set was verified against the actual codebase at commit `2e57727`.
Some gaps identified during research have already been addressed in uncommitted
working-tree changes. Each gap is marked with its resolution status:

| Status | Meaning |
|--------|---------|
| ❌ Open | Bug still exists in current worktree |
| ✅ Fixed (worktree) | Fix applied locally, not yet committed |
| 🟢 Fixed (committed) | Fix exists in a committed change |
| 🔷 Not a gap | Analysis was incorrect — feature already works |

### Documents

| # | Document | Coverage |
|---|----------|----------|
| 1 | [Surface Mapping](01-surface-mapping.md) | All 10 layers mapped with file paths, line numbers, data shapes |
| 2 | [Flow Analysis](02-flow-analysis.md) | End-to-end traces of every code path |
| 3 | [Gap Analysis](03-gap-analysis.md) | All 13 verified gaps with severity, root cause, fix direction |
| 4 | [Scoring](04-scoring.md) | 7+5 criteria, original score (7.0/10) vs adversarial score (4.43/10), target 9.5+ |
| 5 | [Design & Roadmap](05-design-and-roadmap.md) | Design decisions, wave plan, estimated effort |
| 6 | [Authorization Boundaries](06-authorization.md) | Threat model, current protections, remaining gaps |

### TL;DR

1. ✅ **Provider derivation** — Fixed. Provider is now derived from the model string
   (`session.model.split("/")[0]`). The five-layer Anthropic cascade is broken.
2. ✅ **OAuth gating** — Fixed. OAuth + Codex plugin only activate when model
   starts with `"openai/"`, not when a token env var merely exists.
3. ✅ **Tenant secrets delivery** — Fixed. `fetchTenantSecrets()` results are now
   attached to `createConfig.user_env_vars`.
4. ❌ **auth.json generic writer** — Missing. No script reads `FIREWORKS_API_KEY`
   et al. from env vars and writes them to OpenCode's credential store.
5. ❌ **Smoke test** — Missing. No endpoint or CLI to validate provider configs.
6. ❌ **`write-auth` auto-execution** — Missing. No `subprocess.run(["write-auth"])`
   on sandbox start.
7. 🔷 **Snapshot restore secrets** — Modal infra already supports `user_env_vars`
   on the restore path (not a gap).
