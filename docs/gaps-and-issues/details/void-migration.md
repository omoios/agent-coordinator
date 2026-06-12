# Void Migration Status — Phases 2–7 with Route Priorities

> **⛔ ARCHIVED 2026-06-12 — Void CP migration abandoned (WS6).** The control-plane entry-switch is blocked by Void's custom-DO re-export limitation; `src/index.ts` stays the entry and `routes/*` use additive-mount. The route inventory below remains a useful reference for `src/index.ts` route composition, but the migration itself will not proceed. See `docs/MASTER-FIX-PLAN.md` WS6.

**Parent**: [2026 void-migration (barely started)](../gaps-and-issues.md#2026-void-migration)

**Last updated**: 2026-06-04
**Current phase**: Phase 0 ✅, Phase 2 started (7/48 routes — ~14%)

---

## Summary

The Void framework migration has **Phase 0** (workflow integration) complete and **7 of ~48 routes** migrated to the `routes/` directory — but all 7 are re-imported into the old Hono app (`src/index.ts`, 2750 lines) rather than served natively by Void's file-routing entry point.

**The remaining ~41 endpoints** span sessions (14), secrets (3), environments (9), user/identity (7), and misc/infra (11). Phases 2–7 of the 834-line migration plan at `.sisyphus/plans/void-migration-plan.md` are unstarted.

---

## What "Migrated" Actually Means (and Why It's Still Incomplete)

The 7 routes in `routes/` use `defineHandler` from `void/handler` (correct), but they are **NOT auto-discovered** by Void's file router. Instead they are manually imported and cast:

```typescript
// src/index.ts lines 1056–1058
type AppHandler = Handler<{ Bindings: Bindings; Variables: Variables }>;
app.get("/api/runs", runsList as unknown as AppHandler);
```

This means:
- `routes/` is effectively dead code from Void's perspective
- The `as unknown as AppHandler` cast suppresses type checking
- Void can't provide its dev server / hot-reload benefits
- The `"void"` module (full) can't be the entry point because it pulls Vite/Node modules

**True migration** requires switching `wrangler.jsonc` `main` from `src/index.ts` to Void's entry — that happens only when all routes are migrated.

---

## Phase 2: Control Plane Routes (Week 2–4 of plan)

**Goal**: Move all 41 remaining REST endpoints from `src/index.ts` to `routes/`.

### Route Groups by Dependency Order

Routes must be migrated in functional groups, not all at once. The ordering below ensures each group validates the scaffold before the next, more complex group touches it.

#### Group A — Trivial scaffolding (est. 15 min)

Validates the Void route scaffold works. No auth, no DB, no DO forwarding.

| Priority | Route | `src/index.ts` lines | New file | Notes |
|----------|-------|----------------------|----------|-------|
| **A1** | `GET /openapi.json` | 150–154 | `routes/openapi.json.ts` | Pure function call, no auth |
| **A2** | `GET /docs` | 157 | `routes/docs.ts` | Static HTML, no auth |

#### Group B — Low complexity, read-only (est. 2–4 hours)

These use `requireAuth` (already a shared helper) but don't forward to DOs. Establishes the auth middleware pattern for all subsequent groups.

| Priority | Route | `src/index.ts` lines | New file | Notes |
|----------|-------|----------------------|----------|-------|
| **B1** | `ALL /api/auth/*` | 196–211 | `routes/api/auth/[...catch].ts` | Better Auth pass-through — simplest auth handler |
| **B2** | `GET /api/me` | 216–223 | `routes/api/me/index.ts` | Auth + JSON — establishes `/api/me` directory |
| **B3** | `GET /api/me/github` | 483–522 | `routes/api/me/github/index.ts` | OAuth check + installation listing |
| **B4** | `GET /api/me/github/installations` | 529–535 | `routes/api/me/github/installations.ts` | Simple DB query |
| **B5** | `GET /api/me/github/token` | 539–548 | `routes/api/me/github/token.ts` | Token display, human-only gate |
| **B6** | `GET /accept-invitation/:id` | 2237–2431 | `routes/accept-invitation/[id].ts` | HTML page — read-only |

#### Group C — Medium complexity, D1 queries (est. 1–2 days)

These use `getPgDb` or `withPgDb` for Postgres queries. Establishes the DB access pattern for all subsequent groups.

| Priority | Route | `src/index.ts` lines | New file | Notes |
|----------|-------|----------------------|----------|-------|
| **C1** | `GET /api/sessions` | 1034–1044 | `routes/api/sessions/index.ts` | `sessionRepo.listByOrg()` — simplest session pattern |
| **C2** | `GET /api/sessions/:id` | 1357–1368 | `routes/api/sessions/[id].ts` | `sessionRepo.getById()` — param pattern |
| **C3** | `GET /api/audit` | 1455–1483 | `routes/api/audit/index.ts` | Owner-only, Drizzle query |
| **C4** | `GET /api/secrets` | 1485–1540 | `routes/api/secrets/index.ts` | Secret-repo `list()` with optional repo/scope params |
| **C5** | `GET /api/usage` | 1066–1153 | `routes/api/usage/index.ts` | ~90 lines: by-repo/by-key rollups |
| **C6** | `GET /api/environments` | 1814–1835 | `routes/api/environments/index.ts` | WithPgDb + env-repo list |
| **C7** | `GET /api/environments/:id` | 1894–1908 | `routes/api/environments/[id].ts` | Single get |
| **C8** | `GET /api/environments/:id/runs` | 2159–2173 | `routes/api/environments/[id]/runs/index.ts` | List runs |
| **C9** | `GET /api/environments/:id/runs/:runId` | 2175–2194 | `routes/api/environments/[id]/runs/[runId].ts` | Single run + events |

#### Group D — Write operations, moderate complexity (est. 2–3 days)

These modify state. Establishes the write + audit + org-event pattern.

| Priority | Route | `src/index.ts` lines | New file | Notes |
|----------|-------|----------------------|----------|-------|
| **D1** | `PATCH /api/sessions/:id` | 1370–1399 | `routes/api/sessions/[id].patch.ts` | Update session title/status |
| **D2** | `DELETE /api/sessions/:id` | 1401–1453 | `routes/api/sessions/[id].delete.ts` | DO flush + audit + org event |
| **D3** | `POST /api/environments` | 1837–1892 | `routes/api/environments/` (POST handler) | Audit + org event + conflict detection |
| **D4** | `PUT /api/environments/:id` | 1910–1961 | `routes/api/environments/[id].put.ts` | Update + audit |
| **D5** | `DELETE /api/environments/:id` | 1963–1989 | `routes/api/environments/[id].delete.ts` | Delete + audit |
| **D6** | `GET /api/environments/:id/secret-status` | 1995–2040 | `routes/api/environments/[id]/secret-status.ts` | Cross-repo secret reconciliation |

#### Group E — DO forwarding (est. 2–3 days)

These call `resolveSessionAndDo()` to forward requests to the SessionDO. The forwarding logic stays the same — only the route registration changes from `app.get(...)` to `export const GET`.

| Priority | Route | `src/index.ts` lines | New file | Notes |
|----------|-------|----------------------|----------|-------|
| **E1** | `GET /api/sessions/:id/messages` | 653–660 | `routes/api/sessions/[id]/messages/index.ts` | DO forward + correlation headers |
| **E2** | `GET /api/sessions/:id/messages/:messageId` | 662–670 | `routes/api/sessions/[id]/messages/[messageId].ts` | Single message |
| **E3** | `GET /api/sessions/:id/messages/:messageId/events` | 672–680 | `routes/api/sessions/[id]/messages/[messageId]/events.ts` | Message events |
| **E4** | `POST /api/sessions/:id/messages` | 711–718 | `routes/api/sessions/[id]/messages/` (POST handler) | Create message |
| **E5** | `POST /api/sessions/:id/ws` | 646–651 | `routes/api/sessions/[id]/ws-index.ts` | WS upgrade trigger |
| **E6** | `POST /api/sessions/:id/stop` | 682–691 | `routes/api/sessions/[id]/stop.ts` | DO forward + `requireCapability` |
| **E7** | `POST /api/sessions/:id/start` | 693–700 | `routes/api/sessions/[id]/start.ts` | DO forward |
| **E8** | `POST /api/sessions/:id/smoke-test` | 702–709 | `routes/api/sessions/[id]/smoke-test.ts` | DO forward |
| **E9** | `POST /api/sessions/:id/files` | 724–731 | `routes/api/sessions/[id]/files.ts` | DO forward |

#### Group F — High complexity, written on src/index.ts (est. 1 week)

These are the longest, most complex handlers. They require careful extraction because they mix multiple concerns (auth, DB, DO, audit, org events).

| Priority | Route | `src/index.ts` lines | New file | Notes |
|----------|-------|----------------------|----------|-------|
| **F1** | `POST /api/sessions` | 1155–1355 | `routes/api/sessions/` (POST handler) | **200 lines**: entitlement, API key policy, DO init, audit, org event. Largest single handler |
| **F2** | `POST /api/me/api-key` | 230–433 | `routes/api/me/api-key.ts` | **~200 lines**: scope resolution, policy persistence, rollback, audit |
| **F3** | `PUT /api/secrets/:key` | 1542–1699 | `routes/api/secrets/[key].ts` | **~160 lines**: repo/scope validation, audit, org event |
| **F4** | `DELETE /api/secrets/:key` | 1701–1809 | (PUT/DELETE share `[key].ts`) | **~110 lines** |
| **F5** | `POST /api/environments/:id/validate` | 2045–2157 | `routes/api/environments/[id]/validate.ts` | **~110 lines**: Modal dispatch, HMAC token, secret resolution |
| **F6** | `POST /api/me/github/repos` | 569–598 | `routes/api/me/github/repos.ts` (POST) | GitHub API call |

#### Group G — WebSocket upgrade routes (est. 2–3 days)

**Most complex**: WS upgrade conflicts with standard middleware. Each handler carries ~130 lines of inline auth (API key → Bearer → cookie → org resolution).

| Priority | Route | `src/index.ts` lines | New file | Notes |
|----------|-------|----------------------|----------|-------|
| **G1** | `GET /api/sessions/:id/ws` | 862–1032 | `routes/api/sessions/[id]/ws.ts` | **170 lines**: inline auth + RBAC + DO forward |
| **G2** | `GET /api/events/ws` | 741–860 | `routes/api/events/ws.ts` | **~120 lines**: inline auth, duplicate of session WS auth |

**Pre-requisite**: Extract WS auth into a shared helper (`src/lib/ws-auth.ts`). Without this, the two WS routes each carry a near-identical copy of 130 lines of auth logic.

#### Group H — GitHub + Internal endpoints (est. 1–2 days)

Self-contained, complex endpoints that operate independently.

| Priority | Route | `src/index.ts` lines | New file | Notes |
|----------|-------|----------------------|----------|-------|
| **H1** | `GET /api/github/setup` | 2438–2568 | `routes/api/github/setup.ts` | **~130 lines**: installation binding, relink guard, repo materialization, redirect |
| **H2** | `POST /api/webhooks/github` | 2572–2613 | `routes/api/webhooks/github.ts` | GitHub HMAC + event dispatch |
| **H3** | `POST /internal/environment-validation-callback` | 2199–2235 | `routes/internal/environment-validation-callback.ts` | Modal HMAC callback |
| **H4** | `POST /api/inject-test-session` | 2619–2735 | `routes/api/inject-test-session.ts` | Dev-only, 502.html gated |

---

### Phase 2 Target Directory Structure

```
routes/
├── middleware/
│   ├── 01.cors.ts                ← CORS (from app.use)
│   ├── 02.correlation.ts         ← Tracing + logging middleware
│   └── 03.auth.ts                ← requireAuth middleware
├── openapi.json.ts               ← GET /openapi.json
├── docs.ts                       ← GET /docs
├── api/
│   ├── auth/
│   │   └── [...catch].ts         ← ALL /api/auth/*
│   ├── config.ts                 ← ✅ Already migrated
│   ├── me/
│   │   ├── index.ts              ← GET /api/me
│   │   ├── api-key.ts            ← POST /api/me/api-key
│   │   └── github/
│   │       ├── index.ts          ← GET /api/me/github
│   │       ├── installations.ts  ← GET /api/me/github/installations
│   │       ├── token.ts          ← GET /api/me/github/token
│   │       └── repos.ts          ← GET, POST /api/me/github/repos
│   ├── sessions/
│   │   ├── index.ts              ← GET, POST /api/sessions
│   │   ├── [id].ts               ← GET, PATCH, DELETE /api/sessions/:id
│   │   └── [id]/
│   │       ├── ws.ts             ← GET (WS) /api/sessions/:id/ws
│   │       ├── ws-index.ts       ← POST /api/sessions/:id/ws
│   │       ├── messages/
│   │       │   ├── index.ts      ← GET, POST /api/sessions/:id/messages
│   │       │   ├── [messageId].ts ← GET /api/sessions/:id/messages/:messageId
│   │       │   └── [messageId]/
│   │       │       └── events.ts ← GET /api/sessions/:id/messages/:messageId/events
│   │       ├── stop.ts           ← POST /api/sessions/:id/stop
│   │       ├── start.ts          ← POST /api/sessions/:id/start
│   │       ├── smoke-test.ts     ← POST /api/sessions/:id/smoke-test
│   │       └── files.ts          ← POST /api/sessions/:id/files
│   ├── secrets/
│   │   ├── index.ts              ← GET /api/secrets
│   │   └── [key].ts              ← PUT, DELETE /api/secrets/:key
│   ├── environments/
│   │   ├── index.ts              ← GET, POST /api/environments
│   │   ├── [id].ts               ← GET, PUT, DELETE /api/environments/:id
│   │   └── [id]/
│   │       ├── secret-status.ts  ← GET /api/environments/:id/secret-status
│   │       ├── validate.ts       ← POST /api/environments/:id/validate
│   │       └── runs/
│   │           ├── index.ts      ← GET /api/environments/:id/runs
│   │           └── [runId].ts    ← GET /api/environments/:id/runs/:runId
│   ├── audit/
│   │   └── index.ts              ← GET /api/audit
│   ├── usage/
│   │   └── index.ts              ← GET /api/usage
│   ├── events/
│   │   └── ws.ts                 ← GET (WS) /api/events/ws
│   ├── github/
│   │   └── setup.ts              ← GET /api/github/setup
│   └── webhooks/
│       └── github.ts             ← POST /api/webhooks/github
├── internal/
│   └── environment-validation-callback.ts  ← POST /internal/...
├── accept-invitation/
│   └── [id].ts                   ← GET /accept-invitation/:id
└── inject-test-session.ts        ← POST /api/inject-test-session (dev-only)
```

---

## Phase 3: D1 + Schema Migration (Week 4–5 of plan)

**Goal**: Move D1 access from `c.env.DB.prepare()` to `void/db` + Drizzle.

### What needs to happen

| Step | Action | Files touched | Risk |
|------|--------|---------------|------|
| **3.1** | Move schema to Void convention | `db/schema.ts` (new root-level), `src/db/schema.ts` (re-export) | Low — additive |
| **3.2** | Migrate raw D1 access to `void/db` | All route handlers using `c.env.DB` | Medium — affects all D1 queries |
| **3.3** | Set up Void DB migrations | `void.json` config, `void db generate/push` | Low — additive alongside existing Drizzle |
| **3.4** | Re-export auth schema | `db/schema.ts` → `export * from '../src/db/auth-schema'` | Low — generated file never hand-edited |

### Current D1 access patterns that need migration

The `void/db` pattern (`import { db } from 'void/db'`) replaces:
- Raw `c.env.DB.prepare()` calls (in the SessionDO test/infrastructure code)
- D1-backed session_index queries (in `resolveSessionAndDo` and session routes)

**Note**: Postgres access (`getPgDb`, `withPgDb`) is **not** part of Phase 3. Void doesn't manage Postgres — that stays on `c.env.HYPERDRIVE` for the foreseeable future. Phase 3 only moves the D1-bound schema and queries.

### Dependencies
- Can run in **parallel** with Phase 2 route groups E–H (different concerns)
- Must complete **before** Phase 4 (SessionDO surface needs clean D1 access)

---

## Phase 4: SessionDO Surface Migration (Week 5–7 of plan)

**Goal**: Extract the SessionDO's HTTP-handling surface into `src/do/session-http.ts` so Void routes call extracted functions instead of forwarding through the DO.

### Why Phase 4 Exists

Currently, routes like `GET /api/sessions/:id/messages` forward to the DO:

```typescript
// Current pattern (line 653–660)
app.get("/api/sessions/:id/messages", async (c) => {
  const resolved = await resolveSessionAndDo(c, sessionId, "sessions:read");
  const url = new URL("http://do/messages");
  const forwardReq = new Request(url, c.req.raw);
  return resolved.doStub.fetch(withCorrelationHeaders(forwardReq, sessionCorrelation(c)));
});
```

Phase 4 extracts the HTTP handler functions from `session-do.ts` into `src/do/session-http.ts` so route handlers call them directly instead of forwarding through the DO's HTTP surface.

### What stays vs what moves

| Concern | Stays in `session-do.ts` | Moves to `session-http.ts` |
|---------|--------------------------|-----------------------------|
| WebSocket hub | ✅ All WS lifecycle | — |
| Alarm/watchdog | ✅ All 4 triggers | — |
| FIFO message queue | ✅ Queue management | — |
| Sandbox spawn orchestration | ✅ Modal API calls | — |
| `GET /messages` | — | ✅ `handleListMessages(stub, c)` |
| `POST /messages` | — | ✅ `handleCreateMessage(stub, c)` |
| `GET /messages/:id` | — | ✅ |
| `GET /messages/:id/events` | — | ✅ |
| `POST /stop` | — | ✅ `handleStopExecution(stub, c)` |
| `POST /start` | — | ✅ |
| `POST /smoke-test` | — | ✅ |
| `POST /files` | — | ✅ |
| `POST /init` | — | ✅ (session DO init) |

### Steps

| Step | Action | Files | Risk |
|------|--------|-------|------|
| **4.1** | Extract HTTP handlers into `src/do/session-http.ts` | `src/do/session-http.ts` (new), `src/do/session-do.ts` (remove methods) | Medium — must preserve DO private state access |
| **4.2** | Create `src/do/session-types.ts` for shared types | `src/do/session-types.ts` (new) | Low — extract types used by both surfaces |
| **4.3** | Update route handlers to call session-http directly | All Phase 2E routes | Low — straightforward replacement |
| **4.4** | Keep raw DO binding in void.json | `void.json` `durable_objects` config | Low — registration only |

### Dependencies
- Phase 2E (DO-forwarding routes) must be **migrated first** so the extracted functions have an actual consumer
- Phase 3 (D1 schema) should be done first to avoid mixing schema migration with surface extraction

---

## Phase 5: Env/Types Migration (Week 7 of plan)

**Goal**: Replace `@cloudflare/workers-types` + `worker-configuration.d.ts` with Void's auto-generated types + `void/env`.

### What needs to happen

| Step | Action | Files touched | Risk |
|------|--------|---------------|------|
| **5.1** | Create `env.ts` with `defineEnv()` | `env.ts` (root level, Void convention) | Low — additive |
| **5.2** | Replace `c.env.*` with `env.*` in all route handlers | All `routes/` files | Medium — mechanical but tedious |
| **5.3** | Remove `worker-configuration.d.ts` | Delete `worker-configuration.d.ts` | Low — regenerated by `npm run cf-typegen` |
| **5.4** | Move bindings from `wrangler.jsonc` to `void.json` | `void.json` (new), `wrangler.jsonc` (remove) | Medium — must keep both in sync during transition |
| **5.5** | Remove `@cloudflare/workers-types` dependency | `package.json` | Low — final step after verification |

### Current env schema (from `src/env.ts`)

```typescript
// Must define in void/env format:
env.BETTER_AUTH_SECRET     // string().secret()
env.BETTER_AUTH_URL        // url()
env.GITHUB_CLIENT_ID       // string()
env.GITHUB_CLIENT_SECRET   // string().secret()
env.GITHUB_APP_ID          // string()
env.GITHUB_APP_PRIVATE_KEY // string().secret()
env.CONTROL_PLANE_URL      // url().default('http://localhost:8787')
env.MODAL_API_URL          // url().default('https://api.modal.com')
env.MODAL_API_SECRET       // string().secret()
env.ENCRYPTION_KEY         // string().secret()
env.ALLOWED_ORIGINS        // string().default('http://localhost:5173')
env.HYPERDRIVE             // Postgres connection (Hyperdrive binding)
env.SESSION_DO             // DurableObjectNamespace binding
env.ORG_EVENTS             // DurableObjectNamespace binding
env.GITHUB_WEBHOOK_SECRET  // string().secret()
// ... plus all other vars from wrangler.jsonc and .dev.vars
```

### Dependencies
- Phases 2–4 must be **complete** — changing env access patterns across all routes at once is the most disruptive step
- Best done as the **final code change** before deploy decision

---

## Phase 6: Python Packages — No Change Needed (Week 7–8 of plan)

**Goal**: Update `CONTROL_PLANE_URL` env var if the control plane deploys to a new domain.

### What needs to happen

| Step | Action | Risk |
|------|--------|------|
| **6.1** | Update `CONTROL_PLANE_URL` in Modal secrets if deploying to new domain | Low — env var only |
| **6.2** | Verify sandbox bridge dials back to new URL | Low — network connectivity check |

**The Modal data plane** (`packages/modal-infra/` + `packages/sandbox-runtime/`) are Python packages with zero Cloudflare dependency. They communicate with the control plane over HTTP/WS. No code changes needed.

### Dependencies
- Phase 7 deploy decision determines the new URL

---

## Phase 7: Deploy Decision (Week 8 of plan)

**Goal**: Choose between Void-managed deploy and self-hosted deploy.

### Options

| Option | Command | Who manages infra | Benefit |
|--------|---------|-------------------|---------|
| **Void-managed** | `void deploy` | Void platform | Auto-provisioning, managed auth, AI proxy, metrics |
| **Self-hosted** | `vite build` → `wrangler deploy` | Your CF account | Full control, existing CI/CD, no platform dependency |

### Steps

| Step | Action | Risk |
|------|--------|------|
| **7.1** | Run `vite build` to verify Void build output | Low — standard build |
| **7.2** | Deploy with `wrangler deploy dist/worker.js` | Low — same wrangler config |
| **7.3** | Update wrangler.jsonc `main` to Void entry (or remove) | Medium — final switch-over |
| **7.4** | Optionally switch to `void deploy` for managed infra | Medium — platform dependency |

### Dependencies
- All Phases 2–5 must be **complete and verified**
- Phase 6 (new URL, if applicable)

---

## Execution Timeline

```
Week  | Phase   | Activity                            | Dependencies
──────┼─────────┼─────────────────────────────────────┼─────────────
  1   │ 2A–2B  | Routes: Groups A + B (scaffolding)   | None
  1–2  │ 2C     | Routes: Group C (D1 queries)         | Group A–B
  2–3  │ 2D     | Routes: Group D (write ops)          | Group C
  3–4  │ 2E     | Routes: Group E (DO forwarding)      | Group D
  4–5  │ 3      | D1 + schema migration                | Parallel with 2E–F
  4–5  │ 2F     | Routes: Group F (high complexity)    | Group E
  5–6  │ 2G     | Routes: Group G (WS upgrades)        | Group F + WS auth helper
  6    │ 2H     | Routes: Group H (GitHub + internal)  | Group G
  6–7  │ 4      | SessionDO surface extraction         | Phase 2 complete + Phase 3
  7    │ 5      | Env/types migration                  | Phases 2–4 complete
  7–8  │ 6      | Python packages (env var)            | Phase 7 deploy
  8    │ 7      | Deploy decision                      | All above done
```

**Total remaining effort: ~7–9 weeks**.

---

## Blocking Issues

### 1. Wrangler entry point still `src/index.ts`

`wrangler.jsonc` `main = "src/index.ts"`. Until Void becomes the primary entry, all migrated routes must be re-imported through `src/index.ts` with a type cast. True migration requires switching the entry point — which can't happen until all routes are migrated.

### 2. No Void middleware directory (`routes/middleware/`)

The plan calls for CORS, correlation tracing, and auth middleware to live in `routes/middleware/`, but this hasn't been started. Everything route migration depends on:
- `routes/middleware/01.cors.ts` — CORS
- `routes/middleware/02.correlation.ts` — Tracing + logging
- `routes/middleware/03.auth.ts` — requireAuth

### 3. WS upgrade auth must be extracted

Both WS routes (`GET /api/sessions/:id/ws`, `GET /api/events/ws`) contain ~130 lines of duplicated inline auth. Before migrating either, extract a shared helper:
- `src/lib/ws-auth.ts` — reusable WS upgrade authentication
- Accepts: API key (header or `?key=`), Bearer token, cookie session
- Returns: resolved `userId` + `organizationId` + `principalKind`
- Fails closed on transient API key verification errors (fixes [require-auth-fallthrough](./require-auth-fallthrough.md))

### 4. `c.executionCtx.waitUntil()` not available in Void

Three environment routes (`POST /create`, `PUT /update`, `DELETE`) use `c.executionCtx.waitUntil(...)` to keep detached audit inserts alive past the response. Void's `Context` may not expose this method directly — need to verify Void compatibility or use `ctx.waitUntil` if exposed.

### 5. `withPgDb` vs `getPgDb` inconsistency

Routes mix two Postgres patterns:
- `withPgDb(conn, (pg) => ...)` — pooled connection (environments, runs)
- `getPgDb(c.env.HYPERDRIVE.connectionString)` — direct pool (sessions, secrets, audit, me)

The `getPgDb` pattern requires the `__PG_NO_POOL_CACHE__` hack for local dev. Consolidating to `withPgDb` would eliminate the hack but is a separate refactor, not required for Void migration.

---

## Effort Estimate

| Phase | Est. effort | Parallel? | Risk |
|-------|-------------|-----------|------|
| **2 — Routes** (all groups A–H) | **3–4 weeks** | Groups C–H parallelizable | Medium — WS auth extraction tricky |
| **3 — D1 + Schema** | **1 week** | Parallel with Phase 2E–F | Low — additive, D1 isolation |
| **4 — SessionDO surface** | **2 weeks** | No | Medium — must not break WS/alarm behavior |
| **5 — Env/Types** | **3–5 days** | Yes | Low — mechanical replacement |
| **6 — Python packages** | **0 days** (env var) | Yes | None — pure config |
| **7 — Deploy decision** | **1 day** | No | Low — dual deploy option |

**Total remaining: ~7–9 weeks** (original plan estimated 6–8 weeks total for all phases).

---

## Key Files

| What | Path | Lines |
|------|------|-------|
| Hono app (source of truth) | `src/index.ts` | 2750 |
| Migrated routes (7 files) | `routes/` | — |
| Void migration plan | `.sisyphus/plans/void-migration-plan.md` | 834 |
| SessionDO (surface to extract) | `src/do/session-do.ts` | 1647 |
| Shared auth types | `src/lib/route-auth.ts` | — |
| Auth resolver | `src/lib/resolve-context.ts` | — |
| DB schema (D1) | `src/db/schema.ts` | — |
| DB schema (Postgres) | `src/db/pg/schema.ts` | — |
| Auth schema (generated) | `src/db/auth-schema.ts` | — |
| Env types | `src/env.ts` | — |
| Worker config | `wrangler.jsonc` | `main = "src/index.ts"` |
| CORS middleware | `src/index.ts` lines 124–137 | — |
| Correlation middleware | `src/index.ts` lines 87–119 | — |
| WS session auth | `src/index.ts` lines 885–1032 | 148 lines |
| WS events auth | `src/index.ts` lines 760–860 | 100 lines |
| Session creation | `src/index.ts` lines 1155–1355 | 200 lines |
| API key minting | `src/index.ts` lines 230–433 | 203 lines |
| Environment validation | `src/index.ts` lines 2045–2157 | 112 lines |
| GitHub setup | `src/index.ts` lines 2438–2568 | 130 lines |
| Invitation handler | `src/index.ts` lines 2237–2431 | 194 lines |
| Test session injection | `src/index.ts` lines 2619–2735 | 116 lines |

---

## Ready to Proceed

The next step is to migrate **middleware first** (routes/middleware/01.cors.ts, 02.correlation.ts, 03.auth.ts), then **Group A** routes (`GET /openapi.json`, `GET /docs`). These are ~30 minutes of work each and validate that the Void route scaffold is functional.
