# Void-First Development

## Skill Management
Use the **skill-freezer** skill to pull skills in and out of cold storage (`~/.agents/skills-cold/`). Say things like "pull in wiki skills", "freeze the ads stuff", or "I'm working on a Rust project — set up my skills". See [Claude skills directory](https://skills.sh/) for installable skills.

## Project Skills (design-pack contracts)
Five project-scoped skills in `.claude/skills/` encode the `docs/design/background-agent-platform/` contracts, mapped to the `docs/design/agent-architecture-review/` slices. Claude Code auto-loads them by keyword; **other harnesses, use this routing table** — when the work matches, read the skill's `SKILL.md` first. They are thin pointers (checklist + one copy-into-`src/` artifact); the design pack stays the source of truth, and `.opencode/rules/*.md` still owns the always-on invariants.

| If you are working on… | Read this skill | Slice |
|---|---|---|
| spawn path, run creation, cancel, API-key minting, credential chain (`src/do/session-do.ts` `doSpawn`, `src/index.ts`) | `.claude/skills/governing-agent-runs/SKILL.md` | 1–3 |
| sandbox config, bridge protocol, LiteLLM gateway / virtual keys | `.claude/skills/agent-run-contract/SKILL.md` (+ `agent-run-contract.schema.ts`) | 6 |
| adding/swapping a sandbox provider, lifecycle/heartbeat/cleanup | `.claude/skills/provider-adapter-contract/SKILL.md` (+ `sandbox-provider.ts`) | 7 |
| `src/db/schema.ts`, migrations, where run/event data lives (Postgres vs D1) | `.claude/skills/tenant-data-boundary/SKILL.md` (+ `agent-runs.schema.ts`, `adr-0001-*.md`) | 4 |
| making a repo agent-runnable: env profiles, setup autodiscovery | `.claude/skills/environment-profiles/SKILL.md` | §06 |

Artifacts are starters, **not wired into the build** — copy into `src/` before they type-check.

## Principles
- New Cloudflare packages use **Void** from day one (not as a later migration).
- Existing Hono/Workers code migrates incrementally, one architectural layer at a time.
- Each migration phase runs in an isolated git worktree and is verified before merge.
- `void/db`, `void/kv`, `void/queues`, `void/ai` are preferred over raw `c.env.*` bindings.

## Void Quick Reference

### File-based routing (replaces `app.get()`)
| Directory | Purpose | Handler |
|-----------|---------|---------|
| `routes/api/` | API endpoints | `defineHandler((c) => { ... })` |
| `routes/api/[param].ts` | Dynamic segments | `defineHandler((c) => c.req.param('param'))` |
| `routes/api/[...catch].ts` | Catch-all | `defineHandler(...)` |
| `pages/` | SSR pages (React/Vue/Svelte/Solid) | `.tsx` + `.server.ts` (loader/action) |
| `middleware/` | Global Hono middleware | `defineMiddleware((c, next) => { ... })` |
| `crons/` | Scheduled tasks | `export const cron = '0 * * * *'` + `defineScheduled(...)` |
| `queues/` | Queue consumers | `defineQueue<{...}>(...)` |
| `routes/*.ws.ts` | WebSocket rooms (Durable Objects) | `defineRoom()` / `defineWebSocket()` |

### Handler shape
```ts
import { defineHandler, defineMiddleware } from 'void';
import { cors } from 'hono/cors';
import { db } from 'void/db';

export const GET = defineHandler(async (c) => {
  // c is a Hono Context — all Hono methods work
  return { data: 'automatic JSON' };
});

export const POST = defineHandler.withValidator({ body: schema })(async (c, { body }) => {
  await db.insert(table).values(body);
  return { ok: true };
});
```

### Critical: defineHandler receives a Hono `Context`
All `hono/*` middleware works. All `@hono/*` packages work. Your existing auth resolvers, streaming patterns, and response helpers transfer directly. The only change is the export pattern (`export const GET` instead of `app.get(...)`).

### Binding inference (code-as-infrastructure)
| Import | Auto-provisions | Access |
|--------|----------------|--------|
| `import { db } from 'void/db'` | D1 database | Typed Drizzle ORM |
| `import { kv } from 'void/kv'` | KV namespace | Typed JSON client |
| `import { storage } from 'void/storage'` | R2 bucket | `storage.put/get/delete` |
| `import { ai } from 'void/ai'` | Workers AI + BYOK | Typed model inputs |
| `import { queues } from 'void/queues'` | Queue producer | `queues.name.send(payload)` |
| `import { env } from 'void/env'` | Validation | Schema-defined env vars |

### CLI commands
```bash
void init         # Project scaffold
void deploy       # Build + deploy to Void platform
void db generate  # Migration SQL from Drizzle schema
void db push      # Apply schema directly
void db migrate   # Apply pending migrations
void mcp          # Start MCP server (list_pages, get_page, search_docs)
void secret put   # Set secrets
```

## `packages/chat` design source of truth
The canonical target look for the chat UI is **`.sisyphus/design-reference/`** (user-provided, port verbatim):
- `Thread.tsx` — assistant-ui shadcn-starter shell (warm layout, turn dividers / no assistant bubble, `.surface` user bubble, action bars, branch picker, `.surface-elevated` composer).
- `theme.css` — brown-red "Vertical sheen" theme: shadcn tokens (light + `.dark`), `@theme inline`, body glow/grain, `.surface` / `.surface-elevated` / `.recessed-well` / `.code-pill`.
- `README.md` — adoption notes. Target screenshots: `.sisyphus/evidence/reference/target-look-*.png`.

The package keeps its custom `MessageRenderer` (streamdown + `@pierre/diffs` + 16 cards) wired into the shell; the 16 cards are rethemed to the warm tokens.

## Migration Status
Tracked in `.sisyphus/plans/void-migration-plan.md`. Current phase: **0 — Workflow Integration**.

## Agent Instructions
1. When asked about Cloudflare infrastructure, prefer Void patterns over raw Workers.
2. When modifying `routes/`, use `defineHandler`/`defineMiddleware`.
3. When adding new Cloudflare services, prefer Void's code-as-infrastructure over manual wrangler config.
4. When in doubt about Void APIs, use the Void MCP server: `list_pages`, `get_page`, `search_docs`.
