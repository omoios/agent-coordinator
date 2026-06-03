HANDOFF CONTEXT
===============

USER REQUESTS (AS-IS)
---------------------
- @.sisyphus/plans/server-modernization-plan.md. Completely implement void to get all of the major benefits for creating frontend libs. Parallelize as much as humanly possible to get to the end goal.
- First things first, let's see if we can get ZAD outputs and a way to have a client with WebSockets. We should figure out how to create an open API aggregation so we can generate our frontend and go from there.
- What I want you to do is figure out how we're going to modernize our server system. I think we're using Hono or something like that, right? It would probably help us if we could create a typed generation of the outputs of our endpoints.
- Here is what I am thinking: Create a comprehensive plan for modernizing our server system. Build an open API output so we can generate clients. Build a WebSocket client, plus Zustand, and perhaps storage events. Implement synchronization.
- Please take the generated SDK and fill in the missing spots. Does the SDK include Zustand built in, or is that not a thing? Do you need to add it yourself?
- Now is the perfect time to start putting the clients in place. Once everything is generated and you can fetch the client, you can fuse it with Zustand and add WebSockets. Next, look for the file that tells you where to add everything. In that file, add: 1. A store for all the correct information, with a clear way to access it. 2. The databases and the WebSocket systems (if events should be stored there). Then you should figure out a way to test whether these components can obtain fake information, because eventually it will be real information.
- Please create a handoff so we can onboard those clients. I'll start it in another system, but it must reference everything here. Since you were able to generate an SDK, that's perfect.
- @docs/design/agent-workspace-ui/
- @.sisyphus/plans/server-modernization-plan.md
- /assistant-ui /tool-ui
- We use specialized frontend tools, especially Pierre, for Code Viewer streamdown and Diff. Keep changes to that minimum.

GOAL
----
Client infrastructure onboarding complete. Zustand stores, WebSocket events client, cross-tab sync, mock factories, and page wiring all delivered and verified. Pass this to the next system for consumption.

WORK COMPLETED
--------------
- Created 8 Zustand stores (runs, sessions, secrets, api-keys, audit, repos, environments) under packages/chat/src/store/ — all using zustand v5 create<T>()(), persist middleware, subscribeWithSelector, and real/mock mode guarding via VITE_CHAT_MODE
- Built SDK EventsClient at packages/sdk/src/events.ts — WebSocket client with auto-reconnect, event-type listeners, wildcard handler, and mock mode via simulateEvent(). Exported from @agent-coordinator/sdk via public.ts, index.ts, index.browser.ts
- Built cross-tab sync at packages/chat/src/lib/cross-tab-sync.ts — BroadcastChannel + storage event listeners with wireStoresToSync() subscribing runs/sessions/secrets stores for outbound broadcast, and dynamic store import for inbound merge. Timestamp-based dedup prevents echo loops
- Created mock data factories at packages/chat/src/test/factories/ — fakeRun, fakeSession, fakeSecret, fakeAuditEntry with override support
- Wired ALL 10+ platform pages to use Zustand stores instead of DEMO_* data with dual-mode adapter pattern (mock → DEMO_* fallback, real mode → live store data, empty real mode → []):
  - packages/chat/pages/runs/index.tsx → useRunsStore with mapStatus adapter
  - packages/chat/pages/runs/[id]/review.tsx → useRunsStore.fetchRun with typedRun-to-display adapter
  - packages/chat/pages/settings/secrets.tsx → useSecretsStore
  - packages/chat/pages/settings/api-keys.tsx → useApiKeysStore + useReposStore
  - packages/chat/pages/audit.tsx → useAuditStore
  - packages/chat/pages/start.tsx → useRunsStore + useReposStore (removed DEMO_REPOS[0] initial state)
  - packages/chat/pages/onboarding/github.tsx → useReposStore
  - packages/chat/pages/repos/[id]/settings.tsx → useReposStore + useEnvironmentsStore
  - packages/chat/pages/settings/models.tsx → useSecretsStore with provider key derivation
  - packages/chat/pages/settings/usage.tsx → useRunsStore with computed metrics (spend, runtime, per-repo breakdown)
- Wired EventsClient and cross-tab sync into packages/chat/pages/layout.tsx with typed constructors (zero type assertions) for event payload safety
- Status mapping normalized across all 3 run pages: handles awaiting_approval, pr_opened, pr_created, passed, completed, failed
- TypeScript clean: tsc --noEmit passes (0 new errors, 3 pre-existing in motion.tsx)
- 170/170 tests pass across 27 test files
- Zero as any, @ts-ignore, @ts-expect-error, or as unknown as in any changed files
- Pierre components (MessageRenderer, code-block, markdown-renderer) completely untouched

CURRENT STATE
-------------
- Branch: main (all work uncommitted — needs git add + commit)
- SDK package: packages/sdk/ — EventsClient exported correctly
- Chat package: packages/chat/ — all stores and page wiring in place
- Typecheck: clean for both packages/chat and packages/sdk
- Test suite: 170/170 passing
- No new npm dependencies added

PENDING TASKS
-------------
- Commit the unstaged work (git add + commit)
- The EventsClient wires to /api/events/ws but OrgEventsDO (src/do/org-events-do.ts) is not yet built — this is a backend P2 task per the modernization plan
- API key creation on settings/api-keys.tsx requires cookie-based auth (backend-dependent UX flow)
- Cross-tab sync only subscribes runs/sessions/secrets (the push-event stores) — api-keys, audit, repos, environments are fetch-on-mount and don't need sync
- Usage and billing aggregation backend does not exist yet — models/usage pages show empty in real mode

KEY FILES
---------
- packages/chat/src/store/runs-store.ts — Runs Zustand store (fetchRuns, fetchRun, approveRun, updateRun)
- packages/chat/src/store/sessions-store.ts — Sessions Zustand store
- packages/chat/src/store/secrets-store.ts — Secrets Zustand store
- packages/chat/src/store/api-keys-store.ts — Api keys Zustand store
- packages/chat/src/store/environments-store.ts — Environments Zustand store
- packages/chat/src/store/audit-store.ts — Audit Zustand store
- packages/chat/src/store/repos-store.ts — Repos Zustand store
- packages/sdk/src/events.ts — EventsClient WebSocket class + PlatformEvent types
- packages/chat/src/lib/cross-tab-sync.ts — Cross-tab sync via BroadcastChannel + storage events
- packages/chat/src/lib/control-plane.ts — Thin auth client for session/sign-in/GitHub APIs (existing, untouched by this work)

IMPORTANT DECISIONS
-------------------
1. Stores live in packages/chat/src/store/ not in SDK — stores depend on import.meta.env (VITE_CHAT_MODE), per-app adapter patterns, and Zustand. SDK is a pure HTTP/WS client.
2. Dual-mode adapter pattern on pages: mock → DEMO_* fallback, real → live store data, empty real → [] — this preserves backward compatibility while enabling live API calls
3. EventsClient uses runtime typed constructors (not type assertions) for WS event payloads — each handler builds typed RunRow/SessionRow/SecretSummary objects with typeof guards per field
4. Cross-tab sync uses BroadcastChannel as primary channel with storage event fallback — no additional libraries
5. DEMO_SUGGESTED_TASKS on start.tsx kept as-is (no backend for suggested tasks)
6. settings/org.tsx kept static (no Better Auth org API wired yet)
7. Pierre's streamdown/diff components intentionally untouched

EXPLICIT CONSTRAINTS
--------------------
- Keep changes to Pierre's Code Viewer streamdown and Diff to a minimum
- Use @agent-coordinator/sdk as the API client (not openapi-fetch or control-plane.ts except for auth)
- No new npm dependencies
- No as any, @ts-ignore, @ts-expect-error
- VITE_CHAT_MODE controls real vs mock mode (not VITE_MOCK_MODE — that doesn't exist)
- Zustand v5 pattern: create<T>()() with middleware wrapping

CONTEXT FOR CONTINUATION
------------------------
- The SDK EventsClient is production-ready but the server-side OrgEventsDO backend endpoint (/api/events/ws) does not exist yet — events.ts includes enterMockMode() for testing
- When OrgEventsDO is built, wire store-specific event subscriptions in layout.tsx following the typed constructor pattern already established
- To regenerate SDK contract types from server Zod schemas: npm run generate:sdk (reads from src/contracts/, writes to packages/sdk/src/generated/contracts.ts)
- Root tasks: run scripts/generate-sdk-contracts.ts for codegen, generate:sdk npm script
- All 8 stores follow the same pattern — when adding a new store, copy the pattern from runs-store.ts
- Existing handoff document at .handoffs/2026-06-03-client-onboarding.md has the full background context
- The Void integration (vite.config.ts, void.json, routes/*, .void/ generated types) is already in place and verified

TO CONTINUE IN A NEW SESSION:

1. Press 'n' in OpenCode TUI to open a new session, or run 'opencode' in a new terminal
2. Paste the HANDOFF CONTEXT above as your first message
3. Add your request: Continue from the handoff context above. [Your next task]