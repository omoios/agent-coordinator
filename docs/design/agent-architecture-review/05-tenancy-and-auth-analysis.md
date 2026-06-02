# Tenancy & Auth Analysis (Agent B)

Answers the cross-tenant safety questions against the implementation, citing evidence.

## Is every tenant-scoped row clearly scoped?
**Mostly yes.** All four app tables carry an `organization_id` FK with cascade delete (`src/db/app-schema.ts`: `session_index:9-11`, `audit_log:32-34`, `tenant_secret:55-57`, `provider_usage:98-100`), and every repository query filters on it:
- Sessions: `listByOrg`, `getById(id, orgId)`, `updateById`, `deleteById` all `eq(sessionIndex.organizationId, ctx.organizationId)` (`src/lib/session-repo.ts:34-86`).
- Secrets: all reads/writes `eq(tenantSecret.organizationId, ctx.organizationId)` (`src/lib/secret-repo.ts:156-425`).
- Audit: `GET /api/audit` filters by org and additionally requires `role === 'owner'` (`src/index.ts:761-777`).

**One deliberate unscoped query:** `getOrgBySessionId(id)` (`session-repo.ts:43-48`) looks up a session **without** org scoping. It is used only to discover which DO to route a sandbox WS to (`index.ts:454`, `:339`) and to derive the routing org; the result is then re-checked against the caller's org for client requests (`index.ts:344-348`). This is an acceptable, documented exception.

## Are tenant rows isolated *by construction*?
Yes — the strongest property in the codebase. The `SessionDO` ID is `${organizationId}:${sessionId}` (`index.ts:351-354`, `session-repo.ts:9-17`). Because the org prefix is part of the DO name, **one org cannot name another org's DO** even if it guesses a `sessionId`. The DO's private SQLite is therefore physically partitioned per (org, session). Per-tenant secret encryption (HKDF over `organization_id`, `crypto.ts:99-120`) means even a DB-level leak doesn't cross tenants.

## Are API keys tenant-scoped?
**Partially.** A key's `referenceId` is a userId; the target org comes from `metadata.organizationId`, and membership is re-verified on **every** request (`index.ts:158-173`, and the WS path `:509-524`). If no org is in metadata, it falls back to the user's first membership (`:165-172`). So a key cannot act on an org the user isn't a member of. **Gaps vs `02-...md` §API keys:** no per-key scopes/permissions, no allowed-repos/allowed-environments, no IP allowlist, and rate limiting is disabled (`auth.ts:61`). A leaked key has the full authority of its user within the targeted org.

## Are user roles clear?
**Thin.** Two role systems exist but are barely enforced:
- Better Auth **admin** plugin: `user.role`, `adminRoles:['admin']` (`auth.ts:35-38`, `auth-schema.ts:25`) — used for impersonation/ban primitives, no app routes gate on it here.
- Org **member.role** (`auth-schema.ts:160`, default `member`): the only enforcement is `GET /api/audit` requiring `owner` (`index.ts:767`). Sessions/secrets/start/stop are open to any org member regardless of role.

## Are GitHub installations tenant-scoped?
**No — this is the most significant tenancy gap.** There is no `github_installations` table and no tenant→installation binding. `resolveInstallationToken` is keyed only on `(owner, repo)` (`src/lib/github-token-resolver.ts:166-281`); without an explicit `installationId` it resolves the installation *by repo* (`:229`) and mints a `contents:write`+`pull_requests:write` token. `spawnSandbox` calls it with whatever `repo_owner`/`repo_name` the session row holds (`session-do.ts:1428-1433`), and **nothing verifies the session's org is entitled to that repo**.

## Could one tenant access another's repo / secrets / events?
- **Secrets: No.** Per-tenant key derivation + org-scoped queries + DO partitioning make secret cross-access infeasible (`crypto.ts:99-120`, `secret-repo.ts`).
- **Events: No (cross-tenant).** Events live in the org-scoped DO; routing requires an org match (`index.ts:344-348`, `:574-578`). *Within* a session there is no per-user event filtering (`broadcastToClients`, `session-do.ts:1171-1181`), but that is intra-tenant.
- **Repos via GitHub token: YES, a real risk.** Because installation tokens are resolved by repo name with no org→repo entitlement check, **any tenant that can create a session naming `owner/repo` will receive a clone+push token for that repo if the single shared GitHub App is installed on it** — regardless of which tenant "owns" the connection. The blast radius is bounded only by where the App happens to be installed. This should be gated by a per-tenant `github_installations` + `repositories` allowlist (pack §GitHub isolation: "per-tenant GitHub App installations").

## Debug / escalation surface
- **`__`-prefixed DO actions** (`__init`, `__trigger_alarm`, `__set_processing_time`) are gated by `isProductionBlockedDebugAction` (`src/lib/debug-action-gate.ts:20-25`), applied at `session-do.ts:699-701`. The gate returns 404 iff the action starts with `__` **and** `env.ALLOW_LOCAL_ORIGIN` is unset. `__init` is dangerous: it rewrites the session's `organization_id` + `auth_token_hash` and returns the raw token (`session-do.ts:1929-1974`) — a cross-tenant escalation path if ever reachable. It is reachable in principle because `/ws` forwards the **raw query string** to the DO (`index.ts:458/463/583`), unlike other routes that rebuild the URL and strip the query — which is exactly why the gate exists.
- **`POST /api/inject-test-session`** (`index.ts:1118-1173`) mints a full user+org+member+session via raw SQL and is gated identically (`if(!c.env.ALLOW_LOCAL_ORIGIN) return 404`, `:1119`). (A prior review flagged this as unauthenticated; it is now env-gated.)
- **Single point of failure:** both surfaces rely on the *config-level* absence of `ALLOW_LOCAL_ORIGIN` in production `wrangler.jsonc`. There is no code-level production assertion (e.g. checking a separate `ENVIRONMENT=production`). If `ALLOW_LOCAL_ORIGIN` were ever set in prod, both the test-session injector and `__init` would open immediate cross-tenant escalation.

## Tenant-boundary scorecard

| Boundary (pack §Tenant boundaries) | Status | Evidence |
|---|---|---|
| Database isolation (every row has tenant_id) | Strong (app tables) | `app-schema.ts` all 4 tables |
| Application isolation (every query tenant-scoped) | Strong (1 documented exception) | `session-repo.ts`, `secret-repo.ts` |
| Secret isolation (tenant-specific encryption) | Strong | `crypto.ts:99-120` |
| Sandbox isolation (one tenant/run per sandbox) | Strong (DO-per-session) | DO ID `index.ts:351-354` |
| GitHub isolation (per-tenant installations) | **Weak/Missing** | `github-token-resolver.ts:166-281` |
| Event isolation (run streams require tenant+run authz) | Adequate cross-tenant; no run-token capability model | `index.ts:344-348`, `session-do.ts:1171-1181` |
| Billing isolation (every run attributed to tenant) | Adequate | `provider_usage`, `session-do.ts:827-860` |

## Recommendations (highest impact first)
1. Introduce `github_installations` + `repositories` tables and verify, at session create and at spawn, that the session's org is entitled to `(owner, repo)` before minting an installation token. Closes the cross-tenant repo-access risk.
2. Add a positive production guard (e.g. assert an explicit `ENVIRONMENT !== 'production'`) in addition to the negative `ALLOW_LOCAL_ORIGIN` check, so a single misconfigured var cannot open `__init` / inject-test-session.
3. Implement API-key scopes/allowed-repos and re-enable rate limiting to match `02-...md` §API keys.
4. Add `tenant_id`/`run_id`/sequence to persisted events to satisfy the pack's event model and enable safe replay/ordering.
