# Flow Analysis — Identity & Multi-Tenant Auth

## Flow 1: User Login + Session Creation

```
User sends POST /api/auth/sign-in/email (or OAuth)
  → Better Auth verifies credentials
  → Creates session with default activeOrganizationId
  → session.activeTeamId = null (set by user later)
  → Returns session token
```

## Flow 2: API Key Authentication

```
Client sends x-api-key: aw_live_xxx
  → requireAuth checks key hash against D1
  → Sets principalKind='apiKey'
  → Sets scopes=key.permissions
  → Calls resolveContext with key's metadata.organizationId
  → AppContext: { userId, organizationId, teamId: null }
```

## Flow 3: Bearer Token Authentication

```
Client sends Authorization: Bearer <session_token>
  → requireAuth looks up session.token in D1
  → Reads session.activeOrganizationId + session.activeTeamId
  → Calls resolveContext(userId, activeOrganizationId, activeTeamId)
  → withTeam() validates team exists in org + user is team_member
  → Returns { userId, organizationId, teamId }
  → c.set("teamId", teamId)
```

## Flow 4: Fail-Closed Team Validation

```
User has stale session.activeTeamId (team deleted or membership revoked)
  → resolveContext with TeamId
  → withTeam() queries team_member for (userId, teamId)
  → No row found → throws "User is not a member of this team"
  → HTTP 403
  → User must clear active team via Better Auth before making new requests
```

## Flow 5: RBAC Capability Check

```
Request to secret/environment route
  → requireCapability(c, 'secret', 'update')
  → Reads c.get('member.role') from resolveContext
  → Looks up role → allowed actions in ROLE_STATEMENTS
  → If 'update' not in role's secret actions → 403
  → If action allowed → continue
```

## Flow 6: Personal Workspace Auto-Creation (RACE CONDITION)

```
Path A: auth.ts signup hook
  User signs up → databaseHooks.user.create.after fires
  → Creates "Personal Workspace" org
  → Creates member record

Path B: resolveContext fallback
  User has zero memberships → resolveContext detects
  → Creates "Personal Workspace" org
  → Creates member record

Race: If both fire near-simultaneously → two "Personal Workspace" orgs
```

## Flow 7: Org Switching

```
User POSTs to Better Auth /api/auth/set-active-organization
  → Updates session.activeOrganizationId
  → Clears session.activeTeamId
  → Next request picks up new org via requireAuth → resolveContext
```
