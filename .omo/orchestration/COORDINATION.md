# Multi-Agent Work Coordination

> Central dispatch for parallel agent execution across subsystems.
> Each agent writes its assignment here before starting. The orchestrator reads this to know who's doing what.

## State Protocol

Each agent **reads this file on start** to find its assignment, then updates its row when:
- Starting work: set `status = "in_progress"`, `claimed_at`
- Encountering a problem: set `status = "blocked"`, add note
- Completing work: set `status = "done"`, `completed_at`

The orchestrator scans this file to detect completion and dispatch follow-up waves.

## Current Dispatch Table

| Wave | Subsystem | Agent | Files | Status | Claimed At | Notes |
|------|-----------|-------|-------|--------|------------|-------|
| **Wave 1A** | identity-auth RBAC wiring | sisyphus-junior | `src/index.ts`, `src/lib/permissions.ts`, `test/teams-rbac.test.ts` | done | 2026-06-02 21:35 | completed_at 2026-06-02 22:23 |
| **Wave 1A** | secret-write-path team/env scopes | sisyphus-junior | `src/lib/secret-repo.ts`, `src/index.ts`, `test/secret-write-scopes.test.ts`, `test/schema-sql.ts` | done | 2026-06-02T22:17:00Z | |
| **Wave 1B** | governance audit wiring + debug gate | background agent (quick) | `src/index.ts`, `src/lib/debug-action-gate.ts` | in_progress | 2026-06-02 21:XX | bg_b93187d8 |
| **Wave 1B** | env-runtime doSpawn reads profile | background agent (deep) | `src/do/session-do.ts` | in_progress | 2026-06-02 21:XX | bg_6c3ee2ab |
| **Wave 2A** | api-key restrictions + limits | sisyphus-junior | `src/lib/auth.ts`, `src/index.ts`, `src/lib/api-key-restrictions.ts`, `src/lib/audit.ts`, `test/api-key-restrictions.test.ts` | done | 2026-06-02 | completed_at 2026-06-02 22:35 |
| **Wave 2A** | identity personal workspace fix | sisyphus-junior | `src/lib/resolve-context.ts`, `test/personal-workspace-race.test.ts` | done | 2026-06-02 | completed_at 2026-06-02 22:34 |
| **Wave 3A** | api-key safety gate | `src/lib/run-safety-gate.ts`, `src/index.ts` | unassigned | | Blocked by Wave 2A |
| **Wave 3B** | governance public API | `src/index.ts` (dozens of routes) | unassigned | | Blocked by Wave 3A |
| **Wave 4A** | sandbox provider interface | `src/lib/sandbox-provider/*`, `src/do/session-do.ts` | unassigned | | ⛔ NO parallel — extreme file contention |
| **Wave 5A** | governance webhooks | `src/lib/webhook-delivery.ts` | unassigned | | After Wave 3B |

## Agent Capability Routing

| Agent Type | Best For | Avoid |
|------------|----------|-------|
| **Opus/Claude Code** (this session) | Architecture decisions, code review, coordination, complex refactors (sandbox adapter) | Grunt work that should be farmed out |
| **Oh My Pi (task agent)** | Focused implementation tasks — single file or coherent set. Route via `category="quick"` or `category="deep"` | Multi-file refactors with high coordination cost |
| **Coding Agent (separate session)** | Large independent tracks (env runtime, public API) that need their own context window | Tasks that share contended files with in-flight work |
| **OpenCode plugins/hooks** | Not a worker — provides MCP tools, linting, formatting, git. Use as infrastructure, not as dispatch target. |

## Recommended Dispatch Pattern (Parallel Groups)

### Group A — Run NOW (all independent, no file overlap)
```
Agent 1: identity-auth Wave 1 (RBAC on routes)       → src/index.ts (+new requireCapability lines)
Agent 2: secret-write-path Wave 1 (team/env scopes)   → src/lib/secret-repo.ts, src/index.ts
Agent 3: governance Wave 1 (audit + debug gate)       → src/index.ts, src/lib/debug-action-gate.ts
Agent 4: environment-runtime Wave 1 (doSpawn profile) → src/do/session-do.ts
```

**File contention**: `src/index.ts` is touched by agents 1, 2, and 3 — but at different call sites (RBAC lines ~300-400, secret routes ~800-900, audit ~600-700). Merge will conflict on lines, not on logic. Use feature branches or sequential merge.

### Group B — After Group A completes
```
Agent 5: api-key Wave 1 (restrictions + limits)       → src/lib/auth.ts, src/index.ts
Agent 6: identity-auth Wave 2 (personal workspace)    → src/lib/resolve-context.ts
```

### Group C — After Group B completes
```
Agent 7: api-key Wave 2 (safety gate)                 → NEW: src/lib/run-safety-gate.ts
```

## Shared State Contract

Each agent working on these files MUST:
1. Read this file before starting (find your assignment)
2. Update status to `in_progress` with timestamp
3. Work on ONLY the files in your assignment
4. Append any blocking findings to Notes
5. Set status to `done` when complete
6. **NEVER modify files outside your assignment** without updating this file first

## Merge Order

To avoid conflicts on `src/index.ts`, merge in this order:
1. Agent 3 (governance audit — adds audit.log() calls, tiny changes)
2. Agent 2 (secret write path — extends route params, minimal)
3. Agent 1 (RBAC wiring — adds requireCapability lines at existing route handlers)
4. Agent 4 (env runtime — NO src/index.ts changes, just session-do.ts)
5. Agent 5 (api-key restrictions — adds new route params, moderate)

This minimizes merge conflicts — each agent adds different lines at different parts of the file.
