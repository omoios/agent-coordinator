# God-object decomposition — live status (resume here)

Branch `integration/known-gaps-7`. Goal: break the two god objects into modular
Hono routers + composed DO collaborators, reusing the existing port/adapter
abstractions. Topology (oracle-validated): ONE worker, `createXRouter()` ->
`app.route("/")` (NOT separate wrangler services); the per-session DO stays one
actor but its internals become composed collaborators in `src/do/session/*`.

## Current activity (as of this writing)
- **D6 DONE** (ws_client_mapping data-access). Working tree CLEAN. D6 extracted the
  per-connection ws-client lifecycle SQL (`upsertWsClientMapping` on subscribe,
  `deleteWsClientMapping` on sandbox/client disconnect + ws error) to
  `src/do/session/ws-clients.ts`, DRYing the 3 identical delete-by-ws_id calls.
  DELIBERATELY LEFT ON THE DO: the WS hub itself — `handleWebSocketUpgrade`/accept,
  `broadcastToClients`, the hibernation `webSocketMessage`/`Close`/`Error` handlers
  (they hold `this.ctx`/WebSocket runtime handles and ARE the single-actor coordination).
  The 24h stale-sweep stays in messages.ts cleanupOldMessages (housekeeping).
  (D5 before it: events INSERT -> insertEvent in messages.ts.)
- **KEY FINDING for D6/D7**: the DO's remaining bulk is single-actor *coordination*
  (`processMessageQueue`, `processSandboxEvent`, the WS hibernation hub, spawn +
  Modal orchestration, the ACK machinery, alarms). Per `.opencode/rules/architectural-rules.md`
  (skeleton-vs-motion; one CF actor owns webSocketMessage/alarm/fetch), this is
  "motion" that MUST stay on the DO — it does NOT decompose into `src/do/session/*`
  modules without a stable seam. D6 (ws-hub) and D7 (spawn) therefore are NOT clean
  data-layer extractions like D1-D5; they need a design decision (likely: leave the
  coordination on the DO; extract only any remaining pure SQL e.g. ws_client_mapping
  CRUD / sandbox_state reads), NOT a mechanical move. Reassess before executing.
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

### DO phase — 6/8 data-layer slices done; D7 (spawn) is coordination (reassess)
| Slice | What | Status |
|---|---|---|
| D1 | SQLite schema -> `src/do/session/schema.ts` (`initSessionSchema(sql)`) | DONE `aee6e14` |
| D2 | sandbox-env + secrets -> `src/do/session/sandbox-env.ts` | DONE `0bb7e52` |
| D3 | run-record + flush -> `src/do/session/run-record.ts` (RunRecordContext deps bundle; telemetry stays on DO) | DONE |
| D4 | message data-access -> `src/do/session/messages.ts` (pure SQL helpers; dispatcher `processMessageQueue` stays on the DO) | DONE |
| D5 | events data-access -> `insertEvent` in `src/do/session/messages.ts` (`persistEvent` delegate; `processSandboxEvent`/ACK machinery stay on the DO) | DONE |
| D6 | ws-client data-access -> `src/do/session/ws-clients.ts` (per-connection upsert/delete; the WS hub coordination stays on the DO) | DONE |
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

## D3 plan (NEXT — more coupled than D1/D2)
`buildRunRecord`/`flushRunToPostgres`/`recordProviderUsage`/`pushRunStatusChanged`/`addSessionCost`
read the DO's own SQLite (`this.sql`) + `this.getSession()`, and `flushRunToPostgres`
MUTATES instance telemetry (`this.flushAttempts`/`this.lastFlushStatus`). So it is NOT a
verbatim move — use a deps-bundle seam:
- New `src/do/session/run-record.ts`: functions take
  `deps = { sql: SqlStorage, env: Env, log: Logger, getSession: () => SessionInfo | null }`.
  `buildRunRecord(deps, status)`, `flushRunToPostgres(deps, status)` (RUN_FLUSH_DISABLED
  check + buildRunRecord + `withPgDb` upsert of agentRuns/agentRunEvents),
  `recordProviderUsage(deps, event)`, `pushRunStatusChanged(deps, status, extra)`,
  `addSessionCost(sql, event)`.
- TELEMETRY stays on the DO: keep `if (this.getSession()) { this.flushAttempts++;
  this.lastFlushStatus = status }` in the thin DO delegate, then call the standalone.
- Keep thin delegates so the waitUntil call sites are unchanged (execution_complete
  ~649/654, alarm reclaimed ~837, __flush_preview ~1000, /flush ~1223, controller/acp
  drain ~1808-1893, stop ~2047).
- Imports: agentRuns/agentRunEvents (../../db/pg/schema), providerUsage (../../db/pg/app-schema),
  withPgDb (../../db/pg/client), pushOrgEvent (../../lib/push-org-event), EventTypes
  (../../schemas/platform-event), Env, Logger, `type SessionInfo from ../session-do`.
- Verify: typecheck + the `__flush_preview` run-flush unit + route.test + full suite + guards.
