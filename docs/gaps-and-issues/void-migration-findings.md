# Void migration — linchpin findings (2026-06-04 spike)

First real `vite build` of the Void worker entry was run this session (no `dist/` had ever
existed). Results below are **execution-verified**, not inferred.

## TL;DR — the path forward is **additive-mount**, not an entry-switch

- **Phase 3 (`c.env.DB` → `void/db`) is a no-op.** The data plane already runs on
  **Postgres-over-Hyperdrive** (`getPgDb`/`withPgDb`). The only `c.env.DB` (D1) consumer is the
  dormant, gated, **tested** cron (`src/cron/repo-image-build.ts`) — keep it; deleting breaks its
  tests + the wired `scheduled` handler. Nothing to migrate.
- **Chat already streams** (SDK WS → `GET /api/sessions/:id/ws` → SessionDO hub →
  `{type:"sandbox_event"}` broadcast; lifecycle via `GET /api/events/ws` → OrgEventsDO). Now
  guarded by `test/ws-streaming.test.ts` (worker-level 101 + sandbox_event, in the root suite).

## What `vite build` actually produces (verified)

`npx vite build` (root `vite.config.ts` = `voidPlugin()`) succeeds and emits:
- `dist/ssr/index.js` — the worker entry.
- `dist/ssr/wrangler.json` — a generated wrangler config that **merges the existing
  `wrangler.jsonc`** (`configPath` points at it). It **preserves everything** Void's `void.json`
  schema cannot express: `durable_objects.bindings` (SESSION_DO→SessionDO, ORG_EVENTS→OrgEventsDO),
  `migrations` (`new_sqlite_classes` for both), `hyperdrive`, `d1_databases`, `triggers.crons`,
  `limits`, `vars`. **So the earlier "void.json can't declare custom DOs" blocker is FALSE for the
  self-host path** — Void carries the wrangler config through.

## The ONE real blocker (precisely diagnosed)

**The generated entry does not re-export the custom DO classes.** `dist/ssr/index.js` exports only
`default` (`{ fetch, scheduled }`). `SessionDO`/`OrgEventsDO` are **tree-shaken out** (no Void route
imports them), yet `dist/ssr/wrangler.json` declares `class_name: "SessionDO"/"OrgEventsDO"` →
a `wrangler deploy` of that output would fail to resolve the DO bindings. Void only auto-exports
its **own** managed DOs (`void-sandbox-v1`, `routes/*.ws.ts` rooms); there is **no first-class hook
to re-export arbitrary user DO classes** (confirmed in `node_modules/void/dist/index.mjs`). So a
full **production entry-switch to the Void-generated entry is BLOCKED** for this app (its two custom
hibernation DOs are central to chat streaming).

## Therefore: migrate **additively**, keep the Hono entry

The repo already does this for `/api/runs*`: route files in `routes/` are **imported into
`src/index.ts`** and mounted with `app.get(...)`. That entry keeps `export { SessionDO, OrgEventsDO }`
+ owns the bindings, so:
- All REST routes (incl. the WS routes) can move to `routes/` as `defineHandler`s **mounted into the
  Hono entry** — file-based-routes DX, zero entry-switch risk.
- A WS route works additively: a **single-handler** `defineHandler` that returns
  `env.SESSION_DO.get(idFromName(...)).fetch(c.req.raw)` passes the 101 through untouched (verified:
  Void's `convertReturnValue` returns a `Response` verbatim; only the **multi-handler** form
  re-wraps `c.res` and would drop the `webSocket` field — never use it for WS).
- Auth on WS stays **inline** (`?key=`/x-api-key → Bearer → cookie), never the `requireAuth`
  middleware (it conflicts with the upgrade). Middleware must keep the `upgrade===websocket` guard
  (now also fixed in `routes/middleware/01.cors.ts`).

The Void-generated **entry-switch** can be revisited later only if Void adds a custom-DO-export hook,
or by rewriting SessionDO/OrgEventsDO as `void/ws` rooms (large rewrite; incompatible with the
current hibernation/sandbox-socket/alarm model — not worth it now).

## Deploy footgun found

`vite build` reads `.dev.vars` and **bakes its values — including the prod Neon `DATABASE_URL` — into
`dist/ssr/wrangler.json` `vars` and `dist/ssr/.dev.vars`.** `dist/` is gitignored (no git leak), but
a `wrangler deploy` straight from `dist/ssr/` would ship local dev secrets. Any Void-based deploy
must scrub/override `vars` + provide real secrets via `wrangler secret put` / `void secret`. Combine
with the existing `wrangler.jsonc:73/76/77` personal-account-URL decision before any prod deploy.

## Net

Chat works + streams today and is regression-guarded. The Void migration is **viable and unblocked
via additive-mount**; the production entry-switch is the only blocked piece and is **not required**
for streaming. The remaining migration work is mechanical (move ~50 routes into `routes/`, mount into
Hono, group by `void-route-inventory.md`) — do it incrementally, never breaking the live entry.
