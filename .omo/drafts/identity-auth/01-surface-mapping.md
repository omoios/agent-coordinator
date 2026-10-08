# Surface Mapping — Identity & Multi-Tenant Auth

## Layer 1: Better Auth Core

### User/Session/Account Tables (`src/db/auth-schema.ts:10-101`)

**Tables**: `user`, `session`, `account`, `verification`
- `session` has `activeOrganizationId` + `activeTeamId` columns
- `user` has admin-plugin columns (role, banned, banReason, banExpires)
- OAuth tokens encrypted at rest via Better Auth's built-in encryption

### Organization Plugin (`src/lib/auth.ts:52-73`)

**Config**: `organization:{teams:{enabled:true}}, ac, roles`
- `ac` = Access Control with `createAccessControl()` (declared, used for `requireCapability`)
- `roles` = owner/admin/member with per-resource permissions
- Personal workspace auto-created via `databaseHooks.user.create.after` (`auth.ts:126-155`)

### API Key Plugin (`src/lib/auth.ts:74-85`)

**Config**: `apiKey:{...}`
- `referenceId=userId`, `metadata.organizationId`
- Scopes on `key.permissions`
- Rate limit ENABLED (was disabled in initial audit; fixed)
- 90-day default expiry

## Layer 2: Middleware Chain

### `requireAuth` (`src/index.ts:~L204-362`)

**Priority**: x-api-key → Bearer (session token) → cookie
- API-key: re-checks membership every call, sets `principalKind='apiKey'`, `scopes=key.permissions`
- Bearer: looks up `session.token` in D1, sets `principalKind='user'`, `scopes=null` (full access)
- Cookie: fallback, same as Bearer

### `resolveContext` (`src/lib/resolve-context.ts`)

**Contract**:
```
Input: (db, userId, organizationId?, teamId?)
Output: { userId, organizationId, teamId? }
Errors: throws if org invalid, throws if team not in org
```

**Call sites**:
- `index.ts:302` — Bearer fast-path auth (teamId wired 2026-06-02)
- `index.ts:349` — Full session auth (teamId wired 2026-06-02)
- `index.ts:894` — Session ownership helper (no team needed)

## Layer 3: Capability/RBAC Gates

### `requireCapability` (`src/index.ts:~L374-390`, `src/lib/permissions.ts`)

**Currently wired on**: Secret routes (6 sites) + Environment routes (4 sites)
**Not wired on**: Session routes, run routes, key routes, member routes

### Capability Map (`src/lib/permissions.ts`)

| Resource | Owner | Admin | Member | Viewer |
|----------|-------|-------|--------|--------|
| `secret` | read_metadata, use_runtime, create, update, delete | read_metadata, create, update, delete | read_metadata | read_metadata |
| `environment` | read, use, create, update, delete | read, create, update, delete | read, use | read |
| `session` | (declared, unenforced) | | | |
| `run` | (declared, unenforced) | | | |
| `key` | (declared, unenforced) | | | |
| `member` | (declared, unenforced) | | | |
| `team` | (declared, unenforced) | | | |
| `billing` | (declared, unenforced) | | | |

## Layer 4: Teams

### Team Tables (`src/db/auth-schema.ts:197-300`)

**Tables**: `team`, `team_member`
- `teams.enabled:true` in `src/lib/auth.ts`
- CLI stub (`auth.ts` at root) declares `teams.enabled:false` — drift risk
- No team-membership auto-provisioning

### Session Team ID Flow

```
user sets active team via Better Auth /api/auth/set-active-team
  → session.activeTeamId stored in D1
  → resolveContext call reads it → passes as 4th arg
  → `withTeam()` validates team exists + user is member
  → AppContext.teamId populated
```
