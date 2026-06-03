# Platform definition of done — outputs, processes, indicators

What a *correctly-working* background-agent control plane produces and does. This is
the human-readable companion to two machine-checkable artifacts:

- **`test/fixtures/expected-surface.ts`** — the typed single source of truth (route
  table, scope taxonomy, wired audit actions, FSM states, caveats). Imports the real
  `KNOWN_SCOPES`/`AuditActions` from `src/`, so it can't silently drift.
- **`test/integration/surface-contract.test.ts`** — sweeps the fixture against the live
  worker (anonymous posture, api-key scope enforcement, human-only routes, tripwires).

The load-bearing distinction throughout: **what's observable today** (in `src/`) vs.
**design target** (in `docs/design/background-agent-platform/`). The Caveats section is
the boundary — don't write green tests for anything listed there.

> Grounded in a 7-layer survey of the design pack + `src/` (2026-06-03). Baseline at
> capture: 404 tests green; the surface-contract sweep adds 65.

---

## Outputs — the artifacts a healthy system produces

### Per-request / API surface (`src/index.ts`)

| Output | Where it lands | Healthy value |
|---|---|---|
| `GET /health` | public | `{status:"ok"}` 200 |
| `GET /api/config` | public | `{emailPassword, githubConfigured, githubAppConfigured}` — sign-in capability probe |
| `GET /api/me` | authed | `{userId, organizationId}`; 401 if unauth |
| Session create (`POST /api/sessions`) | D1 `session_index` row + `audit_log` `run.created` + idempotent `POST /do/init` | 201 `{id,title,organizationId,...}`; `repo_owner`/`repo_name` paired or both absent |
| Session list/fetch | D1, org-scoped | only caller-org rows; **404 on cross-org** (no existence leak) |
| WS upgrade (`GET /api/sessions/:id/ws`) | routes to DO `${org}:${session}` | 101; 401/403/404 on auth/scope/org failure |
| API-key mint (`POST /api/me/api-key`) | Better Auth `apiKey` plugin + `audit_log` `api_key.created` | `{id,key,scopes}`; raw key shown **once**; default scopes `sessions`+`runs`; 90-day expiry; **role-gated** (`key:create` — owner/admin only) + scope bounded by the minter's role |
| Secret list/upsert/delete (`/api/secrets`) | D1 `tenant_secret` (AES-GCM ciphertext) + `secret_version` snapshot + audit | list = **names only**; PUT 200, DELETE 204; audit logs key name + scope, never value |
| Environment CRUD (`/api/environments`) | D1 `environment_profile` | 201 / 409 dup / 204; `secret-status` → `{required,present,missing}` names only |
| Run list/fetch (`/api/runs`) | Postgres via Hyperdrive, `tenantId=organizationId` | ≤100 desc; run+events+approvals; **503 if Hyperdrive unbound** |
| Approval (`POST /api/runs/:id/approval`) | Postgres `agent_run_approvals` (append-only) | 201; decision ∈ `{approved,changes_requested,discarded}` |
| Audit list (`GET /api/audit`) | D1 `audit_log`, org-scoped | last 50 desc; **owner-role gated** (403 otherwise) |

**GitHub sub-API is human-only.** `GET /api/me/github/token`, `…/repos` (GET/POST), and
`GET /api/github/setup` refuse an api-key principal with **403** ("requires a browser
session"). A least-privilege machine key must not read a user's raw OAuth token or mint
repos. `GET /api/me/github` (link-status only, no token) is the one exception — it allows
either principal.

### Persisted state — SessionDO private SQLite (`src/do/session-do.ts`)

| Table | Healthy value |
|---|---|
| `session` | FSM `created→active→completed\|failed`; carries `actor_user_id, api_key_id, team_id, environment_profile_id, organization_id, installation_id` |
| `messages` (FIFO queue) | states `pending\|processing\|completed\|failed`; **exactly 0 or 1 row at `processing`**, `started_at` within 5 min |
| `events` (append-only) | monotonic `created_at`; ~100–1000 rows/run; `token,tool_call,tool_result,step_finish,artifact,execution_complete,push_complete,error,heartbeat,…` |
| `sandbox_state` (single `id='default'`) | FSM `pending→spawning→connecting→ready→running`; `last_heartbeat` fresh, `auth_token_hash` set, `total_cost` accumulating, `spawn_failure_count` for circuit breaker |
| `artifacts` | PR URLs from `push_complete` |

### Agent-run deliverables (Modal data plane + bridge)

Sandbox spawns (`SandboxHandle{sandbox_id, status:'warming', code_server_url, ttyd_url}`)
→ shallow git clone+checkout into `/workspace` → throttled token stream (~5/sec, all carry
`messageId`) → `execution_complete` (critical, ACKed) → `git push` via GitHub-App token →
`push_complete` (carries the PR URL on the event stream) → `agentRuns`+`agentRunEvents`
flushed to Postgres (idempotent, best-effort). Snapshot via `api_snapshot_sandbox` → restore
skips re-clone. **NB:** the `artifacts` table is written only by `artifact`-typed events,
**not** by `push_complete` — see Caveats.

### Observability (`src/lib/logger.ts`, `correlation.ts`)

- **`trace_id`** minted at the edge (`x-trace-id`, echoed on response) stitches
  edge→DO→Modal→sandbox; `npm run logs --trace <id>` returns 10+ correlated lines.
- **Structured logs**: reserved keys `level,service,component,msg,ts` + context
  `trace_id,session_id,sandbox_id`; **no secret values**.
- **`audit_log`**: 13 wired actions (see `WIRED_AUDIT_ACTIONS`); metadata redacted to
  names + scope. Carries a `trace_id` column (stamped from the request correlation) for
  direct join to the log stream.

---

## Processes — the lifecycle flows

1. **Auth → context** (`requireAuth`, `resolve-context.ts`): `x-api-key` → else `Bearer`
   → else cookie → else **401**. `resolveContext()` is the **sole** org resolver: a valid
   `activeOrganizationId` must be in member rows or **403** (fail-closed); no memberships →
   personal workspace auto-created. End: `AppContext{userId, organizationId, teamId?}`.
2. **Scope + capability gates**: api-keys are AND-gated by `requireScope` (12-scope
   taxonomy); humans bypass (full-scope). `requireCapability(resource, action)` checks
   `member.role` — but only on secret/environment routes + session:stop (see caveat).
3. **DO routing** (`resolveSessionAndDo`): D1 lookup → assert caller org === row org
   (else **404**, no leak) → `doId = ${org}:${session}`.
4. **Spawn + handshake** (`doSpawn`): store `sha256(token)` in `auth_token_hash` →
   resolve git token (App installation token; clone failure surfaces at bootstrap, doesn't
   halt spawn) → `fetchTenantSecrets()` re-derives+decrypts at spawn (provider-key decrypt
   failure **halts**) → `buildSandboxEnvVars()` (user secrets filtered of
   `RESERVED_SYSTEM_KEYS`, **then** system vars applied so they win) → Modal HMAC create →
   bridge dials back, token-hash compared → status `ready`, heartbeat loop, audit
   `sandbox.started`.
5. **Queue dispatch** (`processMessageQueue`, the sole dispatcher): short-circuits if any
   message `processing` or no sandbox → marks oldest `pending` as `processing` → sends
   prompt → 5-min execution-timeout alarm. Exactly one in-flight message.
6. **Execution → events**: bridge streams SSE → DO assigns `ackId` to critical events,
   persists, broadcasts; `step_finish.cost` increments `total_cost`.
7. **Completion**: `execution_complete` (ACKed) → clear processing row → drain next →
   `flushRunToPostgres()`; `push_complete` → `artifacts` row.
8. **Cleanup** (alarm-driven): heartbeat stale >60s → `stale`; inactivity >30 min → snapshot
   → stop → hibernate; on stop, `revokeModelKey()` clears the virtual key.

---

## Indicators — green vs degraded

| Signal | GREEN | DEGRADED |
|---|---|---|
| Auth posture | api-key first; 401 only when all paths fail; 403 `insufficient_scope`/`insufficient_role` | 401 on valid creds; humans hitting `insufficient_scope`; 500 instead of 403 |
| Tenant isolation | DO id `${org}:${session}`; cross-org → 404 | missing prefix; cross-org 200/403 (leaks existence) |
| API-key membership | re-verified every call; 403 on revoke | stale key works after member removed |
| GitHub token guard | api-key → 403 on token/repos/setup | api-key reads a user's raw token (privilege leak) |
| Heartbeat | every 30s, `last_heartbeat` < 100ms old | silence >60s → `stale`; no logs 60s+ → bridge crashed |
| Message queue | 0–1 row `processing`, `started_at` < 5 min | `processing` >5 min → timeout forces `execution_complete success=false`; queue blocks (fail-closed) |
| ACK loop | critical events ACKed < 500ms; `pendingAcks` ~empty | re-sends are re-persisted (no `ackId` dedup at the persistence layer — duplicate event rows); accumulation if bridge gone — see Caveats |
| Sandbox FSM | `pending→spawning→connecting→ready→running` | `→failed` (`spawn_failure_count++`); `connecting→failed` at 30s |
| Circuit breaker | failures reset on success | ≥3 spawn failures / 5 min → blocks; **no auto-retry — user re-triggers `/start`**; resets after 5-min window |
| System-var merge | `SANDBOX_ID` etc. = system value | user value shadows system (escalation re-opened) |
| Cross-tenant decrypt | org B cannot decrypt org A ciphertext (per-org HKDF) | decrypt succeeds → shared key / org-id not in derivation |
| trace_id correlation | one UUID on response + all tiers | trace missing on some tiers; < 5 lines |
| Secret redaction | logs/audit carry names+counts only | secret values in logs/audit/responses |
| Postgres run flush | `agentRuns` row after completion; idempotent | flush fails (no Hyperdrive) — logged, never thrown |
| HMAC (Modal) | fresh `Bearer <ts>.<sig>` < 5 min, 200/201 | 401 expired/invalid; 503 if `MODAL_API_SECRET` unset |
| Git push | exit 0, `git.push_complete` | `push_error`; 300s timeout; 401 if App token expired >1h mid-run |

**Wired `audit_log` actions (13):** `api_key.created`, `api_key.restriction_denied`,
`run.approval_granted`, `entitlement.denied`, `run.created`, `secret.updated`,
`secret.deleted`, `environment.created/updated/deleted`, `installation.linked`,
`installation.relink_blocked`, `sandbox.started`.

---

## Caveats — what NOT to expect yet (design target ≠ observable today)

These are spec-promised but **not wired**. Each is in `CAVEATS` in the fixture; some have a
tripwire test that flips RED when the gap closes (update the fixture then).

- **No public `/v1` API.** Only internal `/api/*` exists. The "spawn an agent via an API
  call" external surface (`POST /v1/agent-runs`, `/events`, `/cancel`) is unbuilt.
  *(Tripwire: `GET /v1/agent-runs` → 404.)*
- **Environment profiles have ZERO runtime effect.** `doSpawn` never reads the profile row;
  no `base_image`/`setup`/`snapshot_id` threaded. CRUD-only metadata. (Environment-*scoped
  secrets* do resolve; the *profile* doesn't shape the sandbox.)
- **Repo entitlement is shadow-mode.** Denied repos are audit-logged (`entitlement.denied`)
  but still allowed to spawn. `ENTITLEMENT_ENFORCE` defaults to `shadow`.
- **Warm repo-image cron is dead.** `repo_images` table doesn't exist; no `scheduled` handler
  is exported (default export is the app only).
- **SandboxProvider abstraction is deferred.** Modal is hardwired (`callModalCreateSandbox`).
- **Audit is partially wired.** 17 of ~30 `AuditActions` emit structured logs only, not durable
  rows (`WIRED_AUDIT_ACTIONS` is the row-writing subset). `audit_log` now has a `trace_id` column.
- **RBAC: session mutations + run read are role-gated.** `requireCapability` is wired on
  secret/environment routes and `session:create/update/delete/stop`, `run:read`, key minting
  (`key:create`). A `member` (role lacking `session:delete`/`update`) is now 403'd on
  DELETE/PATCH `/api/sessions/:id`; `member` keeps `session:create` + `run:read` by design.
  (`POST /api/sessions/:id/start` has no action in the 12-scope role taxonomy, so it stays
  scope-gated only — the one residual.)
- **API-key restrictions enforced only at session-create** (`checkRepoRestriction`); no
  per-request enforcement, `limits_json` not enforced.
- **Billing/evals/quality-gates are design-only.** Cost is accumulated (`total_cost` →
  `modelSpendUsd`) but billing attribution, the eval system, and pre-PR quality gates from
  the design pack are not in the as-built control plane.
- **`push_complete` writes no `artifacts` row.** Only `artifact`-typed events insert into
  `artifacts`; the PR URL rides the event stream. There is no DO read route for `artifacts`.
  (`fixture: push-complete-no-artifacts-row`)

---

## Test coverage — how we know we're there

The conditions above are checked by the automated suite (`npm test`, `@cloudflare/vitest-pool-workers`)
and pinned to `test/fixtures/expected-surface.ts`. Coverage as of this writing:

- **✅ Covered** — the API surface, auth/scope/capability gates, tenant isolation, secrets
  crypto + scope model + versioning, the 13 wired audit actions (most), tracing, run flush,
  entitlement shadow-mode. Anchored by `test/integration/` (`platform-smoke`,
  `platform-regression`, `surface-contract`, `api-key-authorization-layers`,
  `membership-routing-isolation`, `rbac-scope-tripwires`, `audit-row-coverage`,
  `trace-id-echo`, `secret-version-persistence`, `session-fsm-http`, `do-spawn-auth-fsm`,
  `do-bridge-events`, `system-var-merge`) plus the unit suites.
- **🔵 e2e-only** — anything needing a live Modal sandbox (spawn/bridge handshake, token
  stream, git push, snapshot, heartbeat cadence, ACK timing). Exercised by the manual
  `test/e2e/*` smoke scripts, **not** `npm test`.
- **🟡 Needs a small test hook (follow-ups, not yet covered)** — surfaced while writing the
  gap tests; each is `it.skip`'d with a comment in the relevant file:
  - export `buildSandboxEnvVars`/`RESERVED_SYSTEM_KEYS` (or add a `?action=__inspect_env`) to
    unit-test the system-var merge directly (`system-var-merge.test.ts`).
  - add `?action=__set_sandbox_state` to exercise `connecting → failed` at the 30s timeout
    (`do-spawn-auth-fsm.test.ts`).
  - a WebSocket-upgrade test client to assert the human `GET .../ws` path (role-gated by
    design; the api-key ws scope gate IS enforced and tested — low priority).
  - bind `GITHUB_APP_PRIVATE_KEY` + mock `getInstallation()` to assert the
    `installation.linked` / `installation.relink_blocked` audit rows (`audit-row-coverage.test.ts`).
  - persistence-layer `ackId` dedup and a `push_complete → artifacts` write + read route would
    let the two skipped `do-bridge-events.test.ts` cases assert (these are the two as-built
    gaps in Caveats, not just test gaps).
