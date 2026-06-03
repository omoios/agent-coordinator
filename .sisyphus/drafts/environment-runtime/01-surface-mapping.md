# Surface Mapping — Environment Profiles

## Layer 1: Schema

### `environment_profile` Table (`src/db/app-schema.ts`, `drizzle/0011_environments.sql`)

**Columns**: id, organization_id (FK cascade, NOT NULL), team_id (nullable FK team, validated in-org), name, base_image, package_manager, install_commands (JSON array), setup_commands (JSON), test_commands (JSON), lint_commands (JSON), build_commands (JSON), start_commands (JSON), services_json, required_secrets_json (string array — secret key names), generated_files_json, network_policy_json, validation_status (enum: not_validated/validating/valid/failed), last_verified_commit, last_verified_at, created_at, updated_at

### `environment_profile_version` Table

**Columns**: id, environment_profile_id (FK cascade), version, snapshot (full JSON of the profile at that point), created_by, created_at

**Written on**: Every create and update. Never written by validation runs.

### `environment_issue` Table

**Columns**: id, environment_profile_id (FK cascade), kind (string), detail (text), status (open/resolved), created_at, resolved_at

**Current state**: **Dead table** — nothing writes to it. Versions only written by CRUD.

## Layer 2: CRUD

### `EnvironmentRepo` (`src/lib/environment-repo.ts`)

**Methods**: list, get, create (409 on conflict name), update, remove
**All queries**: Filtered by `ctx.organizationId`
**Versioning**: Auto-versioning on create+update

### REST Routes (`src/index.ts`)

- `GET /api/environments` — list profiles (org-scoped)
- `POST /api/environments` — create profile
- `GET /api/environments/:id` — get single profile
- `PUT /api/environments/:id` — update profile (auto-versions)
- `DELETE /api/environments/:id` — remove profile
- `GET /api/environments/:id/secret-status` — reconcile required_secrets vs stored keys

**All gated by**: `requireAuth` + `requireScope('environments:read|write')` + `requireCapability(c,'environment',action)`

### SDK (`packages/sdk/src/environments.ts`)
### Web Page (`packages/web/src/routes/Environments.tsx`)

## Layer 3: Spawn Path Gap

### `createConfig()` in `doSpawn` (`src/do/session-do.ts:~L1846`)

**Current behavior**: Ignores the session's `environment_profile_id`. Never reads a profile. Sends default base_image/setup to Modal.

**What should happen**:
```
getSession(doId) → environment_profile_id
  → if set: read profile from D1
  → extract base_image, setup commands, services_json, network_policy_json
  → thread to Modal: { base_image, setup_commands, services, network_policy }
  → also: use repo_image_id if warm image exists
```

### RBAC `use` Action

The `environment.resource.use` capability is defined in `permissions.ts` but consumed **nowhere** — it should gate the spawn-path read.

## Layer 4: Warm Image Build

### `src/cron/repo-image-build.ts`

**Current state**: Unwired. No scheduled export in `index.ts`. References raw SQL against what appears to be the wrong DB. The `repo_images` table does NOT exist in `src/db/app-schema.ts`.

**What should exist**:
- `repo_images` table (org_id, repo_owner, repo_name, image_digest, build_status, built_at, commit_sha)
- Build-completion callback endpoint (Modal webhook)
- Scheduled cron job to trigger builds
- Producer-ownership cleanup (reap stale images)

## Layer 5: Autodiscovery

### Environment Detective
Scans repo files: README, package.json, pyproject.toml, requirements.txt, Dockerfile, Makefile, workflows, .env.example

### Environment Builder
Runs clean sandbox setup using inferred commands

### Environment Verifier
Validates profile, repairs failures, writes issues

**Current state**: None of these exist

## Layer 6: Docker Strategy

### Three Models (all unbuilt)

1. **Base image + user setup commands** — trusted agent image + repo setup commands + runtime secrets
2. **User base image + agent layer** — customer runtimes, your agent layer
3. **Agent sidecar + workspace container** — long-term: agent runtime container + workspace container + shared volume

### Safety (unbuilt)
- Pin images by digest
- Scan images
- Don't bake secrets into images
- Run non-root
