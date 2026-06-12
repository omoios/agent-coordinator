# Void Route Inventory — the real HTTP surface of `src/index.ts`

**Status:** reference / correction. **Date:** 2026-06-04. **⛔ Void CP migration ABANDONED 2026-06-12 (WS6)** — this inventory of `src/index.ts`'s HTTP surface stays a useful reference, but the routes will NOT be moved to Void file-routing (entry stays `src/index.ts`; `routes/*` use additive-mount). See `docs/MASTER-FIX-PLAN.md` WS6.

## Why this exists

The Void migration plan (`docs/gaps-and-issues/details/void-migration.md`)
repeatedly frames the work as migrating **"21 REST endpoints."** That number is
stale and wrong on two counts:

1. **The live entry `src/index.ts` registers 57 HTTP routes**, not 21
   (counted by `app.get|post|put|patch|delete|all(...)` registrations — see the
   tables below).
2. The plan's own per-group tables (Groups **A–H**) enumerate **44** of those
   routes. So even the plan internally contradicts its "21" headline, **and** it
   omits **13 live routes** entirely (root/health, the `/api/models*` and
   `/api/provider-keys*` families, the GET half of `/api/me/github/repos`, the
   dev-gated `/health/db`, the already-scaffolded `/api/config`, and the three
   already-migrated `/api/runs*` pilot routes).

This file is the authoritative checklist that **replaces the "21" count**. Use
it to scope the migration: every route below must be accounted for, not 21.

> **Naming note:** the assignment referenced "groups A–F"; the plan actually
> defines **A–H** (G = WebSocket upgrades, H = GitHub + internal). This
> inventory uses the plan's real A–H scheme. Routes that do not appear in any
> plan table are tagged **`(not in plan)`** in Notes and assigned a best-fit
> group by their nature (auth/DB/DO/write profile).

## Counts

| Metric | Value |
|--------|-------|
| Total HTTP routes registered in `src/index.ts` | **57** |
| Enumerated in the plan's A–H group tables | 44 |
| **Missing from the plan's tables** | **13** |
| Migrated (live via Void file-routes today) | **3** — `/api/runs*` only |
| Remaining to migrate | 54 |

"Migrated = yes" is true **only** for `/api/runs`, `/api/runs/:id`, and
`POST /api/runs/:id/approval`: those handlers (`runsList` / `runGet` /
`runApproval`) live in `routes/api/runs/*` and are imported back into the Hono
app at `src/index.ts:1093–1095`. Everything else is still defined inline in
`src/index.ts`; the rest of `routes/` is additive scaffolding (`routes/api/config.ts`,
`routes/health*`) that is **not** yet wired into the live entry.

---

## Group A — Trivial scaffolding (no auth, no DB, no DO)

| Method | Path | Purpose | Group | Migrated? |
|--------|------|---------|-------|-----------|
| GET | `/` | Liveness string `agent-coordinator` | A `(not in plan)` | no |
| GET | `/health` | Static `{status:"ok"}` health probe | A `(not in plan)` | no |
| GET | `/openapi.json` | Serve generated OpenAPI doc (request-derived server URL) | A | no |
| GET | `/docs` | Scalar reference UI HTML for the OpenAPI spec | A | no |
| GET | `/api/config` | Public capability probe (email/password + GitHub-configured flags) | A `(not in plan; routes/api/config.ts scaffolded but not live)` | no |

## Group B — Low complexity, read-only (requireAuth, no DO)

| Method | Path | Purpose | Group | Migrated? |
|--------|------|---------|-------|-----------|
| ALL | `/api/auth/*` | Better Auth pass-through (sign-in/up, OAuth, org, api-key, optional Autumn billing) | B | no |
| GET | `/api/me` | Return resolved `{userId, organizationId}` | B | no |
| GET | `/api/me/github` | Is a GitHub account linked? (never returns token) | B | no |
| GET | `/api/me/github/installations` | List the org's connected GitHub App installations | B | no |
| GET | `/api/me/github/token` | Return the decrypted GitHub token (human session only) | B | no |
| GET | `/accept-invitation/:id` | HTML page completing an org invitation accept | B | no |

## Group C — Read, Postgres-over-Hyperdrive queries

| Method | Path | Purpose | Group | Migrated? |
|--------|------|---------|-------|-----------|
| GET | `/health/db` | Dev-only Hyperdrive connectivity probe (404 in prod) | C `(not in plan; dev-gated)` | no |
| GET | `/api/sessions` | List sessions for the caller's org | C | no |
| GET | `/api/sessions/:id` | Get a single session (org-scoped) | C | no |
| GET | `/api/runs` | List run-history records for the org | C `(not in plan; pilot)` | **yes** |
| GET | `/api/runs/:id` | Get a single run-history record | C `(not in plan; pilot)` | **yes** |
| GET | `/api/usage` | Org-scoped usage roll-up over `agent_runs` (totals + per-repo + per-key) | C | no |
| GET | `/api/audit` | Owner-only audit log query | C | no |
| GET | `/api/models` | Distinct model ids observed in `provider_usage` | C `(not in plan)` | no |
| GET | `/api/models/defaults` | The org's default model id (reserved tenant secret) | C `(not in plan)` | no |
| GET | `/api/provider-keys` | List which provider keys exist + when created (never values) | C `(not in plan)` | no |
| GET | `/api/secrets` | List tenant secret key names (optional repo/scope filters) | C | no |
| GET | `/api/environments` | List environment profiles (optional repo filter) | C | no |
| GET | `/api/environments/:id` | Get a single environment profile | C | no |
| GET | `/api/environments/:id/runs` | List setup/validation runs for a profile | C | no |
| GET | `/api/environments/:id/runs/:runId` | Single setup run + normalized event log | C | no |

## Group D — Write operations (audit + org-event pattern)

| Method | Path | Purpose | Group | Migrated? |
|--------|------|---------|-------|-----------|
| POST | `/api/runs/:id/approval` | Submit an approval decision for a run | D `(not in plan; pilot)` | **yes** |
| PATCH | `/api/sessions/:id` | Update session title/status | D | no |
| DELETE | `/api/sessions/:id` | Delete session + best-effort DO flush + audit + org event | D | no |
| PUT | `/api/models/defaults` | Persist the org's default model id (reserved tenant secret) | D `(not in plan)` | no |
| POST | `/api/provider-keys` | Store a provider API key (validated provider; value never logged) | D `(not in plan)` | no |
| POST | `/api/environments` | Create an environment profile + audit + org event | D | no |
| PUT | `/api/environments/:id` | Update an environment profile + audit | D | no |
| DELETE | `/api/environments/:id` | Delete an environment profile + audit | D | no |
| GET | `/api/environments/:id/secret-status` | Cross-repo secret reconciliation (key names only) | D | no |

## Group E — DO forwarding (`resolveSessionAndDo` → SessionDO)

| Method | Path | Purpose | Group | Migrated? |
|--------|------|---------|-------|-----------|
| POST | `/api/sessions/:id/ws` | Trigger WS upgrade forward to SessionDO | E | no |
| GET | `/api/sessions/:id/messages` | List messages (DO forward) | E | no |
| GET | `/api/sessions/:id/messages/:messageId` | Single message (DO forward) | E | no |
| GET | `/api/sessions/:id/messages/:messageId/events` | Message events (DO forward) | E | no |
| POST | `/api/sessions/:id/messages` | Inject a prompt/message (DO forward) | E | no |
| POST | `/api/sessions/:id/stop` | Stop the session (DO forward + `requireCapability`) | E | no |
| POST | `/api/sessions/:id/start` | Start/spawn the sandbox (DO forward) | E | no |
| POST | `/api/sessions/:id/smoke-test` | Trigger a smoke-test run (DO forward) | E | no |
| POST | `/api/sessions/:id/files` | Push a file into the sandbox (DO forward) | E | no |

## Group F — High complexity (mixed auth/DB/DO/audit/org-event)

| Method | Path | Purpose | Group | Migrated? |
|--------|------|---------|-------|-----------|
| POST | `/api/sessions` | Create session: entitlement, key-policy, DO init, audit, org event (~200 lines) | F | no |
| POST | `/api/me/api-key` | Mint a scoped api-key: scope resolution, policy persist, rollback, audit | F | no |
| GET | `/api/me/github/repos` | List the signed-in user's GitHub repos (shares `repos.ts` with F6) | F `(not in plan; GET half of repos.ts)` | no |
| POST | `/api/me/github/repos` | Create a GitHub repo owned by the signed-in user | F | no |
| PUT | `/api/secrets/:key` | Set a tenant secret: repo/scope validation, audit, org event | F | no |
| DELETE | `/api/secrets/:key` | Delete a tenant secret: scope validation + audit | F | no |
| POST | `/api/environments/:id/validate` | Dispatch a clean-sandbox validation (Modal job + HMAC token) | F | no |

## Group G — WebSocket upgrade routes (inline auth, NOT requireAuth)

| Method | Path | Purpose | Group | Migrated? |
|--------|------|---------|-------|-----------|
| GET | `/api/sessions/:id/ws` | Chat token stream: inline auth (key→Bearer→cookie) + RBAC + forward to SessionDO | G | no |
| GET | `/api/events/ws` | Org lifecycle stream: inline auth + forward to OrgEventsDO (`org:${orgId}`) | G | no |

## Group H — GitHub + internal endpoints (own auth schemes)

| Method | Path | Purpose | Group | Migrated? |
|--------|------|---------|-------|-----------|
| GET | `/api/github/setup` | Bind a GitHub App installation to the caller's org (relink guard, repo materialize, redirect) | H | no |
| POST | `/api/webhooks/github` | Inbound GitHub App webhook (HMAC over raw body; keeps entitlement fresh) | H | no |
| POST | `/internal/environment-validation-callback` | Modal HMAC callback recording validation run outcome | H | no |
| POST | `/api/inject-test-session` | Dev-only test session seeder (404 in prod) | H | no |

---

## Routes absent from the plan's A–H tables (the 13 the "21" — and even the 44 — miss)

These are live in `src/index.ts` but appear in **no** plan group table. They are
assigned a best-fit group above and tagged `(not in plan)`:

1. `GET /` — root liveness
2. `GET /health` — static health
3. `GET /api/config` — public capability probe (scaffold exists, not live)
4. `GET /health/db` — dev-only DB probe
5. `GET /api/me/github/repos` — GET half of `repos.ts` (plan F6 lists only POST)
6. `GET /api/runs` — pilot, already migrated
7. `GET /api/runs/:id` — pilot, already migrated
8. `POST /api/runs/:id/approval` — pilot, already migrated
9. `GET /api/models`
10. `GET /api/models/defaults`
11. `PUT /api/models/defaults`
12. `GET /api/provider-keys`
13. `POST /api/provider-keys`

The migration is not done until all **57** routes are either migrated to
`routes/` and wired into the live entry, or explicitly retired.
