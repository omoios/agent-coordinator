# Flow Analysis — Environment Profiles

## Flow 1: Create Environment Profile (Works)

```
POST /api/environments { name: "node-20", base_image: "node:20", install: ["npm ci"], ... }
  → requireAuth, resolveContext
  → requireScope('environments:write'), requireCapability('create')
  → EnvironmentRepo.create(ctx, data)
  → INSERT INTO environment_profile (..., validation_status: 'not_validated')
  → INSERT INTO environment_profile_version (snapshot: {...}, version: 1)
  → Return profile
```

## Flow 2: Update Environment Profile (Works)

```
PUT /api/environments/:id { install: ["npm ci", "npm run build"] }
  → requireAuth, requireCapability('update')
  → EnvironmentRepo.update(ctx, id, data)
  → UPDATE environment_profile SET ...
  → INSERT INTO environment_profile_version (snapshot: full JSON, version: N+1)
  → Note: validation_status NOT reset to 'not_validated'
```

## Flow 3: Spawn with Profile (BROKEN — not implemented)

```
POST /api/sessions { repo, environmentProfileId? }
  → Session created with environment_profile_id
  → Threaded through /init → spawn → getSession (working)
  → doSpawn → createConfig → read environment_profile from D1
  → ❌ createConfig ignores environment_profile_id entirely
  → ❌ Never sends base_image/setup to Modal
  → ❌ Never resolves env-scoped secrets (works since Phase 4 #3)
```

## Flow 4: Warm Image Build (BROKEN — not implemented)

```
Cron trigger (every N hours? on profile update?)
  → Query active repos with validated profiles
  → For each: start Modal build with base_image + setup commands
  → On completion: store image_digest in repo_images table
  → Next spawn with matching (org, repo, profile) → use warm image
  → If build fails → log, retry, write environment_issue
```

## Flow 5: Validation Run (BROKEN — not implemented)

```
POST /api/environments/:id/validate
  → Start temporary sandbox with profile's base_image + setup commands
  → Run install → build → test (check each passes)
  → If all pass:
    → UPDATE validation_status = 'valid'
    → UPDATE last_verified_commit, last_verified_at
  → If any fail:
    → UPDATE validation_status = 'failed'
    → INSERT INTO environment_issue (kind, detail)
  → Stop sandbox
```

## Flow 6: Autodiscovery (BROKEN — not implemented)

```
POST /api/environments/discover?repo=owner/name
  → Environment Detective runs in sandbox:
    → Detect package manager (package.json → npm/yarn/pnpm/bun)
    → Detect test framework (jest, vitest, pytest, go test)
    → Detect build tool (webpack, vite, esbuild, tsc)
    → Detect services (docker-compose, postgres port)
    → Detect required secrets from .env.example
  → Environment Builder:
    → Run commands, detect failures
    → Repair (install missing deps, set up services)
  → Environment Verifier:
    → Run install → build → test
    → If passes → save profile
  → Require human approval for: persistent generated files, new deps, prod-like secrets, broad network access
```
