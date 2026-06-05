# Implementation Plan: Organization CRUD Endpoints

**Parent**: [2026 org-crud — No org CRUD endpoints](../gaps-and-issues.md#2026-org-crud--no-org-crud-endpoints)
**Also covered by**: [2026 org-settings — Static, no Better Auth org API](../gaps-and-issues.md#2026-org-settings--static-no-better-auth-org-api)

**Date**: 2026-06-04

---

## Executive Summary

Better Auth's `organization` plugin already mounts all standard org CRUD endpoints under `/api/auth/organization/*` — but the frontend never calls them, and there are zero custom wrapper endpoints. This plan covers: (A) what Better Auth already provides, (B) which custom wrapper endpoints to create for the frontend, and (C) how to consume them from the chat app.

**Recommendation**: Create 2 custom wrapper endpoints (`GET /api/org`, `PUT /api/org`) that proxy Better Auth's internal API but return a frontend-friendly shape. Frontend calls these wrappers (not raw Better Auth) so the control plane can add org-level logic later without changing the frontend.

---

## 1. Current State

### Backend: What Better Auth's Org Plugin Provides

In `/Users/kevinhill/Coding/Projects/agent-coordinator/src/lib/auth.ts` (line 72), Better Auth is configured with the `organization` plugin:

```typescript
organization({
  ac,
  roles: { owner, admin: adminRole, member: memberRole },
  teams: { enabled: true, maximumTeams: 50, allowRemovingAllTeams: false },
  sendInvitationEmail: async (data) => { /* sends via Resend */ },
}),
```

This auto-mounts REST endpoints under `/api/auth/*`, proxied through the catch-all at `src/index.ts` line 196:

```typescript
app.all("/api/auth/*", async (c) => {
  const auth = createAuth({ ... });
  return auth.handler(c.req.raw);
});
```

Better Auth auto-generates these org endpoints:

| Endpoint | Method | Purpose | Consumed by Frontend? |
|----------|--------|---------|----------------------|
| `/api/auth/organization/list` | GET | List orgs the user belongs to | ❌ |
| `/api/auth/organization/get-full-organization` | POST | Full org details (org + members + teams + invitations) | ❌ |
| `/api/auth/organization/create` | POST | Create a new org | ✅ (auto-created on signup via `databaseHooks`) |
| `/api/auth/organization/update` | POST | Update org name/logo/metadata | ❌ |
| `/api/auth/organization/delete` | POST | Delete an org | ❌ |
| `/api/auth/organization/set-active` | POST | Switch active org | ❌ |
| `/api/auth/organization/invite-member` | POST | Invite a user | ❌ |
| `/api/auth/organization/cancel-invitation` | POST | Cancel invitation | ❌ |
| `/api/auth/organization/accept-invitation` | POST | Accept invitation | ✅ (wired in `src/index.ts` lines 2316–2401) |
| `/api/auth/organization/reject-invitation` | POST | Reject invitation | ❌ |
| `/api/auth/organization/remove-member` | POST | Remove a member | ❌ |
| `/api/auth/organization/update-member-role` | POST | Change member role | ❌ |
| `/api/auth/organization/create-team` | POST | Create a team | ❌ |
| `/api/auth/organization/update-team` | POST | Update a team | ❌ |
| `/api/auth/organization/get-teams` | POST/GET | List teams | ❌ |

**All of these are verified to work** — they're exercised in `test/teams-rbac.test.ts`.

### Backend: Custom Org Endpoints

There are **zero** custom org endpoints in `src/index.ts`. The only org-related route is the signed-out invitation acceptance at `/api/invitations/:id` (line 2288+).

### Frontend: `control-plane.ts`

In `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/src/lib/control-plane.ts` (186 lines), there are **zero org-related functions**. Functions exist for auth, GitHub, and sessions — but nothing for `getOrg()`, `updateOrg()`, `listMembers()`, etc.

### Frontend: Org Settings Page

In `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/pages/settings/org.tsx`, the org summary card uses a hardcoded constant:

```typescript
const ORG = { name: "Automation Workz", plan: "demo", region: "default" };
```

No store import, no API call, no loading state.

### Database Schema

From `/Users/kevinhill/Coding/Projects/agent-coordinator/src/db/pg/auth-schema.ts` (lines 22–39):

```typescript
export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  image: text("image"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  role: text("role"),
  banned: boolean("banned").default(false),
  banReason: text("ban_reason"),
  banExpires: timestamp("ban_expires", { withTimezone: true }),
});
```

From `src/db/pg/auth-schema.ts` (lines 154–167):

```typescript
export const organization = pgTable("organization", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  logo: text("logo"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  metadata: text("metadata"),
});
```

The `organization.metadata` column is a JSON text field — can hold `kind`, `plan`, `region`, etc.

Additional tables: `member` (join table with `role`), `invitation` (pending invites), `team` (per-org teams), `memberOfTeam` (team membership).

---

## 2. Design Decision: Custom Wrapper vs Direct Better Auth Calls

### Option A: Frontend calls Better Auth endpoints directly

- ✅ Zero backend work
- ✅ Already tested
- ❌ Better Auth uses `POST` for everything (even reads)
- ❌ Response shapes are Better Auth's, not ours — frontend hardcodes against library internals
- ❌ No place to add org-level authorization logic, caching, or enrichment

### Option B: Create 2 custom wrapper endpoints

- ✅ Frontend-friendly shape (GET instead of POST for reads)
- ✅ Can add authorization, caching, validation logic
- ✅ Can combine Better Auth data with app-specific data (org plan/region from metadata, usage stats)
- ✅ Backend can evolve without breaking the frontend contract
- ❌ Small backend effort (~60 lines)

**Recommendation: Option B** — create `GET /api/org` and `PUT /api/org`. For member/team management, the frontend calls Better Auth endpoints directly (those have no custom logic needed).

---

## 3. Implementation Plan — Step by Step

### Phase 1: Add Custom Org Wrapper Routes (Backend)

**Who**: Backend dev
**Files**: `/Users/kevinhill/Coding/Projects/agent-coordinator/src/index.ts`
**Effort**: Small (~70 lines)

Import the `auth` context needed to call Better Auth internals. The catch-all `app.all("/api/auth/*", ...)` at line 196 already creates `auth` — but for custom endpoints we need to call Better Auth's server API directly.

**Step 1a: Add a helper to get the auth instance inside a route**

The existing pattern at line 196 creates `auth` from `createAuth()`. Add a helper function (or inline it) so custom routes have access to `auth.api` methods:

```typescript
// Near line 196, or extract as a helper:
function getAuth(c: Context<{ Bindings: Bindings }>) {
  return createAuth({
    HYPERDRIVE: c.env.HYPERDRIVE,
    BETTER_AUTH_SECRET: c.env.BETTER_AUTH_SECRET,
    BETTER_AUTH_URL: c.env.BETTER_AUTH_URL,
    RESEND_API_KEY: c.env.RESEND_API_KEY,
    GITHUB_CLIENT_ID: c.env.GITHUB_CLIENT_ID,
    GITHUB_CLIENT_SECRET: c.env.GITHUB_CLIENT_SECRET,
    ALLOW_LOCAL_ORIGIN: c.env.ALLOW_LOCAL_ORIGIN,
    ALLOWED_ORIGINS: c.env.ALLOWED_ORIGINS,
    AUTUMN_SECRET_KEY: c.env.AUTUMN_SECRET_KEY,
    BILLING_ENABLED: c.env.BILLING_ENABLED,
  });
}
```

> **Note**: `createAuth()` currently returns `ReturnType<typeof betterAuth>` — the `api` property methods (`getFullOrganization`, `updateOrganization`, etc.) are accessible via `auth.api.getFullOrganization(...)`. These take `{ headers, body }` and forward the session cookie from the request.

**Step 1b: `GET /api/org` — Return org summary**

Insert after line 170 (`/api/config`) or near the other `/api/me` routes:

```typescript
app.get("/api/org", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;

  const organizationId = c.get("organizationId");
  const db = getPgDb(c.env.HYPERDRIVE.connectionString);

  // Fetch org from Postgres
  const org = await db.query.organization.findFirst({
    where: eq(organization.id, organizationId),
  });
  if (!org) {
    return c.json({ error: "Organization not found" }, 404);
  }

  // Parse metadata JSON (plan, region, etc.)
  let metadata: Record<string, string> = {};
  if (org.metadata) {
    try { metadata = JSON.parse(org.metadata); } catch { /* ignore */ }
  }

  // Count members
  const memberCount = await db
    .select({ count: sql<number>`count(*)` })
    .from(member)
    .where(eq(member.organizationId, organizationId))
    .then(r => Number(r[0]?.count ?? 0));

  return c.json({
    id: org.id,
    name: org.name,
    slug: org.slug,
    logo: org.logo,
    createdAt: org.createdAt,
    memberCount,
    plan: metadata.plan ?? "demo",
    region: metadata.region ?? "default",
    kind: metadata.kind ?? "personal",
  });
});
```

**Response shape**:

```json
{
  "id": "uuid",
  "name": "Automation Workz",
  "slug": "automation-workz",
  "logo": null,
  "createdAt": "2025-01-15T10:00:00.000Z",
  "memberCount": 5,
  "plan": "pro",
  "region": "us-east",
  "kind": "business"
}
```

**Step 1c: `PUT /api/org` — Update org name and metadata**

```typescript
import { z } from "zod";
// (zod available as dependency — used in other route validators)

const updateOrgSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  plan: z.string().optional(),
  region: z.string().optional(),
});

app.put("/api/org", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;

  const organizationId = c.get("organizationId");
  const userId = c.get("userId");

  // Must be owner to update org
  const db = getPgDb(c.env.HYPERDRIVE.connectionString);
  const membership = await db.query.member.findFirst({
    where: and(
      eq(member.organizationId, organizationId),
      eq(member.userId, userId),
    ),
  });
  if (!membership || membership.role !== "owner") {
    return c.json({ error: "Only organization owners can update org settings" }, 403);
  }

  const body = updateOrgSchema.parse(await c.req.json());

  // Fetch existing org to merge metadata
  const existing = await db.query.organization.findFirst({
    where: eq(organization.id, organizationId),
  });
  if (!existing) return c.json({ error: "Organization not found" }, 404);

  let existingMetadata: Record<string, string> = {};
  if (existing.metadata) {
    try { existingMetadata = JSON.parse(existing.metadata); } catch { /* ignore */ }
  }

  const mergedMetadata: Record<string, string> = {
    ...existingMetadata,
    ...(body.plan !== undefined ? { plan: body.plan } : {}),
    ...(body.region !== undefined ? { region: body.region } : {}),
  };

  const updates: Record<string, unknown> = {};
  if (body.name !== undefined) updates.name = body.name;
  updates.metadata = JSON.stringify(mergedMetadata);

  await db.update(organization)
    .set(updates)
    .where(eq(organization.id, organizationId));

  // Audit the change
  const audit = createAuditLogger(db, c.get("correlation")?.trace_id);
  audit.logAsync({
    organizationId,
    userId,
    action: AuditActions.ORG_UPDATED,
    targetType: "organization",
    targetId: organizationId,
    metadata: JSON.stringify({ updated: Object.keys(updates) }),
  });

  // Return updated org
  const updated = await db.query.organization.findFirst({
    where: eq(organization.id, organizationId),
  });

  let updatedMetadata: Record<string, string> = {};
  if (updated?.metadata) {
    try { updatedMetadata = JSON.parse(updated.metadata); } catch { /* ignore */ }
  }

  return c.json({
    id: updated!.id,
    name: updated!.name,
    slug: updated!.slug,
    logo: updated!.logo,
    createdAt: updated!.createdAt,
    plan: updatedMetadata.plan ?? "demo",
    region: updatedMetadata.region ?? "default",
    kind: updatedMetadata.kind ?? "personal",
  });
});
```

**Step 1d: Add `ORG_UPDATED` to `AuditActions`**

In `/Users/kevinhill/Coding/Projects/agent-coordinator/src/lib/audit.ts` (line 16–47), add:

```typescript
ORG_UPDATED: "organization.updated",
```

### Phase 2: Add `requireScope("org:write")` Scope (Optional)

If API key restrictions (in `/Users/kevinhill/Coding/Projects/agent-coordinator/src/lib/api-key-restrictions.ts`) should gate org write operations, add a scope check. Verify `org:read` and `org:write` scopes exist in the scope taxonomy (`src/lib/require-scope.ts`). Add them if missing.

### Phase 3: Wire to Member/Team Endpoints (Call Better Auth Directly)

For member and team management, the frontend calls Better Auth endpoints directly. These have no custom logic and work as-is.

| Action | Endpoint | Method | Body |
|--------|----------|--------|------|
| List members | `/api/auth/organization/get-full-organization` | POST | `{}` (includes members in response) |
| Invite member | `/api/auth/organization/invite-member` | POST | `{ email, role, teamId? }` |
| Remove member | `/api/auth/organization/remove-member` | POST | `{ memberIdOrEmail }` |
| Update member role | `/api/auth/organization/update-member-role` | POST | `{ memberId, role }` |
| List teams | `/api/auth/organization/get-teams` | POST | `{}` |
| Create team | `/api/auth/organization/create-team` | POST | `{ name }` |

**Important**: Better Auth endpoints use session cookies for auth. The `api()` helper in `control-plane.ts` already sends `credentials: "include"`, so these just work.

### Phase 4: Add Org API Functions to `control-plane.ts`

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/src/lib/control-plane.ts`
**Effort**: Small (~70 lines)

Add after the GitHub functions (after line 186):

```typescript
// ── Organization ──────────────────────────────────────────────────────────

export interface OrgSummary {
  id: string;
  name: string;
  slug: string;
  logo: string | null;
  createdAt: string;
  memberCount: number;
  plan: string;
  region: string;
  kind: string;
}

/** Fetch the active org's summary. Calls the custom wrapper (GET, not POST). */
export function getOrg(): Promise<OrgSummary> {
  return api<OrgSummary>("/api/org");
}

/** Update the active org's name, plan, and/or region. */
export function updateOrg(input: {
  name?: string;
  plan?: string;
  region?: string;
}): Promise<OrgSummary> {
  return api<OrgSummary>("/api/org", {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

/** List members of the active org via Better Auth's get-full-organization. */
export interface OrgMember {
  id: string;
  userId: string;
  name: string;
  email: string;
  image: string | null;
  role: string;
  createdAt: string;
}

interface GetFullOrgResponse {
  organization: Record<string, unknown>;
  members: OrgMember[];
  teams: Record<string, unknown>[];
}

export function listMembers(): Promise<OrgMember[]> {
  return api<GetFullOrgResponse>(
    "/api/auth/organization/get-full-organization",
    { method: "POST", body: JSON.stringify({}) },
  ).then(r => r.members);
}

export interface OrgTeam {
  id: string;
  name: string;
  createdAt: string;
  memberCount?: number;
}

export function listTeams(): Promise<OrgTeam[]> {
  return api<{ teams: OrgTeam[] }>(
    "/api/auth/organization/get-teams",
    { method: "POST", body: JSON.stringify({}) },
  ).then(r => r.teams);
}

export function inviteMember(input: {
  email: string;
  role: string;
  teamId?: string;
}): Promise<unknown> {
  return api("/api/auth/organization/invite-member", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function removeMember(memberIdOrEmail: string): Promise<unknown> {
  return api("/api/auth/organization/remove-member", {
    method: "POST",
    body: JSON.stringify({ memberIdOrEmail }),
  });
}

export function updateMemberRole(memberId: string, role: string): Promise<unknown> {
  return api("/api/auth/organization/update-member-role", {
    method: "POST",
    body: JSON.stringify({ memberId, role }),
  });
}

export function createTeam(name: string): Promise<unknown> {
  return api("/api/auth/organization/create-team", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export function setActiveOrg(organizationId: string): Promise<unknown> {
  return api("/api/auth/organization/set-active", {
    method: "POST",
    body: JSON.stringify({ organizationId }),
  });
}
```

### Phase 5: Add Schema Type to OpenAPI Spec

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/src/openapi-document.ts`

Add `OrgSummary` to the schemas section and register the two new paths (`/api/org` GET + PUT).

### Phase 6: Add Tests

**File options**:
- Add to existing `/Users/kevinhill/Coding/Projects/agent-coordinator/test/teams-rbac.test.ts`
- Or new file `/Users/kevinhill/Coding/Projects/agent-coordinator/test/org-crud.test.ts`

Test cases:
- `GET /api/org` returns 200 with org summary for authenticated owner
- `GET /api/org` returns 403 for non-owner member
- `GET /api/org` returns 401 for unauthenticated request
- `PUT /api/org` updates org name successfully
- `PUT /api/org` updates metadata (plan, region) via the metadata JSON column
- `PUT /api/org` rejects non-owner with 403
- `PUT /api/org` validates input with Zod (empty name rejected)
- `listMembers()` returns members array from Better Auth endpoint
- `inviteMember()` creates pending invitation
- `createTeam()` creates team within the org

---

## 4. File Inventory

| File | Phase | Change Description |
|------|-------|-------------------|
| `src/index.ts` (`/Users/kevinhill/Coding/Projects/agent-coordinator/src/index.ts`) | 1 | Add `GET /api/org` and `PUT /api/org` routes (~70 lines) |
| `src/lib/audit.ts` (`/Users/kevinhill/Coding/Projects/agent-coordinator/src/lib/audit.ts`) | 1 | Add `ORG_UPDATED: "organization.updated"` to `AuditActions` (1 line) |
| `packages/chat/src/lib/control-plane.ts` (`/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/src/lib/control-plane.ts`) | 4 | Add 8 org functions + 4 types (~70 lines) |
| `src/openapi-document.ts` (`/Users/kevinhill/Coding/Projects/agent-coordinator/src/openapi-document.ts`) | 5 | Add `OrgSummary` schema, register `/api/org` paths |
| `test/teams-rbac.test.ts` or `test/org-crud.test.ts` | 6 | Integration tests for new endpoints |

---

## 5. Dependencies and Ordering

| Step | Depends On | Effort | Risk |
|------|-----------|--------|------|
| Phase 1: Backend routes | None (standalone) | Small | Low — additive, no existing route affected |
| Phase 2: Scope check | Phase 1 (routes exist) | Trivial | Low |
| Phase 3: Member/team endpoints | None (Better Auth built-in) | Zero backend work | None |
| Phase 4: Frontend functions | Phases 1+3 (endpoints exist) | Small | Low — additive to control-plane.ts |
| Phase 5: OpenAPI spec | Phase 1 (routes exist) | Small | Low |
| Phase 6: Tests | Phase 1 (routes exist) | Small | Low |

---

## 6. Verification Checklist

- [ ] `GET /api/org` returns 200 with `name`, `slug`, `memberCount`, `plan`, `region`, `kind`
- [ ] `GET /api/org` returns 401 without auth
- [ ] `GET /api/org` returns 403 for non-owner member (if scope check added)
- [ ] `PUT /api/org` returns updated org with new name
- [ ] `PUT /api/org` with `{ plan: "pro" }` persists to `organization.metadata`
- [ ] `PUT /api/org` with `{ name: "", plan: "pro" }` returns validation error
- [ ] `PUT /api/org` returns 403 for non-owner member
- [ ] `PUT /api/org` audit record written (check `audit_log` table)
- [ ] `listMembers()` returns members with `userId`, `name`, `email`, `role`
- [ ] `inviteMember()` triggers invitation email via Resend
- [ ] `createTeam()` creates team with correct `organizationId`
- [ ] `removeMember()` removes member from org
- [ ] `setActiveOrg()` updates session's `activeOrganizationId`
- [ ] `control-plane.ts` functions pass `credentials: "include"` (session cookie)
- [ ] OpenAPI spec documents both new endpoints with correct schemas
- [ ] All tests pass (`npx vitest run`)

---

## 7. Deferred / Future Work

| Feature | Reason Deferred | Tracking |
|---------|----------------|----------|
| `DELETE /api/org` | Dangerous — needs safeguards, data migration plan | Future feature |
| Org logo upload | Needs file upload endpoint + R2 storage | Future feature |
| Org deletion cascade | Needs to clean up sessions, secrets, runs | Future feature |
| Bulk invite UI | Invite multiple members at once | Future org-settings iteration |
| Team member management UI | Add/remove members from teams | Future |
| Billing plan change UI | Gated behind billing launch | See billing project |
| Multi-org switcher in nav | Not needed for v1 | Future org-settings iteration |
