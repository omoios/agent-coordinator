# Design & Roadmap — Environment Profiles

## Design Decisions

1. **Profile reading at spawn = synchronous D1 lookup** — When `session.environment_profile_id` is set, do a single D1 query in `doSpawn` to fetch the profile. No caching needed initially. The D1 query is fast and infrequent.
2. **Warm images = opt-in per repo** — Not all repos need warm images. Start with explicit `repo_images` table + manual trigger. Add auto-trigger later.
3. **Autodiscovery is a separate phase** — The three agents (Detective/Builder/Verifier) are product value, not infrastructure. They can wait until the core runtime effect works.
4. **Docker strategy = Model 1 initially** — Base image + user setup commands. Defer Model 3 (sidecar/workspace split) until provider adapter exists.

## Work Plan

### Wave 1: doSpawn Reads Profile (Medium — ~1 week)

**Depends on**: Nothing (session.environment_profile_id is already threaded).

```
1. In doSpawn createConfig():
   - If environment_profile_id is set:
     - Query profile from D1
     - Extract base_image, setup_commands, services_json, network_policy_json
     - Send to Modal: { base_image, setup_commands, services, network_policy }
   - Wire use_rbac action check
   - Fall back to current defaults if no profile
2. Add tests:
   - Spawn with profile → Modal receives correct base_image
   - Spawn without profile → uses defaults
   - Repo without profile entitlement → 403
```

### Wave 2: Warm Images Table + Cron (Medium — ~1 week)

**Depends on**: Wave 1 (to have the concept of "profile used at spawn").

```
1. Create repo_images table in app-schema.ts
   - Columns: id, org_id, repo_owner, repo_name, environment_profile_id, 
     image_digest, build_status, commit_sha, built_at
2. Fix src/cron/repo-image-build.ts:
   - Use Drizzle queries instead of raw SQL
   - Fix DB connection (currently reads wrong DB)
3. Wire scheduled export in src/index.ts
4. Add build-completion callback endpoint
5. Add tests: build triggered, callback received, image stored
```

### Wave 3: Validation + Issue Writing (Medium — ~3 days)

**Depends on**: Wave 1.

```
1. Add POST /api/environments/:id/validate endpoint
2. Start temporary sandbox with profile config
3. Run install → build → test
4. On success: update validation_status, last_verified_commit, last_verified_at
5. On failure: insert environment_issue row(s)
6. Add tests: valid profile → status becomes 'valid', 
   invalid profile → issue created, status 'failed'
```

### Wave 4: Autodiscovery — Detective Agent (Large — ~1 week)

**Depends on**: Wave 3.

```
1. Design detective agent prompt
2. Build agent that:
   - Clones repo (or uses file listing API)
   - Scans for: package manager, test framework, build tool, services
   - Detects required secrets from .env.example
3. Output: suggested environment profile
4. Add tests: known repo structure → correct auto-detection
```

### Wave 5: Autodiscovery — Builder + Verifier (Large — ~1 week)

**Depends on**: Wave 4.

```
1. Builder: runs commands, detects failures, repairs
2. Verifier: runs full install→build→test cycle
3. Approval gates: generated files, new deps, prod secrets, network access
4. Add tests: end-to-end detect→build→verify→save flow
```

### Wave 6: Docker Strategy + Repo Validation (Medium — ~1 week)

**Depends on**: Wave 1 (repo validation), Wave 4 (autodiscovery sets base_image).

```
1. Pin base images by digest in profile
2. Add isRepoEntitled check for profile repo association
3. Add image scanning step
4. Document strategy
```

## Effort Summary

| Wave | Effort | Parallel With |
|------|--------|---------------|
| Wave 1: doSpawn reads profile | ~1 week | API Key Wave 1-2 |
| Wave 2: Warm images + cron | ~1 week | Governance Wave 1 |
| Wave 3: Validation + issues | ~3 days | Identity Wave 1 |
| Wave 4: Detective agent | ~1 week | API Key Wave 3 |
| Wave 5: Builder + Verifier | ~1 week | After Wave 4 |
| Wave 6: Docker + repo validation | ~1 week | After Wave 1 |
| **Total** | **~5 weeks** | (with parallelization: ~3 weeks wall clock) |
