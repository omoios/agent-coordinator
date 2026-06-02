# Secrets & Environments Scoping Plan

## TL;DR
> **Summary**: Close the full secret-scope hierarchy (org → team → user → repo → environment → run), activate Teams in Better Auth, wire the currently-dead RBAC roles, add a first-class Environment entity, and add secret value-versioning + per-secret access policies. Sequenced zero-downtime and coordinated with the in-flight `multi-tenant-backend-confidence-plan` (another agent owns `tenant_secret`/`secret-repo.ts`/`session-do.ts` right now).
> **Design docs**: `docs/design/secrets-and-environments/README.md` (state + gap matrix + decisions), `docs/design/secrets-and-environments/target-architecture.md` (schemas + precedence + RBAC).
> **Deliverables**:
> - Teams enabled in Better Auth (`team`, `team_member`, `invitation.team_id`) with regenerated schema + migration.
> - RBAC roles (`owner/admin/member`) wired into the org plugin; `secret` + `environment` resources added; secret routes role-gated.
> - `AppContext` gains optional `teamId`; `resolveContext` validates active team fail-closed.
> - `tenant_secret` generalized to a `(scope_type, scope_id)` tuple covering all six scopes, absorbing the existing repo model losslessly.
> - `secret_versions` (value rotation history) + `secret_access_policies` (per-secret RBAC).
> - `environment_profiles` (+ `_versions`, `_issues`) entity + API + SDK + web page.
> - Run-scope reserved as a documented seam (deferred to run-token/BYOK-gateway work).
> **Effort**: XL
> **Parallel**: YES — 4 safe-now phases + 1 gated keystone phase + final surfaces.
> **Critical Path**: P0 migration hygiene → P1 Teams → P2 RBAC → P3 Environment entity → **(active plan lands)** → P4 generalized secret scope → P6 surfaces. P5 (run/gateway) cross-deferred.

## Context

### Original Request
User asked for a comprehensive, no-gap plan for environment and secrets management across **org / team / user / repo** scopes, stored both in `docs/` and as a Sisyphus plan, and explicitly asked to **activate Teams in Better Auth**. User is running another agent concurrently and wants plans in place before execution begins.

### Interview Summary
- Plans must exist before execution (another agent is mid-flight). → This turn produces plans only; execution is gated on user go-ahead + active-plan coordination.
- Teams activation is explicitly desired and is treated as the foundational first phase.
- "Don't miss anything" → the plan covers all six scopes, governance (versions/policies/RBAC), and the environment entity that env-scoped secrets require.

### Research Inputs Incorporated
- `docs/design/background-agent-platform/04-secrets-byok-litellm/secrets-management.md` — six secret scopes (org/team/repo/environment/run/user), vault-as-source-of-truth, redaction.
- `docs/design/background-agent-platform/06-environments-and-docker/*` — environment profile fields, autodiscovery flow.
- `docs/design/background-agent-platform/12-data-models/conceptual-schema.md` — teams/team_memberships, environment_profiles/_versions/issues, secret_metadata/versions/access_policies.
- `docs/design/background-agent-platform/10-security/permission-model.md` + `03-api-keys/key-scopes-and-restrictions.md` — layered authz, `secrets:read_metadata` vs `use_runtime`, `production secrets: false`.
- `docs/design/agent-architecture-review/gaps-and-risks.md` — confirms no team/env/version/policy modeling; no Postgres; BYOK raw injection.
- `docs/design/agent-architecture-review/recommended-next-slices.md` — run-token (Slice 4) + LiteLLM gateway (Slice 6) as cross-deps for run scope / BYOK.

### Codebase Findings (verified)
- Teams disabled: `src/lib/auth.ts:40`. Better Auth `^1.3.10`; `npm run auth:generate` regenerates `src/db/auth-schema.ts`.
- RBAC dead: `src/lib/permissions.ts` defines `ac/owner/admin/member` but `auth.ts:39-58` never passes `ac`/`roles` to the org plugin.
- Context: `AppContext = { userId, organizationId }` (`src/lib/resolve-context.ts:5-8`); fail-closed active-org check at `:48-56`.
- Secrets: `tenant_secret` org + repo only (`src/db/app-schema.ts:51-92`); `getEffectiveForRepo` = `(org − exclusions)+repo` (`src/lib/secret-repo.ts:344-425`); routes gate on `requireAuth` only (`src/index.ts:819-821`).
- Environments: none (grep empty).
- **Migration hygiene hazard**: `drizzle/meta/_journal.json` lists only `0000-0003,0007`; the `drizzle/` dir has `0004,0005,0006,0008` SQL files not in the journal. `wrangler d1 migrations apply` reads the SQL files; `drizzle-kit generate` reads the journal — they disagree.
- **Active-agent collision**: `.sisyphus/boulder.json` → `atlas` executing `multi-tenant-backend-confidence-plan.md`, editing `tenant_secret`/`secret-repo.ts`/`session-do.ts`/migrations.

## Work Objectives

### Core Objective
Make every layer that stores, scopes, authorizes, versions, and injects secrets — and the environment entity those secrets attach to — match the design pack's six-scope model, with Teams enabled and RBAC enforced, without regressing the active multi-tenant secret work.

### Deliverables
- D1/Drizzle migrations: teams (regenerated), `environment_profiles`+`_versions`+`_issues`, `tenant_secret` scope-tuple, `secret_versions`, `secret_access_policies`.
- `auth.ts` teams + RBAC wiring; `permissions.ts` `secret`/`environment` resources.
- `resolve-context.ts` team-aware `AppContext` with fail-closed active-team validation.
- `secret-repo.ts` `getEffectiveSecrets` (six-scope precedence) + versioning + rollback + access-policy enforcement; `getEffectiveForRepo` shim during dual-read.
- `session-do.ts` spawn passes team/user/environment/run into resolution.
- `src/index.ts` role-gated secret routes; new `/api/environments` + `/api/teams` surfaces (teams largely via Better Auth org endpoints).
- `packages/sdk` `environments` (+ team helpers) resource; `packages/web` Environments + Teams pages.
- Tests for every behavior; evidence under `.sisyphus/evidence/`.

### Definition of Done (verifiable)
- `npm test` passes; `npm run typecheck` passes.
- `npx vitest run test/route.test.ts -t "Secrets"` and a new `-t "Environments"` / `-t "Teams"` pass.
- `npx vitest run test/routes-do.test.ts test/session-do-queue-watchdog.test.ts` pass.
- `npm run auth:generate` produces `team`/`team_member` tables and the file is committed.
- `npm run db:migrate:local` applies cleanly from a fresh D1 with all phases' migrations.
- A user in team A with a team-scoped secret never receives it in a spawn for a repo/env outside that team; precedence resolves deterministically per `target-architecture.md §2.3`.
- A `member`-role principal cannot create/delete a secret; an `admin` cannot `use_runtime` a policy-restricted secret.
- Evidence files exist per task under `.sisyphus/evidence/secrets-env-*`.

### Must Have
- Teams enabled and a user's team membership is fail-closed validated before any team-scoped resolution.
- Six scopes resolvable with one documented precedence chain; exclusions honored per layer.
- Existing org-level and repo-scoped behavior preserved through the cutover (no value loss, no cross-org/cross-team leakage).
- Secret value changes recorded in `secret_versions`; rollback works.
- Secret routes role-gated; `read_metadata` vs `use_runtime` distinguished.
- Environment entity exists and is the `scope_id` source for env-scoped secrets.
- Zero plaintext secret values in logs/audit/API responses/evidence.

### Must NOT Have
- No concurrent migration of `tenant_secret` while the active plan's repo-scoped tasks are unmerged (Phase 4 gate).
- No destructive drop of `repo_owner/repo_name/excluded_repos` before the dual-read window closes.
- No per-scope crypto keys (org remains the single crypto domain — see `target-architecture.md §6`).
- No run-scope rows or BYOK gateway build here (seam only; deferred to run-token work).
- No new migration number claimed without recording it in `.sisyphus/notepads/` first.
- No hand-editing of `auth-schema.ts` for teams (use `auth:generate`).

## Verification Strategy
> Agent-executed; every task ships happy-path + failure/edge tests with an evidence file.
- Frameworks: Vitest (`@cloudflare/vitest-pool-workers`) for Worker/DO/SDK; existing `test/route.test.ts`, `test/routes-do.test.ts` patterns.
- Migration proof: apply each migration against a fresh local D1 and against a fixture seeded with pre-migration rows; assert no row loss and correct backfill.
- Isolation proof: cross-org AND cross-team denial tests; precedence-collision tests for every adjacent pair in the chain.
- Authz proof: per-role matrix test (owner/admin/member × secret/environment capabilities).
- Security proof: automated grep over evidence/logs for plaintext secret values.

## Execution Strategy

### Phase gating (READ FIRST)
- **P0-P3 are safe to start now** — they touch `auth-schema.ts` (regenerated), `auth.ts`, `permissions.ts`, `resolve-context.ts`, and NEW environment/governance tables. They do not migrate `tenant_secret`.
- **P4 is HARD-GATED**: do not start until `multi-tenant-backend-confidence-plan` tasks T1-T3 (repo-scoped `tenant_secret`) are merged. P4 migrates the shared table.
- **P5 is cross-deferred** to the run-token (review Slice 4) + LiteLLM gateway (Slice 6) work.

### Dependency Matrix
| Phase/Task | Blocks | Blocked By |
|---|---|---|
| P0 Migration hygiene + number registry | P1,P3,P4 | none |
| P1 Teams activation + RBAC wiring | P2,P4 | P0 |
| P2 RBAC resources + route gating | P4 | P1 |
| P3 Environment entity + API + SDK + page | P4 | P0 |
| P4 Generalized secret scope model | P5,P6 | P1,P2,P3 + **active plan T1-T3 merged** |
| P5 Run-scope + BYOK gateway seam | — | P4 + run-token work |
| P6 Audit completeness + UI surfaces | — | P1-P4 |

## TODOs
> Implementation + Test = ONE task. Each task: What / Must NOT / Agent Profile / Parallelization / References / Acceptance / QA / Commit.

- [ ] 0. Migration Hygiene + Number Registry

  **What to do**: Reconcile `drizzle/meta/_journal.json` with the actual `drizzle/*.sql` files (journal lists `0000-0003,0007`; files include `0004,0005,0006,0008`). Decide the canonical source of truth for D1 migrations (wrangler-applied SQL files vs drizzle-kit journal) and document it in `docs/design/secrets-and-environments/README.md` §6. Create `.sisyphus/notepads/migration-registry.md` claiming the next free numbers (0009+) for this plan's migrations so they cannot collide with the active agent's. Verify `npm run db:migrate:local` applies the full chain from a fresh D1.
  **Must NOT do**: Do not renumber or rewrite migrations the active plan may have in flight. Do not delete any existing migration SQL.

  **Recommended Agent Profile**: Category `deep` — migration-tooling correctness. Skills: `database-migrations`.

  **Parallelization**: Can Parallel: YES | Phase 0 | Blocks: P1,P3,P4 | Blocked By: none

  **References**: `drizzle/meta/_journal.json`, `drizzle/`, `package.json:10-12`, `drizzle.config.ts`.

  **Acceptance Criteria**:
  - [ ] Journal and SQL files reconciled OR the divergence is explicitly documented with the chosen source of truth.
  - [ ] `npm run db:migrate:local` applies cleanly from an empty D1.
  - [ ] `.sisyphus/notepads/migration-registry.md` lists claimed numbers for this plan.
  - [ ] Evidence: `.sisyphus/evidence/secrets-env-0-migrations.txt`.

  **QA Scenarios**:
  ```
  Scenario: Fresh DB applies full chain
    Tool: Bash — wipe local D1, run db:migrate:local, assert exit 0 and expected tables present.
    Evidence: .sisyphus/evidence/secrets-env-0-migrations.txt
  ```

  **Commit**: YES | `chore(db): reconcile migration journal + claim numbers` | Files: journal (if changed), `docs/.../README.md`, `.sisyphus/notepads/migration-registry.md`

- [ ] 1. Activate Teams in Better Auth + Wire RBAC Roles

  **What to do**: In `src/lib/auth.ts` set `teams: { enabled: true, maximumTeams: 50, allowRemovingAllTeams: false }` and pass `ac` + `roles: { owner, admin, member }` (imported from `./permissions`) to the `organization()` plugin. Run `npm run auth:generate` to regenerate `src/db/auth-schema.ts` (adds `team`, `team_member`, `invitation.team_id`). Run `npm run db:generate` to produce the teams migration (claimed number from P0). If decision #3 is "auto-create default team", extend `databaseHooks.user.create.after` (`auth.ts:90-118`) and the membership-less bootstrap in `resolve-context.ts:23-44` to create a default `team`+`team_member`. Add team CRUD coverage via Better Auth org endpoints (createTeam/listTeams/addTeamMember).
  **Must NOT do**: Do not hand-edit `auth-schema.ts` team tables. Do not change existing org/member semantics. Do not gate secret routes yet (that's P2).

  **Recommended Agent Profile**: Category `unspecified-high`. Skills: `better-auth-complete`, `vitest`.

  **Parallelization**: Can Parallel: NO | Phase 1 | Blocks: P2,P4 | Blocked By: P0

  **References**: `src/lib/auth.ts:34-118`, `src/lib/permissions.ts`, `src/db/auth-schema.ts`, `package.json:13`, `docs/design/secrets-and-environments/target-architecture.md §1`.

  **Acceptance Criteria**:
  - [ ] `teams.enabled === true`; `ac`/`roles` passed to the org plugin.
  - [ ] `auth-schema.ts` has `team` + `team_member` (+ `invitation.team_id`); committed via `auth:generate`.
  - [ ] Teams migration applies cleanly (claimed number).
  - [ ] Create-team / add-member / list-teams round-trip in a test.
  - [ ] (If adopted) new org gets a default team; existing behavior unchanged.
  - [ ] Evidence: `.sisyphus/evidence/secrets-env-1-teams.txt`.

  **QA Scenarios**:
  ```
  Scenario: Team lifecycle
    Tool: Vitest — create org, create team, add member, list; assert team_member row.
  Scenario: RBAC role applied
    Tool: Vitest — member-role user denied member:create; owner allowed.
    Evidence: .sisyphus/evidence/secrets-env-1-teams.txt
  ```

  **Commit**: YES | `feat(auth): enable teams + wire RBAC roles` | Files: `src/lib/auth.ts`, `src/db/auth-schema.ts`, migration, tests

- [ ] 2. RBAC Resources + Team-Aware Context + Route Gating

  **What to do**: Add `secret` and `environment` resources to the `permissions.ts` statement and to each role per `target-architecture.md §1.3`. Extend `AppContext` with `teamId?` and add `activeTeamId` fail-closed validation in `resolveContext` (mirror the org check at `resolve-context.ts:48-56`; validate `team_member`). Gate `/api/secrets/*` (`src/index.ts:760-960`) by capability: `read_metadata`/`create`/`update`/`delete`. Use Better Auth `hasPermission`.
  **Must NOT do**: Do not change secret storage shape yet (P4). Do not break unauthenticated→401 or existing owner-path callers.

  **Recommended Agent Profile**: Category `unspecified-high`. Skills: `better-auth-complete`, `security-review`, `vitest`.

  **Parallelization**: Can Parallel: NO | Phase 2 | Blocks: P4 | Blocked By: P1

  **References**: `src/lib/permissions.ts`, `src/lib/resolve-context.ts`, `src/index.ts:760-960`, `docs/design/secrets-and-environments/target-architecture.md §1.3-1.4,§3.3`.

  **Acceptance Criteria**:
  - [ ] `secret`/`environment` resources exist on statement + all roles.
  - [ ] `AppContext.teamId` resolves; invalid active team → fail closed (throws/403).
  - [ ] member cannot PUT/DELETE a secret; owner/admin can per matrix.
  - [ ] Existing secret tests still pass for owner-role callers.
  - [ ] Evidence: `.sisyphus/evidence/secrets-env-2-rbac.txt`.

  **QA Scenarios**:
  ```
  Scenario: Role matrix on secrets
    Tool: Vitest — owner/admin/member × {list,put,delete}; assert allow/deny.
  Scenario: Active team fail-closed
    Tool: Vitest — request activeTeamId the user isn't a member of → 403.
    Evidence: .sisyphus/evidence/secrets-env-2-rbac.txt
  ```

  **Commit**: YES | `feat(authz): RBAC resources + team context + gated secret routes` | Files: `permissions.ts`, `resolve-context.ts`, `src/index.ts`, tests

- [ ] 3. Environment Entity + API + SDK + Page

  **What to do**: Add `environment_profiles` (+ `environment_profile_versions`, `environment_issues`) per `target-architecture.md §4` (migration, claimed number). Add an `environment-repo.ts` (CRUD + versioning), `/api/environments` routes (role-gated `environment:*`), OpenAPI entries, an `environments` SDK resource, and a `packages/web` Environments page (list/edit commands, required secrets, validation status). Autodiscovery agents are a DOCUMENTED follow-on, not in scope here.
  **Must NOT do**: Do not implement autodiscovery now. Do not couple environment rows to the DO `session` row.

  **Recommended Agent Profile**: Category `unspecified-high`. Skills: `database-migrations`, `vitest`. (UI sub-task may use `designer`.)

  **Parallelization**: Can Parallel: YES (independent of P1/P2 except shared migration registry) | Phase 3 | Blocks: P4 | Blocked By: P0

  **References**: `docs/design/background-agent-platform/06-environments-and-docker/environment-profiles.md`, `12-data-models/conceptual-schema.md:18-20`, `src/db/app-schema.ts` (table conventions), `src/openapi.ts`, `packages/sdk`, `packages/web`, `docs/design/secrets-and-environments/target-architecture.md §4`.

  **Acceptance Criteria**:
  - [ ] Tables created with the documented uniqueness/indexes; migration applies clean.
  - [ ] `POST/GET/PUT/DELETE /api/environments` tenant-scoped + role-gated; cross-org denied.
  - [ ] `environment_profiles.id` usable as a stable `scope_id` (consumed by P4).
  - [ ] SDK `environments` resource + web page render real data.
  - [ ] Evidence: `.sisyphus/evidence/secrets-env-3-environments.txt`.

  **QA Scenarios**:
  ```
  Scenario: Env CRUD + isolation
    Tool: Vitest — org A creates env; org B cannot read it; uniqueness on (org,repo,name).
    Evidence: .sisyphus/evidence/secrets-env-3-environments.txt
  ```

  **Commit**: YES | `feat(environments): profiles entity + API + SDK + page` | Files: schema, migration, `environment-repo.ts`, `src/index.ts`, `src/openapi.ts`, sdk, web, tests

- [ ] 4. Generalized Secret Scope Model (KEYSTONE — GATED)

  **What to do**: **Only after active plan T1-T3 merged.** Migrate `tenant_secret` to the `(scope_type, scope_id, exclusions)` tuple via additive→backfill→cutover (`target-architecture.md §2.2`), absorbing `repo_owner/repo_name/excluded_repos`. Add `secret_versions` + `secret_access_policies` (§3). Implement `getEffectiveSecrets` with the six-scope precedence (§2.3-2.4) and exclusions; keep `getEffectiveForRepo` as a shim. Append a version row on every `set`; add `rollback`. Enforce access policies + `use_runtime` capability. Update `session-do.ts` spawn to pass team/user/environment/run into resolution (`session-do.ts:1440-1496`). Drop legacy columns only after the dual-read window.
  **Must NOT do**: Do not start before the gate. Do not drop legacy columns prematurely. Do not write run-scope rows (no run object yet). Do not add per-scope crypto.

  **Recommended Agent Profile**: Category `ultrabrain` — highest-risk shared migration + isolation. Skills: `database-migrations`, `security-review`, `vitest`.

  **Parallelization**: Can Parallel: NO | Phase 4 | Blocks: P5,P6 | Blocked By: P1,P2,P3 + active plan T1-T3

  **References**: `src/db/app-schema.ts:51-92`, `src/lib/secret-repo.ts` (all), `src/do/session-do.ts:1440-1496`, `docs/design/secrets-and-environments/target-architecture.md §2-§3,§6`.

  **Acceptance Criteria**:
  - [ ] Backfill preserves every pre-migration row (org + repo) with correct `scope_type/scope_id/exclusions`; zero value loss.
  - [ ] `getEffectiveSecrets` resolves all six scopes; precedence matches §2.3 for every adjacent pair; exclusions honored.
  - [ ] Cross-org AND cross-team leakage tests pass.
  - [ ] `set` writes a `secret_versions` row; `rollback(version)` restores value.
  - [ ] Policy-restricted secret denied to non-listed principal at `use_runtime`.
  - [ ] Spawn injects only the effective set for `(org,team,repo,env,user)`.
  - [ ] Legacy columns dropped only after shim removal; `getEffectiveForRepo` shim still green during window.
  - [ ] Evidence: `.sisyphus/evidence/secrets-env-4-scope-model.txt`.

  **QA Scenarios**:
  ```
  Scenario: Precedence collision (every adjacent pair)
    Tool: Vitest — same key at org/team/repo/env/user; assert winner = most specific per §2.3.
  Scenario: Cross-team denial
    Tool: Vitest — team-A secret never injected into team-B spawn.
  Scenario: Migration backfill
    Tool: Bash — seed pre-migration org+repo rows, migrate, assert tuple values + decryptability.
  Scenario: Version + rollback
    Tool: Vitest — set v1,v2; rollback to v1; assert value + version rows.
    Evidence: .sisyphus/evidence/secrets-env-4-scope-model.txt
  ```

  **Commit**: YES | `feat(secrets): generalized scope tuple + versions + access policies` | Files: schema, migration, `secret-repo.ts`, `session-do.ts`, `src/index.ts`, tests

- [ ] 5. Run-Scope + BYOK Gateway Seam (DEFERRED / CROSS-DEP)

  **What to do**: When the run-token (review Slice 4) and LiteLLM gateway (Slice 6) work exists: enable `scope_type='run'` rows (ephemeral, created at spawn, revoked at cleanup with the run token) and route BYOK provider keys through the gateway instead of raw env injection (`session-do.ts:1496`). Until then, this task is a tracked dependency: keep `'run'` reserved in the enum + precedence and document the seam.
  **Must NOT do**: Do not build the gateway or write run-scope rows before the run-token object exists.

  **Recommended Agent Profile**: Category `ultrabrain`. Skills: `security-review`. (Activate later.)

  **Parallelization**: Blocked By: P4 + run-token work. Status: DEFERRED.

  **References**: `docs/design/agent-architecture-review/recommended-next-slices.md` Slices 4 & 6; `docs/design/secrets-and-environments/target-architecture.md §5`.

  **Acceptance Criteria** (when activated):
  - [ ] No raw provider key in any sandbox env; sandbox gets a run-scoped virtual key + base URL.
  - [ ] Run-scope secrets revoked at cleanup with the run token.

  **Commit**: deferred.

- [ ] 6. Audit Completeness + UI Surfaces

  **What to do**: Wire audit for every team/environment/secret mutation + secret `use_runtime` (extend `AuditActions`, `src/lib/audit.ts`). Add web surfaces: Teams management, scope selector on the Secrets page (org/team/repo/env/user), and Environments page polish. Ensure no plaintext secret values in any audit/log/response.
  **Must NOT do**: Do not log secret values. Do not block writes on audit failure (follow the existing swallow pattern, `src/index.ts:894-905`).

  **Recommended Agent Profile**: Category `unspecified-high`. Skills: `vitest`. (UI: `designer`.)

  **Parallelization**: Can Parallel: YES | Phase 6 | Blocked By: P1-P4

  **References**: `src/lib/audit.ts`, `src/index.ts:894-905`, `packages/web/src/routes/Secrets.tsx`, `docs/design/background-agent-platform/09-observability/audit-and-compliance.md`.

  **Acceptance Criteria**:
  - [ ] Team/env/secret create/update/delete + secret `use_runtime` each write an audit row with actor + org (+ team where relevant).
  - [ ] Secrets page exposes scope selection; Teams page manages teams/members.
  - [ ] Automated grep over logs/evidence finds zero plaintext secret values.
  - [ ] Evidence: `.sisyphus/evidence/secrets-env-6-surfaces.txt`.

  **Commit**: YES | `feat(observability): scope-aware audit + teams/env/secret UI` | Files: `audit.ts`, `src/index.ts`, web, tests

## Decisions to Resolve (recommended defaults in design doc §7)
1. Secret precedence order — default `org→team→repo→environment→user→run` (last wins). Confirm before P4.
2. `tenant_secret` migration shape — scope-tuple (recommended) via additive→cutover.
3. Default team on org create — recommend auto-create.
4. Vault boundary — stay D1-ciphertext for now.
5. `AppContext`/session — add `activeTeamId` to the Better Auth session, mirror into `AppContext`.
