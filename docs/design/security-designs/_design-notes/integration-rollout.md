# Design notes: Integration & rollout: GitHub-installation entitlement + API-key scopes on the run-creation path

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.


## Summary
Today the run-creation path authenticates and resolves a tenant correctly, but two authorization gates are missing: there is no check that the caller's API key is *allowed* to create runs (no scopes), and no check that the org is *entitled* to the repo it names (any authenticated org can pass arbitrary repo_owner/repo_name to POST /api/sessions, and spawnSandbox mints a contents:write/pull_requests:write installation token by looking the installation up *by repo* with no org binding — a cross-tenant push capability). The two specialist designs compose into one ordered gate that lives almost entirely in the Worker: authenticated -> tenant resolved -> key scope (sessions:write) -> repo entitlement (org's GitHub App installation covers the repo) -> create session row -> DO /init (now carrying the trusted installation_id) -> /start -> spawnSandbox mints the token with that *explicit* installation_id. The DO must never re-derive entitlement or accept a caller-supplied installation_id; it trusts only the /init payload from the Worker that already authorized (the __init debug action is already prod-gated, closing the obvious bypass). Scopes need no migration — the generated `apikey` table already has a `permissions` column and Better Auth's apiKey plugin natively verifies a resource->actions map. Entitlement needs one new D1 table (`github_installation`) plus a webhook handler and a new `GITHUB_WEBHOOK_SECRET`. Ship it in four independently-reversible phases, each deployable behind a flag and runnable in shadow/log-only mode before it denies anything, so no existing key or session is ever locked out at deploy time.

## Full notes
# Integration & Rollout Design — Entitlement + Scopes on the Run-Creation Path

## 0. Where we are today (verified)

Run creation path, current code:

1. `POST /api/sessions` → `requireAuth(c)` (src/index.ts:598 → src/index.ts:120). Sets `userId`/`organizationId`. Precedence x-api-key → Bearer(session.token) → cookie. The x-api-key branch reads only `referenceId` + `metadata.organizationId` (src/index.ts:144-177) and **discards `permissions`**, re-checking org membership every call.
2. Body validation (src/index.ts:617-627): `title` required; `repo_owner`/`repo_name` optional but both-or-neither. **No check that the org may use that repo.**
3. `repo.create(...)` writes `session_index` (src/index.ts:632).
4. If repo present, Worker calls DO `POST http://do/init` (src/index.ts:643-659) with `{session_id, organization_id, title, repo_owner, repo_name, base_branch, model, reasoning_effort}` → `handleSessionInit` (session-do.ts:1983) `INSERT OR REPLACE INTO session`.
5. Later `POST /api/sessions/:id/start` (src/index.ts:404) → `resolveSessionAndDo` (calls `requireAuth` + org match, src/index.ts:343-349) → DO `handleStart` (session-do.ts:2130) → `spawnSandbox` (session-do.ts:1369).
6. `doSpawn` (session-do.ts:1385): if `GITHUB_APP_ID`+`GITHUB_APP_PRIVATE_KEY`, calls `resolveInstallationToken(credentials, {owner: session.repo_owner, repo: session.repo_name})` with **no installationId** (session-do.ts:1428-1432). The resolver then looks up the installation **by repo** (github-token-resolver.ts:228-247) and mints `contents:write, metadata:read, pull_requests:write` (lines 261-265). The per-isolate token cache is keyed `owner/repo` (line 147) — safe today because the DO is per-session, but it is a *capability* keyed only by repo identity, with no org in the key.

The gap: **any authenticated org can name any public-or-app-installed repo and obtain a write-scoped token to it.** That is the cross-tenant escalation this design closes.

Two debug surfaces already hardened: `?action=__init` and friends are 404 in prod via `isProductionBlockedDebugAction` (debug-action-gate.ts:38, called session-do.ts:699). The `/ws` route forwards the raw query string, so that gate is the only thing standing between a tenant and `__init`. Keep it.

## 1. The combined check ORDER (maps to run-creation-safety-checklist.md + api-key-spawn-flow.md)

Ordered gate at run creation, with the pack step it satisfies and the exact code location it lands in:

| # | Check | Pack step | Lives in | Code anchor |
|---|-------|-----------|----------|-------------|
| 1 | Authenticated (key hash / session valid) | spawn-flow 1; checklist "authenticated" | Worker | `requireAuth` src/index.ts:120 |
| 2 | Tenant resolved (single resolver, fail-closed) | spawn-flow 2; checklist "tenant resolved" | Worker | `resolveContext` / membership re-check src/index.ts:160-177 |
| 3 | Key status + not expired | spawn-flow 3 | Worker (Better Auth) | `verifyApiKey` already enforces `enabled`/`expiresAt` |
| 4 | **Key scope: `sessions:write`** | spawn-flow 4 (Check scopes); checklist "agent mode allowed" | Worker | NEW — in `POST /api/sessions` after requireAuth, src/index.ts:599 |
| 5 | **Repo entitlement: org installation covers repo** | spawn-flow 5 (repo restrictions); checklist "repo access allowed" | Worker | NEW — `requireRepoEntitlement(orgId, owner, name)` after body validation, src/index.ts:627 |
| 6 | Budget / rate limit | spawn-flow 6 | Worker (Better Auth rate limit, 1000/min) | auth.ts:65 (budgets = later) |
| 7 | Create session | spawn-flow 7 | Worker | `repo.create` src/index.ts:632 |
| 8 | Pass trusted `installation_id` to DO | enables step 12 | Worker→DO | `/init` payload src/index.ts:649 (ADD `installation_id`) |
| 9 | Spawn: mint GitHub token with explicit installation_id | spawn-flow 12 ("GitHub token scoped"); checklist "github token scoped" | DO | `doSpawn` session-do.ts:1428 (pass `installationId`) |
| — | Audit event | checklist "audit event written" | Worker | `audit.log` src/index.ts:668 (add scope/entitlement actions) |

**Worker vs DO split — and why:**
- Steps 1-8 are **Worker-only**. The Worker is the trust boundary that sees the real credential and the D1 entitlement tables. It is the one place that can authoritatively answer "is this org entitled to this repo, and may this key create runs."
- Step 9 is **DO-only** but is *not* a re-decision. The DO already trusts the Worker for org identity (it's baked into the DO id `${orgId}:${sessionId}`). The DO mints the token using the `installation_id` the Worker handed it — it does not look entitlement up again, and it must not accept an installation_id from any untrusted path.
- Rationale: the DO has no D1 binding for the entitlement tables in its hot path and no view of the API key; duplicating the check there would mean two sources of truth. The pack's rule ("Backend decides permissions", permission-model.md:27) is satisfied by deciding once, in the Worker, and *carrying* the decision forward.

The `/start` and `/ws` paths re-run `requireAuth` + org match (resolveSessionAndDo src/index.ts:343, ws inline src/index.ts:485-573) but do **not** re-check scope/entitlement — by design. Entitlement is decided at *creation*; `/start` acts on an already-authorized session row. (If we want defense-in-depth, `/start` can re-assert entitlement cheaply since the session row carries repo_owner/repo_name — see Decision E.)

## 2. How the DO gets the trusted installation_id (without re-deriving)

The Worker resolves `installation_id` during step 5 (entitlement lookup returns the row that *proves* entitlement, which already contains the installation id) and threads it into the `/init` payload:

```ts
// src/index.ts ~649, add to the /init body:
installation_id: entitlement.installationId,   // number, trusted, from D1
repo_id: entitlement.repoId ?? null,           // GitHub numeric repo id (optional, future-proof)
```

DO changes:
- `handleSessionInit` (session-do.ts:1983) accepts `installation_id?: number` and `repo_id?: string`, persists into the `session` SQLite row. The table already has a `repo_id` column (session-do.ts:81); add `installation_id INTEGER` to `initSchema()` (session-do.ts:75) — DO SQLite is recreated idempotently every constructor, so this is a free schema add, **no D1 migration**.
- `doSpawn` (session-do.ts:1428) builds the context as `{owner, repo, installationId: session.installation_id ?? undefined}`. When present, the resolver hits `/app/installations/{id}/access_tokens` directly (github-token-resolver.ts:225-227) and **skips the by-repo lookup** — the token is now bound to the org's installation, not to whoever happens to have the App on that repo.

**Trust rules (must hold):**
- The DO accepts `installation_id` **only** from `POST /init` (the production, Worker-authorized path) and from `__init` (already prod-gated to 404). It must never read it from a client WS frame or a `?` query param.
- Graceful fallback during rollout: if `installation_id` is absent (grandfathered session created before Phase 2), `doSpawn` keeps today's by-repo behavior. This is what makes Phase 3 reversible.
- Cache note: once installation_id flows through, prefer keying the resolver cache by `installationId` (or `installationId:owner/repo`) rather than bare `owner/repo` (github-token-resolver.ts:147). Today it's safe (per-session DO) but the bare-repo key is a latent footgun if the resolver is ever reused across orgs (e.g. a future shared warmer). Low priority; note it.

## 3. Data model

### 3a. API-key scopes — NO migration, NO auth:generate

The generated `apikey` table already has `permissions TEXT` (auth-schema.ts:127, migration 0004 line 22) and Better Auth's apiKey plugin (v1.6.9) natively:
- accepts `permissions` (a `Record<string, string[]>`, resource→actions) on `createApiKey` (server-only), with an `opts.permissions.defaultPermissions` hook;
- accepts `permissions` on `verifyApiKey` body and runs `role(apiKeyPermissions).authorize(required)` server-side (index.mjs:1667-1670);
- returns parsed `permissions` on the verify result (index.mjs:1834).

So scopes are **config + code**, not schema. Scope vocabulary (subset of key-scopes-and-restrictions.md, namespaced to today's surface):

```txt
sessions:write    # create/start/stop/delete a run (maps pack agents:runs:create/cancel)
sessions:read     # list/get/messages/events
secrets:write     # manage tenant_secret
secrets:read
```

Map current routes → required scope (enforced in Phase 3):
- `POST /api/sessions`, `/start`, `/stop`, `DELETE /api/sessions/:id`, `POST .../messages`, `/files` → `sessions:write`
- `GET /api/sessions*`, `/messages`, `/events` → `sessions:read`
- `/api/secrets*` → `secrets:read|write`

### 3b. GitHub installation entitlement — ONE new D1 table

Drizzle (sqlite-core now; pg-core port noted). Add to src/db/app-schema.ts:

```ts
export const githubInstallation = sqliteTable(
  "github_installation",
  {
    id: text("id").primaryKey(),                         // our uuid
    installationId: integer("installation_id").notNull(),// GitHub installation id (trusted token minting key)
    organizationId: text("organization_id").notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    accountLogin: text("account_login").notNull(),       // GitHub org/user login the App is installed on
    accountType: text("account_type").notNull(),         // "Organization" | "User"
    repositorySelection: text("repository_selection").notNull(), // "all" | "selected"
    suspendedAt: integer("suspended_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .$onUpdate(() => new Date()).notNull(),
  },
  (t) => [
    uniqueIndex("github_installation_installation_id_uidx").on(t.installationId),
    index("github_installation_org_idx").on(t.organizationId),
  ],
);

export const githubInstallationRepo = sqliteTable(
  "github_installation_repo",
  {
    id: text("id").primaryKey(),
    installationId: integer("installation_id").notNull(),// FK by GitHub installation id
    organizationId: text("organization_id").notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    repoOwner: text("repo_owner").notNull(),
    repoName: text("repo_name").notNull(),
    repoId: text("repo_id"),                             // GitHub numeric repo id (string for portability)
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`).notNull(),
  },
  (t) => [
    uniqueIndex("github_installation_repo_uidx").on(t.organizationId, t.repoOwner, t.repoName),
    index("github_installation_repo_inst_idx").on(t.installationId),
  ],
);
```

Why two tables: the pack's conceptual-schema.md lists both `github_installations` and `repositories`. `github_installation` is the source of truth for "which org, which installation, all-vs-selected"; `github_installation_repo` materializes the selected-repo list so entitlement is a single indexed lookup. For `repository_selection = "all"` we store no repo rows and the entitlement check passes for any repo under `account_login` (see Decision C for the all-repos risk).

**Entitlement query** (`requireRepoEntitlement`, new src/lib/github-installation-repo.ts):
```sql
-- 1) find the org's installation(s)
SELECT installation_id, repository_selection, account_login, suspended_at
  FROM github_installation WHERE organization_id = ?1 AND suspended_at IS NULL;
-- 2a) if repository_selection='all' AND account_login = owner -> entitled, installationId = that
-- 2b) else require an explicit row:
SELECT installation_id, repo_id FROM github_installation_repo
  WHERE organization_id = ?1 AND repo_owner = ?2 AND repo_name = ?3;
```
Returns `{installationId, repoId}` on success; throws/denies on miss.

### 3c. pg-core / Hyperdrive port note

The pack (postgres-and-d1-data-boundary.md, conceptual-schema.md) puts these in Postgres long-term. Because Void supports Postgres via Hyperdrive as a dialect flip, define the tables so the port is mechanical: identical column names, swap `sqliteTable`→`pgTable`, `integer timestamp_ms`→`timestamptz`, `text id`→`uuid`/`text`. Keep `installation_id` an integer in both. The entitlement *query* is dialect-neutral SQL. No code outside the schema module and the repo module should care which dialect is live.

## 4. Migration sketch (hand-authored to match db:generate, given the drifted journal)

The journal (drizzle/meta/_journal.json) lists 0000-0003 then jumps to 0007 — 0004/0005/0006/0008 are hand-authored and intentionally absent from the journal (per CLAUDE.md + prior 0008). Continue that pattern: author `drizzle/0009_github_installation.sql` by hand, matching `db:generate` output style (backtick-quoted idents, `--> statement-breakpoint`). No scopes migration (column exists).

```sql
CREATE TABLE `github_installation` (
	`id` text PRIMARY KEY NOT NULL,
	`installation_id` integer NOT NULL,
	`organization_id` text NOT NULL,
	`account_login` text NOT NULL,
	`account_type` text NOT NULL,
	`repository_selection` text NOT NULL,
	`suspended_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `github_installation_installation_id_uidx` ON `github_installation` (`installation_id`);--> statement-breakpoint
CREATE INDEX `github_installation_org_idx` ON `github_installation` (`organization_id`);--> statement-breakpoint
CREATE TABLE `github_installation_repo` (
	`id` text PRIMARY KEY NOT NULL,
	`installation_id` integer NOT NULL,
	`organization_id` text NOT NULL,
	`repo_owner` text NOT NULL,
	`repo_name` text NOT NULL,
	`repo_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `github_installation_repo_uidx` ON `github_installation_repo` (`organization_id`,`repo_owner`,`repo_name`);--> statement-breakpoint
CREATE INDEX `github_installation_repo_inst_idx` ON `github_installation_repo` (`installation_id`);
```

Tests pick it up automatically: vitest.config.ts runs `readD1Migrations('./drizzle')` by glob, so the new .sql applies in the Workers isolate with no extra wiring (CLAUDE.md "Testing"). The legacy `SCHEMA_SQL` inline blob in route.test.ts does NOT need these tables unless a test exercises entitlement — new tests should rely on the auto-applied migration.

## 5. Webhook handler + config

New route `POST /api/webhooks/github` (src/index.ts, before the catch-alls; new module src/lib/github-webhook.ts). It is **unauthenticated by requireAuth** (GitHub calls it) but authenticated by HMAC:
- Verify `X-Hub-Signature-256` = `sha256=` + HMAC-SHA256(`GITHUB_WEBHOOK_SECRET`, rawBody), constant-time compare (reuse the crypto patterns already in the repo; same family as generateModalToken HMAC).
- Reject if `X-GitHub-Hook-Installation-Target-ID` != `GITHUB_APP_ID` (defense in depth).
- Handle events:
  - `installation` (created/deleted/suspend/unsuspend): upsert/soft-delete `github_installation`.
  - `installation_repositories` (added/removed): sync `github_installation_repo`.
- **Org binding (the one hard problem):** a webhook tells us *which GitHub account* installed the App, not *which platform org*. Resolve via the GitHub App "Setup URL" callback (App config → "Request user authorization (OAuth) during installation" + Setup URL). The setup flow lands the user back at the control plane authenticated (cookie/session) carrying `installation_id` in the query; we then write `github_installation.organization_id = resolveContext(...)`. The webhook alone upserts installation/repo facts; the **org link** is established by the authenticated setup callback. Until linked, an installation row exists with a null/pending org and entitlement denies (fail-closed). See Decision A.
- Reliability: webhooks are best-effort. Make the handler idempotent (upsert by `installation_id`/`(org,owner,name)`), return 2xx fast, and add a **reconciliation fallback**: on entitlement miss in `requireRepoEntitlement`, optionally do a live `GET /repos/{owner}/{repo}/installation` (the resolver already does this, github-token-resolver.ts:229) to self-heal a missed webhook, then cache the row. Gate this behind a flag so it can't become a hot-path GitHub dependency. See Risk "webhook reliability".

### New secret: `GITHUB_WEBHOOK_SECRET` — cross-file sync

Per cross-file-sync.md "Generated files" + CLAUDE.md "Configuration":
1. `src/env.ts` (env.ts:13 region): add `GITHUB_WEBHOOK_SECRET: string;` to `Env`.
2. `src/index.ts` `Bindings` type (src/index.ts:25-37): add `GITHUB_WEBHOOK_SECRET: string;` (note: `Bindings` is a *separate, narrower* type than `Env` and currently omits the GitHub-App vars too; only add what the webhook route reads).
3. `.dev.vars`: add a dev value.
4. Production: `wrangler secret put GITHUB_WEBHOOK_SECRET` (NOT in wrangler.jsonc `vars` — it's a secret, like BETTER_AUTH_SECRET).
5. `npm run cf-typegen` to regenerate `worker-configuration.d.ts` (never hand-edit).
6. If Void env is adopted (env.ts via `defineEnv`), mirror there too.

No new `vars` for `GITHUB_APP_ID` (already wrangler.jsonc:40) or `GITHUB_APP_PRIVATE_KEY` (secret, already wired into the DO `Env`).

## 6. Phased, non-breaking rollout

Guiding principle: **deploy data + code before enforcing; enforce behind a flag; flip enforcement last.** Each phase is independently shippable and reversible. Flags are plain env vars read in the Worker (e.g. `ENFORCE_KEY_SCOPES`, `ENFORCE_REPO_ENTITLEMENT` = `"1"` to enforce, anything else = shadow). Default = shadow/log-only.

### Phase 1 — Scopes scaffolding (no behavior change)
- Goal: keys can carry scopes; routes know their required scope; scope-less keys are grandfathered (treated as full-access).
- Files: `src/lib/auth.ts` (add `apiKey({ permissions: { defaultPermissions: {...} } })` so *new* self-minted keys get `sessions:*`/`secrets:*`); `src/index.ts` `POST /api/me/api-key` (src/index.ts:300) to accept an optional `scopes` body and pass `permissions`; a `requireScope(c, scope)` helper that, in shadow mode, **logs** `scope.shadow_deny` but returns allow; mirror plugin opts in root `auth.ts` stub + `npm run auth:generate` IF any plugin option changes the schema (defaultPermissions does NOT — column already exists, so likely no regen, but run it to be safe and diff).
- Migration: none.
- Done-criteria: new keys created with scopes; verifyApiKey result surfaces `permissions`; existing keys (no permissions) still authorize everything; shadow logs show what *would* be denied.
- Rollback: stop reading scopes; keys keep working (column ignored).
- Shadow strategy: `requireScope` is allow-only; emit structured `scope.shadow_deny` events for keys lacking the scope. Watch logs to size the blast radius before Phase 3.

### Phase 2 — Installation model + webhook + setup flow (populate data, shadow entitlement)
- Goal: capture installation→org→repo facts; entitlement is computed and **logged** but never denies; installation_id begins flowing to the DO.
- Files: `src/db/app-schema.ts` (+2 tables), `drizzle/0009_*.sql`, `src/lib/github-webhook.ts` (handler), `src/lib/github-installation-repo.ts` (repo + `requireRepoEntitlement`), `src/index.ts` (webhook route; `POST /api/sessions` computes entitlement, logs `entitlement.shadow_deny` on miss, **still creates the session**, and passes `installation_id` to `/init` *when found*), `src/do/session-do.ts` (`handleSessionInit` accepts `installation_id`; `initSchema` adds column; `doSpawn` uses it when present, else falls back to by-repo), `src/env.ts` + `Bindings` + cf-typegen for `GITHUB_WEBHOOK_SECRET`.
- Migration: 0009 (hand-authored).
- Done-criteria: installing/uninstalling the App mutates the tables; setup callback links org; for sessions whose repo is entitled, the spawned token uses the explicit installation_id (verify via the resolver hitting `/app/installations/{id}/...` not the by-repo path); shadow logs show entitlement decisions; **zero denials**.
- Rollback: stop calling `requireRepoEntitlement` and stop passing installation_id (DO falls back to by-repo). Tables can stay (inert).
- Shadow strategy: `ENFORCE_REPO_ENTITLEMENT` unset → log-only. Backfill: a one-off script that, for each org with sessions, calls `GET /repos/{owner}/{repo}/installation` for distinct repos and seeds the tables, so existing orgs are entitled before Phase 3.

### Phase 3 — Flip enforcement to hard-deny (scopes + entitlement)
- Goal: missing `sessions:write` → 403; un-entitled repo → 403.
- Files: flip `ENFORCE_KEY_SCOPES=1` and `ENFORCE_REPO_ENTITLEMENT=1`; `requireScope`/`requireRepoEntitlement` now return 403; add audit actions (`run.scope_denied`, `run.entitlement_denied`, `run.entitlement_ok`) in `src/lib/audit.ts` AuditActions.
- Migration: none.
- Done-criteria: a key without `sessions:write` gets 403 on `POST /api/sessions`; an org without an installation covering the repo gets 403; entitled orgs unaffected; grandfathered scope-less keys handled per Decision B.
- Rollback: set the flags back to unset → instant return to shadow, no redeploy needed if flags are env vars (set via `wrangler secret put`/`vars` + a `wrangler deploy`, or KV-backed for true runtime toggle — see Decision D).
- Shadow→enforce gating: only flip after Phase 2 shadow logs show denial rate ≈ 0 for legitimate traffic.

### Phase 4 — Default key expiry + restrictions
- Goal: align with pack "expiration recommended", "no unrestricted repo access" (api-key-system-design.md:48-56).
- Files: `src/index.ts` `POST /api/me/api-key` default `expiresIn` (e.g. 90d) when caller omits it (today it's `null` = never, src/index.ts:305); optional per-key repo restriction stored in key `metadata.restrictions` and intersected with entitlement; key templates (read-only, draft-PR) as named scope bundles.
- Migration: none.
- Done-criteria: new keys expire by default; restricted keys can only run against their allowed repos (∩ entitlement).
- Rollback: revert the default; existing keys keep their explicit expiry.

This is where the pack's run-token / LiteLLM-virtual-key work attaches later (spawn-flow steps 10-11): once entitlement+scopes are enforced, the run token (short-lived, per-sandbox) and LiteLLM key slot in *after* step 8 and *before* step 9, without changing the gate order above. Out of scope now; the design leaves the seam open (the `/init` payload is the natural place to also hand the DO a run-token reference later).

## 7. Security & invariants
- DO id stays `${orgId}:${sessionId}` — untouched (tenant isolation by construction, CLAUDE.md).
- installation_id is **only** accepted from the Worker-authorized `/init` path; never from WS frames or query (the `__init` bypass is already prod-gated, debug-action-gate.ts:38).
- Entitlement decided once in the Worker (permission-model.md "Backend decides").
- Token minting becomes installation-bound, removing the by-repo cross-tenant capability.
- Webhook authenticated by HMAC + installation-target check; constant-time compare; idempotent.
- Audit (non-blocking, swallowed — audit.ts:51) records every deny/allow; never gate the request on audit success (CLAUDE.md convention).

## 8. Test plan (vitest Workers pool, real DO + D1, migrations auto-applied)
Unit:
- `requireRepoEntitlement`: entitled (selected), entitled (all-repos under account_login), un-entitled (no row), suspended installation → deny, missing org link → deny.
- Webhook HMAC: valid sig accepts; wrong secret/sig 401; wrong installation-target rejected; `installation.deleted` soft-deletes; `installation_repositories.removed` deletes repo row; idempotent re-delivery.
- `requireScope`: key with `sessions:write` allows; without denies (enforce mode); scope-less key grandfathered (shadow mode allows).
Integration (route.test.ts style, SELF.fetch):
- Phase-3 enforce: `POST /api/sessions` with entitled repo → 201; un-entitled repo → 403; key missing `sessions:write` → 403; entitled repo + valid key → 201 and `/init` payload carries installation_id (assert via DO `?action=state` or a spy).
- Shadow mode: un-entitled repo still 201, and a `entitlement.shadow_deny` log/audit row is written.
- Cross-org: org A cannot create a session against org B's selected repo (mirrors existing multi-org isolation tests, route.test.ts:338).
DO:
- `handleSessionInit` persists `installation_id`; `doSpawn` passes `installationId` to resolver when present (mock fetch; assert `/app/installations/{id}/access_tokens` hit, not by-repo); falls back to by-repo when absent.
Regression: existing route/DO/secret tests stay green (no schema break; scope-less keys unaffected in pre-Phase-3).
