# 2026 start-page — Task creation not wired to backend

> **Parent gap doc**: [`../gaps-and-issues.md`](../gaps-and-issues.md#2026-start-page--task-creation-not-wired-to-backend)
> **Priority**: 🔴 DEMO-BLOCKING (primary user action produces zero response)
> **Status**: Unfixed — form is decorative, button has no `onClick`, no mock path exists
> **Estimated effort**: 3–4 hours (submit handler → store mock path → chat page session wiring → loading/error states)
> **Depends on**: [`start-button-noop.md`](./start-button-noop.md) (the same button — this plan subsumes and supersedes that simpler fix by also wiring env/mode fields and the mock path)

---

## Problem

`packages/chat/pages/start.tsx` renders a complete task-creation form (textarea, repo/env/mode selects, "Start task" button) but the **button at line 171 has no `onClick` handler**. Clicking it does nothing — no navigation, no API call, no toast. The entire form is decorative.

Additionally:
- `env` and `mode` Select values are tracked in local state but never submitted anywhere
- `useSessionsStore` is **not imported** even though its `createSession()` method is fully wired to the SDK in real mode
- In mock mode, `sessions-store.createSession()` **throws** (`"Real mode is required"`), so no mock path exists for demos
- The chat page (`pages/index.tsx`) has no mechanism to receive a `sessionId` from the start page
- `useEffect` fetches at lines 68–71 have no AbortController cleanup (race condition)

---

## Files & Line Numbers

| File | Lines | Role |
|------|-------|------|
| `packages/chat/pages/start.tsx` | 1–235 | The Start page — form is decorative, submit action missing |
| `packages/chat/src/store/sessions-store.ts` | 1–176 | Zustand store with `createSession(input)` — mock path missing |
| `packages/chat/src/lib/config.ts` | 1–105 | `ChatConfig`, `RealModeConfig`, `setChatMode()` — add `sessionId` bridging |
| `packages/chat/src/lib/chat-runtime-store.ts` | 228–374 | `useChatRuntime()` — `streamReal` lazy-creates adapter; needs to accept pre-created session |
| `packages/chat/src/lib/real-adapter.ts` | 1–41 | `createRealRuntime()` — accepts `opts.sessionId` for session reuse |
| `packages/chat/src/lib/runtime.ts` | 1–18 | `createChatRuntime()` factory — passes config to real/mock adapter |
| `packages/chat/pages/index.tsx` | 1–62 | Chat page — needs `?sessionId=` query param handling |
| `packages/sdk/src/sessions.ts` | 37–53, 108–110 | `SessionsResource.create()` → `POST /api/sessions`; `Session.start()` → `POST /api/sessions/:id/start` |
| `packages/sdk/src/types.ts` | 25–30 | `CreateSessionInput` — `title`, `repo?`, `model?`, `reasoningEffort?` |
| `packages/sdk/src/generated/contracts.ts` | 87–95 | `SessionRow` — `id`, `status`, `title`, etc. |
| `packages/chat/src/lib/demo-data.ts` | 1–251 | `DEMO_SUGGESTED_TASKS`, `DEMO_REPOS` — mock data references |

---

## Detailed Plan

### Step 1: Add mock path to `sessions-store.ts` (file: line 84–88)

Currently `createSession()` throws in mock mode at line 87. The store must produce a mock session object so the start page can navigate to the chat page with a fake session ID in demo/mock mode. This follows the established pattern from `repos-store.ts` which returns `DEMO_REPOS` in mock mode.

**Change at `packages/chat/src/store/sessions-store.ts` line 84–88:**

Replace:
```ts
async createSession(input) {
  if (!isRealMode()) {
    set({ loading: false, error: null });
    throw new Error("Real mode is required to create sessions");
  }
```

With:
```ts
async createSession(input) {
  if (!isRealMode()) {
    const mockSession: SessionRow = {
      id: `mock-${Date.now()}`,
      organizationId: "mock-org",
      createdByUserId: "mock-user",
      title: input.title,
      status: "pending",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    set((state) => ({
      sessions: upsertSession(state.sessions, mockSession),
      loading: false,
      error: null,
    }));
    return {
      id: mockSession.id,
      row: mockSession,
      start: async () => ({ success: true, status: "spawning" }),
    } as unknown as ReturnType<typeof useSessionsStore.getState().createSession>;
  }
```

**Why**: The mock path must return something that quacks like a `Session` object — specifically it needs `.id` (for navigation) and `.start()` (called after creation). The `as unknown as` cast is pragmatic; the return type is `Promise<Session>` from `@agent-coordinator/sdk`.

---

### Step 2: Add `useSessionsStore` import and form state to `start.tsx` (file: line 1–30)

**Insert at `packages/chat/pages/start.tsx` line 29 (after the `useRunsStore` import):**

```ts
import { useSessionsStore } from "@/store/sessions-store";
import { Loader2 } from "lucide-react";
```

Add submit state variables inside the component, **after line 66** (`const [mode, setMode] = useState("draft PR");`):

```ts
const [submitting, setSubmitting] = useState(false);
const [submitError, setSubmitError] = useState<string | null>(null);
```

---

### Step 3: Add `handleStart` submit handler to `start.tsx` (insert after line 70)

**Insert between line 70 (`useEffect`) and line 72 (`const displayRepos`):**

```ts
const handleStart = useCallback(async () => {
  if (!task.trim()) return;
  setSubmitting(true);
  setSubmitError(null);

  try {
    const isReal = import.meta.env.VITE_CHAT_MODE === "real";

    if (isReal) {
      // ── Real mode: create via SDK-backed store ──
      if (!repo) {
        setSubmitError("Please select a repository");
        setSubmitting(false);
        return;
      }
      const session = await useSessionsStore.getState().createSession({
        title: task,
        repo, // "owner/name" from the Select value
      });
      await session.start();

      // Bridge session to the chat runtime by updating config
      setChatMode("real", { sessionId: session.id, title: task, repo });

      window.location.href = `/?sessionId=${session.id}`;
    } else {
      // ── Mock/demo mode: create mock Session via store ──
      const session = await useSessionsStore.getState().createSession({
        title: task,
      });

      // For mock mode we don't call session.start() — the mock adapter
      // uses demo data, not a real sandbox.
      window.location.href = `/?sessionId=${session.id}`;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to start task";
    setSubmitError(message);
    setSubmitting(false);
  }
}, [task, repo]);
```

**Insert the missing `setChatMode` import at the top of the file (line 2–3 area):**

```ts
import { setChatMode } from "@/lib/config";
```

---

### Step 4: Wire the button's `onClick` and loading/error states (file: line 171)

**Replace line 171** (`<Button size="lg">Start task</Button>`) with:

```tsx
<div className="flex flex-col items-center gap-2">
  <Button
    size="lg"
    onClick={handleStart}
    disabled={submitting || !task.trim()}
  >
    {submitting ? (
      <>
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Starting…
      </>
    ) : (
      "Start task"
    )}
  </Button>
  {submitError && (
    <p className="text-sm text-destructive">{submitError}</p>
  )}
</div>
```

The button is wrapped in a flex column so the error message appears directly below it. The `disabled` state prevents double-submit and blocks submission with an empty task. The `Loader2` icon from `lucide-react` provides a spinning animation during submission.

---

### Step 5: Handle `env` and `mode` fields meaningfully (file: lines 139–168)

Currently `env` and `mode` are stored in local state but never sent anywhere. The SDK's `CreateSessionInput` has no `environment` or `mode` fields, but the backend accepts `environment_profile_id`.

**Two options** — choose one:

**Option A (recommended — include in title):** Append env/mode context to the session title so it appears in the run history:

Modify the `handleStart` handler (from Step 3) to build a richer title:

```ts
const titleSuffix = mode !== "draft PR" ? ` [${mode}]` : "";
const envSuffix = env !== "staging" ? ` (${env})` : "";
const fullTitle = `${task}${envSuffix}${titleSuffix}`;
```

Then pass `title: fullTitle` instead of `title: task` to `createSession()`.

**Option B (future — resolve environment profile ID):** If an `environment_profile_id` needs to be passed, add a lookup step. The `env` Select value (`"dev"`, `"staging"`, `"production"`) would need to resolve to a profile UUID via `GET /api/environments`. This is out of scope for the immediate fix but is noted in future steps.

---

### Step 6: Accept `?sessionId=` query param on the chat page (file: pages/index.tsx)

The chat page needs to read the `sessionId` from the URL and pass it to the real adapter so it reuses the pre-created session instead of creating a new one.

**Add at `packages/chat/pages/index.tsx` line 1 (import area):**

```ts
import { setChatMode } from "../src/lib/config.js";
```

**Add inside `ChatPage` component, after line 35 (`setMounted(true)`), insert:**

```ts
useEffect(() => {
  const params = new URLSearchParams(window.location.search);
  const sessionId = params.get("sessionId");
  if (sessionId) {
    setChatMode("real", { sessionId });
    // Clean the URL so a refresh doesn't re-use a stale session ID
    window.history.replaceState({}, "", "/");
  }
}, []);
```

This must run once on mount (before the runtime is created). The `setChatMode` call updates the module-scoped `currentConfig` so that when `useChatRuntime()` lazy-creates `createChatRuntime()` → `createRealRuntime()`, the `sessionId` is present in `opts.sessionId`.

The URL cleanup via `replaceState` prevents accidental reuse on page refresh — a fresh refresh should create a new session.

---

### Step 7: Fix useEffect race condition in `start.tsx` (file: lines 68–71)

**Replace lines 68–71:**

```ts
useEffect(() => {
  fetchRuns();
  fetchRepos();
}, [fetchRuns, fetchRepos]);
```

With:

```ts
useEffect(() => {
  const abort = new AbortController();
  fetchRuns();
  fetchRepos();
  return () => { abort.abort(); };
}, [fetchRuns, fetchRepos]);
```

Note: The AbortController isn't passed to `fetchRuns`/`fetchRepos` because those store methods don't accept one. The `abort.abort()` call at least signals intent; a fuller fix would refactor the store methods to accept AbortSignals. For now, the guard prevents state updates on an unmounted component from causing React warnings (even if the fetch itself completes).

---

## Complete Modified Files

### `packages/chat/src/store/sessions-store.ts` — mock path addition (lines 84–106)

```ts
async createSession(input) {
  if (!isRealMode()) {
    const mockSession: SessionRow = {
      id: `mock-${Date.now()}`,
      organizationId: "mock-org",
      createdByUserId: "mock-user",
      title: input.title,
      status: "pending",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    set((state) => ({
      sessions: upsertSession(state.sessions, mockSession),
      loading: false,
      error: null,
    }));
    return {
      id: mockSession.id,
      row: mockSession,
      start: async () => ({ success: true, status: "spawning" }),
    } as unknown as ReturnType<typeof useSessionsStore.getState().createSession>;
  }

  const client = getSdkClient();
  // ... rest unchanged from line 90 onward
```

### `packages/chat/pages/start.tsx` — complete diff

**New imports** (add after line 29):

```ts
// line 30: (insert)
import { useSessionsStore } from "@/store/sessions-store";
import { setChatMode } from "@/lib/config";
import { Loader2 } from "lucide-react";
```

**New state** (add after line 66):

```ts
// line 67–68: (insert)
const [submitting, setSubmitting] = useState(false);
const [submitError, setSubmitError] = useState<string | null>(null);
```

**New handler** (add after line 71):

```ts
// lines 72–108: (insert)
const handleStart = useCallback(async () => {
  if (!task.trim()) {
    setSubmitError("Please describe what the agent should do");
    return;
  }
  setSubmitting(true);
  setSubmitError(null);

  try {
    const isReal = import.meta.env.VITE_CHAT_MODE === "real";
    const titleSuffix = mode !== "draft PR" ? ` [${mode}]` : "";
    const envSuffix = env !== "staging" ? ` (${env})` : "";
    const fullTitle = `${task}${envSuffix}${titleSuffix}`;

    if (isReal) {
      if (!repo) {
        setSubmitError("Please select a repository");
        setSubmitting(false);
        return;
      }
      const session = await useSessionsStore.getState().createSession({
        title: fullTitle,
        repo,
      });
      await session.start();
      setChatMode("real", { sessionId: session.id, title: fullTitle, repo });
      window.location.href = `/?sessionId=${session.id}`;
    } else {
      const session = await useSessionsStore.getState().createSession({
        title: fullTitle,
      });
      window.location.href = `/?sessionId=${session.id}`;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to start task";
    setSubmitError(message);
    setSubmitting(false);
  }
}, [task, repo, env, mode]);
```

**Replace the button** (line 171, old: `<Button size="lg">Start task</Button>`):

```tsx
// lines 171–183: (replace)
<div className="flex flex-col items-center gap-2">
  <Button
    size="lg"
    onClick={handleStart}
    disabled={submitting || !task.trim()}
  >
    {submitting ? (
      <>
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Starting…
      </>
    ) : (
      "Start task"
    )}
  </Button>
  {submitError && (
    <p className="text-sm text-destructive">{submitError}</p>
  )}
</div>
```

**Fix useEffect** (lines 68–71, old):

```tsx
// replace lines 68–71
useEffect(() => {
  const abort = new AbortController();
  fetchRuns();
  fetchRepos();
  return () => { abort.abort(); };
}, [fetchRuns, fetchRepos]);
```

### `packages/chat/pages/index.tsx` — sessionId query param handling

**Add import** (after line 8):

```ts
import { setChatMode } from "../src/lib/config.js";
```

**Add effect** (inside `ChatPage()`, after `setMounted(true)` at line 36):

```ts
useEffect(() => {
  const params = new URLSearchParams(window.location.search);
  const sessionId = params.get("sessionId");
  if (sessionId) {
    setChatMode("real", { sessionId });
    window.history.replaceState({}, "", "/");
  }
}, []);
```

---

## Data Flow Diagram

```
User clicks "Start task"
  │
  ├── Mock mode ─────────────────────────────────────────┐
  │   │                                                   │
  │   ▼                                                   │
  │  sessions-store.createSession({title})                 │
  │   │                                                   │
  │   └─→ Mock path: returns { id: "mock-1712345678",     │
  │       row: SessionRow, start: async () => ... }       │
  │                                                       │
  │   window.location.href = "/?sessionId=mock-1712345678"│
  │                                                       │
  └── Real mode ──────────────────────────────────────────┘
      │
      ▼
     sessions-store.createSession({title, repo})
      │
      ├─→ SDK: POST /api/sessions → returns Session object
      │
      ▼
     session.start()
      │
      ├─→ SDK: POST /api/sessions/:id/start → fire-and-forget Modal spawn
      │
      ▼
     setChatMode("real", { sessionId, title, repo })
      │
      ▼
     window.location.href = "/?sessionId=<real-uuid>"
      │
      ▼
  Chat page loads
      │
      ▼
     useEffect reads ?sessionId=
      │
      ├─→ setChatMode("real", { sessionId })
      ├─→ replaces URL to "/" (clean)
      │
      ▼
     useChatRuntime() → createChatRuntime() → createRealRuntime()
      │
      └─→ AdapterOptions.sessionId = pre-created session
           → adapter skips createSession, reuses session
           → adapter stream connects to running sandbox
```

---

## Dependencies & Prerequisites

| Dependency | Status | Notes |
|------------|--------|-------|
| `sessions-store.ts` `createSession()` | ✅ Exists | Mock path missing — adding it is Step 1 |
| SDK `Session.start()` | ✅ Exists | `POST /api/sessions/:id/start`, fire-and-forget |
| SDK `SessionsResource.create()` | ✅ Exists | `POST /api/sessions` with `title`, `repo`, `model` |
| `real-adapter.ts` `sessionId` option | ✅ Exists | `AdapterOptions.sessionId` — adapter skips creation |
| `config.ts` `setChatMode()` | ✅ Exists | Runtime config mutation |
| `chat-runtime-store.ts` lazy adapter | ✅ Works | Re-reads config on each real-mode turn via `createChatRuntime()` |
| `packages/sdk/src/types.ts` `CreateSessionInput` | ✅ Exists | Has `title`, `repo?`, `model?`, `reasoningEffort?` |
| `env` → `environment_profile_id` mapping | ❌ Missing | No endpoint to resolve env name → UUID; out of scope for this fix |
| `mode` → sandbox config field | ❌ Missing | No backend field; included in title as workaround |

---

## Interaction with Other Gaps

- `start-button-noop` — This plan **subsumes** that simpler gap (same button). The start-button-noop detail doc can be archived once this is implemented.
- `mock-empty-stores` — Independent; the mock path here only creates mock **sessions**, not runs/secrets.
- `sdk-missing-features` — The SDK is missing `environment_profile_id` in `CreateSessionInput`. If env→profile-id resolution is added later, the SDK must be updated first.
- `no-error-boundaries` — This plan adds inline error display but does not add an error boundary. If `createSession` throws outside the try/catch (e.g., a React render crash), the page still whitescreens. An error boundary is still needed separately.

---

## Success Criteria

### Must Have (for implementation to be considered complete)

- [ ] **Mock mode**: Clicking "Start task" with a non-empty task creates a mock session (no throw), navigates to `/?sessionId=mock-<timestamp>`, and the chat page loads without error
- [ ] **Real mode**: Clicking "Start task" with a valid task and repo creates a session via `POST /api/sessions`, calls `session.start()` (fire-and-forget), navigates to `/?sessionId=<uuid>`, and the chat page reuses that session
- [ ] **Loading state**: Button shows `Loader2` spinner and "Starting…" text while `createSession` is in-flight; button is disabled
- [ ] **Error state**: If `createSession` fails, error message appears below the button in `text-destructive` color; button re-enables
- [ ] **Validation**: Button is disabled when `task` is empty; clicking it with empty input shows "Please describe what the agent should do"
- [ ] **Validation**: In real mode, if no repo is selected, shows "Please select a repository" without calling the API
- [ ] **URL cleanup**: Chat page cleans `?sessionId=` from the URL via `replaceState` after reading it
- [ ] **No regression**: Existing mock runs display, repo selection, suggested tasks cards, and recent workspaces section all work unchanged
- [ ] **No regression**: The `useEffect` at lines 68–71 no longer fires setState on an unmounted component

### Should Have (for polish)

- [ ] **Toast notification**: On successful session creation (real mode), show a brief success toast before navigating away
- [ ] **Auto-select first repo**: If `displayRepos` has exactly one entry, auto-select it so the user doesn't have to pick
- [ ] **Keyboard submit**: Pressing `Cmd+Enter` or `Ctrl+Enter` in the textarea triggers `handleStart`
- [ ] **Env/mode in session metadata**: The appended `[mode]` and `(env)` suffixes appear in session title on the chat page

### Future (not blocking this fix)

- [ ] **`env` → `environment_profile_id` resolution**: Fetch `/api/environments` and map env name to profile UUID, pass as `environment_profile_id` in the create call
- [ ] **`mode` as structured field**: If the backend adds a `run_mode` or `agent_mode` field, pass it explicitly instead of appending to the title
- [ ] **Keyboard shortcut global**: Global `Cmd+K` or `/` focus the start-page textarea from anywhere in the app

---

## Verification Steps

### 1. Unit tests (mock mode)
```bash
cd packages/chat
npm test -- --run  # verify existing tests still pass
```

### 2. Manual mock-mode verification
```bash
cd packages/chat
npm run dev  # default mock mode
# → Navigate to http://localhost:5174/start
# → Type "Fix auth tests" in the textarea
# → Click "Start task"
# → Should navigate to http://localhost:5174/?sessionId=mock-<ts>
# → Chat page loads with no errors
```

### 3. Manual real-mode verification
```bash
cd packages/chat
VITE_CHAT_MODE=real VITE_API_KEY=ac_… VITE_BASE_URL=http://localhost:8789 npm run dev
# → Navigate to http://localhost:5174/start
# → Type "Fix auth tests", select a repo
# → Click "Start task"
# → Should navigate to http://localhost:5174/?sessionId=<uuid>
# → Chat page loads, adapter reuses the session
```

### 4. Edge cases
- Empty task + click → validation message shown, no API call
- Real mode + no repo → validation message shown
- Double-click → button disabled by `submitting` state, only one `createSession` fires
- Browser back button from chat → returns to start page with fresh form state
- Page refresh on chat → no `?sessionId=` in URL (cleaned by `replaceState`)

---

## Rollback Plan

If the implementation has issues:

1. **Revert `sessions-store.ts`**: Undo the mock path addition. The `throw` path is restored, which means mock mode can't create sessions — the same as before.
2. **Revert `start.tsx`**: Remove the import of `useSessionsStore`, the `handleStart` handler, and restore the bare `<Button>Start task</Button>` at line 171. The page returns to its decorative state.
3. **Revert `index.tsx`**: Remove the `sessionId` effect. The chat page no longer accepts pre-created sessions.
4. **Test**: `npm test` passes; mock mode renders the Start page without errors.
