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

`vite build` bakes the **build shell's `process.env`** into `dist/ssr/wrangler.json` `vars`. On this
box a root **`.env`** (gitignored, untracked — verified, so no git leak) carries a live prod Neon
`DATABASE_URL` (with password) and is auto-loaded into the shell, so the build embedded it as a
plaintext Worker `var`. (Correction to an earlier draft: the value does NOT come from `.dev.vars`,
and it is NOT written into `dist/ssr/.dev.vars` — only into the generated `wrangler.json` `vars`.)
The spike's `dist/` has been deleted, so nothing is exposed on disk now. Implications for any future
Void-based deploy: (1) the app never reads a `DATABASE_URL` var (data plane uses
`HYPERDRIVE.connectionString`), so it should not be a `var` at all — scrub `vars` and supply real
secrets via `wrangler secret put` / `void secret`; (2) keep prod `DATABASE_URL` OUT of the local
auto-loaded `.env` (the documented footgun — AGENTS.md gotcha 2); (3) the live Neon credential was
written to a build artifact (`dist/ssr/wrangler.json`, since deleted; never committed/pushed, `.env`
is gitignored), so **rotating that Neon password is recommended as a precaution** even though the
exposure was local-disk-only. Combine with the `wrangler.jsonc:73/76/77` personal-account-URL
decision before any deploy.

## Net

Chat works + streams today and is regression-guarded. The Void migration is **viable and unblocked
via additive-mount**; the production entry-switch is the only blocked piece and is **not required**
for streaming. The remaining migration work is mechanical (move ~50 routes into `routes/`, mount into
Hono, group by `void-route-inventory.md`) — do it incrementally, never breaking the live entry.

---

## Update (2026-06-09) — Group A migrated; Groups B-F DEFERRED (post-W-phase reassessment)

**Done this session — Phase 2 / Group A** (commit `9648a51`): the 6 public meta/health
routes (`/`, `/health`, `/openapi.json`, `/docs`, `/api/config`, `/health/db`) moved from
inline `app.get` in `src/index.ts` to Void file-routes in `routes/`, mounted additively
(the proven `/api/runs` pattern: `void/handler` import + relative imports + `RouteContext`
cast + `app.get(path, GET as unknown as AppHandler)`). Also fixed the 4 unwired stubs
(`routes/{health,index,api/config,health/db}.ts`) that used the un-bundleable `"void"`
main entry + `@/` alias, and deleted the inline duplicates. Full suite 1218 pass / 8 skip;
byte-identical behavior.

**Groups B-F (me, sessions CRUD, audit, secrets, WS/DO-forwarders) are DEFERRED** by
explicit decision (Kevin, 2026-06-09). Rationale:
- **Phase 2's core goal is already met by the W1-W7 worker decomposition.** Every route is
  already in a modular `src/routes/*.ts` Hono sub-router (createXRouter, mounted via
  `app.route`). B-F would only re-home that just-built code from Hono form into per-route
  `routes/` Void form.
- **The payoff is blocked, not just deferred.** Per the spike above, the production
  entry-switch to Void's generated entry is BLOCKED (Void can't re-export the custom
  hibernation DOs). So the additive-mount migration's only remaining benefit is
  file-route DX consistency — which does not justify re-homing working, recently-modularized
  routers now, especially the high-risk WS/DO-forwarding group (E-F).
- **Unlike Group A, B-F have no cleanup value**: there are no dead duplicate `routes/`
  stubs to remove (Group A removed 6), and migrating would *add* files + mount lines to
  `src/index.ts` for deferred benefit.

**Revisit when**: Void ships a custom-DO re-export hook (unblocks the entry-switch), or the
entry-switch is otherwise decided (plan Phases 6-7). At that point migrate B-F in one pass
alongside the entry change. The `routes/middleware/*` stubs (cors/correlation/auth) are
likewise unwired and stay deferred (their ordering + the WS-upgrade guard make additive
wiring non-trivial while `src/index.ts` is the entry).
