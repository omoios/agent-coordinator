# Server Modernization Plan

> Generated: 2026-06-03
> Status: Planning - defines the full roadmap for modernizing the agent-coordinator control plane

---

## TABLE OF CONTENTS

1. [Vision & Guiding Principles](#1-vision--guiding-principles)
2. [Phase 0: Audit & Foundation](#2-phase-0-audit--foundation)
3. [Phase 1: Zod + OpenAPI Route Definition](#3-phase-1-zod--openapi-route-definition)
4. [Phase 2: Generated TypeScript Client (SDK v2)](#4-phase-2-generated-typescript-client-sdk-v2)
5. [Phase 3: Platform Events WebSocket + Cross-Tab Sync](#5-phase-3-platform-events-websocket--cross-tab-sync)
6. [Phase 4: Wire Platform Pages to Real APIs](#6-phase-4-wire-platform-pages-to-real-apis)
7. [Phase 5: Future (Usage Tables, LiteLLM Gateway)](#7-phase-5-future-usage-tables-litellm-gateway)
8. [Appendix: Tooling Details](#8-appendix-tooling-details)
9. [Appendix: Dependency Graph](#9-appendix-dependency-graph)

---

## 1. VISION & GUIDING PRINCIPLES

### The Goal
Move from a **manually-typed, ad-hoc Hono server** to a **schema-first, OpenAPI-driven architecture** where:
- Every endpoint's input/output is defined by a Zod schema, once, in the server
- An OpenAPI 3.1 spec is auto-generated from those schemas
- A typed TypeScript/React client is auto-generated from the spec
- Platform-wide WebSocket events replace polling for cross-session data
- Cross-tab synchronization keeps UI in sync without full-page reloads

### What This Unlocks
| Capability | Today | After |
|---|---|---|
| API contract | Hand-written types in SDK, duplicated from server | Generated from server Zod schemas |
| Client code | Manual `_call<T>()` invocations per endpoint | Generated typed fetch methods |
| Request validation | Manual `try/catch` + `typeof` checks | Automatic Zod validation in middleware |
| OpenAPI spec | 699-line hand-authored dead file (`sre/openapi.ts`) | Auto-generated from route definitions |
| Platform events | Poll REST endpoints | WS push to connected clients |
| Cross-tab sync | None | Zustand subscribe + storage events + BroadcastChannel |
| SDK maintenance | Hand-edit when API changes | Regenerate from OpenAPI spec |

### Non-Goals (Current Phase)
- Usage & billing aggregation tables (deferred)
- LiteLLM gateway (deferred)
- Model/provider key management UI (deferred)
- Full GraphQL API
- Migration away from Hono

---

## 2. PHASE 0: AUDIT & FOUNDATION

### Current State Summary

| Aspect | Status | Details |
|---|---|---|
| Hono version | ✅ ^4.8.5 | Modern, active, well-maintained |
| Route pattern | ❌ Raw handlers | `app.get(path, (c) => {...})` with inline validation |
| Zod usage | ❌ None in backend | Only `zod: ^4.4.3` in `packages/chat` (client-side forms) |
| OpenAPI spec | ⚠️ Dead code | `src/openapi.ts` (699 lines) — never imported, not wired |
| SDK client | ❌ Manual | `_call<T>()` with hand-written types in `packages/sdk/src/types.ts` |
| SDK + Server type sharing | ❌ None | Types duplicated manually — no shared package |
| WS infrastructure | ⚠️ Per-session only | Single `SessionDO` class, no platform-wide events |
| Cross-tab sync | ❌ None | Zustand persist to localStorage, last-write-wins |
| Build pipeline | ❌ No schema gen | No `generate:openapi`, no `generate:client` scripts |

### Phase 0 Steps

#### 0.1 Install core schema toolchain
```bash
npm install @hono/zod-openapi @hono/zod-validator
npm install -D @asteasolutions/zod-to-openapi
```
- `@hono/zod-openapi` — Hono + OpenAPI integration
- `@hono/zod-validator` — Request body/query/param validation middleware
- `@asteasolutions/zod-to-openapi` — Generates OAS spec from Zod schemas

#### 0.2 Create shared schema package (or directory)
```bash
mkdir src/schemas/
```
All Zod schemas live in `src/schemas/`, organized by domain:

```
src/schemas/
├── index.ts          — re-exports
├── session.ts        — SessionRow, CreateSession, UpdateSession
├── message.ts        — MessageRow, PostMessage
├── run.ts            — RunRow, RunDetail, RunApproval
├── secret.ts         — SecretSummary, SetSecret
├── environment.ts    — EnvironmentProfile, EnvironmentInput
├── environment-secret-status.ts
├── user.ts           — Me, UserProfile
└── common.ts         — Pagination, ErrorResponse, shared enums
```

Each file exports:
1. **Zod schema** (runtime validation + type inference)
2. **Inferred type** (for use in handlers)
3. **`.openapi()` meta** (examples, descriptions for spec generation)

Example:
```ts
// src/schemas/session.ts
import { z } from '@hono/zod-openapi'

export const SessionRowSchema = z.object({
  id: z.string().openapi({ example: "ses_abc123" }),
  organizationId: z.string(),
  createdByUserId: z.string(),
  title: z.string().openapi({ example: "Fix auth tests" }),
  status: z.enum(["active", "archived"]).openapi({ example: "active" }),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).openapi("SessionRow")

export type SessionRow = z.infer<typeof SessionRowSchema>

export const CreateSessionBodySchema = z.object({
  title: z.string().min(1).max(200).openapi({ example: "Fix auth tests" }),
  repo_owner: z.string().optional(),
  repo_name: z.string().optional(),
  base_branch: z.string().default("main").optional(),
  model: z.string().optional(),
  reasoning_effort: z.enum(["low", "medium", "high", "max"]).optional(),
}).openapi("CreateSessionBody")

export type CreateSessionBody = z.infer<typeof CreateSessionBodySchema>
```

#### 0.3 Wire up the existing `src/openapi.ts`
The hand-authored `openapi.ts` has value as a reference — convert its schema examples into Zod schemas in `src/schemas/`, then:
- Add routes: `GET /openapi.json` and `GET /docs` (Scalar UI)
- This gives immediate value while routes are migrated incrementally

#### 0.4 Define route config extraction
To avoid rewriting all routes at once, the migration is incremental — each route gets converted one at a time, with a fallback to raw Hono handlers.

---

## 3. PHASE 1: ZOD + OPENAPI ROUTE DEFINITION

### Pattern: `@hono/zod-openapi` `defineOpenAPIRoute`

This is the recommended pattern — it keeps route definition + handler co-located and provides full OpenAPI metadata.

```ts
// routes/sessions.ts
import { defineOpenAPIRoute, createRoute } from '@hono/zod-openapi'
import { SessionRowSchema, CreateSessionBodySchema } from '../schemas/session'
import { ErrorResponseSchema } from '../schemas/common'

export const createSessionRoute = defineOpenAPIRoute({
  route: createRoute({
    method: 'post',
    path: '/api/sessions',
    tags: ['sessions'],
    security: [{ apiKey: [] }],
    request: {
      body: {
        content: { 'application/json': { schema: CreateSessionBodySchema } },
        required: true,
      },
    },
    responses: {
      201: {
        content: { 'application/json': { schema: SessionRowSchema } },
        description: 'Session created',
      },
      400: {
        content: { 'application/json': { schema: ErrorResponseSchema } },
        description: 'Validation error',
      },
      401: { description: 'Unauthorized' },
    },
  }),
  handler: async (c) => {
    const body = c.req.valid('json')           // ← AUTO-VALIDATED by Zod
    const authError = await requireAuth(c)      // auth guard stays
    if (authError) return authError
    // ... handler logic ...
    return c.json(row, 201)
  },
})
```

### Registration Pattern

```ts
// routes/index.ts — all routes collected
import { OpenAPIHono } from '@hono/zod-openapi'
import { createSessionRoute, listSessionsRoute, getSessionRoute } from './sessions'
import { listRunsRoute, getRunRoute } from './runs'
// ... etc

export const app = new OpenAPIHono()

// Auth middleware applied to all /api/* routes
app.use('/api/*', cors())
app.use('/api/*', async (c, next) => { /* correlation tracing */; await next() })

// All openapi-defined routes
app.openapiRoutes([
  createSessionRoute,
  listSessionsRoute,
  getSessionRoute,
  listRunsRoute,
  getRunRoute,
  // ... add one domain at a time
] as const)

// OpenAPI spec endpoint + docs UI
app.doc('/openapi.json', {
  openapi: '3.0.0',
  info: { title: 'Agent Coordinator API', version: '1.0.0' },
})
app.get('/docs', (c) => c.html(docsHtml('/openapi.json')))

// Routes NOT yet migrated — raw Hono handlers
app.get('/api/sessions/:id/messages', /* ... */)
app.get('/api/sessions/:id/ws', /* ... */)  // WS stays separate

export default app
```

### Incremental Migration Strategy

| Priority | Route Group | Reason |
|----------|------------|--------|
| 1 | `/api/sessions` (CRUD) | Core chat feature, needed by frontend pages |
| 2 | `/api/runs` (list, get, approve) | Needed for Runs page wiring |
| 3 | `/api/secrets` (CRUD) | Needed for Secrets page wiring |
| 4 | `/api/environments` (CRUD + secret-status) | Needed for Env pages |
| 5 | `/api/me/github` (status, token, repos) | Auth surfaces |
| 6 | `/api/audit` | Audit log page |
| 7 | DO-forwarded routes (messages, start, stop, files) | These proxy to SessionDO — need special handling since they forward raw Requests |

### DO-Forwarded Route Handling

Routes that forward raw `Request` to the SessionDO (messages, files, start, stop) are a special case — `@hono/zod-openapi` can still define their schema but the handler forwards rather than processes:

```ts
export const listMessagesRoute = defineOpenAPIRoute({
  route: createRoute({
    method: 'get',
    path: '/api/sessions/{id}/messages',
    tags: ['sessions'],
    request: {
      params: z.object({ id: z.string() }),
    },
    responses: {
      200: {
        content: { 'application/json': { schema: z.array(MessageRowSchema) } },
        description: 'List of messages',
      },
    },
  }),
  handler: async (c) => {
    const { id } = c.req.valid('param')
    const resolved = await resolveSessionAndDo(c, id, 'sessions:read')
    if (resolved.response) return resolved.response
    const url = new URL('http://do/messages')
    return resolved.doStub.fetch(withCorrelationHeaders(new Request(url, c.req.raw), /* ... */))
  },
})
```

### OpenAPI Spec Extraction (Build Script)

```ts
// scripts/generate-openapi.ts
import { app } from '../src/routes/index'
import fs from 'fs'

const doc = app.getOpenAPIDocument({
  openapi: '3.0.0',
  info: { title: 'Agent Coordinator API', version: '1.0.0' },
})

fs.writeFileSync('openapi.json', JSON.stringify(doc, null, 2))
```

Add to `package.json`:
```json
{
  "scripts": {
    "generate:openapi": "tsx scripts/generate-openapi.ts",
    "generate:client": "npm run generate:openapi && openapi-typescript openapi.json -o packages/sdk/src/client/schema.d.ts"
  }
}
```

**CI**: Run `generate:openapi` after every merge to main. Check `openapi.json` into the repo.

---

## 4. PHASE 2: GENERATED TYPESCRIPT CLIENT (SDK V2)

### Tool Selection

| Tool | Role |
|---|---|
| `openapi-typescript` (CLI) | Generate TypeScript type definitions from OpenAPI spec |
| `openapi-fetch` (runtime) | Minimal typed fetch client (1KB, zero deps, works in Workers) |
| OR `@hey-api/openapi-ts` (alternative) | Also generates Zod schemas on client side, if needed later |

### Migration Path

#### Step 1: Generate types from spec
```bash
npx openapi-typescript openapi.json -o packages/sdk/src/client/schema.d.ts
```

This produces a single file with all types, e.g.:
```ts
// packages/sdk/src/client/schema.d.ts
export interface paths {
  "/api/sessions": {
    post: {
      requestBody: { content: { "application/json": components["schemas"]["CreateSessionBody"] } }
      responses: { 201: { content: { "application/json": components["schemas"]["SessionRow"] } } }
    }
    get: {
      responses: { 200: { content: { "application/json": components["schemas"]["SessionRow"][] } } }
    }
  }
  "/api/sessions/{id}": {
    get: {
      parameters: { path: { id: string } }
      responses: { 200: { content: { "application/json": components["schemas"]["SessionRow"] } } }
    }
  }
  // ... all routes
}
export interface components {
  schemas: {
    SessionRow: { id: string; title: string; status: string; ... }
    CreateSessionBody: { title: string; ... }
    ErrorResponse: { error: string }
  }
}
```

#### Step 2: Create the new typed SDK class

```ts
// packages/sdk-v2/src/client.ts
import createClient from 'openapi-fetch'
import type { paths } from './schema'

export class AgentCoordinatorV2 {
  private client: ReturnType<typeof createClient<paths>>

  constructor(opts: { apiKey: string; url?: string }) {
    this.client = createClient<paths>({
      baseUrl: opts.url ?? DEFAULT_URL,
      headers: { 'x-api-key': opts.apiKey },
    })
  }

  // Auto-typed methods:
  async me(): Promise<Me> {
    return this.client.GET('/api/me').then(r => r.data!)
  }

  async listSessions() {
    const { data, error } = await this.client.GET('/api/sessions')
    if (error) throw new ApiError(error.error, 400)
    return data!
  }

  async createSession(body: CreateSessionBody) {
    const { data, error } = await this.client.POST('/api/sessions', { body })
    if (error) throw new ApiError(error.error, 400)
    return data!
  }

  // For now, keep WS streaming as a manual override:
  streamSession(sessionId: string, prompt: string, opts: StreamOptions) {
    return this.runPrompt(this, sessionId, prompt, ...)
  }
}
```

Or skip the wrapper class entirely and use `openapi-fetch` directly (preferred):

```ts
// In packages/chat or any consumer:
import createClient from 'openapi-fetch'
import type { paths } from '@agent-coordinator/sdk-v2/schema'

const client = createClient<paths>({ baseUrl: API_URL, headers: { 'x-api-key': apiKey } })

// Full type inference:
const { data: session } = await client.GET('/api/sessions/{id}', {
  params: { path: { id: 'ses_123' } }
})
session.title  // fully typed
```

#### Step 3: Coexistence

The v1 SDK (`packages/sdk/`) and v2 (`packages/sdk-v2/`) coexist during migration:
- Chat thread (streaming) keeps using v1's `session.stream()` (WS remains manual)
- Platform pages (runs, secrets, envs) use v2's typed REST client
- `adapterPartsToNative` and `assistant-adapter` remain unchanged

#### Step 4: Deprecate v1 SDK

Once all REST consumers have migrated, delete `packages/sdk/src/types.ts`, `packages/sdk/src/sessions.ts`, etc. Keep only `packages/sdk/src/streaming-*.ts` for WS — those are not covered by OpenAPI.

### WS Event Types

The WS protocol (`sandbox_event` envelope + sub-events) is NOT covered by OpenAPI. Instead:
- Keep a **manual `packages/sdk/src/ws-types.ts`** with `StreamEvent` discriminated union
- Optionally, define an **AsyncAPI spec** for the WebSocket protocol (future)

---

## 5. PHASE 3: PLATFORM EVENTS WEBSOCKET + CROSS-TAB SYNC

### Architecture

```
┌──────────────┐     POST /api/events/publish     ┌───────────────────┐
│ HTTP Handler │ ───────────────────────────────→  │  OrgEventsDO      │
│ (CRUD ops)   │                                   │  (per-org DO)     │
└──────────────┘                                   │                   │
                                                   │  WebSocket hub     │
┌──────────────┐     env.ORG_EVENTS.get(id)        │  "client" tagged   │
│  SessionDO   │ ───────────────────────────────→  │  sockets           │
│ (sandbox)    │                                   │                   │
└──────────────┘                                   │  in-memory buffer │
                                                   │  (last N events)   │
┌──────────────┐     WS /api/events/ws             │                   │
│ Browser Tab  │ ───────────────────────────────→  │  GET /api/events/ws│
│ (Chat UI)    │                                   │   → upgrade to WS  │
└──────────────┘                                   └───────────────────┘
```

### 5.1 Create `OrgEventsDO`

```
wrangler.jsonc:
{
  "durable_objects": {
    "bindings": [
      { "name": "SESSION_DO", "class_name": "SessionDO" },
      { "name": "ORG_EVENTS", "class_name": "OrgEventsDO" }
    ]
  },
  "migrations": [
    { "tag": "v2", "new_classes": ["OrgEventsDO"] }
  ]
}
```

```ts
// src/do/org-events-do.ts
export class OrgEventsDO extends DurableObject<Env> {
  private ctx: DurableObjectState
  private eventBuffer: PlatformEvent[] = []  // last ~50 in memory

  async fetch(request: Request): Promise<Response> {
    const upgrade = request.headers.get('upgrade')?.toLowerCase()
    if (upgrade === 'websocket') {
      // Client WS connection
      const pair = new WebSocketPair()
      const [server, client] = Object.values(pair)
      this.ctx.acceptWebSocket(server, ['client', crypto.randomUUID()])
      // Send buffered events on connect
      for (const ev of this.eventBuffer) {
        server.send(JSON.stringify(ev))
      }
      return new Response(null, { status: 101, webSocket: client })
    }

    // POST /publish — internal push from other DOs/HTTP handlers
    if (request.method === 'POST') {
      const event: PlatformEvent = await request.json()
      this.eventBuffer.push(event)
      if (this.eventBuffer.length > 50) this.eventBuffer.shift()
      // Broadcast to all connected clients
      const sockets = this.ctx.getWebSockets('client')
      for (const ws of sockets) {
        ws.send(JSON.stringify(event))
      }
      return new Response(null, { status: 200 })
    }

    return new Response('Not found', { status: 404 })
  }
}
```

### 5.2 WS Route + Auth

```ts
// src/index.ts
app.get('/api/events/ws', async (c) => {
  const authError = await requireAuth(c)
  if (authError) return authError

  const { organizationId } = c.get('context')
  const doId = c.env.ORG_EVENTS.idFromName(`org:${organizationId}`)
  const stub = c.env.ORG_EVENTS.get(doId)

  // Forward the WS upgrade to the DO
  return stub.fetch(c.req.raw)
})
```

### 5.3 Push Points

**From SessionDO** — on execution_complete, sandbox lifecycle:
```ts
private async pushOrgEvent(env: Env, event: PlatformEvent) {
  if (!env.ORG_EVENTS) return  // not bound in all environments
  const doId = env.ORG_EVENTS.idFromName(`org:${this.organizationId}`)
  const stub = env.ORG_EVENTS.get(doId)
  this.ctx.waitUntil(
    stub.fetch('http://do/publish', {
      method: 'POST',
      body: JSON.stringify(event),
      headers: { 'Content-Type': 'application/json' },
    }).catch(() => {})  // fire-and-forget
  )
}
```

**From HTTP handlers** — on session create/delete, secret update, env change:
```ts
// In route handler:
await requireAuth(c)
const body = await c.req.json()
const row = await repo.create(body)

// Push org event
pushOrgEvent(c.env, {
  type: 'session.created',
  orgId: c.get('organizationId'),
  data: { sessionId: row.id, title: row.title },
  timestamp: new Date().toISOString(),
})

return c.json(row, 201)
```

### 5.4 Client-Side SDK for Platform Events

```ts
// packages/sdk/src/events.ts
export class EventsClient {
  private ws: WebSocket | null = null
  private listeners = new Map<string, Set<(event: PlatformEvent) => void>>()
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null

  connect(url: string, apiKey: string) {
    this.ws = new WebSocket(`${url.replace(/^http/, 'ws')}/api/events/ws?key=${apiKey}`)
    this.ws.onmessage = (msg) => {
      const event: PlatformEvent = JSON.parse(msg.data)
      const handlers = this.listeners.get(event.type) ?? this.listeners.get('*')
      handlers?.forEach(h => h(event))
    }
    this.ws.onclose = () => this.scheduleReconnect(url, apiKey)
  }

  on(eventType: string, handler: (event: PlatformEvent) => void) {
    if (!this.listeners.has(eventType)) this.listeners.set(eventType, new Set())
    this.listeners.get(eventType)!.add(handler)
  }

  private scheduleReconnect(url: string, apiKey: string) {
    this.reconnectTimer = setTimeout(() => this.connect(url, apiKey), 3000)
  }

  disconnect() {
    this.ws?.close()
    this.ws = null
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
  }
}

export interface PlatformEvent {
  type: string
  orgId: string
  data: Record<string, unknown>
  timestamp: string
}
```

### 5.5 Cross-Tab Sync via Zustand + Storage Events

The simplest approach that the user specifically mentioned liking:

```ts
// packages/chat/src/store/chat-store.ts (updated)
import { create } from 'zustand'
import { persist, subscribeWithSelector } from 'zustand/middleware'

export const useChatStore = create<ChatStoreState>()(
  subscribeWithSelector(  // ← NEW: enables selected subscriptions
    persist(
      (set) => ({
        // ... existing state & actions
      }),
      {
        name: 'agent-coordinator-chat',
        version: 1,
        partialize: (state) => {
          const { isRunning: _isRunning, ...persisted } = state
          return persisted
        },
      },
    ),
  ),
)

// Cross-tab sync via storage events
export function initCrossTabSync() {
  window.addEventListener('storage', (e) => {
    if (e.key !== 'agent-coordinator-chat') return
    if (!e.newValue) return
    try {
      const parsed = JSON.parse(e.newValue)
      const { state } = parsed
      if (!state) return
      // Merge incoming messages (avoid overwriting inflight)
      const current = useChatStore.getState()
      if (state.messages && state.messages.length > current.messages.length) {
        useChatStore.getState().setMessages(state.messages)
      }
    } catch {
      // ignore parse errors
    }
  })
}

// Also sync platform events into the store:
const eventsClient = new EventsClient()
eventsClient.on('run.status_changed', (event) => {
  // Update runs in the store → triggers UI re-render
  useRunsStore.getState().updateRun(event.data as RunRow)
})

eventsClient.on('session.created', (event) => {
  useSessionsStore.getState().addSession(event.data as SessionRow)
})
```

Call `initCrossTabSync()` once in the app entry point (`page/index.tsx` or `layout.tsx`).

### 5.6 Phase 3 Files Summary

| File | Purpose |
|---|---|
| `src/do/org-events-do.ts` | New DO for per-org event broadcast |
| `src/schemas/platform-event.ts` | Zod schema for platform events |
| `src/lib/push-org-event.ts` | Helper to push events from any handler |
| `packages/sdk/src/events.ts` | Client-side WS + reconnect |
| `packages/chat/src/lib/cross-tab-sync.ts` | Storage event listener |
| `packages/chat/src/store/runs-store.ts` | Separate zustand store for runs (or extend chat-store) |

---

## 6. PHASE 4: WIRE PLATFORM PAGES TO REAL APIs

Once Phases 1-3 are done, wire the 8 demo pages to live APIs:

| Page | Current | Target | Backend API | Generated Client |
|---|---|---|---|---|
| Runs (`/runs`) | `DEMO_RUNS` | `client.listRuns()` | `GET /api/runs` | `openapi-fetch` |
| Run detail (`/runs/[id]`) | `findRun(id)` | `client.getRun(id)` | `GET /api/runs/:id` | `openapi-fetch` |
| Start (`/start`) | `DEMO_REPOS` + `DEMO_RUNS` | `client.listRepos()` + `client.listRuns()` | `GET /api/me/github/repos` + `GET /api/runs` | `openapi-fetch` |
| Secrets (`/settings/secrets`) | `DEMO_SECRETS` | `client.listSecrets()` | `GET /api/secrets` | `openapi-fetch` |
| API Keys (`/settings/api-keys`) | `DEMO_API_KEYS` | `client.auth.apiKeys.list()` | `GET /api/auth/api-key/list` | Better Auth (manual) |
| Audit (`/audit`) | `DEMO_AUDIT` | `client.listAuditEvents()` | `GET /api/audit` | `openapi-fetch` |
| Models (`/settings/models`) | `DEMO_PROVIDER_KEYS` | Deferred (no backend) | — | — |
| Usage (`/settings/usage`) | `DEMO_USAGE` | Deferred (no backend) | — | — |

Each page follows the same simple pattern:
```tsx
// Before (static):
const runs = DEMO_RUNS

// After (live):
const [runs, setRuns] = useState<RunRow[]>([])
useEffect(() => {
  client.listRuns().then(setRuns).catch(handleError)
}, [])
```

Or with zustand store + WS events:
```tsx
const runs = useRunsStore((s) => s.runs)
useEffect(() => {
  client.listRuns().then((r) => useRunsStore.getState().setRuns(r))
  // Events client keeps it updated:
  eventsClient.on('run.status_changed', handleUpdate)
  return () => eventsClient.off('run.status_changed', handleUpdate)
}, [])
```

---

## 7. PHASE 5: FUTURE (USAGE TABLES, LITELLM GATEWAY)

### Deferred Items

| Feature | Blocked By | Notes |
|---|---|---|
| Usage & billing aggregation | Postgres aggregation query design | Run costs are already stored (`modelSpendUsd`, `sandboxProvider`, `runtimeMs` in `agent_runs` table). Need aggregation logic. |
| LiteLLM gateway | Separate service or DO | Not a control-plane feature. Would be a proxy between sandbox and LLM providers. |
| Model/provider key management | LiteLLM gateway design | Today provider keys are stored as secrets and injected to sandbox. A UI for managing them could be added as a simple CRUD page. |
| Organization members / teams | Better Auth organization plugin | Already available via Better Auth API endpoints. Could wire a members page. |

---

## 8. APPENDIX: TOOLING DETAILS

### Package Installation Summary

| Package | Where | Phase | Purpose |
|---|---|---|---|
| `@hono/zod-openapi` | root (server) | 1 | OpenAPI integration for Hono routes |
| `@hono/zod-validator` | root (server) | 1 | Zod validation middleware |
| `@asteasolutions/zod-to-openapi` | root (server, dev) | 1 | Generate OAS spec from Zod schemas |
| `tsx` | root (dev) | 0 | Run TS build scripts |
| `openapi-typescript` | root (dev) | 2 | Generate TS types from OpenAPI spec |
| `openapi-fetch` | `packages/sdk` (v2) | 2 | Minimal typed fetch client |
| `@hey-api/openapi-ts` | root (dev, optional) | 2 | Alternative codegen with Zod schema output |

### Route Migration Order (Recommended)

| Step | Routes | Effort | Value |
|---|---|---|---|
| 1 | `/api/sessions` POST, GET, GET/:id, PATCH/:id, DELETE/:id | Medium | High — core chat |
| 2 | `/api/runs` GET, GET/:id, POST/:id/approval | Low | High — runs page wiring |
| 3 | `/api/secrets` GET, PUT/:key, DELETE/:key | Low | Medium — secrets page |
| 4 | `/api/environments` (all 9 endpoints) | Medium | Medium |
| 5 | `/api/me/github/*` | Low | Medium |
| 6 | `/api/audit` | Low | Low |
| 7 | DO-forwarded (messages, start, stop, files) | Medium | Low (not needed for pages) |
| 8 | WS endpoint `/api/sessions/:id/ws` | Skipped | Not applicable to OpenAPI |

### Total New Files

```
src/schemas/
├── index.ts
├── session.ts
├── message.ts
├── run.ts
├── secret.ts
├── environment.ts
├── environment-secret-status.ts
├── user.ts
├── platform-event.ts
└── common.ts

src/do/
└── org-events-do.ts

src/lib/
└── push-org-event.ts

src/routes/
├── index.ts       ← new OpenAPIHono app + doc registration
├── sessions.ts
├── runs.ts
├── secrets.ts
├── environments.ts
└── user.ts

scripts/
└── generate-openapi.ts

packages/sdk/src/
├── events.ts       ← WS events client
└── v2/             ← or new package
    ├── client.ts
    └── schema.d.ts  ← generated

packages/chat/src/
└── lib/
    └── cross-tab-sync.ts
```

---

## 9. APPENDIX: DEPENDENCY GRAPH

```
Phase 0: Install toolchain + create Zod schemas
  └── No dependencies

Phase 1: Convert routes to defineOpenAPIRoute
  ├── Depends on: Phase 0 (schemas exist)
  ├── Produces: OpenAPI spec at /openapi.json
  └── Independent: Routes can be migrated one domain at a time

Phase 2: Generate typed client
  ├── Depends on: Phase 1 (OpenAPI spec exists)
  ├── Produces: packages/sdk/src/client/schema.d.ts
  └── Coexists with: v1 SDK for WS streaming

Phase 3: Platform events WS + cross-tab sync
  ├── Depends on: Phase 0 (DO infrastructure, schemas)
  ├── Independent of: Phase 1-2 (can be done in parallel)
  └── Produces: OrgEventsDO + EventsClient + cross-tab sync

Phase 4: Wire platform pages
  ├── Depends on: Phase 2 (typed client) AND Phase 3 (events)
  └── Each page is independent

Phase 5: Deferred
  └── No dependencies on earlier phases (new features)
```

### Parallel Execution Opportunities

| Wave | Tasks |
|---|---|
| **Wave 1** (parallel) | Zod schemas + DO forwarding routes + OrgEventsDO |
| **Wave 2** (parallel) | Route migration + EventsClient + cross-tab sync |
| **Wave 3** (parallel) | Client generation + page wiring |
| **Wave 4** | Wire remaining pages + deprecate v1 SDK |

---

## EXECUTION SUMMARY

| # | What | Effort | Delivers | Can Parallelize? |
|---|---|---|---|---|
| 0 | Schema toolchain + Zod schemas | 2-3 days | Foundation for everything | — |
| 1 | Route migration (sessions, runs, secrets) | 3-5 days | Auto-generated OpenAPI | Yes, per-route-group |
| 2 | Typed client generation (SDK v2) | 1-2 days | Replaces _call<T>() for REST | Yes, independent of Ph1 |
| 3 | OrgEventsDO + WS client | 3-5 days | Platform-wide real-time events | Yes, independent of Ph1-2 |
| 3b | Cross-tab sync | 0.5 days | Storage event listener | Yes, independent |
| 4 | Wire platform pages (4-6 pages) | 3-5 days | Runs, Secreets, Audit go live | Yes, per-page |
| **Total** | | **~13-20 days** | Full modernization | — |

---

## 10. GAP ANALYSIS — ISSUES FOUND DURING REVIEW

This section documents critical issues, blocking problems, and recommended corrections found during deep-dive review of the plan.

### 🔴 CRITICAL ISSUES (Must fix before starting)

#### 10.1 Void Migration Conflict — TWO parallel migrations compete

**Finding**: The Void migration (`/.sisyphus/plans/void-migration-plan.md`) has **NOT started** for the control plane. There is no `routes/` directory, no `void.json`, no `defineEnv()`, no `voidPlugin()` in the root vite config. Only `packages/chat` is on Void.

**Problem**: The plan proposes adding `@hono/zod-openapi` (a new architectural layer) while the eventual target is Void file-routing with `defineHandler()` — which uses plain Hono `Context`, not OpenAPIHono. This creates a **competing migration vector**: Hono → OpenAPIHono → Void, when the direct path is Hono → Void.

**Correction**: Choose ONE path:
- **Option A**: Run `void init --agents` at root first (Phase 0), then use Void's typed handler pattern to generate OpenAPI from `defineHandler` return types. This avoids the intermediate OpenAPIHono migration.
- **Option B**: If `@hono/zod-openapi` is preferred for immediate value, accept that the Void migration will involve another rewrite of route definitions. Document the expected churn.

**Recommendation**: Option A is cleaner but requires Void to support OpenAPI generation. Option B gives faster results. The current plan doesn't acknowledge the tension.

#### 10.2 DO-Forwarded Routes — Opaque to OpenAPI Schema Introspection

**Finding**: 9+ routes (`/api/sessions/:id/messages`, `/files`, `/start`, `/stop`, etc.) use `resolveSessionAndDo()` + `doStub.fetch()` which returns a raw `Response` from the Durable Object. OpenAPIHono cannot inspect the DO's response shape.

**Problem**: The auto-generated OpenAPI spec will be **missing request bodies, response schemas, and error shapes** for all DO-forwarded routes. The DO's `handleHttpRequest()` does `new Response(JSON.stringify(...))` with no Zod validation — schemas would need to be duplicated in the Worker route handler solely for OpenAPI generation.

**Correction**: The plan needs a "DO route schema stub" pattern:
```typescript
// /api/sessions/:id/messages — schema defines shape, handler forwards to DO
export const listMessagesRoute = defineOpenAPIRoute({
  route: createRoute({
    method: 'get',
    path: '/api/sessions/{id}/messages',
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: { content: { 'application/json': { schema: z.array(MessageRowSchema) } }, description: 'Messages' },
      // DO returns 404 from inside — schema won't match unless we proxy it
    },
  }),
  handler: async (c) => {
    const { id } = c.req.valid('param')
    const resolved = await resolveSessionAndDo(c, id, 'sessions:read')
    if (resolved.response) return resolved.response
    const url = new URL('http://do/messages')
    const resp = await resolved.doStub.fetch(withCorrelationHeaders(new Request(url, c.req.raw), /* ... */))
    // DO response types are not validated by Zod — schema is a best-effort reference
    return resp  // raw Response bypasses OpenAPI type safety
  },
})
```

**Add to plan**: Each DO-forwarded route needs a note: "OpenAPI response schema is a best-effort reference — actual DO response may differ."

#### 10.3 WS Upgrade Route — Cannot Use OpenAPIHono Middleware

**Finding**: `GET /api/sessions/:id/ws` has ~100 lines of inline authentication (lines 918-1086 of `src/index.ts`) because the standard Hono middleware path conflicts with WebSocket upgrades. It handles 3 auth methods: `x-api-key`, `Authorization: Bearer`, and cookie — plus `?key=` query param for browser WebSocket connections that can't set custom headers.

**Problem**: OpenAPIHono has no WebSocket support. This route must stay on raw Hono. The existing OpenAPI spec (`src/openapi.ts`) doesn't document it. The plan doesn't mention this special case.

**Correction**: The plan must explicitly:
1. Keep `GET /api/sessions/:id/ws` on raw Hono (not migrated to OpenAPIHono)
2. Keep `GET /api/events/ws` (new platform events route) on raw Hono following the same inline auth pattern
3. Accept that WS endpoints will NOT appear in the auto-generated OpenAPI spec
4. Consider documenting WS message schemas in a separate `ws-types.ts` file (referenced in plan Phase 2's "WS Event Types" section)

---

### 🟡 HIGH-PRIORITY ISSUES (Should fix before or during Phase 0)

#### 10.4 Existing OpenAPI Spec Must Be Removed

**Finding**: `src/openapi.ts` (699 lines) is a hand-authored OpenAPI 3.1 document that describes ~50% of routes. It currently compiles but is **never served** (no `GET /openapi.json` route exists). The security scheme is named `apiKeyHeader`, NOT `apiKey`.

**Problem**: If `@hono/zod-openapi` is added, there will be TWO OpenAPI specs — one auto-generated (from route decorators) and one hand-authored. They will diverge immediately. The naming mismatch (`apiKeyHeader` vs `apiKey`) will cause `openapi-typescript` to generate different types.

**Correction**: The plan must state: "Delete `src/openapi.ts` when the first route is migrated to OpenAPIHono." Also: use `apiKeyHeader` as the security scheme name in `@hono/zod-openapi` routes to match existing documentation, or explicitly rename across the board.

#### 10.5 Three Env Representations — Must Sync

**Finding**: The environment type for the Worker exists in 3 places, all out of sync:
- `src/env.ts` — canonical `Env` type (missing `ALLOWED_ORIGINS`, has `CONTROL_PLANE_URL`)
- Inline `Bindings` in `src/index.ts` — different field optionality
- Generated `worker-configuration.d.ts` — only generated from wrangler.jsonc

**Problem**: Adding `ORG_EVENTS: DurableObjectNamespace` requires updating ALL THREE, plus `wrangler.jsonc` bindings + migrations. Missing any one causes type errors, runtime crashes, or deployment failures.

**Correction**: The plan should list exactly what changes to each file:
- `wrangler.jsonc`: Add to `durable_objects.bindings` + migrations array
- `src/env.ts`: Add `ORG_EVENTS: DurableObjectNamespace`
- `src/index.ts` inline `Bindings`: Add `ORG_EVENTS: DurableObjectNamespace`
- Run `npm run cf-typegen` to regenerate `worker-configuration.d.ts`

#### 10.6 Scope Taxonomy Missing `events:*`

**Finding**: `src/lib/require-scope.ts` defines `KNOWN_SCOPES` with `sessions:*`, `runs:*`, `secrets:*`, `audit:*`, `environments:*`, `keys:*`. There is NO `events:*` scope.

**Problem**: If the platform events WS (`GET /api/events/ws`) needs scoped access for api-key principals, there's no scope to check against. Either the route must accept all api-keys (unscoped), or a new `events:connect` scope must be added.

**Correction**: Add `"events:connect"` to `KNOWN_SCOPES` if scoped access is needed. Otherwise, note that the events WS is unscoped for api-key principals.

#### 10.7 `zod` Not a Root Dependency

**Finding**: Zod v4 is available in the project (root hoisted version 4.3.6, chat declared at ^4.4.3) but it's **not declared** as a root dependency. `@hono/zod-openapi` pulls Zod in as a transitive dependency.

**Problem**: If the root `package.json` doesn't declare `zod`, it's ambiguous which zod version is authoritative. The hand-written `src/schemas/*.ts` files would import from `zod` without it being a direct root dependency — OK at runtime but confusing for maintenance.

**Correction**: Add `zod: "^4.0.0"` to root `package.json` explicitly, and ensure the version satisfies `@hono/zod-openapi`'s peer dep (`zod: ^4.0.0`).

---

### 🟡 ARCHITECTURAL TENSION (Design decision needed)

#### 10.8 Hono Version Lock Requirement

**Finding**: Root package.json declares `hono: ^4.8.5`. @hono/zod-openapi needs `hono: >=4.10.0`. The lock file has hono @ 4.12.15 — current version satisfies. But `npm update` might not bump to 4.10+ if `^4.8.5` was resolved to 4.8.x initially.

**Risk**: Low — the lockfile already has 4.12.15. But if someone does `npm install` in a fresh environment with an empty lockfile, npm might resolve to 4.8.5 and break `@hono/zod-openapi` peer check.

**Fix**: Either bump `hono` to `^4.10.0` or add an `overrides` entry to ensure minimum version.

#### 10.9 `resolveSessionAndDo` Double-Auth for DO Routes

**Finding**: `resolveSessionAndDo` (line 797) calls `requireAuth` INTERNALLY. If OpenAPIHono middleware also runs `requireAuth`, the auth check executes **twice** — once in middleware, once in `resolveSessionAndDo`. The function returns a discriminated union `{ doStub, response } | { doStub: undefined, response }`.

**Problem**: The plan's middleware wrapper pattern (proposed in Phase 1.3) runs `requireAuth` in middleware. Then the handler calls `resolveSessionAndDo` which runs it again. This is wasteful but not broken (second run is a no-op since `c.get("userId")` is already set). However, the union return type means the handler must still handle the error case — the middleware doesn't prevent it.

**Fix**: Either:
- Remove `requireAuth` from `resolveSessionAndDo` and let the middleware handle auth for DO-forwarded routes (requires restructuring)
- Or skip the middleware wrapper for DO-forwarded routes and leave auth to `resolveSessionAndDo`
- Recommended: Do NOT add middleware wrapper for DO-forwarded routes — `resolveSessionAndDo` handles it

---

### 🟢 MINOR / TRACKING ISSUES

#### 10.10 Drizzle ↔ SDK Type Alignment is Good (One Gap)

The `agent_runs` schema and SDK `RunRow` type are well-aligned across all 15 fields. The only gap: Drizzle `timestamp` returns JS `Date` at runtime but SDK types it as `string`. JSON serialization bridges this, but the types are technically wrong.

**Fix**: Either change SDK `RunRow.createdAt`/`updatedAt` to `Date | string`, or add a serialization step in the handler.

#### 10.11 Phase 4 Page Wiring — Repos Already Wired

The plan Phase 4 section says the repos page uses `DEMO_REPOS`. But `packages/chat/pages/repos.tsx` **already** fetches from the live API via `listRepos()` and `createRepo()` from `control-plane.ts`. The plan should not double-list this page.

**Correction**: Remove "Start page repos list" from Phase 4 wiring — it's already live. Add a note that "Start page" still uses DEMO data for recent runs and suggested tasks sections.

#### 10.12 Phase 4 Page Wiring — SignIn and Account Also Already Live

The plan lists signin and account pages as needing wiring in Phase 4, but `control-plane.ts` already handles these with live API calls. These pages are functional already.

**Correction**: Move signin/account pages out of Phase 4. They're done.

---

### GAP SUMMARY

| # | Severity | Issue | Fix Required |
|---|----------|-------|-------------|
| 10.1 | 🔴 CRITICAL | Void migration conflict — two competing migration vectors | Choose OpenAPIHono OR Void, not both simultaneously |
| 10.2 | 🔴 CRITICAL | DO-forwarded routes are opaque to OpenAPI schema introspection | Add "best-effort schema stub" pattern |
| 10.3 | 🔴 CRITICAL | WS upgrade route cannot use OpenAPIHono middleware | Keep on raw Hono; document exception |
| 10.4 | 🟡 HIGH | Existing 699-line OpenAPI spec will conflict | Delete `src/openapi.ts` at migration start |
| 10.5 | 🟡 HIGH | Three Env type representations must all sync | List exact changes per file |
| 10.6 | 🟡 HIGH | Scope taxonomy missing `events:*` | Add or document exemption |
| 10.7 | 🟡 HIGH | Zod not declared as root dependency | Add `zod` to root `package.json` |
| 10.8 | 🟡 MEDIUM | Hono version lock may need bump | Verify lockfile or bump to ^4.10.0 |
| 10.9 | 🟡 MEDIUM | `resolveSessionAndDo` double-auth for DO routes | Don't use auth middleware on DO-forwarded routes |
| 10.10 | 🟢 LOW | Drizzle timestamp vs SDK string type gap | Type change or serialization step |
| 10.11 | 🟢 LOW | Repos page already live (not demo) | Remove from Phase 4 wiring list |
| 10.12 | 🟢 LOW | Signin/account pages already live | Remove from Phase 4 wiring list |
