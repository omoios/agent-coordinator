# Gap Analysis — Environment Profiles

## Gap 1: No Runtime Effect — THE CORE GAP (Large — ~1-2 weeks)

**Severity**: Critical — environment profiles are CRUD-only metadata with zero impact on how runs execute.

**Root cause**: `doSpawn` `createConfig` (`session-do.ts:~L1846`) never reads the session's `environment_profile_id`, never queries the profile table, never sends `base_image`/`setup`/`repo_image_id` to Modal.

**Current evidence**:
- `src/do/session-do.ts:~L1846` — `createConfig()` builds Modal config from hardcoded defaults
- Profile data exists in D1 but is never read during spawn
- `use` RBAC action on `environment` resource consumed nowhere
- Session carries `environment_profile_id` (Phase 4 #3) but spawn ignores it

**Fix direction**:
- In `doSpawn`, read `session.environment_profile_id`
- If set: `EnvironmentRepo.get(ctx, profileId)` → extract `base_image`, commands, services, network policy
- Thread to Modal config: `{ base_image, setup_commands, services, network_policy }`
- Wire the `use` capability check
- Fall back to defaults if no profile set

## Gap 2: No Warm Image Table + Cron (Medium — ~1 week)

**Severity**: High — warm sandbox starts are impossible without pre-built images.

**Root cause**: `repo_images` table does NOT exist in `src/db/app-schema.ts`. Cron (`src/cron/repo-image-build.ts`) references it via raw SQL against what appears to be the wrong DB. No scheduled export in `index.ts`.

**Current evidence**:
- `src/cron/repo-image-build.ts` — exists but unwired; references `repo_images` table that doesn't exist
- `src/index.ts` — no scheduled cron handler export
- No build-completion callback endpoint

**Fix direction**:
- Create `repo_images` table in `app-schema.ts` + migration
- Fix `repo-image-build.ts` to use Drizzle queries
- Wire scheduled export in `src/index.ts`
- Add build-completion callback endpoint (Modal webhook)

## Gap 3: No Autodiscovery (Large — ~2 weeks)

**Severity**: Medium — makes environment profiles less useful by requiring manual creation.

**Current evidence**:
- No Detective/Builder/Verifier agent code
- `docs/design/06-environments-and-docker/environment-autodiscovery.md` defines the flow

**Fix direction**: Design + build the three agents. Start with the Detective (read-only, safest), then Builder, then Verifier.

## Gap 4: No Validation/Issue Writing (Medium — ~3 days)

**Severity**: Medium — `_issue` table is dead; `validation_status` only changes via manual PUT.

**Current evidence**:
- `environment_issue` table exists, nothing writes to it
- `environment_profile.validation_status` defaults to `not_validated`, only changes via direct PUT
- `environment_profile_version` only written on CRUD create/update

**Fix direction**: Write `_issue` rows from validation runs. Flip `validationStatus` automatically.

## Gap 5: No Docker Image Strategy (Medium — ~1 week)

**Severity**: Medium — no digest-pinning, no sidecar model, no security hardening.

**Current evidence**:
- `docs/design/06-environments-and-docker/docker-image-strategy.md` defines three models
- None implemented

**Fix direction**: Start with model 1 (base image + user setup commands). Pin images by digest. Add image scanning.

## Gap 6: Unvalidated Repo Fields (Small — ~1 day)

**Severity**: Low — `repoOwner`/`repoName` are free strings not joined to `installation_repository`.

**Current evidence**:
- `environment_profile` has no FK to `installation_repository`
- Same issue as pre-fix `tenant_secret.repo_owner/repo_name`

**Fix direction**: Add `isRepoEntitled` check before profile can be associated with a repo.
