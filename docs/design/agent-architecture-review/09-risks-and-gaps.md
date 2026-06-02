# Risks and Gaps

> Read-only architecture review of `agent-coordinator` against the intended background-agent platform in `docs/design/background-agent-architecture-pack/`. Each risk below was cross-checked against the actual code (citations are `file:line`). Risks are grouped by category and ordered, within each category, by severity.

Legend for the relationship to the intended design: the pack wants a provider-neutral control plane that hands disposable sandboxes a **signed, short-lived, capability-scoped run contract** and resolves environments/policies/preferences/evals/memory per run. The current system implements two of the pack's nine domains well (multi-tenant control plane, a single Modal data plane) and leaves the rest absent or thin.

---

## Multi-tenancy

### Cross-tenant GitHub repo access via installation-token-by-repo
- **Risk:** GitHub App installation tokens are resolved purely by `(owner, repo)` with no tenant→installation→repo entitlement check. Any org that can create a session naming `owner/repo` receives a `contents:write` + `pull_requests:write` token for that repo, as long as the single shared GitHub App is installed on it.
- **Impact:** A configured tenant can clone and push to repositories belonging to another tenant (bounded only by where the shared App happens to be installed). This is the most serious cross-tenant boundary break in the codebase.
- **Evidence:** `src/lib/github-token-resolver.ts:229` looks up the installation by repo (`/repos/${owner}/${repo}/installation`); `:260-266` mints a write token; the cache key is the global `${owner}/${repo}` (`:170`). The spawn call site `src/do/session-do.ts:1419-1438` passes only `session.repo_owner`/`session.repo_name` with no org check. There is no `github_installations` or `repositories` table (`src/db/app-schema.ts` has only 4 tables).
- **Suggested direction:** Add `github_installations` + `repositories` tables binding each installation/repo to an `organization_id`. Verify entitlement at session-create and again at spawn before minting a token. Make the token cache key org-scoped.

### `__init` debug action is a config-gated cross-tenant escalation primitive
- **Risk:** The `__init` DO action rewrites a DO's `organization_id` and `auth_token_hash` and returns the raw sandbox token. It is reachable because `GET|POST /api/sessions/:id/ws` forwards the raw request (preserving `?action=__init`) to the DO. The only thing preventing it in production is the absence of one environment variable (`ALLOW_LOCAL_ORIGIN`).
- **Impact:** If `ALLOW_LOCAL_ORIGIN` were ever set in production (misconfig, copy-paste, a shared var), `__init` and `POST /api/inject-test-session` would both open immediate cross-tenant escalation. There is no positive `ENVIRONMENT==='production'` assertion as a backstop.
- **Evidence:** `handleInit` at `src/do/session-do.ts:1929-1966` (writes org id + auth hash, returns `raw_token`); gate at `:699` via `isProductionBlockedDebugAction` (`src/lib/debug-action-gate.ts:24` blocks only when action starts with `__` AND `!env.ALLOW_LOCAL_ORIGIN`); raw forward at `src/index.ts:362`. `inject-test-session` gate at `src/index.ts:1119`. `ALLOW_LOCAL_ORIGIN` is absent from `wrangler.jsonc` vars.
- **Suggested direction:** Add a positive production guard (e.g. assert an explicit `ENVIRONMENT !== 'production'`) in addition to the negative `ALLOW_LOCAL_ORIGIN` check, so a single misconfigured var cannot open the escalation path. Longer-term, move test-only DO actions behind a build-time flag so they are not present in the production bundle at all.

### API keys have no scopes/allowlists and rate limiting is disabled
- **Risk:** API keys carry no per-key scopes, allowed-repos, allowed-environments, or IP allowlist, and rate limiting is explicitly disabled. A leaked key has the full authority of its user within the targeted org.
- **Impact:** No least-privilege for machine clients; no per-key blast-radius containment; no throttle against abuse or runaway spend.
- **Evidence:** `src/lib/auth.ts` apiKey plugin with `rateLimit:{enabled:false}`; `requireAuth` (`src/index.ts:119-253`) never reads `apikey.permissions`; the only role gate in the app is the owner check on `GET /api/audit`. The pack's scope vocabulary (`02-...md:147-168`) is unimplemented.
- **Suggested direction:** Implement API-key scopes (`agents:runs:create`, `repos:read`, …), allowed-repos/allowed-environments, expiration, and re-enable rate limiting before opening keys to external customers.

### Org-resolution is duplicated (latent inconsistency)
- **Risk:** A user's Personal Workspace is auto-created in two places with different name/slug/metadata paths.
- **Impact:** Low, but a future divergence (e.g. different default role or metadata) could create subtly inconsistent tenants depending on which path runs first.
- **Evidence:** `src/lib/resolve-context.ts:23-44` (fallback when zero memberships) and the Better Auth `databaseHooks.user.create.after` hook in `src/lib/auth.ts`.
- **Suggested direction:** Consolidate to one creation path; have `resolveContext` rely on the auth hook rather than re-implementing creation.

---

## Secrets

### BYOK is direct env passthrough; no model proxy
- **Risk:** Vendor/tenant model keys are decrypted and injected straight into the sandbox environment. The pack's recommended run-scoped **model proxy** does not exist.
- **Impact:** The platform cannot centrally enforce tenant/model limits, meter or redact at the proxy, fail over between providers, or revoke a single run's model access. The raw key lives in the sandbox process for the run's lifetime.
- **Evidence:** grep for `model.proxy`/`MODEL_PROXY`/`bootstrap.json`/`/bootstrap` across `src/` + `packages/` is empty. Keys are sent as `user_env_vars` at spawn (`src/do/session-do.ts:1496-1524`); the bridge reads them from env. `provider_usage` (`src/db/app-schema.ts:94`, written at `session-do.ts:847`) is post-hoc accounting, not a pre-call gate.
- **Suggested direction:** Introduce a model-proxy endpoint that mints a run-scoped proxy token; route sandbox model calls through it so metering, redaction, limits, and BYOK can be enforced centrally without changing the runtime. This is also the natural enforcement point for `provider_usage` limits.

### Config is pushed at spawn, not pulled via a JIT bootstrap; no signed run token
- **Risk:** The sandbox is bootstrapped with all secrets + repo/model config baked into spawn env vars plus a `SESSION_CONFIG` JSON blob. The auth token is two concatenated UUIDs (opaque, SHA-256 compared) with no `exp`, `run_id`, `capabilities`, or rotation.
- **Impact:** The secret-exposure window is the whole run, not just the moment of use; the token cannot express or limit what a run may do, cannot be cheaply revoked independently of the sandbox, and is not rotated on retry. This diverges from the pack's two-stage `POST /internal/agent-runs/{runId}/bootstrap` + signed run-token model.
- **Evidence:** Token = `randomUUID()+randomUUID()` minted in `doSpawn` and SHA-256-compared on connect (`src/do/session-do.ts` spawn path + the `sha256(token)===auth_token_hash` check); no run-contract fetch (grep empty). Pack: `02-...md:77-122`, `03-...md:143-167`, `04-...md:51-85`.
- **Suggested direction:** Replace the opaque token with a short-TTL signed run token carrying `tenant_id`/`run_id`/`sandbox_id`/`capabilities`/`exp`; add a `GET /bootstrap` endpoint so the runtime pulls secrets/policies/preferences just-in-time. The DO already holds the material to mint and verify such a token.

### Redaction is thin and not global
- **Risk:** Event/log redaction is best-effort regex applied to a single field; run events are persisted verbatim.
- **Impact:** A secret that surfaces in model output, a tool result, or a terminal event is stored unredacted in the DO's `events` table and broadcast to clients.
- **Evidence:** `src/lib/redact-snippet.ts` is applied only to the smoke-test `response_snippet` (`session-do.ts` smoke-test path); `persistEvent` stores `JSON.stringify(event)` with no scrubbing (`src/do/session-do.ts:575-587`); git-stderr URL redaction lives in the sandbox bridge.
- **Suggested direction:** Add a redaction pass over all persisted/broadcast events keyed on the run's known secret values plus secret-shaped patterns. A model proxy would also let redaction happen centrally on model traffic.

---

## Sandbox / runtime isolation

### Provider hardwired to Modal; no `SandboxProvider` seam
- **Risk:** Modal is called inline from the DO and the Modal SDK is imported directly in the data plane. There is no provider interface.
- **Impact:** The pack's provider-neutral principle (“the control plane should not care where the agent runs”) is not realized. There is no local-Docker debugging tier, and adding any provider means editing the ~2,000-line DO and the Modal manager. Provider-specific assumptions are diffused through the DO.
- **Evidence:** `callModalCreateSandbox` (`src/do/session-do.ts:1641-1652`), `api_stop_sandbox` (`:1897`); zero hits for `SandboxProvider`/`createRunSandbox` in `src/`+`packages/`. Pack: `03-...md:7-24`, `08-...md:79-91`.
- **Suggested direction:** Extract a `SandboxProvider` interface (`createRunSandbox`/`sendCommand`/`streamEvents`/`stopSandbox`/`destroySandbox`) with a single `ModalSandboxProvider` implementation now, before more Modal-specific logic accretes in the DO. A local `DockerSandboxProvider` then becomes the cheap debugging tier the pack recommends building first.

### Runtime owns more than the pack's “narrow runtime”; agent and workspace share one container
- **Risk:** The in-sandbox runtime owns git clone/push, OpenCode lifecycle (with a wide `*:*` allow permission), MCP install, code-server/ttyd sidecars, OAuth credential writing, and skill install — all in one container that also holds tenant secrets.
- **Impact:** Large in-sandbox blast radius; the agent and workspace cannot fail independently; provider/runtime changes ripple widely. The per-boot credential rewrite plus broad permissions make a compromised tool call dangerous.
- **Evidence:** Specialist C cites `entrypoint.py:672` (`*:* allow`), `:466` (MCP `npm install -g`), `:415-631` (sidecars), `:719` (write-auth), and `bridge.py` git push. (Runtime internals taken from Specialist C; the control-plane half — secrets injected into this one container — is confirmed at `session-do.ts:1496-1524`.)
- **Suggested direction:** Plan an agent-sidecar vs workspace-container split before allowing user-supplied base images; tighten the OpenCode permission grant from `*:*`.

### Warm / snapshot / restore are built data-plane-side but never driven
- **Risk:** Modal implements warm/snapshot/restore, but the control plane only ever calls create + stop.
- **Impact:** Idle sessions are not snapshotted and resumes do not restore; the lifecycle features the roadmap assumes are dormant. The `snapshot_ready` handler merely stores an OpenCode session id.
- **Evidence:** grep of `src/` for `api_warm_sandbox`/`api_snapshot_sandbox`/`api_restore_sandbox` is empty; endpoints exist at `packages/modal-infra/src/web_api.py:230/307/406`. DO calls only `api_create_sandbox` (`session-do.ts:1652`) and `api_stop_sandbox` (`:1897`).
- **Suggested direction:** Wire snapshot-on-idle and restore-on-resume from the DO's inactivity alarm. This belongs behind the `SandboxProvider` seam so it generalizes across providers.

---

## GitHub access

(See the cross-tenant repo-access risk under **Multi-tenancy** — it is the dominant GitHub risk.) Secondary points:

### No GitHub-connect / repo-listing flow; repos are free-text strings
- **Risk:** Repos are passed as free-text `owner/name`; there is no GitHub App install flow, no repo picker, and no validation that the repo is connected to the tenant.
- **Impact:** No UI/data path to scope which repos a tenant may target, which is what makes the installation-token risk exploitable; also blocks the pack's Initialization page repo picker.
- **Evidence:** `packages/sdk/src/sessions.ts` `parseRepo` accepts free text; `packages/web/src/routes/NewSession.tsx` is a text form; no `github`/`oauth`/`connect` repo-listing code in the web UI (per Specialist E).
- **Suggested direction:** Add a GitHub App install + repo-listing flow that populates the `repositories` table; bind session creation to entitled repos only.

---

## Provider abstraction

(Covered under **Sandbox / runtime isolation** — the absence of `SandboxProvider` is the single highest-leverage architectural gap, because environments, evals, policies, and the run contract all attach to it.)

---

## Storage / memory

### No agent Memory store, no policy/skill store, no DB-backed markdown files
- **Risk:** There is no shared, tenant-scoped, approval-gated memory; no `agent_files`/`agent_file_versions`/`memory_candidates`; no policy or skill store. Skills are static `SKILL.md` files baked into the sandbox image.
- **Impact:** The pack's central knowledge-compounding loop (propose→approve→durable memory, scoped policies/skills, the virtual `/policies` `/memories` `/skills` filesystem) cannot run. Nothing an agent learns survives a run except the git branch it pushes.
- **Evidence:** grep for `agent_files`/`memory_candidate`/`session_snapshots` across `src/`+`drizzle/` is empty; `src/db/app-schema.ts` has only 4 tables; baked skills per Specialist D at `entrypoint.py:356-376`. Pack: `06-...md`.
- **Suggested direction:** When memory enters scope, add `agent_files`/`agent_file_versions`/`memory_candidates` in D1 (the pack's “Postgres tier”) plus an R2 binding for large artifacts, and surface a memory-candidate approval card in the UI.

### No object storage; artifacts are URL pointers
- **Risk:** No R2/KV binding; the `artifacts` table stores only a type/url/metadata pointer.
- **Impact:** Large logs/diffs/screenshots/traces have nowhere durable to live in the control plane; run history cannot show diffs/patches after the sandbox is gone.
- **Evidence:** `wrangler.jsonc` declares only `d1_databases` and `durable_objects`; the `artifacts` DDL in `session-do.ts` is a URL pointer.
- **Suggested direction:** Add an R2 bucket binding and an `agent_artifacts(storage_key,…)` table for run outputs.

---

## Evals

### No eval registry, runner, or rubric system
- **Risk:** Evals are entirely absent. The only “check” is an on-demand `smoke_test` event.
- **Impact:** No quality gate before opening a PR, no rubric/command/diff/security/policy checks, no per-run eval selection, no eval cards. The pack treats evals as first-class multi-tenant resources.
- **Evidence:** no `eval_definitions`/`EvalDefinition`/eval runner anywhere; `smoke_test` is the only verification path. Pack: `07-...md`.
- **Suggested direction:** Likely out of scope for a first multi-tenant beta; if pursued, start with command + diff/path evals bound to repo/environment (the pack's MVP), which need no grader model.

---

## UI / product flow

### Two divergent UIs; the polished one is mocked, the real one is thin
- **Risk:** `packages/chat` (the visually rich, 14-tool-card cockpit) defaults to mock mode and renders a single-column thread with no sidebar/context/header by design. `packages/web` is wired to the real SDK but is a thin chat client. Of the five intended pages, only Chat Workspace exists (partial, duplicated); Diff/PR Review and Agent Rules/Environment are missing; Init and Run History are partial.
- **Impact:** No canonical product UI; the demoable surface is fake; missing pages cannot be added without new backend resources (the SDK exposes only sessions/secrets/auth/me).
- **Evidence:** `packages/chat/src/lib/config.ts` initialMode defaults to `mock`; `runtime.ts:14-17`; `packages/sdk/src/client.ts` exposes only `sessions`/`secrets`/`auth` (+ `me`). Pack: `01-...md`.
- **Suggested direction:** Pick one UI package as canonical (the real-wired `packages/web` for behavior, the `packages/chat` card library for polish), define the shared event model once, and de-mock the chat runtime onto the real DO event stream. Add backend resources (run-event history, PR, environment) before the missing pages.

---

## Operational reliability

### Cron is declared but dead; references a phantom table
- **Risk:** `wrangler.jsonc` declares a daily cron, but `src/index.ts` exports only the Hono app (no `scheduled` handler), so `handleRepoImageCron` never runs. The cron body also queries a `session_snapshots` table that does not exist in any migration.
- **Impact:** Image rebuilds and snapshot cleanup silently never happen; if the cron is later wired without fixing the schema, it will error at runtime.
- **Evidence:** `src/index.ts:1175` (`export default app`); `wrangler.jsonc:33` (cron trigger); `src/cron/repo-image-build.ts:48` (handler), `:287`/`:310` (`session_snapshots` queries); grep for `session_snapshots` in `drizzle/`+`src/db` is empty.
- **Suggested direction:** Either wire the cron (`export default { fetch: app.fetch, scheduled: handleRepoImageCron }`) and add the missing tables, or remove the trigger and the dead file until the snapshot lifecycle is real.

### Drizzle schema vs DO SQLite drift; events lack ordering metadata
- **Risk:** Run state lives in per-DO SQLite recreated idempotently each constructor, separate from the Drizzle-managed D1 schema; persisted events carry no sequence number.
- **Impact:** No single source of truth for run state; event replay ordering depends on a sub-second timestamp rather than a monotonic sequence; no cross-session run history.
- **Evidence:** `initSchema()` recreates DO tables; `events` DDL (`session-do.ts:136-144`) and `persistEvent` (`:575-587`) have no `sequence`/`tenant_id`/`run_id`.
- **Suggested direction:** Add a monotonic `sequence` to events; if run history must survive DO hibernation/cleanup, mirror run + key events into D1.

### Single-var production gate is the only thing protecting two escalation surfaces
- **Risk:** Both `__init` and `inject-test-session` rely solely on the absence of `ALLOW_LOCAL_ORIGIN` in production.
- **Impact:** One misconfigured environment variable opens cross-tenant escalation. (Detailed under Multi-tenancy.)
- **Evidence:** `src/lib/debug-action-gate.ts:24`; `src/index.ts:1119`.
- **Suggested direction:** Add a positive `ENVIRONMENT` assertion and/or strip test actions from production builds.
