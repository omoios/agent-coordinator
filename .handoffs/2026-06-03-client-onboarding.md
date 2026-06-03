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

GOAL
----
Onboard new client consumers (another system/agent) by documenting the generated SDK contract types, shared Zod schemas, Void infrastructure, and modernization plan so they can build Zustand stores, a typed fetch client, WebSocket integration, and mock test infrastructure.

THE COMPLETE PICTURE
--------------------

## What We Built

### 1. Shared Type Contract Layer (src/contracts/)
Single source of truth for ALL API types. Zod schemas that define both runtime validation and TypeScript types. 8 files covering every resource:

- common.ts — ErrorResponse, Identity, path parameter schemas
- session.ts — SessionRow, CreateSessionBody, UpdateSessionBody
- message.ts — MessageRow, PostMessageBody
- run.ts — RunRow, RunEventRow, RunApproval, RunDetail, CreateApprovalBody
- secret.ts — SecretSummary, SetSecretBody
- environment.ts — EnvironmentProfile, CreateEnvironmentBody, EnvironmentSecretStatus
- user.ts — Me, UserProfile, GithubStatus, GithubRepo, GithubToken
- index.ts — re-exports all schemas and inferred types

IMPORTANT: These are the authoritative types. Every other type definition (server routes, SDK, API docs) should derive from these. Never hand-write a duplicate interface.

### 2. SDK Generated Types (packages/sdk/src/generated/contracts.ts)
Self-contained TypeScript type declarations extracted from the Zod schemas. 26 interfaces and type aliases. No Zod runtime dependency. No Void dependency. These are what the SDK's _call<T>() returns.

File location: packages/sdk/src/generated/contracts.ts
Includes: Me, ErrorResponse, SessionRow, CreateSessionBody, UpdateSessionBody, MessageRow, PostMessageBody, RunRow, RunEventRow, RunApproval, RunDetail, CreateApprovalBody, SecretSummary, SetSecretBody, EnvironmentProfile, CreateEnvironmentBody, EnvironmentSecretStatus, UserProfile, GithubStatus, GithubRepo, GithubToken

### 3. Void Infrastructure at Root
Void file-routing framework bootstrapped at the project root. Config files: vite.config.ts (voidPlugin), void.json (app config), tsconfig.json (extends .void/tsconfig.json). Routes created: routes/index.ts, routes/health.ts, routes/health/db.ts, routes/api/config.ts. .void/ generated types (env.d.ts, routes.d.ts). Scripts: void:prepare, void:build, generate:sdk.

### 4. Existing SDK v1 (packages/sdk/)
The existing SDK is a manually-written TypeScript npm package at packages/sdk/. It uses _call<T>() as its base HTTP method. The existing hand-written types in packages/sdk/src/types.ts have been updated to re-export 11 types from generated/contracts.ts while keeping 13 SDK-only types (RepoSpec, StreamEvent, CreateSessionInput, etc.).

Key SDK files:
- client.ts — AgentCoordinator base class with _call<T>(path, init) method
- sessions.ts — SessionsResource (create, list, fetch, delete, update)
- runs.ts — RunsResource (list, get, approve)
- secrets.ts — SecretsResource (list, set, delete)
- environments.ts — EnvironmentsResource (list, get, create, update, delete, secretStatus)
- auth.ts — AuthResource (api key creation)
- files.ts — FilesResource (put file into sandbox)
- streaming-core.ts — WebSocket streaming for chat prompts
- types.ts — now re-exports from generated/contracts.ts + keeps SDK-only types

### 5. The Modernization Plan
Full plan at .sisyphus/plans/server-modernization-plan.md (1014 lines). Contains:
- 9-section plan with 5 phases (sections 1-9)
- 12-point gap analysis (section 10):
  - 10.1 CRITICAL: Void migration conflict — RESOLVED by choosing Void-first
  - 10.2 CRITICAL: DO-forwarded routes opaque to OpenAPI introspection
  - 10.3 CRITICAL: WS upgrade route incompatible with OpenAPI middleware
  - 10.4 HIGH: Existing src/openapi.ts must be removed
  - 10.5 HIGH: Three Env type representations must sync
  - 10.6 HIGH: Missing events:* scope in taxonomy
  - 10.7 HIGH: Zod not a root dependency (now installed)
  - 10.8 MEDIUM: Hono version lock
  - 10.9 MEDIUM: resolveSessionAndDo double-auth
  - Remaining: minor/tracking issues (10.10-10.12)

KEY ARCHITECTURAL DECISIONS
---------------------------

1. Void-first migration. NOT @hono/zod-openapi as route layer. Void file-routing (defineHandler, defineHandler.withValidator) is the primary architecture. OpenAPI is a LATER optional artifact generated from the same Zod contracts.

2. Shared Zod contracts are the single source of truth for types. Server routes, SDK types, and API docs all derive from src/contracts/. Never duplicate interfaces.

3. SDK keeps _call<T>() runtime. No Void dependency in the SDK. SDK types come from generated/contracts.ts which is re-generated from src/contracts/ via npm run generate:sdk.

4. DO-forwarded routes (messages, start, stop, files) stay as pass-through stubs at the Void layer. Their response types are documented best-effort, not runtime-validated from the DO.

5. WS routes (chat streaming + platform events) stay as raw Hono islands. Not suitable for OpenAPI or Void file-routing.

6. Zustand is NOT built into the SDK or Void. Frontend state management is a separate concern in packages/chat/. Zustand stores must be built manually.

HOW TO BUILD THE CLIENT INFRASTRUCTURE
---------------------------------------

### Step 1: Zustand Stores (packages/chat/src/store/)
Create stores that use the generated SDK types. Pattern from existing chat-store.ts:

- sessions-store.ts — listSessions, fetchSession, createSession, deleteSession. Uses SessionsResource from SDK.
- runs-store.ts — listRuns, fetchRun, approveRun. Uses RunsResource and RunRow/RunDetail types from generated/contracts.ts.
- secrets-store.ts — listSecrets, setSecret, deleteSecret. Uses SecretsResource and SecretSummary from generated.
- audit-store.ts — listAuditEvents. Uses control-plane.ts or SDK.

Each store follows the same pattern:
```ts
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { RunRow } from '@agent-coordinator/sdk' // or from generated/contracts

interface RunsStoreState {
  runs: RunRow[]
  loading: boolean
  error: string | null
  fetchRuns: () => Promise<void>
  updateRun: (run: RunRow) => void
}

export const useRunsStore = create<RunsStoreState>()(
  persist(
    (set) => ({
      runs: [],
      loading: false,
      error: null,
      async fetchRuns() {
        set({ loading: true })
        try {
          const client = new AgentCoordinator({ apiKey: getApiKey() })
          const runs = await client.runs.list()
          set({ runs, loading: false })
        } catch (e) {
          set({ error: String(e), loading: false })
        }
      },
      updateRun(run) {
        set((state) => ({
          runs: state.runs.map((r) => r.runId === run.runId ? run : r),
        }))
      },
    }),
    { name: 'agent-coordinator-runs', version: 1 },
  ),
)
```

Each store gets a fake-data test mode: when an env var (VITE_MOCK_MODE) is set, the store returns factory-generated fake data instead of calling the API.

### Step 2: Typed API Client
Two options:
A) Continue using the existing SDK's AgentCoordinator class with _call<T>(). The T is now from generated/contracts.ts — fully typed.
B) Use void/client typed fetch (import { fetch } from 'void/client') once more routes are migrated to routes/. This requires routes/ file migration first.

Recommendation: Start with (A). The generated types make _call<T>() fully typed already. Migrate to (B) as routes are moved to routes/.

### Step 3: WebSocket Platform Events Client
Create packages/sdk/src/events.ts following the pattern from plan section 5.4. This is a SEPARATE WebSocket from the chat streaming WS. It connects to a platform events DO (OrgEventsDO - not yet built) and pushes events into the Zustand stores.

The client should:
- Connect once per org (not once per session)
- Auto-reconnect on disconnect
- Dispatch typed events (run.status_changed, session.created, secret.updated, audit.event)
- Push into the appropriate Zustand store via the store's update method

Until OrgEventsDO is built, the events client can be tested with a mock event stream.

### Step 4: Cross-Tab Sync
Pattern from plan section 5.5. In the app bootstrap (packages/chat/pages/layout.tsx or pages/index.tsx):

1. Add subscribeWithSelector middleware to each Zustand store
2. Subscribe to state changes and broadcast via BroadcastChannel
3. Listen for storage events from other tabs
4. Merge incoming state (don't overwrite inflight writes)

```ts
// Simplified pattern:
const channel = new BroadcastChannel('agent-coordinator-sync')
useRunsStore.subscribe(
  (state) => state.runs,
  (runs) => channel.postMessage({ type: 'RUNS_UPDATED', payload: runs }),
)
window.addEventListener('storage', (e) => {
  if (e.key === 'agent-coordinator-runs') {
    const parsed = JSON.parse(e.newValue)
    useRunsStore.setState({ runs: parsed.state?.runs ?? [] })
  }
})
```

### Step 5: Mock/Test Infrastructure
Create packages/chat/src/test/factories/ with factory functions that produce typed fake data:

```ts
// factories/run-factory.ts
import type { RunRow } from '@agent-coordinator/sdk'

export function fakeRun(overrides?: Partial<RunRow>): RunRow {
  return {
    runId: `run_${Math.random().toString(36).slice(2, 8)}`,
    tenantId: 'org_demo',
    repoOwner: 'octocat',
    repoName: 'Hello-World',
    baseBranch: 'main',
    actorUserId: 'user_demo',
    apiKeyId: null,
    status: 'completed',
    prUrl: null,
    testsStatus: 'passed',
    runtimeMs: 120000,
    modelSpendUsd: 0.42,
    sandboxProvider: 'modal',
    traceId: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  }
}
```

Tests then use these factories. When the API is later wired, the test structure stays the same — only the data source changes.

CURRENT FILE STATE
------------------

Delivered (committed and typechecking):
- src/contracts/ - 8 Zod schema files (the type source of truth)
- packages/sdk/src/generated/contracts.ts - 26 typed interfaces
- packages/sdk/src/types.ts - updated to re-export from generated
- scripts/generate-sdk-contracts.ts - codegen script
- routes/ - 4 Void route files (index.ts, health.ts, health/db.ts, api/config.ts)
- vite.config.ts, void.json - Void config files
- .void/ - generated types (env.d.ts, routes.d.ts, tsconfig.json)
- package.json - void:prepare, void:build, generate:sdk scripts added
- void@^0.9.0, vite@^8.0.16, zod@^4.4.3 installed

All typechecking passes: tsc --noEmit exits with 0 errors.

PLAN REFERENCE
--------------
Full plan at .sisyphus/plans/server-modernization-plan.md (sections 1-9 + gap analysis section 10).

Key phases remaining:
- Phase 3: Platform events WebSocket + cross-tab sync (OrgEventsDO, events client, zustand sync)
- Phase 4: Wire platform pages to live APIs (replace DEMO_* with real stores)
- Phase 5: Usage tables, LiteLLM gateway (deferred)

PENDING TASKS
-------------
P0: Create Zustand stores for runs, sessions, secrets, audit in packages/chat/src/store/
P0: Wire stores into the existing demo pages (runs/index.tsx, settings/secrets.tsx, etc.)
P1: Build platform events WS client in packages/sdk/src/events.ts
P1: Implement cross-tab sync in packages/chat/src/lib/cross-tab-sync.ts
P1: Create mock data factories in packages/chat/src/test/factories/
P2: Migrate session CRUD routes to routes/api/sessions/
P2: Migrate runs, secrets, environments routes to routes/
P2: Build OrgEventsDO (src/do/org-events-do.ts) for WS event broadcasting
P2: Generate OpenAPI from contracts, delete src/openapi.ts
P2: Add void:prepare to CI pipeline before tsc

CONTEXT FOR CONTINUATION
------------------------
- The Void implementation is complete and verified. 0 typecheck errors.
- The shared contract layer at src/contracts/ is the single source of truth for ALL types across the system.
- The SDK has generated types but NO Zustand integration. That's the next major work item.
- Zustand stores must be built manually in packages/chat/src/store/. The SDK is a pure HTTP client — state management is a separate layer.
- WebSocket integration has two tracks: (1) existing per-session chat WS (works), and (2) new platform-wide events WS (not built yet, plan exists in .sisyphus/plans/server-modernization-plan.md section 5).
- Cross-tab sync uses browser-native APIs (BroadcastChannel, storage event), not a library.
- The 8 demo platform pages (runs, secrets, api-keys, audit, models, usage, org, start) all use static DEMO_* constants from demo-data.ts. These need to be replaced with live Zustand stores.
- Mock data factories should match the generated contract types exactly — this makes the transition from fake to real data seamless.
