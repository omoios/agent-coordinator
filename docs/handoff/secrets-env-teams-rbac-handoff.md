# Handoff — Teams + RBAC + Environments slice

Date: 2026-06-02. Branch: **`secrets-env/teams-rbac`** (worktree
`../agent-coordinator-secrets-rbac`, off `main` @ `125f7eb`). **9 commits, not yet
merged.** This is the collision-safe portion of the Secrets & Environments design
(`docs/design/secrets-and-environments/`), built in an isolated worktree alongside
the live durable-runs work (`docs/handoff/next-steps-handoff.md`, T1–T3) so the two
never clobbered each other.

## TL;DR status

| Area | State | Verified |
|---|---|---|
| Teams enabled + RBAC roles wired | **done** | ✅ |
| Secret routes gated by capability (read_metadata / create / delete) | **done** | ✅ |
| Team-aware fail-closed `AppContext.teamId` | **done** (validation only; not auto-threaded — see Deferred) | ✅ unit |
| `environment_profile` entity + tenant-scoped CRUD API | **done** | ✅ |
| Env `required_secrets` ↔ secrets reconciliation (`/secret-status`) | **done** | ✅ |
| Env mutation audit (governance visibility) | **done** | ✅ |
| Capability gate derived from `permissions.ts` (single source of truth) | **done** | ✅ |
| SDK `environments` resource | **done** | ✅ `tsc` |
| Web Environments page + route + nav | **done** | ⚠️ NOT compile-verified in-worktree (see Known limitations) |
| OpenAPI for all new routes | **done** | ✅ `tsc` + route test |

**Gates:** worker `tsc --noEmit` clean; full vitest suite **20/20 files green**
(`route` 92, `environments` 12, `teams-rbac` 9, + all others; `routes-do` is
pre-existing `.skip`). SDK typechecks against its own tsconfig.

## Commits (chronological)

| Hash | Summary |
|---|---|
| `e79351b` | feat(auth): enable Teams + wire RBAC roles; role-gate secret routes (P1+P2) |
| `36cfd62` | feat(environments): environment_profiles entity + tenant-scoped CRUD API (P3) |
| `1285d9c` | fix(auth): correct teams schema to canonical Better Auth + harden env teamId |
| `62db2b2` | refactor(authz): derive route gates from permissions.ts capabilities |
| `d8f8045` | feat(environments): audit create/update/delete (P6 governance) |
| `a8cfa96` | docs(openapi): document /api/environments routes + schemas |
| `e1d2761` | feat(environments): secret-status reconciliation endpoint |
| `5033a0e` | feat(sdk): environments resource (CRUD + versioning + secret-status) |
| `e3560d7` | feat(web): Environments page (list/create/delete) + route + nav |

## What changed, by file

**Auth / RBAC**
- `src/lib/auth.ts` — `teams: { enabled: true, maximumTeams, allowRemovingAllTeams }`;
  `organization()` now receives `ac` + `roles { owner, admin, member }` from `permissions.ts`.
- `src/db/auth-schema.ts` — added `team`, `team_member`; `session.active_team_id`;
  `invitation.team_id` is **plain text, no FK** (Better Auth stores comma-joined
  multi-team ids and `.split(",")`s on accept — verified in the package source).
- `src/lib/permissions.ts` — `secret` + `environment` resources added to the statement
  and to each role. **admin deliberately lacks `secret:use_runtime`** (separates
  "manage" from "exfiltrate at runtime").
- `src/lib/resolve-context.ts` — `AppContext.teamId?`; optional 4th `activeTeamId`
  param with fail-closed validation (team must exist, belong to the resolved org,
  and the user must be a `team_member`); applied at all three return points.
- `src/index.ts` — `requireCapability(c, resource, action)` (replaces the earlier
  hardcoded `requireOrgRole`), checks the member's role grant from `permissions.ts`
  (`role.statements`) — Better Auth's capability model. Layered order on every
  gated route: `requireAuth → requireScope → requireCapability`.

**Environments**
- `src/db/app-schema.ts` — `environment_profile` (+ `environment_profile_version`,
  `environment_issue`). `environment_profile.id` is the `scope_id` an
  environment-scoped secret will bind to (secrets plan P4).
- `src/lib/environment-repo.ts` — `createEnvironmentRepo(db): EnvironmentRepo` with
  **named** exported types (`EnvironmentRepo`, `EnvironmentProfileRow`,
  `EnvironmentProfileInput`, `EnvironmentProfilePatch`; no `ReturnType<typeof>`).
  Tenant-scoped CRUD + value versioning; `EnvironmentConflictError` (→409) and
  `EnvironmentValidationError` (→400, cross-org `teamId`).
- `src/index.ts` — `/api/environments` (GET list, POST), `/api/environments/:id`
  (GET, PUT, DELETE), `/api/environments/:id/secret-status`. New api-key scopes
  `environments:read` / `environments:write` in `src/lib/require-scope.ts`
  (KNOWN_SCOPES only, NOT DEFAULT_SCOPES).
- `src/lib/audit.ts` — `ENVIRONMENT_CREATED/UPDATED/DELETED`; emitted via
  non-blocking `logAsync` from the mutating routes.
- `src/openapi.ts` — `environments` tag, all five operations, `EnvironmentId` param,
  `EnvironmentCreate` / `EnvironmentProfile` schemas.

**SDK / Web**
- `packages/sdk/src/environments.ts` (new) + `client.ts` (`client.environments`) +
  `types.ts` (`EnvironmentProfile` / `EnvironmentInput` / `EnvironmentSecretStatus`).
- `packages/web/src/routes/Environments.tsx` (new) + `router.tsx` (`/environments`)
  + `components/Sidebar.tsx` (nav link).

**Tests**
- `test/teams-rbac.test.ts` (9): secret-route RBAC matrix; `resolveContext` team
  fail-closed (incl. cross-org); end-to-end team create + set-active-team.
- `test/environments.test.ts` (12): CRUD, versioning, RBAC, scope denial, uniqueness
  (409), cross-org isolation, cross-org `teamId` (400), audit row, secret-status.
- `test/schema-sql.ts` — team + environment tables, `session.active_team_id`.

## Migrations

`0010_teams`, `0011_environments`, `0012_fix_teams_session` — all additive /
data-preserving; apply cleanly to a fresh local D1. Claimed in
`.sisyphus/notepads/migration-registry.md` (in the **main** checkout). **Next free: 0013.**

## Verify

```bash
cd ../agent-coordinator-secrets-rbac        # the worktree
npx tsc --noEmit                            # worker — clean
npx vitest run test/teams-rbac.test.ts test/environments.test.ts test/route.test.ts
npx wrangler d1 migrations apply DB --local # 0000–0012 apply
# full suite is flaky when many files share one workerd; run per-file if needed.
```

## Merge (after the durable-runs run commits)

```bash
cd /Users/kevinhill/Coding/Projects/agent-coordinator
git merge --no-ff secrets-env/teams-rbac
npx vitest run && npx tsc --noEmit          # re-verify on the merged base
(cd packages/web && npm run build)          # the one thing not verified in-worktree
git worktree remove ../agent-coordinator-secrets-rbac
git branch -d secrets-env/teams-rbac
```

**Collision surface** (all region-disjoint, expect only small merges):
- `src/index.ts` — my edits are in the secrets/environments regions + a helper near
  `requireAuth`; the live run is in `/api/runs`/sessions/DO.
- `src/lib/require-scope.ts` — I appended `environments:*` to `KNOWN_SCOPES`; the
  live run may also append (small array conflict).
- `packages/sdk/src/{client,types}.ts` and `packages/web/{router,Sidebar}` — the live
  run registers `runs`/Runs; I register `environments`. Both append — small conflicts.
- `src/db/app-schema.ts` / `auth-schema.ts` — additive, disjoint from `atlas`'s
  `tenant_secret` work. **I never touched `tenant_secret` / `secret-repo.ts` /
  `session-do.ts`.**

## Known limitations

- **Web page not compile-verified here.** `packages/web`'s React/Vite/@tanstack deps
  aren't installed in this worktree and the shared `node_modules` is the worker's
  (no React), so `npm run build` (`tsc -b` + `vite build`) couldn't run. The page is
  correct-by-construction (mirrors `Secrets.tsx` 1:1; every field/method matches the
  verified SDK types) — **run `npm run build` post-merge to confirm.**
- **SDK e2e** is production-only (`AC_API_KEY`-gated), same as every other resource —
  the `environments` resource is verified by `tsc` + pattern-mirroring, not a local
  runtime test.

## Deferred / remaining (with rationale)

- **P4 — generalized secret scope tuple** (org→team→repo→env→user→run): **hard-gated**
  on `atlas`'s `tenant_secret` migration merging (two agents can't migrate that table
  at once). Building blocks ready: `environment_profile.id` as `scope_id`;
  `resolveContext` team validation.
- **Auto-thread `session.activeTeamId` into live request resolution**: deliberately
  NOT done. Better Auth's `setActiveTeam` lets the active team diverge from the active
  org (no org check), so auto-throwing would break legitimate users — and nothing
  consumes `teamId` until P4. Wire it there, where precedence is defined.
- **Per-API-key restrictions** (`allowed_repos` / budget / concurrency /
  `production secrets:false`): buildable in isolation but edits `require-scope.ts`
  (live-edited) — do on the merged base to avoid a conflict in scope-critical logic.
- **Custom `/accept-invitation` team_member creation** for team-targeted invites:
  pre-existing custom flow doesn't create `team_member` rows; lands with team invites.
- **Environment autodiscovery** (Detective/Builder/Verifier): a separate subsystem;
  the `environment_issue` table is in place for it.