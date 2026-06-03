HANDOFF CONTEXT
===============

USER REQUESTS (AS-IS)
---------------------
- @.sisyphus/plans/server-modernization-plan.md. Completely implement void to get all of the major benefits for creating frontend libs. Parallelize as much as humanly possible to get to the end goal.
- I accidentally canceled the server before you finished. If you can complete it, that would be great. Please continue. If you need any more verification, just perform it.
- Does the SDK include Zustand built in, or is that not a thing? Do you need to add it yourself?
- Now is the perfect time to start putting the clients in place. Once everything is generated and you can fetch the client, you can fuse it with Zustand and add WebSockets. Next, look for the file that tells you where to add everything. In that file, add: 1. A store for all the correct information, with a clear way to access it. 2. The databases and the WebSocket systems (if events should be stored there). Then you should figure out a way to test whether these components can obtain fake information, because eventually it will be real information.

GOAL
----
Wire the generated SDK types into Zustand stores for the chat frontend (packages/chat/), add WebSocket integration for real-time platform events, create cross-tab sync via storage events, and set up mock/test infrastructure for the stores.

WORK COMPLETED
--------------
- Bootstrapped Void at the project root: installed void@^0.9.0, vite, zod@^4.4.3. Created vite.config.ts with voidPlugin(), void.json, updated tsconfig.json to extend .void/tsconfig.json, added void/routes and void/env types. Created routes/ and middleware/ directories. Ran void prepare which generated .void/env.d.ts, .void/routes.d.ts, .void/tsconfig.json. Added void:prepare, void:build scripts to root package.json.
- Created shared Zod contract layer at src/contracts/ with 8 files covering every major API resource: common.ts (Error, Identity, path params), session.ts (SessionRow, CreateSessionBody, UpdateSessionBody), message.ts (MessageRow, PostMessageBody), run.ts (RunRow, RunEventRow, RunApproval, RunDetail, CreateApprovalBody), secret.ts (SecretSummary, SetSecretBody), environment.ts (EnvironmentProfile, CreateEnvironmentBody, EnvironmentSecretStatus), user.ts (Me, UserProfile, GithubStatus, GithubRepo, GithubToken), and index.ts re-exporting all.
- Fixed corruption from overly-aggressive sed operation that stripped .openapi() calls. Cleaned up all remaining syntax errors.
- Created first Void route files: routes/index.ts (GET / returns "agent-coordinator"), routes/health.ts (GET /health returns { status: "ok" }), routes/health/db.ts (GET /health/db Postgres liveness probe), routes/api/config.ts (GET /api/config returning emailPassword, githubConfigured, githubAppConfigured from env bindings).
- Generated SDK contract types at packages/sdk/src/generated/contracts.ts with 26 self-contained TypeScript interfaces extracted from the Zod schemas. No Zod runtime dependency, no Void dependency.
- Updated packages/sdk/src/types.ts to re-export 11 types from generated/contracts.ts while keeping 13 SDK-only types (RepoSpec, StreamEvent, CreateSessionInput, etc.).
- Created scripts/generate-sdk-contracts.ts — regex-based codegen script that reads the Zod schemas and emits plain TS interfaces. Added generate:sdk script to root package.json.
- Verified: tsc --noEmit passes with 0 errors across the entire monorepo.

CURRENT STATE
-------------
- Void infrastructure at root is operational. void prepare generates .void/ types. 4 routes registered in .void/routes.d.ts. Typecheck passes clean.
- src/contracts/ is the single source of truth for API types.
- packages/sdk/src/generated/contracts.ts has all contract types as plain interfaces. SDK's _call<T>() pattern now uses these for type inference.
- packages/sdk/src/types.ts cleanly separates generated types (re-exported) from SDK-only types (hand-maintained).
- All Route files coexist with the original Hono routes in src/index.ts — no cutover yet.
- The plan at .sisyphus/plans/server-modernization-plan.md has the full gap analysis in section 10.

PENDING TASKS
-------------
- P0: Create Zustand stores in packages/chat/ that use the generated SDK types. Currently useChatStore (packages/chat/src/store/chat-store.ts) only manages messages, isRunning, and suggestions. Need stores for sessions, runs, secrets, environments, and audit events. Each store should use the SDK client (packages/sdk/src/client.ts) to fetch and cache data.
- P0: Wire the Void typed fetch client (void/client) into the chat frontend. Currently packages/chat/src/lib/control-plane.ts uses raw fetch. Replace with generated typed client that knows all routes.
- P1: Build WebSocket client for platform events (OrgEventsDO pattern from plan section 5). Currently only per-session WS exists via SessionDO. Need a platform-wide WS connection that pushes run status changes, secret updates, and audit events.
- P1: Implement cross-tab sync via zustand subscribeWithSelector + BroadcastChannel + storage event listener (pattern from plan section 5.5). Currently useChatStore persist writes to localStorage but other tabs don't pick up changes.
- P1: Add mock/test infrastructure for the stores. Create fake data factories that match the generated contract types. Build Playwright or vitest tests that verify stores can fetch, cache, and display data.
- P2: Migrate more routes to routes/ — session CRUD first, then runs, secrets, environments. The typed fetch client from void/client becomes usable once routes are in routes/.
- P2: Generate OpenAPI spec from src/contracts/ via scripts/generate-openapi.ts. Delete the hand-authored src/openapi.ts.
- P2: Wire the 8 demo pages (runs, secrets, api-keys, audit, models, usage, org, start) to use live API data instead of DEMO_* constants from packages/chat/src/lib/demo-data.ts.

KEY FILES
---------
- /Users/kevinhill/Coding/Projects/agent-coordinator/.sisyphus/plans/server-modernization-plan.md - Full modernization plan with 10-phase roadmap and gap analysis in section 10.
- /Users/kevinhill/Coding/Projects/agent-coordinator/src/contracts/ - Shared Zod schemas (single source of truth for types). All 8 files.
- /Users/kevinhill/Coding/Projects/agent-coordinator/packages/sdk/src/generated/contracts.ts - 26 auto-generated TypeScript interfaces for the SDK.
- /Users/kevinhill/Coding/Projects/agent-coordinator/packages/sdk/src/types.ts - SDK types, now re-exports 11 from generated + keeps 13 SDK-only types.
- /Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/src/store/chat-store.ts - Existing Zustand store for chat messages. Needs expansion.
- /Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/src/lib/control-plane.ts - Thin HTTP client for auth/GitHub endpoints. Needs replacement with typed client.
- /Users/kevinhill/Coding/Projects/agent-coordinator/routes/ - Void route files (index.ts, health.ts, health/db.ts, api/config.ts).
- /Users/kevinhill/Coding/Projects/agent-coordinator/vite.config.ts - Void plugin configuration at root.
- /Users/kevinhill/Coding/Projects/agent-coordinator/packages/chat/src/lib/demo-data.ts - Static demo data for 8 platform pages. Needs replacement with live stores.
- /Users/kevinhill/Coding/Projects/agent-coordinator/packages/sdk/src/client.ts - SDK base client with _call<T>() method. Used by generated types.

IMPORTANT DECISIONS
-------------------
- Chose Void-first migration path. NO @hono/zod-openapi as the route layer. Void file-routing (defineHandler) is the primary architecture. OpenAPI spec is a later optional artifact from shared contracts.
- Shared Zod contracts (src/contracts/) are the single source of truth for types across server, SDK, and API docs.
- SDK gets generated types from contracts but keeps _call<T>() runtime. No Void dependency in the SDK.
- The gap analysis (plan section 10) has 12 items. 3 critical (Void migration conflict, DO routes opaque, WS incompatible) are resolved by the Void-first decision. DO routes stay as pass-through stubs at the Void layer. WS routes stay as raw Hono islands.
- Zustand stores must be added manually for frontend state management - not built into the SDK or Void.
- Cross-tab sync via Browser storage events + BroadcastChannel is preferred over a library dependency.

EXPLICIT CONSTRAINTS
--------------------
- None explicitly stated in this session.

CONTEXT FOR CONTINUATION
------------------------
- The Void implementation is complete: infrastructure at root, shared contracts, first route files, SDK generated types. All verified with tsc --noEmit.
- The next session should focus on creating Zustand stores that wrap the generated contract types. Start with packages/chat/src/store/. The existing chat-store.ts is the pattern to follow. Create parallel stores: runs-store.ts, sessions-store.ts, secrets-store.ts, audit-store.ts.
- Each store should use the SDK client (packages/sdk/src/client.ts) to fetch data and provide typed access.
- WebSocket integration should follow the OrgEventsDO pattern from plan section 5. Create a separate WS client (packages/sdk/src/events.ts pattern) that pushes platform-wide events into the Zustand stores.
- Cross-tab sync: use zustand subscribeWithSelector middleware + BroadcastChannel. Pattern exists in plan section 5.5.
- Mock/test infrastructure: create fake data factories in packages/chat/src/test/factories/ that match the generated contract types. Build stores test-first so fake data works immediately and real API integration is a swap.
- Void typed fetch (import { fetch } from 'void/client') is available for internal use once more routes are in routes/. For now, continue using the existing SDK _call<T>() which has the generated types.
- The plan at .sisyphus/plans/server-modernization-plan.md should be consulted for the 10-phase roadmap. The written phases 0-2 are delivered. Focus on phases 3-4 next (platform events, page wiring).
