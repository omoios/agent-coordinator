# Unified Rollout Plan — Entitlement + Scopes on the Run-Creation Path

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.

> Status: design only. Composes `github-entitlement.md` and `api-key-scopes.md` into one non-breaking, phased plan. All anchors verified on branch `docs/security-designs`.

## 0. Guiding principle

**Deploy data + code before enforcing; enforce behind a flag; flip enforcement last; backfill before flipping.** No existing key or session may be locked out at deploy time. Each phase is independently shippable and reversible.

Two flags, plain env vars read in the Worker, default = shadow/log-only:
- `ENFORCE_KEY_SCOPES` (`"1"` = hard-deny missing scope; else log-only)
- `ENTITLEMENT_ENFORCE` (`"1"` = hard-deny non-entitled repo; else log-only)

Add both to `src/env.ts` and the `Bindings` type (`src/index.ts:25-37`), alongside the new `GITHUB_WEBHOOK_SECRET` / `GITHUB_APP_ID` / `GITHUB_APP_PRIVATE_KEY` the webhook route needs (see `github-entitlement.md` §3).

## 1. The combined run-creation gate (maps to the pack checklist)

Ordered gate at run creation, with the pack step it satisfies and where it lands:

| # | Check | Pack (`run-creation-safety-checklist.md` / `api-key-spawn-flow.md`) | Where | Anchor |
|---|-------|------|-------|--------|
| 1 | Authenticated (key hash / session valid) | checklist:5; flow step 1 | Worker | `requireAuth` `src/index.ts:120` |
| 2 | Tenant resolved (single resolver, fail-closed) | checklist:6; flow step 2 | Worker | membership re-check `src/index.ts:158-177`; `resolveContext` cookie path `:238-245` |
| 3 | Key status + not expired | flow step 3 | Worker (BA) | `verifyApiKey` enforces `enabled`/`expiresAt` |
| 4 | **Key scope `sessions:write`** | checklist:9 (agent mode); flow step 4 | Worker | NEW `requireScope("sessions:write")` after requireAuth at `src/index.ts:599` |
| 5 | **Repo entitlement (org installation covers repo)** | checklist:7; flow step 5 | Worker | NEW `isRepoEntitled(...)` after both-or-neither check at `src/index.ts:627` |
| 6 | Budget / rate limit | checklist:11; flow step 6 | Worker (BA rate limit 1000/min) | `src/lib/auth.ts:65-69` (budgets later) |
| 7 | Create session | flow step 7 | Worker | `repo.create` `src/index.ts:632` |
| 8 | Pass trusted `installation_id` to DO | enables step 12 | Worker→DO | `/init` payload `src/index.ts:649-658` (ADD field) |
| 9 | Mint GitHub token with explicit installation_id | checklist:17; flow step 12 | DO | `doSpawn` `src/do/session-do.ts:1428-1432` |
| — | Audit event | checklist:18 | Worker | `AuditActions` `src/lib/audit.ts:15`; swallow pattern `src/index.ts:667-678` |

**Worker vs DO split:** steps 1-8 are Worker-only — the Worker is the trust boundary that sees the real credential and the D1 entitlement tables. Step 9 is DO-only but is NOT a re-decision: the DO mints with the `installation_id` the Worker handed it (and re-checks D1 as defense in depth against the create→start time gap). The pack rule "Backend decides permissions" (`permission-model.md:27`) is satisfied by deciding once, in the Worker, and carrying it forward. The `__init` debug action — the only other path that could inject a forged `installation_id` — is already prod-gated to 404 (`src/lib/debug-action-gate.ts:38-43`, called `src/do/session-do.ts:699`).

```mermaid
sequenceDiagram
    participant Dev as Developer (API key)
    participant W as Worker (src/index.ts)
    participant D1 as D1 (entitlement + sessions)
    participant DO as SessionDO
    participant GH as GitHub

    Dev->>W: POST /api/sessions {repo_owner, repo_name}
    W->>W: 1. requireAuth (x-api-key→Bearer→cookie)
    W->>W: 2. resolve (userId, organizationId)
    W->>W: 4. requireScope(sessions:write)
    alt missing scope (enforce)
        W-->>Dev: 403 insufficient_scope
    end
    W->>D1: 5. isRepoEntitled(org, owner, name)
    alt not entitled (enforce)
        W->>D1: audit entitlement.denied
        W-->>Dev: 403 install the GitHub App
    else entitled → {installationId}
        W->>D1: 7. create session_index row
        W->>DO: 8. POST /init {..., installation_id}
        W-->>Dev: 201 session
    end
    Dev->>W: POST /api/sessions/:id/start
    W->>DO: /start (resolveSessionAndDo: requireAuth + org match)
    DO->>D1: re-verify isRepoEntitled (defense in depth)
    alt revoked since create
        DO-->>Dev: spawn refused, sandbox_state=failed
    else still entitled
        DO->>GH: 9. POST /app/installations/{installation_id}/access_tokens
        GH-->>DO: scoped contents:write/pull_requests:write token
        DO->>DO: spawn sandbox with clone token
    end
```

The `/start` and `/ws` paths re-run `requireAuth` + org match (`resolveSessionAndDo` `src/index.ts:343-349`; WS inline `:556-578`) but the entitlement DECISION was made at create. The DO re-check at spawn closes the stale-grant window cheaply (one indexed D1 query against `this.env.DB`, `src/do/session-do.ts:846`).

## 2. Phases

### Phase 1 — Scopes scaffolding (no behavior change)
- **Goal:** keys can carry scopes; routes know their required scope; scope-less keys grandfathered (full access).
- **Files:** `src/lib/require-scope.ts` (new); `src/index.ts` (widen verify result types `:137-143` and `:489-494`; set `principalKind`/`scopes` in each auth branch; wire `requireScope` per the table in `api-key-scopes.md` §3, in SHADOW: log `scope.shadow_deny`, return allow); `POST /api/me/api-key` accepts `scopes` + applies default expiry (`:270-318`); optionally add `apiKey({ permissions: { defaultPermissions } })` in `src/lib/auth.ts:59` (note: `defaultPermissions` does NOT alter the schema — column already exists — so likely no `auth:generate`; run it and diff to be safe, mirroring the stub in root `auth.ts`).
- **Migration:** none (column exists, `drizzle/0004:22`).
- **Done:** new keys created with scopes; verify surfaces `permissions`; existing keys still authorize everything; shadow logs show would-be denials.
- **Rollback:** stop reading scopes; keys keep working (column ignored).

### Phase 2 — Installation model + webhook + setup flow (populate data, shadow entitlement)
- **Goal:** capture installation→org→repo facts; entitlement computed and logged, never denies; `installation_id` begins flowing to the DO.
- **Files:** `src/db/app-schema.ts` (+2 tables); `drizzle/0009_github_installations.sql` (hand-authored, `github-entitlement.md` §8); `src/lib/repo-entitlement.ts` (`isRepoEntitled`); `src/lib/github-webhook.ts` (HMAC handler); `src/index.ts` (webhook route mounted pre-auth; `GET /api/github/setup`; `POST /api/sessions` computes entitlement, logs `entitlement.shadow_deny` on miss, STILL creates, passes `installation_id` to `/init` when found); `src/do/session-do.ts` (`handleSessionInit` body type `:1985-1994` + INSERT `:2004-2017`; `initSchema` `:74` adds `installation_id INTEGER` + defensive try/catch `ALTER TABLE`; `getSession` SELECT `:1587`; `doSpawn` `:1428-1432` uses it when present, else falls back to by-repo); `src/env.ts` + `Bindings` + `cf-typegen` for `GITHUB_WEBHOOK_SECRET`.
- **Migration:** 0009 (hand-authored; auto-applied in tests via `readD1Migrations`).
- **Done:** install/uninstall mutates the tables; setup callback links org; entitled sessions' tokens use the explicit `installation_id` (verify the resolver hits `/app/installations/{id}/...` not the by-repo path); shadow logs show decisions; zero denials.
- **Rollback:** stop calling `isRepoEntitled` and stop passing `installation_id` (DO falls back to by-repo). Tables stay inert.
- **Backfill:** a one-off script that, for each org with existing repo sessions, calls `GET /repos/{owner}/{repo}/installation` for distinct repos and seeds `github_installation` + `installation_repository`, so existing orgs are entitled before Phase 3.

### Phase 3 — Flip enforcement to hard-deny
- **Goal:** missing `sessions:write` → 403; non-entitled repo → 403.
- **Files:** set `ENFORCE_KEY_SCOPES=1` and `ENTITLEMENT_ENFORCE=1`; `requireScope`/`isRepoEntitled` now return 403; add `entitlement.denied` / `installation.*` to `AuditActions` (`src/lib/audit.ts:15`).
- **Migration:** none.
- **Done:** key without `sessions:write` → 403; org without a covering installation → 403; entitled orgs unaffected; grandfathered scope-less keys still pass (D2).
- **Rollback:** set the flags back to unset → instant return to shadow. Toggle via `wrangler secret put`/`vars` + `wrangler deploy` (Phases 1-2), or KV-backed flag for an instant Phase-3 flip without redeploy (Decision: see `decisions-for-kevin.md`).
- **Gate:** only flip after Phase-2 shadow logs show denial rate ≈ 0 for legitimate traffic.

### Phase 4 — Hardening (expiry, restrictions, cache key)
- **Goal:** align with pack "expiration recommended" + "no unrestricted repo access."
- **Files:** confirm `POST /api/me/api-key` default `expiresIn` 90d is live (`:305`); optional per-key `metadata.repos` restriction intersected with entitlement; re-key the token cache by `installationId` (`src/lib/github-token-resolver.ts:147-149`); named key templates.
- **Migration:** none.
- **Rollback:** revert defaults; existing keys keep explicit expiry.

**Where run-token / LiteLLM attach later (out of scope):** once entitlement+scopes enforce, the run token (`api-key-spawn-flow.md:34`) and LiteLLM virtual key (`:35`) slot in *after* step 8 and *before* step 9 without changing the gate order. The `/init` payload is the natural seam to also hand the DO a run-token reference later. The DO already mints a per-sandbox `SANDBOX_AUTH_TOKEN` (`src/do/session-do.ts:1395`) — the embryonic run token.

## 3. New config summary

| Key | Where | Kind | Purpose |
|---|---|---|---|
| `GITHUB_WEBHOOK_SECRET` | `src/env.ts`, `Bindings`, `.dev.vars`, `wrangler secret put`, `cf-typegen` | secret | inbound GitHub webhook HMAC |
| `GITHUB_APP_ID` | already `wrangler.jsonc:40`; ADD to `Bindings` | var | webhook target check + JWT iss |
| `GITHUB_APP_PRIVATE_KEY` | already `src/env.ts:13`; ADD to `Bindings` | secret | App JWT mint in Worker |
| `ENFORCE_KEY_SCOPES` | `src/env.ts`, `Bindings`, vars/KV | flag | scope hard-deny |
| `ENTITLEMENT_ENFORCE` | `src/env.ts`, `Bindings`, vars/KV | flag | entitlement hard-deny |

## 4. Risks

- **Webhook delivery gaps** → stale entitlement. Mitigation: TTL/coverage-miss fallback to one live `GET /installation/repositories` before denying (`github-entitlement.md` §2); re-materialize on Setup "update" redirect.
- **Backfill miss** → a legitimate org gets a 403 at Phase 3. Mitigation: log-only shadow until denial rate ≈ 0; keep the live-fetch self-heal.
- **DO `installation_id` column on hibernating DOs** → `CREATE TABLE IF NOT EXISTS` won't add it. Mitigation: defensive try/catch `ALTER TABLE` in the constructor.
- **Journal drift** → a `db:generate` run could rewrite/clash. Mitigation: hand-author 0009 to match output style; do not regenerate the journal.
- **Grandfathered keys stay god-keys** indefinitely. Mitigation/decision: see `decisions-for-kevin.md` (backfill+deadline vs leave-NULL).

## 5. Verification ledger (claims cross-checked against code)

| Claim | Verdict | Evidence |
|---|---|---|
| `apikey.permissions` column exists; no migration/auth:generate needed for scopes | holds | `drizzle/0004_add_apikey_table.sql:22`; `src/db/auth-schema.ts:127` |
| BA apiKey plugin stores `Record<string,string[]>` and `verifyApiKey` (Mode A) returns parsed permissions; `role().authorize` is an AND subset check; `permissions` is server-only on create | holds | `@better-auth/api-key/index.mjs:583,724-725,801,1667-1670,1772,1834`; `better-auth/.../access/access.mjs:5-31,46`; self-mint server call `src/index.ts:299-307` |
| `expiresIn` seconds; default null, max 365d, min 1d | holds | `@better-auth/api-key/index.mjs:780,1498,2095-2098` |
| Enforcement points exist as described (requireAuth:120, POST /api/sessions:597-659, doSpawn:1428-1432, WS inline:444-585, resolveSessionAndDo:332-357) | holds | all opened and confirmed |
| Cross-tenant hole: doSpawn calls resolver with no installationId; resolver looks up by repo and mints write token; create takes unvalidated repo | holds | `src/do/session-do.ts:1428-1432`; `src/lib/github-token-resolver.ts:225-248,259-266`; `src/index.ts:621-627,632` |
| Token cache key is owner/repo only | holds | `src/lib/github-token-resolver.ts:147-149` |
| No webhook handler / installation table / GITHUB_WEBHOOK_SECRET today; GitHub App exists | holds | grep `src/` only Slack/Linear placeholder `session-do.ts:863`; no `github_installation` in `src/db/`; no `GITHUB_WEBHOOK_SECRET` in `env.ts`/`wrangler.jsonc`; `GITHUB_APP_ID` `wrangler.jsonc:40`, `GITHUB_APP_PRIVATE_KEY` `src/env.ts:13` |
| DO can query D1 at spawn (`this.env.DB`) | holds | `src/do/session-do.ts:59,63,846` |
| /init is the Worker→DO seam; DO session table lacks installation_id; getSession doesn't select it | holds | `src/index.ts:643-659`; `src/do/session-do.ts:74-100` (no installation_id), `:1587` SELECT, `:2004-2017` INSERT |
| Migrations by glob; journal drifted | holds | `vitest.config.ts:5,20`; `wrangler.jsonc:11` (d1 `migrations_dir`), `:26` (DO migrations, unrelated); `drizzle/meta/_journal.json` stops at idx 4 / `0007` while `0004/0005/0006/0008` files exist |
| `__init` debug action prod-gated | holds | `src/lib/debug-action-gate.ts:38-43`; `src/do/session-do.ts:699` |
| Bindings type omits the GitHub App vars | holds | `src/index.ts:25-37` lists no GITHUB_APP_* |
| pack webhooks.md is OUTBOUND run webhooks, distinct from inbound GitHub App webhooks | holds | `11-api-surface/webhooks.md:5-14` (`agent_run.*`, per-endpoint secret, run/PR/dashboard payload) |
| pack conceptual-schema names github_installations + repositories | holds | `12-data-models/conceptual-schema.md:15` |
