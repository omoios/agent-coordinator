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
