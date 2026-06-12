# Live findings — pre-built composite images (2026-06-11)

First-ever **live** exercise of the env-profile composite-image path against the
deployed control plane (`agent-coordinator.kevin-c73.workers.dev`, worker Version
`d63ba071`) + real Modal (`omoios--open-inspect`), via `scripts/goal-state-live.ts`.
The deterministic harness (`test/goal-state/env-image-goal.test.ts`) proves the
control-plane logic; this run proved what actually happens end-to-end. It does NOT
work yet — three real gaps, peeled one at a time.

## Gap 1 — prod was missing a column (FIXED)
First live run 500'd at `POST /api/environments`: the deployed code SELECTs
`environment_profile_version.provider_image_id`, but **prod's `environment_profile_version`
did not have that column**. Repo migration `drizzle-pg/0008_peaceful_kabuki.sql` adds
it; prod's drizzle ledger hashes don't match the repo chain (prod is maintained
out-of-band), so it was never applied.

- **`environment_profile` was complete** (all command/validation columns present).
- The only gap was the one version-table column → every env-profile write 500'd →
  the whole composite-image feature was dead in prod.
- **Fix applied to prod** (`bold-hill-07710833` / `omoios-bg`):
  `ALTER TABLE environment_profile_version ADD COLUMN IF NOT EXISTS provider_image_id text;`
  Additive, nullable, zero-downtime, reversible (`DROP COLUMN`). Mirrors `0008`.

## Gap 2 — Modal builds NO composite image (provider_image_id stays null)
Second run got further: the profile **validated and verified** (`validation_status=verified`,
`environment_setup_run.status=passed`, `base_image=node:20-bookworm-slim`), and the
spawn **applied the profile** (`environment.profile_applied`). But prod PG shows **both
version rows with `provider_image_id = null`**, and the spawn logged:

```
spawn.image_source  image_source="environment_base"  repo_image_id=null
```

So Modal's `environment_validator.py` ran the command phases and passed, but **did not
build/return a composite image** despite `base_image` being set. The control plane
correctly fell back to `environment_base` (the raw base), not `repo_image`. The
pre-built-composite optimization (`providerImageId → repo_image_id`) is therefore
**non-functional in the deployed Modal**, independent of Gap 1.

- Root cause is Modal-side (deployed `environment_validator` not producing
  `provider_image_id` — old deploy, silent build failure, or a flag). Needs Modal
  logs to confirm and a `modal deploy` to fix (greenlight required).

## Gap 3 — a bare custom base can't run the agent (no runtime baked in)
Because no composite was built, the spawn used `node:20-bookworm-slim` **directly**.
That image has **no sandbox runtime / opencode** (those live in the default `base.py`
image, and the composite is what would layer them onto a custom base). Result:
`sandbox.spawn.ok` fired, then **no `sandbox_status`/`ready`/`execution`** — the
supervisor never started, the bridge never dialed back, the run stalled.

This is the point of model-2 (user base + agent-runtime layer): the composite =
`from_registry(base) + runtime`. With the composite not being built (Gap 2), a custom
`base_image` is unusable on its own.

## Net
- **Works:** env-profile CRUD, validation→verified, profile→spawn wiring (the custom
  base image IS threaded into the create-sandbox call). The control-plane half is sound
  (and unit-proven by the goal-state harness).
- **Broken in prod:** the actual pre-built composite image is never produced (Gap 2),
  so "pre-built images" deliver nothing; and a raw custom base can't run the agent (Gap 3).
- **Changed in prod this session:** added the `provider_image_id` column (Gap 1 fix);
  deployed worker `d63ba071` (adds the `spawn.image_source` log + `/api/environments/detect`).
- **Throwaway test data**: `gslive-*` profiles/sessions + accounts created in prod (housekeeping).

## Next (Modal-side, needs greenlight)
1. Tail `modal app logs open-inspect` during a fresh `POST /validate` (base_image set) and
   confirm whether `environment_validator` attempts the composite build and why
   `provider_image_id` comes back null (deployed code gap vs build error vs flag).
2. Ensure the composite layers the sandbox runtime + opencode onto the custom base
   (Gap 3), so a verified profile yields a runnable pre-built image.
3. Re-run `scripts/goal-state-live.ts` → expect `spawn.image_source=repo_image` with a
   real `im-…` id, and the run completing (closes live G3-payload/G4-payload/G5).

## Attempted fix (2026-06-11, ~6 Modal deploy cycles) — partial, NOT working yet

Implemented `agent_runtime_layer()` (`packages/modal-infra/src/images/base.py`) and wired
it into `create_build_sandbox` (the composite now layers python3 + Node + the bridge's
python deps + `PyJWT[crypto]` + opencode + `PYTHONPATH=/app` onto the custom base). Deployed
to `open-inspect`. The prod default `base_image` was **not** touched.

Progress confirmed via `modal app logs` + a build-time assertion, peeled in order:
1. bare base had **no python** (`python -m` → node `MODULE_NOT_FOUND`) → fixed (apt `python3`
   + `python`→`python3` symlink). Build now reaches the python entrypoint.
2. the runtime **code is present** in the composite (`test -f /app/sandbox_runtime/entrypoint.py`
   passes during the image build).
3. **missing dep** `PyJWT[crypto]>=2.9.0` (package `requires-python>=3.12`, deps include it) → added.

**Still blocked:** the build-time `PYTHONPATH=/app python -c 'import sandbox_runtime.entrypoint'`
**fails** and the spawn logs `validation.composite_build_incomplete` + `No module named
'sandbox_runtime'` — even though the file is present and `PYTHONPATH=/app` is set in the image
`.env`, the build `env_vars`, AND inline. So `provider_image_id` stays null and the spawn still
falls back to `environment_base`.

**Leading hypothesis (unconfirmed):** the composite is built **lazily at runtime INSIDE the
`validate_environment` Modal function**, not at deploy time. `add_local_dir(SANDBOX_RUNTIME_DIR)`
at runtime may not copy the package the way it does at deploy time (the default `base_image`
works because it's built at deploy time with the local mount). The package marker / path
resolution differs. Confirming needs the **image-build logs** (`modal.enable_output()`); a
standalone diag timed out compiling `cryptography` (PyJWT) on an uncached ephemeral build.
Also still open: `requires-python>=3.12` vs the composite's apt python (**3.11** on bookworm).

**Net:** Gap 1 stays fixed (prod column; env-profile writes work). The composite fix is the
right direction and isolated, but the feature is **not** working end-to-end. Deployed Modal
behavior is unchanged for users (composite was already null → still falls back to the base).

**Recommended next (focused, not blind deploys):**
- Reproduce the composite image build with `modal.enable_output()` (patient timeout; cryptography
  compile is slow but one-time) to see the EXACT import error + `/app` layout.
- Decide the model: either build the composite **at deploy time** (so `add_local_dir` uses the
  local mount like `base_image`), or stop using runtime `add_local_dir` and instead `pip install`
  the runtime package into the custom base.
- Resolve the python-3.12 constraint: require 3.12-capable custom bases, or install 3.12 (uv)
  into the composite and point `python` at it.

Code committed (WIP): see the `fix(modal)` commits on `main`.

## RESOLVED 2026-06-11 — composite works end-to-end, live

Cracked it with a **`Sandbox.create` probe** (build the composite + run the import in a
sandbox = mirrors `create_build_sandbox`, no Function/`modal`-in-image artifact). The
working recipe for `agent_runtime_layer`:
- `uv` installs a real **CPython 3.12** (`uv venv --python 3.12 /opt/agent-venv`); the
  bridge deps (`httpx websockets pydantic 'PyJWT[crypto]'`) install into that venv;
  `/usr/local/bin/python` → the venv python.
- The venv **site-packages is put on `PYTHONPATH` explicitly** (`/app:/opt/agent-venv/lib/python3.12/site-packages`):
  invoking the venv python via the symlink defeats venv auto-detection, so its
  site-packages isn't loaded otherwise (the long-running `No module named pydantic`).
- **Critical second spot:** `create_build_sandbox`'s explicit `env_vars["PYTHONPATH"]`
  OVERRIDES the image `.env`, so it must carry the venv path too (a bare `/app` there
  silently dropped the deps even though the image was correct).
- OpenCode (`npm i -g`) + Node round out the agent runtime.

**Proven live** (`scripts/goal-state-live.ts`, deployed `open-inspect`):
`validation.composite_built` → `provider_image_id=im-usDgVjM8TYPy7Y3Q16FAEf` → a session
bound to the profile spawned **`from_repo_image`** (that id) → frames `… ready → token →
execution_complete` → reply `"GOALSTATE LIVE OK"`. G3-live / G4-payload / G5 all PASS.

Constraint (documented): custom bases must be **Debian/Ubuntu (apt)**; the layer installs
its own python 3.12 so the base's python version doesn't matter. G6 (warm-vs-cold timing)
not yet measured (driver's readyMs capture missed it; cosmetic).
