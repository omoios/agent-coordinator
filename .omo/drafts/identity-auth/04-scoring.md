# Scoring — Identity & Multi-Tenant Auth

## Scoring Methodology
Each criterion scored 0–10 based on current codebase state.
- **0**: Feature missing or completely broken
- **3**: Partial implementation, known gaps
- **7**: Working for primary case, edges unhandled
- **10**: Fully working, tested, documented, no gaps

## Criteria

| # | Criterion | Score | Evidence |
|---|-----------|-------|----------|
| 1 | **Better Auth Integration** — BA core, orgs, teams, members, invitations work | 9 | Core + org + team plugins enabled; signup, login, session, org switch all work |
| 2 | **Org Tenant Isolation** — Every query filtered by org; DO ID scoped | 10 | `organization_id` FK on all tables; `resolveSessionAndDo` asserts org match; DO ID is `${org}:${session}` |
| 3 | **Team Context Threading** — teamId populated through request lifecycle | 9 | `resolveContext` passes teamId; `c.set("teamId")` at both auth call sites. Fail-closed on stale team |
| 4 | **RBAC Enforcement** — requireCapability on ALL routes | 5 | Only secret + environment routes gated. Session/run/key/member routes have no role check |
| 5 | **Personal Workspace** — Auto-created on signup, no race conditions | 6 | Works for happy path. Two auto-create paths can race/duplicate |
| 6 | **API Key Auth** — x-api-key with membership re-verification, scope extraction | 9 | Re-checks membership every call; extracts scopes; grandfathered keys handled |
| 7 | **Team Membership** — Auto-provisioning, validation, lifecycle | 4 | Teams enabled, team_member table exists, but no auto-provisioning. Manual test fixtures |

**Overall**: **7.4/10** (weighted by production risk: Tenant Isolation and Auth Integration get highest weight)

## Target: 9.5+

| Fix | Criteria | Expected Delta |
|-----|----------|----------------|
| Wire requireCapability on all routes | #4 (5→10) | +1.8 |
| Fix personal workspace race | #5 (6→10) | +0.6 |
| Add team membership auto-provisioning | #7 (4→9) | +0.8 |
| Fix CLI stub drift | (maintenance) | +0.1 |
| **Projected** | | **~9.7/10** |
