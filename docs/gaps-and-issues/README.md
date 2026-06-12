# Gaps & Issues

> **Purpose**: A living catalog of every known gap, missing backend, un-wired feature,
> and architectural debt in the agent-coordinator platform. Entries are grouped by
> subsystem and marked with the year they were first recorded. Resolved entries move
> to the resolved section with a date.

> 🛠️ **The 2026-06-12 audits + the consolidated fix backlog live in [`../MASTER-FIX-PLAN.md`](../MASTER-FIX-PLAN.md)** (8 grounded workstreams) and `2026-06-12-{doc-rot,infra-reality}-audit.md` in this directory.

## How to use

Each entry starts with the year and a short problem label. When a gap is resolved,
add a `(YYYY-MM-DD)` date inline and move it to the resolved section.

## Status — 2026-06-04 known-gaps sweep

A multi-agent sweep resolved **54 of the 60** non-code-debt gaps. **6** were advanced
with a documented residual (genuinely multi-week, secrets-blocked, or deploy-coordinated —
not closeable in a code sweep). The **5 Adjacent code-debt** items were intentionally out
of scope. Commits: `87ba935` (server/sdk/modal/packages), `fa1c353` (chat + rebrand),
`966cd3d` (security-review hardening). Per-gap resolution log is in the **Resolved** section
of `gaps-and-issues.md`. Verified: full typecheck green; root vitest + sdk + modal-infra (203)
+ sandbox-runtime (332) pytest green; adversarial security review (0 critical/high).

### 2026-06-04 independent re-verification (6 parallel streams)

A second, independent pass (Frontend / Server / Packages / Modal subsystem verifiers + a
real-mode E2E + a read-only debt audit) re-checked every entry against **current source**
(file:line evidence in `HANDOFF-2026-06-04.md` §5). The resolved set is **confirmed**, with
four corrections:

- **`pg-schema-bootstrap`: RESOLVED → PARTIAL.** `0009_fix_fk_ordering.sql` ships a real
  idempotent unique-constraint fix, but it is journaled *after* `0006`, so a from-scratch
  replay onto an empty DB still fails at 0006's FK-before-index; the `CREATE DATABASE … TEMPLATE`
  clone (`test/helpers/pg-global-setup.ts`) stays load-bearing. Bounded fix = deferred-FK retry
  in the migrate loop (detail §3); NOT same-day (needs replay verification vs live dev/CI dbs).
- **`require-auth-fallthrough` was INCOMPLETE despite "Security 10/10".** A third inline api-key
  auth copy at `/api/events/ws` (`src/index.ts:829`) still silently fell through on `verifyApiKey`
  error; **fixed this pass** → fail-closed 503 + log (`platform-events.test` 5/5).
- **`design-pack-slices` residual rewritten.** The named residual (SessionDO run-event flush) is
  DONE + tested (`session-do.ts:711/855/1072/1653`, `run-flush.test.ts`). True residual =
  provider-adapter-contract (Modal still hardwired in `doSpawn`) + agent-run-contract/LiteLLM
  (slices 6/7), multi-week.
- **`mcp-config-dead`: hardened + fully tested but still 0 runtime callers** — can't wire until
  Modal create-sandbox accepts an `mcp_servers` field. PARTIAL.

| Section | Total | ✅ Resolved | 🟡 Partial (residual) | ⏭️ Out of scope |
|---------|-------|-------------|------------------------|------------------|
| 🔴 DEMO-BLOCKING | 5 | 5 | — | — |
| UI / Frontend | 11 | 10 | 1 (run-review*) | — |
| Backend / Architecture | 7 | 3 | 4 (void-migration, github-oauth, design-pack-slices, **pg-schema-bootstrap**) | — |
| Unscanned Packages | 8 | 8 | — | — |
| Security / Infra / SDK | 10 | 10 | — | — |
| Modal / Python | 19 | 17 | 2 (bridge-entrypoint-size, old-branding) | — |
| Adjacent Problems | 5 | — | — | 5 (code-quality debt, deferred) |
| **Total (60 + 5)** | **65** | **53** | **7** | **5** |
| Prior resolved (cron, platform-events, openapi-sdk) | 3 | 3 | — | — |

\* The 6 partials each shipped real, verified progress; only a clearly-bounded residual
remains (see resolution log). They are NOT failures — they're multi-phase roadmap items.

### 🔴 DEMO-BLOCKING

- `2026 start-button-noop` — "Start task" button does nothing (#1 priority)
- `2026 mock-empty-stores` — Runs/secrets stores return [] in mock mode
- `2026 no-error-boundaries` — Zero error boundaries anywhere in app
- `2026 dead-links` — Multiple href="#" and self-referencing links
- `2026 usage-page-redirects` — Usage page redirects home by default

### UI / Frontend

- `2026 start-page` — Task creation not wired to backend
- `2026 runs-list` — Filters/search not wired, no store integration
- `2026 run-review` — All content hardcoded, no backend wiring
- `2026 repo-settings` — Permissions tab not wired
- `2026 secrets-crud` — Create/edit/rotate/delete not wired
- `2026 api-keys` — Create/revoke not wired to backend
- `2026 models-page` — Static DEMO data, no CRUD
- `2026 usage-bykey` — byKey breakdown gated behind feature flag
- `2026 org-settings` — Static, no Better Auth org API
- `2026 audit-filters` — Filters not wired, no server-side filtering
- `2026 onboarding-github` — Install button dead, static content

### Backend / Architecture

- `2026 pg-schema-bootstrap` — pg schema can't migrate from scratch
- `2026 void-migration` — Void migration barely started
- `2026 model-provider-api` — No model or provider API endpoints
- `2026 org-crud` — No org CRUD endpoints
- `2026 audit-actor-names` — Audit actor names are raw UUIDs
- `2026 github-oauth-unverified` — Real data flow unverified
- `2026 design-pack-slices` — Skills not wired into build

### Unscanned Packages

- `2026 web-hardcoded-url` — packages/web hardcodes personal workers.dev URL
- `2026 web-sidebar-accessibility` — packages/web sidebar links lack aria-labels
- `2026 web-duplicate-field` — Field component duplicated between NewSession and Settings
- `2026 adapter-no-tests` — assistant-adapter has zero test coverage
- `2026 cli-hardcoded-defaults` — CLI defaults to personal worker and hardcoded provider
- `2026 cli-adapter-cast` — CLI adapter uses unsafe type cast
- `2026 tool-renderers-no-tests` — tool-renderers package has zero tests
- `2026 devtools-yes-flag-dead` — acdev --yes flag is parsed but never used

### Security / Infrastructure / SDK

- `2026 cors-localhost-only` — ALLOWED_ORIGINS blocks all non-localhost origins
- `2026 webhook-n-plus-one` — N+1 DB operations in GitHub webhook handler
- `2026 require-auth-fallthrough` — API key errors silently fall through to weaker auth
- `2026 mcp-config-dead` — Entire mcp-config.ts module is dead code
- `2026 redact-snippet-bug` — Anthropic API keys partially leak through redaction regex
- `2026 events-no-backoff` — EventsClient reconnects without exponential backoff
- `2026 sdk-missing-features` — SDK missing environment_profile_id and secret scope params
- `2026 api-keys-bypass-sdk` — Frontend api-keys-store bypasses SDK with raw fetch
- `2026 no-org-events-do-tests` — OrgEventsDO has zero direct unit tests
- `2026 deploy-cli-no-tests` — Deploy CLI has zero test coverage

### Modal / Python Infrastructure

- `2026 deploy-py` — deploy.py doesn't register gen_token module
- `2026 dual-namespace` — Stale 8230-line sandbox-runtime namespace still on disk
- `2026 modal-print-stmt` — print() used instead of structured logging in production
- `2026 modal-functions-dead` — functions.py is dead code (162 lines)
- `2026 modal-warm-pool` — warm_pool feature is dead code
- `2026 callback-url-validation` — api_build_repo_image skips callback URL validation
- `2026 modal-no-webapi-tests` — Zero tests for 8 HTTP API endpoints
- `2026 sync-in-async` — subprocess.run() blocks event loop in entrypoint.py
- `2026 bridge-entrypoint-size` — bridge.py (2105 lines) and entrypoint.py (1665 lines)
- `2026 old-branding` — OpenInspect name still referenced in sandbox-runtime
- `2026 duplicate-provider-mapping` — Provider env vars defined in two languages
- `2026 modal-hardcoded-path` — Hardcoded /app/ paths assume Modal filesystem layout
- `2026 restore-snapshot-error` — _inject_fallback_secrets in restore path not wrapped
- `2026 duplicate-callback-retry` — _callback_with_retry duplicated in scheduler
- `2026 duplicate-git-token` — GitHub token generation logic in 4 places
- `2026 duplicate-redact-stderr` — _redact_git_stderr duplicated
- `2026 no-env-validator-tests` — Zero tests for environment_validator.py (393 lines)
- `2026 no-gen-token-tests` — Zero tests for gen_token.py
- `2026 british-spelling` — "cancelled" spelling may mismatch control plane

### Adjacent Problems (code quality debt)

- `2026 dead-components` — 15+ exported components are completely unreferenced
- `2026 fetch-race-conditions` — useEffect fetches without cleanup/abort
- `2026 unused-dependencies` — 6-8 potentially unused npm packages
- `2026 hardcoded-prod-url` — Prod worker URL is a personal account
- `2026 import-path-inconsistency` — Pages mix relative and `@/` imports

### Resolved

- ~~`2026 cron-dead` — Cron trigger declared but not wired~~ (2026-06-04)
- ~~`2026 platform-events` — OrgEventsDO not built~~ (2026-06-04)
- ~~`2026 openapi-sdk` — Routes not schema-first (dead file)~~ (2026-06-04)

---

## Files in this directory

| File | Summary |
|------|---------|
| `gaps-and-issues.md` | Full detailed catalog (1,155 lines, 68 entries) |
| `README.md` | This file — directory index with entry summary table |
| `details/` | Deep-dive implementation plans for individual issues (12 files, 6,062+ lines) |
| `2026-06-04-docs-directory-index.md` | Index of all docs/ files (moved from parent) |