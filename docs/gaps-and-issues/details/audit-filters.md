# Implementation Plan: Audit Filters

**Parent**: [2026 audit-filters — Filters not wired, no server-side filtering](../gaps-and-issues.md#2026-audit-filters--filters-not-wired-no-server-side-filtering)

**Date**: 2026-06-04

---

## 1. Source: `packages/chat/pages/audit.tsx`

**Path**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/pages/audit.tsx`
**Lines**: 130 total

### Full File Analysis

| Lines | Element | Has Handler? | Issue |
|-------|---------|-------------|-------|
| 35–56 | `FilterSelect` component | N/A — stateless renderer | Accepts `placeholder` and `options`, but **no `value` or `onValueChange` props**. The shadcn `<Select>` (line 43) has neither `value` nor `onValueChange` bound. Every instance is a read-only placeholder. |
| 59 | `useAuditStore()` destructure | YES — `entries`, `fetchEntries` | Does NOT destructure `loading`, `error` — both available in the store but unused. |
| 61–63 | `useEffect → fetchEntries()` | YES | Correct — called once on mount. But **never re-fetched when filters change** (there are no filter state variables to drive re-fetch). |
| 65–75 | `displayEntries` useMemo | Partial | Maps `storeEntries` → display shape AND selects demo vs real data. Filtering should also happen here (or in a separate memo) but currently there's no filter state to apply. |
| 81 | `<FilterSelect placeholder="Actor" options={ACTORS} />` | ❌ No `value`, no `onValueChange` | Dead — user can click/select but nothing happens |
| 82 | `<FilterSelect placeholder="Resource" options={RESOURCES} />` | ❌ No `value`, no `onValueChange` | Dead |
| 83 | `<FilterSelect placeholder="Event" options={EVENTS} />` | ❌ No `value`, no `onValueChange` | Dead |
| 84 | `<FilterSelect placeholder="Date" options={DATES} />` | ❌ No `value`, no `onValueChange` | Dead |
| 85 | `<Input placeholder="Search…" />` | ❌ No `value`, no `onChange` | Dead — typing does nothing |
| 104 | `displayEntries.map(...)` | YES | Renders rows from memo. Uses a key of `${time}-${actor}-${event}-${details}` which is fragile (duplicated data = duplicate keys). |

### Filter Options (hardcoded constants)

| Variable | Lines | Values | Source of Truth? |
|----------|-------|--------|-----------------|
| `ACTORS` | 24 | `["All actors", "Kevin", "CI Repair Bot key", "GitHub App"]` | ❌ Hardcoded demo names. Real DB stores `userId` (UUID). These will never match real data. See [2026 audit-actor-names](../gaps-and-issues.md#2026-audit-actor-names). |
| `RESOURCES` | 25 | `["All resources", "runs", "secrets", "pull requests"]` | ❌ Hardcoded. Maps loosely to `targetType` values: `"session"`, `"run"`, `"secret"`, `"environment"`, `"installation"`, `"api_key"`. Not a 1:1 match. |
| `EVENTS` | 26–32 | `["All events", "run.created", "secret.used", "approval.ok", "pr.opened"]` | ❌ Hardcoded. Real `action` values come from `AuditActions` in `src/lib/audit.ts` (lines 16–47): ~28 known action names. `approval.ok` doesn't exist (real name: `run.approval_granted`). `pr.opened` doesn't exist in audit actions at all. |
| `DATES` | 33 | `["All time", "Today", "Last 7 days", "Last 30 days"]` | ✅ Reasonable preset ranges. Shape matches what a date-filter API needs. |

### Key Insight: Filter options must derive from real data

The current filter options are **demo-only names** that do not match real DB values:

| Filter | Current Values | Real DB Column | Real Values |
|--------|---------------|----------------|-------------|
| Actor | "Kevin", "CI Repair Bot key", "GitHub App" | `user_id` (UUID) | Raw UUIDs — need a JOIN to `user.name` for display |
| Resource | "runs", "secrets", "pull requests" | `target_type` | `"session"`, `"run"`, `"secret"`, `"environment"`, `"installation"`, `"api_key"` |
| Event | "run.created", "secret.used", "approval.ok", "pr.opened" | `action` | `AuditActions` (~28 values, e.g. `"run.created"`, `"secret.injected"`, `"run.approval_granted"`) |
| Date | "All time", "Today", "Last 7 days", "Last 30 days" | `created_at` (timestamp) | Date range |

**The Actor and Event filter options need to be populated from the API**, not hardcoded. The API should return:

1. **Distinct actor values** (user names, not UUIDs) for the organization
2. **Distinct event types** (action names) seen in the organization's logs
3. Audit entries with `userId` → `user.name` joined so the UI can display names

---

## 2. Source: `packages/chat/src/store/audit-store.ts`

**Path**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/src/store/audit-store.ts`
**Lines**: 122 total

### Store Methods — Full Inventory

| Method | Lines | API Call | Query Params Passed? | Currently Called? |
|--------|-------|----------|---------------------|-------------------|
| `fetchEntries()` | 88–108 | `GET ${controlPlaneUrl()}/api/audit` | **None** — bare URL, no query string | ✅ (page line 62) |
| `clearError()` | 110–112 | None | — | ❌ Never called — no error UI renders `state.error` |

### Store State

| Field | Lines | Type | Used in UI? |
|-------|-------|------|-------------|
| `entries` | 84, 98 | `AuditEntry[]` | ✅ — `displayEntries` memo |
| `loading` | 85, 89, 92, 99, 103 | `boolean` | ❌ — not destructured in page |
| `error` | 86, 89, 101–107 | `string \| null` | ❌ — not destructured in page |

### Gap: `fetchEntries` passes no filter state

The single API call (line 96):
```ts
const entries = await fetchJson<AuditApiEntry[]>(`${controlPlaneUrl()}/api/audit`);
```

Does NOT append any query parameters for:
- `?actor=` — user name or ID filter
- `?targetType=` — resource type filter
- `?action=` — event type filter
- `?from=` / `?to=` — date range filter
- `?search=` — free-text search across `metadata`, `targetId`, etc.
- `?limit=` / `?offset=` — pagination (currently hardcoded `limit: 50` server-side)

### Gap: No `fetchFilterOptions()` method

The store has no method to fetch distinct actor values or event types from the API. These would power the filter `<Select>` options in real mode.

### Gap: `AuditEntry` only carries `actor: string`

The `AuditEntry` interface (lines 8–16) stores `actor` as a plain `string`. In real mode (line 54), it maps `userId → actor`. But the server stores only the UUID — to display names, the server must JOIN `user` and return both `userId` and `actorName`. The current `AuditEntry` type has no room for `userId` (the UUID) separate from `actor` (the display name), which matters for the actor filter's `value` vs display label.

---

## 3. Source: `src/index.ts` — `GET /api/audit` Route

**Path**: `/Users/kevinhill/Coding/Projects/agent-coordinator/src/index.ts`
**Lines**: 1455–1483 (29 lines)

### Current Implementation

```ts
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

### Gaps

| Issue | Line | Detail |
|-------|------|--------|
| No query param handling | 1476 | `c.req.query()` is never called. All filter params from the frontend are silently ignored. |
| Hardcoded `limit: 50` | 1479 | No `?limit=` support, no pagination. |
| Only org filter | 1477 | Only filters by `organizationId`. No `userId`, `action`, `targetType`, date range, or text search. |
| No user name JOIN | 1476 | Returns raw `userId` UUIDs. The frontend has no way to display names. The route needs to LEFT JOIN `user` and return a `userName` or `actorName` field. |
| Owner-only lock | 1472–1473 | Only `owner` role can view audit logs. This is intentional (audit is sensitive) but means the filter UI won't work for non-owner org members. Consider `admin` role as well. |
| No distinct-values endpoint | — | No `/api/audit/actors` or `/api/audit/actions` endpoint to populate filter dropdowns. |
| No traceId-based drill-down | — | `traceId` is stored in the schema but never exposed via API for linking audit entries to a specific request chain. |

---

## 4. DB Schema Reference: `src/db/pg/app-schema.ts`

**Path**: `/Users/kevinhill/Coding/Projects/agent-coordinator/src/db/pg/app-schema.ts`
**Lines**: 61–83

| Column | Type | Filter? | Searchable? |
|--------|------|---------|-------------|
| `id` | `text` PK | No | No |
| `organizationId` | `text` NOT NULL | Always applied | No |
| `userId` | `text` NOT NULL | ✅ Actor filter maps here | Yes (search matches partial UUID or display name via JOIN) |
| `action` | `text` NOT NULL | ✅ Event filter maps here | Yes |
| `targetType` | `text` NOT NULL | ✅ Resource filter maps here | No |
| `targetId` | `text` NOT NULL | No | Yes (search) |
| `metadata` | `text` (nullable) | No | Yes (search — JSON string) |
| `traceId` | `text` (nullable) | No (future) | Yes (search) |
| `createdAt` | `timestamp` NOT NULL | ✅ Date range maps here | No |

### Existing Indexes (lines 79–82)

```ts
index("audit_log_org_created_idx").on(t.organizationId, t.createdAt),
index("audit_log_trace_idx").on(t.traceId),
```

The composite index on `(organizationId, createdAt)` is already optimized for the most common query pattern (all audit entries for an org, ordered by time). Filtering on additional columns will still use this index for the primary filter and then filter sequentially — acceptable for the expected volume (thousands, not millions of rows per org).

**Potential additional index**: `(organizationId, action, createdAt)` if event-type filtering is a common user workflow. Defer until query analysis shows the sequential filter on `action` is a bottleneck.

---

## 5. Response Shape Mismatch: `AuditApiEntry` vs `auditLog` Table

### Current DB row shape (from `auditLog` table)

```ts
{
  id: string;
  organizationId: string;
  userId: string;          // UUID
  action: string;          // e.g. "run.created"
  targetType: string;      // e.g. "session"
  targetId: string;        // e.g. session UUID
  metadata: string | null; // JSON blob
  traceId: string | null;
  createdAt: Date | string;
}
```

### Current API return shape

The route returns `db.query.auditLog.findMany(...)` directly — so the API returns **raw DB rows** with no `userName` or display-name enrichment.

### Current client-side type (`AuditApiEntry`, lines 18–27)

```ts
interface AuditApiEntry {
  id?: string;
  organizationId?: string;
  userId?: string;
  action?: string;
  targetType?: string;
  targetId?: string;
  metadata?: string | null;
  createdAt?: string | null;
}
```

### Mapped frontend shape (`AuditEntry`, lines 8–16)

```ts
export interface AuditEntry {
  id: string;
  time: string;           // ← createdAt
  actor: string;          // ← userId (UUID, not a name!)
  event: string;          // ← action
  details: string;        // ← metadata || "targetType targetId"
  orgId?: string;
  sessionId?: string;
}
```

**Critical problem**: In real mode, `actor` is set to `entry.userId ?? "Unknown actor"` (line 54) — which shows a raw UUID as the actor name. The hardcoded `ACTORS` array (line 24: "Kevin", "CI Repair Bot key", "GitHub App") will never match these UUIDs. **The actor filter cannot work as designed without the API joining user names.**

---

## 6. Implementation Plan — Step by Step

### Phase 0: Add `fetchFilterOptions()` to Store (Prerequisite for Both Modes)

**Who**: UI dev
**Files**: `packages/chat/src/store/audit-store.ts`
**Effort**: Small (~30 lines)

1. Add two new state fields: `actorOptions: { id: string; name: string }[]` and `eventOptions: string[]`.

2. Add `fetchFilterOptions()` method:
   ```ts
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
     // Real mode: fetch from API endpoints (added in Phase 3)
     const [actors, events] = await Promise.all([
       fetchJson<{ id: string; name: string }[]>(
         `${controlPlaneUrl()}/api/audit/actors`
       ),
       fetchJson<string[]>(
         `${controlPlaneUrl()}/api/audit/actions`
       ),
     ]);
     set({ actorOptions: actors, eventOptions: events });
   }
   ```

3. Update the `AuditStoreState` interface to include `actorOptions`, `eventOptions`, and `fetchFilterOptions`.

### Phase 1: Wire Filter State in `audit.tsx` (Client-Side State Only)

**Who**: UI dev
**Files**: `packages/chat/pages/audit.tsx`
**Effort**: Medium (~50 lines)

1. **Add local state variables** (useState, around line 58):
   ```ts
   const [actorFilter, setActorFilter] = useState("All actors");
   const [resourceFilter, setResourceFilter] = useState("All resources");
   const [eventFilter, setEventFilter] = useState("All events");
   const [dateFilter, setDateFilter] = useState("All time");
   const [searchQuery, setSearchQuery] = useState("");
   ```

2. **Update `FilterSelect` component** (lines 35–56) to accept `value` and `onValueChange`:
   ```tsx
   function FilterSelect({
     placeholder,
     options,
     value,
     onValueChange,
   }: {
     placeholder: string;
     options: string[];
     value: string;
     onValueChange: (value: string) => void;
   }) {
     return (
       <Select value={value} onValueChange={onValueChange}>
         ...
       </Select>
     );
   }
   ```

3. **Wire each filter** (lines 81–85):
   ```tsx
   <FilterSelect placeholder="Actor" options={ACTORS} value={actorFilter} onValueChange={setActorFilter} />
   <FilterSelect placeholder="Resource" options={RESOURCES} value={resourceFilter} onValueChange={setResourceFilter} />
   <FilterSelect placeholder="Event" options={EVENTS} value={eventFilter} onValueChange={setEventFilter} />
   <FilterSelect placeholder="Date" options={DATES} value={dateFilter} onValueChange={setDateFilter} />
   <Input placeholder="Search…" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="w-full sm:w-56" />
   ```

4. **Apply client-side filtering** in `displayEntries` useMemo (lines 65–75) — for demo mode where filters work locally:
   ```ts
   const displayEntries = useMemo(() => {
     const isReal = import.meta.env.VITE_CHAT_MODE === "real";
     let entries = isReal ? storeEntries : DEMO_AUDIT;

     // Client-side filters (used in demo mode; real mode switches to server-side)
     if (actorFilter !== "All actors") {
       entries = entries.filter(e => e.actor === actorFilter);
     }
     if (resourceFilter !== "All resources") {
       entries = entries.filter(e => e.details?.toLowerCase().includes(resourceFilter));
     }
     if (eventFilter !== "All events") {
       entries = entries.filter(e => e.event === eventFilter);
     }
     if (searchQuery) {
       const q = searchQuery.toLowerCase();
       entries = entries.filter(e =>
         e.actor.toLowerCase().includes(q) ||
         e.event.toLowerCase().includes(q) ||
         e.details?.toLowerCase().includes(q)
       );
     }

     // Date filtering (client-side for demo mode)
     if (dateFilter !== "All time") {
       const now = new Date();
       const cutoff = dateFilter === "Today"
         ? new Date(now.getFullYear(), now.getMonth(), now.getDate())
         : dateFilter === "Last 7 days"
           ? new Date(now.getTime() - 7 * 86400000)
           : new Date(now.getTime() - 30 * 86400000);
       entries = entries.filter(e => new Date(e.time).getTime() >= cutoff.getTime());
     }

     if (!isReal) return entries;
     return entries.map(e => ({
       time: e.time,
       actor: e.actor,
       event: e.event,
       details: e.details,
     }));
   }, [storeEntries, actorFilter, resourceFilter, eventFilter, dateFilter, searchQuery]);
   ```

5. **Destructure `loading` and `error`** from store and display them:
   - Show a loading spinner or skeleton while `loading` is true
   - Show an error banner when `error` is non-null (with a dismiss action wired to `clearError`)

### Phase 2: Add Filter Params to `fetchEntries()` in Store

**Who**: UI dev
**Files**: `packages/chat/src/store/audit-store.ts`
**Effort**: Small (~20 lines)

1. **Update the `AuditStoreState` interface** (line 29) to accept filter params:
   ```ts
   fetchEntries: (filters?: {
     actor?: string;
     targetType?: string;
     action?: string;
     from?: string;
     to?: string;
     search?: string;
     limit?: number;
     offset?: number;
   }) => Promise<void>;
   ```

2. **Update `fetchEntries` implementation** (lines 88–108) to build query string:
   ```ts
   async fetchEntries(filters) {
     set({ loading: true, error: null });
     try {
       if (DEMO_MODE) {
         set({ entries: mapDemoEntries(), loading: false });
         return;
       }

       const params = new URLSearchParams();
       if (filters?.actor) params.set("actor", filters.actor);
       if (filters?.targetType) params.set("targetType", filters.targetType);
       if (filters?.action) params.set("action", filters.action);
       if (filters?.from) params.set("from", filters.from);
       if (filters?.to) params.set("to", filters.to);
       if (filters?.search) params.set("search", filters.search);
       if (filters?.limit) params.set("limit", String(filters.limit));
       if (filters?.offset) params.set("offset", String(filters.offset));

       const qs = params.toString();
       const url = qs
         ? `${controlPlaneUrl()}/api/audit?${qs}`
         : `${controlPlaneUrl()}/api/audit`;

       const entries = await fetchJson<AuditApiEntry[]>(url);
       set({ entries: entries.map(mapAuditEntry), loading: false });
     } catch (error) {
       set({
         loading: false,
         error: error instanceof Error ? error.message : "Could not load audit entries",
       });
     }
   },
   ```

### Phase 3: Add Server-Side Filtering to `GET /api/audit`

**Who**: Backend dev
**Files**: `src/index.ts`
**Effort**: Medium (~50 lines)

1. **Parse query parameters** (around line 1476):
   ```ts
   const actor = c.req.query("actor");       // user UUID or user name
   const targetType = c.req.query("targetType");
   const action = c.req.query("action");
   const from = c.req.query("from");
   const to = c.req.query("to");
   const search = c.req.query("search");
   const limit = parseInt(c.req.query("limit") ?? "50", 10);
   const offset = parseInt(c.req.query("offset") ?? "0", 10);
   ```

2. **Build the WHERE clause** conditionally:
   ```ts
   const conditions: SQL[] = [eq(auditLog.organizationId, organizationId)];

   if (actor) {
     // Support both UUID and display-name matching
     conditions.push(eq(auditLog.userId, actor));
   }
   if (targetType) {
     conditions.push(eq(auditLog.targetType, targetType));
   }
   if (action) {
     conditions.push(eq(auditLog.action, action));
   }
   if (from) {
     conditions.push(gte(auditLog.createdAt, new Date(from)));
   }
   if (to) {
     conditions.push(lte(auditLog.createdAt, new Date(to)));
   }
   if (search) {
     // Use ilike for case-insensitive text search across multiple columns.
     // Postgres ILIKE is safe here because we're not exposing it to D1 SQLite.
     const pattern = `%${search}%`;
     conditions.push(
       or(
         ilike(auditLog.userId, pattern),
         ilike(auditLog.action, pattern),
         ilike(auditLog.targetType, pattern),
         ilike(auditLog.targetId, pattern),
         ilike(auditLog.metadata, pattern),
         ilike(auditLog.traceId, pattern),
       ),
     );
   }

   const sanitizedLimit = Math.min(Math.max(limit, 1), 200);
   const sanitizedOffset = Math.max(offset, 0);
   ```

3. **Update the query** to use the dynamic conditions:
   ```ts
   const logs = await db.query.auditLog.findMany({
     where: and(...conditions),
     orderBy: [desc(auditLog.createdAt)],
     limit: sanitizedLimit,
     offset: sanitizedOffset,
   });
   ```

4. **Add user name enrichment** (if needed — the `user` table is in the same PG schema):
   ```ts
   // Option A: LEFT JOIN user and return display name alongside userId
   const logs = await db
     .select({
       id: auditLog.id,
       organizationId: auditLog.organizationId,
       userId: auditLog.userId,
       userName: user.name,  // requires import { user } from "../db/pg/auth-schema"
       action: auditLog.action,
       targetType: auditLog.targetType,
       targetId: auditLog.targetId,
       metadata: auditLog.metadata,
       traceId: auditLog.traceId,
       createdAt: auditLog.createdAt,
     })
     .from(auditLog)
     .leftJoin(user, eq(auditLog.userId, user.id))
     .where(and(...conditions))
     .orderBy(desc(auditLog.createdAt))
     .limit(sanitizedLimit)
     .offset(sanitizedOffset);
   ```

   **Option B (simpler)**: Keep sending `userId` but add an `actorName` enrichment by running a single lookup for unique user IDs:
   ```ts
   const userIds = [...new Set(logs.map(l => l.userId))];
   const users = await db.query.user.findMany({
     where: inArray(user.id, userIds),
     columns: { id: true, name: true },
   });
   const userMap = Object.fromEntries(users.map(u => [u.id, u.name]));
   // Attach actorName to each log row in the response
   ```

   **Recommendation**: Option B is simpler and avoids restructuring the query. Add `actorName` as a computed field on each returned row.

### Phase 4: Add Distinct-Values Endpoints

**Who**: Backend dev
**Files**: `src/index.ts`
**Effort**: Small (~30 lines)

Add two new routes after `GET /api/audit` (around line 1483):

#### `GET /api/audit/actors`

```ts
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
      name: userMap[r.userId] ?? r.userId,
    }))
  );
});
```

#### `GET /api/audit/actions`

```ts
app.get("/api/audit/actions", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const scopeError = requireScope("audit:read")(c);
  if (scopeError) return scopeError;

  const organizationId = c.get("organizationId");
  const db = getPgDb(c.env.HYPERDRIVE.connectionString);

  const rows = await db
    .select({ action: auditLog.action })
    .from(auditLog)
    .where(eq(auditLog.organizationId, organizationId))
    .groupBy(auditLog.action)
    .orderBy(auditLog.action)
    .limit(100);

  return c.json(rows.map(r => r.action));
});
```

These populate the Actor and Event filter dropdowns from real data instead of hardcoded demo names.

### Phase 5: Wire Real-Mode Filter Re-Fetching in Page

**Who**: UI dev
**Files**: `packages/chat/pages/audit.tsx`
**Effort**: Small (~15 lines)

1. **Call `fetchFilterOptions` on mount** alongside `fetchEntries`:
   ```ts
   useEffect(() => {
     fetchEntries();
     fetchFilterOptions();
   }, [fetchEntries, fetchFilterOptions]);
   ```

2. **When any filter changes in real mode, re-fetch with params**:
   ```ts
   useEffect(() => {
     if (import.meta.env.VITE_CHAT_MODE !== "real") return;

     const filters: Parameters<typeof fetchEntries>[0] = {};
     if (actorFilter !== "All actors") filters.actor = actorFilter;
     if (resourceFilter !== "All resources") filters.targetType = resourceFilter;
     if (eventFilter !== "All events") filters.action = eventFilter;
     if (dateFilter !== "All time") {
       const now = new Date();
       if (dateFilter === "Today") {
         filters.from = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
       } else if (dateFilter === "Last 7 days") {
         filters.from = new Date(now.getTime() - 7 * 86400000).toISOString();
       } else if (dateFilter === "Last 30 days") {
         filters.from = new Date(now.getTime() - 30 * 86400000).toISOString();
       }
     }
     if (searchQuery) filters.search = searchQuery;

     fetchEntries(filters);
   }, [actorFilter, resourceFilter, eventFilter, dateFilter, searchQuery, fetchEntries]);
   ```

3. **In demo mode**, keep using the client-side `displayEntries` memo (from Phase 1) — no API calls on filter change.

### Phase 6: Fix `FilterSelect` Options from API Data (Real Mode)

**Who**: UI dev
**Files**: `packages/chat/pages/audit.tsx`
**Effort**: Small (~20 lines)

1. In real mode, replace hardcoded `ACTORS` and `EVENTS` arrays with store's `actorOptions` and `eventOptions`:
   ```tsx
   const { actorOptions, eventOptions } = useAuditStore();
   // ...
   const actorChoices = ["All actors", ...actorOptions.map(a => a.name)];
   const eventChoices = ["All events", ...eventOptions];
   ```

2. Keep `RESOURCES` as hardcoded for now (they map to `targetType` which is stable and finite):
   ```ts
   const RESOURCES = ["All resources", "session", "run", "secret", "environment"];
   ```

3. Keep `DATES` hardcoded (date presets are UI concerns, not data-driven).

### Phase 7: Update Store's `mapAuditEntry` to Use `actorName`

**Who**: UI dev
**Files**: `packages/chat/src/store/audit-store.ts`
**Effort**: Trivial (~3 lines)

1. Extend `AuditApiEntry` to accept `actorName?: string`:
   ```ts
   interface AuditApiEntry {
     id?: string;
     organizationId?: string;
     userId?: string;
     actorName?: string;   // NEW: from server-side JOIN
     action?: string;
     targetType?: string;
     targetId?: string;
     metadata?: string | null;
     createdAt?: string | null;
   }
   ```

2. Update line 54 to prefer `actorName` over raw `userId`:
   ```ts
   actor: entry.actorName ?? entry.userId ?? "Unknown actor",
   ```

---

## 7. File Inventory for This Change

| File | Phase | Change Description |
|------|-------|-------------------|
| `packages/chat/pages/audit.tsx` | 1, 5, 6 | Add local filter state, wire `onValueChange`, add client-side filtering, wire real-mode re-fetch, use API-driven filter options |
| `packages/chat/src/store/audit-store.ts` | 0, 2, 7 | Add `fetchFilterOptions()`, accept filter params in `fetchEntries()`, update `AuditApiEntry` to carry `actorName` |
| `src/index.ts` | 3, 4 | Add query-param parsing + dynamic WHERE, add user-name enrichment, add `GET /api/audit/actors` and `GET /api/audit/actions` endpoints |

---

## 8. Dependencies and Ordering

| Phase | Depends On | Effort | Risk |
|-------|-----------|--------|------|
| 0: `fetchFilterOptions` in store | None (standalone) | Small | Low — no backend dependency for demo mode |
| 1: Client-side filter state | None (standalone) | Small | Low — pure UI change, works in both modes immediately |
| 2: Filter params in `fetchEntries` | Phase 1 (state exists) | Small | Low — store change only, backend will silently ignore unknown params |
| 3: Server-side filtering | Phase 2 (params sent) | Medium | Low — additive change to existing route |
| 4: Distinct-values endpoints | Phase 3 (for context) | Small | Low — new routes, no impact on existing |
| 5: Real-mode re-fetch wiring | Phases 1+2 (state + store) | Small | Low — useEffect dependency array |
| 6: API-driven filter options | Phases 0+4 (options + endpoints) | Small | Low — swaps constants for store data |
| 7: `actorName` enrichment | Phase 3 (server JOIN) | Trivial | Low — field addition |

---

## 9. Verification Checklist

### Demo Mode (default, `VITE_CHAT_MODE !== "real"`)

- [ ] Actor filter: selecting "Kevin" shows only Kevin's rows
- [ ] Resource filter: selecting "secrets" shows only secret-related entries
- [ ] Event filter: selecting "run.created" shows only run.created entries
- [ ] Date filter: selecting "Today" filters to today's entries
- [ ] Search: typing "repo" filters entries containing "repo" in actor, event, or details
- [ ] Multiple filters combine: e.g. Actor="Kevin" + Event="run.created" shows only intersection
- [ ] "All actors"/"All resources"/"All events"/"All time" resets that filter
- [ ] Search clears and shows all entries
- [ ] Loading state shows during fetch (skeleton or spinner)
- [ ] Error state shows banner with dismiss button
- [ ] All demo entries still render correctly

### Real Mode (`VITE_CHAT_MODE === "real"`)

- [ ] Actor dropdown populated from `GET /api/audit/actors` with user names (not UUIDs)
- [ ] Event dropdown populated from `GET /api/audit/actions` with real action names
- [ ] Choosing a filter triggers a re-fetch with matching query params
- [ ] `GET /api/audit?actor=<userId>` returns only that user's entries
- [ ] `GET /api/audit?targetType=secret` returns only secret entries
- [ ] `GET /api/audit?action=run.created` returns only run.created entries
- [ ] `GET /api/audit?from=...&to=...` returns entries in that date range
- [ ] `GET /api/audit?search=<term>` returns entries matching across multiple columns
- [ ] `GET /api/audit?limit=20&offset=40` paginates correctly
- [ ] Multiple params combine: `?actor=<id>&action=run.created&from=...`
- [ ] Actor names display as user names (not raw UUIDs) via `actorName` enrichment
- [ ] ORG owner-only gate still enforced; non-owners get 403
- [ ] `audit:read` scope enforcement still works
- [ ] Response structure unchanged for non-filtered requests (backward compatible)

### Error & Edge Cases

- [ ] No entries matching filter → empty table with "No audit entries found" message
- [ ] Invalid `actor` UUID → empty results, not a crash
- [ ] Malformed `from`/`to` date → 400 error, not a 500
- [ ] `limit` clamped between 1–200, negative → 1
- [ ] `offset` negative → 0
- [ ] Very long `search` string → truncated or safe (no injection)
- [ ] API failure during re-fetch → error banner shown, previous results preserved
- [ ] Filter + empty store → empty table (not loading forever)
- [ ] Quick successive filter changes → only latest request wins (abort previous)

---

## 10. Deferred / Future Work

| Feature | Reason Deferred | Tracking |
|---------|----------------|----------|
| **Pagination controls** (page numbers, "load more") | Requires `?limit=` + `?offset=` — backend support added in Phase 3, but no UI component yet. | Covered by Phase 3 backend support. UI deferred. |
| **Audit detail drill-down** (click row → see full metadata JSON, traceId, linked request chain) | No detail panel exists. Would need a Sheet or expanded row. | TBD |
| **`traceId` filter** | Schema has the column, route doesn't expose it as a filter. Low usage value until detail drill-down exists. | TBD |
| **Actor filter negative lookup** (show entries NOT by user X) | No current need. | TBD |
| **Date range picker** (custom date range beyond presets) | Presets cover common cases. A date picker widget is a future enhancement. | TBD |
| **Export audit log** (CSV/JSON download) | No UI or backend for export. | TBD |
| **Audit event detail page** (click event → full context) | No route or page. | TBD |
| **Auto-refresh** (poll every N seconds) | No polling mechanism. Would conflict with filter state. | TBD |
| **`admin` role access** | Currently `owner` only. Consider allowing `admin` role. | See [2026 audit-actor-names](../gaps-and-issues.md#2026-audit-actor-names) |
