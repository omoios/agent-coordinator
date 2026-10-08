# Learnings — Secret Management Write Path (Wave 1)

## Changes Made

### `src/lib/secret-repo.ts`
- Extended `list()` options to accept `scopeType` and `scopeScopeId` for filtering by non-org/repo scope types (team/environment/user).
- Extended `delete()` options to accept `scopeType` and `scopeScopeId` for scope-targeted deletion.
- Added `scopeType` and `scopeId` to the `SecretListItem` return type columns.

### `src/index.ts`
- Extended `GET /api/secrets` to parse `?scope=team&teamId=xxx`, `?scope=environment&environmentProfileId=xxx`, `?scope=user&userId=xxx`.
- Extended `DELETE /api/secrets/:key` to parse the same scope params with FK validation (team must belong to org, environment_profile must belong to org, user must be org member).
- The `PUT /api/secrets/:key` handler already supported the new scope params from prior work.

### `test/schema-sql.ts`
- Added missing `status` column to `tenant_secret` table definition (needed by the Drizzle schema's lifecycle status work).

### `test/secret-write-scopes.test.ts`
- Added 11 new tests across 4 describe blocks:
  - **FK validation** (3): verifies scope_type + scope_id are stored correctly in rows for team/environment/user secrets.
  - **List with scope** (2): verifies `list()` with `scopeType`/`scopeScopeId` returns only matching secrets, including scope metadata.
  - **Delete with scope** (4): scope-targeted deletion, org-only deletion fallback, non-existent scope combo returns false, environment-scoped deletion.
  - **Excluded repos with team/env** (2): excluded_repos is silently ignored for team-scoped secrets (org-only feature), positive control for org-level.

## Patterns
- `list()` options use `scopeType` + `scopeScopeId` naming to avoid collision with existing `scope` param (which accepts `"org" | "repo"`).
- `delete()` follows the same pattern.
- FK validation is at the REST layer only — the repo layer is polymorphic and accepts any scope type/id.
- The D1 schema has **no FK constraints** for the polymorphic scope_id (it's conceptual, enforced at write time by the REST handler).
- The `status` column was added by a separate lifecycle workstream — need to keep test schema in sync with app schema.

## Verification
- All 42 secret tests pass (31 existing + 11 new).
- No changes to `src/do/session-do.ts`, `src/lib/crypto.ts`, or `getEffectiveSecrets()`.
