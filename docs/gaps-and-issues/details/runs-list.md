# 2026 runs-list — Filters/search not wired, no store integration

> **Parent gap doc**: [`../gaps-and-issues.md`](../gaps-and-issues.md#2026-runs-list--filtersearch-not-wired-no-store-integration)
> **Priority**: 🟡 UI / Frontend
> **Status**: Unfixed — all content is `DEMO_RUNS` static data; no Zustand store imported, no filters wired, no backend calls.
> **Estimated effort**: 3-5 hours (wire store → add filter state → migrate to RunRow → add backend filter params → wire sheet actions)

---

## Problem

The Runs list page (`runs/index.tsx`) is a fully static demo page. It renders `DEMO_RUNS`
directly from `demo-data.ts`, imports no Zustand store, and has four filter Selects and a
search input that do nothing — zero `onChange`/`onValueChange` handlers.

The Sheet detail drawer reads from `DemoRun` (not `RunRow` from the SDK), and its action
buttons (Export report, Fork run) are no-ops. The review diff link assumes a route prefix
that may not exist in real mode.

## Files & Line Numbers

| File | Lines | Role |
|------|-------|------|
| `packages/chat/pages/runs/index.tsx` | 1-208 | The runs list page — all static |
| `packages/chat/src/store/runs-store.ts` | 1-163 | Zustand store with `fetchRuns`, `fetchRun`, `approveRun` |
| `packages/chat/src/lib/demo-data.ts` | 6-28 | `DemoRun` type + `DEMO_RUNS` array |
| `packages/sdk/src/generated/contracts.ts` | 210-227 | `RunRow` type definition |
| `packages/sdk/src/types.ts` | 10-19, 43-46 | `RunRow` re-export, `ApproveRunInput` type |
| `packages/sdk/src/runs.ts` | 1-39 | SDK `RunsResource` class (`.list()`, `.get()`, `.approve()`) |
| `routes/api/runs/index.ts` | 1-48 | Backend `GET /api/runs` handler |
| `packages/chat/pages/start.tsx` | 87-106 | Reference: how `start.tsx` maps `RunRow → DemoRun`-compatible shape |

---

## Detailed Findings

### 1. Page imports & store usage (`packages/chat/pages/runs/index.tsx`)

**Imports** (lines 1-33):
```typescript
import { useState } from "react";                                   // line 1
import { Check, X } from "lucide-react";                            // line 2
import { AppShell, PageBody } from "@/components/app-shell";         // line 3
import { Button } from "@/components/ui/button";                     // line 4
import { Input } from "@/components/ui/input";                       // line 5
import { Label } from "@/components/ui/label";                       // line 6
import { Badge } from "@/components/ui/badge";                       // line 7
import { Separator } from "@/components/ui/separator";               // line 8
import { Select, SelectContent, SelectItem, SelectTrigger,
         SelectValue } from "@/components/ui/select";                // lines 9-15
import { Table, TableBody, TableCell, TableHead, TableHeader,
         TableRow } from "@/components/ui/table";                    // lines 16-23
import { Sheet, SheetContent, SheetDescription, SheetFooter,
         SheetHeader, SheetTitle } from "@/components/ui/sheet";     // lines 24-31
import { DEMO_RUNS, type DemoRun, type RunStatus } from "@/lib/demo-data"; // line 32
import { cn } from "@/lib/utils";                                    // line 33
```

**No Zustand store imported**. The page only uses `useState` for the `selected` run (line 55).

**No `useEffect` to fetch data** — the page has zero side-effects. No `fetchRuns()` call exists.

### 2. Filter bar — visual only (lines 47-82)

```typescript
const FILTERS: { label: string; placeholder: string; options: string[] }[] = [
  { label: "Repo", placeholder: "All repos",
    options: ["All repos", "background-agent-ui", "api-server", "resume-builder", "job-board"] },
  { label: "Status", placeholder: "All statuses",
    options: ["All statuses", "running", "awaiting approval", "PR opened", "passed", "completed", "failed"] },
  { label: "Actor", placeholder: "All actors",
    options: ["All actors", "Kevin", "CI Repair Bot", "API key"] },
  { label: "Date", placeholder: "Any time",
    options: ["Any time", "Today", "This week", "This month"] },
];
```

The Selects are rendered with **no `value` or `onValueChange`** — they're uncontrolled
placeholders. The Search `Input` immediately after (line 81) also has **no `onChange`** or
controlled `value`.

### 3. Runs table (lines 86-121)

Maps `DEMO_RUNS` directly into table rows. Six columns:
| Column | DemoRun field | Display |
|--------|---------------|---------|
| Time | `run.time` | `whitespace-nowrap text-muted-foreground` |
| Task | `run.task` | `font-medium` |
| Repo | `run.repo` | `whitespace-nowrap font-mono text-xs text-muted-foreground` |
| Actor | `run.actor` | `whitespace-nowrap` |
| Status | `run.status` | `<StatusBadge status={run.status} />` |
| Cost | `run.cost` | `text-right font-mono` |

Each row has `onClick={() => setSelected(run)}` to open the sheet drawer.

### 4. Sheet detail drawer (lines 125-205)

Mounted unconditionally; opens when `selected !== null`.

**Header**: Title `Run #{selected.id}`, description `selected.task`

**Detail grid** (`<dl>` format, lines 135-154, `grid-cols-[120px_1fr]`):
| Field | From DemoRun |
|-------|-------------|
| Repo | `selected.repo` |
| Environment | `selected.environment` |
| Started by | `selected.actor` |
| Sandbox | `selected.sandbox` |
| Model mode | `selected.modelMode` |
| Status | `<StatusBadge status={selected.status} />` |
| Cost | `selected.cost` |
| Runtime | `selected.runtime` |

**Results** (lines 158-172): Maps `selected.results` — each `{label, ok}` gets a
`Check` (emerald) or `X` (destructive) icon.

**Artifacts** (lines 176-189): Maps `selected.artifacts` — each as an `<a href="#">` pill.

**Footer actions** (lines 192-201, `grid-cols-2`):
1. **Open thread** → `href="/"`
2. **Open diff** → `href={/runs/${selected.id}/review}`
3. **Export report** → `<Button variant="outline">` (no-op, no onClick)
4. **Fork run** → `<Button variant="outline">` (no-op, no onClick)

### 5. `packages/chat/src/store/runs-store.ts` — Available methods

```typescript
interface RunsStoreState {
  runs: RunRow[];
  items: Record<string, RunRow>;
  loading: boolean;
  error: string | null;
  fetchRuns: () => Promise<void>;                    // line 46-73
  fetchRun: (id: string) => Promise<RunRow | undefined>;  // line 75-106
  approveRun: (id: string, decision: ApproveRunInput) => Promise<void>; // line 108-140
  updateRun: (run: RunRow) => void;                  // line 142-147
  clearError: () => void;                            // line 149-151
}
```

**Key points**:
- `fetchRuns()` takes **NO parameters** — zero filter/search support at the store level (line 46)
- The store does NOT persist filter state (only `runs` and `items` are persisted via `partialize`, lines 156-159)
- The store uses the **BROKEN mock pattern**: `isRealMode()` → returns `[]` in mock mode (lines 18-20, 47-49)
- `items` is a lookup map keyed by `run.runId` (line 62-63)
- Internal helper `upsertRun()` (lines 30-35) inserts-or-replaces by `runId`

### 6. Filter/search state on the store — NONE

**Confirmed: The store has zero filter state.** No `search`, `repoFilter`, `statusFilter`,
`actorFilter`, `dateFilter`, or any similar field exists.

The SDK's `RunsResource.list()` (sdk/src/runs.ts:14-16) also takes no parameters:
```typescript
async list(): Promise<RunRow[]> {
  return this.client._call<RunRow[]>("/api/runs");
}
```

The backend route (`routes/api/runs/index.ts`) does NOT read query params:
```typescript
// line 34-40
const rows = await withPgDb(conn, (db) =>
  db.select().from(agentRuns)
    .where(eq(agentRuns.tenantId, organizationId))
    .orderBy(desc(agentRuns.createdAt))
    .limit(100)
);
```

No `req.query('status')`, `req.query('repo')`, or any filter is read. The search/filter
pipeline is absent at every layer: frontend → store → SDK → backend.

### 7. `DemoRun` vs `RunRow` — full field comparison

| `DemoRun` (demo-data.ts:14-28) | `RunRow` (contracts.ts:210-227) | Mapped on start page? | Sheet uses? |
|---|---|---|---|
| `id: string` | `runId: string` | ✅ `run.runId → id` | ✅ `selected.id` |
| `time: string` (human-readable) | `createdAt: string` (ISO) | ✅ `.toLocaleDateString()` | ❌ `selected.time` |
| `task: string` | ❌ **no equivalent** | ❌ uses `run.repoName \|\| "Run"` | ✅ `selected.task` |
| `repo: "owner/name"` | `repoOwner \| repoName` | ✅ `${owner}/${name}` | ✅ `selected.repo` |
| `actor: string` | `actorUserId: string\|null` | ✅ `run.actorUserId \|\| "system"` | ✅ `selected.actor` |
| `status: RunStatus` (union) | `status: string` | ✅ via `mapRunStatus()` | ✅ via `StatusBadge` |
| `cost: string` ("$1.42") | `modelSpendUsd: number` | ✅ `$${n.toFixed(2)}` | ✅ `selected.cost` |
| `runtime: string` ("7m 42s") | `runtimeMs: number\|null` | ✅ `${Math.floor(ms/60000)}m` | ✅ `selected.runtime` |
| `sandbox: string` | `sandboxProvider: string` | ✅ `run.sandboxProvider` | ✅ `selected.sandbox` |
| `environment: string` | ❌ **no equivalent** | ✅ defaults to `sandboxProvider` | ✅ `selected.environment` |
| `modelMode: string` | ❌ **no equivalent** | ❌ hardcoded `"default"` | ✅ `selected.modelMode` |
| `results: {label, ok}[]` | ❌ **no equivalent** | ❌ `[]` | ✅ `selected.results` |
| `artifacts: string[]` | ❌ **no equivalent** | ❌ `[]` | ✅ `selected.artifacts` |
| ❌ | `tenantId: string` | — | — |
| ❌ | `apiKeyId: string\|null` | — | — |
| ❌ | `prUrl: string\|null` | — | — |
| ❌ | `testsStatus: string\|null` | — | — |
| ❌ | `traceId: string\|null` | — | — |
| ❌ | `baseBranch: string\|null` | — | — |
| ❌ | `updatedAt: string` | — | — |

**Critical compatibility issue**: The runs list page relies on `task`, `results`, and
`artifacts` fields that don't exist on `RunRow`. The start page already handles this
by defaulting them to placeholder values (`run.repoName || "Run"`, `[]`, `[]`).

### 8. Start page mapping pattern (`packages/chat/pages/start.tsx:87-106`)

Reference implementation for how the same `useRunsStore().runs` data is mapped for
display:

```typescript
const displayRuns = useMemo(() => {
  const isReal = import.meta.env.VITE_CHAT_MODE === "real";
  if (!isReal) return DEMO_RUNS;
  if (storeRuns.length === 0) return [];
  return storeRuns.slice(0, 5).map((run: RunRow) => ({
    id: run.runId,
    time: new Date(run.createdAt).toLocaleDateString(),
    task: run.repoName || "Run",            // ← approximation, no real task field
    repo: `${run.repoOwner}/${run.repoName}`,
    actor: run.actorUserId || "system",
    status: mapRunStatus(run.status),
    cost: run.modelSpendUsd ? `$${run.modelSpendUsd.toFixed(2)}` : "-",
    environment: run.sandboxProvider || "default",
    sandbox: run.sandboxProvider || "modal",
    modelMode: "default",                    // ← hardcoded, no real source
    runtime: run.runtimeMs ? `${Math.floor(run.runtimeMs / 60000)}m` : "-",
    results: [],                             // ← empty, no real source
    artifacts: [],                           // ← empty, no real source
  }));
}, [storeRuns]);
```

The `mapRunStatus()` function (lines 50-58):
```typescript
function mapRunStatus(status: string): RunStatus {
  if (status === "awaiting_approval") return "awaiting approval";
  if (status === "pr_opened" || status === "pr_created") return "PR opened";
  if (status === "running") return "running";
  if (status === "passed") return "passed";
  if (status === "completed") return "completed";
  if (status === "failed") return "failed";
  return "completed";  // fallback
}
```

### 9. `StatusBadge` — duplicated inline

The runs page defines its own `StatusBadge` component (lines 35-45) that is functionally
identical to the `statusBadge()` function in `start.tsx` (lines 34-48). Both handle the
same three cases: destructive (failed), outline (running/awaiting approval), secondary
(others). Minor difference: runs page uses `className="text-emerald-500"` instead of
wrapper component. Both could be extracted to a shared component.

### 10. Sheet actions — current state

| Action | Current | What real mode needs |
|--------|---------|---------------------|
| Open thread | `href="/"` | Navigate to session chat page (needs session ID from run event) |
| Open diff | `/runs/${id}/review` | Review page needs backend wiring (separate gap `2026 run-review`) |
| Export report | No-op | Download/fetch run report from backend (no endpoint exists) |
| Fork run | No-op | Create new session with same repo/config (requires session creation) |

---

## Step-by-Step Implementation Plan

### Phase 1: Wire store to page and fix mock mode (1-2 hours)

**Step 1.1 — Fix `runs-store.ts` mock mode** (prerequisite: covered by `2026 mock-empty-stores`)

The runs-store already uses the BROKEN `isRealMode()` pattern. Fix it per the plan in
[`details/mock-empty-stores.md`](./mock-empty-stores.md).

After fixing, `fetchRuns()` returns `DEMO_RUNS` mapped to `RunRow[]` in mock mode.

**Step 1.2 — Import store in `runs/index.tsx`**

Replace:
```typescript
import { useState } from "react";
```
With:
```typescript
import { useEffect, useState } from "react";
```

Add store import:
```typescript
import { useRunsStore } from "@/store/runs-store";
```

**Step 1.3 — Wire fetch + loading state**

Add to `RunsPage` component body (after line 55, `const [selected, setSelected] = useState...`):
```typescript
const { runs: storeRuns, loading, error, fetchRuns, clearError } = useRunsStore();

useEffect(() => {
  fetchRuns();
}, [fetchRuns]);
```

**Step 1.4 — Add loading/error UI**

Insert after the filter bar section (after line 83, before the table):

```typescript
{loading && <div className="flex justify-center py-8"><span className="text-muted-foreground">Loading runs…</span></div>}
{error && <div className="rounded-md bg-destructive/10 p-4 text-sm text-destructive">{error}</div>}
```

### Phase 2: Add filter/search state (1-2 hours)

**Step 2.1 — Add filter types**

At the top of `runs/index.tsx` (or a new `runs-filters.ts`), define:

```typescript
interface RunsFilters {
  search: string;
  repo: string | null;
  status: string | null;
  actor: string | null;
  date: string | null;
}

const DEFAULT_FILTERS: RunsFilters = {
  search: "",
  repo: null,
  status: null,
  actor: null,
  date: null,
};
```

**Option A (recommended — client-side filtering for now):** Keep filter state local
to the page with `useState`:

```typescript
const [filters, setFilters] = useState<RunsFilters>(DEFAULT_FILTERS);
```

This avoids store changes for a purely UI concern. Switch to server-side filtering
later when the backend supports query params (see Phase 5).

**Option B (server-side prep):** Add filter state to the store (`runs-store.ts`) and
extend `fetchRuns()` to accept filter params — but this requires backend changes too.
Not recommended as a first step.

**Step 2.2 — Wire filter Selects**

Replace each uncontrolled `<Select>` with a controlled one:

```typescript
// Repo filter
<Select value={filters.repo ?? ""}
  onValueChange={(v) => setFilters(f => ({ ...f, repo: v === "All repos" ? null : v }))}>
```

Same pattern for Status, Actor, Date filters. The search Input:

```typescript
<Input placeholder="Search runs…"
  value={filters.search}
  onChange={(e) => setFilters(f => ({ ...f, search: e.target.value }))}
  className="w-full sm:min-w-[200px]" />
```

**Step 2.3 — Apply client-side filter**

Add a `useMemo` after the store fetch to compute `displayRuns`:

```typescript
const displayRuns = useMemo(() => {
  const isReal = import.meta.env.VITE_CHAT_MODE === "real";
  if (!isReal) return DEMO_RUNS;
  // fallback for real mode with no data
  if (storeRuns.length === 0) return [];

  let filtered = storeRuns;

  // Filter by repo
  if (filters.repo) {
    filtered = filtered.filter(r =>
      `${r.repoOwner}/${r.repoName}`.toLowerCase().includes(filters.repo!.toLowerCase())
    );
  }

  // Filter by status
  if (filters.status) {
    filtered = filtered.filter(r => r.status === filters.status
      || mapRunStatus(r.status) === filters.status
    );
  }

  // Filter by search term
  if (filters.search) {
    const q = filters.search.toLowerCase();
    filtered = filtered.filter(r =>
      (r.repoName?.toLowerCase().includes(q) ?? false) ||
      (r.repoOwner?.toLowerCase().includes(q) ?? false) ||
      (r.status?.toLowerCase().includes(q) ?? false)
    );
  }

  // Map to display shape (same pattern as start.tsx)
  return filtered.map((run: RunRow) => ({
    id: run.runId,
    time: new Date(run.createdAt).toLocaleDateString(),
    task: run.repoName || "Run",
    repo: `${run.repoOwner}/${run.repoName}`,
    actor: run.actorUserId || "system",
    status: mapRunStatus(run.status),
    cost: run.modelSpendUsd ? `$${run.modelSpendUsd.toFixed(2)}` : "-",
    environment: run.sandboxProvider || "default",
    sandbox: run.sandboxProvider || "modal",
    modelMode: "default",
    runtime: run.runtimeMs ? `${Math.floor(run.runtimeMs / 60000)}m` : "-",
    results: [],
    artifacts: [],
  }));
}, [storeRuns, filters]);
```

### Phase 3: Migrate sheet to RunRow + Connect actions (1-2 hours)

**Step 3.1 — Import `RunDetail` type**

```typescript
import type { RunRow, RunDetail } from "@agent-coordinator/sdk";
```

**Step 3.2 — Change selected state type**

Replace:
```typescript
const [selected, setSelected] = useState<DemoRun | null>(null);
```
With:
```typescript
const [selected, setSelected] = useState<{ row: RunRow; detail?: RunDetail } | null>(null);
```

When clicking a table row, fetch the run detail:
```typescript
onClick={async () => {
  const detail = await fetchRun(run.runId);
  setSelected({ row: run, detail });
}}
```

**Step 3.3 — Update sheet content**

Adapt the sheet to render from `RunRow` fields instead of `DemoRun`:

| Sheet field | Old: `selected.foo` | New: `selected.row.foo` | Notes |
|---|---|---|---|
| Title | `selected.id` | `selected.row.runId` | Direct |
| Description | `selected.task` | `selected.row.repoName ?? "Run"` | No `task` field exists |
| Repo | `selected.repo` | `${row.repoOwner}/${row.repoName}` | Split field |
| Environment | `selected.environment` | `row.sandboxProvider ?? "default"` | No environment field |
| Started by | `selected.actor` | `row.actorUserId ?? "system"` | |
| Sandbox | `selected.sandbox` | `row.sandboxProvider` | Direct |
| Model mode | `selected.modelMode` | `"default"` | No model mode stored |
| Status | `selected.status` | `mapRunStatus(row.status)` | Via existing mapper |
| Cost | `selected.cost` | `row.modelSpendUsd ? $${row.modelSpendUsd.toFixed(2)} : "-"` | Raw number |
| Runtime | `selected.runtime` | `row.runtimeMs ? ${Math.floor(row.runtimeMs / 60000)}m : "-"` | Raw ms |
| Results | `selected.results` | Derive from `detail?.events ?? []` | Parse event types |
| Artifacts | `selected.artifacts` | `[]` | No artifacts in RunRow yet |

**Step 3.4 — Wire sheet actions**

- **Open thread**: Real mode — navigate to session chat page. Parse `traceId` from
  `selected.row.traceId` to find the session. Mock mode — keep `href="/"`.
- **Open diff**: Needs `selected.detail?.events` to find PR URL. If `selected.row.prUrl`
  exists, link there directly. Otherwise keep `/runs/${id}/review`.
- **Export report**: Needs a `/api/runs/:id/export` endpoint (does not exist yet).
  For now, stub with `toast.info("Export not yet available")`.
- **Fork run**: Needs session creation. Call `createSession()` from sessions store
  with same repo. Stub for now.

### Phase 4: Extract shared `StatusBadge` and `mapRunStatus` (0.5 hours)

Both `pages/runs/index.tsx` and `pages/start.tsx` define functionally identical
`StatusBadge` components. Extract to a shared location:

- Create `packages/chat/src/components/run-status-badge.tsx` that exports `<RunStatusBadge>`
  and `mapRunStatus()` (the string→RunStatus mapper).
- Import in both pages instead of the inline definitions.

### Phase 5: Add backend filter support (1-2 hours, optional for full real mode)

**Step 5.1 — Extend SDK `RunsResource.list()`**

In `packages/sdk/src/runs.ts`, add optional filter params:

```typescript
interface RunsListOptions {
  status?: string;
  repoOwner?: string;
  repoName?: string;
  actorUserId?: string;
  search?: string;
  limit?: number;
  before?: string;  // cursor pagination by createdAt
}

async list(opts?: RunsListOptions): Promise<RunRow[]> {
  const params = new URLSearchParams();
  if (opts?.status) params.set("status", opts.status);
  if (opts?.repoOwner) params.set("repoOwner", opts.repoOwner);
  if (opts?.repoName) params.set("repoName", opts.repoName);
  if (opts?.actorUserId) params.set("actorUserId", opts.actorUserId);
  if (opts?.search) params.set("search", opts.search);
  if (opts?.limit) params.set("limit", String(opts.limit));
  const qs = params.toString();
  return this.client._call<RunRow[]>(`/api/runs${qs ? `?${qs}` : ""}`);
}
```

**Step 5.2 — Update backend route**

In `routes/api/runs/index.ts`, read query params from `cloud.req.query()`:

```typescript
export const GET = defineHandler(async (cloud) => {
  const c = cloud as unknown as RouteContext;
  // ... auth gates ...
  const organizationId = c.get("organizationId");

  const status = cloud.req.query("status");
  const repoOwner = cloud.req.query("repoOwner");
  const repoName = cloud.req.query("repoName");
  const actorUserId = cloud.req.query("actorUserId");
  const search = cloud.req.query("search");
  const limit = parseInt(cloud.req.query("limit") ?? "100", 10);

  try {
    const rows = await withPgDb(conn, (db) => {
      let query = db.select().from(agentRuns)
        .where(eq(agentRuns.tenantId, organizationId));

      if (status) query = query.where(eq(agentRuns.status, status));
      if (repoOwner) query = query.where(eq(agentRuns.repoOwner, repoOwner));
      if (repoName) query = query.where(eq(agentRuns.repoName, repoName));
      if (actorUserId) query = query.where(eq(agentRuns.actorUserId, actorUserId));
      // search: ILIKE on repoName + repoOwner
      if (search) {
        query = query.where(
          or(
            ilike(agentRuns.repoName, `%${search}%`),
            ilike(agentRuns.repoOwner, `%${search}%`),
          )
        );
      }

      return query.orderBy(desc(agentRuns.createdAt)).limit(Math.min(limit, 500));
    });
    return c.json(rows);
  } catch (e) { /* ... */ }
});
```

**Step 5.3 — Update store `fetchRuns()`**

Accept optional filter params and pass them through to the SDK:

```typescript
fetchRuns: async (filters?: RunsListOptions) => {
  // ...
  const runs = await client.runs.list(filters);
  // ...
}
```

### Phase 6: Extend RunRow with task/results/artifacts (future, requires DB migration)

The `task` (user intent), `results` (eval outcomes), and `artifacts` fields don't exist
on `RunRow`. The Do flushes run metadata into Postgres, but the schema
(`src/db/pg/schema.ts` → `agentRuns` table) likely also lacks these fields.

Until a DB migration adds them, the runs page will show:
- `task` → fallback to `repoName || "Run"` (as start.tsx does)
- `results` → `[]` (hide results section when empty)
- `artifacts` → `[]` (hide artifacts section when empty)

---

## Verification

After implementing phases 1-3:

```bash
# Mock mode — should show 4 demo runs with working filters
cd packages/chat && npm run dev
# → Runs page shows demo data
# → Repo filter filters the table
# → Status filter filters by status
# → Search filters by text
# → Click a row → sheet opens with correct data
# → Sheet actions are wired (or stubbed with toast)

# Real mode — should use store data
VITE_CHAT_MODE=real npm run dev
# → Runs page loads from store
# → Shows loading state while fetchRuns() is in flight
# → Shows error state if backend fails
# → Shows data when store has runs
```

---

## Files Changed

- `packages/chat/pages/runs/index.tsx` — Major rewrite: wire store, add filters, migrate to RunRow
- `packages/chat/src/store/runs-store.ts` — Fix mock mode (shared with `2026 mock-empty-stores`)
- `packages/chat/src/components/run-status-badge.tsx` — NEW: shared component
- `packages/chat/pages/start.tsx` — Minor: use shared status badge component
- `packages/sdk/src/runs.ts` — Optional: add filter params to `.list()`
- `routes/api/runs/index.ts` — Optional: read filter query params
- `packages/sdk/src/generated/contracts.ts` — Read-only: reference RunRow definition

## Dependencies

- Blocked by `2026 mock-empty-stores` (or merged with it) — without fixing mock mode, the
  runs page will show empty data when wired to the store in mock mode.
- The detail sheet's `results` and `artifacts` sections will be empty until RunRow or
  RunDetail is extended with these fields.
- "Open diff" action depends on `2026 run-review` gap for a working review page.
- "Export report" and "Fork run" require backend endpoints that don't exist yet.
