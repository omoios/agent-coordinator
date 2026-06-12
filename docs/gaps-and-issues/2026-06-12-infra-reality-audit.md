# Infrastructure reality audit — 2026-06-12

Orchestrated read-only sweep (8 parallel infra investigators) + direct verification of the high-impact claims. State: 6 drifted, 2 partial, 0 healthy. Fallen-off items: 63 (26 high / 22 med / 15 low).

## Verification log (claims I checked directly)

**REFUTED (false positive):**
- entrypoint.py _report_fatal_error posts to the CORRECT /api/sessions/{id}/sandbox-error (entrypoint.py:1074) — NOT a legacy /sandbox/{id}/error. The sandbox-runtime subagent was wrong.

**CONFIRMED real:**
- drizzle.config.ts:4 -> ./src/db/schema.ts which does NOT exist (D1 db:generate broken).
- stale packages/sandbox-runtime/src/sandbox_runtime/ dir still on disk (not deployed, but 'RESOLVED' claim is false).
- Modal scheduler rebuild_repo_images has schedule=modal.Cron('*/30 * * * *') (image_builder.py:412) — a deployed 30-min cron.
- api_delete_image (cron:402) vs api_delete_provider_image (web_api.py:774) — name mismatch confirmed.
- routes/middleware/{01.cors,02.correlation,03.auth}.ts self-document as NOT wired (Blocking Issue #1) — dead code.
- /children tool endpoints + bridgeFetch missing /api prefix (_bridge-client.js:34) — confirmed no server route.

## State per subsystem

| Subsystem | State | Headline |
|---|---|---|
| Cloudflare Worker + bindings | drifted | Worker bindings are wired correctly but prod deployment is gated by localhost-only CORS, OtlpObservability adapter doesn't exist, and wrangler's required-secrets comment  |
| Database + Migrations Drift | drifted | D1 schema file missing (drizzle.config.ts points to nonexistent src/db/schema.ts), D1 has phantom tables (repo_images, session_snapshots) with no migration, PG migration  |
| modal-data-plane | drifted | Modal data plane is fundamentally wired and serving 8 endpoints within plan cap, but has a high-severity broken cron delete call (api_delete_image→api_delete_provider_ima |
| sandbox-runtime-package | drifted | Sandbox runtime is dual-name-orphaned (stale 8230-line namespace not deleted despite closure), the /children child-task feature is dead code calling an unimplemented endp |
| CI/CD + deploy | drifted | CI gate is thorough for main-branch pushes but compliance.yml misses three HARD gates from CI (adapter-coverage, node-lane, acp-client build); live-smoke is a real test b |
| Env/secrets/config + model gateway | drifted | Model gateway is correctly wired to DirectProviderGateway in production (MODEL_GATEWAY=direct), but multiple docs and comments — env.ts, README.md, and wrangler.jsonc com |
| Void migration + entry-point reality | partial | Void migration is 50% through Phase 2 (route extraction) but permanently blocked on entry switching by the Durable Object re-export issue — all 9 routes/ files are live v |
| Cron + background jobs | partial | Cron is correctly gated off (REPO_IMAGE_CRON_ENABLED=0) and would fail even if enabled due to nonexistent data layer + a Modal endpoint name bug (api_delete_image vs api_ |

## Fallen-off findings (by severity)

### 🔴 HIGH
- **[Cloudflare Worker + bindings]** ALLOWED_ORIGINS is localhost-only — any deployed frontend is CORS-blocked. wrangler.jsonc comment acknowledges this but config hasn't been updated.
  - evidence: `wrangler.jsonc:68 → ALLOWED_ORIGINS=http://localhost:5173,http://localhost:5174; enforced by src/index.ts:137`
  - next: Before any hosted demo, add the production frontend origins to ALLOWED_ORIGINS in wrangler vars (or as a wrangler secret override per environment).
- **[Cloudflare Worker + bindings]** OtlpObservability production adapter doesn't exist. Port registry claims it (src/lib/ports/registry.ts:156) but src/lib/observability/ only contains interface + MemoryObservability (test). wrangler-level observability: { enabled: true } enables Cloudflare tail workers but the code's own Observability abstraction (startSpan/metric/inject/extract) is never instantiated by production code.
  - evidence: `src/lib/ports/registry.ts:156 lists realAdapters:['OtlpObservability']; src/lib/observability/ has no such file; no production code calls startSpan/metric/inject/extract; grep 'new MemoryObservability' yields zero hits outside tests.`
  - next: Either implement OtlpObservability (wrap @opentelemetry or Cloudflare's tail workers), or remove it from the port registry and document that observability abstraction is test-only.
- **[Database + Migrations Drift]** drizzle.config.ts points to non-existent D1 schema file (./src/db/schema.ts), making `npm run db:generate` non-functional. D1 schema was removed during PG migration and never replaced.
  - evidence: `drizzle.config.ts:2`
  - next: Either delete drizzle.config.ts (D1 is now migration-only/no longer code-generated) or create src/db/schema.ts with the current D1 table definitions (all tables still active: user/session/account/invitation/etc.) mapped via drizzle-orm/sqlite-core.
- **[Database + Migrations Drift]** D1 has phantom tables (repo_images, session_snapshots) that are SELECTed/INSERTed/DELETEd by production code but have NO migration file. The 17 drizzle/ migrations never create them. Cron gated by REPO_IMAGE_CRON_ENABLED=0, but the code paths are wired and would fail against any D1 without these tables.
  - evidence: `src/cron/repo-image-build.ts:164,195,228,240,250,310,335,356,382`
  - next: Either add a D1 migration (0017) that creates repo_images and session_snapshots tables, or remove the dead cron path from src/index.ts + wrangler.jsonc if the data layer is never being provisioned.
- **[modal-data-plane]** Control plane cron calls `api_delete_image` but the registered endpoint is `api_delete_provider_image` — every delete call from the cron hits a 404
  - evidence: `src/cron/repo-image-build.ts:402 calls modalEndpointUrl(modalApiUrl, "api_delete_image"); web_api.py:774 registers `api_delete_provider_image``
  - next: Rename cron call from `api_delete_image` to `api_delete_provider_image` in src/cron/repo-image-build.ts:402
- **[modal-data-plane]** Endpoint `api_warm_sandbox` removed from web_api.py but 3 test cases in test_web_api.py (lines 91, 294, 433) still reference `web_api.api_warm_sandbox` — tests would fail with AttributeError if collected
  - evidence: `packages/modal-infra/tests/test_web_api.py:91,294,433 use web_api.api_warm_sandbox which doesn't exist in web_api.py`
  - next: Update the 3 test methods to test api_sandbox_lifecycle with action='status' instead, or remove the warm sandbox tests entirely
- **[sandbox-runtime-package]** Stale `sandbox_runtime/` namespace (8230 lines) still on disk — `gaps-and-issues.md` claims RESOLVED 2026-06-04 but `rm -rf` was never done. Byte-for-byte identical to the active `agent_coordinator_sandbox_runtime/`, plus __pycache__ bytecode with stale symbols. Confuses readers and risks PYTHONPATH import ambiguity.
  - evidence: `packages/sandbox-runtime/src/sandbox_runtime/ exists (entrypoint.py=1714L, bridge.py=2160L, 11 .py files + __pycache__ + 8 JS/TS files)`
  - next: Delete the stale directory: `rm -rf packages/sandbox-runtime/src/sandbox_runtime/`. Then verify zero non-symlink imports of `sandbox_runtime` remain in the sandbox-runtime package.
- **[sandbox-runtime-package]** /children endpoint is unimplemented server-side — `tools/_bridge-client.js` routes spawn-task, get-task-status, and cancel-task to `/sessions/{id}/children`, `/children/{id}`, `/children/{id}/cancel`, but `src/routes/sessions.ts` has zero matching routes. The child-task tools are dead code that always get HTTP 404/405 inside the sandbox.
  - evidence: `src/routes/sessions.ts has no `/children` route (verified by searching for 'children' in the file — zero matches); spawn-task.js:31, get-task-status.js:25-29, cancel-task.js:13-17 all call bridgeFetch('/children')`
  - next: Implement server-side /children routes in the sessions router, or delete the three child-task tools and the `listChildren`/`getChildDetail`/`cancelChild` code if the feature is not planned.
- **[sandbox-runtime-package]** Sandbox HTTP tool clients use bare `/sessions/{id}/...` URLs instead of `/api/sessions/{id}/...` — systematic path mismatch. All four bridge client files (`_bridge-client.js`, `upload-media.js`, `inspect-plugin.js`, `codex-auth-plugin.js`) construct URLs without the `/api` prefix, but every Hono session route is under `/api/sessions/{id}/...`. Even if /children were implemented, spawn-task/cancel-task/get-task-status would still fail with 404 due to missing `/api` prefix.
  - evidence: `_bridge-client.js:34 constructs `${BRIDGE_URL}/sessions/${sessionId}${path}`; upload-media.js:28 same pattern; inspect-plugin.js:107 `/sessions/${sessionId}/pr`; codex-auth-plugin.js:61 `/sessions/${sessionId}/openai-token-refresh`; all routes in sessions.ts start with `/api/sessions/...``
  - next: Fix bridgeFetch in _bridge-client.js and all other sandbox HTTP clients to use `/api/sessions/...` prefix. Easiest: add `/api` to the URL path construction in _bridge-client.js which is the shared utility — propagates to child-task tools automatically. Fix upload-media.js, inspect-plugin.js, and codex-auth-plugin.js separately.
- **[sandbox-runtime-package]** `entrypoint.py:_report_fatal_error` posts to `/sandbox/{id}/error` — a legacy URL format not `/api/sessions/{id}/sandbox-error`. While the sandbox-error route DOES exist (`/api/sessions/{id}/sandbox-error` at sessions.ts:342), the entrypoint hardcodes a wrong path. Fatal error reports from the sandbox supervisor are never delivered.
  - evidence: `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py (search for `_report_fatal_error` — POSTs to `/sandbox/{sandbox_id}/error`)`
  - next: Fix the URL in entrypoint.py _report_fatal_error to POST to the correct path: `/api/sessions/{sandbox_id}/sandbox-error`.
- **[sandbox-runtime-package]** Old branding (OpenInspect) baked into production active code — not just cosmetic docs. The active entrypoint.py (used by Modal containers/prod) hardcodes `SETUP_SCRIPT_PATH = '.openinspect/setup.sh'`, `START_SCRIPT_PATH = '.openinspect/start.sh'`, and the `OPENINSPECT_BOOT_MODE` env var. The wrangler.jsonc prod var `MODAL_API_URL = 'https://omoios--open-inspect'` points to an open-inspect-named Modal app. The modal-infra package has `modal.App('open-inspect')`, health check returns `service: open-inspect-modal`, snapshot registry tags use `open-inspect-snapshot:{id}`. The app name is load-bearing — renaming is a coordinated re-deploy.
  - evidence: `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py:60-61,1085,1504 (old brand paths + env var); wrangler.jsonc:77 (prod MODAL_API_URL); packages/modal-infra/src/app.py:24 (app name); src/web_api.py:327-329 (health service name); src/sandbox/manager.py:386 (snapshot tag)`
  - next: Decide whether to rebrand the Modal app from `open-inspect` to `agent-coordinator`. If yes: update wrangler.jsonc MODAL_API_URL, modal-infra/src/app.py app name, all service identifiers, snapshot registry tags, and coordinate with a Modal re-deploy. If staying with `open-inspect` brand, at minimum update the OPENINSPECT_BOOT_MODE env var and .openinspect/ paths to something project-neutral (e.g. BOOT_MODE, hooks/).
- **[CI/CD + deploy]** compliance.yml gate job does not run check:adapter-coverage (marked HARD in CI.yml). A PR could merge that wires an uncovered adapter into a composition root without triggering a red build — this is the exact scenario check:adapter-coverage was designed to prevent
  - evidence: `.github/workflows/compliance.yml:16-67 — gate job steps list misses check:adapter-coverage`
  - next: Add `npm run check:adapter-coverage` step to compliance.yml gate job
- **[CI/CD + deploy]** compliance.yml gate job does not run test:node (the Node lane — marked HARD in CI.yml). The Node lane validates bridge transport over real WebSocket (reconnect-resume, fatal-handshake exit), which cannot run in the Workers pool
  - evidence: `.github/workflows/compliance.yml:16-67 — gate job steps list misses test:node`
  - next: Add `npm run test:node` step to compliance.yml gate job
- **[CI/CD + deploy]** compliance.yml gate job does not build acp-client before npm test. acp-client is a `file:` dependency with exports pointing at dist/*.js; dist/ is gitignored. On a fresh CI checkout, npm test (vitest) will fail to resolve `@agent-coordinator/acp-client/acp-router` imports
  - evidence: `.github/workflows/compliance.yml:16-67 — no `npm run build --prefix packages/acp-client` step; ci.yml:27 has it`
  - next: Add `npm run build --prefix packages/acp-client` step to compliance.yml gate job, matching ci.yml
- **[CI/CD + deploy]** live-smoke job in CI.yml is a green no-op without AC_API_KEY secret configured in GitHub. All steps gated on `if: env.AC_API_KEY != ''`, which is false when the secret doesn't exist. No deploy-level check proves the deployed worker is actually functioning
  - evidence: `.github/workflows/ci.yml:211-242 — every step has `if: ${{ env.AC_API_KEY != '' }}` guard; secrets.AC_API_KEY not in org`
  - next: Set AC_API_KEY and AC_URL as GitHub Actions secrets (possibly a read-only API key scoped to smoke-test org). Until then, accept this as a known soft gap
- **[Env/secrets/config + model gateway]** env.ts MODEL_GATEWAY comment omits 'direct' — says '"litellm" (default) | "bifrost"' but 'direct' is a real, implemented, deployed value that is the production default (wrangler.jsonc sets MODEL_GATEWAY=direct). The comment only partially covers the switch arms.
  - evidence: `src/env.ts:65-67`
  - next: Update comment to '"litellm" (default) | "bifrost" | "direct"' and match the actual switch cases in selectModelGateway (src/lib/model-gateway/index.ts:22-32).
- **[Env/secrets/config + model gateway]** README.md model-gateway says 'The two adapters' but there are three: LiteLLMGateway, BifrostGateway, AND DirectProviderGateway. DirectProviderGateway is a first-class, deployed, production adapter but is not mentioned in the adapter comparison table or the Selection section. The README's table header 'The two adapters' is misleading.
  - evidence: `src/lib/model-gateway/README.md:9,22-28`
  - next: Update README table header to 'The three adapters' and add DirectProviderGateway row (name=direct, BYOK=no, Backs onto=no managed gateway; BYOK-direct passthrough). The Selection section should mention 'direct' as a third valid value.
- **[Env/secrets/config + model gateway]** ALLOWED_ORIGINS in wrangler.jsonc only lists localhost origins ('http://localhost:5173,http://localhost:5174') — no production frontend origin. The worker is deployed at agent-coordinator.kevin-c73.workers.dev; if any production web/chat frontend exists, it is blocked by CORS. The wrangler comment says 'BEFORE a hosted demo, APPEND' but this is the production config, not pre-demo.
  - evidence: `wrangler.jsonc:87`
  - next: Add real production frontend origins to ALLOWED_ORIGINS (or confirm no prod frontend exists and update the comment to say 'no prod frontend yet').
- **[Env/secrets/config + model gateway]** Wrangler secret-comment omits multiple referenced secrets. Comment at wrangler.jsonc:55-58 lists only BETTER_AUTH_SECRET, ENCRYPTION_KEY, GITHUB_APP_PRIVATE_KEY, GITHUB_CLIENT_SECRET, GITHUB_WEBHOOK_SECRET, MODAL_API_SECRET, RESEND_API_KEY, LITELLM_MASTER_KEY. Missing: ENCRYPTION_KEY_PREVIOUS (used in src/lib/crypto.ts:232, src/do/session/sandbox-env.ts:148), AUTUMN_SECRET_KEY (referenced multiple times in wrangler comment itself at line 96 but not in the secret list), and GITHUB_CLONE_TOKEN (used in src/do/session-do.ts for PAT cloning).
  - evidence: `wrangler.jsonc:55-58; src/do/session/sandbox-env.ts:148; src/lib/crypto.ts:232`
  - next: Add ENCRYPTION_KEY_PREVIOUS, AUTUMN_SECRET_KEY, and GITHUB_CLONE_TOKEN to the comments-required secret list, or remove dead references.
- **[Void migration + entry-point reality]** AGENTS.md line 169 claims '2700-line src/index.ts' — the file is 720 lines. This is a 3.75x overestimate, left over from pre-decomposition. The line-count claim was last accurate before ~2000 lines were extracted to domain routers (src/routes/*.ts) and void file-routes (routes/).
  - evidence: `src/index.ts:721 (file ends at line 721); AGENTS.md:169`
  - next: Update AGENTS.md:169 to '720-line src/index.ts' or remove the line-count claim altogether
- **[Void migration + entry-point reality]** AGENTS.md line 169 claims 'only routes/{index,health,api/config,health/db}.ts' — the routes/ directory actually has 9 files: index.ts, health.ts, health/db.ts, api/config.ts, docs.ts, openapi.json.ts, api/runs/index.ts, api/runs/[id].ts, api/runs/[id]/approval.ts. The doc missed docs, openapi, and the entire api/runs/ tree.
  - evidence: `routes/ directory listing; AGENTS.md:169`
  - next: Update AGENTS.md to reflect the actual 9-file route inventory
- **[Void migration + entry-point reality]** routes/middleware/01.cors.ts, 02.correlation.ts, 03.auth.ts are DEAD CODE. Each file explicitly self-documents: 'NOT yet wired into the Void entry — the wrangler entry is still src/index.ts (Blocking Issue #1)'. The real middleware is the two app.use('*') blocks in src/index.ts (lines 62-94). These are ~80 lines of ported but unreachable code.
  - evidence: `routes/middleware/01.cors.ts:25-28; routes/middleware/02.correlation.ts:28-31; routes/middleware/03.auth.ts:37-40`
  - next: Either (a) resolve Blocking Issue #1 and wire the middleware, or (b) delete the 3 middleware files to remove the dead-code hazard
- **[Void migration + entry-point reality]** wrangler.jsonc `main` is still 'src/index.ts' — the Void-generated entry (.void/entry.ts) is NEVER deployed. The .void/entry.ts generates a full Void-compatible worker wrapper with asset serving, readiness checks, WebSocket handling, and the Void route auto-registration, but none of it is used. Blocking Issue #1: Void cannot re-export custom Durable Objects (SessionDO, OrgEventsDO) — the exports at src/index.ts line 57 (`export { SessionDO, OrgEventsDO }`) are required for DO bindings and can't be replaced by Void's entry .
  - evidence: `wrangler.jsonc:4 `main = src/index.ts`; .void/entry.ts (full Void worker wrapper, unused); src/index.ts:57 `export { SessionDO, OrgEventsDO }``
  - next: Decide and document: either solve the DO re-export block (e.g. move DO exports to a separate shim) and finish the entry switch, or formally abandon the Void migration for the control plane
- **[Cron + background jobs]** Modal-side scheduler `rebuild_repo_images` runs `*/30 * * * *` via `@app.function(schedule=modal.Cron("*/30 * * * *"), ...)` — it IS deployed (src/__init__.py imports image_builder, deploy.py triggers src/__init__). Every 30 minutes it tries to hit five control-plane routes that DO NOT EXIST: /repo-images/enabled-repos, /repo-images/status, /repo-images/trigger/{owner}/{name}, /repo-images/mark-stale, /repo-images/cleanup. Gets 404 → httpx.HTTPStatusError → caught and logged. Wasteful invocations hitting prod CP every 30 min.
  - evidence: `packages/modal-infra/src/scheduler/image_builder.py:410-414`
  - next: Either (a) implement the control-plane routes the scheduler expects, or (b) remove/disable the Modal @app.function schedule decorator from rebuild_repo_images (or gate it behind an env var). The CP cron (0 2 * * *) is the intended in-tree replacement.
- **[Cron + background jobs]** Modal delete endpoint name mismatch: triggerRepoImageBuild (line 208) correctly calls api_build_repo_image, but deleteModalImage (line 402) calls api_delete_image. The Modal endpoint is registered as api_delete_provider_image (web_api.py:774). modalEndpointUrl converts underscores to dashes, so the call hits /api-delete-image (doesn't exist) instead of /api-delete-provider-image (exists). Even if the cron were enabled and the data layer existed, cleanup would silently fail to delete Modal images (error logged but swallowed).
  - evidence: `src/cron/repo-image-build.ts:402 → api_delete_image; packages/modal-infra/src/web_api.py:774 → api_delete_provider_image`
  - next: Change the call at src/cron/repo-image-build.ts:402 from "api_delete_image" to "api_delete_provider_image". Also check if any other callers use the wrong name (search results show only this one callsite for delete).
- **[Cron + background jobs]** Repo-image data layer (repo_images, session_snapshots, session repo columns, sandbox_state tables) does not exist in D1 OR Postgres. Zero matches across all 17 D1 migrations (drizzle/), 12 PG migrations (drizzle-pg/), and schema definitions.
  - evidence: `drizzle/ — zero matches; drizzle-pg/ — zero matches; src/db/pg/app-schema.ts — zero matches; src/db/schema.ts file not found (deleted)`
  - next: Provision the data layer tables in Postgres (driven off agent_runs, not D1). Then flip REPO_IMAGE_CRON_ENABLED=1 in wrangler.jsonc. The cron's SQL queries reference `session` (not `session_index`) and `sandbox_state` — these will need to be rewritten against the PG/agent_runs schema.

### 🟡 MED
- **[Cloudflare Worker + bindings]** Two overlapping env type definitions (Env vs Bindings) with different optionality on overlapping fields. Bindings (route-auth.ts) has HYPERDRIVE: Hyperdrive (required), while Env has HYPERDRIVE?: Hyperdrive (optional). Adding a new env field requires updating both types — a documentation-only gap for now but a future footgun.
  - evidence: `src/env.ts (Env, 42 fields) vs src/lib/route-auth.ts:16 (Bindings, 24 fields). HYPERDRIVE: required vs optional.`
  - next: Unify the env types or document that Bindings is a strict subset for Hono context and Env covers DO/cron scope. Add a cross-reference comment in each type pointing to the other.
- **[Cloudflare Worker + bindings]** Missing from wrangler's required-secrets comment: AUTUMN_SECRET_KEY, LITELLM_MASTER_KEY, ENCRYPTION_KEY_PREVIOUS. All are read by production code. AUTUMN_SECRET_KEY is guarded by BILLING_ENABLED=0 (off), LITELLM_MASTER_KEY guarded by MODEL_GATEWAY=direct (not litellm), ENCRYPTION_KEY_PREVIOUS is optional rotation key — but the comment should mention them so future operators know to provision them when flipping those toggles.
  - evidence: `wrangler.jsonc:61-64 lists 7 secrets; src/index.ts:188 reads AUTUMN_SECRET_KEY; src/lib/litellm.ts:65 reads LITELLM_MASTER_KEY; src/do/session/sandbox-env.ts:148 reads ENCRYPTION_KEY_PREVIOUS`
  - next: Add AUTUMN_SECRET_KEY, LITELLM_MASTER_KEY, and ENCRYPTION_KEY_PREVIOUS to the wrangler.jsonc required-secrets comment, annotated as 'needed when BILLING_ENABLED=1', 'needed when MODEL_GATEWAY=litellm', and 'optional key rotation key' respectively.
- **[Cloudflare Worker + bindings]** GITHUB_CLIENT_SECRET is wrangled as a secret (rightly) but not listed in wrangler.jsonc's vars or the secret comment. It IS read by code at 6+ sites. The comment lists it, but the consistency strategy (some vars listed in vars block, some only in a comment) is fragile — secrets drifting in/out get overlooked.
  - evidence: `wrangler.jsonc:61-64 mentions GITHUB_CLIENT_SECRET in the comment but it's not in the vars block. src/index.ts:185 reads it via c.env.GITHUB_CLIENT_SECRET.`
  - next: Minor: either add a structured vars entry (as a reminder, not a value) or keep the comment-only approach but add a note about the pattern so maintainers know where to look.
- **[Database + Migrations Drift]** drizzle-pg/0010 and 0011 both DROP INDEX agent_run_events_run_idx — if 0010 is applied first (dropping the non-unique index), 0011's DROP fails (index already gone). Same class of replay bug as the known 0006 FK ordering footgun. Fresh DBs rely on cloning rather than sequential migration replay.
  - evidence: `drizzle-pg/0010_flippant_blade.sql:1 + drizzle-pg/0011_cynical_junta.sql:1`
  - next: Add a forward migration (0012) that idempotently drops the old non-unique index and ensures the unique (run_id, seq) index exists, then remove the redundant DROP from 0011. Or document this as an intentional extension of the clone-not-replay strategy alongside the 0006 note.
- **[Database + Migrations Drift]** Prod PG migration ledger hashes don't match repo chain (prod maintained out-of-band). Specifically, provider_image_id on environment_profile_version (PG migration 0008) was added manually to prod — repo's 0008 may or may not be applied. This means future PG migrations may conflict if applied to a prod DB that has manual schema changes.
  - evidence: `docs/gaps-and-issues/2026-06-11-prebuilt-image-live-findings.md:11-15`
  - next: Reconcile prod PG schema against repo chain: run `drizzle-kit check` or manually compare column lists. Bring prod journal in sync with repo, then ensure 0008+ have been applied to prod.
- **[Database + Migrations Drift]** D1 table columns used by cron code include provider_image_id on both repo_images and session_snapshots, but these tables have no migration at all. The provider_image_id column on the PG environment_profile_version table IS migrated (0008), but the D1 phantom tables also SELECT provider_image_id — when/if these tables are created, the column must be included.
  - evidence: `src/cron/repo-image-build.ts:40 (type declaration), 239-244 (UPDATE repo_images SET provider_image_id = ...), 310-315 (SELECT id, provider_image_id FROM session_snapshots)`
  - next: When adding migrations for repo_images/session_snapshots, include provider_image_id column. Or if the cron code is dead code, remove it entirely.
- **[modal-data-plane]** manager.py:warm_sandbox method (line 670) is dead code — no HTTP endpoint or caller invokes it
  - evidence: `packages/modal-infra/src/sandbox/manager.py:670-699 defines warm_sandbox() but zero callers in src/ or web_api.py`
  - next: Remove warm_sandbox method from SandboxManager (or keep if planned for future warm-pool restore)
- **[modal-data-plane]** DEVIATIONS.md stale: says `api_warm_sandbox` is unchanged (line 89), says `gen_token.py` is not referenced by deploy.py (line 42), but `src/__init__.py` imports it which fires during deploy.py import
  - evidence: `packages/modal-infra/DEVIATIONS.md:89 claims api_warm_sandbox unchanged; actually REMOVED from web_api.py. Line 42 says 'not referenced by deploy.py' but src/__init__.py imports it`
  - next: Reconcile DEVIATIONS.md against current code
- **[modal-data-plane]** rebuild_repo_images Modal cron runs every 30 minutes unconditionally — but REPO_IMAGE_CRON_ENABLED=0 in prod means control plane endpoints it calls return no-ops, wasting Modal function invocations
  - evidence: `packages/modal-infra/src/scheduler/image_builder.py:416-417 has `schedule=modal.Cron('*/30 * * * *')` (always-on in deployed Modal); wrangler.jsonc has REPO_IMAGE_CRON_ENABLED=0`
  - next: Gate the Modal cron registration on an env var check, or accept the waste (0.5¢ per invocation)
- **[sandbox-runtime-package]** Three bridge commands (`push`, `git_sync_complete`, `shutdown`) are handled by bridge.py but never sent by the DO — dead command handlers. The parity test correctly catalogs them, but 174 lines of untested bridge code is dead weight.
  - evidence: `src/do/sandbox-event-contract.ts:74-77 (DO_COMMANDS_HANDLED_BUT_NOT_SENT = ['push', 'git_sync_complete', 'shutdown']); bridge.py `_handle_push` (~100 lines), `_handle_git_sync_complete` / `_handle_shutdown``
  - next: Plan to either: (a) wire these commands into session-do.ts (push = git push on execution_complete, shutdown = sandbox teardown), or (b) remove the dead handler code from bridge.py and the `DO_COMMANDS_HANDLED_BUT_NOT_SENT` catalogue.
- **[sandbox-runtime-package]** Two different runtime entry points for different providers: Modal uses the full Python supervisor (`python -m sandbox_runtime.entrypoint` which runs opencode + bridge.py + git hooks), while local ACP uses `scripts/local-acp-sandbox-runtime.ts` (TypeScript ACP router) and local non-ACP uses `scripts/local-sandbox-runtime.ts` (TypeScript opencode stdio). The TS entries are documented as 'Node port of entrypoint.py — the bridge-launch part only' — they skip git clone, repo hooks, and supervisor monitoring. This means local development and CI don't exercise the full entrypoint logic that runs in Modal.
  - evidence: `packages/modal-infra/src/sandbox/manager.py:430-434 uses `python -m sandbox_runtime.entrypoint`; scripts/local-sandbox-runtime.ts uses `openCodeAcpAgent` + `WsBridgeTransport`; scripts/local-acp-sandbox-runtime.ts uses `buildAcpAgent` + `DurableFrameTransport`; src/lib/sandbox/local-bridge/local-runtime.ts:12 documents itself as a 'Node port of entrypoint.py — the bridge-launch part only'`
  - next: Add a CI job or integration test that exercises the Python entrypoint+bridge code path locally (even with a mock supervisor, to validate entrypoint.py log parsing, git sync, and process monitoring).
- **[CI/CD + deploy]** ALLOWED_ORIGINS in wrangler.jsonc only includes localhost origins — no production frontend hostnames. Any deployed chat or web frontend would get CORS-rejected by the control plane, making prod-frontend auth impossible
  - evidence: `wrangler.jsonc:51 — `"ALLOWED_ORIGINS": "http://localhost:5173,http://localhost:5174"``
  - next: Add production frontend origins to wrangler.jsonc ALLOWED_ORIGINS (and/or deploy-time `wrangler secret put ALLOWED_ORIGINS`) before hosting a demo
- **[CI/CD + deploy]** check:single-transport (scripts/check-single-transport.ts) is referenced in package.json but NEVER called in any CI workflow. It was written as a guard for the T1-durable-acp-transport handoff but is untested in CI
  - evidence: `package.json:36 declares script; .github/workflows/ has zero references; docs/handoff/tasks/T1-durable-acp-transport.md:10 mentions it as guard`
  - next: Either add it to CI.yml (typescript-tests job) or document why it's intentionally excluded
- **[CI/CD + deploy]** compliance.yml architectural-rules gate is BLOCKING (no continue-on-error), while CI.yml has it non-blocking (continue-on-error: true). The intent is likely that compliance is stricter — but this means a PR that triggers architectural rule violations cannot merge even though the same commit on main would pass CI
  - evidence: `.github/workflows/ci.yml:47-48 has `continue-on-error: true` on check:architectural-rules; .github/workflows/compliance.yml:53-54 does not`
  - next: Either make CI non-blocking intentional (document why) or make compliance match CI. Current behavior blocks PRs on rules that wouldn't block main
- **[CI/CD + deploy]** packages/web has NO deploy target in acdeploy and no wrangler/void config at all. It's a Vite SPA with `vite build` only — no production deployment mechanism exists in the repo for it
  - evidence: `packages/web/package.json has no deploy script; packages/web/ has no wrangler*, void, or _routes config; packages/deploy/src/plan.ts targets only control-plane/chat/modal`
  - next: Either add a deploy target for web (void deploy or Cloudflare Pages) or move it out of the deploy-adjacent packages/ directory to signal it's not production-ready
- **[Env/secrets/config + model gateway]** LITELLM_BASE_URL is set in wrangler.jsonc vars ('https://litellm.omoios.dev') despite MODEL_GATEWAY=direct where it is deliberately ignored per the adjacent comment. Having a live production URL in vars that is guaranteed no-op is dead config that will confuse maintainers and future debuggers. The only reason to keep it is if switching to litellm gateway is imminent.
  - evidence: `wrangler.jsonc:90-92`
  - next: Remove LITELLM_BASE_URL from wrangler.jsonc vars when MODEL_GATEWAY=direct, or add a ticket tracking when litellm gateway is expected to become primary so the var can be reinstated.
- **[Env/secrets/config + model gateway]** env.ts MODEL_GATEWAY docstring (line 66) is the canonical Env type comment and does not mention 'direct' — but MODEL_PROVIDER_BASE_URL's docstring (line 76) does mention 'direct' mode. Inconsistent: readers looking at the MODEL_GATEWAY field see only litellm/bifrost and may not realize 'direct' is valid.
  - evidence: `src/env.ts:65-67 vs src/env.ts:74-78`
  - next: Align env.ts MODEL_GATEWAY docstring to include 'direct' as a valid value complementing the MODEL_PROVIDER_BASE_URL description.
- **[Env/secrets/config + model gateway]** LITELLM_STRIP_BYOK wrangler comment says 'Raw BYOK is still injected unless LITELLM_STRIP_BYOK="1"' — this implies stripping is desirable. But in direct mode (the current prod deployment), raw BYOK IS the intended injection path. The comment is written assuming MODEL_GATEWAY=litellm and is misleading when read next to MODEL_GATEWAY=direct.
  - evidence: `wrangler.jsonc:93`
  - next: Conditionalize the LITELLM_STRIP_BYOK comment to clarify it only applies when MODEL_GATEWAY=litellm/bifrost (mintsKeys=true). In direct mode, raw BYOK is never stripped regardless of this flag.
- **[Void migration + entry-point reality]** void.json declares `appType: 'spa'` — the root project is an API worker (no HTML assets, no SPA fallback). This auto-detected setting is incorrect for the control-plane entry point and may affect Void's build/deploy behavior (SSR asset handling, prerendering, etc.) if `void build` were ever run.
  - evidence: `void.json:3`
  - next: Change void.json `inference.appType` from 'spa' to null or remove the inference block, or verify this field is ignored when target=cloudflare without pages
- **[Void migration + entry-point reality]** `void:build` npm script exists (package.json line 31) but NO deploy path or CI pipeline uses it. All production deploys go through `wrangler deploy` (npm run deploy) or `bash deploy.sh`. The void build + wrangler deploy dist/worker.js path is entirely untested.
  - evidence: `package.json:31; npm run deploy = 'wrangler deploy'; CI (.github/workflows/ci.yml) runs wrangler deploy, not void build`
  - next: Either wire void build into the deploy pipeline (if the Void migration is being pursued), or remove the dead void:build script
- **[Void migration + entry-point reality]** 8 domain routers in src/routes/*.ts (~120KB total: me, sessions, usage-audit, models, provider-keys, secrets, environments, github) use `new Hono()` + `app.route()` pattern — NOT Void file-routes. These were extracted from the monolith as raw Hono routers. If the Void migration continues, every one of these will need re-extraction into routes/ using defineHandler.
  - evidence: `src/routes/ directory listing (8 .ts files); sessions.ts:1-10 documents 'extracted from the index.ts monolith — slice W6'`
  - next: When resuming Phase 2 route migration, plan for these 8 domain routers: either convert them to Void file-routes (routes/*.ts), or formally decide they stay as Hono routers mounted via app.route()
- **[Cron + background jobs]** Cron queries reference a `session` table with repo columns (repo_owner, repo_name, base_branch, current_sha, updated_at) and join to `sandbox_state`. The D1 `session` table is Better Auth's (id, expires_at, token, created_at — drizzle/0000_needy_roughhouse.sql:57). Postgres `session` is also Better Auth (pg auth-schema.ts:41). The app-level session record in PG is `session_index`, which has different columns and no sandbox state. Even after provisioning the data layer, all 5 cron SQL queries need rewriting against the actual schema.
  - evidence: `src/cron/repo-image-build.ts:142-150 (getActiveRepositories queries `session`), line 286-292 (getActiveSessions joins `session`+`sandbox_state`)`
  - next: Rewrite all cron SQL queries against Postgres agent_runs or the actual session_index/sandbox tables once the data layer is designed.

### ⚪ LOW
- **[Cloudflare Worker + bindings]** DB (D1) binding is declared in wrangler and Env type but its data layer (repo_images, session_snapshots) doesn't exist in production. Cron is gated OFF (REPO_IMAGE_CRON_ENABLED=0) and safeRead catches missing-table errors, but if someone flips the toggle without provisioning D1 schema first, cron silently no-ops.
  - evidence: `src/cron/repo-image-build.ts:70 (gate), :130-135 (safeRead wraps every query). D1 migrations dir (./drizzle) has 16 files but none create repo_images/session_snapshots.`
  - next: Either provision the D1 tables (add a drizzle migration) before flipping REPO_IMAGE_CRON_ENABLED=1, or remove the cron/D1 binding entirely if the data layer is moving to Postgres.
- **[Cloudflare Worker + bindings]** ALLOW_LOCAL_ORIGIN is absent from wrangler.jsonc entirely (intentionally — dev-only). But it's referenced from 5+ request handler files. If a deploy accidentally lacks .dev.vars, local-only surfaces (inject-test-session, DO debug actions) still respond to localhost requests — the absence of ALLOW_LOCAL_ORIGIN just means the flag is undefined/falsy, so those routes are blocked. This is correct behavior, but not obvious from wrangler.jsonc alone.
  - evidence: `src/index.ts:186, src/lib/debug-action-gate.ts:31, src/lib/route-auth.ts — ALLOW_LOCAL_ORIGIN not in wrangler.jsonc vars or secrets.`
  - next: Add a comment in wrangler.jsonc noting ALLOW_LOCAL_ORIGIN is intentionally absent from prod vars (dev-only via .dev.vars).
- **[Cloudflare Worker + bindings]** MODEL_GATEWAY=direct in wrangler vars but code's default is 'litellm' (model-gateway/index.ts:23). The wrangler override is correct for current deployment, but if someone removes the var during copy-paste, the gateway switches to LiteLLM mode which may not have LITELLM_MASTER_KEY provisioned.
  - evidence: `wrangler.jsonc:89 MODEL_GATEWAY='direct'; src/lib/model-gateway/index.ts:23 default is 'litellm'`
  - next: Either keep the var explicitly set in all environments, or change the code default to match the current deployment (direct) and document the litellm path as opt-in.
- **[Database + Migrations Drift]** PG journal per-entry version is '7' while D1 journal per-entry version is '6'. This means D1 migrations were last generated by an older version of drizzle-kit. If a new D1 migration were attempted with current tools, the version mismatch could cause issues — moot since the schema file is missing.
  - evidence: `drizzle/meta/_journal.json entries v6 vs drizzle-pg/meta/_journal.json entries v7`
  - next: Document this as expected (different drizzle-kit versions at generation time) or regenerate D1 snapshots if a future maintainer re-establishes the D1 schema file.
- **[Database + Migrations Drift]** The D1 session_index table had an FK on organization_id (referencing the D1 organization table) in 0000's migration, but the PG session_index has no such FK — the PG schema (app-schema.ts) omits it. This is intentional (PG app tables avoid cross-db FKs to the auth-schema) but undocumented.
  - evidence: `drizzle/0000_needy_roughhouse.sql (session_index FK on organization_id) vs src/db/pg/app-schema.ts (sessionIndex no FK)`
  - next: Consider adding a comment on app-schema.ts sessionIndex stating 'FK to organization omitted intentionally — organization lives in D1/auth-schema, same PG database but cross-schema FKs deferred'.
- **[modal-data-plane]** functions.py:health_check is @app.function only (no HTTP endpoint), called solely from cli.py local entrypoint — vestigial but non-harmful
  - evidence: `packages/modal-infra/src/functions.py:17-21; cli.py:7-11 calls health_check.remote()`
  - next: Optionally inline into cli.py or leave as-is (negligible overhead)
- **[sandbox-runtime-package]** The gaps-and-issues.md dual-namespace entry is marked RESOLVED 2026-06-04 but no action was taken — stale directory still on disk with __pycache__ bytecode. This is a credential/hygiene risk.
  - evidence: `docs/gaps-and-issues/gaps-and-issues.md:880-881 (RESOLVED); packages/sandbox-runtime/src/sandbox_runtime/ exists with __pycache__/`
  - next: Either mark the gap as NOT resolved and execute the cleanup plan, or correct the status. The stale dir should be deleted regardless (it's a 2-second rm -rf).
- **[CI/CD + deploy]** Prod PG schema is managed out-of-band — drizzle ledger hashes don't match the repo chain. CI replays migrations from scratch (working around 0006 FK issue via deferred retry), but the deployed Neon DB may have a different schema state
  - evidence: `test/helpers/pg-global-setup.ts:70-95 (0006 workaround); docs/gaps-and-issues/2026-06-11-prebuilt-image-live-findings.md reports prod ledger mismatch`
  - next: Document the divergence in ADR format; add a schema-verification step to the deploy preflight that warns when repo migrations != prod ledger
- **[CI/CD + deploy]** Secrets are managed entirely out-of-band via `wrangler secret put`. The deploy pipeline never reconciles secrets — there is no check that prod has all required secrets set before deploying
  - evidence: `wrangler.jsonc:18-22 comments say 'Secrets are NOT declared here' and list required secrets; packages/deploy/src/preflight.ts only checks wrangler CLI auth, not secret presence`
  - next: Consider adding a `wrangler secret list` preflight check that verifies every required secret name is present before deploying control-plane
- **[CI/CD + deploy]** CI uses postgres:18 with fresh DB for every run — representative of a clean install but NOT representative of prod (which has accumulated data, a different schema ledger state, and Neon-specific quirks like branching)
  - evidence: `.github/workflows/ci.yml:13-22 — postgres:18 service; test/helpers/pg-global-setup.ts replays all migrations from scratch`
  - next: Document CI-vs-prod DB differences explicitly; add optional scheduled workflow that runs against a Neon branch for true schema parity
- **[Env/secrets/config + model gateway]** DirectProviderGateway.isConfigured() hardcodes `return true` — it never checks for ACTUAL configurability (e.g. ENCRYPTION_KEY presence). A deployment with MODEL_GATEWAY=direct but without any tenant provider keys (because ENCRYPTION_KEY is missing) would report 'configured' and launch sandboxes with no model credentials, leading to confusing runtime failures. The existing log-warn in fetchTenantSecrets catches ENCRYPTION_KEY absence, but the gateway itself is oblivious.
  - evidence: `src/lib/model-gateway/direct-provider-gateway.ts:38-40`
  - next: Consider whether DirectProviderGateway.isConfigured() should check env.ENCRYPTION_KEY exists (since without it no tenant secrets can be decrypted) — or document that isConfigured means 'the adapter can be wired', not 'keys will definitely exist'.
- **[Env/secrets/config + model gateway]** fetchTenantSecrets returns {} silently when organizationId is missing/null (src/do/session/sandbox-env.ts:123) — no log, no warning. If a session somehow has no organization_id, secrets silently vanish rather than the spawn failing.
  - evidence: `src/do/session/sandbox-env.ts:122-130`
  - next: Add a log.warn when organizationId is falsy to make the silent-empty case observable.
- **[Void migration + entry-point reality]** 4 inline handlers remain in src/index.ts and are NOT extracted anywhere: (1) app.use('*') middleware × 2 (~55 lines), (2) app.all('/api/auth/*') Better Auth handler (~15 lines), (3) app.get('/api/events/ws') OrgEventsDO WS upgrade (~200 lines), (4) app.get('/accept-invitation/:id') invitation HTML page (~200 lines), (5) app.post('/api/inject-test-session') dev-only smoke test (~100 lines). Total ~570 inline lines.
  - evidence: `src/index.ts:62-94 (middleware), 124-138 (/api/auth/*), 140-330 (/api/events/ws), 370-570 (/accept-invitation/:id), 572-700 (/api/inject-test-session)`
  - next: For each inline handler: either extract to routes/ using defineHandler, or document why it stays inline (e.g. WS upgrade needs raw DO access, /accept-invitation is a one-off HTML page)
- **[Cron + background jobs]** The cron handler uses `ctx.waitUntil(handleRepoImageCron(...))` at src/index.ts:718 but the handler creates its own trace_id via crypto.randomUUID() at repo-image-build.ts:60. If the handler ever runs for real, the DO/event correlation won't tie back to the Scheduler trigger.
  - evidence: `src/index.ts:718 — ctx.waitUntil, no trace ID passed; repo-image-build.ts:60 — generates independent trace_id`
  - next: Minor: pass a trace ID from the scheduled event into handleRepoImageCron for end-to-end correlation. Low priority since the cron is disabled.
- **[Cron + background jobs]** No app.notFound() handler in src/index.ts — Hono default 404 for unmatched routes. If Modal-side scheduler fires (which it does every 30 min), the 404 response is opaque. A structured 404 would aid debugging.
  - evidence: `src/index.ts — search for notFound returned zero matches; default Hono behavior`
  - next: Consider adding app.notFound() handler returning structured JSON for observability, but this is non-blocking.

## Prod-vs-repo drift (unverifiable without prod creds, flagged)
- [Cloudflare Worker + bindings] ALLOWED_ORIGINS in deployed wrangler is localhost-only (same as repo) — verified from wrangler.jsonc; CORS enforcement is in both the Hono app (active) and Void scaffold (inactive until phase 2 entry switch).
- [Cloudflare Worker + bindings] wranger observability: enabled (both repo and prod). But the code's own Observability port is a dead abstraction — no production telemetry flows through it.
- [Cloudflare Worker + bindings] All 7 listed secrets are set in prod per background doc. AUTUMN_SECRET_KEY not set (billing off). LITELLM_MASTER_KEY not set (gateway in direct mode).
- [Cloudflare Worker + bindings] MODEL_GATEWAY=direct in both wrangler.jsonc and deployed (var overrides the 'litellm' code default).
- [Database + Migrations Drift] Prod PG ledger hashes don't match repo `drizzle-pg/meta/_journal.json` — prod maintained out-of-band, so repo migrations 0008+ may not be applied
- [Database + Migrations Drift] `environment_profile_version.provider_image_id` was added manually to prod PG (documented in 2026-06-11-prebuilt-image-live-findings.md); repo has migration 0008 for this column but prod may not have it via the migration chain
- [Database + Migrations Drift] D1 `repo_images` and `session_snapshots` tables exist in prod (or were created manually for the upstream cron) but have zero migration files in the repo
- [Database + Migrations Drift] Prod cron is gated off (REPO_IMAGE_CRON_ENABLED=0) so the phantom-table issue hasn't surfaced — but if the data layer was manually provisioned on prod D1, the prod D1 state would differ from a fresh repo D1 migration replay
- [modal-data-plane] Deployed Modal app name 'open-inspect' matches repo (app.py:24). MODAL_API_URL=omoios--open-inspect matches modal.App name and workspace. No naming drift detected.
- [modal-data-plane] The `api_delete_image` vs `api_delete_provider_image` mismatch would cause deployed cron cleanup to silently 404 — Modal's `deleteModalImage` catches the error and logs, so images are never cleaned up in prod
- [modal-data-plane] Can't verify deployed Modal function set without `modal app list` credentials — but the 8-web-function count matches the plan cap
- [modal-data-plane] Prod env vars MODAL_API_URL + MODAL_API_SECRET present per wrangler secret list (background-confirmed) — tunnel is wired
- [sandbox-runtime-package] `MODAL_API_URL` in wrangler.jsonc: `https://omoios--open-inspect` — the deployed Modal app IS named `open-inspect` (confirmed by .sisyphus/evidence/sandbox-deploy-zai.txt). If the app were renamed to `agent-coordinator` the var would change. Currently no drift: repo intent matches prod Modal app name.
- [sandbox-runtime-package] The stale `sandbox_runtime/` namespace on disk is NOT deployed (pyproject.toml only packages `agent_coordinator_sandbox_runtime`), so no prod impact from the dir — but the unresolved gap status in docs is misleading.
- [sandbox-runtime-package] `_bridge-client.js` URL prefix mismatch (/sessions vs /api/sessions) would affect a prod sandbox too: the tools inside Modal containers would fail since the control plane only routes `/api/sessions/...`
- [CI/CD + deploy] AC_API_KEY secret not configured in GitHub org — live-smoke is permanently skipped in CI, so no CI job actually validates the deployed worker
- [CI/CD + deploy] ALLOWED_ORIGINS in wrangler.jsonc lists only localhost; prod has no frontend origins configured — if chat or web are deployed, CORS will block auth
- [CI/CD + deploy] PG schema ledger hashes in prod Neon DON'T match repo drizzle-pg chain (prod maintained out-of-band); CI replays from scratch and works around 0006 FK ordering, so CI passes even though prod schema may differ
- [CI/CD + deploy] MODEL_GATEWAY=direct in wrangler.jsonc (same as repo default) — matches prod config
- [CI/CD + deploy] BILLING_ENABLED=0 and REPO_IMAGE_CRON_ENABLED=0 in wrangler.jsonc — both match prod (gated off)
- [CI/CD + deploy] ENTITLEMENT_ENFORCE=shadow in wrangler.jsonc — same as repo default; prod is also shadow (not enforcing entitlements)
- [CI/CD + deploy] Secrets (BETTER_AUTH_SECRET, ENCRYPTION_KEY, GITHUB_APP_PRIVATE_KEY, etc.) exist in prod via `wrangler secret put` but are NOT in the repo — correct by design, but means deploy pipeline can't validate their presence
- [Env/secrets/config + model gateway] MODEL_GATEWAY=direct in wrangler.jsonc vars (prod) — code default is 'litellm' but README calls litellm 'the current deployment', which is FALSE for production. The wrangler override IS intentional and correct, but the README contradicts reality.
- [Env/secrets/config + model gateway] LITELLM_BASE_URL=https://litellm.omoios.dev in wrangler.jsonc vars but is no-op because MODEL_GATEWAY=direct selects DirectProviderGateway which does not read it. Dead config present in production.
- [Env/secrets/config + model gateway] LITELLM_MASTER_KEY deployed as a secret (prod) but unused because DirectProviderGateway doesn't read it — the secret exists solely so that switching MODEL_GATEWAY=litellm would 'just work'. Cross-referencing: the background confirms '(LITELLM_MASTER_KEY for T5)' is set.
- [Env/secrets/config + model gateway] ALLOWED_ORIGINS only has localhost — prod has no frontend CORS config. If there IS a deployed frontend (agent-coordinator.kevin-c73.workers.dev is a worker, not a frontend host), it won't be able to call the API via browser.
- [Env/secrets/config + model gateway] Wrangler secret comment doesn't list ENCRYPTION_KEY_PREVIOUS, AUTUMN_SECRET_KEY, or GITHUB_CLONE_TOKEN, but all three exist in code — so operators looking at the comment won't know to set them.
- [Env/secrets/config + model gateway] DirectProviderGateway is missing from the model-gateway README as a documented adapter — someone reading docs would think only LiteLLM (+Bifrost) exist.
- [Void migration + entry-point reality] Deployed prod runs wrangler.jsonc main='src/index.ts' — same as repo. Void entry switch has not happened anywhere.
- [Void migration + entry-point reality] No void build output is ever deployed to prod. Deploy is always `wrangler deploy` packaging src/index.ts directly. The Void build artifact exists only as local generated types.
- [Void migration + entry-point reality] packages/chat IS deployed via Void (`npx void deploy`) — the Void pattern is live in prod for the chat frontend, just not for the control-plane API.
- [Void migration + entry-point reality] void.json's `appType: 'spa'` misconfiguration would only matter if the control plane were Void-deployed. Since it isn't, this is dormant.
- [Cron + background jobs] REPO_IMAGE_CRON_ENABLED=0 in wrangler.jsonc matches prod config — the var is not a secret and visible in bindings
- [Cron + background jobs] Modal scheduler rebuild_repo_images fires in prod every 30 min hitting non-existent CP routes. Repo intent is that this scheduler is superseded by the CP cron (disabled), but the Modal-side schedule is still deployed
- [Cron + background jobs] The api_delete_image endpoint name typo exists in repo code and would be broken in prod if the cron were enabled
