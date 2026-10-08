# Goal-Prompts → Parallel Sub-Agent Plan

Concrete partition of `.sisyphus/goal-prompts.md` (7 tasks) into **conflict-free
worktree sub-agents**. Pattern + rules: `parallel-subagent-orchestration.md`.
Priority constraint (per owner): **the final merge must be hand-resolution-free.**

## Live-state caveat

Background agents are actively reshaping `src/db/pg/`. This plan is grounded in
the tree as of writing (`agent_runs`, `agent_run_events`, `agent_run_approvals`,
`api_key_policy` in `src/db/pg/schema.ts`; `app-schema.ts`/`auth-schema.ts`/
`pool.ts`/`index.ts` present). Re-confirm before launching; don't fire a batch
into a file another process is mid-edit on.

## Collision map (why the partition is shaped this way)

Six of seven prompts want `src/index.ts`; two wanted `src/db/pg/schema.ts`.
Those are **hotspots** → reserved for `Main` (you), edited serially post-merge.

| Hotspot (Main-only) | Wanted by |
|---|---|
| `src/index.ts` (~2700-line entry) | T1, T2, T3, T4, T5, T6 |
| `src/db/pg/schema.ts` | T3, T7 — **avoided**: both tables already exist (see below) |
| `wrangler.jsonc` | T1 (DO binding), T2 (cron) |
| `packages/sdk` barrel, `src/openapi.ts` | T4 |

**Grounding that removes the schema fight:** `agent_runs` already has
`tenantId`, `status`, `modelSpendUsd`, `runtimeMs`, `createdAt`; and
`agent_run_events` already exists. So Usage (T3) and the event-sink (T7) are
pure new-file libs over existing tables — **no `schema.ts` edit**. Net result:
**no sub-agent touches any shared file.**

## Wave 1 — worktree sub-agents (parallel, isolated, mutually disjoint NEW files)

Backend `worktree`, merge `branch` (per-task `omp/task/<id>` for your review),
`task.maxConcurrency ≥ 6`. Each owns only the files listed; each verifies its
own module then yields; project-wide gates + wiring are yours (Wave 2).

| id | Owns (NEW only) | Frozen contract (source of truth) | Talks to |
|---|---|---|---|
| `EventsDO` | `src/do/org-events-do.ts` (+ pure-logic test) | satisfy client msgs in `packages/sdk/src/events.ts`; export DO class + `pushEvent(orgId, evt)` helper for Main to call; mirror hibernation-safe WS from `src/do/session-do.ts` (read-only) | Main |
| `UsageRepo` | `src/lib/usage-repo.ts` (+ unit test) | `getUsage(db, {organizationId, from, to}) → {period:string; runs:number; spendUsd:number; runtimeMs:number}[]`, org-scoped over existing `agentRuns` | UsagePage, OpenApiSpec |
| `OpenApiSpec` | `src/contracts/*` (new schema files), `src/openapi-spec.ts` | Zod schemas for sessions/runs/secrets mirroring current handlers in `src/index.ts` (read-only) + a `Usage` schema; builder returns a valid OpenAPI object | RunsRoutes, UsageRepo |
| `RunsRoutes` | `routes/api/runs/*.ts` | `defineHandler` ports that mirror current `/api/runs` behavior/response shapes byte-for-byte; template = `routes/api/config.ts` | OpenApiSpec |
| `RunEventSink` | `src/lib/run-event-sink.ts` (+ unit test) | append/read over existing `agentRunEvents` (`runId,tenantId,type,data,seq`); tenant-scoped; per `.claude/skills/tenant-data-boundary/` | Main |
| `UsagePage` | `packages/chat/pages/settings/usage.tsx` | consume `UsageRow[]` (UsageRepo shape) via the SDK; mock/real dual-mode per `VITE_CHAT_MODE` | UsageRepo |

IRC contracts to freeze in `context`: the `UsageRow` shape (UsageRepo ↔
UsagePage ↔ OpenApiSpec) and the run schema field names (RunsRoutes ↔
OpenApiSpec). `UsagePage` final typecheck is gated on the generated SDK method
(Wave 2) — its end goal is "consumes the frozen `UsageRow[]`," build-green after
SDK gen.

## Carved out of Wave 1 (not worktree-suitable)

- **T2 Cron** — a ~1-line hotspot edit (`export default app` →
  `{ fetch: app.fetch, scheduled: handleRepoImageCron }`) + a curl check. Pure
  `src/index.ts` + verify → **Main**, Wave 2.
- **T6 GitHub OAuth real-data** — *verification* against the live stack (seed a
  session, check `/account` + `/repos` + `/settings/usage` under
  `VITE_CHAT_MODE=real`). Needs `dev:local` + shared pg0; an isolated worktree
  with background-bash disabled can't run it cleanly → **Main**, against the
  live env. Report flags real OAuth as your remaining manual login.

## Wave 2 — Main (you), serial, additive → conflict-free by construction

You are the sole writer of every hotspot, so these never conflict with each
other or with the merged sub-agent modules:

1. `src/index.ts`: add `OrgEventsDO` Bindings + `/api/events/ws` (T1); change
   the default export to `{ fetch, scheduled: handleRepoImageCron }` (T2); add
   `/api/usage` calling `usage-repo` (T3); serve `/openapi.json` + make
   sessions/runs/secrets handlers schema-first (T4); **remove** old `/api/runs`
   handlers now that `routes/api/runs/*` exist — single registration (T5).
2. `wrangler.jsonc`: `OrgEventsDO` DO binding + migration tag.
3. Wire `OrgEventsDO.pushEvent` at session/run/secret change sites; wire
   `run-event-sink` into the DO terminal-flush path (T1, T7).
4. `packages/sdk`: generate typed client from `/openapi.json`; retire
   `src/openapi.ts` (T4).
5. `schema.ts`: only if a usage/event column turns out missing (none expected).
6. Verify once: `npm run typecheck`, `npm test`, cron curl
   (`POST /cdn-cgi/handler/scheduled`), `npm run dev:local` parity for
   `/api/runs`, and the T6 seeded real-data check.

## Ready-to-fire batch

```jsonc
task({
  agent: "task",            // "oracle" for EventsDO/RunEventSink if you want deeper reasoning
  isolated: true,           // worktree backend; merge = branch
  context: `# Goal: build 6 self-contained modules for the platform/usage/openapi/void work.
# Constraints: NO type escapes (as any / @ts-ignore); minimal surgical diffs;
#   DO NOT touch src/index.ts, src/db/pg/schema.ts, wrangler.jsonc, packages/sdk barrel, src/openapi.ts — Main wires those.
#   Skip project-wide gates + formatting; DO verify your OWN module (targeted typecheck + your unit test).
# Frozen contracts: UsageRow = {period:string; runs:number; spendUsd:number; runtimeMs:number};
#   run schema field names come from the current /api/runs handlers (read src/index.ts).
# Roster: EventsDO, UsageRepo, OpenApiSpec, RunsRoutes, RunEventSink, UsagePage, Main.`,
  tasks: [
    { id: "EventsDO",     description: "OrgEventsDO",      assignment: "Goal: per-org OrgEventsDO + the server side of /api/events/ws. Target: NEW src/do/org-events-do.ts only (+ a pure-logic test). Read (do not edit) src/do/session-do.ts for the hibernation-safe WS pattern and packages/sdk/src/events.ts for the client message contract. Export the DO class and a pushEvent(orgId, evt) helper Main will call. Acceptance (run until all verified, then yield): file typechecks; event (de)serialization unit test passes; exports match the events.ts contract. Out of scope (Main): DO binding, route registration, push call sites, full npm test." },
    { id: "UsageRepo",    description: "usage aggregation", assignment: "Goal: org-scoped usage aggregation over existing agent_runs. Target: NEW src/lib/usage-repo.ts only (+ unit test). Implement getUsage(db,{organizationId,from,to}) returning the frozen UsageRow[] (group by day; runs=count, spendUsd=sum(model_spend_usd), runtimeMs=sum(runtime_ms)); tenant-scope on tenant_id. Acceptance: typechecks; unit test over a seeded agentRuns set passes; org-scoping enforced. DM UsagePage/OpenApiSpec to keep UsageRow identical. Out of scope (Main): the /api/usage route, schema edits." },
    { id: "OpenApiSpec",  description: "zod + openapi",      assignment: "Goal: schema-first contracts + a served-able OpenAPI object. Target: NEW files under src/contracts/ + NEW src/openapi-spec.ts only. Define Zod schemas for sessions/runs/secrets mirroring the current handlers (read src/index.ts) plus a Usage schema matching UsageRow. Builder returns a valid OpenAPI doc. Acceptance: typechecks; a test asserts the spec validates. DM RunsRoutes/UsageRepo to align field names. Do NOT delete src/openapi.ts or edit src/index.ts (Main)." },
    { id: "RunsRoutes",   description: "void /api/runs",     assignment: "Goal: port /api/runs to Void file-routing. Target: NEW routes/api/runs/*.ts only (template: routes/api/config.ts). Mirror the current /api/runs handlers (read src/index.ts) with identical response shapes; do NOT remove the originals (Main does the cutover) and do NOT touch WS/DO-forwarded routes. Acceptance: routes typecheck; shapes match the originals you read. DM OpenApiSpec to align the run schema." },
    { id: "RunEventSink", description: "durable event-sink", assignment: "Goal: tenant-data-boundary durable run event-sink (write+read path). Target: NEW src/lib/run-event-sink.ts only (+ unit test). Append/query over the EXISTING agent_run_events table (runId,tenantId,type,data,seq), tenant-scoped; follow .claude/skills/tenant-data-boundary/. Acceptance: typechecks; unit test for append+ordered-read passes; tenant isolation enforced. Out of scope (Main): wiring into the DO flush path; report a 1-paragraph plan for the other four design-pack slices." },
    { id: "UsagePage",    description: "settings/usage page", assignment: "Goal: settings/usage shows real numbers in real mode. Target: packages/chat/pages/settings/usage.tsx only. Consume UsageRow[] via the SDK contract; dual-mode (mock DEMO fallback vs real per VITE_CHAT_MODE). Acceptance: renders the frozen UsageRow[] shape; mock mode works now (real build-green after Main generates the SDK client). DM UsageRepo to keep the shape identical." },
  ],
})
```

After the branches land, do the Wave 2 list, then the single gate pass.
