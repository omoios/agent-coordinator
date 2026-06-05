# 2026 run-review — All content hardcoded, no backend wiring

> **Parent gap doc**: [`../gaps-and-issues.md`](../gaps-and-issues.md#2026-run-review--all-content-hardcoded-no-backend-wiring)
> **Priority**: 🟡 UI / Frontend
> **Status**: Unfixed — every value on the page is a hardcoded constant; every action button is a no-op.
> **Estimated effort**: 10-15 hours (extend SDK types → add DB columns → wire DO flush → wire page to store → connect action buttons)

---

## Problem

The Run Review page (`runs/[id]/review.tsx`) is an entirely static demo page. All content
is hardcoded as module-level constants — agent summary, changed files, test plan, eval
results, risk assessment, diff content, PR title. No Zustand store is imported. The four
action buttons (Approve Draft PR, Request Changes, Discard, Rerun Tests) are all no-ops.
The "Send to Agent" button in the Request Changes dialog only calls `toast.success()`.

Meanwhile, the **backend does have** review-decision recording (`POST /api/runs/:id/approval`)
and a run detail endpoint (`GET /api/runs/:id`), but the `RunDetail` type returned by the
backend is missing every review-scoped field the page displays. The `runs-store` Zustand
store has an `approveRun()` method that works, but the review page never imports it.

**This page is the review/approval gateway** (T6 in the design docs) — it's the reason
the entire platform exists (agent does work → human reviews → approves/requests changes).
Making it work requires changes at every layer: SDK types, DB schema, DO flush, backend
endpoints, store wiring, and page wiring.

## Files & Line Numbers

### Frontend — review page

| File | Lines | Role |
|------|-------|------|
| `packages/chat/pages/runs/[id]/review.tsx` | 1-265 | The review page — 100% hardcoded |
| `packages/chat/src/lib/demo-data.ts` | 6-28, 245-247 | `DemoRun` type + `findRun(id)` — only data source |
| `packages/chat/src/store/runs-store.ts` | 1-163 | Zustand store with `approveRun()` method |
| `packages/chat/src/store/runs-store.ts` | 108-140 | `approveRun(id, decision)` — fully wired to SDK |

### SDK / types

| File | Lines | Role |
|------|-------|------|
| `packages/sdk/src/generated/contracts.ts` | 210-255 | `RunRow`, `RunEventRow`, `RunApproval`, `RunDetail` |
| `packages/sdk/src/generated/contracts.ts` | 239-262 | `RunDecision`, `RunApproval`, `CreateApprovalBody` |
| `packages/sdk/src/types.ts` | 10-19 | Re-exports of contract types |
| `packages/sdk/src/types.ts` | 43-46 | `ApproveRunInput` type |
| `packages/sdk/src/runs.ts` | 1-39 | `RunsResource` — `.list()`, `.get()`, `.approve()` |

### Backend endpoints

| File | Lines | Role |
|------|-------|------|
| `routes/api/runs/[id].ts` | 1-60 | `GET /api/runs/:id` — returns `RunDetail` (RunRow + events + approvals) |
| `routes/api/runs/[id]/approval.ts` | 1-96 | `POST /api/runs/:id/approval` — records approve/changes_requested/discarded |
| `routes/api/runs/index.ts` | 1-48 | `GET /api/runs` — list runs |

### Backend DB / DO

| File | Lines | Role |
|------|-------|------|
| `src/db/pg/schema.ts` | 43-80 | `agentRuns` table definition — no review fields |
| `src/db/pg/schema.ts` | 87-106 | `agentRunEvents` table — `data` is JSON text |
| `src/db/pg/schema.ts` | 114-131 | `agentRunApprovals` table — review decisions |
| `src/do/session-do.ts` | 1085-1165 | `buildRunRecord()` — flush to Postgres, no review fields |

---

## Detailed Findings

### 1. Review page — all hardcoded constants

The page at `packages/chat/pages/runs/[id]/review.tsx` has **zero dynamic data**. Every
section is fed from a module-level constant:

| Constant | Line | Value | Type |
|----------|------|-------|------|
| `CHANGED_FILES` | 36 | `["checkout/session.ts", "checkout.test.ts", "package.json"]` | `string[]` |
| `AGENT_SUMMARY` | 38-42 | "The checkout session expiry was being set in seconds while the Stripe SDK expects milliseconds…" | free-text string |
| `TEST_PLAN` | 44 | `["pnpm test checkout", "pnpm lint"]` | `string[]` |
| `EVAL_RESULTS` | 46-51 | `["Tests must pass", "No secret leaks", "Diff is minimal", "No unrelated files changed"]` | `string[]` |
| Risk text | 220 | `"Low. Test-only change. No runtime behavior changed."` | inline JSX string |
| PR title | 103 | `"Draft PR: Fix checkout session expiry"` | inline JSX string |
| Diff content | 158-163 | Hardcoded red/green lines `-3600` / `+3600 * 1000` | inline JSX `<pre>` |
| Status badge | 112 | `"Awaiting approval"` | inline `<Badge>` |
| Tests badge | 116-118 | `"Passed"` (emerald) | inline `<Badge>` |
| Evals badge | 122-124 | `"Passed"` (emerald) | inline `<Badge>` |

**Page structure** (rendered order):

```
┌─────────────────────────────────────┐
│ Header Card                         │
│  Title: "Draft PR: Fix checkout..." │ ← hardcoded PR title
│  Run #1024 · autoworkz/background…  │ ← run.id + run.repo from demo-data
│  Status: Awaiting approval          │ ← hardcoded
│  Tests: Passed                      │ ← hardcoded badge
│  Evals: Passed                      │ ← hardcoded badge
├─────────────────────────────────────┤
│ Two-column: Changed Files + Diff    │
│  CHANGED_FILES[] → <a href="#">     │ ← hardcoded, dead link (#)
│  Split Diff: checkout/session.ts    │ ← hardcoded file name + diff hunk
├─────────────────────────────────────┤
│ Agent Summary                       │
│  AGENT_SUMMARY                      │ ← hardcoded paragraph
├─────────────────────────────────────┤
│ Test Plan              │ Eval Results│
│  TEST_PLAN[] → CheckRow │ EVAL_RESULTS[] → CheckRow
├─────────────────────────────────────┤
│ Risk Assessment                     │
│  "Low. Test-only change…"          │ ← hardcoded risk text
├─────────────────────────────────────┤
│ STICKY ACTION BAR                   │
│  [Approve Draft PR]                 │ ← no onClick, submit nothing
│  [Request Changes]                  │ ← opens dialog (no-op submit)
│  [Discard]                          │ ← no onClick
│  [Rerun Tests]                      │ ← no onClick
└─────────────────────────────────────┘
```

### 2. Store usage — NONE

**Confirmed: The review page does NOT import any Zustand store.**

```typescript
// lines 1-34 — imports in the review page
import { useState } from "react";                                          // line 1
import { useParams } from "@void/react";                                   // line 2
import { toast } from "sonner";                                            // line 3
import { Check, FileText } from "lucide-react";                            // line 4
import { AppShell, PageBody } from "@/components/app-shell";               // line 5
import { Button } from "@/components/ui/button";                           // line 6
import { Badge } from "@/components/ui/badge";                             // line 7
import { Textarea } from "@/components/ui/textarea";                       // line 8
import { Label } from "@/components/ui/label";                             // line 9
import { Card, CardContent, CardDescription, CardHeader, CardTitle }       // lines 10-16
  from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader,              // lines 17-24
         EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Dialog, DialogClose, DialogContent, DialogDescription,           // lines 25-33
         DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { findRun } from "@/lib/demo-data";                                 // line 34 — ONLY data source
```

**No `import { useRunsStore } …` anywhere** — no `fetchRun()`, no `approveRun()`.

The only data binding is:
```typescript
// line 63-64
const { id } = useParams<{ id: string }>();
const run = findRun(id);  // ← from demo-data, not store
```

### 3. SDK RunDetail type — what exists

`RunDetail` (`packages/sdk/src/generated/contracts.ts:252-255`):
```typescript
export interface RunDetail extends RunRow {
  events: RunEventRow[];
  approvals: RunApproval[];
}
```

`RunRow` (`contracts.ts:210-227`):
```typescript
export interface RunRow {
  runId: string;
  tenantId: string;
  repoOwner: string | null;
  repoName: string | null;
  baseBranch: string | null;
  actorUserId: string | null;
  apiKeyId: string | null;
  status: string;
  prUrl: string | null;
  testsStatus: string | null;
  runtimeMs: number | null;
  modelSpendUsd: number;
  sandboxProvider: string;
  traceId: string | null;
  createdAt: string;
  updatedAt: string;
}
```

`RunEventRow` (`contracts.ts:229-237`):
```typescript
export interface RunEventRow {
  id: number;
  runId: string;
  tenantId: string;
  type: string;
  data: string | null;   // ← JSON text — could carry review data
  seq: number;
  createdAt: string;
}
```

`RunApproval` (`contracts.ts:241-250`):
```typescript
export interface RunApproval {
  id: number;
  runId: string;
  tenantId: string;
  reviewerUserId: string | null;
  reviewerApiKeyId: string | null;
  decision: RunDecision;     // "approved" | "changes_requested" | "discarded"
  comment: string | null;
  createdAt: string;
}
```

`ApproveRunInput` (`sdk/src/types.ts:43-46`):
```typescript
export interface ApproveRunInput {
  decision: "approved" | "changes_requested" | "discarded";
  comment?: string;
}
```

### 4. What RunDetail is MISSING — 7 hardcoded fields with no backend support

| Review page field | Current source | Exists on RunRow/RunDetail? | Needed action |
|---|---|---|---|
| `prTitle` (e.g. "Fix checkout session expiry") | JSX hardcoded line 103 | ❌ NOT on RunRow — only `prUrl` exists | Add `prTitle` to RunRow or derive from session title |
| `changedFiles: string[]` | HARDCODED line 36 | ❌ Not on RunRow, not on RunDetail | Add to RunRow + DB + DO flush |
| `agentSummary: string` | HARDCODED line 38-42 | ❌ Not on RunRow, not on RunDetail | Add to RunRow + DB + DO flush |
| `testPlan: string[]` | HARDCODED line 44 | ❌ Not on RunRow, not on RunDetail | Add to RunRow or derive from events |
| `evalResults: string[]` | HARDCODED line 46-51 | ❌ Not on RunRow, not on RunDetail | Add to RunRow or derive from events |
| `risk: string` | JSX hardcoded line 220 | ❌ Not on RunRow, not on RunDetail | Add or derive from event data |
| `diff` content | JSX hardcoded line 158-163 | ❌ Not on RunRow, not on RunDetail | Store diff patch file; serve via new endpoint |
| `evalsStatus: "passed" | "failed"` | Badge hardcoded line 122 | ❌ Not on RunRow — only `testsStatus` exists | Add `evalsStatus` to RunRow + DB + DO flush |

### 5. Action buttons — what they are vs. what exists in the store/SDK

| Button | Line | Current behavior | Store method exists? | SDK method exists? | Backend exists? |
|--------|------|-------------------|---------------------|--------------------|------------------|
| **Approve Draft PR** | 228 | No `onClick` | ✅ `runs-store.approveRun(id, { decision: "approved" })` | ✅ `client.runs.approve(id, input)` | ✅ `POST /api/runs/:id/approval` |
| **Request Changes** | 229 | Opens dialog (lines 238-262) | ✅ Same `approveRun(id, { decision: "changes_requested", comment })` | ✅ Same | ✅ Same endpoint |
| **Discard** | 232 | No `onClick` | ✅ `approveRun(id, { decision: "discarded" })` | ✅ Same | ✅ Same endpoint |
| **Rerun Tests** | 233 | No `onClick` | ❌ No method exists | ❌ No `.rerun()` method | ❌ No endpoint exists |
| **Send to Agent** (dialog) | 259 | `toast.success("Sent to agent.")` | ❌ No `sendFeedback()` method | ❌ No endpoint exists | ❌ No `POST /api/runs/:id/feedback` |

**Key insight**: Approve/Request Changes/Discard are **already fully wired** at the store/SDK/backend layer. Only the page needs to be wired. Rerun Tests and Send to Agent need entirely new infrastructure.

### 6. Store `approveRun()` — full signature

From `packages/chat/src/store/runs-store.ts:108-140`:

```typescript
async approveRun(id: string, decision: ApproveRunInput): Promise<void> {
  if (!isRealMode()) {
    set({ loading: false, error: null });
    return;
  }
  const client = getSdkClient();
  if (!client) {
    set({ loading: false, error: null });
    return;
  }
  set({ loading: true, error: null });
  try {
    await client.runs.approve(id, decision);
    const detail = await client.runs.get(id);
    set((state) => ({
      runs: upsertRun(state.runs, detail),
      items: { ...state.items, [detail.runId]: detail },
      loading: false,
      error: null,
    }));
  } catch (error) {
    set({
      loading: false,
      error: error instanceof Error ? error.message : "Failed to approve run",
    });
  }
}
```

**Important caveat**: In mock mode, `approveRun()` is a silent no-op — it sets `loading: false` and returns. The page needs to handle this by either:
- (a) Updating local state optimistically in mock mode, or
- (b) Adding a mock fallback to the store's `approveRun()` (preferred — see `2026 mock-empty-stores`)

### 7. `ApproveRunInput` type

From `packages/sdk/src/types.ts:43-46`:

```typescript
export interface ApproveRunInput {
  decision: "approved" | "changes_requested" | "discarded";
  comment?: string;
}
```

### 8. Backend `POST /api/runs/:id/approval` — full signature

From `routes/api/runs/[id]/approval.ts:19-96`:

- **Method**: `POST`
- **URL**: `/api/runs/:id/approval`
- **Auth**: `runs:write` scope required
- **Body**: `{ decision: "approved" | "changes_requested" | "discarded", comment?: string }`
- **Tenant isolation**: Existence check `WHERE tenantId = orgId` before insert — 404 if not found
- **Error responses**: `400` (invalid decision), `404` (run not found), `502` (DB error)
- **Success**: `201` with the `RunApproval` row
- **Idempotency**: Append-only — each call adds a new decision row (not upsert)
- **Audit**: Only `"approved"` decisions create audit log entries (via `buildApprovalGrantedAudit`)

**Note**: The backend does NOT push the decision back to the DO or notify the sandbox. Decisions are recorded in Postgres only. The `execution_complete` event in the DO does not react to approval decisions. This means:
- Approving a run does NOT trigger a PR merge
- Discarding a run does NOT cancel the running sandbox
- Requesting changes does NOT send feedback to the agent

These are deliberate design gaps — the DO is ephemeral and the run is already terminal by the time the review page is shown. The approval record exists for auditing; the post-approval actions (merge PR, re-run, etc.) must be built separately.

### 9. Backend `GET /api/runs/:id` — what it returns

From `routes/api/runs/[id].ts:33-54`:

```typescript
const run = runRows[0];  // from SELECT * FROM agent_runs WHERE runId = :id AND tenantId = :orgId
const events = await db.select().from(agentRunEvents)
  .where(eq(agentRunEvents.runId, id))
  .orderBy(asc(agentRunEvents.seq));
const approvals = await db.select().from(agentRunApprovals)
  .where(eq(agentRunApprovals.runId, id))
  .orderBy(desc(agentRunApprovals.createdAt));
return { ...run, events, approvals };
```

Returns `RunRow + { events: RunEventRow[], approvals: RunApproval[] }`. No review fields.

### 10. DB schema — `agentRuns` table has no review fields

From `src/db/pg/schema.ts:43-80`:

| Column | Type | Notes |
|--------|------|-------|
| `run_id` | text PK | = session id |
| `tenant_id` | text NOT NULL | org isolation |
| `repo_owner` | text | |
| `repo_name` | text | |
| `base_branch` | text | |
| `actor_user_id` | text | |
| `api_key_id` | text | |
| `status` | text NOT NULL | completed/failed/stopped/deleted |
| `pr_url` | text | |
| `tests_status` | text | |
| `runtime_ms` | integer | |
| `model_spend_usd` | double | |
| `sandbox_provider` | text | hardcoded "modal" |
| `trace_id` | text | |
| `created_at` | timestamp | |
| `updated_at` | timestamp | |

**Missing columns**: `pr_title`, `summary`, `changed_files` (JSON text), `test_plan` (JSON text), `eval_results` (JSON text), `risk_text`, `evals_status`.

### 11. DO `buildRunRecord()` — no review field enrichment

From `src/do/session-do.ts:1085-1165`:

The DO flush reads from the DO's private SQLite (`events` table) and enriches only:
- `prUrl` — parsed from any event with `parsed.prUrl ?? parsed.pr_url`
- `testsStatus` — parsed from `smoke_test` events with `parsed.result`

**No enrichment for**: summary, changed files, test plan, eval results, risk, PR title.

The event log's `data` column (JSON text) potentially carries all this information from
the sandbox bridge — it just needs to be parsed and stored.

---

## Implementation Plan

### Phase 0: Add review fields to the data layer (DB + SDK + DO flush)

**Estimated: 4-6 hours**

**Step 0.1 — Extend `agentRuns` table with review columns**

In `src/db/pg/schema.ts`, add columns to the `agentRuns` table:

```typescript
// New columns (add after existing columns, around line 67):
prTitle: text("pr_title"),
summary: text("summary"),                         // agent's explanation (free text)
changedFiles: text("changed_files"),              // JSON array: string[]
testPlan: text("test_plan"),                      // JSON array: string[]
evalResults: text("eval_results"),                // JSON array: string[]
riskText: text("risk_text"),                      // free-text risk assessment
evalsStatus: text("evals_status"),                // "passing" | "failed" | null
```

Generate migration: `npm run db:generate` (creates new SQL in `drizzle-pg/`).

**Step 0.2 — Extend SDK contracts**

In `packages/sdk/src/generated/contracts.ts`, add fields to `RunRow` (lines 210-227):

```typescript
export interface RunRow {
  // … existing fields unchanged …
  prTitle: string | null;
  summary: string | null;
  changedFiles: string | null;   // JSON string — parse on client
  testPlan: string | null;       // JSON string — parse on client
  evalResults: string | null;    // JSON string — parse on client
  riskText: string | null;
  evalsStatus: string | null;
}
```

**Note**: `changedFiles`, `testPlan`, and `evalResults` are stored as JSON strings (TEXT in
Postgres). The page will `JSON.parse()` them. This avoids a JOIN or a new table. These could
be typed helpers on the frontend:

```typescript
function parseChangedFiles(run: RunRow): string[] {
  if (!run.changedFiles) return [];
  try { return JSON.parse(run.changedFiles); } catch { return []; }
}
```

**Step 0.3 — Enrich `buildRunRecord()` to extract review fields from events**

In `src/do/session-do.ts`, within the event-enrichment loop (lines 1122-1135), add:

```typescript
// After the prUrl/testsStatus extraction (line 1135):
let summary: string | null = null;
let changedFiles: string | null = null;
let testPlan: string | null = null;
let evalResults: string | null = null;
let riskText: string | null = null;
let evalsStatus: string | null = null;
let prTitle: string | null = null;

for (const row of eventRows) {
  const raw = typeof row.data === "string" ? row.data : null;
  if (!raw) continue;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    // Extract review fields from relevant event types
    if (parsed.type === "execution_complete" || parsed.type === "draft_pr") {
      if (typeof parsed.summary === "string") summary = parsed.summary;
      if (typeof parsed.prTitle === "string") prTitle = parsed.prTitle;
      if (typeof parsed.riskText === "string") riskText = parsed.riskText;
      if (typeof parsed.evalsStatus === "string") evalsStatus = parsed.evalsStatus;
      if (Array.isArray(parsed.changedFiles)) {
        changedFiles = JSON.stringify(parsed.changedFiles);
      }
      if (Array.isArray(parsed.testPlan)) {
        testPlan = JSON.stringify(parsed.testPlan);
      }
      if (Array.isArray(parsed.evalResults)) {
        evalResults = JSON.stringify(parsed.evalResults);
      }
    }
  } catch {
    /* skip non-JSON events */
  }
}
```

Then add these fields to the `run` object (lines 1138-1155):

```typescript
const run: typeof agentRuns.$inferInsert = {
  // … existing fields …
  prTitle,
  summary,
  changedFiles,
  testPlan,
  evalResults,
  riskText,
  evalsStatus,
};
```

**Step 0.4 — Update backend `GET /api/runs/:id` endpoint**

No changes needed here — the new fields are on `agentRuns` and are returned automatically
by the `SELECT *` on line 35. The SDK types are what gate the frontend.

---

### Phase 1: Wire review page to store + SDK types (2-3 hours)

**Step 1.1 — Replace `findRun` with store call**

In `packages/chat/pages/runs/[id]/review.tsx`:

```typescript
// Change imports:
// REMOVE: import { findRun } from "@/lib/demo-data";
// ADD:
import { useEffect, useState } from "react";
import { useRunsStore } from "@/store/runs-store";
import type { RunDetail, RunRow } from "@agent-coordinator/sdk";
```

Replace lines 62-90 (the render-if-not-found block):

```typescript
export default function RunReviewPage() {
  const { id } = useParams<{ id: string }>();
  const { items, loading, error, fetchRun, approveRun } = useRunsStore();
  const [run, setRun] = useState<RunDetail | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    const load = async () => {
      const isReal = import.meta.env.VITE_CHAT_MODE === "real";
      if (!isReal) {
        // Mock mode: use demo-data
        const { findRun } = await import("@/lib/demo-data");
        const demo = findRun(id);
        if (demo) {
          setRun({
            runId: demo.id,
            tenantId: "",
            repoOwner: demo.repo.split("/")[0],
            repoName: demo.repo.split("/")[1] || demo.repo,
            baseBranch: null,
            actorUserId: demo.actor,
            apiKeyId: null,
            status: demo.status,
            prUrl: null,
            testsStatus: demo.results.find(r => r.label === "tests passed")?.ok ? "passed" : null,
            runtimeMs: null,
            modelSpendUsd: 0,
            sandboxProvider: demo.sandbox,
            traceId: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            events: [],
            approvals: [],
          } as RunDetail);
        }
        return;
      }
      const detail = await fetchRun(id);
      if (detail) setRun(detail as RunDetail);
    };
    load();
  }, [id, fetchRun]);

  if (!run && !loading) {
    return /* … empty state (same as current lines 67-90) … */;
  }
```

**Step 1.2 — Replace hardcoded content with `run` fields**

Replace each hardcoded section:

```typescript
// PR title (line 103):
<CardTitle>Draft PR: {run.prTitle ?? "Untitled"}</CardTitle>

// Status badge (line 112):
<Badge variant="outline">
  {run.approvals.length > 0
    ? run.approvals[0].decision === "approved" ? "Approved"
    : run.approvals[0].decision === "changes_requested" ? "Changes requested"
    : "Discarded"
    : "Awaiting approval"}
</Badge>

// Tests badge (line 117):
<Badge variant="secondary" className={run.testsStatus === "passed" ? "text-emerald-500" : "text-destructive"}>
  {run.testsStatus === "passed" ? "Passed" : run.testsStatus ?? "N/A"}
</Badge>

// Evals badge (line 122):
<Badge variant="secondary" className={run.evalsStatus === "passing" ? "text-emerald-500" : "text-destructive"}>
  {run.evalsStatus === "passing" ? "Passed" : run.evalsStatus ?? "N/A"}
</Badge>

// Changed Files (line 136-145):
{parseChangedFiles(run).map((f) => ( … ))}

// Agent Summary (line 179-182):
<p className="text-sm leading-relaxed text-muted-foreground">
  {run.summary}
</p>

// Test Plan (line 193-195):
{parseTestPlan(run).map((t) => (<CheckRow key={t} label={t} />))}

// Eval Results (line 206-208):
{parseEvalResults(run).map((e) => (<CheckRow key={e} label={e} />))}

// Risk (line 219-221):
<p className="text-sm text-muted-foreground">{run.riskText}</p>
```

With helper functions:

```typescript
function parseChangedFiles(run: RunRow): string[] {
  if (!run.changedFiles) return [];
  try { return JSON.parse(run.changedFiles); } catch { return []; }
}
function parseTestPlan(run: RunRow): string[] {
  if (!run.testPlan) return [];
  try { return JSON.parse(run.testPlan); } catch { return []; }
}
function parseEvalResults(run: RunRow): string[] {
  if (!run.evalResults) return [];
  try { return JSON.parse(run.evalResults); } catch { return []; }
}
```

**Step 1.3 — Add diff content handling**

The diff is trickier — it's not a single field. Options:

**(Option A — Recommended): Store diff as a field on RunRow.**

Add `diffPatch: text("diff_patch")` to the DB and `RunRow`. The sandbox would need to
emit the full diff patch in an event, and the DO would store it. Then display it on the
page using a syntax-highlighted diff component (rather than the current hardcoded red/green
lines).

**(Option B — Quicker): Derive from RunEventRow.**

Scan events for `type: "tool_call"` or similar with tool output containing a diff. Parse
the output for diff hunks. More fragile but avoids a DB migration for diffs alone.

**For this plan, implement Option A** — store a `diffPatch` field on `RunRow`.

---

### Phase 2: Wire action buttons (1 hour)

**Step 2.1 — Wire Approve Draft PR button (line 228)**

```typescript
<Button
  onClick={async () => {
    await approveRun(run.runId, { decision: "approved" });
    toast.success("Draft PR approved");
    // Re-fetch to show updated approval state
    const updated = await fetchRun(run.runId);
    if (updated) setRun(updated as RunDetail);
  }}
>
  Approve Draft PR
</Button>
```

**Step 2.2 — Wire Request Changes button + dialog (lines 229, 238-262)**

```typescript
// Button (line 229):
<Button variant="outline" onClick={() => { setFeedback(""); setDialogOpen(true); }}>
  Request Changes
</Button>

// Dialog textarea (line 249-253):
<Textarea
  id="request-changes"
  value={feedback}
  onChange={(e) => setFeedback(e.target.value)}
  placeholder="Describe what needs to change…"
  rows={4}
/>

// Send to Agent button (line 259):
<Button
  onClick={async () => {
    await approveRun(run.runId, {
      decision: "changes_requested",
      comment: feedback,
    });
    setDialogOpen(false);
    toast.success("Changes requested. Agent will revise.");
  }}
>
  Send to Agent
</Button>
```

**Step 2.3 — Wire Discard button (line 232)**

```typescript
<Button
  variant="outline"
  onClick={async () => {
    await approveRun(run.runId, { decision: "discarded" });
    toast.success("Run discarded");
  }}
>
  Discard
</Button>
```

**Step 2.4 — Handle Rerun Tests button (line 233)**

Rerun Tests has **no backend endpoint**. Until one exists, wire it with a toast:

```typescript
<Button
  variant="outline"
  onClick={() => toast.info("Rerun Tests — endpoint not yet available")}
>
  Rerun Tests
</Button>
```

Alternatively, add a mock path that simulates a rerun in mock mode:

```typescript
<Button variant="outline" onClick={async () => {
  const isReal = import.meta.env.VITE_CHAT_MODE === "real";
  if (!isReal) {
    toast.success("Rerunning tests...");
    return;
  }
  toast.info("Rerun Tests — not yet implemented");
}}>
  Rerun Tests
</Button>
```

---

### Phase 3: Add missing backend endpoints (future — 2-4 hours)

**Step 3.1 — `POST /api/runs/:id/feedback`**

For "Send to Agent" to actually send feedback back to the sandbox, you'd need:

Create `routes/api/runs/[id]/feedback.ts`:

```
POST /api/runs/:id/feedback
Body: { comment: string }
Auth: runs:write
Action: Look up the run's DO (from session_index) and forward feedback to it,
        or store it in Postgres for the agent to pick up on the next poll.
```

Challenge: The DO may already be hibernated/destroyed by the time feedback arrives.
Alternative design: Store feedback in Postgres as a new `agent_run_feedback` table, and
have the next agent run (if any) pick it up.

**Step 3.2 — `POST /api/runs/:id/rerun`**

For "Rerun Tests":

```
POST /api/runs/:id/rerun
Body: {}
Auth: runs:write
Action: Create a new session with the same repo/branch/config as the original run,
        and start it. Return the new session ID.
```

This requires looking up the original session from the run's `traceId` or `runId`
(= session id), then calling the session creation + start pipeline.

**Step 3.3 — Approval-sidecar actions**

The backend's `POST /api/runs/:id/approval` records the decision but does nothing else.
Consider adding post-approval actions:

- **`approved`**: Merge the draft PR (via GitHub App API) if `prUrl` exists
- **`discarded`**: Close the draft PR (via GitHub App API) if `prUrl` exists
- **`changes_requested`**: Send feedback to the agent via the DO or feedback queue

These are significant features in their own right and should be tracked separately.

---

### Phase 4: Mock mode support (0.5 hours)

**Step 4.1 — Add mock demo data to the review page**

In mock mode, the page should show rich demo data rather than loading from the store.
Since `findRun()` from `demo-data.ts` returns `DemoRun` (which lacks all review fields),
create a mock data block:

```typescript
const MOCK_REVIEW_RUN: RunDetail = {
  runId: "1024",
  tenantId: "demo",
  repoOwner: "autoworkz",
  repoName: "background-agent-ui",
  baseBranch: "main",
  actorUserId: "CI Repair Bot",
  apiKeyId: null,
  status: "awaiting_approval",
  prUrl: "https://github.com/autoworkz/background-agent-ui/pull/42",
  prTitle: "Fix checkout session expiry",
  testsStatus: "passed",
  evalsStatus: "passing",
  runtimeMs: 462000,
  modelSpendUsd: 1.42,
  sandboxProvider: "Daytona",
  traceId: "trace-1024",
  createdAt: "2026-06-04T10:42:00Z",
  updatedAt: "2026-06-04T10:49:42Z",
  summary:
    "The checkout session expiry was being set in seconds while the Stripe SDK " +
    "expects milliseconds, so sessions expired almost immediately. This change " +
    "multiplies the value by 1000 and adds a regression test asserting the " +
    "computed expiry. No runtime control flow was altered.",
  changedFiles: JSON.stringify([
    "checkout/session.ts",
    "checkout.test.ts",
    "package.json",
  ]),
  testPlan: JSON.stringify(["pnpm test checkout", "pnpm lint"]),
  evalResults: JSON.stringify([
    "Tests must pass",
    "No secret leaks",
    "Diff is minimal",
    "No unrelated files changed",
  ]),
  riskText: "Low. Test-only change. No runtime behavior changed.",
  events: [],
  approvals: [],
};
```

Use this in mock mode instead of `findRun(id)`.

---

### Phase 5: Loading / error / disabled states (0.5 hours)

**Step 5.1 — Add loading state**

When `fetchRun()` is in flight:

```typescript
{loading && (
  <PageBody>
    <div className="flex justify-center py-16">
      <span className="text-muted-foreground">Loading run details…</span>
    </div>
  </PageBody>
)}
```

**Step 5.2 — Add error state**

```typescript
{error && (
  <PageBody>
    <div className="rounded-md bg-destructive/10 p-4 text-sm text-destructive">
      {error}
    </div>
  </PageBody>
)}
```

**Step 5.3 — Disable action buttons while approval is in flight**

Add a `submitting` state:

```typescript
const [submitting, setSubmitting] = useState(false);

// In each button onClick handler:
setSubmitting(true);
try {
  await approveRun(...);
} finally {
  setSubmitting(false);
}

// On buttons:
<Button disabled={submitting}>…</Button>
```

**Step 5.4 — Disable buttons when already approved/discarded**

If the run has an approval decision already, the action bar should reflect that:

```typescript
const latestApproval = run.approvals[0];
const isAlreadyDecided = !!latestApproval;

// Hide action bar when already decided, or show a "Re-opened" state
```

---

### Phase 6: Fix dead links in the review page (covered by `2026 dead-links`)

The `<a href="#">` on changed files (line 140) is documented in the dead-links gap.
Fix: Link each file to the actual GitHub blob URL or the diff page.

```typescript
{parseChangedFiles(run).map((f) => (
  <a
    key={f}
    href={`https://github.com/${run.repoOwner}/${run.repoName}/blob/${run.baseBranch ?? "main"}/${f}`}
    target="_blank"
    rel="noopener noreferrer"
    className="rounded-md px-2 py-1.5 font-mono text-xs hover:bg-accent block"
  >
    {f}
  </a>
))}
```

---

## Verification

After implementing Phases 0-2 (DB + SDK + DO + page wiring):

```bash
# Mock mode — should show demo review data
cd packages/chat && npm run dev
# → Visit /runs/1024/review
# → Shows mock review content (from MOCK_REVIEW_RUN instead of hardcoded)
# → Approve Draft PR → shows toast, re-fetches
# → Request Changes → opens dialog, submit closes dialog + toast
# → Discard → shows toast
# → Rerun Tests → shows "not available" toast

# Real mode — should use store data
VITE_CHAT_MODE=real npm run dev
# → Must have a run in the DB with review fields populated
# → Page loads from runs-store.fetchRun() via SDK
# → Shows loading state while fetching
# → Shows error state if backend fails
# → Action buttons call approveRun() on the store
```

After implementing Phase 3 (rerun + feedback endpoints): Full end-to-end review flow.

---

## Files Changed

### Phase 0 — Data layer
- `src/db/pg/schema.ts` — Add 7 new columns to `agentRuns` table
- `drizzle-pg/XXXXXX_new_.sql` — Generated migration
- `packages/sdk/src/generated/contracts.ts` — Add 7 new fields to `RunRow`
- `src/do/session-do.ts` — Enrich `buildRunRecord()` review field extraction from events

### Phase 1 — Page wiring
- `packages/chat/pages/runs/[id]/review.tsx` — Major rewrite: wire to store, replace hardcoded content with run fields

### Phase 2 — Action buttons
- `packages/chat/pages/runs/[id]/review.tsx` — Wire approve/request-changes/discard to `approveRun()`

### Phase 3 — New endpoints
- `routes/api/runs/[id]/feedback.ts` — NEW: feedback endpoint
- `routes/api/runs/[id]/rerun.ts` — NEW: rerun endpoint
- `packages/sdk/src/runs.ts` — Add `.feedback()` and `.rerun()` methods
- `packages/chat/src/store/runs-store.ts` — Add `sendFeedback()` and `rerunRun()` methods

### Phase 4 — Mock data
- `packages/chat/pages/runs/[id]/review.tsx` — Add `MOCK_REVIEW_RUN` for mock mode

### Phase 5 — UX
- `packages/chat/pages/runs/[id]/review.tsx` — Loading/error/submitting states

### Phase 6 — Dead links
- `packages/chat/pages/runs/[id]/review.tsx` — Fix `href="#"` on changed files

---

## Dependencies

| Dependency | Type | Notes |
|------------|------|-------|
| `2026 mock-empty-stores` | Required | Without fixing `approveRun()` mock mode, the action buttons will silently no-op in mock mode. Either this page needs its own mock fallback, or the store's mock pattern needs fixing. |
| `2026 runs-list` | Shared concern | Both pages need the same `RunRow` → `RunDetail` type extensions. Coordinate Phase 0 changes. |
| Sandbox bridge protocol | Required | The review fields must be emitted by the sandbox in `execution_complete` events. This requires changes to `bridge.py` and/or `entrypoint.py` in `packages/sandbox-runtime/` to include `summary`, `prTitle`, `changedFiles`, `testPlan`, `evalResults`, `riskText`, `evalsStatus` in the event payload. |
| `2026 design-pack-slices` | Related | The `governing-agent-runs` and `agent-run-contract` skills define the review/approval contract. Check those before making protocol changes. |

---

## Summary of Layer-by-Layer Gaps

| Layer | Has approve? | Has review fields? | Needs work? |
|-------|-------------|-------------------|-------------|
| Sandbox bridge (`bridge.py`) | ❌ No approval awareness | ❌ No review fields emitted | **YES** — emit summary, changedFiles, etc. in execution_complete |
| DO event processing (`session-do.ts`) | ❌ No approval awareness | ❌ No review field extraction | **YES** — extract review fields from events |
| DB schema (`agentRuns`) | ✅ approval table exists | ❌ No review columns | **YES** — add 7 columns |
| Backend GET endpoint | ✅ Returns approvals | ❌ No review fields | **Minimal** — new columns auto-included |
| Backend POST approval | ✅ Full implementation | N/A | **None needed** |
| SDK types | ✅ `ApproveRunInput` + `RunApproval` | ❌ No review fields on `RunRow` | **YES** — add 7 fields |
| SDK runs resource | ✅ `.approve()` | ❌ No `.feedback()` or `.rerun()` | **YES** — add missing methods |
| Zustand store | ✅ `approveRun()` | ❌ No feedback/rerun methods | **YES** — add methods |
| Review page | ❌ No store import | ❌ All hardcoded | **YES** — full rewrite |
| Rerun endpoint | ❌ Does not exist | N/A | **YES** — create from scratch |
| Feedback endpoint | ❌ Does not exist | N/A | **YES** — create from scratch |
