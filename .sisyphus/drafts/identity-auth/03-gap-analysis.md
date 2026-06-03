# Gap Analysis — Identity & Multi-Tenant Auth

## Gap 1: RBAC Enforcement Gap (Medium — ~1 week)

**Severity**: High — a `member` can create/stop sessions+runs with no role check.

**Root cause**: `requireCapability` is wired only on secret+environment routes (`index.ts:1325,1367,1462,1521,1544,1591,1607,1649,1676`). Session (`index.ts:~596-685`) and run (`index.ts:~933`) routes skip the capability check.

**Current evidence**:
- `src/lib/permissions.ts` defines `session`/`run`/`key`/`member`/`team`/`billing` resource actions with per-role permissions
- `src/index.ts` only calls `requireCapability(c, resource, action)` on secret and environment routes

**Fix direction**: Wire `requireCapability` on:
- Session create (`POST /api/sessions`): require `session:create`
- Session stop (`POST /api/sessions/:id/stop`): require `session:stop`
- Session connect (`GET /api/sessions/:id/connect`): require `session:read`
- Run list (`GET /api/runs`): require `run:read`
- API key mint (`POST /api/me/api-key`): require `key:create` (for admin minting)

**Design ref**: `10-security/permission-model.md`

## Gap 2: Personal Workspace Race (Small — ~1 day)

**Severity**: Medium — can create duplicate Personal Workspace orgs for the same user.

**Root cause**: Two independent auto-create paths:
1. `auth.ts:126-155`: Better Auth `databaseHooks.user.create.after` creates Personal Workspace on signup
2. `resolveContext.ts`: fallback creates Personal Workspace when user has zero memberships

**Current evidence**:
- `src/lib/auth.ts:126-155` — signup hook
- `src/lib/resolve-context.ts` — resolveContext fallback
- Both create org with same name logic, no dedup

**Fix direction**: Either:
- (A) Remove resolveContext fallback, rely solely on signup hook (but need to handle invited users who never signed up)
- (B) Add atomic `INSERT ... WHERE NOT EXISTS` or check before create in resolveContext

## Gap 3: Team Membership Auto-Provisioning (Small — ~1 day)

**Severity**: Low — manual test fixture, not a production concern yet.

**Root cause**: Teams enabled, team members table exists, but no code auto-adds a user to relevant teams when they join an org.

**Current evidence**:
- `test/teams-rbac.test.ts:188-258` manually inserts `team_member` rows
- No production code does this

**Fix direction**: Add Better Auth hooks or middleware that provisions team membership on org join (org-wide teams, or default team in org).

## Gap 4: CLI Stub Drift (Tiny — ~30 min)

**Severity**: Low — only affects regeneration.

**Root cause**: Root `auth.ts` declares `teams.enabled:false` and omits `ac`/`roles`, while `src/lib/auth.ts` has `teams.enabled:true` + ac+roles.

**Current evidence**:
- Root `auth.ts`: `teams:{enabled:false}` — no ac, no roles
- `src/lib/auth.ts:55`: `teams:{enabled:true}` — has ac, roles

**Fix direction**: Align stub to match live. Add a regeneration guard.
