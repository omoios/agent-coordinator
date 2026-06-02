# Multi-Tenant Backend Confidence Plan

## TL;DR
> **Summary**: Make tenant secret storage, routing, sandbox injection, OpenCode credential materialization, provider execution, observability, and verification fully multi-tenant. The plan treats prior `multi-tenant-model-analysis` work as reusable but not trusted until ported, tested, and independently reviewed.
> **Deliverables**:
> - Provider-neutral model routing with no implicit Anthropic fallback.
> - Repo-scoped secret storage/filtering: `(orgSecrets - exclusions) + repoSecrets`, repo overrides win.
> - Tenant-owned secret injection through sandbox env and `auth.json` with shared-key conflict prevention.
> - Structured audit/observability for secret injection, provider selection, prompt execution, provider errors, smoke tests, rotation, and cost.
> - Production-grade error surfaces and smoke-test gates proving configured providers work.
> - Automated Vitest/pytest/ruff/mypy/CI coverage and adversarial evidence bundle.
> **Effort**: XL
> **Parallel**: YES - 5 execution waves + final verification wave
> **Critical Path**: T1/T2 schema + repo filtering → T3 spawn injection → T4 shared-key isolation → T5 write-auth/auth.json → T8 smoke tests → T13 adversarial verification

## Context

### Original Request
The user supplied `.sisyphus/prompts/assistivist/multi-tenant-transition-plan-ecc.md` and asked to synthesize all prior references, research, related work, and considerations into an extremely comprehensive no-gap plan. The confidence target is: the backend is completely multi-tenant, secrets can be safely stored, and this can be trusted with evidence.

### Interview Summary
- No further preference questions are blocking: the supplied prompt predefines the required outcomes and guardrails.
- Required outcomes:
  - O1 Provider-neutral credential injection.
  - O2 Repo-scoped secret filtering.
  - O3 Observability and conflict detection.
  - O4 Eliminate shared-key SPOF.
  - O5 Production-grade error surfaces.
- The implementation must be backend-focused and must not redesign provider support, session creation API shape, or build a broad permission/RBAC system.

### Research Inputs Incorporated
- `.sisyphus/drafts/multi-tenant-model-provider/01-surface-mapping.md`: maps ten-layer credential/model path from CLI/web/SDK to OpenCode/provider APIs.
- `.sisyphus/drafts/multi-tenant-model-provider/02-flow-analysis.md`: documents Path A session-default model routing and Path B per-prompt override routing.
- `.sisyphus/drafts/multi-tenant-model-provider/03-gap-analysis.md`: enumerates Anthropic default cascade, missing auth writer, missing smoke tests, shared key conflict, restore gaps, and env-var protection.
- `.sisyphus/drafts/multi-tenant-model-provider/04-scoring.md`: establishes 3.94/10 risk-weighted baseline and 9.5+ target.
- `.sisyphus/drafts/multi-tenant-model-provider/05-design-alternatives.md`: recommends derived provider, `user_env_vars`, model-prefix OAuth gate, env scanner `write-auth`, and smoke-test API/CLI.
- `.sisyphus/drafts/multi-tenant-model-provider/05-design-and-roadmap.md`: lists remaining implementation gaps and staged remediation.
- `.sisyphus/drafts/multi-tenant-model-provider/06-authorization-boundaries.md`: threat model and authorization implications.
- `.sisyphus/drafts/multi-tenant-model-provider/07-routing-reference.md`: org scoping, routing, provider/key mappings, and invariants.
- `.sisyphus/drafts/repo-scoped-secrets-design.md`: repo scoping schema/API/merge semantics.
- Branch `multi-tenant-model-analysis`: partial fixes for provider derivation, OAuth gating, `write-auth`, `write-auth --smoke`, observability, correlation, and docs.

### Metis Review (gaps addressed)
- Port/revalidate existing branch fixes rather than rebuilding or blindly trusting them.
- Resolve P0 unimplemented work: repo-scoped filtering, Modal shared secret override/SPOF, `write-auth` test coverage, and CI.
- Make `TENANT_` prefixing compatible with `write-auth` mapping; avoid exact-name mismatch.
- Treat decryption failure behavior as a product decision: O5 requires clear failure, not silent skip.
- Do not over-expand into RBAC, dynamic provider registries, per-tenant Modal secrets, or unrelated chat work.

### Oracle Review (guardrails incorporated)
- Enforce exact org/repo matching for repo scoping; avoid glob widening unless explicitly added later.
- Verify Modal env/secret precedence empirically before declaring tenant keys win.
- Remove or quarantine shared Modal LLM secrets from tenant override path.
- Add evidence for cross-org denial, repo exclusion, repo override collision, rotation, snapshot restore, provider 401/403, and decryption failures.

## Work Objectives

### Core Objective
Make every backend path that stores, selects, injects, materializes, uses, logs, tests, and audits LLM provider credentials correctly scoped to organization and repository, with tenant keys taking precedence over shared fallback keys and with no silent degradation.

### Deliverables
- D1 schema migration for repo-scoped secrets and provider/cost/audit evidence.
- Secret repository methods for org-level, repo-scoped, effective-for-repo, conflict, and decryption diagnostics.
- API contract updates for `PUT/GET/DELETE /api/secrets` repo scoping and exclusions.
- SessionDO spawn/restore integration using effective repo secrets.
- Modal shared LLM secret isolation and documented fallback behavior.
- Sandbox runtime `write-auth` with prefix-aware mappings, cleanup, smoke mode, secure writes, and tests.
- Provider-neutral routing across Worker, Modal API, sandbox runtime, bridge, per-prompt overrides, and MCP config.
- Structured logs and audit records for all secret/provider boundaries.
- Smoke-test endpoint/CLI and CI gates.
- Evidence bundle under `.sisyphus/evidence/` generated by agents during execution.

### Definition of Done (verifiable conditions with commands)
- `npm test` passes.
- `npx vitest run test/route.test.ts -t "Secrets"` passes.
- `npx vitest run test/session-do.test.ts test/session-do-queue-watchdog.test.ts test/bridge-do-integration.test.ts` passes.
- `cd packages/sandbox-runtime && uv run pytest tests/` passes.
- `cd packages/modal-infra && uv run pytest tests/` passes.
- `cd packages/sandbox-runtime && uv run ruff check src/ tests/ && uv run mypy src/` passes.
- `cd packages/modal-infra && uv run ruff check src/ tests/ && uv run mypy src/` passes.
- Live/e2e smoke, when secrets are available: `AC_API_KEY=... npx vitest run packages/sdk/test/smoke.test.ts` passes.
- `write-auth --smoke <model>` passes for at least one non-shared provider and one tenant-owned Anthropic/OpenAI key in a sandbox.
- Evidence files exist for each task under `.sisyphus/evidence/` and include command output or screenshots/log excerpts.
- Final risk-weighted score is recalculated at >= 9.5/10 in `.sisyphus/evidence/multi-tenant-scorecard.md`.

### Must Have
- Org-level tenant secrets never appear in another org's database query, sandbox env, `auth.json`, logs, smoke-test output, or provider request.
- Repo-scoped secrets only inject into the target repo.
- Org-level exclusions prevent selected repos from receiving selected org secrets.
- Repo-scoped secrets override org-level secrets on key collision.
- Tenant-owned `ANTHROPIC_API_KEY`/`OPENAI_API_KEY` beats shared fallback credentials.
- Shared fallback credentials are never the default path when a tenant key exists.
- Secret values are never logged, audited, snapshotted in test artifacts, or returned by API responses.
- Decryption failures halt spawn for affected credential operations or produce an explicit client-visible failure per O5; they cannot degrade silently to `{}`.
- Bare model names are rejected or treated as invalid, not coerced to Anthropic.
- OpenAI OAuth/Codex code activates only for `openai/` models.

### Must NOT Have
- No new RBAC or permission engine for repo secrets.
- No new provider integrations beyond mapping existing supported env var/provider names.
- No public session creation API shape changes unless a compatibility shim preserves existing callers.
- No per-tenant Modal Secret proliferation.
- No client-side encryption redesign.
- No unrelated chat UI/theming commits.
- No logs containing plaintext secret values.
- No acceptance criteria that require a human to manually inspect state without an agent-produced evidence file.

## Verification Strategy
> ZERO HUMAN INTERVENTION - all verification is agent-executed.
- Test decision: tests-after + regression-first. Existing tests provide a baseline; every task adds or updates automated tests.
- Frameworks: Vitest for Worker/SDK/CLI/web TypeScript; pytest/pytest-asyncio for sandbox-runtime and modal-infra Python; ruff/mypy for Python quality.
- QA policy: Every task has happy path + failure/edge scenario with artifact output.
- Evidence: `.sisyphus/evidence/task-{N}-{slug}.{ext}` plus final consolidated scorecard and log excerpts.
- Security proof: verify absence of plaintext secrets in API responses/logs/evidence by automated grep over evidence/log captures.
- Branch proof: if porting from `multi-tenant-model-analysis`, capture cherry-pick/diff references in evidence and re-run tests; do not assume branch correctness.

## Execution Strategy

### Parallel Execution Waves
Wave 1: T1, T4, T6, T7 foundation tasks (schema, Modal isolation decision, routing invariants, observability taxonomy) can proceed in parallel after executor reads this plan.
Wave 2: T2, T3, T5, T9 implementation tasks blocked by Wave 1 contracts.
Wave 3: T8, T10, T11 verification surfaces blocked by Wave 2 behavior.
Wave 4: T12, T13 adversarial hardening and CI blocked by test/smoke surfaces.
Wave 5: T14 documentation, scorecard, rollback validation blocked by all implementation tasks.

### Dependency Matrix (full, all tasks)
| Task | Blocks | Blocked By |
|------|--------|------------|
| T1 Repo-scoped schema migration | T2, T3, T8, T13 | none |
| T2 Secret repository/API scoping | T3, T8, T13 | T1 |
| T3 SessionDO spawn/restore filtering | T8, T9, T13 | T2, T6 |
| T4 Shared-key isolation | T5, T8, T13 | none |
| T5 write-auth hardening | T8, T9, T13 | T4 |
| T6 Provider-neutral routing invariants | T3, T8, T13 | none |
| T7 Observability/audit/cost events | T10, T13, T14 | none |
| T8 Smoke-test endpoint/CLI | T11, T13, T14 | T3, T5, T6 |
| T9 Error surfaces/rotation/snapshot hygiene | T13, T14 | T3, T5 |
| T10 Tests for logs/audit/cost | T13 | T7 |
| T11 CI gates | T13, T14 | T8 |
| T12 Evidence hygiene/security audit | T13, T14 | T8, T10, T11 |
| T13 Adversarial multi-tenant verification | T14 | T1-T12 |
| T14 Final docs/scorecard/rollback | Final verification | T13 |

### Agent Dispatch Summary
| Wave | Task Count | Categories |
|------|------------|------------|
| 1 | 4 | `deep`, `unspecified-high`, `ultrabrain` |
| 2 | 4 | `unspecified-high`, `deep` |
| 3 | 3 | `unspecified-high`, `quick` |
| 4 | 2 | `unspecified-high`, `deep` |
| 5 | 1 | `writing` |

## TODOs
> Implementation + Test = ONE task. Never separate.
> EVERY task MUST have: Agent Profile + Parallelization + QA Scenarios.

- [x] 1. Repo-Scoped Secret Schema Migration

  **What to do**: Add a D1/Drizzle migration for `tenant_secret.repo_owner`, `tenant_secret.repo_name`, and `tenant_secret.excluded_repos`. Preserve existing org-level behavior by defaulting existing rows to `NULL` repo columns and no exclusions. Replace or augment uniqueness so org-level and repo-scoped rows can coexist without breaking existing `UNIQUE(organization_id, key)` semantics; if SQLite NULL uniqueness semantics are used, add explicit tests for duplicate prevention. Document zero-downtime ordering: add nullable columns first, backfill/validate, then add indexes.
  **Must NOT do**: Do not split tenants into separate D1 databases. Do not add RBAC tables. Do not store secret values in any new column.

  **Recommended Agent Profile**:
  - Category: `deep` - Reason: schema migration and compatibility risk across existing secret API/tests.
  - Skills: `database-migrations`, `vitest` - zero-downtime migration and Worker test coverage.
  - Omitted: `postgres-patterns` - D1/SQLite, not PostgreSQL.

  **Parallelization**: Can Parallel: YES | Wave 1 | Blocks: T2, T3, T8, T13 | Blocked By: none

  **References**:
  - Pattern: `src/db/app-schema.ts` - existing `tenantSecret` and `auditLog` schema definitions.
  - Pattern: `.sisyphus/drafts/repo-scoped-secrets-design.md` - desired columns and merge semantics.
  - Test: `test/route.test.ts` - hardcoded D1 setup for `tenant_secret` in secrets tests must be updated.
  - External: `.sisyphus/drafts/multi-tenant-model-provider/06-authorization-boundaries.md` - authorization implications.

  **Acceptance Criteria**:
  - [ ] Migration applies to an existing database with current `tenant_secret` rows and preserves all rows.
  - [ ] Org-level row for `FIREWORKS_API_KEY` and repo-scoped row for `FIREWORKS_API_KEY` can coexist in the same organization.
  - [ ] Duplicate repo-scoped rows for the same org/repo/key are rejected.
  - [ ] Existing `GET /api/secrets` tests still pass without repo query params.
  - [ ] Evidence captured at `.sisyphus/evidence/task-1-repo-scoped-schema.txt`.

  **QA Scenarios**:
  ```
  Scenario: Existing org-level secrets survive migration
    Tool: Bash
    Steps: Run migration against test D1 fixture, insert pre-migration org-level secret, query post-migration columns.
    Expected: row exists with repo_owner NULL, repo_name NULL, excluded_repos NULL or [] and value remains decryptable.
    Evidence: .sisyphus/evidence/task-1-repo-scoped-schema.txt

  Scenario: Duplicate repo-scoped secret rejected
    Tool: Bash
    Steps: Insert two rows with same organization_id, repo_owner, repo_name, key.
    Expected: second insert fails with uniqueness error; org-level same key remains allowed.
    Evidence: .sisyphus/evidence/task-1-repo-scoped-schema-error.txt
  ```

  **Commit**: YES | Message: `feat(secrets): add repo-scoped tenant secret schema` | Files: `src/db/app-schema.ts`, migration files, `test/route.test.ts`

- [x] 2. Secret Repository and API Repo Scoping

  **What to do**: Extend `src/lib/secret-repo.ts` with repo-aware methods: org-level CRUD, repo-scoped CRUD, `getRepoScoped()`, `getEffectiveForRepo()`, exclusion parsing/normalization, and collision resolution where repo-scoped values win. Update `GET/PUT/DELETE /api/secrets/:key` in `src/index.ts` to accept `repo=owner/name`, `scope=repo`, and `excluded_repos` for org-level secrets. Normalize repo slugs exactly as `owner/name`; reject malformed slugs and duplicate exclusions.
  **Must NOT do**: Do not allow wildcard repo matching. Do not return secret values. Do not let a repo query cross organization boundaries.

  **Recommended Agent Profile**:
  - Category: `unspecified-high` - Reason: TypeScript logic touching API, repo, auth, and tests.
  - Skills: `vitest`, `security-review` - sensitive API surface.
  - Omitted: `database-migrations` - schema exists from T1.

  **Parallelization**: Can Parallel: NO | Wave 2 | Blocks: T3, T8, T13 | Blocked By: T1

  **References**:
  - Pattern: `src/lib/secret-repo.ts` - encrypted secret CRUD and `getAllDecrypted()`.
  - Pattern: `src/index.ts` - existing `/api/secrets` route handlers.
  - Pattern: `packages/sdk/src/secrets.ts` and `packages/web/src/routes/Secrets.tsx` - client-facing contract surfaces.
  - Test: `test/route.test.ts` `describe('Secrets')` - extend existing API tests.

  **Acceptance Criteria**:
  - [ ] Org-level `PUT /api/secrets/:key` remains backward compatible.
  - [ ] Repo-scoped `PUT /api/secrets/:key?repo=owner/name` creates a repo-only row.
  - [ ] `GET /api/secrets?repo=owner/name` returns key metadata for effective set only and never returns values.
  - [ ] `excluded_repos` blocks injection into exact matching repo only.
  - [ ] Repo-scoped key overrides org-level key in `getEffectiveForRepo()`.
  - [ ] Malformed repo strings return 400.

  **QA Scenarios**:
  ```
  Scenario: Effective repo secrets merge correctly
    Tool: Bash
    Steps: Run `npx vitest run test/route.test.ts -t "Secrets"` after adding org secret, excluded org secret, and repo secret cases.
    Expected: effective keys equal `(orgSecrets - exclusions) + repoSecrets`; repo override wins; no values returned.
    Evidence: .sisyphus/evidence/task-2-secret-api-effective.txt

  Scenario: Cross-org repo query denied
    Tool: Bash
    Steps: Create org A and org B test users; create repo-scoped secret in org A; query same repo from org B session.
    Expected: org B receives no org A keys; no decrypted values touched.
    Evidence: .sisyphus/evidence/task-2-secret-api-cross-org.txt
  ```

  **Commit**: YES | Message: `feat(secrets): support repo-scoped effective secrets` | Files: `src/lib/secret-repo.ts`, `src/index.ts`, `src/openapi.ts`, `packages/sdk/src/secrets.ts`, tests

- [x] 3. SessionDO Spawn and Restore Use Effective Repo Secrets

  **What to do**: Update `SessionDO.fetchTenantSecrets()` to accept `repo_owner` and `repo_name`, call `getEffectiveForRepo()` when both are present, and pass only the filtered effective map into sandbox create/restore. Ensure `doSpawn()` and any snapshot restore/resume path re-fetch current secrets instead of trusting stale snapshot `auth.json`. Preserve structured `secrets.injected` logs with key names only, count, org_id, repo slug, sandbox_id, and excluded count.
  **Must NOT do**: Do not inject all org secrets and filter inside the sandbox. Filtering must occur before Modal receives env vars.

  **Recommended Agent Profile**:
  - Category: `unspecified-high` - Reason: SessionDO spawn path is high-risk backend orchestration.
  - Skills: `vitest`, `security-review` - Durable Object and secret boundary testing.
  - Omitted: `python-testing` - Modal/sandbox behavior handled in separate tasks.

  **Parallelization**: Can Parallel: NO | Wave 2 | Blocks: T8, T9, T13 | Blocked By: T2, T6

  **References**:
  - Pattern: `src/do/session-do.ts` - `doSpawn()`, `fetchTenantSecrets()`, `buildSandboxEnvVars()`, `callModalCreateSandbox()`, `processMessageQueue()`.
  - Pattern: `.sisyphus/drafts/multi-tenant-model-provider/07-routing-reference.md` - org/repo/session routing invariants.
  - Test: `test/session-do.test.ts`, `test/session-do-queue-watchdog.test.ts`, `test/bridge-do-integration.test.ts`.

  **Acceptance Criteria**:
  - [ ] Modal create payload contains only effective repo secrets for the session repo.
  - [ ] Sessions without repo info receive org-level secrets minus no exclusions, matching backward compatibility.
  - [ ] Restore path re-fetches current effective secrets and reruns `write-auth`, preventing stale rotated keys.
  - [ ] Secret decryption failure is not swallowed; spawn fails with structured error or explicit partial-failure response per T9.

  **QA Scenarios**:
  ```
  Scenario: Repo exclusion prevents sandbox injection
    Tool: Bash
    Steps: Run DO spawn test with org-level FIREWORKS_API_KEY excluded for `acme/private-repo` and capture mocked Modal create payload.
    Expected: payload user_env_vars omits FIREWORKS_API_KEY for excluded repo and includes it for non-excluded repo.
    Evidence: .sisyphus/evidence/task-3-sessiondo-repo-filter.txt

  Scenario: Restore uses rotated current secret
    Tool: Bash
    Steps: Simulate snapshot restore after updating repo-scoped ANTHROPIC_API_KEY; capture restore payload and auth rewrite trigger.
    Expected: new key version is injected; stale snapshot auth entry is removed or overwritten.
    Evidence: .sisyphus/evidence/task-3-sessiondo-restore-rotation.txt
  ```

  **Commit**: YES | Message: `feat(sessions): inject effective repo-scoped secrets` | Files: `src/do/session-do.ts`, tests

- [x] 4. Eliminate Shared Modal LLM Secret SPOF

  **What to do**: Change Modal sandbox creation so shared `llm-secrets` cannot silently override tenant-owned provider keys. Preferred decision: remove provider API keys from unconditional `secrets=[llm_secrets]` for tenant sandboxes and use D1 tenant secrets + platform fallback injection through the same `user_env_vars` path. If a platform fallback must remain, rename it to non-provider env vars (for example platform-scoped names) and let `write-auth` choose tenant value first, fallback second, with warning when fallback is used.
  **Must NOT do**: Do not create one Modal Secret per tenant. Do not keep a known collision path where tenant `ANTHROPIC_API_KEY` loses to shared `ANTHROPIC_API_KEY`.

  **Recommended Agent Profile**:
  - Category: `ultrabrain` - Reason: infrastructure/security tradeoff with production fallback behavior.
  - Skills: `python-testing`, `security-review` - Modal sandbox env precedence and secret isolation.
  - Omitted: `database-migrations` - no schema change.

  **Parallelization**: Can Parallel: YES | Wave 1 | Blocks: T5, T8, T13 | Blocked By: none

  **References**:
  - Pattern: `packages/modal-infra/src/app.py` - current `llm_secrets` definition.
  - Pattern: `packages/modal-infra/src/sandbox/manager.py` - `create_sandbox()` env/secrets merge.
  - Pattern: `.sisyphus/drafts/multi-tenant-model-provider/04-scoring.md` - shared-key SPOF production incident analysis.
  - Test: `packages/modal-infra/tests/test_sandbox_env_vars.py`, `packages/modal-infra/tests/test_sandbox_http_and_errors.py`.

  **Acceptance Criteria**:
  - [ ] Tenant provider key wins over platform fallback for Anthropic/OpenAI.
  - [ ] When no tenant key exists and platform fallback is intentionally allowed, fallback usage emits `secrets.fallback_used` with no values.
  - [ ] When tenant and fallback both exist, `secrets.conflict_with_shared` emits warning and provider uses tenant key.
  - [ ] Modal tests prove env precedence under the actual sandbox creation code path.

  **QA Scenarios**:
  ```
  Scenario: Tenant Anthropic key wins over fallback
    Tool: Bash
    Steps: Run modal-infra pytest with mocked tenant ANTHROPIC_API_KEY and platform fallback key; inspect effective env/auth output.
    Expected: tenant key is selected; conflict warning emitted; shared key not written to auth.json for tenant provider.
    Evidence: .sisyphus/evidence/task-4-shared-key-tenant-wins.txt

  Scenario: No tenant key uses explicit fallback only if allowed
    Tool: Bash
    Steps: Run Modal create test without tenant key and with fallback enabled/disabled variants.
    Expected: enabled variant logs fallback_used; disabled variant returns clear missing-key error before prompt execution.
    Evidence: .sisyphus/evidence/task-4-shared-key-fallback.txt
  ```

  **Commit**: YES | Message: `fix(modal): prevent shared llm secret override` | Files: `packages/modal-infra/src/app.py`, `packages/modal-infra/src/sandbox/manager.py`, tests, docs

- [x] 5. Harden `write-auth` Credential Materialization

  **What to do**: Port/revalidate `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bin/write-auth.js` from `multi-tenant-model-analysis`, then harden it: support `TENANT_`-prefixed vars and direct vars with tenant precedence; write `auth.json` atomically with `0600`; merge OAuth safely; implement `--dry-run`, `--cleanup`, `--smoke <model>`; remove stale provider entries when corresponding env vars are absent after rotation/restore; redact key values in all output.
  **Must NOT do**: Do not print secret values in dry-run/smoke output. Do not overwrite unrelated OAuth entries except when cleanup explicitly targets stale provider API entries.

  **Recommended Agent Profile**:
  - Category: `unspecified-high` - Reason: sandbox-runtime Node CLI with credential safety.
  - Skills: `python-testing` - runtime tests live in Python harness; Node script can be invoked from pytest.
  - Omitted: `vitest` - script is installed/tested via sandbox-runtime package unless JS unit tests are added deliberately.

  **Parallelization**: Can Parallel: NO | Wave 2 | Blocks: T8, T9, T13 | Blocked By: T4

  **References**:
  - Pattern: `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bin/write-auth.js` on `multi-tenant-model-analysis`.
  - Pattern: `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py` - `start_opencode()` and `_install_bin_scripts()`.
  - Pattern: `.sisyphus/drafts/multi-tenant-model-provider/05-design-alternatives.md` - provider/env mapping table.
  - Test: `packages/sandbox-runtime/tests/test_openai_oauth_setup.py`, `packages/sandbox-runtime/tests/test_codex_auth_plugin_setup.py`, `packages/sandbox-runtime/tests/test_tool_installation.py`.

  **Acceptance Criteria**:
  - [ ] `TENANT_FIREWORKS_API_KEY` writes provider `fireworks-ai` entry.
  - [ ] If both `TENANT_ANTHROPIC_API_KEY` and `ANTHROPIC_API_KEY` exist, tenant value wins and warning is logged without values.
  - [ ] `--cleanup` removes stale provider API entries not represented by current env while preserving unrelated OAuth entries.
  - [ ] `--smoke <model>` returns PASS/FAIL, timing, provider, and redacted response snippet within timeout.
  - [ ] `auth.json` permissions are `0600` and writes are atomic/crash-safe.

  **QA Scenarios**:
  ```
  Scenario: Prefix-aware auth.json write
    Tool: Bash
    Steps: Run sandbox-runtime pytest invoking write-auth with TENANT_FIREWORKS_API_KEY and temp HOME.
    Expected: auth.json contains only `fireworks-ai` API entry with 0600 permissions; stdout redacts value.
    Evidence: .sisyphus/evidence/task-5-write-auth-prefix.txt

  Scenario: Cleanup removes stale rotated key
    Tool: Bash
    Steps: Seed auth.json with old `anthropic` API entry, run write-auth --cleanup with only TENANT_GROQ_API_KEY.
    Expected: `anthropic` stale API entry removed; `groq` added; OAuth entries preserved.
    Evidence: .sisyphus/evidence/task-5-write-auth-cleanup.txt
  ```

  **Commit**: YES | Message: `feat(runtime): harden tenant write-auth flow` | Files: `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bin/write-auth.js`, `entrypoint.py`, tests, `DEVIATIONS.md`

- [x] 6. Enforce Provider-Neutral Model Routing Invariants

  **What to do**: Port/revalidate provider derivation and OAuth gating fixes from `multi-tenant-model-analysis` across `src/do/session-do.ts`, `src/lib/mcp-config.ts`, `packages/modal-infra/src/web_api.py`, sandbox runtime `types.py`, `entrypoint.py`, and `bridge.py`. Enforce canonical model strings with provider prefix. Reject bare model names at Worker/session boundary or before OpenCode startup with actionable error. Keep legitimate provider-specific logic (Anthropic thinking budgets) behind explicit provider checks.
  **Must NOT do**: Do not add fallback to `anthropic/claude-*`. Do not treat provider-specific options as defaults.

  **Recommended Agent Profile**:
  - Category: `unspecified-high` - Reason: multi-language routing invariant across Worker, Modal, and runtime.
  - Skills: `vitest`, `python-testing` - TypeScript and Python tests.
  - Omitted: `database-migrations` - no schema change.

  **Parallelization**: Can Parallel: YES | Wave 1 | Blocks: T3, T8, T13 | Blocked By: none

  **References**:
  - Pattern: branch `multi-tenant-model-analysis` commits `e292d12`, `9cf2d62`, `e1a5f7d`.
  - Pattern: `.sisyphus/drafts/multi-tenant-model-provider/01-surface-mapping.md` layers 1-8.
  - Pattern: `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bridge.py` model split behavior.
  - Test: existing route tests with hardcoded `anthropic/` fixtures must be expanded with `fireworks-ai/`, `groq/`, and bare invalid model cases.

  **Acceptance Criteria**:
  - [ ] Model string reaches OpenCode unchanged when canonical (`provider/model-id`).
  - [ ] Provider is always derived from first model segment and logged.
  - [ ] Bare model names return clear validation error before sandbox prompt execution.
  - [ ] OpenAI OAuth/Codex only activates for `openai/` model prefix.
  - [ ] `mcp-config.ts` cannot reintroduce Anthropic defaults for future callers.

  **QA Scenarios**:
  ```
  Scenario: Fireworks model remains canonical end-to-end
    Tool: Bash
    Steps: Run tests creating session with `fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo`; inspect mocked Modal and bridge payloads.
    Expected: provider=`fireworks-ai`; model string unchanged; no OAuth/Codex activation.
    Evidence: .sisyphus/evidence/task-6-provider-neutral-fireworks.txt

  Scenario: Bare model rejected
    Tool: Bash
    Steps: Submit session/prompt model `claude-sonnet-4-6` without provider prefix.
    Expected: 400 or structured runtime error identifying missing provider prefix; no implicit Anthropic route.
    Evidence: .sisyphus/evidence/task-6-provider-neutral-bare-error.txt
  ```

  **Commit**: YES | Message: `fix(routing): enforce provider-neutral model paths` | Files: Worker, Modal, sandbox-runtime routing files and tests

- [x] 7. Observability, Audit, and Provider Cost Records

  **What to do**: Port/revalidate `logger.ts`, `correlation.ts`, and routing logs from `multi-tenant-model-analysis`, then extend observability with D1 audit/usage records. Emit structured events: `secrets.injected`, `secrets.excluded`, `secrets.repo_override`, `secrets.conflict_with_shared`, `secrets.fallback_used`, `secrets.decrypt_failed`, `auth_json.write`, `auth_json.cleanup`, `model.provider_selected`, `prompt.start`, `prompt.run`, `prompt.provider_error`, `smoke_test.run`, and `cost.provider_recorded`. Add provider/model/org/session/sandbox correlation but never secret values.
  **Must NOT do**: Do not log plaintext keys, response bodies with secrets, or unredacted env dumps. Do not make cost tracking block prompt streaming if persistence fails; log and retry/batch if necessary.

  **Recommended Agent Profile**:
  - Category: `unspecified-high` - Reason: cross-cutting logging and audit changes.
  - Skills: `vitest`, `security-review` - log redaction and testable audit records.
  - Omitted: `posthog-instrumentation` - use existing logger/audit table, not analytics product integration.

  **Parallelization**: Can Parallel: YES | Wave 1 | Blocks: T10, T13, T14 | Blocked By: none

  **References**:
  - Pattern: `src/lib/logger.ts`, `src/lib/correlation.ts`, `src/lib/audit.ts` from branch/current code.
  - Pattern: `src/do/session-do.ts` `addSessionCost()` and bridge `step_finish` handling.
  - Pattern: `src/db/app-schema.ts` `auditLog`; add provider usage table if needed.
  - Test: `test/tracing.test.ts`, `test/route.test.ts` audit tests.

  **Acceptance Criteria**:
  - [ ] Every credential boundary crossing emits a structured log with org_id, sandbox_id/session_id, provider/key names only, and trace_id where available.
  - [ ] Provider cost records include organization_id, session_id, sandbox_id, provider, model, amount, timestamp, and message/step identifier when available.
  - [ ] `/api/audit` or equivalent admin route exposes relevant metadata without values.
  - [ ] Automated tests fail if logs include strings matching seeded fake secret values.

  **QA Scenarios**:
  ```
  Scenario: Secret injection logs names only
    Tool: Bash
    Steps: Run route/DO test with fake secret value `SHOULD_NOT_APPEAR_IN_LOGS`; capture console logs.
    Expected: log includes key name and count; fake value absent.
    Evidence: .sisyphus/evidence/task-7-observability-redaction.txt

  Scenario: Provider cost recorded per org/provider
    Tool: Bash
    Steps: Simulate bridge `step_finish` event with provider/model/cost.
    Expected: D1/provider usage row or audit metadata created with org/provider/model and no secret values.
    Evidence: .sisyphus/evidence/task-7-provider-cost-record.txt
  ```

  **Commit**: YES | Message: `feat(observability): audit tenant provider usage` | Files: `src/lib/logger.ts`, `src/lib/correlation.ts`, `src/lib/audit.ts`, `src/db/app-schema.ts`, `src/do/session-do.ts`, tests

- [x] 8. Smoke-Test API and Sandbox CLI

  **What to do**: Implement a backend smoke-test path that proves a tenant's provider key/model works end-to-end. Primary: authenticated `POST /api/sessions/:id/smoke-test` or equivalent DO route using session org authorization, existing sandbox if running, and `write-auth --smoke <model>` inside the sandbox. Secondary: sandbox-local CLI remains available for debugging. Return pass/fail, provider, model, latency, safe response snippet, and actionable error class.
  **Must NOT do**: Do not accept raw API keys in request body if the key already lives in tenant secret storage; use stored tenant secrets. Do not log snippets that may contain secrets.

  **Recommended Agent Profile**:
  - Category: `unspecified-high` - Reason: API + DO + sandbox integration.
  - Skills: `vitest`, `python-testing`, `route-tester` - authenticated routes and runtime smoke execution.
  - Omitted: `playwright-best-practices` - backend/API focus, no browser required.

  **Parallelization**: Can Parallel: NO | Wave 3 | Blocks: T11, T13, T14 | Blocked By: T3, T5, T6

  **References**:
  - Pattern: `src/index.ts` route forwarding to SessionDO.
  - Pattern: `src/do/session-do.ts` DO route handlers and bridge commands.
  - Pattern: `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bin/write-auth.js` `--smoke` branch.
  - Test: `packages/sdk/test/smoke.test.ts` gated e2e pattern.

  **Acceptance Criteria**:
  - [ ] Smoke test requires caller authorized for the session org.
  - [ ] Missing provider key returns provider + expected secret name.
  - [ ] Provider 401/403 returns identifiable auth failure.
  - [ ] Successful smoke test returns PASS with latency and redacted snippet.
  - [ ] Smoke logs include trace_id/org_id/provider/model and no key values.

  **QA Scenarios**:
  ```
  Scenario: Stored Fireworks key smoke test passes
    Tool: Bash
    Steps: With test key available, create session for Fireworks model, store FIREWORKS_API_KEY, call smoke-test endpoint.
    Expected: success true, provider fireworks-ai, latency_ms present, response snippet redacted/safe.
    Evidence: .sisyphus/evidence/task-8-smoke-fireworks-pass.json

  Scenario: Missing Groq key returns actionable error
    Tool: Bash
    Steps: Create session with `groq/...` model without GROQ_API_KEY and call smoke-test endpoint.
    Expected: failure identifies provider `groq` and expected secret `GROQ_API_KEY`; no sandbox opaque OpenCode error only.
    Evidence: .sisyphus/evidence/task-8-smoke-missing-key.json
  ```

  **Commit**: YES | Message: `feat(smoke): validate tenant provider credentials` | Files: `src/index.ts`, `src/do/session-do.ts`, `packages/sandbox-runtime/.../write-auth.js`, SDK/OpenAPI/tests

- [x] 9. Production-Grade Error Surfaces, Rotation, and Snapshot Hygiene

  **What to do**: Convert silent/opaque failures into explicit typed errors. Add error classes/codes for missing key, decryption failure, repo scope denied, shared-key conflict, provider auth failure, invalid model, smoke timeout, and stale snapshot credential. Add `ENCRYPTION_KEY_PREVIOUS` support or documented rotation workflow if required; ensure `write-auth --cleanup` runs on startup/restore to remove stale entries. Halt spawn when decryption of an effective secret fails unless the secret is explicitly non-provider and policy allows skip.
  **Must NOT do**: Do not let `getAllDecrypted()` return `{}` on global failure without surfacing an error. Do not keep stale `auth.json` entries after restore.

  **Recommended Agent Profile**:
  - Category: `deep` - Reason: cross-layer error semantics and rotation policy.
  - Skills: `security-review`, `vitest`, `python-testing` - sensitive failure paths.
  - Omitted: `database-migrations` - unless key version columns need extension beyond existing schema.

  **Parallelization**: Can Parallel: NO | Wave 2 | Blocks: T13, T14 | Blocked By: T3, T5

  **References**:
  - Pattern: `src/lib/crypto.ts` - AES-GCM/HKDF and key id.
  - Pattern: `src/lib/secret-repo.ts` decryption behavior.
  - Pattern: `.sisyphus/drafts/multi-tenant-model-provider/04-scoring.md` cascade analysis.
  - Pattern: `packages/sandbox-runtime/tests/test_openai_oauth_setup.py` crash safety patterns.

  **Acceptance Criteria**:
  - [ ] Decryption failure logs `secrets.decrypt_failed` and returns a typed failure that blocks spawn for provider secrets.
  - [ ] Missing provider key fails in <500ms before prompt execution when detectable.
  - [ ] Provider 401/403 is surfaced with provider/model and remediation text.
  - [ ] Rotation test proves new key is used on next spawn and stale snapshot key is removed on restore.
  - [ ] Previous-key decryption fallback, if implemented, is audited and time-bounded.

  **QA Scenarios**:
  ```
  Scenario: Corrupt ciphertext blocks spawn with explicit error
    Tool: Bash
    Steps: Insert tenant_secret row with invalid tag for required provider key and start session.
    Expected: spawn halts with `secret_decryption_failed`; log has key name only; no provider prompt attempted.
    Evidence: .sisyphus/evidence/task-9-decrypt-failure.txt

  Scenario: Rotated key replaces stale snapshot auth
    Tool: Bash
    Steps: Seed auth.json old key, rotate DB secret, simulate restore/startup cleanup.
    Expected: old provider entry removed/replaced; smoke uses new key or fails with new-key-specific error.
    Evidence: .sisyphus/evidence/task-9-rotation-snapshot.txt
  ```

  **Commit**: YES | Message: `fix(secrets): surface credential failures explicitly` | Files: `src/lib/secret-repo.ts`, `src/lib/crypto.ts`, `src/do/session-do.ts`, sandbox runtime, tests

- [x] 10. Automated Tests for Observability and Audit Contracts

  **What to do**: Add tests dedicated to structured event contracts and redaction. Capture console logs in Vitest/pytest and assert required fields. Test audit rows for secret changes, smoke tests, provider selection, provider auth failures, and cost records. Add regression tests that seeded fake values never appear in logs, audit metadata, API responses, or evidence artifacts.
  **Must NOT do**: Do not rely on snapshot tests containing real-looking secrets.

  **Recommended Agent Profile**:
  - Category: `unspecified-high` - Reason: test implementation across Worker and runtime.
  - Skills: `vitest`, `python-testing`, `security-review` - log redaction and audit correctness.
  - Omitted: `database-migrations` - schema already handled.

  **Parallelization**: Can Parallel: NO | Wave 3 | Blocks: T13 | Blocked By: T7

  **References**:
  - Test: `test/tracing.test.ts` - logger envelope/correlation tests.
  - Test: `test/route.test.ts` audit and secrets tests.
  - Pattern: `src/lib/audit.ts`, `src/lib/logger.ts`, `src/lib/correlation.ts`.

  **Acceptance Criteria**:
  - [ ] Tests assert every required multi-tenant event has `organization_id` and either `session_id` or `sandbox_id` where applicable.
  - [ ] Tests assert fake values such as `sk-test-DO-NOT-LOG` never appear in logs/audit/API responses.
  - [ ] Cost/provider tests cover at least two providers.
  - [ ] Trace propagation test covers Worker -> DO -> Modal request headers.

  **QA Scenarios**:
  ```
  Scenario: Multi-tenant log contract validated
    Tool: Bash
    Steps: Run `npx vitest run test/tracing.test.ts test/route.test.ts -t "audit|Secrets|trace"`.
    Expected: required fields present; fake secret absent.
    Evidence: .sisyphus/evidence/task-10-log-contract.txt

  Scenario: Provider usage audit has no secret values
    Tool: Bash
    Steps: Simulate provider completion for Anthropic and Fireworks with fake keys in env.
    Expected: audit/usage rows show providers/models/cost only; no key material.
    Evidence: .sisyphus/evidence/task-10-usage-audit-redaction.txt
  ```

  **Commit**: YES | Message: `test(observability): enforce tenant log redaction` | Files: tests and test helpers

- [x] 11. CI Gates for TypeScript, Python, Smoke, and Secret Redaction

  **What to do**: Add CI workflow(s) because none currently exist. Run `npm test`, focused secrets/session tests, sandbox-runtime pytest/ruff/mypy, modal-infra pytest/ruff/mypy. Add an optional live smoke job gated by secrets. Add a final redaction grep over test output/evidence for seeded fake secret values.
  **Must NOT do**: Do not require live provider keys for baseline PR CI. Keep live smoke optional/manual or secret-gated.

  **Recommended Agent Profile**:
  - Category: `unspecified-high` - Reason: CI orchestration across monorepo and Python packages.
  - Skills: `vitest`, `python-testing` - test command correctness.
  - Omitted: `github-actions` skill unavailable; use existing package scripts and common workflow patterns.

  **Parallelization**: Can Parallel: NO | Wave 3 | Blocks: T13, T14 | Blocked By: T8

  **References**:
  - Pattern: `package.json`, `vitest.config.ts`, package `pyproject.toml` files.
  - Research: no `.github/workflows` exists.
  - Test: `packages/sdk/test/smoke.test.ts` env-gated live test pattern.

  **Acceptance Criteria**:
  - [ ] CI runs root TypeScript tests.
  - [ ] CI runs sandbox-runtime pytest/ruff/mypy.
  - [ ] CI runs modal-infra pytest/ruff/mypy.
  - [ ] CI includes optional live smoke job skipped unless required secrets are present.
  - [ ] CI uploads or preserves `.sisyphus/evidence` artifacts when run by agents.

  **QA Scenarios**:
  ```
  Scenario: Local CI command set passes
    Tool: Bash
    Steps: Run the exact commands listed in CI sequentially on local branch.
    Expected: all required non-live jobs pass with zero failures.
    Evidence: .sisyphus/evidence/task-11-ci-local.txt

  Scenario: Live smoke job skips safely without secrets
    Tool: Bash
    Steps: Run SDK smoke test without AC_API_KEY.
    Expected: test suite reports skipped, not failed; CI remains green.
    Evidence: .sisyphus/evidence/task-11-ci-smoke-skip.txt
  ```

  **Commit**: YES | Message: `ci: add multi-tenant backend verification gates` | Files: `.github/workflows/ci.yml`, package scripts if needed

- [x] 12. Evidence Hygiene and Secret Leak Audit

  **What to do**: Add an automated evidence audit script or CI step that scans logs, artifacts, and `.sisyphus/evidence` for seeded fake secret values and common key prefixes. Use intentionally fake markers in tests (`SHOULD_NOT_APPEAR_IN_LOGS`, `sk-test-DO-NOT-LOG`) and assert absence. Ensure evidence files contain commands, pass/fail outcomes, and redacted samples.
  **Must NOT do**: Do not scan real environment variables or print env dumps. Do not commit real secret-like values.

  **Recommended Agent Profile**:
  - Category: `unspecified-high` - Reason: security verification and artifact hygiene.
  - Skills: `security-review` - leak detection patterns.
  - Omitted: `security-audit` tool can be used by executor, but plan should not assume a specific scanner.

  **Parallelization**: Can Parallel: NO | Wave 4 | Blocks: T13, T14 | Blocked By: T8, T10, T11

  **References**:
  - Pattern: `.sisyphus/evidence/` required by this plan.
  - Pattern: `src/lib/logger.ts` and `src/lib/audit.ts` redaction points.
  - Tool candidate: `security-audit` with type `secrets` for executor verification.

  **Acceptance Criteria**:
  - [ ] Evidence audit fails when seeded fake secret appears in an artifact.
  - [ ] Evidence audit passes after redaction.
  - [ ] No generated plan/test artifact contains real secret env values.
  - [ ] Final verification bundle lists every evidence file path.

  **QA Scenarios**:
  ```
  Scenario: Evidence audit catches seeded leak
    Tool: Bash
    Steps: Create temporary evidence file containing `SHOULD_NOT_APPEAR_IN_LOGS`, run audit command, then remove temp file.
    Expected: audit fails on temp file and passes after cleanup.
    Evidence: .sisyphus/evidence/task-12-evidence-audit-catches-leak.txt

  Scenario: Real evidence bundle is clean
    Tool: Bash
    Steps: Run evidence audit over `.sisyphus/evidence` after all prior tasks.
    Expected: zero secret markers or key-like leaked values found.
    Evidence: .sisyphus/evidence/task-12-evidence-audit-clean.txt
  ```

  **Commit**: YES | Message: `test(security): audit evidence for secret leaks` | Files: test/audit scripts, CI update, evidence docs

- [x] 13. Adversarial Multi-Tenant Verification Matrix

  **What to do**: Build and run an adversarial verification suite covering the exact confidence claims. Matrix rows: cross-org denial, same-org repo exclusion, repo override collision, tenant key vs shared fallback, missing key, corrupt ciphertext, invalid model, provider 401/403, per-prompt provider override, child sandbox/spawn-task credential propagation, snapshot restore stale key, key rotation, observability redaction, cost/provider records. Produce `.sisyphus/evidence/multi-tenant-verification-matrix.md` with pass/fail, command, artifact, and linked task.
  **Must NOT do**: Do not mark a scenario passed based only on code inspection. Every pass needs command output/log/audit evidence.

  **Recommended Agent Profile**:
  - Category: `deep` - Reason: end-to-end adversarial proof across all layers.
  - Skills: `vitest`, `python-testing`, `security-review` - test + security matrix.
  - Omitted: `playwright-best-practices` - backend proof, no UI needed.

  **Parallelization**: Can Parallel: NO | Wave 4 | Blocks: T14 | Blocked By: T1-T12

  **References**:
  - Pattern: `.sisyphus/drafts/multi-tenant-model-provider/04-scoring.md` cascade analysis.
  - Pattern: `.sisyphus/drafts/multi-tenant-model-provider/07-routing-reference.md` invariants.
  - Test infra: Vitest/pytest command candidates from research.

  **Acceptance Criteria**:
  - [ ] Matrix includes all required scenarios and all five outcomes O1-O5.
  - [ ] Every scenario has concrete evidence file.
  - [ ] All P0/P1 scenarios pass.
  - [ ] Any remaining P2/P3 exception has documented risk acceptance and owner.
  - [ ] Score recalculation reaches >=9.5/10 or plan blocks completion.

  **QA Scenarios**:
  ```
  Scenario: Cross-org and cross-repo leakage impossible
    Tool: Bash
    Steps: Run adversarial test suite for org A/org B and repo A/repo B secret combinations.
    Expected: no secret crosses org; repo-scoped/excluded behavior exactly matches matrix.
    Evidence: .sisyphus/evidence/task-13-adversarial-isolation.txt

  Scenario: Provider failure surfaces are actionable
    Tool: Bash
    Steps: Run smoke tests for missing key, invalid key, invalid model, provider 401/403 mocked responses.
    Expected: each error has provider, expected secret or remediation, and no opaque-only OpenCode error.
    Evidence: .sisyphus/evidence/task-13-adversarial-errors.txt
  ```

  **Commit**: YES | Message: `test(security): add adversarial tenant isolation matrix` | Files: tests, `.sisyphus/evidence/multi-tenant-verification-matrix.md`

- [x] 14. Final Documentation, Rollback, and Scorecard

  **What to do**: Update operational docs and final confidence artifacts. Produce a final scorecard with before/after criteria from `04-scoring.md`, migration/rollback runbook, shared fallback policy, repo-scoped secret examples, provider credential mapping, smoke-test instructions, incident debugging guide, and remaining accepted risks. Document branch porting from `multi-tenant-model-analysis` and explicitly exclude unrelated chat commits.
  **Must NOT do**: Do not document unsupported behavior as supported. Do not leave ambiguous ownership for key rotation, fallback credentials, or CI live secrets.

  **Recommended Agent Profile**:
  - Category: `writing` - Reason: technical documentation and evidence synthesis.
  - Skills: `security-review` - security claims must match implementation.
  - Omitted: `database-migrations` - implementation done.

  **Parallelization**: Can Parallel: NO | Wave 5 | Blocks: Final verification | Blocked By: T13

  **References**:
  - Docs: all `.sisyphus/drafts/multi-tenant-model-provider/*`.
  - Docs: `docs/isolation-policy.md` if present/ported.
  - Runtime docs: `packages/sandbox-runtime/DEVIATIONS.md`.
  - Evidence: `.sisyphus/evidence/*`.

  **Acceptance Criteria**:
  - [ ] Final scorecard shows >=9.5/10 with evidence links for each criterion.
  - [ ] Rollback commands are provided for schema, Worker code, Modal deploy, and sandbox runtime deploy.
  - [ ] Operational docs explain how to add/rotate/revoke org and repo-scoped provider keys.
  - [ ] Incident guide maps errors/log events to operator actions.
  - [ ] Remaining risks are explicit and non-P0/P1.

  **QA Scenarios**:
  ```
  Scenario: Operator can follow rollback runbook
    Tool: Bash
    Steps: Dry-run rollback commands or verify commands are syntactically valid and reference actual migrations/deploy artifacts.
    Expected: every rollback step has target, command, and validation check.
    Evidence: .sisyphus/evidence/task-14-rollback-runbook.txt

  Scenario: Scorecard claims are evidence-backed
    Tool: Bash
    Steps: Check every scorecard row links to an existing evidence file.
    Expected: no broken evidence links; no unsupported confidence claim.
    Evidence: .sisyphus/evidence/task-14-scorecard-links.txt
  ```

  **Commit**: YES | Message: `docs(security): publish multi-tenant confidence scorecard` | Files: docs, scorecard, runbook

## Final Verification Wave (MANDATORY — after ALL implementation tasks)
> 4 review agents run in PARALLEL. ALL must APPROVE. Present consolidated results to user and get explicit "okay" before completing.
> **Do NOT auto-proceed after verification. Wait for user's explicit approval before marking work complete.**
> **Never mark F1-F4 as checked before getting user's okay.** Rejection or user feedback -> fix -> re-run -> present again -> wait for okay.
- [ ] F1. Plan Compliance Audit — oracle
  - Verify every task acceptance criterion was executed, every evidence artifact exists, no tasks were skipped, and all five outcomes O1-O5 are covered.
- [ ] F2. Code Quality Review — unspecified-high
  - Review implementation for minimality, maintainability, naming, migration safety, and avoidance of unrelated refactors.
- [ ] F3. Real Manual QA — unspecified-high (+ API/sandbox tools)
  - Execute API and sandbox flows as an end user/org admin would: store secrets, create repo sessions, run smoke tests, rotate keys, inspect audit logs.
- [ ] F4. Scope Fidelity Check — deep
  - Confirm no scope creep into provider integration expansion, RBAC redesign, chat UI, or unrelated infrastructure.

## Commit Strategy
- Commit 1: `feat(secrets): add repo-scoped tenant secret schema`
- Commit 2: `feat(secrets): support repo-scoped effective secrets`
- Commit 3: `feat(sessions): inject effective repo-scoped secrets`
- Commit 4: `fix(modal): prevent shared llm secret override`
- Commit 5: `feat(runtime): harden tenant write-auth flow`
- Commit 6: `fix(routing): enforce provider-neutral model paths`
- Commit 7: `feat(observability): audit tenant provider usage`
- Commit 8: `feat(smoke): validate tenant provider credentials`
- Commit 9: `fix(secrets): surface credential failures explicitly`
- Commit 10: `test(observability): enforce tenant log redaction`
- Commit 11: `ci: add multi-tenant backend verification gates`
- Commit 12: `test(security): audit evidence for secret leaks`
- Commit 13: `test(security): add adversarial tenant isolation matrix`
- Commit 14: `docs(security): publish multi-tenant confidence scorecard`

## Success Criteria
- All five required outcomes O1-O5 pass with automated evidence.
- Cross-org and cross-repo leakage tests fail closed and pass assertions.
- Tenant provider keys beat platform fallback keys; fallback use is explicit and logged.
- No hardcoded Anthropic default remains outside provider-specific Anthropic features.
- `auth.json` is generated, cleaned, and smoke-tested without leaking values.
- Decryption, missing key, provider auth, invalid model, and stale snapshot errors are clear and actionable.
- Provider usage/cost is attributable to org/session/provider/model.
- CI enforces TypeScript, Python, smoke skip/pass behavior, and redaction checks.
- Final verification agents approve and user explicitly accepts consolidated results.
