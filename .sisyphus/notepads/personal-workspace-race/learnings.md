# Personal Workspace Race Condition Fix

## Strategy

Kept the signup hook (`auth.ts`) as primary — it creates the workspace via Better Auth's `api.createOrganization`.

In `resolveContext.ts`, the zero-membership fallback now:
1. **SELECT-before-INSERT**: First checks if a Personal Workspace with the user's slug + member record already exists
2. **TOCTOU safety net**: Catches UNIQUE constraint violation on `slug` if another path won the race between the SELECT and INSERT, then recovers by finding the winner's org
3. **Logs warnings**: Both `personal.workspace.already.exists` (detected via pre-check) and `personal.workspace.race.lost` (caught via constraint violation) are logged

## Files changed
- `src/lib/resolve-context.ts` — Added logger import + race-safe fallback logic
- `test/personal-workspace-race.test.ts` — New test suite (4 tests)

## Test coverage
- Single user with no memberships → creates one personal workspace
- Sequential calls from same user → reuses same org
- Concurrent (Promise.all) calls from same user → exactly one org survives
- Invited user with existing org → no personal workspace created

## Verification
- New test: `npx vitest run test/personal-workspace-race.test.ts` — 4/4 pass
- Existing test: `npx vitest run test/teams-rbac.test.ts` — 18/18 pass (no regression)
