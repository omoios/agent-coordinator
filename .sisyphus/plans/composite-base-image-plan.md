# Composite Base Image — Implementation Plan

> **Goal:** Implement Model 2 ("User base image + your agent layer") from
> `docs/design/background-agent-platform/06-environments-and-docker/docker-image-strategy.md`.
> When a verified environment profile specifies a custom `base_image`, build a
> composite image (user image + agent runtime layer) once during validation, then
> reuse it on every sandbox spawn.

## Why pre-build (not on-the-fly)

Modal Sandbox creation builds images **synchronously**. Layering the agent runtime
onto a user image at spawn time would add 2–5 minutes of cold-start latency per
session. Pre-building once when the profile is validated avoids this entirely. The
composite image is immutable (pinned by Modal's Image ID) and reuses the existing
`repo_image_id` plumbing in `manager.py:create_sandbox()` — zero changes needed
to the Modal sandbox manager or web API.

## Files changed

| # | File | Type | Risk |
|---|---|---|---|
| 1 | `src/db/pg/schema.ts` | Migration + column | Low |
| 2 | `src/lib/environment-setup-repo.ts` | Persist provider image ID | Low |
| 3 | `src/index.ts` | Accept provider image ID on callback, pass to repo | Low |
| 4 | `packages/modal-infra/src/scheduler/environment_validator.py` | Build composite, snapshot, include in callback | Medium |
| 5 | `src/do/session-do.ts` | Thread provider image ID into spawn config | Low |
| 6 | `packages/modal-infra/src/sandbox/manager.py` | Extend `create_build_sandbox` to accept custom base image | Medium |

Tasks 1–3 are parallelizable. Tasks 5 and 6 are parallelizable. Task 4 must follow
tasks 5/6 (validator calls the extended manager).

---

## Task 1: Add `provider_image_id` to PG schema

**File:** `src/db/pg/schema.ts`

**What:** Add a new nullable column to `environmentProfileVersion`:

```ts
providerImageId: text("provider_image_id"),
```

**Why `environmentProfileVersion`, not `environmentProfile`:** Each validation run
produces one version row. The composite image is version-specific (pinned to the
user image + agent runtime versions at that point in time). Storing it on the
version means the profile can have multiple historical composite images — the latest
verified version's image is what gets used at spawn.

**Migration:** Run `npm run db:generate:pg` (or equivalent drizzle-kit command
targeting the Postgres schema). The migration should be a simple
`ALTER TABLE environment_profile_version ADD COLUMN provider_image_id text;`.

**Verification:** `drizzle-kit` output shows the new column. `npm test` passes
(all existing tests should be unaffected by a nullable column addition).

---

## Task 2: Persist provider image ID in `completeRun`

**File:** `src/lib/environment-setup-repo.ts`

**What:** Extend `completeRun` to accept an optional `providerImageId` and write
it to the version row in the same transaction.

Current signature (line 302):
```ts
async completeRun(ctx, runId, report) {
```

New signature:
```ts
async completeRun(ctx, runId, report, providerImageId?: string) {
```

Inside the transaction (around line 340), add `providerImageId` to the `.set()`
block only if provided:
```ts
const setFields: Record<string, any> = {
  status,
  confidenceScore: confidence.score,
  completedAt: new Date(),
  updatedAt: new Date(),
};
if (providerImageId) {
  setFields.providerImageId = providerImageId;
}
await tx.update(environmentSetupRun).set(setFields)...
```

**Existing callers:** The two callers in `src/index.ts` (lines 2272, 2274) pass no
third argument — they'll use the `undefined` default, which is backward-compatible.

**Verification:** `npm test -- -t "environment"` passes. No behavioral change
when the field is absent.

---

## Task 3: Accept `provider_image_id` on the validation callback

**File:** `src/index.ts` — the `/internal/environment-validation-callback` handler
(lines 2244–2279)

**What:** Parse `provider_image_id` from the Modal callback body and pass it to
`completeRun`.

Current body type (line 2252):
```ts
let body: {
  run_id?: string;
  tenant_id?: string;
  report?: ValidationReport;
  failure?: { status?: "error" | "timed_out" | "cancelled"; error?: string };
};
```

Add:
```ts
provider_image_id?: string;
```

On success path (line 2274), pass it:
```ts
return setupRepo.completeRun(
  ctx, body.run_id!, body.report, body.provider_image_id
);
```

**Verification:** `npm test -- -t "validation callback"` passes. Unit-testable:
pass a `provider_image_id` in the body, verify `completeRun` receives it.

---

## Task 4: Load `providerImageId` in `loadVerifiedEnvironmentProfile`

**File:** `src/do/session-do.ts` — `loadVerifiedEnvironmentProfile` (line 1819)

**What:** Also fetch the profile's `providerImageId` from the latest verified
version row.

This requires a JOIN to `environmentProfileVersion`. The current query selects
from `environmentProfile` directly (line 1836). Need to also select
`environmentProfileVersion.providerImageId` from the latest row where
`validationStatus = 'verified'`.

Simplest approach: add a second query. The function already handles
best-effort failures — a failed second query just means `providerImageId` is null
and the spawn falls through to the existing base image path.

```ts
// After the existing profile query (line 1849), add:
let providerImageId: string | null = null;
try {
  const versions = await db
    .select({ providerImageId: environmentProfileVersion.providerImageId })
    .from(environmentProfileVersion)
    .where(
      and(
        eq(environmentProfileVersion.profileId, profileId),
        eq(environmentProfileVersion.tenantId, session.organization_id),
      ),
    )
    .orderBy(desc(environmentProfileVersion.version))
    .limit(1);
  providerImageId = versions[0]?.providerImageId ?? null;
} catch {
  // Best-effort — a miss doesn't block spawn.
}
```

**Update return type** to include `providerImageId: string | null`.

**Update `buildEnvironmentSpawnFields`** (line 1778) — currently returns
`{ environment_base_image?, environment_setup_commands? }`. Add
`environment_repo_image_id?: string | null`:

```ts
fields.environment_repo_image_id = profile.providerImageId ?? null;
```

**Thread into createConfig** (line 2144): the spread `...environmentFields` already
handles this — the new field `environment_repo_image_id` will be spread into the
snake_case keys sent to Modal. But verify that `callModalCreateSandbox` maps
`environment_repo_image_id` to `repo_image_id` (the field Modal expects).

If it doesn't auto-map, add the explicit key in `createConfig`:
```ts
repo_image_id: environmentFields.environment_repo_image_id ?? undefined,
```

**Verification:** Existing `test/environment-profile-spawn.test.ts` tests should
still pass (`providerImageId` is just an additional nullable field). Add a test
case: when `providerImageId` is set on the verified profile row, the spawn config
preview includes `environment_repo_image_id`.

---

## Task 5: Extend `create_build_sandbox` to accept a custom base image

**File:** `packages/modal-infra/src/sandbox/manager.py`

**What:** `create_build_sandbox` currently always uses `base_image` (line 521:
`image=base_image`). Add an optional `base_image: str | None` parameter. When
provided and passing the safety check, compose a layered image:

```python
async def create_build_sandbox(
    self,
    repo_owner: str,
    repo_name: str,
    default_branch: str = "main",
    clone_token: str = "",
    user_env_vars: dict[str, str] | None = None,
    base_image: str | None = None,  # NEW: custom registry image ref
) -> SandboxHandle:
```

**Image selection logic** (replace `image=base_image` at line 521):

```python
if base_image and self._is_safe_registry_image(base_image):
    # Build composite: user image + agent runtime layer
    image = modal.Image.from_registry(base_image).add_local_dir(
        str(SANDBOX_RUNTIME_DIR),
        remote_path="/app/agent_coordinator_sandbox_runtime",
        copy=True,
    ).run_commands(
        "ln -sf /app/agent_coordinator_sandbox_runtime /app/sandbox_runtime",
    )
    log.info("build_sandbox.composite_image", base_image=base_image)
else:
    image = base_image
    if base_image:
        log.warn("build_sandbox.base_image_rejected", base_image=base_image)
```

**Important:** The composite image ONLY adds `sandbox_runtime` code (the Python
package: entrypoint, bridge, supervisor, types). It does NOT install OpenCode CLI,
Node.js, Python, Chrome — those are the user's responsibility when they bring
their own base image. The `sandbox_runtime` Python package is what the Modal
sandbox invokes as its entrypoint (`python -m sandbox_runtime.entrypoint`), so it
must be present.

**Also update the entrypoint behavior:** `IMAGE_BUILD_MODE` must be set (line 510)
so the supervisor knows to exit after git clone + setup, not start OpenCode.

**Verification:** Existing tests in `packages/modal-infra/tests/` pass. The
`test_validation_sandbox.py` and `test_sandbox_env_vars.py` tests should be
unaffected by a default-None parameter.

---

## Task 6: Build composite in validation flow, send provider ID on callback

**File:** `packages/modal-infra/src/scheduler/environment_validator.py`

**What:** In `validate_environment()`, after the validation sandbox succeeds and
reports back, if a `base_image` was provided, create a build sandbox with the
composite image, snapshot it, and include the `provider_image_id` in the success
callback.

**Insert after the success callback** (after line 326, before the `return`):

```python
# After validation passes, build composite image if a custom base was requested.
provider_image_id: str | None = None
if base_image:
    try:
        build_handle = await manager.create_build_sandbox(
            repo_owner=repo_owner,
            repo_name=repo_name,
            default_branch=branch or "main",
            clone_token=clone_token,
            user_env_vars=None,  # V1: no secrets in validation
            base_image=base_image,
        )
        # Wait for build to complete (git clone + setup in IMAGE_BUILD_MODE)
        build_head_sha, build_complete = await _stream_build_logs(
            build_handle.modal_sandbox
        )
        if build_complete:
            image = await build_handle.modal_sandbox.snapshot_filesystem.aio()
            provider_image_id = image.object_id
            log.info(
                "validation.composite_built",
                run_id=run_id,
                provider_image_id=provider_image_id,
            )
        else:
            log.warn(
                "validation.composite_build_incomplete",
                run_id=run_id,
                base_image=base_image,
            )
        await build_handle.modal_sandbox.terminate.aio()
    except Exception as e:
        log.error(
            "validation.composite_build_failed",
            run_id=run_id,
            base_image=base_image,
            error=str(e),
        )
        # Don't fail the overall validation — the base_image fallback still works.
```

**Update `build_success_payload`** (line 173) to include `provider_image_id`:

```python
def build_success_payload(
    run_id: str, tenant_id: str, report: dict, provider_image_id: str | None = None
) -> dict:
    payload = {
        "run_id": run_id,
        "tenant_id": tenant_id,
        "report": report,
    }
    if provider_image_id:
        payload["provider_image_id"] = provider_image_id
    return payload
```

**Call with the new field** (replace line 326–329):

```python
if callback_url:
    await _callback_with_retry(
        callback_url,
        build_success_payload(
            run_id, tenant_id, report, provider_image_id
        ),
    )
```

**Verification:** Unit-test `build_success_payload` with and without
`provider_image_id`. Manual: trigger a validation with a known-safe base image
(e.g., `python:3.12-slim`) and verify the composite is built and the callback
carries the ID. The existing fallback ensures that a composite build failure still
results in a validation success (the spawn just degrades to the default
`base_image`).

---

## Dependency order & parallelization

```
Task 1 (PG column) ──┐
                      ├──► Task 2 (repo persist) ──┐
Task 1 (PG column) ──┘                              │
                                                     ├──► Task 6 (validator build)
Task 5 (manager.py) ─────────────────────────────────┤
                                                     │
Task 4 (session-do.ts) ──────────────────────────────┘
Task 3 (callback handler) ── (can run anytime after Task 2)
```

**Parallel groups:**
- Batch A: Tasks 1, 5 (no dependencies between them)
- Batch B: Tasks 2, 4 (each depends on Task 1, but not on each other)
- Batch C: Tasks 3, 6 (Task 3 depends on Task 2; Task 6 depends on Tasks 5 + 2)

---

## How this maps to the Docker image strategy model

After these changes, when a verified environment profile has a custom `base_image`:

1. **Validation** builds a composite image: `FROM <user_image>` + `ADD sandbox_runtime/` (the agent runtime layer). This is snapshotted and stored by Modal.
2. **Spawn** loads the `providerImageId` from the profile version and passes it as `repo_image_id` to Modal. The `create_sandbox` priority chain in `manager.py` (line 395) picks it up — it comes after session snapshots but before the raw `environment_base_image`.
3. **Fallback:** If the composite build failed (e.g., user image has incompatible Python version), `providerImageId` is null, and the spawn degrades cleanly to the default `base_image`. The validation still passes — the setup commands might have revealed the incompatibility in a friendlier way.

## Safety constraints (from design doc and existing code)

- `base_image` MUST pass `_is_safe_registry_image()` before being used — positive
  character-set regex, no scheme, max 256 chars.
- The composite image adds only `sandbox_runtime` code (the Python entrypoint/
  bridge/supervisor). No secrets, no API keys, no OpenCode CLI (user's
  responsibility).
- The validation sandbox still uses `base_image` for the actual command-phase
  validation. The composite is built as a *separate, second sandbox* after
  validation succeeds. This keeps validation fast (the user's base doesn't need to
  have our agent runtime for the validation to work).
- User secrets are NOT injected into validation sandboxes (existing invariant).

## Not in scope (future work)

- Layering OpenCode CLI / Node.js / code-server onto the user image. This plan
  only layers `sandbox_runtime` (the Python bridge + entrypoint). Full toolchain
  layering requires the user's image to be a compatible base or pre-include those
  tools. A future enhancement could add multi-layer compositing with version checks.
- Model 3 (sidecar + workspace). Blocked on having a multi-container provider.
  See `docs/design/sandboxes-and-snapshots/target-architecture.md` for the
  `SandboxProvider` interface that will enable it.
- Pre-build caching. The composite is built once per validation run and reused
  indefinitely. A future cron could rebuild it when the profile or base image
  changes (similar to the existing `rebuild_repo_images` scheduler).
