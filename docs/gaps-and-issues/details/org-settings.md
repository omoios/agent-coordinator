# Implementation Plan: Organization Settings Page

**Parent**: [2026 org-settings — Static, no Better Auth org API](../gaps-and-issues.md#2026-org-settings--static-no-better-auth-org-api)
**Also covers**: [2026 org-crud — No org CRUD endpoints](../gaps-and-issues.md#2026-org-crud--no-org-crud-endpoints)

**Date**: 2026-06-04

---

## 1. Source: `packages/chat/pages/settings/org.tsx`

**Path**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/pages/settings/org.tsx`
**Lines**: 110 total

### Full File Analysis

| Lines | Element | Has Handler? | Issue |
|-------|---------|-------------|-------|
| 1–23 | Imports + types | N/A | Imports `isBillingEnabled` from config, various `lucide-react` icons, UI components |
| 25–29 | **`ORG` constant** | ❌ Hardcoded | `{ name: "Automation Workz", plan: "demo", region: "default" }` — no real data |
| 31–55 | **`SECTIONS` array** | ❌ Partial | 10 nav items: Members, Teams, GitHub Installations, API Keys, Secrets, Models, Usage & Billing (conditional), Audit Logs, Retention Policy, Security |
| 37 | Members | ❌ | `href: "#"` — dead link |
| 38 | Teams | ❌ | `href: "#"` — dead link |
| 39–44 | GitHub Installations | ✅ | `href: "/onboarding/github"` — valid route |
| 45 | API Keys | ✅ | `href: "/settings/api-keys"` — valid route |
| 46 | Secrets | ✅ | `href: "/settings/secrets"` — valid route |
| 47 | Models | ✅ | `href: "/settings/models"` — valid route |
| 49–51 | Usage & Billing | Conditional | Hidden behind `isBillingEnabled()` — shows `href: "/settings/usage"` when enabled |
| 52 | Audit Logs | ✅ | `href: "/audit"` — valid route |
| 53 | Retention Policy | ❌ | `href: "#"` — dead link |
| 54 | Security | ❌ | `href: "#"` — dead link |
| 57–109 | **`OrgPage()` component** | ❌ | Pure render — no `useState`, `useEffect`, store import, or data fetching |
| 61–82 | Summary `<Card>` | ❌ | Shows `ORG.name`, `ORG.plan`, `ORG.region` — all hardcoded |
| 63–64 | Card header | ❌ | `CardTitle` = `ORG.name`, `CardDescription` = "Organization summary" |
| 67–80 | `dl` detail list | ❌ | 3-column grid: Organization name, Plan, Region — all from hardcoded constant |
| 84–106 | Sections `<Card>` | ❌ | Maps `SECTIONS` to link list — some valid, 4 dead (`href="#"`) |

### Key Observation

The page is a **pure render-only component** with:
- 1 hardcoded constant (`ORG`) for the org summary card
- 1 hardcoded array (`SECTIONS`) for the navigation links
- 0 data fetching, 0 state management, 0 API calls
- No `control-plane.ts` functions called
- 4 dead navigation links (Members, Teams, Retention Policy, Security)
- No loading/error states
- No type definition for what an "organization" looks like from the API

---

## 2. Current Architecture: Organization Data Flow

### What Exists on the Backend

#### Better Auth `organization` Plugin

Better Auth is configured with the `organization` plugin in `src/lib/auth.ts` (line 72):

```typescript
organization({
  ac,
  roles: { owner, admin: adminRole, member: memberRole },
  teams: { enabled: true, maximumTeams: 50, allowRemovingAllTeams: false },
  sendInvitationEmail: async (data) => { /* sends via Resend */ },
}),
```

This plugin **auto-mounts endpoints** under `/api/auth/*`. The exact set of endpoints depends on the Better Auth version but includes:

| Endpoint | Method | Purpose | Auto-Generated? |
|----------|--------|---------|----------------|
| `/api/auth/organization/list` | GET | List organizations the user belongs to | ✅ |
| `/api/auth/organization/get-full-organization` | GET | Full organization details + member count | ✅ |
| `/api/auth/organization/create` | POST | Create a new organization | ✅ |
| `/api/auth/organization/update` | POST | Update organization name/logo/slug | ✅ |
| `/api/auth/organization/delete` | POST | Delete an organization | ✅ |
| `/api/auth/organization/set-active` | POST | Switch active organization | ✅ |
| `/api/auth/organization/create-team` | POST | Create a team within the org | ✅ |
| `/api/auth/organization/update-team` | POST | Update a team | ✅ |
| `/api/auth/organization/get-teams` | POST/GET | List teams in the org | ✅ |
| `/api/auth/organization/invite-member` | POST | Invite a user to the org | ✅ |
| `/api/auth/organization/cancel-invitation` | POST | Cancel an invitation | ✅ |
| `/api/auth/organization/accept-invitation` | POST | Accept an invitation | ✅ |
| `/api/auth/organization/reject-invitation` | POST | Reject an invitation | ✅ |
| `/api/auth/organization/remove-member` | POST | Remove a member from the org | ✅ |
| `/api/auth/organization/update-member-role` | POST | Change a member's role | ✅ |

**These are verified to work** — they're used in `test/teams-rbac.test.ts` (lines 369–399).

#### Organization Table Schema (Postgres `organization` table)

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

| Column | Type | Notes |
|--------|------|-------|
| `id` | `text` (PK) | UUID — auto-generated by Better Auth |
| `name` | `text` (NOT NULL) | Display name, e.g. "Automation Workz" |
| `slug` | `text` (UNIQUE, NOT NULL) | URL-friendly identifier |
| `logo` | `text` (nullable) | Logo URL |
| `createdAt` | `timestamp` | Auto-set |
| `metadata` | `text` (nullable) | JSON string — used for `{ kind: "personal" }` etc. |

### What Exists in the Frontend

#### `control-plane.ts` — The Existing Auth Client

**Path**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/src/lib/control-plane.ts`
**Lines**: 186 total

This file has functions for auth, session, and GitHub operations — but **zero org-related functions**:

| Existing Function | Line | Path | Uses |
|-------------------|------|------|------|
| `getConfig()` | 55–57 | `GET /api/config` | Capability probe |
| `getSession()` | 75–82 | `GET /api/auth/get-session` | Current user/session |
| `signUpEmail()` | 84–86 | `POST /api/auth/sign-up/email` | Signup |
| `signInEmail()` | 88–90 | `POST /api/auth/sign-in/email` | Signin |
| `signOut()` | 92–94 | `POST /api/auth/sign-out` | Signout |
| `signInGithubUrl()` | 107–109 | `POST /api/auth/sign-in/social` | GitHub OAuth |
| `linkGithubUrl()` | 112–114 | `POST /api/auth/link-social` | GitHub link |
| `getGithubStatus()` | 135–137 | `GET /api/me/github` | GitHub status |
| `listInstallations()` | 157–159 | `GET /api/me/github/installations` | Installations |
| `getGithubToken()` | 161–163 | `GET /api/me/github/token` | GitHub token |
| `listRepos()` | 176–178 | `GET /api/me/github/repos` | Repo list |
| `createRepo()` | 180–186 | `POST /api/me/github/repos` | Create repo |

**Missing org functions** (need to be added):

| Needed Function | API Endpoint | What It Returns |
|----------------|-------------|-----------------|
| `getOrganization()` | `POST /api/auth/organization/get-full-organization` | Full org details |
| `listOrganizations()` | `GET /api/auth/organization/list` | User's org memberships |
| `updateOrganization()` | `POST /api/auth/organization/update` | Updated org |
| `listMembers()` | `POST /api/auth/organization/get-full-organization` | Members (included in response) |
| `inviteMember()` | `POST /api/auth/organization/invite-member` | Invitation |
| `removeMember()` | `POST /api/auth/organization/remove-member` | Success |
| `listTeams()` | `POST /api/auth/organization/get-teams` | Teams array |
| `createTeam()` | `POST /api/auth/organization/create-team` | New team |
| `setActiveOrg()` | `POST /api/auth/organization/set-active` | Updated session |

---

## 3. ResolveContext — How the Active Org is Determined

The active organization is resolved on every request via `resolveContext()` in `src/lib/resolve-context.ts`. The flow is:

1. Get the session's `activeOrganizationId` from the session cookie/session table
2. If set: verify the user is still a member of that org (`fail closed` if membership revoked)
3. If not set: find the earliest membership via `createdAt ASC` ordering
4. If no memberships: auto-create a personal workspace (line 61–77)
5. Resolve team membership within the org

The resolved `organizationId` is set on the request context at `c.set("organizationId", ...)`.

**For the frontend**: The active organization is determined by the session's `activeOrganizationId`, which is returned by `GET /api/auth/get-session` (control-plane.ts's `getSession()`). The `/api/auth/organization/get-full-organization` endpoint uses the session's active org context automatically.

---

## 4. What the Org Settings Page Should Fetch

### 4.1 Org Summary Card (currently hardcoded `ORG` constant)

The summary card at lines 61–82 shows:

```
┌─────────────────────────────────────────────┐
│ Automation Workz              ← ORG.name    │
│ Organization summary                        │
│                                             │
│ Organization    Plan           Region        │
│ Automation      demo          default       │
│ Workz                                       │
└─────────────────────────────────────────────┘
```

**Should fetch from API** (see §2 for Better Auth endpoint):

| Current | Source | Real Value |
|---------|--------|------------|
| `ORG.name` | `getOrganization().name` | Actual org name from DB |
| `ORG.plan` | **No existing field** | See §5.1 — needs a custom field |
| `ORG.region` | **No existing field** | See §5.1 — needs a custom field |

**Better Auth's `get-full-organization` returns**:
```json
{
  "organization": {
    "id": "uuid",
    "name": "Automation Workz",
    "slug": "automation-workz",
    "logo": null,
    "createdAt": "2025-01-15T10:00:00.000Z",
    "metadata": "{\"kind\": \"business\", \"plan\": \"pro\", \"region\": \"us-east\"}"
  },
  "members": [ /* ... */ ],
  "teams": [ /* ... */ ],
  "invitations": [ /* ... */ ]
}
```

The `metadata` JSON field can hold `plan`, `region`, and other org-level settings.

### 4.2 What's Shown Per Section

| Section | Current `href` | Should Link To | Needs Implementation? |
|---------|---------------|----------------|----------------------|
| Members | `"#"` | `/settings/org/members` or inline member list | ✅ Yes — new page or expandable section |
| Teams | `"#"` | `/settings/org/teams` or inline team list | ✅ Yes — new page or expandable section |
| GitHub Installations | `/onboarding/github` | Same | ✅ Already exists |
| API Keys | `/settings/api-keys` | Same | ✅ Already exists |
| Secrets | `/settings/secrets` | Same | ✅ Already exists |
| Models | `/settings/models` | Same | ✅ Already exists |
| Usage & Billing | `/settings/usage` | Same | ✅ Already exists (gated) |
| Audit Logs | `/audit` | Same | ✅ Already exists |
| Retention Policy | `"#"` | `/settings/org/retention` or remove | ❌ Not implemented |
| Security | `"#"` | `/settings/org/security` or remove | ❌ Not implemented |

---

## 5. Implementation Plan — Step by Step

### Phase 0 (Prerequisite): Add Custom Org Fields

**Who**: Backend dev
**Files**: `src/lib/resolve-context.ts`, `src/lib/auth.ts`
**Effort**: Trivial (~10 lines, no schema migration needed)

The `organization.metadata` column is a JSON text field. No schema change needed — just decide on a metadata shape:

```typescript
// In organization.metadata, stored as JSON string:
type OrgMetadata = {
  kind?: "personal" | "business";
  plan?: string;         // "demo" | "starter" | "pro" | "enterprise"
  region?: string;       // "us-east" | "eu-west" | "default"
};
```

**How to set initially**:
- During org creation in `resolve-context.ts` (line 77), add metadata: `metadata: JSON.stringify({ kind: "personal", plan: "demo", region: "default" })`
- Admin can change via `POST /api/auth/organization/update` with updated `metadata`

**Alternatively**: If `plan` and `region` should be first-class DB columns (not JSON metadata), add a migration:

```typescript
// In src/db/pg/app-schema.ts — new table
export const orgSettings = pgTable("org_settings", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().unique().references(() => organization.id),
  plan: text("plan").default("demo").notNull(),
  region: text("region").default("default").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});
```

**Recommendation**: Use `metadata` JSON field for now. It's already present in the schema and used for `kind: "personal"`. No migration needed.

### Phase 1: Add Org API Functions to `control-plane.ts`

**Who**: UI dev
**Files**: `packages/chat/src/lib/control-plane.ts`
**Effort**: Small (~60 lines)

Add these functions to the existing `control-plane.ts`:

```typescript
// ── Organization ──────────────────────────────────────────────────────────

export interface OrganizationSummary {
  id: string;
  name: string;
  slug: string;
  logo: string | null;
  createdAt: string;
  metadata?: Record<string, string>;
}

export interface MemberSummary {
  id: string;
  userId: string;
  name: string;
  email: string;
  image: string | null;
  role: string;
  createdAt: string;
}

export interface OrgDetail {
  organization: OrganizationSummary;
  members: MemberSummary[];
  teams: TeamSummary[];
}

export interface TeamSummary {
  id: string;
  name: string;
  createdAt: string;
  memberCount: number;
}

/** Fetch the active org's full details (org + members + teams). */
export function getOrg(): Promise<OrgDetail> {
  return api<OrgDetail>("/api/auth/organization/get-full-organization", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

/** List all orgs the current user belongs to. */
export function listOrgs(): Promise<{ organizations: OrganizationSummary[] }> {
  return api("/api/auth/organization/list");
}

/** Update organization name/logo/metadata. */
export function updateOrg(input: {
  name?: string;
  logo?: string;
  metadata?: Record<string, string>;
}): Promise<{ organization: OrganizationSummary }> {
  return api("/api/auth/organization/update", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** List all members of the active org. */
export function getMembers(): Promise<{ members: MemberSummary[] }> {
  // get-full-organization already returns members, but a dedicated endpoint
  // may be useful. For now, derive from getOrg().members.
  return getOrg().then(o => ({ members: o.members }));
}
```

**Note on endpoint method**: Better Auth's org endpoints use `POST` not `GET` for reads (standard Better Auth pattern — they accept a body even for reads). This is fine; the `api()` helper in `control-plane.ts` handles both methods.

### Phase 2: Create the Org Store (Zustand)

**Who**: UI dev
**Files**: `packages/chat/src/store/org-store.ts` (new)
**Effort**: Small (~80 lines)

```typescript
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { OrganizationSummary, MemberSummary, TeamSummary } from "@/lib/control-plane";
import * as controlPlane from "@/lib/control-plane";

const DEMO_ORG: OrganizationSummary = {
  id: "demo-org-id",
  name: "Automation Workz",
  slug: "automation-workz",
  logo: null,
  createdAt: new Date().toISOString(),
  metadata: { kind: "business", plan: "demo", region: "default" },
};

const DEMO_MEMBERS: MemberSummary[] = [
  { id: "m1", userId: "u1", name: "Kevin Hill", email: "kevin@automationworkz.com", image: null, role: "owner", createdAt: new Date().toISOString() },
  { id: "m2", userId: "u2", name: "Sarah Chen", email: "sarah@automationworkz.com", image: null, role: "admin", createdAt: new Date().toISOString() },
  { id: "m3", userId: "u3", name: "Marcus Johnson", email: "marcus@automationworkz.com", image: null, role: "member", createdAt: new Date().toISOString() },
];

export interface OrgStoreState {
  org: OrganizationSummary | null;
  members: MemberSummary[];
  teams: TeamSummary[];
  loading: boolean;
  error: string | null;
  fetchOrg: () => Promise<void>;
  updateOrg: (input: { name?: string; metadata?: Record<string, string> }) => Promise<void>;
}

function isRealMode(): boolean {
  return import.meta.env.VITE_CHAT_MODE === "real";
}

export const useOrgStore = create<OrgStoreState>()(
  persist(
    (set) => ({
      org: null,
      members: [],
      teams: [],
      loading: false,
      error: null,

      async fetchOrg() {
        if (!isRealMode()) {
          set({ org: DEMO_ORG, members: DEMO_MEMBERS, teams: [], loading: false, error: null });
          return;
        }

        set({ loading: true, error: null });
        try {
          const detail = await controlPlane.getOrg();
          set({
            org: detail.organization,
            members: detail.members,
            teams: detail.teams,
            loading: false,
            error: null,
          });
        } catch (error) {
          set({
            loading: false,
            error: error instanceof Error ? error.message : "Failed to fetch organization",
          });
        }
      },

      async updateOrg(input) {
        if (!isRealMode()) return;

        set({ loading: true, error: null });
        try {
          const result = await controlPlane.updateOrg(input);
          set({ org: result.organization, loading: false, error: null });
        } catch (error) {
          set({
            loading: false,
            error: error instanceof Error ? error.message : "Failed to update organization",
          });
        }
      },
    }),
    {
      name: "agent-coordinator-org",
      version: 1,
      partialize: (state) => ({ org: state.org, members: state.members, teams: state.teams }),
    },
  ),
);
```

### Phase 3: Rewrite Org Settings Page

**Who**: UI dev
**Files**: `packages/chat/pages/settings/org.tsx`
**Effort**: Medium (~150 lines changed)

**Step 3a**: Import store and wire up data fetching:

```typescript
import { useEffect, useState } from "react";
import { useOrgStore } from "@/store/org-store";

export default function OrgPage() {
  const { org, members, teams, loading, error, fetchOrg, updateOrg } = useOrgStore();
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState("");

  useEffect(() => {
    fetchOrg();
  }, [fetchOrg]);

  // ... render using org, members, teams
```

**Step 3b**: Replace hardcoded `ORG` constant with store data:

```tsx
// Current (line 63):
<CardTitle>{ORG.name}</CardTitle>

// New:
<CardTitle>{org?.name ?? "Organization"}</CardTitle>
<button onClick={() => { setEditing(true); setEditName(org?.name ?? ""); }}>
  <Pencil className="size-4" />
</button>
```

**Step 3c**: Replace the org summary card `<dl>` (lines 67–80) to read from `org.metadata`:

```tsx
<dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
  <div>
    <dt className="text-xs text-muted-foreground">Organization</dt>
    <dd className="font-medium">{org?.name ?? "-"}</dd>
  </div>
  <div>
    <dt className="text-xs text-muted-foreground">Plan</dt>
    <dd className="font-medium">{org?.metadata?.plan ?? "demo"}</dd>
  </div>
  <div>
    <dt className="text-xs text-muted-foreground">Region</dt>
    <dd className="font-medium">{org?.metadata?.region ?? "default"}</dd>
  </div>
</dl>
```

**Step 3d**: Add an edit dialog for org name:

When the pencil icon is clicked, show a small inline form or AlertDialog where the user can change the org name.

```tsx
{editing && (
  <div className="mt-4 space-y-2">
    <Input value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="Organization name" />
    <div className="flex gap-2">
      <Button size="sm" onClick={async () => {
        await updateOrg({ name: editName });
        setEditing(false);
      }}>Save</Button>
      <Button size="sm" variant="outline" onClick={() => setEditing(false)}>Cancel</Button>
    </div>
  </div>
)}
```

**Step 3e**: Show loading/error states:

```tsx
{loading && (
  <div className="flex items-center gap-2 text-sm text-muted-foreground">
    <Loader2 className="size-4 animate-spin" />
    Loading organization...
  </div>
)}

{error && (
  <Alert variant="destructive">
    <AlertTitle>Error loading organization</AlertTitle>
    <AlertDescription>{error}</AlertDescription>
  </Alert>
)}
```

**Step 3f**: Fix dead links — update `href` for Members and Teams:

| Section | Current `href` | Fix |
|---------|---------------|-----|
| Members | `"#"` | Leave as `"#"` for now but add an `onClick` that expands inline member list |
| Teams | `"#"` | Same pattern — inline expandable section |
| Retention Policy | `"#"` | **Remove** from nav until implemented OR show a "Coming soon" disabled state |
| Security | `"#"` | **Remove** from nav until implemented OR show a "Coming soon" disabled state |

For Members and Teams, instead of navigating to new pages, expand them inline below the sections card:

```tsx
const [showMembers, setShowMembers] = useState(false);
const [showTeams, setShowTeams] = useState(false);

// In the section row click handler:
{ label: "Members", href: "#", icon: Users, onClick: () => setShowMembers(!showMembers) },
```

### Phase 4: Build Member Management UI (Inline Expansion)

**Who**: UI dev
**Files**: `packages/chat/pages/settings/org.tsx`
**Effort**: Medium (~80 lines)

When the user clicks "Members" in the sections list, expand an inline view:

```tsx
{showMembers && (
  <div className="border-t border-border px-2 py-4 space-y-3">
    <h4 className="text-sm font-medium">Members ({members.length})</h4>
    <div className="space-y-2">
      {members.map((member) => (
        <div key={member.id} className="flex items-center justify-between py-1">
          <div className="flex items-center gap-2">
            <Avatar className="size-8">
              <AvatarImage src={member.image ?? undefined} />
              <AvatarFallback>{member.name[0]}</AvatarFallback>
            </Avatar>
            <div>
              <p className="text-sm font-medium">{member.name}</p>
              <p className="text-xs text-muted-foreground">{member.email}</p>
            </div>
          </div>
          <Badge variant="secondary">{member.role}</Badge>
        </div>
      ))}
    </div>
    <Button variant="outline" size="sm" className="w-full">
      <Plus className="size-4 mr-1" /> Invite member
    </Button>
  </div>
)}
```

The "Invite member" button opens a dialog that calls `POST /api/auth/organization/invite-member` with email + role. This endpoint already exists as part of the Better Auth organization plugin.

### Phase 5: Build Team Management UI

**Who**: UI dev
**Files**: `packages/chat/pages/settings/org.tsx`
**Effort**: Medium (~60 lines)

Similar to member management — click "Teams" to expand:

```tsx
{showTeams && (
  <div className="border-t border-border px-2 py-4 space-y-3">
    <h4 className="text-sm font-medium">Teams ({teams.length})</h4>
    {teams.length === 0 ? (
      <p className="text-sm text-muted-foreground">No teams created yet.</p>
    ) : (
      <div className="space-y-2">
        {teams.map((team) => (
          <div key={team.id} className="flex items-center justify-between py-1">
            <span className="text-sm font-medium">{team.name}</span>
            <span className="text-xs text-muted-foreground">{team.memberCount} members</span>
          </div>
        ))}
      </div>
    )}
    <Button variant="outline" size="sm" className="w-full">
      <Plus className="size-4 mr-1" /> Create team
    </Button>
  </div>
)}
```

The "Create team" button needs a dialog that calls `POST /api/auth/organization/create-team` — this endpoint already exists via the Better Auth org plugin.

### Phase 6: Add Org Switcher (Scope Creep Warning)

**Who**: UI dev
**Files**: `packages/chat/src/components/app-shell.tsx` (if an org switcher is desired in the nav)
**Effort**: Medium (~50 lines, but scope creep)

A user might belong to multiple orgs (personal workspace + business org). The nav should let them switch:

1. Fetch org list via `listOrgs()` on app mount
2. Show current org name in the sidebar/header
3. Click to open org switcher dropdown
4. Selecting a different org calls `setActiveOrg(orgId)` → updates session → page re-fetches

**When to implement**: Only if the app supports multi-org workflows. For v1, a single org per user is fine.

### Phase 7: Remove or Revise Dead Section Links

**Who**: UI dev
**Files**: `packages/chat/pages/settings/org.tsx`
**Effort**: Trivial

Current sections with `href: "#"`:

| Section | Decision |
|---------|----------|
| Members | ✅ Keep — will be inline expandable (Phase 4) |
| Teams | ✅ Keep — will be inline expandable (Phase 5) |
| Retention Policy | ❌ **Remove from nav** — no backend, no design, no page |
| Security | ❌ **Remove from nav** — no backend, no design, no page |

Updated `SECTIONS` array after removal:

```typescript
const SECTIONS: SectionRow[] = [
  { label: "Members", href: "#", icon: Users, onClick: () => setShowMembers(!showMembers) },
  { label: "Teams", href: "#", icon: UsersRound, onClick: () => setShowTeams(!showTeams) },
  { label: "GitHub Installations", href: "/onboarding/github", icon: GithubIcon },
  { label: "API Keys", href: "/settings/api-keys", icon: KeyRound },
  { label: "Secrets", href: "/settings/secrets", icon: Lock },
  { label: "Models", href: "/settings/models", icon: Cpu },
  ...(isBillingEnabled()
    ? [{ label: "Usage & Billing", href: "/settings/usage", icon: CreditCard }]
    : []),
  { label: "Audit Logs", href: "/audit", icon: ScrollText },
];
```

---

## 6. Custom Backend Route (Optional — Why Use Better Auth Directly)

### Should We Add Custom Org Routes?

**Option A: Use Better Auth's auto-generated endpoints directly** (Recommended)

- ✅ Zero backend work for the 6+ org CRUD endpoints
- ✅ Already tested (`test/teams-rbac.test.ts` exercises them)
- ✅ Frontend calls `POST /api/auth/organization/get-full-organization` directly
- ✅ Member/team management endpoints all exist
- ❌ Better Auth endpoints use `POST` for everything (even reads)
- ❌ Metadata format is application-specific (plan, region live in JSON metadata)
- ❌ No custom fields beyond Better Auth's schema

**Option B: Create custom wrapper routes** (Useful if we need custom logic)

- `/api/org` — GET returns org summary (wraps `get-full-organization`)
- `/api/org` — PUT updates org (wraps `organization/update` + sets metadata)
- `/api/org/members` — GET lists members
- `/api/org/invite` — POST invites member
- `/api/org/teams` — GET lists teams

**Recommendation**: Start with **Option A** — call Better Auth endpoints directly from the frontend. Add custom wrapper routes only if:
1. The frontend needs to combine data from multiple Better Auth endpoints
2. Custom authorization logic is needed (beyond Better Auth's built-in RBAC)
3. The Better Auth endpoint format is incompatible with the frontend's expectations

If Option B is chosen, routes can live in `src/index.ts`:

```typescript
// GET /api/org — wraps get-full-organization
app.get("/api/org", requireAuth, async (c) => {
  const org = await auth.api.getFullOrganization({ headers: c.req.header() });
  return c.json(org);
});

// PUT /api/org — wraps organization/update
app.put("/api/org", requireAuth, async (c) => {
  const body = await c.req.json();
  const updated = await auth.api.updateOrganization({
    body,
    headers: c.req.header(),
  });
  return c.json(updated);
});
```

---

## 7. Deferred / Future Work

| Feature | Reason Deferred | Depends On |
|---------|----------------|------------|
| **Retention Policy page** | No backend design exists | Future feature |
| **Security settings page** | No backend design exists | Future feature |
| **Org deletion** | Dangerous — needs safeguards, data migration plan | Future feature |
| **Org logo upload** | Needs file upload endpoint + R2 bucket | Future feature |
| **Billing plan change UI** | Gated behind billing launch | Separate billing project |
| **Multi-org switching** | Not needed for v1 — single org per user | Phase 7 |
| **Audit log embedding** | Audit logs are on a separate page — could be embedded in org settings later | Future |
| **GitHub App install from org page** | GitHub onboarding already has its own page | Separate onboarding gap |

---

## 8. File Inventory for This Change

| File | Phase | Change Description |
|------|-------|-------------------|
| `packages/chat/src/lib/control-plane.ts` | 1 | Add `getOrg()`, `listOrgs()`, `updateOrg()`, types: `OrganizationSummary`, `MemberSummary`, `TeamSummary`, `OrgDetail` |
| `packages/chat/src/store/org-store.ts` | 2 | New Zustand store wrapping control-plane.ts org functions |
| `packages/chat/pages/settings/org.tsx` | 3 | Rewrite to use store, replace hardcoded `ORG`, add loading/error states |
| `packages/chat/pages/settings/org.tsx` | 4 | Add inline member list with avatar + role badges + invite button |
| `packages/chat/pages/settings/org.tsx` | 5 | Add inline team list + create team button |
| `packages/chat/pages/settings/org.tsx` | 7 | Remove Retention Policy and Security dead links |
| `src/resolve-context.ts` | 0 | Add `plan` and `region` to org metadata on creation (optional) |
| `src/index.ts` | 6 | Only if custom wrapper routes are chosen (optional) |

---

## 9. Verification Checklist

- [ ] Store: `fetchOrg()` populates `org`, `members`, `teams` in mock and real modes
- [ ] Store: mock mode shows `DEMO_ORG` with `DEMO_MEMBERS`
- [ ] Store: `updateOrg()` calls API and updates local state
- [ ] UI: Org summary card shows real org name (not "Automation Workz")
- [ ] UI: Org summary card shows real plan and region from metadata
- [ ] UI: Edit button allows changing org name
- [ ] UI: Loading state shown during data fetch
- [ ] UI: Error state shown on API failure
- [ ] UI: Members section expands on click, shows avatar/name/email/role
- [ ] UI: "Invite member" button opens dialog
- [ ] UI: Teams section expands on click, shows team name + member count
- [ ] UI: "Create team" button opens dialog
- [ ] UI: Retention Policy and Security links removed or marked "Coming soon"
- [ ] Mock mode: all features work with DEMO data
- [ ] Real mode: API calls use `credentials: "include"` (session cookie)
- [ ] Real mode: `POST /api/auth/organization/get-full-organization` returns 200
- [ ] Real mode: Org name update calls `POST /api/auth/organization/update` and succeeds
- [ ] Real mode: Invite member calls `POST /api/auth/organization/invite-member`
- [ ] Real mode: Create team calls `POST /api/auth/organization/create-team`
- [ ] Multi-tenant: All queries scoped to the session's active org
