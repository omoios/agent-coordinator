# GitHub Repository Entitlement — Design

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.

> Status: design only. Read-only synthesis cross-checked against the live code on branch `docs/security-designs`. Every code anchor below was opened and confirmed; see the verification table at the end of `rollout-plan.md` for the holds/refuted ledger.

## 0. Problem and product framing

Product intent (Kevin): a multi-tenant background coding-agent platform where developers spawn sandboxes against **their own** repositories. The source of truth for "which repos may this org run agents against" is the **GitHub App installation** — which tenant installed our App on which repos. API-key scopes (see `api-key-scopes.md`) are an orthogonal, least-privilege concern; this design does not depend on them.

### The hole today (verified)

`doSpawn` calls `resolveInstallationToken(credentials, { owner: session.repo_owner, repo: session.repo_name })` with **no `installationId` and no org entitlement check** (`src/do/session-do.ts:1428-1432`). When `installationId` is omitted, the resolver looks the installation up purely by repo (`src/lib/github-token-resolver.ts:225-248`, the `else` branch hitting `GET /repos/{owner}/{repo}/installation`) and then mints a `contents:write` + `pull_requests:write` + `metadata:read` token (`src/lib/github-token-resolver.ts:259-266`).

Combined with `POST /api/sessions` accepting **caller-supplied `repo_owner`/`repo_name` with only a both-or-neither presence check** and zero entitlement validation (`src/index.ts:621-627`, then `repo.create` at `:632` and DO `/init` at `:643-659`), **any authenticated org can spawn an agent against any repo our App happens to be installed on** and obtain a write-scoped token for it. That is a cross-tenant write-access break.

Secondary defect: the per-isolate token cache is keyed `owner/repo` only — `generateCacheKey(owner, repo)` returns `` `${owner}/${repo}` `` (`src/lib/github-token-resolver.ts:147-149`). Today each session runs in its own per-session DO isolate so collisions are unlikely, but the key carries no installation/tenant identity. We re-key on `installationId` (§5).

### Alignment with the design pack

- `12-data-models/conceptual-schema.md:15` already names `github_installations` and `repositories` as Postgres tables — this design is the shippable-now D1 version of exactly those.
- `03-api-keys/api-key-spawn-flow.md:29` ("Check repo/environment restrictions") and `:36` ("Mint GitHub installation token") — we implement the repo-restriction check and make the token mint installation-scoped. Run tokens / LiteLLM keys (`:34-35`) are explicitly out of scope; §10 notes where they attach.
- `checklists/run-creation-safety-checklist.md:7` ("Repo access is allowed") and `:17` ("GitHub token is scoped") — both become real checks here.
- `10-security/permission-model.md:9` layer 5 "Resource restrictions" — repo entitlement is the first resource restriction we enforce; `:27` "Backend decides permissions."
- `11-api-surface/webhooks.md` is **OUTBOUND run webhooks** (`agent_run.*`, per-endpoint signing secret, payload carries run/PR/dashboard — us→tenant). The handler we add here is the **INBOUND GitHub App webhook** (GitHub→us, single `GITHUB_WEBHOOK_SECRET`). Different route, different direction. Do not conflate `POST /api/webhooks/github` with the planned outbound run-webhook delivery; they share only the word "webhook."

---

## 1. Installation → org binding mechanism

### Recommended: GitHub App Setup URL / post-install redirect (cookie-authenticated)

Configure the GitHub App's **Setup URL** to `https://<control-plane>/api/github/setup` with "Redirect on update" enabled. When a tenant admin installs the App (or edits repo selection), GitHub redirects the admin's browser to:

```
GET /api/github/setup?installation_id=<id>&setup_action=install   (or "update")
```

Because this is a **browser navigation carrying the Better Auth cookie**, the handler runs cookie auth → `resolveContext` (the single resolver, `src/lib/resolve-context.ts`, reached today via the cookie branch of `requireAuth`, `src/index.ts:238-245`) → we get the admin's **active org**. We then:

1. Mint an App JWT and `GET /app/installations/{installation_id}` to read `account.login`, `account.type`, `repository_selection`, `suspended_at` (reusing the JWT machinery already in `src/lib/github-token-resolver.ts:65-88`). A successful read proves the App owns this installation.
2. `INSERT … ON CONFLICT(installation_id) DO UPDATE` into `github_installation`, binding it to the resolved `organization_id`.
3. If `repository_selection='selected'`, mint an installation token and `GET /installation/repositories`, then materialize `installation_repository` rows.
4. Audit `installation.linked`, redirect to the dashboard.

This is the standard GitHub App onboarding flow and gives a **strong, synchronous, authenticated** binding at install time.

### Alternatives considered (and why not)

- **Webhook-only sender mapping** (infer org from the `installation.created` webhook's `sender.login`): rejected as the *primary* mechanism. The `sender` is a GitHub user, not one of our org sessions; mapping it to the right org is ambiguous (one GitHub account can belong to several of our orgs) and async. We still consume the webhook, but only to *update* an already-bound installation.
- **Manual `installation_id` entry** in a settings form: rejected as primary — lets an admin claim an installation belonging to another GitHub org. Keep as an audited break-glass fallback, still verified via App JWT before binding.

### Edge cases

- **Admin in the wrong active org**: they bind to whatever org is active. Phase-2 nicety: the Setup landing page shows "Linking GitHub account `<account_login>` to organization `<org name>` — switch org?" and the actual write happens on an explicit `POST /api/github/setup/confirm`. Phase-1 can bind immediately and offer a "re-link" action.
- **One GitHub account, multiple of our orgs**: `installation_id` is UNIQUE and maps to exactly one org at a time. GitHub allows one installation per account per App, so this genuinely is "pick one org."
- **Re-link / hijack**: a second org admin hits Setup with an `installation_id` already bound to org A. Because `installation_id` is UNIQUE, treat this as a move — but installing the App does not prove the caller owns the GitHub org. **Decision:** disallow silent re-binding to a different org; return 409, audit `installation.relink_blocked`, require support/admin action. This blocks one tenant stealing another's installation by guessing the numeric ID.
- **Setup redirect lost** (admin closes tab): the `installation.created` webhook still arrives. Simplest shippable choice: if no binding row exists, log `installation.unclaimed` and write nothing org-scoped (avoids a nullable-org row). The next Setup visit re-triggers the redirect and binds.

---

## 2. Data model (Drizzle sqlite-core now; pg-core / Hyperdrive port noted)

Add to `src/db/app-schema.ts` (which already imports `organization, user` from `./auth-schema` and uses `sqliteTable, text, integer, index, uniqueIndex` from `drizzle-orm/sqlite-core` — `src/db/app-schema.ts:1-3`). Two tables.

```ts
// ── github_installation ──────────────────────────────────────────────
export const githubInstallation = sqliteTable(
  "github_installation",
  {
    id: text("id").primaryKey(),                          // crypto.randomUUID()
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    installationId: integer("installation_id").notNull(),  // GitHub numeric App installation id
    accountLogin: text("account_login").notNull(),         // org/user the App is installed on
    accountType: text("account_type").notNull(),           // 'Organization' | 'User'
    repositorySelection: text("repository_selection").notNull(), // 'all' | 'selected'
    suspendedAt: integer("suspended_at", { mode: "timestamp_ms" }),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [
    uniqueIndex("github_installation_installation_id_uidx").on(t.installationId),
    index("github_installation_org_idx").on(t.organizationId),
    index("github_installation_account_idx").on(t.accountLogin),
  ],
);

// ── installation_repository ──────────────────────────────────────────
export const installationRepository = sqliteTable(
  "installation_repository",
  {
    id: text("id").primaryKey(),
    installationId: integer("installation_id")
      .notNull()
      .references(() => githubInstallation.installationId, { onDelete: "cascade" }),
    repoOwner: text("repo_owner").notNull(),   // == account_login in practice
    repoName: text("repo_name").notNull(),
    githubRepoId: integer("github_repo_id"),   // GitHub numeric repo id; survives renames
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (t) => [
    uniqueIndex("installation_repository_repo_uidx")
      .on(t.installationId, t.repoOwner, t.repoName),
    index("installation_repository_owner_name_idx").on(t.repoOwner, t.repoName),
  ],
);
```

Note on the FK: SQLite/D1 FKs must reference a UNIQUE column; `installation_id` is unique on `github_installation`, so `installation_repository.installation_id → github_installation.installation_id` is valid. Keying on the numeric `installation_id` (rather than the surrogate UUID) keeps webhook upserts trivial, since GitHub webhooks carry `installation.id`, not our UUID.

Export both from `src/db/schema.ts` (the file `drizzle-kit generate` reads), alongside the existing `sessionIndex`/`auditLog`/`tenantSecret`/`providerUsage`.

### Materialize vs live check — DECISION: materialize

- **Materialize (recommended):** webhook-synced `installation_repository` rows + a coverage query at create/spawn. Latency: a single indexed D1 read. Freshness: kept current by webhooks. Staleness mitigation: (a) re-materialize on every Setup-URL "update" redirect; (b) a TTL guard — if `github_installation.updated_at` is older than N hours OR the coverage check misses, fall back to one live `GET /installation/repositories` and re-materialize before denying. Hot path stays O(1) and self-heals missed webhooks.
- **Live check every spawn:** rejected as default — adds a GitHub round-trip + JWT mint to every run, couples latency to GitHub availability, and the `'all'` case still needs the list. Used only as the staleness fallback above.

### Postgres / Hyperdrive port

Void supports Postgres via Hyperdrive as a dialect flip. The port is mechanical: `sqliteTable`→`pgTable`; `text`→`text`/`varchar`; `integer(..., { mode: "timestamp_ms" })`→`timestamptz` with `defaultNow()`; `integer("installation_id")`→`bigint` (GitHub installation/repo IDs can exceed int32; D1 INTEGER is 64-bit so `integer` is fine on sqlite, but use `bigint` on PG). This maps onto the pack's `github_installations` + `repositories` PG tables 1:1.

---

## 3. Webhook handler — `POST /api/webhooks/github`

New route in `src/index.ts`, mounted **before** any auth and explicitly NOT calling `requireAuth` (it is authenticated by GitHub's HMAC, not a tenant session/key).

### New secret + Bindings (cross-file sync)

The local `Bindings` type in `src/index.ts:25-37` currently lists DB/auth/CORS vars but **omits the GitHub App vars entirely** (`GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` live only in `src/env.ts:12-13`, the DO's `Env`). The webhook route runs in the Worker, so:

1. Add `GITHUB_WEBHOOK_SECRET: string;` to `src/env.ts` (after `GITHUB_APP_PRIVATE_KEY`, line 13).
2. Add `GITHUB_WEBHOOK_SECRET`, `GITHUB_APP_ID`, and `GITHUB_APP_PRIVATE_KEY` to the `Bindings` type at `src/index.ts:25-37` so the route + JWT mint typecheck.
3. `.dev.vars`: add a dev value (matching GitHub App webhook secret).
4. Production: `wrangler secret put GITHUB_WEBHOOK_SECRET` (a secret — NOT a `wrangler.jsonc` `vars` entry like `GITHUB_APP_ID` at `wrangler.jsonc:40`).
5. `npm run cf-typegen` to regenerate `worker-configuration.d.ts` (never hand-edit, per CLAUDE.md).

### Signature verification

GitHub sends `X-Hub-Signature-256: sha256=<hex>` = HMAC-SHA256 of the **raw request body** with the secret. Use WebCrypto (already the crypto stack in this repo — `crypto.subtle` in `github-token-resolver.ts:101-114`):

```ts
const raw = await c.req.raw.clone().arrayBuffer();
const key = await crypto.subtle.importKey(
  "raw", new TextEncoder().encode(SECRET),
  { name: "HMAC", hash: "SHA-256" }, false, ["verify"]
);
const ok = await crypto.subtle.verify("HMAC", key, fromHex(sigHeader), raw);
```

`crypto.subtle.verify` is constant-time — do NOT string-compare hex. Reject with 401 on mismatch, **before** JSON-parsing. As defense in depth, reject when `X-GitHub-Hook-Installation-Target-ID` !== `GITHUB_APP_ID` (`wrangler.jsonc:40` = `3542682`).

### Replay / idempotency

GitHub sends `X-GitHub-Delivery: <uuid>`. Our upserts (`ON CONFLICT DO UPDATE`) are naturally idempotent, so a dedup table is **optional** for phase 0. If wanted later, add a tiny `webhook_delivery(delivery_id PRIMARY KEY, received_at)` and 200-noop on duplicate. No separate timestamp-window check is needed (GitHub does not sign a Stripe-style timestamp; the body HMAC already prevents forgery).

### Events (`X-GitHub-Event` header + `action` field)

- `installation` / `created` → upsert `github_installation` only if a binding already exists / matches a pending Setup; else log `installation.unclaimed` (org binding comes from the Setup redirect, §1). Materialize repos from `payload.repositories`.
- `installation` / `deleted` → delete the `github_installation` row (cascades `installation_repository`); audit `installation.removed`.
- `installation` / `suspend` → set `suspended_at = now`; `unsuspend` → clear it. A suspended installation fails entitlement (treated as no coverage).
- `installation_repositories` / `added` → insert rows from `payload.repositories_added`.
- `installation_repositories` / `removed` → delete rows in `payload.repositories_removed` — this is what **revokes** repo access.

All writes scoped by `installation_id = payload.installation.id`. Return 200 quickly after the write (GitHub disables endpoints on repeated non-2xx).

---

## 4. Enforcement points (exact file:line)

### (a) `POST /api/sessions` — Worker, authoritative gate

Insert after the both-or-neither check at `src/index.ts:625-627`, **before** `repo.create` at `:632`. When `hasOwner && hasName`:

```ts
const ent = await isRepoEntitled(db, c.get("organizationId"), body.repo_owner!, body.repo_name!);
if (!ent.allowed) {
  // audit entitlement.denied (non-blocking, AuditActions)
  return c.json({ error: "Organization is not entitled to this repository. Install the GitHub App on it." }, 403);
}
// thread ent.installationId into the DO /init payload below
```

New helper `isRepoEntitled(db, orgId, owner, name)` in `src/lib/repo-entitlement.ts`:
1. `select` `github_installation` where `organizationId = orgId AND suspendedAt IS NULL`.
2. For each: if `repositorySelection = 'all'` AND `accountLogin = owner` → allowed.
3. Else check `installation_repository` for `(installationId, owner, name)`.
4. Return `{ allowed, installationId }` — the caller threads `installationId` into `/init`.

The repo-less path (`!hasOwner`) is unaffected — those sessions spawn with no clone token today; keep that.

Thread the resolved id into the existing `/init` body (`src/index.ts:649-658`):

```ts
body: JSON.stringify({
  session_id: row.id,
  organization_id: c.get("organizationId"),
  title: body.title,
  repo_owner: body.repo_owner,
  repo_name: body.repo_name,
  base_branch: body.base_branch ?? "main",
  model: body.model ?? null,
  reasoning_effort: body.reasoning_effort ?? null,
  installation_id: ent.installationId,   // NEW — trusted, from D1
}),
```

### (b) `doSpawn` — DO, defense in depth

The DO must (i) resolve the token with the **bound `installation_id`** instead of letting the resolver guess by repo, and (ii) re-verify coverage.

**How the DO learns `installation_id`:** through `/init`, then persists it.
- `handleSessionInit` (`src/do/session-do.ts:1983-2017`) accepts `installation_id?: number` in its body type (`:1985-1994`) and adds it to the `INSERT OR REPLACE INTO session (...)` column list + VALUES (`:2003-2017`).
- Add `installation_id INTEGER` to the `session` CREATE TABLE in `initSchema()` (`src/do/session-do.ts:74-100`). The DO schema is recreated idempotently every constructor, but `CREATE TABLE IF NOT EXISTS` will NOT add a column to an already-existing DO SQLite. For already-spawned DOs, guard with a defensive `ALTER TABLE session ADD COLUMN installation_id INTEGER` wrapped in try/catch in the constructor (DO schemas have no migration runner). The table already carries `repo_id` (`:81`), so this is the same shape of additive column.
- Add `installation_id` to the `getSession` SELECT list (`src/do/session-do.ts:1587`).

**Resolve + re-verify in `doSpawn`** (`src/do/session-do.ts:1428-1432`):
```ts
const context: TokenResolutionContext = {
  owner: session.repo_owner,
  repo: session.repo_name,
  installationId: session.installation_id ?? undefined,  // NEW
};
```
With `installationId` present, the resolver hits `/app/installations/{id}/access_tokens` directly (`src/lib/github-token-resolver.ts:225-226`) and never the repo-based lookup path (`:227-248`). Before minting, re-run a coverage check via `isRepoEntitled` against D1 — the DO already has `this.env.DB` and uses `createDb(this.env.DB)` (`src/do/session-do.ts:59,63,846`). If the binding was revoked between create and a later `/start`, refuse spawn, set `sandbox_state.status='failed'`, broadcast an error, audit `entitlement.denied`.

**Trust rule:** the DO accepts `installation_id` ONLY from `POST /init` (Worker-authorized) and from `__init` (already prod-gated to 404 — `isProductionBlockedDebugAction`, `src/do/session-do.ts:699` / `src/lib/debug-action-gate.ts:38-43`). It must never read it from a WS frame or `?` query param. During rollout, if `installation_id` is absent (grandfathered session), `doSpawn` keeps today's by-repo behavior — this is what makes the rollout reversible.

### (c) WS-upgrade inline path — no entitlement check

The `GET /api/sessions/:id/ws` inline-auth path (`src/index.ts:444-585`) is for **connecting to an existing session**, not creating/spawning. No repo entitlement check is added there; the session it connects to was already entitlement-gated at create.

---

## 5. How this closes the hole + fixes the cache key

- **Cross-tenant hole:** Org B can no longer spawn against Org A's repo. At create, `isRepoEntitled(orgB, …)` finds no installation owned by Org B covering that repo → 403. Even if Org B forges a later `/start`, the DO's stored `installation_id` came from Org B's own `/init` (and the DO re-checks D1), so there is nothing to mint from. The repo-based guess path in `resolveInstallationToken` (`src/lib/github-token-resolver.ts:227-248`) — the actual vulnerability — is no longer reachable because we always pass `installationId`.
- **Cache key:** change `generateCacheKey(owner, repo)` (`src/lib/github-token-resolver.ts:147-149`) to include `installationId`, e.g. `` `${installationId}:${owner}/${repo}` ``, and pass `installationId` through. Installation tokens are installation-scoped, so this is the correct identity. Minor edit; today's per-session DO isolation already limits blast radius, but the key should be correct on its own.

---

## 6. Backfill, migration & in-flight sessions

- **No installations recorded yet** (greenfield — `github_installation` does not exist). No data backfill. After deploy, each tenant must (re)visit the App install/Configure page once to trigger the Setup redirect and create their binding. Provide an admin "Connect GitHub" CTA linking to the App install URL.
- **Transition safety:** with zero bindings at first, a hard deny would break every existing repo session. Ship the tables + webhook + Setup flow first in **log-only mode** (compute `isRepoEntitled`, audit `entitlement.denied`, still allow) behind `ENTITLEMENT_ENFORCE`. Flip to enforce after known tenants have linked. One-flag transition (see `rollout-plan.md`).
- **In-flight sessions on revocation:** webhook `installation_repositories/removed` or `installation/deleted` removes coverage. Existing running sandboxes hold short-lived (≤1h) installation tokens GitHub revokes server-side on uninstall, so push/clone fails naturally. We do NOT proactively kill running DOs in phase 0 (would require enumerating DOs). The next `/start` fails the re-check. Follow-up: a webhook→DO "revoke" fan-out if proactive teardown is wanted.

---

## 7. Audit events (via `src/lib/audit.ts`)

Add to `AuditActions` (`src/lib/audit.ts:15-32`):
```ts
INSTALLATION_LINKED: "installation.linked",
INSTALLATION_REMOVED: "installation.removed",
INSTALLATION_SUSPENDED: "installation.suspended",
INSTALLATION_RELINK_BLOCKED: "installation.relink_blocked",
ENTITLEMENT_DENIED: "entitlement.denied",
ENTITLEMENT_ALLOWED: "entitlement.allowed",   // optional, for log-only rollout
```
Webhook-origin audits have no user/session — use the bound row's `organization_id` and `created_by_user_id` as the actor. Keep writes non-blocking via the awaited-but-swallowed pattern (`createAuditLogger().logAsync`, `src/lib/audit.ts:50-57`, mirroring the try/catch swallow already used at `src/index.ts:667-678,894-905`). Audit must never block the webhook 200 or the spawn (CLAUDE.md convention).

---

## 8. Migration .sql sketch (hand-authored)

The drizzle journal is drifted — `drizzle/meta/_journal.json` stops at idx 4 / tag `0007_repo_scoped_secrets`, while `0004`/`0005`/`0006`/`0008` exist as files on disk but are absent from the journal. So new migrations are hand-authored to match `db:generate` output style and applied by glob. The next file is `0009`. vitest auto-applies it: `vitest.config.ts:5,20` reads `readD1Migrations('./drizzle')`; wrangler's `d1_databases[0].migrations_dir` is `./drizzle` (`wrangler.jsonc:11`). (The top-level `migrations` array at `wrangler.jsonc:26` is the Durable Object class migration — unrelated to D1.)

`drizzle/0009_github_installations.sql`:
```sql
CREATE TABLE `github_installation` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`installation_id` integer NOT NULL,
	`account_login` text NOT NULL,
	`account_type` text NOT NULL,
	`repository_selection` text NOT NULL,
	`suspended_at` integer,
	`created_by_user_id` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `github_installation_installation_id_uidx` ON `github_installation` (`installation_id`);--> statement-breakpoint
CREATE INDEX `github_installation_org_idx` ON `github_installation` (`organization_id`);--> statement-breakpoint
CREATE INDEX `github_installation_account_idx` ON `github_installation` (`account_login`);--> statement-breakpoint
CREATE TABLE `installation_repository` (
	`id` text PRIMARY KEY NOT NULL,
	`installation_id` integer NOT NULL,
	`repo_owner` text NOT NULL,
	`repo_name` text NOT NULL,
	`github_repo_id` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`installation_id`) REFERENCES `github_installation`(`installation_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `installation_repository_repo_uidx` ON `installation_repository` (`installation_id`,`repo_owner`,`repo_name`);--> statement-breakpoint
CREATE INDEX `installation_repository_owner_name_idx` ON `installation_repository` (`repo_owner`,`repo_name`);
```

The `github_installation` CREATE + its unique index must precede `installation_repository` so the FK target (UNIQUE `installation_id`) exists.

The DO `session.installation_id` column is NOT a drizzle file — it is a code edit to `initSchema()` (`src/do/session-do.ts:74`) plus the defensive try/catch `ALTER TABLE` in the constructor for already-spawned DOs (§4b).

---

## 9. Test plan (vitest, Workers pool — migrations auto-applied from `./drizzle`)

**Unit — `src/lib/repo-entitlement.test.ts`:**
- Allows when an `installation_repository` row matches; denies when none.
- Allows when `repository_selection='all'` and `account_login === owner`; denies when owner differs.
- Denies when the installation is suspended (`suspended_at` set).
- Denies cross-org: Org B not entitled to Org A's covered repo.

**Webhook — `test/github-webhook.test.ts`:**
- Valid `X-Hub-Signature-256` over body → 200 + row mutation; tampered body/sig → 401, no mutation.
- Wrong `X-GitHub-Hook-Installation-Target-ID` → rejected.
- `installation_repositories/added` inserts; `/removed` deletes.
- `installation/deleted` cascades `installation_repository`.
- `installation/suspend`+`unsuspend` toggles `suspended_at`; suspended → entitlement denies.
- Duplicate `X-GitHub-Delivery` → 200 no-op (idempotent upsert).
- Handler reachable with no auth header (NOT behind requireAuth).

**Integration — extend `test/route.test.ts`:**
- `POST /api/sessions` with an entitled repo → 201, DO `/init` receives `installation_id`.
- `POST /api/sessions` with a non-entitled repo → 403 (enforce mode), no `session_index` row, audit `entitlement.denied` present.
- Repo-less session creation still 201 (unaffected).
- Spawn re-check: bind, create session, remove repo via webhook, trigger `/start` → spawn refused, `sandbox_state.status='failed'`, no token minted.
- Log-only: with `ENTITLEMENT_ENFORCE` off, a non-entitled create returns 201 but writes `entitlement.denied`.
- Cross-org: org A cannot create a session against org B's selected repo (mirrors existing isolation tests in `test/route.test.ts`).

**Setup flow — `test/github-setup.test.ts`:**
- Cookie-authed `GET /api/github/setup?installation_id=…` binds to the active org; unauthenticated → redirect to login.
- `installation_id` already bound to a different org → 409, audit `installation.relink_blocked`.

---

## 10. Where the pack's fuller vision attaches later (out of scope now)

- **Run token** (`api-key-spawn-flow.md:34`): the DO already mints a per-sandbox `SANDBOX_AUTH_TOKEN` (`src/do/session-do.ts:1395-1396`) — that is the embryonic run token; formalize later.
- **LiteLLM virtual key** (`:35`): minted alongside the installation token in `doSpawn`; not touched here.
- **API-key repo scopes** (`key-scopes-and-restrictions.md:26` `repos: repo_123 only`): the `apikey.permissions` / `metadata.repos` field can later hold an allowlist and AND with installation entitlement. Installation is the source of truth; key scopes become an additional narrowing layer, not a replacement.
