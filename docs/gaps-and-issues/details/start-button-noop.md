# start-button-noop — "Start task" button does nothing

[Parent: 2026 start-button-noop](../gaps-and-issues.md#🔴-2026-start-button-noop--start-task-button-does-nothing)

## Current State

`packages/chat/pages/start.tsx:171`:
```tsx
<Button size="lg">Start task</Button>
```

No `onClick` handler. No `onSubmit` on the parent form. The button is purely decorative.
Clicking it produces zero response — no navigation, no API call, no toast.

## Trace: User Flow Breakdown

1. User lands on Start page (`/start`)
2. Selects a repo from dropdown (wired — `displayRepos` from store)
3. Selects environment (`ENVS` constant, local state)
4. Selects mode (`MODES` constant, local state)
5. Types a task description
6. Clicks "Start task" → ❌ NOTHING HAPPENS

## What the Page Currently Has

| Capability | Status | File:Line |
|------------|--------|-----------|
| Repo selector | ✅ Wired (reads from repos-store) | `start.tsx:73-85` |
| Env selector | ✅ Local state | `start.tsx:139-152` |
| Mode selector | ✅ Local state | `start.tsx:155-168` |
| Task textarea | ✅ Local state | `start.tsx:115-120` |
| Recent runs display | ⚠️ DEMO_RUNS in mock, store in real | `start.tsx:87-106` |
| **Submit action** | ❌ **Missing entirely** | `start.tsx:171` |

## What Needs to Happen When Button is Clicked

### Real Mode Flow (VITE_CHAT_MODE=real)

```
click → import useSessionsStore → createSession({ title, repo, ... }) 
      → session.start() (fire-and-forget Modal spawn) 
      → navigate to / (chat page) 
      → chat page adapter picks up session via sessionId
```

Step-by-step:

1. **Import `useSessionsStore`** in start.tsx (currently missing — only `useRunsStore` and `useReposStore` are imported)
2. **Call `createSession()`** from the sessions store:
   ```ts
   const session = await useSessionsStore.getState().createSession({
     title: task,
     repo: selectedRepo, // "owner/name" format
   });
   ```
3. **Call `session.start()`** — Modal sandbox spawn (fire-and-forget, returns `{success, status}`)
4. **Navigate to chat page** with session context:
   ```ts
   window.location.href = `/?sessionId=${session.id}`;
   ```
   (Chat page must be updated to accept `?sessionId` param and pass it to the adapter)

### Mock Mode Flow (VITE_CHAT_MODE=mock — default)

In mock mode, `sessions-store.createSession()` **throws** ("Real mode is required to create sessions").
The store has no mock path. Two options:

**Option A (Simple):** Gate the button behind real mode. Show a "requires API key" message in mock mode:
```tsx
const isReal = import.meta.env.VITE_CHAT_MODE === "real";
{isReal ? (
  <Button size="lg" onClick={handleStart}>Start task</Button>
) : (
  <Tooltip content="Real mode requires VITE_API_KEY">
    <Button size="lg" disabled>Start task (API key required)</Button>
  </Tooltip>
)}
```

**Option B (Better):** Add mock path to sessions-store `createSession` (matching pattern from `repos-store.ts`):
```ts
async createSession(input) {
  if (!isRealMode()) {
    const mockSession = {
      id: `mock-${Date.now()}`,
      title: input.title,
      // ... other default fields
    };
    set((state) => ({ sessions: [...state.sessions, mockSession] }));
    return mockSession;
  }
  // ... real mode path
}
```

## Dependencies

- `sessions-store.ts` exposes `createSession(input: CreateSessionInput) → Promise<Session>`
- `Session.start()` fires Modal spawn — returns `{ success: boolean, status: string }`
- No routing library — uses `window.location.href` for navigation
- Chat page (`pages/index.tsx`) would need to accept `?sessionId=` query param

## Files to Modify

| File | Change |
|------|--------|
| `packages/chat/pages/start.tsx` | Add `handleStart` onClick, import sessions-store, add loading state |
| `packages/chat/src/store/sessions-store.ts` | Add mock path to `createSession()` (or leave as-is and gate UI) |
| `packages/chat/pages/index.tsx` | Accept `?sessionId=` query param, pass to adapter |

## Success Criteria

- [ ] Clicking "Start task" with valid input creates a session (real mode) or mock session (mock mode)
- [ ] User is navigated to chat page after creation
- [ ] Error state shown if creation fails
- [ ] Loading state shown while session is being created
- [ ] Button disabled while loading