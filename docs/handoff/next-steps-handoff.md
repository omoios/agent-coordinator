# Handoff — what to build next (single-terminal plan)

Date: 2026-06-02. Audience: one developer / one agent session driving the **sequential
task spine** (T1→T6) — using subagent fan-out *within* tasks and for research/review (see
the Execution playbook below). Each task below is self-contained, leaves the app working
and demoable, and ends at a clean stopping point so you can pause between tasks.

> **SUPERSEDED 2026-06-12.** This is a point-in-time plan written 2026-06-02. T1–T5 have
> since landed on `main` (durable runs, Run History API+SDK+page, the governed-run demo, and
> the LiteLLM/BYOK-strip gateway path). For current truth see `docs/decisions/current-state.md`
> and the evidence report `docs/handoff/claim-evidence-2026-06-12.md` (`npm run verify:claims`).
> The status cells below are annotated **(landed since)** where reality has moved past them.

Goal driving the order: **make the governance layer visible** so the platform can be
demoed to contracting prospects. The live coding agent already works (Tiers 1–2, and
Tier 3 spawn/stream/trace); the differentiator the design pack is organized around —
durable runs, accountability, cost attribution, secret-safe model access — is the part
that is still invisible. See `docs/design/agent-architecture-review/final-report.md` and
the prior analysis for the full argument.

---

## Status vs the architecture review (what landed — do NOT redo)

The review (`agent-architecture-review/final-report.md`) measured code against the
design pack and is now stale for the security/governance core. Delta against its 7
recommended slices:

| # | Slice (review) | Then | Now | Next here |
|---|---|---|---|---|
| 1 | GitHub org→repo entitlement | missing (cross-tenant write-token path) | **Done** (shadow/enforce); `isRepoEntitled`, `github_installation`/`installation_repository`, Setup+webhook, cache keyed by `installationId` | — |
| 2 | Prod debug gate + secret audit | fragile gate; unaudited | **Done**; `=== "1"` gate, `SECRET_*`/`INSTALLATION_*`/`ENTITLEMENT_DENIED` audited, `?action=state` redacts token hash | — |
| 3 | API-key scopes + rate limit | none; rate-limit off; never-expire | **Mostly done**; taxonomy + AND-subset guard, least-priv defaults, no escalation, rate-limit on, 90-day expiry | open: per-key `allowed_repos`/budget/concurrency |
| 4 | Durable run record (Postgres) | no Postgres | **Done (landed since)** — `agent_runs`+`agent_run_events` in `src/db/pg/schema.ts`; `flushRunToPostgres` flushes on every terminal transition | ~~T1~~ |
| 5 | Run History page | absent | **Done (landed since)** — `GET /api/runs(/:id)`, SDK `client.runs`, web `Runs`/`RunDetail` pages | ~~T2 + T3~~ |
| 6 | LiteLLM gateway + virtual keys | raw BYOK injected | **Wired (landed since)** — `doSpawn` mints a run-scoped key + injects `OPENAI_BASE_URL`; `stripProviderSecrets` removes raw BYOK when `LITELLM_STRIP_BYOK=1` | ~~T5~~ |
| 7 | SandboxProvider adapter | missing | **Not started** (Modal hardwired) | later |

New since the review: `packages/devtools` (local pg+LiteLLM), `packages/deploy`
(deploy CLI), the `security-designs/` doc set, and the entitlement rollout is
deployed in **shadow** (see `security-designs/entitlement-runbook.md`).

**The remaining gap is concentrated in exactly three places — all the visible differentiator:**
1. No durable run object → no Run History / cost attribution / audit reconstruction (Postgres proven but empty) → **T1–T3**.
2. Raw BYOK still enters the sandbox → the security-engineer red flag persists (gateway exists only in dev) → **T5**.
3. 4 of 5 product pages still missing → the governance UX the pack calls "the product" is still invisible → **T3, T6**.

## Why this order (actors × wow-factor)

Top underserved, high-value actors (`01-product/actor-map.md`): Security Engineer (10),
Backend Developer (10), DevEx/Platform (9.5), API-first Devtool (9), Agency (8.5). The
order below maximizes wow-per-effort for contracting demos:
- **T1–T3 — durable run + Run History**: the single most persuasive artifact, convincing
  DevEx + Agency + Security + EM at once ("every run has tenant, repo, actor/key, status,
  cost, PR, trace"). The Postgres pipeline is already proven, so this is mostly wiring.
- **T4 — scripted one-API-call governed run** (wow #3): nearly free given SDK + scoped keys
  + streaming already work; the API-first "embed in your product" pitch.
- **T5 — LiteLLM gateway into spawn** (wow #5): the Security Engineer's litmus test — raw
  BYOK never enters the sandbox. Dev stack built; this is wiring + removal.
- **T6 — Diff/PR review + approval checkpoint** (wow #1/#9): the DevEx/EM "trust what's
  pushed to GitHub" story.

Net: T1–T4 are cheap and immediately demoable; T5 de-risks the most-cited security
objection. Together they make 4 of the 5 product pages real — the "don't ship only a chat
page" thesis (`01-product/product-thesis.md`).

---

## 0. Ground truth (read this first)

Since the architecture review (`docs/design/agent-architecture-review/`, written before
this work) the **security/governance core landed**. Do **not** re-do these:

- **GitHub org→repo entitlement** — done (shadow/enforce). `isRepoEntitled`, tables
  `github_installation` + `installation_repository` (`src/db/pg/app-schema.ts`),
  Setup-URL binding + webhook (`src/index.ts:1354,1488`), checked at create *and* spawn
  (`src/do/session-do.ts:1484`), token cache now keyed by `installationId`
  (`src/lib/github-token-resolver.ts:150`). Toggle: `ENTITLEMENT_ENFORCE` (default shadow).
- **Prod debug-action gate + secret/installation audit** — done. Positive `=== "1"` gate
  (`src/lib/debug-action-gate.ts:30`); `SECRET_*`, `ENTITLEMENT_DENIED`,
  `INSTALLATION_*` written to `audit_log`; `?action=state` redacts `auth_token_hash`.
- **API-key scopes + restrictions** — mostly done. Taxonomy + AND-subset guard
  (`src/lib/require-scope.ts`), least-privilege default scopes, no privilege escalation
  (`src/index.ts:372`), rate-limit enabled (`src/lib/auth.ts:65`), default 90-day expiry
  (`src/index.ts:380`). Still open: **per-key** `allowed_repos`/budget/concurrency.

Seams opened but **NOT yet load-bearing** (this is where the remaining gap is):

- **Postgres** — decided (Neon + Hyperdrive). **(landed since)** `agent_runs`/`agent_run_events`/
  `agent_run_approvals` now exist (`src/db/pg/schema.ts`); `flushRunToPostgres`
  (`src/do/session/run-record.ts`) flushes the run on every terminal transition. Runs no
  longer die with the DO.
- **LiteLLM gateway** — env wired (`LITELLM_BASE_URL`/`LITELLM_MASTER_KEY`).
  **(landed since)** `doSpawn` mints a run-scoped virtual key via `gateway.mintRunKey()`
  (`src/lib/litellm.ts:mintRunVirtualKey` → `/key/generate`) and injects `OPENAI_BASE_URL`;
  `stripProviderSecrets` removes raw provider keys when `LITELLM_STRIP_BYOK=1`.

Still open (per the live evidence report): per-key `allowed_repos`/budget/concurrency,
Diff-PR/Agent-Rules/Init pages, the Modal→SandboxProvider cloud swap, evals.

### Where things live
- Control plane Worker: `src/index.ts` (routes), `src/do/session-do.ts` (per-session DO).
- D1 (app metadata): `src/db/pg/app-schema.ts` → `session_index`, `audit_log`,
  `tenant_secret`, `provider_usage`, `github_installation`, `installation_repository`.
- Postgres (authoritative metadata, the new home for runs): `src/db/pg/{client,schema}.ts`,
  migrations in `drizzle-pg/`.
- DO private SQLite (authoritative-but-ephemeral run data): `session`, `messages`,
  `events`, `artifacts`, `participants` (`src/do/session-do.ts:82-163`).
- SDK: `packages/sdk/src/{client,sessions,secrets,auth}.ts`.
- Web UI (live): `packages/web`. Polished chat (mock-first): `packages/chat`.

### Commands you will use
```bash
npm test                  # vitest run (Workers pool)
npm run typecheck         # tsc --noEmit
npm run acdev             # bring up local Postgres (pg0:5440) + LiteLLM (:4000)
npm run pg:generate       # generate Postgres migration from src/db/pg/schema.ts
npm run pg:migrate:local  # apply pg migrations to the local pg0 instance
npm run dev               # wrangler dev (then GET /health/db proves Hyperdrive→PG)
```

---

## 1. The plan (do these in order)

> Rule for every task: leave the app green (`npm test` + `npm run typecheck`) and
> demoable before moving on. Do **not** break the "scope-less key = grandfathered full
> access" contract (`require-scope.ts:48`) or the fail-closed `resolveContext`.

### T1 — Durable run record (the keystone)

**Goal:** a run's metadata + event log survive DO hibernation/reclamation and are
queryable per org from Postgres. This unblocks T2/T3 and all later governance.

**Decision for v1:** treat **run == session** (1:1). The whole stack is session-centric;
message-level sub-runs can be added later without breaking the table. Record this in an
ADR comment in `src/db/pg/schema.ts`.

**Files:**
- `src/db/pg/schema.ts` — add `agent_runs` and `agent_run_events` (drop the `setup_check`
  seed table). Minimum columns, indexed on `tenant_id`, `run_id`, `api_key_id`, `trace_id`
  (per `docs/design/background-agent-platform/12-data-models/conceptual-schema.md`):
  - `agent_runs`: `run_id (= session id) PK, tenant_id (organization_id), repo_owner,
    repo_name, base_branch, actor_user_id, api_key_id, status, pr_url, tests_status,
    runtime_ms, model_spend_usd, sandbox_provider ('modal'), trace_id, created_at,
    updated_at`.
  - `agent_run_events`: `id PK, run_id FK, tenant_id, type, data (jsonb/text), seq,
    created_at`.
- `src/index.ts` `POST /api/sessions` (~line 728) — capture the initiating principal's
  **api_key_id** (the resolved key id from `requireAuth`) and pass it into the session so
  cost/attribution can later resolve to the key, not just the org. Thread it into the DO
  the same way `installation_id` is threaded.
- `src/do/session-do.ts` — add a `flushRunToPostgres()` helper using `withPgDb(...)`
  (see `src/db/pg/client.ts`) and call it on **terminal transitions**: `execution.complete`,
  `POST /stop`, `DELETE`. Upsert the `agent_runs` row (status, runtime, `total_cost` →
  `model_spend_usd`, pr_url from the push/PR event) and append unflushed `events` to
  `agent_run_events`. Source data already exists: `session` row, `events` table,
  `session.total_cost`, and D1 `provider_usage`.

**Why:** the single largest remaining divergence from the pack. Without it there is no Run
History, no cost attribution, no audit reconstruction beyond DO lifetime
(`gaps-and-risks.md` §Data boundary).

**Steps:**
1. `npm run acdev` (Postgres + LiteLLM up).
2. Edit `src/db/pg/schema.ts`; `npm run pg:generate` → review SQL in `drizzle-pg/`;
   `npm run pg:migrate:local`.
3. Add `withPgDb` flush in the DO; thread `api_key_id` from create.
4. Add a unit test asserting a completed/stopped session writes an `agent_runs` row and
   its events (mock/seed the DO, assert via `withPgDb`).

**Acceptance:** stop or complete a session locally → an `agent_runs` row + its events are
queryable in pg0 after the DO goes idle; `model_spend_usd` is populated; `api_key_id` is
set when the run was created via an API key. Existing live streaming is unchanged.

**Verify:** `npm test`, `npm run typecheck`, and a manual `psql`/`/health/db`-style query
(or a throwaway `withPgDb` script) showing the row.

**Landmine:** the DO has **no migration runner** — it does `CREATE TABLE IF NOT EXISTS` +
one-off `ALTER` (`session-do.ts:68-76`). The flush must be tolerant of partial state and
must **never block or fail the live run** (wrap in try/catch + structured log, like the
existing audit calls).

---

### T2 — Run History read API + SDK `runs` resource

**Goal:** a tenant-scoped way to list/read runs over the wire.

**Files:**
- `src/index.ts` — `GET /api/runs` (list, org-scoped via `resolveContext`, `requireScope`
  with a new `runs:read` scope — add it to `KNOWN_SCOPES` in `require-scope.ts` and to
  `DEFAULT_SCOPES`) and `GET /api/runs/:id`. Read from Postgres `agent_runs`
  (+ `agent_run_events` for the detail view).
- `packages/sdk/src/runs.ts` — new `RunsResource` mirroring `sessions.ts`
  (`list()`, `get(id)`, `fetch(id)`); register it in `client.ts:42-67` like `sessions`.
- `packages/sdk/src/types.ts` — `RunRow` type.

**Why:** the SDK object model is still `sessions`+`secrets`+`auth` only
(`packages/sdk/src/client.ts:42`); the pack's accountability surface needs a runs API.

**Acceptance:** `client.runs.list()` returns the rows from T1, tenant-scoped; an out-of-org
key sees nothing; `runs:read` is enforced for scoped keys (grandfathered keys still pass).

**Verify:** `npm test` (add an SDK + route test), `npm run typecheck`.

---

### T3 — Run History page (first visible governance surface)

**Goal:** operators see a table of runs: Run ID, repo, env, actor/key, status, PR, runtime,
model spend, provider, created-at — per `docs/design/.../01-product/page-flows/run-history.md`.

**Files:** `packages/web` — new route + table component reading `client.runs.list()`;
add it to `packages/web/src/router.tsx`. Handle the empty state.

**Why:** this is the artifact that convinces the top underserved actors (DevEx, Agency,
Security Engineer) — it turns the working-but-invisible runs into a product they can see.

**Acceptance:** a real local run appears in the table with cost attributed to the
initiating key; empty state renders; the page is tenant-scoped (no cross-org leakage).

**Verify:** `npm run dev` + the web dev server; click through; `npm test`.

> **Checkpoint:** T1–T3 together = a demoable governance product. Good place to stop and
> show someone.

---

### T4 — Scripted "one API call → governed run" demo (cheap, high wow)

**Goal:** a copy-pasteable snippet that mints a scoped key, calls the SDK to create a run,
streams events, and links the trace + the Run History row. This is the API-first pitch
(wow moment #3) and it's ~90% built already.

**Files:** `scripts/demo/` (alongside the existing `run-mock.sh`/`run-local.sh`) — a small
Node script using `packages/sdk` against the local or deployed worker; a short README
section. No new platform code should be required; if it is, that's a gap to note.

**Acceptance:** running the script from a clean shell prints a run id, streams agent output,
and the same run shows up in the T3 page with its cost and trace id.

**Verify:** run the script end-to-end against `npm run dev` (Tier 1/2 from
`docs/demo.md`).

---

### T5 — Wire LiteLLM gateway into spawn (the security story)

**Goal:** **no raw BYOK provider key ever enters the sandbox.** The sandbox receives a
short-lived, run-scoped LiteLLM virtual key + `OPENAI_BASE_URL` pointing at the gateway.
This is wow moment #5 and the Security Engineer's (actor bias 10) litmus test.

**Files:**
- `src/do/session-do.ts` `doSpawn` (~1494-1534) — before building `systemVars`, mint a
  run-scoped virtual key from LiteLLM (`LITELLM_BASE_URL`/`LITELLM_MASTER_KEY`), inject
  `OPENAI_BASE_URL` + the virtual key, and **stop injecting raw provider secrets**
  (`ANTHROPIC_API_KEY`/`OPENAI_API_KEY`/…) from `fetchTenantSecrets`. Revoke the virtual
  key on stop/cleanup.
- `packages/sandbox-runtime` — point the agent's model client at `OPENAI_BASE_URL`
  (the local stack + mint flow already exist in `packages/devtools` as the reference).
- Provider keys move to a model-provider-keys concept behind the gateway (the web Secrets
  page currently *invites* raw provider keys — `packages/web/src/routes/Secrets.tsx` — flag
  for follow-up).

**Why:** the most serious confirmed exposure in the review (`final-report.md` security §,
`gaps-and-risks.md` §Secrets/BYOK). The dev stack is built; this is the wiring + removal.

**Acceptance:** spawn a sandbox locally → its env contains a virtual key + `OPENAI_BASE_URL`
and **no** raw provider key; a model call routes through LiteLLM and is attributable to the
run; cancellation revokes the virtual key.

**Verify:** `npm run acdev` (LiteLLM up), spawn locally, inspect injected env (log key
*names* only, never values — match the existing `secrets.injected` pattern), confirm a
completion via the virtual key. `npm test` for any new unit logic.

**Landmine:** keep the GitHub installation-token path (short-lived, already correct) — only
the **model** credential path changes here.

---

### T6 — (Stretch) Diff/PR Review page + approval card

After T1–T5, the next visible wins are the Diff/PR Review page
(`page-flows/diff-pr-review.md`, wow #1) and a policy-aware approval card / approve-reject
command channel (wow #9). These need an approvals model and PR-event surfacing; scope them
only once T1–T5 are solid.

---

## Execution playbook — parallel, effective, thorough

The task spine T1→T6 is **sequential by dependency** (T2 needs T1's `agent_runs`; T3 needs
T2's API; …) — do **not** run the tasks themselves in parallel. But *within* a task and for
research/review/verification, lean hard on the harness fan-out. Mechanisms:

- **`task` swarms (parallel delegation).** Batch N self-contained items, one agent type,
  run concurrently (`task.maxConcurrency`). Agent types: `explore` (read-only scout),
  `plan`, `reviewer` (`report_finding`), `designer` (UI), `oracle` (senior consult/impl),
  `librarian` (source-grounded API research), `task`/`quick_task` (workers). Outputs at
  `agent://<id>`. For **concurrent edits**, pass `isolated: true` (git worktree/patch/branch
  per worker, merged back) so workers don't clobber each other.
- **`eval` workflows (deterministic orchestration — the `workflow` keyword).** Python/JS
  cells with `agent(prompt, schema=…)`, `parallel(thunks, concurrency)`,
  `pipeline(items, *stages)`, `llm(prompt)`. Use for scout→synthesize, review-by-dimension
  → adversarial-verify-each-finding, loop-until-dry discovery, judge panels. `schema=`
  forces structured output you branch on.
- **`irc` coordination (the supervisor / "babysitter" pattern).** Concurrent agents message
  each other (`list`/`send`, `awaitReply`); a supervisor dispatches workers, watches
  progress, course-corrects, and resolves collisions live instead of a rigid waterfall.
  (Main-agent IRC needs async mode.)

How this maps onto T1–T6:
- **Scout first (every task):** fan out `explore` agents to map the surface before editing
  (T1: DO flush points in `session-do.ts`, the `provider_usage` / `session.total_cost`
  sources, `src/db/pg/client.ts`). Parallel reads → one structured map.
- **T1 (durable run):** the core (schema → migration → flush) edits `session-do.ts`, a hot
  shared file — keep it in **one** agent. Fan out only the scout, the schema ADR comment,
  and the test.
- **T2 (API+SDK):** once T1's columns are fixed, `GET /api/runs` (index.ts), `RunsResource`
  (sdk), and `RunRow` are near-independent → a small `isolated` swarm, or just do them
  sequentially (they're quick).
- **T3 (web page):** `designer` agent for the table; independent once the SDK shape is set.
- **T5 (LiteLLM):** touches `session-do.ts` `doSpawn` again → **one** agent; fan out only
  the `sandbox-runtime` change + tests.
- **Verify (every task):** fan out a `reviewer` + an adversarial verify pass before
  declaring done; then run the gates yourself.

Repo-specific caveats (learned the hard way):
- **Hot shared files** — `src/do/session-do.ts` and `src/index.ts` are touched by several
  tasks. Never let two un-sandboxed subagents edit the same file; sequence those edits or
  use `isolated: true` + merge.
- **Subagents skip gates** — workers don't lint/format/verify. Run `npm test` +
  `npm run typecheck` **once** yourself across the union of changes.
- **Don't fan out the dependency spine** — parallelism is *within* a task and for
  research/review, not across dependent tasks.
- **Non-blocking** — keep the flush/audit `try/catch` pattern; orchestration must never
  block or fail the live run.

---

## 2. Guardrails (single terminal)

- Sequential **task spine**: finish each task green before the next — T1→T6 each consumes
  the previous task's output (don't start T2 before T1's flush is proven). Parallelize
  *within* a task and for research/review only (Execution playbook), never the spine.
- **Never** weaken: fail-closed `resolveContext`, DO-ID tenant isolation
  (`${orgId}:${sessionId}`), grandfathered scope-less keys, the positive `=== "1"` dev gate.
- Audit + flush calls must be best-effort (try/catch + log), never blocking the live run —
  copy the existing `try { audit } catch {}` pattern (`src/index.ts:781-792`).
- Log secret/key **names** only, never values (`session-do.ts:1511`).
- Run only the tests you touched plus the suite (`npm test`); don't add mocks for the data
  plane — use the local `acdev` stack for integration checks.

## 3. Pointers
- Why this order / actors / wow moments: `docs/design/agent-architecture-review/`
  (`final-report.md`, `recommended-next-slices.md`, `gaps-and-risks.md`) and
  `docs/design/background-agent-platform/01-product/` (`actor-map.md`,
  `demo-wow-moments.md`, `product-thesis.md`, `page-flows/`).
- Data model target: `docs/design/background-agent-platform/12-data-models/conceptual-schema.md`.
- Roadmap framing (every phase ships a complete app):
  `docs/design/background-agent-platform/14-iteration-plan/iterative-complete-app-roadmap.md`.
- Decisions already signed off (entitlement + scopes): `docs/design/security-designs/decisions-for-kevin.md`.
- Local dev / demo tiers: `npm run acdev`, `docs/demo.md`, `docs/getting-started.md`.
