# Implementation Plan: Audit Actor Names — Resolve Raw UUIDs to User Names

**Parent**: [2026 audit-actor-names — Audit actor names are raw UUIDs](../gaps-and-issues.md#2026-audit-actor-names--audit-actor-names-are-raw-uuids)
**Related**: [2026 audit-filters — Filters not wired, no server-side filtering](../gaps-and-issues.md#2026-audit-filters--filters-not-wired-no-server-side-filtering)

**Date**: 2026-06-04

---

## Executive Summary

The `GET /api/audit` endpoint returns raw `userId` UUIDs. The frontend maps these directly to the `actor` column — users see UUIDs instead of human-readable names. Fix: add a LEFT JOIN to the `user` table in the audit query, returning both `userId` and `actorName`. No schema migration needed (the `user` table already exists in the same Postgres schema).

---

## 1. Current State

### Backend: `GET /api/audit` Route

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/src/index.ts`, lines 1455–1483

```typescript
app.get("/api/audit", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("audit:read")(c);
  if (scopeError) return scopeError;

  const organizationId = c.get("organizationId");
  const userId = c.get("userId");
  const db = getPgDb(c.env.HYPERDRIVE.connectionString);

  const membership = await db.query.member.findFirst({
    where: and(
      eq(member.organizationId, organizationId),
      eq(member.userId, userId),
    ),
  });
  if (!membership || membership.role !== "owner") {
    return c.json({ error: "Only organization owners can view audit logs" }, 403);
  }

  const logs = await db.query.auditLog.findMany({
    where: eq(auditLog.organizationId, organizationId),
    orderBy: [desc(auditLog.createdAt)],
    limit: 50,
  });

  return c.json(logs);
});
```

**Key problem (line 1476)**: `db.query.auditLog.findMany()` returns raw DB rows. The `userId` column is a UUID — no `user.name` join is performed. The API response shape matches the DB schema exactly:

```json
[
  {
    "id": "uuid",
    "organizationId": "uuid",
    "userId": "550e8400-e29b-41d4-a716-446655440000",  // ← raw UUID
    "action": "secret.created",
    "targetType": "secret",
    "targetId": "uuid",
    "metadata": "{\"key\": \"ANTHROPIC_API_KEY\"}",
    "traceId": null,
    "createdAt": "2026-06-04T10:00:00.000Z"
  }
]
```

### Frontend: `audit-store.ts`

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/src/store/audit-store.ts`

`mapAuditEntry()` (line 47–60) maps `userId` directly to `actor`:

```typescript
function mapAuditEntry(entry: AuditApiEntry, index: number): AuditEntry {
  const metadata = entry.metadata?.trim();
  const time = entry.createdAt ?? "";
  const details = metadata || [entry.targetType, entry.targetId].filter(Boolean).join(" ");
  return {
    id: entry.id ?? `audit-${index}`,
    time,
    actor: entry.userId ?? "Unknown actor",  // ← raw UUID shown as actor name
    event: entry.action ?? "unknown",
    details,
    orgId: entry.organizationId,
    sessionId: entry.targetType === "session" ? entry.targetId : undefined,
  };
}
```

### Frontend: `audit.tsx`

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/pages/audit.tsx`

The hardcoded `ACTORS` array (line 24):
```typescript
const ACTORS = ["All actors", "Kevin", "CI Repair Bot key", "GitHub App"];
```

These are demo names that will never match real UUIDs. Since the API returns UUIDs, the actor filter can never match any entry in real mode.

### Database Schema

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/src/db/pg/app-schema.ts`, lines 61–83

```typescript
export const auditLog = pgTable(
  "audit_log",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    userId: text("user_id").notNull(),       // ← UUID, FK to user.id conceptually
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    metadata: text("metadata"),
    traceId: text("trace_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("audit_log_org_created_idx").on(t.organizationId, t.createdAt),
    index("audit_log_trace_idx").on(t.traceId),
  ],
);
```

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/src/db/pg/auth-schema.ts`, lines 22–39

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

Both tables are in the **same Postgres database** — the `audit_log` table is in `app-schema.ts` (exported from `schema.ts`) and `user` is in `auth-schema.ts` (also exported from `schema.ts`). A JOIN is possible without cross-database queries.

---

## 2. Design Decision: LEFT JOIN vs. Separate Endpoint + Client-Side Map

### Option A: LEFT JOIN in the audit query (recommended)

Add a `leftJoin(user, eq(auditLog.userId, user.id))` to the audit query. The response includes an `actorName` field. The frontend prefers `actorName` over `userId` when displaying the actor column.

**Pros**: Single query, single round-trip, atomic, no cache invalidation
**Cons**: Adds JOIN overhead (negligible for 50-row limit)

### Option B: Return userIds, frontend does a batch name lookup

Get distinct user IDs from audit results, call `GET /api/audit/actors` (or a separate name-resolve endpoint), build a client-side map.

**Pros**: Decouples audit data from user data
**Cons**: N+1 problem, more complex frontend logic, stale name cache

### Option C: Store `actorName` in the `audit_log` table at write time

When `audit.log()` is called, also store the resolved user name.

**Pros**: No JOIN needed at read time, works even if user is later deleted
**Cons**: Denormalization, stale names if user changes name, schema migration needed

**Recommendation: Option A** — add a LEFT JOIN to the existing query. It's the simplest change, works immediately, and the `audit_log` table already has an index on `(organizationId, createdAt)` which covers the primary filter.

---

## 3. Implementation Plan — Step by Step

### Phase 1: Backend — Add LEFT JOIN to `GET /api/audit`

**Who**: Backend dev
**Files**:
- `/Users/kevinhill/Coding/Projects/agent-coordinator/src/index.ts` (the route)
- `/Users/kevinhill/Coding/Projects/agent-coordinator/src/db/pg/schema.ts` (verify imports)

**Effort**: Small (~20 lines changed)

**Step 1a: Switch from `findMany` to `select` with explicit JOIN**

Replace the `db.query.auditLog.findMany(...)` call (lines 1476–1480) with a Drizzle `select` + `leftJoin`:

```typescript
import { user } from "../db/pg/auth-schema";  // already imported at line 13

// Replace lines 1476-1480:
const logs = await db
  .select({
    id: auditLog.id,
    organizationId: auditLog.organizationId,
    userId: auditLog.userId,
    actorName: user.name,
    action: auditLog.action,
    targetType: auditLog.targetType,
    targetId: auditLog.targetId,
    metadata: auditLog.metadata,
    traceId: auditLog.traceId,
    createdAt: auditLog.createdAt,
  })
  .from(auditLog)
  .leftJoin(user, eq(auditLog.userId, user.id))
  .where(eq(auditLog.organizationId, organizationId))
  .orderBy(desc(auditLog.createdAt))
  .limit(50);
```

**What changes**:

| Aspect | Before | After |
|--------|--------|-------|
| Method | `db.query.auditLog.findMany(...)` | `db.select({...}).from(auditLog).leftJoin(...)` |
| Return shape | Raw `auditLog` columns | Explicit select with `actorName: user.name` |
| JOIN | None | `LEFT JOIN user ON audit_log.user_id = user.id` |
| `actorName` | Not present | Added as `string \| null` |

**Step 1b: Handle `actorName` being null**

`LEFT JOIN` means if a user has been deleted from the `user` table, `actorName` will be `null`. Keep the existing fallback in the frontend (`?? "Unknown actor"`).

**Response shape after change**:

```json
[
  {
    "id": "uuid",
    "organizationId": "uuid",
    "userId": "550e8400-e29b-41d4-a716-446655440000",
    "actorName": "Kevin Hill",
    "action": "secret.created",
    "targetType": "secret",
    "targetId": "uuid",
    "metadata": "...",
    "traceId": null,
    "createdAt": "2026-06-04T10:00:00.000Z"
  }
]
```

**Backward compatibility**: The `userId` field is still present. Existing frontend code that reads `userId` continues to work. The new `actorName` field is additive.

### Phase 2: Backend — Add `GET /api/audit/actors` Endpoint for Filter Dropdown

**Who**: Backend dev
**Files**: `/Users/kevinhill/Coding/Projects/agent-coordinator/src/index.ts`
**Effort**: Small (~40 lines, new route after line 1483)

This endpoint populates the Actor filter dropdown with real user names (not hardcoded demo names):

```typescript
app.get("/api/audit/actors", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("audit:read")(c);
  if (scopeError) return scopeError;

  const organizationId = c.get("organizationId");
  const db = getPgDb(c.env.HYPERDRIVE.connectionString);

  // Get distinct userIds from audit_log for this org, then resolve names
  const rows = await db
    .select({ userId: auditLog.userId })
    .from(auditLog)
    .where(eq(auditLog.organizationId, organizationId))
    .groupBy(auditLog.userId)
    .limit(100);

  const userIds = rows.map(r => r.userId);
  const users = userIds.length > 0
    ? await db.query.user.findMany({
        where: inArray(user.id, userIds),
        columns: { id: true, name: true },
      })
    : [];

  const userMap = Object.fromEntries(users.map(u => [u.id, u.name]));

  return c.json(
    rows.map(r => ({
      id: r.userId,
      name: userMap[r.userId] ?? r.userId.slice(0, 8),
    })),
  );
});
```

**Response shape**:

```json
[
  { "id": "550e8400-e29b-41d4-a716-446655440000", "name": "Kevin Hill" },
  { "id": "660e8400-e29b-41d4-a716-446655440001", "name": "Sarah Chen" }
]
```

### Phase 3: Frontend — Update `AuditApiEntry` to Accept `actorName`

**Files**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/src/store/audit-store.ts`
**Effort**: Trivial (~3 lines)

Add `actorName` to the API response interface:

```typescript
interface AuditApiEntry {
  id?: string;
  organizationId?: string;
  userId?: string;
  actorName?: string;         // NEW: from server-side LEFT JOIN
  action?: string;
  targetType?: string;
  targetId?: string;
  metadata?: string | null;
  createdAt?: string | null;
}
```

### Phase 4: Frontend — Update `mapAuditEntry()` to Prefer `actorName`

**Files**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/src/store/audit-store.ts`
**Effort**: Trivial (1 line changed)

Change line 54 from:

```typescript
actor: entry.userId ?? "Unknown actor",
```

To:

```typescript
actor: entry.actorName ?? entry.userId ?? "Unknown actor",
```

**Priority order**: `actorName` (human-readable) → `userId` (fallback UUID) → `"Unknown actor"` (dead-user fallback)

### Phase 5: Frontend — Populate Actor Filter from API in Real Mode

**Files**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/src/store/audit-store.ts`
**Effort**: Small (~30 lines)

Add filter-options state and `fetchFilterOptions()` method:

```typescript
export interface AuditStoreState {
  entries: AuditEntry[];
  // ...existing fields...
  actorOptions: { id: string; name: string }[];   // NEW
  eventOptions: string[];                          // NEW
  fetchFilterOptions: () => Promise<void>;         // NEW
}

// In the store implementation, add:
actorOptions: [],
eventOptions: [],

// Add method:
async fetchFilterOptions() {
  if (DEMO_MODE) {
    set({
      actorOptions: [
        { id: "demo-kevin", name: "Kevin" },
        { id: "demo-ci-bot", name: "CI Repair Bot key" },
        { id: "demo-gh-app", name: "GitHub App" },
      ],
      eventOptions: ["run.created", "secret.used", "approval.ok", "pr.opened"],
    });
    return;
  }

  // Real mode: fetch distinct actors from the API
  const actors = await fetchJson<{ id: string; name: string }[]>(
    `${controlPlaneUrl()}/api/audit/actors`,
  );
  set({ actorOptions: actors });
},
```

### Phase 6: Frontend — Wire Actor Filter in Page

**Files**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/pages/audit.tsx`
**Effort**: Small (~25 lines)

Update the page to use API-driven actor options in real mode:

```typescript
// In AuditPage component:
const { actorOptions, fetchFilterOptions } = useAuditStore();
const [actorFilter, setActorFilter] = useState("All actors");

// Fetch filter options alongside entries
useEffect(() => {
  fetchEntries();
  fetchFilterOptions();
}, [fetchEntries, fetchFilterOptions]);

// Build actor choices from API data
const actorChoices = ["All actors", ...actorOptions.map(a => a.name)];

// Wire the FilterSelect:
<FilterSelect
  placeholder="Actor"
  options={actorChoices}
  value={actorFilter}
  onValueChange={(v) => {
    setActorFilter(v);
    // In real mode, re-fetch with actor param (see audit-filters plan)
  }}
/>
```

---

## 4. SQL Changes

**No schema migration needed.** The `user` table already exists in Postgres. The only SQL change is the JOIN in the `GET /api/audit` query.

**Before** (no JOIN, raw UUIDs):
```sql
SELECT * FROM "audit_log"
WHERE "audit_log"."organization_id" = $1
ORDER BY "audit_log"."created_at" DESC
LIMIT 50;
```

**After** (LEFT JOIN with user name):
```sql
SELECT
  "audit_log"."id",
  "audit_log"."organization_id",
  "audit_log"."user_id",
  "user"."name" AS "actor_name",
  "audit_log"."action",
  "audit_log"."target_type",
  "audit_log"."target_id",
  "audit_log"."metadata",
  "audit_log"."trace_id",
  "audit_log"."created_at"
FROM "audit_log"
LEFT JOIN "user" ON "audit_log"."user_id" = "user"."id"
WHERE "audit_log"."organization_id" = $1
ORDER BY "audit_log"."created_at" DESC
LIMIT 50;
```

**Index impact**: The audit query uses the existing `audit_log_org_created_idx` composite index on `(organizationId, createdAt)`. The LEFT JOIN on `user.id` uses the `user` table's primary key index. No new indexes needed.

**For the `/api/audit/actors` endpoint**:

```sql
SELECT "audit_log"."user_id"
FROM "audit_log"
WHERE "audit_log"."organization_id" = $1
GROUP BY "audit_log"."user_id"
LIMIT 100;
```

Followed by:

```sql
SELECT "id", "name" FROM "user"
WHERE "id" = ANY($1);
```

This is a two-query pattern — the first gets distinct userIds from the audit table (indexed by `organizationId`), the second looks up names by primary key. Both are efficient.

---

## 5. File Inventory

| File | Phase | Change Description |
|------|-------|-------------------|
| `src/index.ts` (`/Users/kevinhill/Coding/Projects/agent-coordinator/src/index.ts`) | 1, 2 | Add LEFT JOIN to audit query, add `actorName` to select shape, add `GET /api/audit/actors` endpoint (~60 lines changed) |
| `packages/chat/src/store/audit-store.ts` (`/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/src/store/audit-store.ts`) | 3, 4, 5 | Add `actorName` to `AuditApiEntry`, update `mapAuditEntry()` to prefer `actorName`, add `actorOptions` + `fetchFilterOptions()` (~35 lines changed) |
| `packages/chat/pages/audit.tsx` (`/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/pages/audit.tsx`) | 6 | Wire actor filter to API-driven options, add local filter state (~25 lines changed) |

---

## 6. Dependencies and Ordering

| Phase | Depends On | Effort | Risk |
|-------|-----------|--------|------|
| 1: Backend LEFT JOIN | None (standalone) | Small | Low — additive change to a single route |
| 2: Backend actors endpoint | None (standalone) | Small | Low — new route, no existing route affected |
| 3: Frontend `AuditApiEntry` with `actorName` | Phase 1 (new field in response) | Trivial | Low — additive type field |
| 4: Frontend `mapAuditEntry` prefer `actorName` | Phase 3 (type exists) | Trivial | Low — 1-line change with fallback |
| 5: Frontend filter options | Phase 2 (actors endpoint exists) | Small | Low — additive store method |
| 6: Frontend page wiring | Phases 3+5 (store changes) | Small | Low — additive page wiring |

---

## 7. Verification Checklist

### Backend

- [ ] `GET /api/audit` returns `actorName` alongside `userId` for every entry
- [ ] `actorName` contains the user's display name from `user.name`
- [ ] `actorName` is `null` when the user has been deleted from the `user` table
- [ ] `userId` is still present in the response (backward compatibility)
- [ ] `GET /api/audit/actors` returns unique actors with `{ id, name }`
- [ ] `GET /api/audit/actors` returns max 100 rows
- [ ] `GET /api/audit` still enforces org owner-only gate (403 for non-owners)
- [ ] `GET /api/audit` still enforces `audit:read` scope
- [ ] `GET /api/audit` returns 401 without auth
- [ ] Query performance: LEFT JOIN + primary key lookup is sub-millisecond for 50 rows

### Frontend — Mock Mode

- [ ] Demo audit entries show demo names ("Kevin", "CI Repair Bot key", "GitHub App")
- [ ] Actor filter works with hardcoded demo names
- [ ] No regression in existing mock mode behavior

### Frontend — Real Mode

- [ ] Audit entries show `actorName` (e.g., "Kevin Hill") instead of UUIDs
- [ ] Fallback to raw UUID if `actorName` is null (dead user)
- [ ] Fallback to "Unknown actor" if both `actorName` and `userId` are null/undefined
- [ ] Actor filter dropdown populated from `GET /api/audit/actors` with user names
- [ ] Selecting an actor in the filter passes the correct `userId` as query param
- [ ] Re-fetch with `?actor=<userId>` works correctly

### Error & Edge Cases

- [ ] User deleted from `user` table → `actorName` is null, shows UUID or "Unknown actor"
- [ ] Organization with no audit entries → empty array, no crash
- [ ] Fresh org with only system-initiated events (no real users) → empty actor options, not crash
- [ ] Very long user names → display correctly, no layout breakage
- [ ] `GET /api/audit/actors` with no rows → returns `[]`
- [ ] Non-owner calling `GET /api/audit/actors` → 403
- [ ] Unauthenticated request → 401

---

## 8. Distinction from "audit-filters" Plan

This plan (audit-actor-names) covers:

- **Phase 1**: LEFT JOIN to add `actorName` to existing audit response
- **Phase 2**: `GET /api/audit/actors` endpoint for filter dropdown population
- **Phases 3–4**: Frontend changes to use `actorName` for display
- **Phases 5–6**: Populate actor filter from API in real mode

The separate [audit-filters.md](./audit-filters.md) plan covers:

- All filter state management (actor, resource, event, date, search)
- `FilterSelect` component wiring (`value`/`onValueChange` props)
- Query parameter passing from frontend to backend
- Server-side dynamic WHERE clause building
- Client-side filtering for demo mode
- Pagination support (`limit`, `offset`)
- Free-text search across multiple columns

**These two plans are complementary**. The present plan is a subset of the full audit-filters work, focused specifically on the actor-name resolution problem. If you implement only this plan, you get readable actor names — but the filters still aren't wired.

---

## 9. Deferred / Future Work

| Feature | Reason Deferred | Tracking |
|---------|----------------|----------|
| `GET /api/audit/actions` endpoint | Not needed for actor-name fix; part of full audit-filters | See audit-filters.md |
| Server-side filter params on `GET /api/audit` | Not needed for name resolution; part of full audit-filters | See audit-filters.md |
| `admin` role access to audit logs | Currently `owner` only; policy decision | See audit-filters.md |
| Storing `actorName` in `audit_log` at write time | Denormalization — not needed with JOIN approach | Deferred indefinitely |
| Audit entry detail drill-down | No detail panel exists | Future feature |
