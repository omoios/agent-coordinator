# 2026 mock-empty-stores — Fix Details

> **Parent gap doc**: [`../gaps-and-issues.md`](../gaps-and-issues.md#2026-mock-empty-stores--three-zustand-stores-return-empty-arrays-in-mock-mode)
> **Priority**: 🔴 DEMO-BLOCKING (#2)
> **Status**: Unfixed
> **Estimated effort**: 1-2 hours (3 stores × ~15 min each)

## Problem

Three Zustand stores return empty arrays in mock mode (`VITE_CHAT_MODE !== "real"`),
causing their respective pages to show blank content during demos. Four other stores
correctly return DEMO data in mock mode. The inconsistency makes mock mode partially
broken: repos, API keys, audit entries, and environments show data, but runs and
secrets show nothing.

## Affected Stores

| Store | File | Mock Behavior | Impact |
|-------|------|--------------|--------|
| `runs-store.ts` | `packages/chat/src/store/runs-store.ts` | Returns `[]` | Start page runs table empty |
| `secrets-store.ts` | `packages/chat/src/store/secrets-store.ts` | Returns `[]` | Secrets list empty |
| `sessions-store.ts` | `packages/chat/src/store/sessions-store.ts` | Returns `[]` + throws | Not in UI yet, but future risk |

## Root Cause

Two different patterns for detecting mock mode coexist:

**BROKEN pattern** (runs, secrets, sessions): Uses a runtime `isRealMode()` function
that returns `import.meta.env.VITE_CHAT_MODE === "real"`, then early-returns with
empty arrays when `!isRealMode()`:

```typescript
function isRealMode(): boolean {
  return import.meta.env.VITE_CHAT_MODE === "real";
}
// ...
if (!isRealMode()) {
  set({ runs: [], items: {}, loading: false, error: null });  // <-- EMPTY!
  return;
}
```

**WORKING pattern** (repos, api-keys, audit, environments): Uses a compile-time
`DEMO_MODE` constant, imports DEMO data directly, provides DEMO data as initial
state, and returns DEMO data in the mock branch of each method:

```typescript
const DEMO_MODE = import.meta.env.VITE_CHAT_MODE !== "real";
import { DEMO_REPOS } from "../lib/demo-data.js";
// ...
repos: DEMO_MODE ? mapDemoRepos() : [],  // <-- INITIAL STATE
// ...
if (DEMO_MODE) {
  set({ repos: mapDemoRepos(), loading: false });  // <-- FETCH RETURNS DATA
  return;
}
```

---

## Side-by-Side: BROKEN vs WORKING

### 1. Initial state

| Aspect | BROKEN (`runs-store.ts`) | WORKING (`repos-store.ts`) |
|--------|-------------------------|---------------------------|
| Lines | `runs-store.ts:41-42` | `repos-store.ts:45-47` |
| Code | `runs: [], items: {},` | `repos: DEMO_MODE ? mapDemoRepos() : [],` |
| Issue | No DEMO data in initial state | Uses compile-time constant + mapper |

### 2. Mode detection

| Aspect | BROKEN | WORKING |
|--------|--------|---------|
| Lines | `runs-store.ts:18-20` | `repos-store.ts:7` |
| Code | `function isRealMode() { return import.meta.env.VITE_CHAT_MODE === "real"; }` | `const DEMO_MODE = import.meta.env.VITE_CHAT_MODE !== "real";` |
| Issue | Runtime function, inverted check | Module-level constant, direct boolean |

### 3. DEMO data import

| Aspect | BROKEN | WORKING |
|--------|--------|---------|
| Lines | Missing | `repos-store.ts:5` |
| Code | No import of DEMO data | `import { DEMO_REPOS } from "../lib/demo-data.js";` |
| Issue | Never imports `DEMO_RUNS` | Directly imports DEMO data |

### 4. Fetch mock branch

| Aspect | BROKEN (`runs-store.ts:47-49`) | WORKING (`repos-store.ts:53-56`) |
|--------|-------------------------------|----------------------------------|
| Lines | `runs-store.ts:47-49` | `repos-store.ts:53-56` |
| Code | `if (!isRealMode()) { set({ runs: [], items: {}, loading: false, error: null }); return; }` | `if (DEMO_MODE) { set({ repos: mapDemoRepos(), loading: false }); return; }` |
| Issue | Sets empty arrays, then returns | Maps DEMO data, sets it, returns |

### 5. Create/mutate in mock mode

| Aspect | BROKEN (`sessions-store.ts:84-88`) | WORKING (`api-keys-store.ts:169-175`) |
|--------|------------------------------------|---------------------------------------|
| Lines | `sessions-store.ts:84-88` | `api-keys-store.ts:169-175` |
| Code | `if (!isRealMode()) { set({ loading: false, error: null }); throw new Error("Real mode is required to create sessions"); }` | `if (DEMO_MODE) { set({ loading: false }); return { id: "demo-key", key: DEMO_CREATED_KEY }; }` |
| Issue | Throws error in mock mode | Returns faux success in mock mode |

---

## DEMO Data Available

The following DEMO data exists in `packages/chat/src/lib/demo-data.ts` and is
ready to be wired into the stores:

### `DEMO_RUNS` (lines 30-101, type `DemoRun[]`)

```typescript
export interface DemoRun {
  id: string;
  time: string;
  task: string;
  repo: string;
  actor: string;
  status: RunStatus;
  cost: string;
  environment: string;
  sandbox: string;
  modelMode: string;
  runtime: string;
  results: { label: string; ok: boolean }[];
  artifacts: string[];
}
```

4 demo runs with varied statuses: `PR opened`, `passed`, `completed`, `failed`.
**Note**: `DemoRun` does NOT match `RunRow` (SDK type at `contracts.ts:210-226`).
`RunRow` has `runId`, `tenantId`, `repoOwner`, `repoName`, `status`, `prUrl`,
`testsStatus`, `runtimeMs`, `modelSpendUsd`, `sandboxProvider`, `createdAt`, etc.
A `mapDemoRuns()` function must be written (similar to `mapDemoRepos()` in
`repos-store.ts:20-31`) to bridge the two shapes.

### `DEMO_SECRETS` (lines 117-123, type `DemoSecret[]`)

```typescript
export interface DemoSecret {
  name: string;
  scope: SecretScope;
  status: SecretStatus;
  lastUsed: string;
  usedBy: string;
  version?: string;
  lastRotated?: string;
  allowedRepos?: string[];
}
```

5 demo secrets: `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `DATABASE_URL`,
`STRIPE_SECRET_KEY`, `REGISTRY_TOKEN`. Mix of org/team/staging/repo scopes,
active and missing statuses.
**Note**: `DemoSecret` does NOT match `SecretSummary` (SDK type at
`contracts.ts:131-138`). `SecretSummary` has `key`, `createdAt`, `updatedAt`,
`repoOwner`, `repoName`, `excludedRepos`. A `mapDemoSecrets()` function must
be written.

### DEMO data already wired in other stores

| Store | DEMO data used | Mapper function |
|-------|---------------|-----------------|
| `repos-store.ts` | `DEMO_REPOS` → `mapDemoRepos()` | 11 lines (lines 20-31) |
| `api-keys-store.ts` | `DEMO_API_KEYS` → `mapDemoKeys()` | 11 lines (lines 62-73) |
| `audit-store.ts` | `DEMO_AUDIT` → `mapDemoEntries()` | 8 lines (lines 37-45) |
| `environments-store.ts` | `DEMO_ENVIRONMENT` → `createDemoProfile()` | 27 lines (lines 31-58) |

---

## Exact Fix Required

### Fix 1: `packages/chat/src/store/runs-store.ts`

**Changes needed**:

1. **Add import** (line 4, after existing imports):
   ```typescript
   import { DEMO_RUNS } from "../lib/demo-data.js";
   ```

2. **Add DEMO_MODE constant** (replace the `isRealMode()` function at lines 18-20):
   ```typescript
   const DEMO_MODE = import.meta.env.VITE_CHAT_MODE !== "real";
   ```

3. **Add `mapDemoRuns()` mapper** (insert after line 35, before the store creation):
   ```typescript
   function mapDemoRuns(): RunRow[] {
     // Map DEMO_RUNS DemoRun[] → RunRow[]
     // Key shape differences:
     //   DemoRun.id         → RunRow.runId
     //   DemoRun.time       → (dropped, use createdAt)
     //   DemoRun.task       → (dropped, RunRow has no task)
     //   DemoRun.repo       → split into RunRow.repoOwner/repoName
     //   DemoRun.actor      → RunRow.actorUserId
     //   DemoRun.status     → RunRow.status
     //   DemoRun.cost       → RunRow.modelSpendUsd (parse "$1.42" → 1.42)
     //   DemoRun.runtime    → RunRow.runtimeMs (parse "7m 42s" → 462000)
     //   DemoRun.sandbox    → RunRow.sandboxProvider
     //   DemoRun.results    → (dropped, RunRow has no results)
     //   DemoRun.artifacts  → (dropped, RunRow has no artifacts)
     //   DemoRun.environment → (dropped)
     //   DemoRun.modelMode  → (dropped)
     //
     // Created fields (no DEMO equivalent):
     //   RunRow.tenantId     → "demo-org"
     //   RunRow.apiKeyId     → null
     //   RunRow.prUrl        → null (unless status is "PR opened")
     //   RunRow.testsStatus  → map from results
     //   RunRow.createdAt    → derive from DemoRun.time
     //   RunRow.updatedAt    → same as createdAt
     //   RunRow.baseBranch   → null
     return DEMO_RUNS.map((run, index) => ({
       runId: run.id,
       tenantId: "demo-org",
       repoOwner: run.repo.split("/")[0] ?? null,
       repoName: run.repo.split("/")[1] ?? null,
       baseBranch: null,
       actorUserId: run.actor,
       apiKeyId: null,
       status: run.status,
       prUrl: run.status === "PR opened" ? `https://github.com/${run.repo}/pull/1` : null,
       testsStatus: run.results?.every((r) => r.ok) ? "passing" : run.results?.some((r) => r.ok === false) ? "failing" : null,
       runtimeMs: parseRuntime(run.runtime),   // helper to parse "7m 42s"
       modelSpendUsd: parseCost(run.cost),      // helper to parse "$1.42"
       sandboxProvider: run.sandbox.toLowerCase(),
       traceId: null,
       createdAt: new Date().toISOString(),     // simplified
       updatedAt: new Date().toISOString(),
     }));
   }
   
   function parseRuntime(runtime: string): number | null {
     const match = runtime.match(/(\d+)m\s*(\d+)s/);
     if (!match) return null;
     return parseInt(match[1]) * 60000 + parseInt(match[2]) * 1000;
   }
   
   function parseCost(cost: string): number {
     return parseFloat(cost.replace("$", "")) || 0;
   }
   ```

4. **Add initial state** (line 41, replace `runs: [], items: {},`):
   ```typescript
   runs: DEMO_MODE ? mapDemoRuns() : [],
   items: DEMO_MODE
     ? Object.fromEntries(mapDemoRuns().map((run) => [run.runId, run]))
     : {},
   ```

5. **Fix `fetchRuns()` mock branch** (lines 47-49, replace with):
   ```typescript
   if (DEMO_MODE) {
     set({ runs: mapDemoRuns(), items: Object.fromEntries(mapDemoRuns().map((run) => [run.runId, run])), loading: false, error: null });
     return;
   }
   ```

6. **Fix `fetchRun()` mock branch** (lines 76-79, replace with):
   ```typescript
   if (DEMO_MODE) {
     const run = mapDemoRuns().find((r) => r.runId === id);
     set({ loading: false, error: null, ...(run ? {
       runs: upsertRun(/* get current runs */, run),
       items: { /* ...state.items */, [run.runId]: run }
     } : {}) });
     return run;
   }
   ```
   *(Note: fetchRun doesn't have direct access to current state via `set` callback
   in the early-return pattern — restructure to use `set((state) => ...)` or
   pre-compute from `mapDemoRuns()`)*

7. **Fix `approveRun()` mock branch** (lines 109-112, replace with):
   ```typescript
   if (DEMO_MODE) {
     set((state) => {
       const updated = state.runs.map((r) =>
         r.runId === id ? { ...r, status: "approved" } : r
       );
       return {
         runs: updated,
         items: Object.fromEntries(updated.map((r) => [r.runId, r])),
         loading: false,
       };
     });
     return;
   }
   ```

### Fix 2: `packages/chat/src/store/secrets-store.ts`

**Changes needed**:

1. **Add import** (line 3, before or after existing imports):
   ```typescript
   import { DEMO_SECRETS } from "../lib/demo-data.js";
   ```

2. **Add DEMO_MODE constant** (replace `isRealMode()` at lines 22-24):
   ```typescript
   const DEMO_MODE = import.meta.env.VITE_CHAT_MODE !== "real";
   ```

3. **Add `mapDemoSecrets()` mapper** (insert after line 42, before store creation):
   ```typescript
   function mapDemoSecrets(): SecretSummary[] {
     return DEMO_SECRETS.map((secret) => ({
       key: secret.name,
       createdAt: "",
       updatedAt: "",
       repoOwner: null,
       repoName: null,
       excludedRepos: null,
     }));
   }
   ```

4. **Add initial state** (line 48, replace `secrets: [],`):
   ```typescript
   secrets: DEMO_MODE ? mapDemoSecrets() : [],
   ```

5. **Fix `fetchSecrets()` mock branch** (lines 53-56, replace with):
   ```typescript
   if (DEMO_MODE) {
     set({ secrets: mapDemoSecrets(), loading: false, error: null });
     return;
   }
   ```

6. **Fix `setSecret()` mock branch** (lines 81-84, replace with):
   ```typescript
   if (DEMO_MODE) {
     const newSecret: SecretSummary = {
       key, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
       repoOwner: opts?.repo?.split("/")[0] ?? null,
       repoName: opts?.repo?.split("/")[1] ?? null,
       excludedRepos: null,
     };
     set((state) => ({ secrets: upsertSecret(state.secrets, newSecret), loading: false, error: null }));
     return;
   }
   ```

7. **Fix `deleteSecret()` mock branch** (lines 108-111, replace with):
   ```typescript
   if (DEMO_MODE) {
     set((state) => ({ secrets: state.secrets.filter((s) => s.key !== key), loading: false }));
     return true;
   }
   ```

### Fix 3: `packages/chat/src/store/sessions-store.ts`

**Changes needed**:

1. **Add import**:
   ```typescript
   import { DEMO_RUNS } from "../lib/demo-data.js";
   ```

2. **Add DEMO_MODE constant** (replace `isRealMode()` at lines 22-24):
   ```typescript
   const DEMO_MODE = import.meta.env.VITE_CHAT_MODE !== "real";
   ```

3. **Add `mapDemoSessions()` mapper**:
   ```typescript
   function mapDemoSessions(): SessionRow[] {
     return DEMO_RUNS.map((run, index) => ({
       id: `session-${run.id}`,
       organizationId: "demo-org",
       createdByUserId: run.actor,
       title: run.task,
       status: "completed",
       createdAt: "",
       updatedAt: "",
     }));
   }
   ```

4. **Add initial state** (line 48, replace `sessions: [],`):
   ```typescript
   sessions: DEMO_MODE ? mapDemoSessions() : [],
   ```

5. **Fix `fetchSessions()` mock branch** (lines 53-56, replace with):
   ```typescript
   if (DEMO_MODE) {
     set({ sessions: mapDemoSessions(), loading: false, error: null });
     return;
   }
   ```

6. **Fix `createSession()` mock branch** (lines 84-88, replace with):
   ```typescript
   if (DEMO_MODE) {
     const session: Session = {
       row: {
         id: `session-${Date.now()}`,
         organizationId: "demo-org",
         createdByUserId: "demo-user",
         title: input.title,
         status: "pending",
         createdAt: new Date().toISOString(),
         updatedAt: new Date().toISOString(),
       },
     };
     set((state) => ({
       sessions: upsertSession(state.sessions, session.row),
       loading: false,
     }));
     return session;
   }
   ```
   *(Note: `Session` type must be imported — it's already imported at line 3)*

7. **Fix `deleteSession()` mock branch** (lines 120-123, replace with):
   ```typescript
   if (DEMO_MODE) {
     set((state) => ({ sessions: state.sessions.filter((s) => s.id !== id), loading: false }));
     return;
   }
   ```

---

## Type Compatibility Issues

### `DemoRun` → `RunRow`

| `DemoRun` field | `RunRow` field | Mapping needed |
|----------------|----------------|---------------|
| `id: string` | `runId: string` | Direct: `run.id` → `run.runId` |
| — | `tenantId: string` | Hardcode `"demo-org"` |
| `repo: "owner/name"` | `repoOwner: string\|null` | `run.repo.split("/")[0]` |
| `repo: "owner/name"` | `repoName: string\|null` | `run.repo.split("/")[1]` |
| — | `baseBranch: string\|null` | `null` |
| `actor: string` | `actorUserId: string\|null` | `run.actor` |
| — | `apiKeyId: string\|null` | `null` |
| `status: RunStatus` | `status: string` | Direct (both are strings) |
| — | `prUrl: string\|null` | `"PR opened" → guess PR URL` |
| — | `testsStatus: string\|null` | Derive from `results.ok` |
| `runtime: "7m 42s"` | `runtimeMs: number\|null` | Parse: `7*60000 + 42*1000` |
| `cost: "$1.42"` | `modelSpendUsd: number` | Parse: `parseFloat("1.42")` |
| `sandbox: string` | `sandboxProvider: string` | `run.sandbox.toLowerCase()` |
| — | `traceId: string\|null` | `null` |
| `time: string` | `createdAt: string` | Approximate or `new Date().toISOString()` |
| — | `updatedAt: string` | Same as `createdAt` |
| `task: string` | (no equivalent) | Dropped |
| `results: {}[]` | (no equivalent) | Dropped (used for `testsStatus`) |
| `artifacts: string[]` | (no equivalent) | Dropped |
| `environment: string` | (no equivalent) | Dropped |
| `modelMode: string` | (no equivalent) | Dropped |

### `DemoSecret` → `SecretSummary`

| `DemoSecret` field | `SecretSummary` field | Mapping needed |
|-------------------|----------------------|---------------|
| `name: string` | `key: string` | Direct: `secret.name` |
| — | `createdAt: string` | Empty string `""` (no DEMO equivalent) |
| — | `updatedAt: string` | Empty string `""` (no DEMO equivalent) |
| — | `repoOwner: string\|null` | `null` (no DEMO equivalent) |
| — | `repoName: string\|null` | `null` (no DEMO equivalent) |
| — | `excludedRepos: string\|null` | `null` (no DEMO equivalent) |
| `scope`, `status`, `lastUsed`, `usedBy`, `version`, `lastRotated`, `allowedRepos` | (no equivalents) | All dropped — `SecretSummary` is much simpler |

---

## Verification

After implementing the fix:

1. **Start page runs table**: Should show 4 demo runs with mixed statuses
2. **Secrets page**: Should show 5 demo secrets with mix of active/missing
3. **Sessions (if wired)**: Should show demo sessions
4. **All pages still work in real mode**: No regressions when `VITE_CHAT_MODE=real`
5. **Existing stores unaffected**: repos, api-keys, audit, environments still work

### Test checklist

```bash
# Start chat app in mock mode (default)
cd packages/chat && npm run dev
# → Verify runs table shows 4 entries on start page
# → Verify secrets page shows 5 entries

# Start in real mode
VITE_CHAT_MODE=real npm run dev
# → Verify runs/secrets pages show loading state (no data without backend)
# → Verify no crashes or errors
```

---

## Files Changed

- `packages/chat/src/store/runs-store.ts`
- `packages/chat/src/store/secrets-store.ts`
- `packages/chat/src/store/sessions-store.ts`

No changes needed to `packages/chat/src/lib/demo-data.ts` — all DEMO data already exists.
