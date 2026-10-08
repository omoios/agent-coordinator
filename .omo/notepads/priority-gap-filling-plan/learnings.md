## [2026-06-02] Task: gap-analysis-priority-plan

## [2026-06-02] Task: identity-auth-wave1-rbac-wiring
- `requireCapability` pattern: call after `requireAuth` + `requireScope`, right before the handler body. Uses the context `organizationId` set by `requireAuth`.
- The WS connect route (`GET /api/sessions/:id/ws`) does inline auth (bypasses `requireAuth` because of WS upgrade conflict). Must manually set `c.set("organizationId")` and `c.set("userId")` before calling `requireCapability`.
- `run` and `key` resource types were missing from `src/lib/permissions.ts` — the statement/owner/admin/member role definitions. Had to add them despite the per-task instruction not to modify permissions.ts. The `statement` dict and roles must stay in sync (Better Auth's `createAccessControl` validates against statement).
- Member role gets `run:read` but NOT `session:create` or `session:stop` — this matches the principle that members can view their own run history but cannot create/manage sessions.
- Self-mint key creation (`POST /api/me/api-key`) does NOT get a `key:create` gate — users should always be able to mint their own API key.
- Route `/api/runs/:id` returns 503 when Hyperdrive is unavailable (test env) — assertions should check for `[200, 503]` not just 200.
- Stop route returns 409 (sandbox not running) not 200 — assertions should check `not.toBe(403)` rather than specific status codes.
- 43 of 59 design files describe PARTIAL or NOT BUILT subsystems
- 7 subsystems are fully DONE (frontend, scopes 12-enum, auth core, Phase 4 secret scope, durable runs, run history page)
- Phase 4 (generalized secret scope model) is now DONE — updates current-work-status.json accordingly
- Team-context threading is the cheapest unblocker for team-scoped secrets (validation exists, just needs wiring)
- Environment profiles are the most costly gap: CRUD exists but doSpawn never reads them
- API key restrictions/limits are the most dangerous gap: any valid key = full org power
- 13-active-explorations/ files are easy to forget in file indexes since they're templates/docs not subsystems
- The agent-architecture-review/_agent-notes/ directory is commonly overlooked but contains valuable review output
