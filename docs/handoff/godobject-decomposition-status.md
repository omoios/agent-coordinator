# God-object decomposition — live status (resume here)

Branch `integration/known-gaps-7`. Goal: break the two god objects into modular
Hono routers + composed DO collaborators, reusing the existing port/adapter
abstractions. Topology (oracle-validated): ONE worker, `createXRouter()` ->
`app.route("/")` (NOT separate wrangler services); the per-session DO stays one
actor but its internals become composed collaborators in `src/do/session/*`.

## Current activity (as of this writing)
- Mid-**D2** (sandbox-env + secrets resolution). NO uncommitted changes — working
  tree is CLEAN. Last commit `aee6e14` (D1). The first D2 draft was discarded (it
  had a circular-dep import); the corrected plan is in "D2 plan" below.
- Cadence rule (from the oracle): ship each slice ALONE, full suite green, NO
  fixture edits, one commit per verified slice. NEVER weaken a fail-closed /
  tenant-isolation test. DO collaborators live in `src/do/session/*` (not src/lib).
- Lint rules that WILL interrupt: never `Parameters<typeof>` / `ReturnType<typeof>`
  (import named types); `Record<K,V>` for static string maps, Map/Set only dynamic;
  `Promise.withResolvers()` not `new Promise`; no emojis.

## Slice status

### Worker phase — COMPLETE (7/7)
`index.ts` went ~2,700 -> ~370 lines; all routes now in `src/routes/*.ts`.
| Slice | Domain | Commit |
|---|---|---|
| W1 | models + provider-keys (+ shared `src/lib/provider-key-names.ts`) | `947fb87` |
| W2 | secrets (+ named `SecretListOptions`/`SecretDeleteOptions` in secret-repo) | `3efd178` |
| W7 | usage + audit | `5420170` |
| W5 | github setup + webhook | `a09ffc0` |
| W3 | environments + `/internal/environment-validation-callback` | `0d687a6` |
| W4 | me/account/github (+ moved buildAuth/resolveGithubToken helpers) | `efa926d` |
| W6 | sessions: CRUD + WS + forwarders (incl. inline-auth GET /ws) + sandbox-error + sessionCorrelation | `71d089e` |
Each verified: typecheck + surface-contract 67/67 + route.test 95/95, no fixture edits.
NOT extracted (left inline on purpose): `/api/events/ws` (OrgEventsDO stream),
`/api/runs/*` (already Void handlers), `/accept-invitation/:id`, root/meta,
`/api/inject-test-session` (dev).

### DO phase — 1/8 done, D2 in progress
| Slice | What | Status |
|---|---|---|
| D1 | SQLite schema -> `src/do/session/schema.ts` (`initSessionSchema(sql)`) | DONE `aee6e14` |
| D2 | sandbox-env + secrets resolution | IN PROGRESS (plan below) |
| D3 | run-record + flush (`buildRunRecord`/`flushRunToPostgres`/`pushRunStatusChanged`/`recordProviderUsage`) | pending |
| D4 | message-queue (`processMessageQueue`/`createMessage`/list/get/stop/markFailed/...) | pending |
| D5 | bridge-events (`processSandboxEvent`/`persistEvent`/`handleAck`/file_*_ack) | pending |
| D6 | ws-hub (`handleWebSocketUpgrade`/`webSocketMessage`/Close/Error/`broadcastToClients`) | pending |
| D7 | spawn (`spawnSandbox`/`doSpawn` + Modal call) — RISKIEST; also extend `check:composition-root`/`check:architectural-rules` DO_FILE matching to follow moved code | pending |
| D8 | optional: split the `__`-action dispatch in `handleHttpRequest` | pending |
Keep ALL `__`-prefixed test actions ON the DO (they are the verification harness),
`isProductionBlockedDebugAction` stays first.

## D2 plan (VALIDATED, circular-dep-free — execute this)
Make `src/do/session/sandbox-env.ts` the SOURCE of the env-merge + secret cluster:
1. MOVE these defs from `session-do.ts` into sandbox-env.ts:
   - `RESERVED_SYSTEM_KEYS` (session-do.ts:70-93) and `mergeSandboxEnvVars` (95-120) —
     the privilege-escalation closure. Keep bodies VERBATIM.
   - `ROLE_STATEMENTS` (63-67) — used ONLY by the resolver being moved; safe to remove
     from session-do.ts (imports owner/admin/member from `../../lib/permissions`).
   - The 5 methods (session-do.ts ~2243-2452): `buildSandboxEnvVars`,
     `fetchTenantSecrets`, `resolveRuntimeSecretPrincipal`, `resolveEffectiveTenantSecrets`,
     `buildAuthoritativeSandboxEnv`. Each gains a trailing `log: Logger` param EXCEPT
     `buildAuthoritativeSandboxEnv` (pure). Within the module they call each other directly.
2. `session-do.ts`:
   - `export { mergeSandboxEnvVars, RESERVED_SYSTEM_KEYS } from "./session/sandbox-env";`
     (so `test/integration/system-var-merge.test.ts`'s import is unchanged) AND
     `import { RESERVED_SYSTEM_KEYS } from "./session/sandbox-env"` for its own use at
     ~line 2814 (doSpawn `excludedKeys`).
   - Add `export` to the `SessionInfo` interface (~3670).
   - Remove the 3 defs + the 5 methods. Keep THIN aliased-delegate private methods for
     the 3 with external callers — `buildSandboxEnvVars`, `resolveEffectiveTenantSecrets`,
     `buildAuthoritativeSandboxEnv` — passing `this.log`, so the ~7 call sites
     (1116-1119, 2733, 2827-2829, 3599) stay unchanged. `fetchTenantSecrets` +
     `resolveRuntimeSecretPrincipal` have NO external callers (only the resolver) -> no delegate.
3. `sandbox-env.ts` imports: `type Env` (../../env), `getPgDb` (../../db/pg/pool),
   `eq,and` (drizzle-orm), `createSecretRepo` + `type AccessPrincipal` (../../lib/secret-repo),
   `member` (../../db/pg/auth-schema), `owner as ownerRole,admin as adminRole,member as memberRole`
   (../../lib/permissions), `SecretError` (../../lib/crypto), `type Logger` (../../lib/logger),
   and `import type { SessionInfo } from "../session-do"` (TYPE-ONLY -> no runtime cycle).
4. Verify: `npm run typecheck`; `npx vitest run test/integration/system-var-merge.test.ts
   test/integration/merged-env-secret-propagation.test.ts test/integration/inject-on-ready.test.ts
   test/route.test.ts`; then `npm test` (catches the privilege-escalation invariant + any cycle).
   Why this matters: `mergeSandboxEnvVars`+`RESERVED_SYSTEM_KEYS` are the multi-tenant
   privilege-escalation closure (`.opencode/rules/multi-tenant-invariants.md`). Do NOT
   reorder the merge; do NOT change the reserved set without updating
   `test/fixtures/expected-surface.ts` (the taxonomy tripwire).

## Verification commands
- `npm run typecheck` (exit 0 = clean)
- `npx vitest run test/integration/surface-contract.test.ts test/route.test.ts` (worker slices)
- `npm test` (full Workers pool; opentelemetry import warning + "Network connection
  lost" + fallback-service lines are HARMLESS harness noise)
- guards: `npm run check:adapter-coverage|architectural-rules|composition-root|single-transport`

## The live todo (same as the todo tool)
DO collaborators: [D2 in_progress] D3 D4 D5 D6 D7 D8 — all per the table above.
