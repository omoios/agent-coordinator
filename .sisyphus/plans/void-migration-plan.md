# Void Migration Plan — Incremental Framework Transition (FADES)

> **⛔ ARCHIVED 2026-06-12 — Void migration for the control plane was ABANDONED (WS6).** Void's generated entry cannot re-export the custom Durable Object classes (`SessionDO`, `OrgEventsDO`) that `wrangler main` requires, so the entry stays `src/index.ts` and `routes/*` use the additive-mount pattern (`void/handler`). Kept here for history only; do not execute. Chat (`packages/chat`) remains on Void. See `docs/MASTER-FIX-PLAN.md` WS6 + `AGENTS.md` § Void framework.

**FADES**: This plan follows the **F**ramework **A**doption **D**ecomposition **E**xecution **S**equence — a structured approach to migrating an existing codebase to a new framework without disrupting ongoing work. Each phase is an isolated step with its own worktree, verification criteria, and rollback path.

## TL;DR
> **Summary**: Incrementally migrate the `agent-coordinator` project from raw Hono-on-Workers to the Void framework using a phased, worktree-based approach. Each phase is a self-contained migration of one architectural layer, verified independently, merged back to `main` via separate worktree agents. The migration is non-breaking at every intermediate step — you can stop after any phase.
> 
> **Key Insight**: Void handlers **are** Hono handlers under the hood (`defineHandler(c)` receives a standard `Context`). The Hono compatibility layer means your middleware, auth resolvers, streaming, and response patterns all transfer without rewriting.
>
> **Parallel Strategy**: Use `git worktree` isolation + DevFleet / tmux-worktree-orchestrator to run migration agents in parallel without affecting the main repo state.
>
> **Effort**: Large (6-8 weeks incremental)
> **Risk**: Low at every intermediate state — fully reversible per phase

## Why Void?

| Capability | Current (Hono + raw Workers) | Void |
|---|---|---|
| **Routing** | Manual `app.get(...)` in 1-file index.ts | File-based `routes/` dir — self-documenting |
| **D1 access** | `c.env.DB.prepare()` + manual Drizzle setup | `import { db } from 'void/db'` — auto-provisioned |
| **Env types** | `@cloudflare/workers-types` + hand-edited `worker-configuration.d.ts` | Auto-generated `.void/*.d.ts` + `void/env` schema |
| **Infrastructure** | Wrangler config by hand | Code-as-infrastructure — imports declare bindings |
| **Auth** | Better Auth wired manually | Built-in Better Auth (30+ providers) |
| **Queues** | Manual wrangler config + `env.QUEUE_*` | `queues/` dir + typed `defineQueue()` |
| **Cron** | Wrangler `triggers.crons` + unexported handler | `crons/` dir + `defineScheduled()` |
| **Deploy** | `wrangler deploy` | `void deploy` (managed) or `wrangler deploy` (self-host) |
| **Agent DX** | None | `void init --agents` + `void mcp` + 2 skills |

## Worktree + Parallel Agent Strategy

### What is a git worktree? (for someone who's never used one)

A **git worktree** is a second copy of your project on disk that shares the same git history. Think of it like having two independent workspaces for the same repo:

```
~/agent-coordinator/              ← Your normal working directory (on branch "main")
~/agent-coordinator-phase-2/      ← A worktree (on branch "void-migration/routes")
```

Both directories have **all your files** — but they're on **different branches**. You can edit files, run builds, install dependencies, and run tests in either directory without affecting the other.

**What makes this different from just cloning the repo twice?**
- Worktrees share the `.git/` directory (no duplicate history)
- They're **git-aware** — `git status`, `git log`, `git diff` all work inside them
- A branch can only be checked out in ONE worktree at a time (git prevents conflicts)
- Creating a worktree is instant — no `git clone` needed

### How git worktrees work (technical)

A git worktree is a **separate checkout directory** sharing the same repository:

```bash
# Current state:
~/agent-coordinator/          ← main branch, main checkout

# Create a worktree:
git worktree add ../agent-coordinator-void-routes void-migration/routes
# Creates:
# ../agent-coordinator-void-routes/   ← void-migration/routes branch, separate checkout
#   - Same git history, same objects
#   - Independent working tree, index, HEAD
#   - No risk of polluting main checkout
```

A `.git` file (not directory) in the worktree points back to the parent repo's `.git/worktrees/<name>`.

### Orchestration tools available

| Tool | When to use | How it works |
|---|---|---|
| **`git worktree add`** | Manual per-phase setup | Native git — zero deps |
| **`tmux-worktree-orchestrator.js`** | Multi-worker parallel execution | Spawns tmux panes + isolated worktrees + handoff files |
| **`orchestrate-worktrees.js plan.json --execute`** | Structured multi-mission plans | Reads a plan JSON, creates worktrees, dispatches agents, collects results |
| **DevFleet MCP** (`mcp__devfleet__*`) | AI-driven orchestration | `plan_project` → `dispatch_mission` per worktree → auto-merge on complete |
| **`/orchestrate` command** | Sequential multi-agent in current session | In-process agent chain with handoff documents |

### Worktree lifecycle walkthrough (concrete example)

Let me show you exactly how this plays out in practice:

**Step 1 — Create the worktree (one command):**
```bash
# From the main checkout:
git worktree add ../agent-coordinator-phase-2 void-migration/routes
# Creates directory ../agent-coordinator-phase-2/
# Creates branch 'void-migration/routes' on that branch
# The main checkout stays on 'main' — untouched
```

**Step 2 — Inside the worktree, the world is normal:**
```bash
cd ../agent-coordinator-phase-2
ls               # Same files as the main checkout
git status       # Shows status of THIS worktree only
npm run dev      # Runs the dev server from this branch
npm test         # Tests use this branch's code
# The main checkout is completely unaffected
```

**Step 3 — What you CAN'T do:**
```bash
# If 'main' is checked out in the main worktree:
git checkout main   # ERROR! 'main' is already checked out elsewhere
# Branch names must be unique across worktrees
```

**Step 4 — Merge work back to main:**
```bash
# From the main checkout:
git merge void-migration/routes    # Merge the changes
git worktree remove ../agent-coordinator-phase-2  # Delete the worktree
git branch -d void-migration/routes               # Delete the branch
```

**Step 5 — The `.git` file tells the story:**
Inside a worktree, `.git` is a **file** (not a directory) containing:
```
gitdir: /Users/kevinhill/Coding/Projects/agent-coordinator/.git/worktrees/phase-2
```
This is how git knows this is a worktree and which parent repo it belongs to.

**The key insight**: You can have 5+ worktrees simultaneously, each on a different branch, each with independent `node_modules`, builds, and test state. An agent working on worktree 3 has zero visibility into worktree 2's uncommitted changes. They're truly isolated.

### Recommended approach: DevFleet for migration

DevFleet (running on `localhost:18801/mcp`) is the best fit because:
1. Each phase becomes a `mission` with explicit dependencies
2. Each mission runs in its own `git worktree`
3. Auto-merge on completion (or leave branch for manual resolution on conflict)
4. `get_report()` gives structured output: `files_changed`, `what_done`, `errors_encountered`, `what_untested`

```json
{
  "project": "void-migration",
  "missions": [
    { "id": "M1", "title": "Workflow integration", "depends_on": [] },
    { "id": "M2", "title": "Agent/MCP config", "depends_on": [] },
    { "id": "M3", "title": "Routes: health + meta", "depends_on": ["M2"] },
    { "id": "M4", "title": "Routes: auth + sessions API", "depends_on": ["M2"] },
    // ...
  ]
}
```

### Seed paths for worktrees

When a worktree agent needs access to in-flight documents or scripts from the main checkout (not yet committed), use `seedPaths`:

```json
{
  "seedPaths": [
    ".sisyphus/plans/void-migration-plan.md",
    "packages/chat/src/"
  ]
}
```

The orchestrator overlays these paths into each worker worktree after `git worktree add`, keeping the branch isolated while exposing needed context.

---

## Architecture Map (Current State)

```
┌─────────────────────────────────────────────────────┐
│                   CONTROL PLANE                      │
│  ┌─────────────────────────────────────────────┐   │
│  │           src/index.ts (Hono app)            │   │
│  │  21 REST endpoints + WS upgrade + CORS       │   │
│  │  Middleware: auth, resolveContext             │   │
│  ├─────────────────────────────────────────────┤   │
│  │       src/do/session-do.ts (1647 lines)       │   │
│  │  SessionDO Durable Object                     │   │
│  │  - Private SQLite (7 tables)                  │   │
│  │  - WS hub (hibernation-safe)                  │   │
│  │  - Alarm watchdog (4 triggers)                │   │
│  │  - FIFO message queue                         │   │
│  │  - HMAC auth to Modal                         │   │
│  ├─────────────────────────────────────────────┤   │
│  │        src/db/ (D1 + Drizzle)                 │   │
│  │  - app-schema.ts (session_index, audit, etc)  │   │
│  │  - auth-schema.ts (generated by Better Auth)  │   │
│  │  - 7 Drizzle migration files                  │   │
│  ├─────────────────────────────────────────────┤   │
│  │        src/lib/ (Helpers)                     │   │
│  │  - mcp-config.ts (345 lines, portable)        │   │
│  │  - crypto.ts (AES-GCM + HKDF)                │   │
│  │  - secret-repo.ts (tenant secrets)            │   │
│  │  - resolve-context.ts (auth resolver)         │   │
│  │  - github-token-resolver.ts (GitHub App JWT)  │   │
│  └─────────────────────────────────────────────┘   │
│                                                     │
│  ╔═══════════════════════════════════════════════╗  │
│  ║         DATA PLANE (NO CHANGE)                ║  │
│  ║  packages/modal-infra/ (Python, Modal app)    ║  │
│  ║  packages/sandbox-runtime/ (Python, bridge)   ║  │
│  ╚═══════════════════════════════════════════════╝  │
│                                                     │
│  ┌─────────────────────────────────────────────┐   │
│  │         CLIENT PACKAGES                      │   │
│  │  packages/sdk/       - TypeScript SDK        │   │
│  │  packages/chat/      - Void SPA (ALREADY!)  │   │
│  │  packages/web/       - Vite React SPA        │   │
│  │  packages/cli/       - Ink terminal app      │   │
│  │  packages/tool-renderers/   - Shared UI lib  │   │
│  │  packages/assistant-adapter/ - SDK bridge    │   │
│  └─────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────┘
```

---

## Phase 0: Workflow Integration (Do Today — 1-2 hours)

**Goal**: Wire Void into the development workflow. No code migration, pure config.
**Worktree**: No worktree needed — modifies config files only.
**Parallel**: Single agent.

### 0.1 — Run `npx void init --agents`

```bash
npx void init --agents
```

This auto-detects OpenCode and:
1. **Injects** Void framework reference into `AGENTS.md` or `CLAUDE.md` with versioned markers
2. **Symlinks** two skills into `.agents/skills/`:
   - `void` — main dev workflow (CLI, routing, pages, DB, auth, deployment)
   - `migrate-vite-cloudflare-to-void` — migration guidance
3. **Writes** MCP server config for the agent

### 0.2 — Wire Void MCP in opencode.json

**What this gives you**: The Void MCP server (run via `npx -y void mcp`) exposes 4 tools that any agent can call mid-conversation:

| Tool | What it does | Example usage |
|------|-------------|---------------|
| `list_pages` | Lists all 57 doc pages with slugs | "What docs are available?" |
| `get_page` | Fetches a full doc page by slug | "Show me the database docs" |
| `search_docs` | Full-text search across all docs | "How do I do D1 migrations?" |
| `query` | JS API to interact with Void platform | "List my projects" |

**In practice**: When you're mid-conversation and say "I need to migrate a route to Void", an agent can call `search_docs("routes/ directory Hono compatibility")` and get back the exact docs — inline, no browser switching needed.

Add to `opencode.json` `mcp` section:

```json
"void": {
  "command": "npx",
  "args": ["void", "mcp"]
}
```

This gives you `list_pages`, `get_page`, `search_docs` MCP tools — version-matched, offline-capable.

### 0.3 — Create project-level AGENTS.md

```markdown
# Void-First Development

## Principles
- New Cloudflare packages use Void from day one (not as a later migration).
- Existing packages migrate incrementally, one architectural layer at a time.
- Each migration phase runs in an isolated git worktree and is verified before merge.

## Void Quick Reference
- `routes/` = file-based API routes (Hono handlers internally)
- `pages/` = SSR pages (React, Vue, Svelte, Solid)
- `middleware/` = global Hono middleware
- `crons/` = scheduled tasks (export const cron)
- `queues/` = typed queue consumers (defineQueue)
- `void/db` = D1 database access (Drizzle ORM)
- `void/kv` = typed KV store
- `void deploy` = build + deploy (or `vite build` + `wrangler deploy`)

## Agent Instructions
1. When asked about Cloudflare infrastructure, prefer Void patterns over raw Workers.
2. When modifying routes/, use defineHandler/defineMiddleware.
3. When adding new services, prefer Void's code-as-infrastructure over manual wrangler config.
```

### 0.4 — Add migration to CLAUDE.md

Add a "Migration Status" section tracking what's migrated and what's still raw.

### Verification
```bash
npx void mcp                   # MCP server starts and responds
ls -la .agents/skills/void/    # Skills are symlinked
cat CLAUDE.md | grep void      # Versioned marker present
```

---

## Phase 1: Package Migrations (Week 1-2)

**Goal**: Move platform-agnostic packages. Zero risk.
**Worktree**: One worktree per package.
**Parallel**: YES — all 4 packages can run simultaneously.

### 1.1 — packages/web → Void Plugin

**Current**: Vite React SPA with `@vitejs/plugin-react` + `tailwindcss()`
**Target**: Add `voidPlugin()` and `voidReact()` alongside existing plugins.
**Why**: This makes the `packages/web/` deployable via Void while keeping its existing routing and UI intact.

```ts
// vite.config.ts before
import react from '@vitejs/plugin-react';
export default defineConfig({ plugins: [react(), tailwindcss()] });

// vite.config.ts after
import { voidPlugin } from 'void';
import { voidReact } from '@void/react/plugin';
export default defineConfig({ plugins: [voidPlugin(), voidReact(), tailwindcss()] });
```

**Files changed**: `packages/web/vite.config.ts`, `packages/web/package.json`
**Risk**: **None** — `voidPlugin()` wraps `@cloudflare/vite-plugin` and is additive.
**Verify**: `npm run build` in `packages/web/` succeeds.

### 1.2 — packages/sdk → Add Void-ready exports

**Current**: Browser + Node dual entry, uses `ws` for Node WebSocket.
**Target**: No structural change — SDK is already platform-agnostic. Just ensure Void projects can import it cleanly.

**Files changed**: None needed (already clean).
**Verify**: Imports from existing packages still resolve.

### 1.3 — packages/tool-renderers

**Current**: Pure TS library built with `tsc`.
**Target**: No change needed — it's just typed React components and parsers.
**Verify**: TypeScript build succeeds.

### 1.4 — packages/assistant-adapter

**Current**: Pure TS library bridging SDK → assistant-ui.
**Target**: No change needed.
**Verify**: Existing tests pass.

---

## Phase 2: Control Plane Routes (Week 2-4)

**Goal**: Move the 21 REST endpoints from `src/index.ts` (Hono app) to Void `routes/` directory.
**Worktree**: `void-migration/routes` — one worktree for all route migration.
**Strategy**: Move routes in **functional groups**, not all at once.

### 2.1 — Scaffold Void route structure

```
routes/
├── middleware/
│   ├── 01.cors.ts          ← CORS middleware (moved from app.use)
│   └── 02.auth.ts          ← requireAuth (moved from resolver)
├── api/
│   ├── health.ts            ← GET /health
│   ├── me/
│   │   ├── index.ts         ← GET /api/me
│   │   └── api-key.ts       ← POST /api/me/api-key
│   ├── sessions/
│   │   ├── index.ts         ← GET, POST /api/sessions
│   │   ├── [id].ts          ← GET, PATCH, DELETE
│   │   └── [id]/
│   │       ├── messages.ts  ← GET, POST /api/sessions/:id/messages
│   │       ├── stop.ts      ← POST /api/sessions/:id/stop
│   │       ├── start.ts     ← POST /api/sessions/:id/start
│   │       ├── files.ts     ← POST /api/sessions/:id/files
│   │       └── ws-index.ts  ← GET (WS) /api/sessions/:id/ws
│   ├── audit/
│   │   └── index.ts         ← GET /api/audit
│   ├── invite/
│   │   └── [id].ts          ← GET /accept-invitation/:id
│   └── secrets/
│       └── [key].ts         ← GET, PUT, DELETE /api/secrets/:key
├── crons/
│   └── daily-cleanup.ts     ← Dead cron handler, now wired properly
└── __tests__/
```

### 2.2 — Migrate middleware

**Current** (`src/index.ts`):
```ts
app.use('*', cors({ origin: ALLOWED_ORIGINS, credentials: true }));
```

**Target** (`routes/middleware/01.cors.ts`):
```ts
import { defineMiddleware } from 'void';
import { cors } from 'hono/cors';

export default defineMiddleware(
  cors({ origin: ALLOWED_ORIGINS, credentials: true })
);
```

**Auth middleware** (`routes/middleware/02.auth.ts`):
```ts
import { defineMiddleware } from 'void';
import { requireAuth } from '../src/lib/resolve-context';

export default defineMiddleware(async (c, next) => {
  const ctx = await requireAuth(c);
  c.set('user', ctx);
  await next();
});
```

### 2.3 — Migrate route groups (order matters: least complex first)

| Group | Routes | Complexity | Rationale |
|-------|--------|------------|-----------|
| **A** | `/health`, `/` | Trivial | Validate the scaffold works |
| **B** | `/api/me`, `/accept-invitation/:id` | Low | Read-only, no DO forwarding |
| **C** | `/api/sessions CRUD` | Medium | D1 queries only, proven pattern |
| **D** | `/api/audit`, `/api/secrets` | Medium | Read-only D1 + decryption |
| **E** | `/api/sessions/:id/ws`, `/api/sessions/:id/messages` | High | DO forwarding + WS upgrade |
| **F** | `/api/sessions/:id/stop/start/files` | High | DO forwarding via resolveSessionAndDo |

**Group A** (15 min): Health + root. Pure Hono `Context` — zero changes to handler body.

```ts
// routes/api/health.ts
import { defineHandler } from 'void';

export const GET = defineHandler((c) => {
  return { status: 'ok' };
});
```

**Groups B-D** (1-2 days): These use `c.env.DB` directly. Void auto-provisions D1 when you use `void/db`. Keep using `c.env.DB` for now (backward compatible), refactor to `void/db` later.

**Group E-F** (2-3 days): These call `resolveSessionAndDo()` to forward requests to the SessionDO. The forwarding logic stays the same — only the route registration changes from `app.get(...)` to `export const GET`.

### 2.4 — Migration pattern for DO-forwarding routes

**Before** (`src/index.ts`):
```ts
app.get('/api/sessions/:id/messages', async (c) => {
  const doStub = await resolveSessionAndDo(c);
  return doStub.fetch(c.req.raw);
});
```

**After** (`routes/api/sessions/[id]/messages/index.ts`):
```ts
import { defineHandler } from 'void';
import { resolveSessionAndDo } from '../../../src/lib/resolve-context';

export const GET = defineHandler(async (c) => {
  const doStub = await resolveSessionAndDo(c);
  return doStub.fetch(c.req.raw);
});
```

The handler body is **identical** — only the export pattern changes.

### 2.5 — Wire the cron handler

**Current**: Dead — handler in `src/cron/repo-image-build.ts`, not wired in `index.ts`.
**Target** (`crons/daily-cleanup.ts`):
```ts
import { defineScheduled } from 'void';

export const cron = '0 2 * * *';

export default defineScheduled(async (controller, env) => {
  // Copy handler body from src/cron/repo-image-build.ts
});
```

### Verification per route group

```bash
# Health endpoint
curl http://localhost:8787/health
# Expected: {"status":"ok"}

# Session CRUD (requires auth)
curl -H "x-api-key: $KEY" http://localhost:8787/api/sessions
# Expected: JSON array of sessions

# WS upgrade
curl -H "x-api-key: $KEY" -H "Upgrade: websocket" http://localhost:8787/api/sessions/:id/ws
# Expected: 101 Switching Protocols
```

### Rollback Plan

The original `src/index.ts` remains untouched during migration. Switch back by simply running `wrangler dev src/index.ts` instead of `vite dev`. The two can coexist — routes in `routes/` shadow nothing because `src/` is a separate compilation unit.

---

## Phase 3: D1 + Schema Migration (Week 4-5)

**Goal**: Move D1 access from `c.env.DB.prepare()` to `void/db` + Drizzle, set up Void's auto-migration pipeline.
**Worktree**: `void-migration/d1`.
**Strategy**: Void's D1 access (`void/db`) uses Drizzle ORM — which we already use. The schema files stay the same.

### 3.1 — Move schema to Void convention

**Current**: `src/db/schema.ts` exports both `app-schema` and `auth-schema`.
**Target**: `db/schema.ts` at project root (Void convention), keeping the same Drizzle schema definitions.

```bash
# Void convention
cp src/db/app-schema.ts db/schema.ts
# Auth schema stays in src/db/ (generated by Better Auth CLI)
```

### 3.2 — Migrate D1 access patterns

**Before**:
```ts
const result = await c.env.DB.prepare('SELECT * FROM session_index WHERE id = ?').bind(id).first();
```

**After**:
```ts
import { db } from 'void/db';
import { sessionIndex } from '../../db/schema';

const result = await db.select().from(sessionIndex).where(eq(sessionIndex.id, id)).get();
```

Or keep using `c.env.DB` for raw queries initially — it still works in Void.

### 3.3 — Set up Void DB migrations

```bash
void db generate    # Generate migration SQL from Drizzle schema
void db push        # Apply to local D1
void db migrate     # Apply pending migrations
```

### 3.4 — Auth schema migration

Better Auth schema (`src/db/auth-schema.ts`) is **generated** by `npm run auth:generate`. This stays generated — just ensure the Void `db/schema.ts` re-exports it:

```ts
// db/schema.ts
export * from '../src/db/app-schema';
export * from '../src/db/auth-schema';
```

### Verification

```bash
void db status          # Shows migration status
void db studio          # Opens Drizzle Studio — verify tables
npm run test            # Existing tests pass with new D1 access
```

---

## Phase 4: SessionDO Surface Migration (Week 5-7)

**Goal**: Move the SessionDO's HTTP-handling surface to Void `routes/`, keep the DO itself raw.
**Worktree**: `void-migration/do`.
**Strategy**: The SessionDO has ~1647 lines of code spanning:
1. HTTP request handlers (HTTP surface) → **MOVE to routes/**
2. WebSocket hub (WS lifecycle) → **STAY in DO** (Void WS abstraction not mature enough)
3. Alarm/watchdog logic → **STAY in DO**
4. FIFO message queue → **STAY in DO**
5. Sandbox spawn orchestration → **STAY in DO** (calls Modal API)

### 4.1 — Split SessionDO into surface + core

```
src/do/
├── session-do.ts          ← Core: WS hub, alarms, queue, sandbox spawn (keep)
├── session-http.ts        ← HTTP handlers extracted from session-do.ts (new)
└── session-types.ts       ← Shared types (extract if needed)
```

Each HTTP handler exported as a function:

```ts
// src/do/session-http.ts
export function handleListMessages(stub: DurableObjectStub, c: Context) { ... }
export function handleCreateMessage(stub: DurableObjectStub, c: Context) { ... }
export function handleStopExecution(stub: DurableObjectStub, c: Context) { ... }
```

### 4.2 — Route handlers call session-http

```ts
// routes/api/sessions/[id]/messages/index.ts
import { defineHandler } from 'void';
import { resolveSessionAndDo } from '../../../src/lib/resolve-context';
import { handleListMessages } from '../../../src/do/session-http';

export const GET = defineHandler(async (c) => {
  const { stub } = await resolveSessionAndDo(c);
  return handleListMessages(stub, c);
});
```

### 4.3 — Keep raw DO binding in void.json

Void auto-discovers DO usage. If it doesn't, register manually:

```json
{
  "worker": {
    "durable_objects": {
      "bindings": [
        { "name": "SESSION_DO", "class_name": "SessionDO" }
      ]
    }
  }
}
```

### Verification

```bash
npm test                    # All existing tests pass
# WS flow end-to-end:
# 1. Create session via Void route
# 2. Connect WS to DO
# 3. Send prompt via WS or HTTP POST
# 4. Verify streaming response
```

---

## Phase 5: Env/Types Migration (Week 7)

**Goal**: Replace `@cloudflare/workers-types` + `worker-configuration.d.ts` with Void's auto-generated types + `void/env`.
**Worktree**: `void-migration/env`.

### 5.1 — Define env schema

```ts
// env.ts (Void convention)
import { defineEnv, string, number, oneOf, url } from 'void/env';

export default defineEnv({
  BETTER_AUTH_SECRET: string().secret(),
  BETTER_AUTH_URL: url(),
  GITHUB_CLIENT_ID: string(),
  GITHUB_CLIENT_SECRET: string().secret(),
  GITHUB_APP_ID: string(),
  GITHUB_APP_PRIVATE_KEY: string().secret(),
  CONTROL_PLANE_URL: url().default('http://localhost:8787'),
  MODAL_API_URL: url().default('https://api.modal.com'),
  MODAL_API_SECRET: string().secret(),
  ENCRYPTION_KEY: string().secret(),
  ALLOWED_ORIGINS: string().default('http://localhost:5173'),
});
```

### 5.2 — Replace env access patterns

**Before**: `c.env.BETTER_AUTH_SECRET`
**After**: `env.BETTER_AUTH_SECRET`

### 5.3 — Remove wrangler.jsonc bindings (migrate to void.json)

As routes are migrated, move their bindings from `wrangler.jsonc` to `void.json`:

```json
{
  "inference": {
    "bindings": {
      "db": true,
      "durable_objects": ["SESSION_DO"]
    }
  }
}
```

### Verification

```bash
void env check              # Validates all env vars are set
npm run build               # Build succeeds with new type system
npm run test                # All tests pass
```

---

## Phase 6: Python Packages — No Change Needed (Week 7-8)

The **Modal data plane** (`packages/modal-infra/` + `packages/sandbox-runtime/`) are Python packages with zero Cloudflare dependency. They communicate with the control plane over HTTP/WS.

**Only change**: Update `CONTROL_PLANE_URL` env var if the control plane deploys to a new domain.

```bash
# Modal side: update the URL the sandbox dials back to
# Current: CONTROL_PLANE_URL=https://agent-coordinator.workers.dev
# New:     CONTROL_PLANE_URL=https://agent-coordinator.void.app
```

Set via `void secret put CONTROL_PLANE_URL <new-url>`.

---

## Phase 7: Deploy Decision (Week 8)

**Two options:**

| Option | Command | Who manages infra | Benefit |
|--------|---------|-------------------|---------|
| **Void-managed** | `void deploy` | Void platform | Auto-provisioning, managed auth, AI proxy, metrics |
| **Self-hosted** | `vite build` → `wrangler deploy` | Your CF account | Full control, existing CI/CD, no platform dependency |

**Recommendation**: Start with `wrangler deploy` (self-hosted) for phases 1-6, switch to `void deploy` only after verifying the build output works. Void's build output is a standard Cloudflare Worker — `wrangler deploy dist/worker.js` will work.

### Self-hosted deploy flow

```bash
vite build                     # Void produces standard Worker output
wrangler deploy                # Deploy to your CF account
# dist/wrangler.json is auto-generated by Void for wrangler compatibility
```

### Void-managed deploy flow

```bash
void deploy                    # Build + provision + deploy
# Auto-generates: wrangler.json, D1 instances, DO bindings
# URL: https://agent-coordinator.void.app
```

---

## Execution Timeline

```
Week  | Phase | Activity                          | Parallel Agents
──────┼───────┼───────────────────────────────────┼────────────────
  1   │ 0     │ Workflow integration              │ 1 (config)
  1-2 │ 1     │ Package migrations                │ 4 (simultaneous)
  2-3 │ 2A    │ Routes: groups A-B (trivial)      │ 1
  3-4 │ 2B    │ Routes: groups C-D (D1 queries)   │ 1
  4-5 │ 2C    │ Routes: groups E-F (DO forwarding)│ 1
  4-5 │ 3     │ D1 + schema migration             │ 1 (parallel with 2C)
  5-7 │ 4     │ SessionDO surface                 │ 1 (extract + route)
  7   │ 5     │ Env/types migration               │ 1
  7-8 │ 6     │ Python packages (no-op)           │ 1 (env var update)
  8   │ 7     │ Deploy decision                   │ 1
```

### Total estimated effort: 6-8 weeks

### Parallelization opportunities:
- Phase 0 (workflow) + Phase 1 (packages) can overlap
- Phase 3 (D1) + Phase 2C (DO routes) can run in parallel — different worktrees
- Phase 6 (Python) is zero work — just env var change

---

## Rollback and Safety

### Per-phase rollback

Every phase is **fully reversible**:

| Phase | Rollback Action |
|-------|----------------|
| 0 | Revert CLAUDE.md, remove AGENTS.md changes, delete worktree |
| 1 | `git revert` the package.json/vite.config changes |
| 2 | `git revert` route files — src/index.ts still has all routes |
| 3 | Keep `c.env.DB` access paths alongside `void/db` — both work |
| 4 | SessionDO surface extraction is additive — no code removed |
| 5 | Keep `@cloudflare/workers-types` alongside `void/env` |
| 7 | `wrangler deploy` always works — Void build output is standard Worker |

### Coexistence guarantee

**The original `src/index.ts` stays intact throughout all phases.** Void routes are additive. Until you delete `src/index.ts` (Phase 7), the old entry point still works. This means:
- `wrangler dev src/index.ts` = old behavior
- `vite dev` (Void) = new behavior
- Both can run simultaneously on different ports

---

## Agent Configuration for Each Phase

### For phases 0-1 (workflow + packages):
```json
{
  "category": "unspecified-high",
  "load_skills": ["void"],
  "prompt": "Migrate [target] to Void framework using the migration skill."
}
```

### For phases 2-3 (routes + D1):
```json
{
  "category": "ultrabrain",
  "load_skills": ["void"],
  "prompt": "Migrate [route group] from Hono app.get pattern to Void routes/ directory. Handlers use defineHandler() with the same Hono Context. Ensure auth middleware, DO forwarding, and D1 access all transfer."
}
```

### For phase 4 (SessionDO):
```json
{
  "category": "ultrabrain",
  "load_skills": ["void"],
  "prompt": "Extract HTTP handler functions from SessionDO class into a separate module. DO core (WS hub, alarms, queue) stays unchanged. Route handlers in routes/ call the extracted functions."
}
```

### For phases 5-7 (env, deploy):
```json
{
  "category": "unspecified-high",
  "load_skills": ["void"],
  "prompt": "Migrate environment types from @cloudflare/workers-types to void/env. Define env schema with defineEnv(). Ensure all secrets and vars are migrated."
}
```

---

## Success Criteria (Final)

- [ ] `npm run build` succeeds from Void entry point (not just raw Hono)
- [ ] All 21 REST endpoints respond identically via Void routes
- [ ] WebSocket upgrade + bidirectional streaming works through Void routes → DO
- [ ] D1 queries return same results via `void/db` as via `c.env.DB`
- [ ] Auth (x-api-key, Bearer, cookies) works through Void middleware
- [ ] Cron handler fires (daily cleanup — previously dead)
- [ ] `void env check` passes with all required vars
- [ ] `void deploy` (or `wrangler deploy` of Void build output) succeeds
- [ ] Python data plane communicates with control plane at new URL
- [ ] All existing tests pass — zero regressions
- [ ] SessionDO still functions correctly (WS hub, alarms, queue, sandbox spawn)
