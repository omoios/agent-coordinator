# Design notes: GitHub repository entitlement (installation→org binding, webhook sync, spawn-time enforcement)

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.


## Summary
A tenant proves it may run agents against a repo by installing the agent-coordinator GitHub App; we record the resulting `installation_id → organizationId` binding and the App's repo grants, then enforce that binding at session-create and at spawn. The binding is established through GitHub's App Setup URL / post-install redirect: GitHub returns the admin to `GET /api/github/setup?installation_id=…&setup_action=install` while still cookie-authenticated, so `resolveContext` gives us the active org and we persist `github_installation(organization_id, installation_id, …)`. A new `POST /api/webhooks/github` (HMAC-verified with a new `GITHUB_WEBHOOK_SECRET`, NOT behind `requireAuth`) keeps the binding and a materialized `installation_repository` list fresh on `installation` and `installation_repositories` events. Enforcement is added in two places: `POST /api/sessions` (src/index.ts:597) rejects creation when the caller org has no active installation covering `repo_owner/repo_name`, and `spawnSandbox` (src/do/session-do.ts:1432) resolves the token using the org's bound `installation_id` (passed through `/init`) and re-checks coverage as defense in depth. This closes the cross-tenant hole where any org could mint a token for any org's repo via repo-based installation lookup, and fixes the global owner/repo token cache key by keying it on `installation_id`. Materialize the repo list (with a webhook-driven sync plus a TTL re-check fallback) rather than calling GitHub live on every spawn. Recommend enforcing at BOTH create and spawn; for `repository_selection='all'` installations, treat any repo under that account as covered.

## Full notes
# GitHub Repository Entitlement — Design

## 0. Problem and product framing

Product intent (Kevin): a multi-tenant background coding-agent platform where developers spawn sandboxes against THEIR OWN repos. The source of truth for "which repos may this org run agents against" is the **GitHub App installation** — which tenant installed the App on which repos. API-key scopes are a separate, orthogonal concern (least-privilege keys for the create/manage API); this design does not depend on them.

### The hole today
`spawnSandbox` → `resolveInstallationToken(credentials, {owner, repo})` is called with **no `installationId` and no org entitlement check** (`src/do/session-do.ts:1428-1432`). When `installationId` is omitted, the resolver looks the installation up purely by repo (`src/lib/github-token-resolver.ts:227-247`) and mints a `contents:write` + `pull_requests:write` token (lines 261-265). Combined with `POST /api/sessions` accepting **caller-supplied `repo_owner/repo_name` with zero validation** that the org may use that repo (`src/index.ts:621-665`), **any authenticated org can spawn an agent against any repo our App happens to be installed on** and get a write token for it. That is a cross-tenant write-access break.

Secondary defect: the per-isolate token cache is keyed `owner/repo` (`github-token-resolver.ts:147`). Today each session runs in its own DO isolate so collisions are unlikely, but the key carries no tenant/installation identity — if two installations ever cover the same `owner/repo` (transfers, forks, App re-installs) the cache could hand back the wrong installation's token. We re-key on `installation_id`.

### Alignment with the design pack
- `12-data-models/conceptual-schema.md` already names `github_installations` and `repositories` as Postgres tables — this design is the shippable-now D1 version of exactly those.
- `03-api-keys/api-key-spawn-flow.md` step 12 "Mint GitHub installation token" and step 5 "Check repo/environment restrictions" — we implement the repo-restriction check (entitlement) and make the token mint installation-scoped. Run tokens / LiteLLM keys (steps 10-11) are explicitly out of scope; note where they attach below.
- `checklists/run-creation-safety-checklist.md` "Repo access is allowed" + "GitHub token is scoped" — both become real checks here.
- `10-security/permission-model.md` layer 5 "Resource restrictions" — repo entitlement is the first resource restriction we enforce; "Backend decides permissions."
- `11-api-surface/webhooks.md` is **OUTBOUND run webhooks** (`agent_run.created`, signing secret per *endpoint*, payload has run/PR/dashboard). That is a different feature from the **INBOUND GitHub App webhook** we add here. Call this out in the doc so nobody conflates `POST /api/webhooks/github` (inbound, GitHub→us) with the planned outbound run-webhook delivery (us→tenant). They share only the word "webhook."

---

## 1. Installation → org binding mechanism

### Recommended: GitHub App Setup URL / post-install redirect (cookie-authenticated)

Configure the GitHub App's **Setup URL** to `https://<control-plane>/api/github/setup` with "Redirect on update" enabled. When a tenant admin installs the App (or edits repo selection), GitHub redirects the admin's browser to:

```
GET /api/github/setup?installation_id=<id>&setup_action=install   (or "update")
```

Because this is a **browser navigation carrying the Better Auth cookie**, the handler runs `requireAuth`-equivalent cookie auth → `resolveContext` → we get the admin's **active org**. We then:
1. Mint an App JWT, `GET /app/installations/{installation_id}` to read `account.login`, `account.type`, `repository_selection`, `suspended_at` (and confirm the JWT can see this installation — proves the App owns it).
2. `INSERT … ON CONFLICT(installation_id) DO UPDATE` into `github_installation` binding it to the resolved `organization_id`.
3. If `repository_selection='selected'`, `GET /installation/repositories` (using an installation token) and materialize `installation_repository` rows.
4. Audit `installation.linked`, then redirect to the dashboard.

This is the standard GitHub App onboarding flow and gives us a **strong, synchronous, authenticated binding** at the moment of install.

### Alternatives considered (and why not)
- **Webhook-only sender mapping** (infer org from `installation.created` webhook's `sender.login` → match to a GitHub-OAuth-linked user → their org): rejected as the *primary* mechanism. The webhook `sender` is a GitHub user, not one of our org sessions; mapping it to the right org is ambiguous (one GitHub account can belong to several of our orgs) and async (webhook may arrive before/without an authenticated context). We still consume the webhook, but only to *update* an already-bound installation, never to *create* the org binding from nothing.
- **Manual `installation_id` entry** (admin pastes the ID into a settings form): rejected as primary — error-prone and lets an admin claim an installation that belongs to another GitHub org. Keep as a break-glass/admin fallback, but still verify via App JWT that the App is actually installed there before binding.

### How the active-org binding is decided + race/edge cases
The binding org = `resolveContext(env, userId, session.activeOrganizationId)` at the moment of the Setup redirect (`src/lib/resolve-context.ts:10`). Edge cases and handling:
- **Admin in the wrong active org**: They bind the installation to whatever org is active. Mitigation: the Setup landing page shows "Linking GitHub account `<account_login>` to organization `<org name>` — switch org?" before confirming; the actual `INSERT` happens on an explicit `POST /api/github/setup/confirm` so the admin can re-target. (Phase-1 nicety; phase-0 can bind immediately and offer a "re-link to another org" action.)
- **One GitHub account, multiple of our orgs**: `installation_id` is UNIQUE and maps to exactly ONE org at a time. If the same GitHub org is needed by two of our orgs, that is two separate App installations (GitHub allows one installation per account per App, so this is genuinely "pick one org"). Document that an installation is owned by one tenant; re-linking moves it (audited).
- **Re-link / hijack attempt**: A second org admin hits Setup with an `installation_id` already bound to org A. Because `installation_id` is UNIQUE, we treat this as a move and require that the caller's org actually controls the GitHub account — we re-verify via App JWT that the App is installed (it is) but that does NOT prove the caller owns the GitHub org. **Decision:** disallow silent re-binding to a different org; if `installation_id` already exists with a different `organization_id`, return 409 and require a support/admin action (audited `installation.relink_blocked`). This prevents one tenant from stealing another's installation by guessing the numeric ID.
- **Setup redirect lost** (admin closes tab): the `installation.created` webhook still arrives. We store it as an **unclaimed installation** (org_id NULL allowed? No — see decision) — recommended approach: keep a small `pending` state. Simplest shippable choice: if the binding row does not exist when the webhook arrives, record nothing org-scoped but log `installation.unclaimed`; the next Setup visit (admin re-opens "Configure" in GitHub) re-triggers the redirect and binds. This avoids a nullable-org row.

---

## 2. Data model (Drizzle sqlite-core now; pg-core port noted)

Add to `src/db/app-schema.ts`. Two tables.

```ts
// ── github_installation ────────────────────────────────────────────────
export const githubInstallation = sqliteTable(
  "github_installation",
  {
    id: text("id").primaryKey(),                       // crypto.randomUUID()
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    installationId: integer("installation_id").notNull(),     // GitHub numeric App installation id
    accountLogin: text("account_login").notNull(),            // org/user the App is installed on
    accountType: text("account_type").notNull(),              // 'Organization' | 'User'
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
  (table) => [
    uniqueIndex("github_installation_installation_id_uidx").on(table.installationId),
    index("github_installation_org_idx").on(table.organizationId),
    index("github_installation_account_idx").on(table.accountLogin),
  ],
);

// ── installation_repository ────────────────────────────────────────────
export const installationRepository = sqliteTable(
  "installation_repository",
  {
    id: text("id").primaryKey(),
    installationId: integer("installation_id")
      .notNull()
      .references(() => githubInstallation.installationId, { onDelete: "cascade" }),
    repoOwner: text("repo_owner").notNull(),    // == account_login in practice, kept for query ergonomics
    repoName: text("repo_name").notNull(),
    githubRepoId: integer("github_repo_id"),    // GitHub's numeric repo id; survives renames
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  },
  (table) => [
    uniqueIndex("installation_repository_repo_uidx")
      .on(table.installationId, table.repoOwner, table.repoName),
    index("installation_repository_owner_name_idx").on(table.repoOwner, table.repoName),
  ],
);
```

Note on the FK: D1/SQLite FKs reference a UNIQUE column, and `installation_id` is unique on `github_installation`, so `installation_repository.installation_id → github_installation.installation_id` is valid. (Alternatively reference `github_installation.id` for a cleaner surrogate FK and drop `installation_id` denormalization — but keying on the GitHub numeric id keeps webhook upserts trivial since webhooks carry `installation.id`, not our UUID. Recommend keeping the numeric FK.)

Export both from `src/db/schema.ts` (the file `drizzle-kit generate` reads) alongside the existing app tables.

### Materialize the repo list vs check live at spawn — DECISION: materialize
- **Materialize (recommended):** webhook-synced `installation_repository` rows + a coverage query at create/spawn. Latency: a single indexed D1 read. Freshness: kept current by webhooks; closes within seconds of a repo add/remove. Risk: webhook delivery gaps → staleness. Mitigation: (a) re-materialize on every Setup-URL "update" redirect, (b) a TTL "staleness" guard — if `github_installation.updated_at` is older than N hours OR the coverage check misses, fall back to one live `GET /installation/repositories` and re-materialize before denying. This keeps the hot path O(1) D1 while self-healing.
- **Live check every spawn:** rejected as the default — adds a GitHub round-trip (and JWT mint) to every run creation, couples run latency to GitHub availability/rate limits, and the `'all'` case still needs the repo list. Use it only as the staleness fallback above.

### Postgres / Hyperdrive port
Void supports Postgres via Hyperdrive as a dialect flip. The port is mechanical: `sqliteTable`→`pgTable`, `text`→`text`/`varchar`, `integer(... timestamp_ms)`→`timestamptz` with `defaultNow()`, `integer("installation_id")`→`bigint` (GitHub IDs exceed int32 in theory; use `bigint` on PG and keep `integer` only because D1 INTEGER is 64-bit). The `where`-clause partial unique indexes used elsewhere in this file are PG-compatible. This maps onto the pack's `github_installations` + `repositories` PG tables 1:1.

---

## 3. Webhook handler — `POST /api/webhooks/github`

New route in `src/index.ts`, mounted **before** any auth middleware and explicitly NOT calling `requireAuth` (it is authenticated by GitHub's HMAC, not by a tenant session/key).

### New secret
- Add `GITHUB_WEBHOOK_SECRET: string` to `src/env.ts` (after `GITHUB_APP_PRIVATE_KEY`, line 13) and to the `Bindings` type in `src/index.ts:25-37` (note: `GITHUB_APP_ID`/`GITHUB_APP_PRIVATE_KEY` are in `env.ts` but the local `Bindings` type in index.ts doesn't list them — add all three so the route compiles).
- Provision via `wrangler secret put GITHUB_WEBHOOK_SECRET`; add to `.dev.vars` for local. Configure the same value as the App's webhook secret in GitHub.

### Signature verification
GitHub sends `X-Hub-Signature-256: sha256=<hex>` = HMAC-SHA256 of the **raw request body** with the secret. Use WebCrypto (already used in `github-token-resolver.ts` and `crypto.ts`):
```ts
const raw = await c.req.raw.clone().arrayBuffer();
const key = await crypto.subtle.importKey("raw", enc.encode(SECRET),
  { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
const ok = await crypto.subtle.verify("HMAC", key, fromHex(sigHeader), raw);
```
Use a constant-time comparison (WebCrypto `verify` is constant-time; do NOT string-compare hex). Reject with 401 on mismatch, **before** JSON-parsing.

### Replay / idempotency
- GitHub sends `X-GitHub-Delivery: <uuid>`. Webhook handlers must be idempotent regardless. Our upserts (`ON CONFLICT DO UPDATE`) are naturally idempotent, so a dedup table is optional for phase 0. If desired, add a tiny `webhook_delivery(delivery_id PRIMARY KEY, received_at)` and 200-noop on duplicate. Recommend skipping the dedup table initially since the operations are idempotent — note it as a follow-up.
- No timestamp-window check is strictly needed (GitHub doesn't sign a separate timestamp the way Stripe does), but the HMAC over the body already prevents forgery.

### Events handled (`X-GitHub-Event` header + `action` field)
- `installation` / `action=created` → upsert `github_installation` ONLY IF a binding already exists or this matches a pending Setup; otherwise log `installation.unclaimed` (org binding comes from the Setup redirect, §1). Materialize repos from `payload.repositories`.
- `installation` / `deleted` → delete the `github_installation` row (cascades `installation_repository`); audit `installation.removed`. In-flight sessions: see §6.
- `installation` / `suspend` → set `suspended_at = now`; `unsuspend` → clear it. A suspended installation fails the entitlement check (treated as no coverage).
- `installation_repositories` / `added` → insert `installation_repository` rows from `payload.repositories_added`.
- `installation_repositories` / `removed` → delete rows in `payload.repositories_removed`; this is what **revokes** access to a repo.

All DB writes scoped by `installation_id` from `payload.installation.id`. Always return 200 quickly after the write (GitHub disables endpoints on repeated non-2xx — mirrors the pack's "disable on repeated failure" but for the inbound direction).

### Where it sits vs the pack
Add a one-line note in the doc and ideally in `11-api-surface/webhooks.md` clarifying: that file = **outbound run-status webhooks** (we send to tenant URLs, per-endpoint signing secret). THIS handler = **inbound GitHub App webhooks** (GitHub sends to us, single `GITHUB_WEBHOOK_SECRET`). Different routes, different direction, do not unify.

---

## 4. Enforcement points (exact file:line)

### (a) `POST /api/sessions` — src/index.ts:597 (insert after the both-or-neither repo check at line 627, before `repo.create` at 632)
When `hasOwner && hasName`, look up coverage for `c.get("organizationId")`:
```ts
const covered = await isRepoEntitled(db, c.get("organizationId"), body.repo_owner!, body.repo_name!);
if (!covered) {
  // audit entitlement.denied (non-blocking)
  return c.json({ error: "Organization is not entitled to this repository. Install the GitHub App on it." }, 403);
}
```
`isRepoEntitled(db, orgId, owner, name)` (new helper, e.g. `src/lib/repo-entitlement.ts`):
1. `select` from `github_installation` where `organizationId = orgId AND suspendedAt IS NULL`.
2. For each: if `repositorySelection = 'all'` AND `accountLogin = owner` → allowed.
3. Else check `installation_repository` for `(installationId, owner, name)`.
4. Return `{ allowed, installationId }` — the caller passes `installationId` to the DO.

Sessions with no repo (the `!hasOwner` path) are unaffected — they spawn with no clone token today; keep that.

### (b) `spawnSandbox` / `doSpawn` — src/do/session-do.ts:1428-1432 (defense in depth)
The DO must (i) resolve the token with the **bound `installation_id`** rather than letting the resolver guess by repo, and (ii) re-verify coverage.

**How the DO learns `installation_id` — DECISION: pass it through `/init`, DO re-verifies via D1.**
- The Worker did the authoritative entitlement check at create (it has `requireAuth`/org context). It already calls the DO `POST /init` with the repo (`src/index.ts:643-659`). Add `installation_id` to that payload, persist it in the DO `session` table (add an `installation_id INTEGER` column to `initSchema()` at `src/do/session-do.ts:75-100` and to the `INSERT OR REPLACE` at 2004-2017 and the `getSession` SELECT at 1587).
- At spawn, build `context: TokenResolutionContext = { owner, repo, installationId: session.installation_id }` so the resolver hits `app/installations/{id}/access_tokens` directly (`github-token-resolver.ts:225-226`) and never the repo-based lookup path.
- **Re-verify (defense in depth):** the DO already has `this.env.DB` (`createDb(this.env.DB)` at `src/do/session-do.ts:846`). Before minting, re-run a coverage check via `isRepoEntitled` against D1. If the binding was revoked between create and spawn (repo removed, App uninstalled), refuse to spawn, set `sandbox_state.status='failed'`, broadcast an error, audit `entitlement.denied`. This catches the create→spawn time gap (the `/start` can be triggered much later).
- Why not have the DO be the *only* checker? Because create-time rejection gives the developer a synchronous 403 (good DX, per pack's "Frontend can explain"), and the Worker has cleaner org context. The DO check is the safety net, not the primary gate.

Recommended cleanest design: **Worker is the authoritative gate (it has org context); DO stores the resolved `installation_id` from `/init` and re-checks D1 at spawn.** Avoid having the DO independently resolve org→installation from scratch (it would duplicate `resolveContext`-style logic); it just re-confirms the specific `(installationId, owner, name)` is still covered and unsuspended.

---

## 5. How this closes the hole + fixes the cache key
- **Cross-tenant hole:** Org B can no longer spawn against Org A's repo. At create, `isRepoEntitled(orgB, …)` finds no installation owned by Org B covering that repo → 403. Even if Org B forges a `/start` directly, the DO's stored `installation_id` came from Org B's own `/init` (and the DO re-checks D1), so there is no installation to mint from. The repo-based guess path in `resolveInstallationToken` (the actual vulnerability) is no longer reachable because we always pass `installationId`.
- **Cache key:** Change `generateCacheKey(owner, repo)` (`github-token-resolver.ts:147`) to incorporate `installationId` (e.g. `${installationId}:${owner}/${repo}`). Tokens are installation-scoped, so this is the correct identity and prevents any cross-installation token reuse. (Minor edit; today's per-session DO isolation already limits blast radius, but the key should be correct on its own.)

---

## 6. Backfill / migration & in-flight sessions
- **No installations recorded yet** (greenfield). No data backfill needed. After deploy, every existing tenant must (re)visit the GitHub App install/Configure page once to trigger the Setup redirect and create their binding. For tenants already mid-use, provide an admin "Connect GitHub" CTA that links to the App's install URL.
- **Transition safety:** because there are zero bindings at first, a hard "deny if not entitled" would break ALL existing repo sessions on day one. **Recommended rollout:** ship the tables + webhook + Setup flow first in **log-only mode** (compute `isRepoEntitled`, audit `entitlement.denied` but still allow, behind an env flag e.g. `ENTITLEMENT_ENFORCE`). Watch the audit log until known tenants have linked, then flip to enforce. This is a one-flag change, not a code rewrite.
- **In-flight sessions when access is revoked:** webhook `installation_repositories/removed` or `installation/deleted` removes coverage. Existing running sandboxes already hold a short-lived (≤1h) installation token that GitHub revokes server-side on uninstall, so push/clone will start failing naturally. We do NOT proactively kill running DOs in phase 0 (would require enumerating DOs). The next `/start` or token refresh fails the re-check and won't spawn. Note as a follow-up: a webhook → DO "revoke" fan-out if proactive teardown is wanted.

---

## 7. Audit events (via existing logger — src/lib/audit.ts)
Add to `AuditActions`:
```ts
INSTALLATION_LINKED: "installation.linked",
INSTALLATION_REMOVED: "installation.removed",
INSTALLATION_SUSPENDED: "installation.suspended",
INSTALLATION_RELINK_BLOCKED: "installation.relink_blocked",
ENTITLEMENT_DENIED: "entitlement.denied",
ENTITLEMENT_ALLOWED: "entitlement.allowed",   // optional, for log-only rollout
```
- `installation.linked/removed/suspended` written from the Setup handler and webhook handler. Webhook-side audit needs an `organizationId`+`userId` — use the bound installation's `organization_id` and a sentinel `userId` (e.g. the `created_by_user_id` on the binding) since webhooks have no user. Keep writes non-blocking (`logAsync`, the awaited-but-swallowed pattern at audit.ts:51-57) so audit failures never break the webhook 200 or the spawn.
- `entitlement.denied` at both enforcement points with metadata `{ repo_owner, repo_name, reason }`.

---

## 8. Test plan (vitest, Workers pool — migrations auto-applied from ./drizzle)
Unit (`src/lib/repo-entitlement.test.ts`):
- `isRepoEntitled` allows when an `installation_repository` row matches; denies when none.
- Allows when `repository_selection='all'` and `account_login === owner`; denies when owner differs.
- Denies when the installation is suspended (`suspended_at` set).
- Denies cross-org: Org B not entitled to Org A's covered repo.

Webhook (`test/github-webhook.test.ts`):
- Valid `X-Hub-Signature-256` over body → 200 and row mutation; tampered body/sig → 401, no mutation.
- `installation_repositories/added` inserts rows; `/removed` deletes them.
- `installation/deleted` cascades `installation_repository` rows.
- `installation/suspend`+`unsuspend` toggles `suspended_at`; suspended → `isRepoEntitled` denies.
- Duplicate `X-GitHub-Delivery` is a 200 no-op (idempotent upsert).
- Handler runs without any auth header (NOT behind requireAuth).

Integration (extend `test/route.test.ts`):
- `POST /api/sessions` with a repo the org IS entitled to → 201 and DO `/init` receives `installation_id`.
- `POST /api/sessions` with a repo the org is NOT entitled to → 403, no session row, audit `entitlement.denied` present.
- Repo-less session creation still 201 (unaffected).
- Spawn re-check: bind, create session, remove repo via webhook, trigger `/start` → spawn refused, `sandbox_state.status='failed'`, no token minted.
- Log-only flag: with `ENTITLEMENT_ENFORCE` off, an un-entitled create returns 201 but writes `entitlement.denied`.

Setup flow (`test/github-setup.test.ts`):
- Cookie-authed `GET /api/github/setup?installation_id=…` binds to active org; unauthenticated → redirect to login.
- `installation_id` already bound to a different org → 409, audit `installation.relink_blocked`.

---

## Migration .sql sketch (hand-authored to match db:generate output; journal is drifted, so file-only — next index 0009)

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
(SQLite FK to a non-PK column requires that column be UNIQUE — `installation_id` is, via the unique index above. Order the `CREATE TABLE github_installation` + its unique index before `installation_repository` so the FK target exists.)

A separate DO-internal migration is NOT a drizzle file — add the `installation_id INTEGER` column directly in `initSchema()` (`session-do.ts:75`); `CREATE TABLE IF NOT EXISTS` won't add it to existing DO SQLite, so for already-spawned DOs guard with a defensive `ALTER TABLE session ADD COLUMN installation_id INTEGER` wrapped in try/catch in the constructor, OR rely on `INSERT OR REPLACE` recreating the row (the column must exist first). Recommend the try/catch ALTER since DO schemas have no migration runner.

---

## Where the pack's fuller vision attaches later (out of scope now)
- **Run token** (pack step 10): the DO already mints a per-sandbox `SANDBOX_AUTH_TOKEN` (`session-do.ts:1395`) — that IS the embryonic run token; formalize it later.
- **LiteLLM virtual key** (step 11): would be minted alongside the installation token in `doSpawn`; not touched here.
- **API-key repo scopes** (`repos: repo_123 only` from key-scopes doc): the `apikey.permissions` column (`auth-schema.ts:127`) can later hold `{repos:[...]}` and AND with installation entitlement. This design uses installation as the source of truth; key scopes become an additional narrowing layer, not a replacement. No migration needed to add them later.
