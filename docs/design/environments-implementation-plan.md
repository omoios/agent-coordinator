# Environments: warm repo-images + profile-driven setup — implementation plan

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.


Status: proposed (2026-06-02). Owner: control-plane. Scope: make `environment_profile`
and prebuilt repo Docker images **actually affect a run**, crossing the integration
seam where the work stopped. **LiteLLM-independent** (BYOK gateway is being dropped —
enterprise-gated — and nothing here depends on it).

Grounded by a read-only investigation (3 parallel readers + an adversarial oracle):
`docs/design/reconciliation-current-vs-target.md` is the broader context; this file is
the environments execution spec.

---

## 1. Where we left off (the seam)

Environments shipped as two disconnected halves the spawn path never joins:

- **Apr** — `src/cron/repo-image-build.ts` (`handleRepoImageCron`) + Modal
  `api_build_repo_image` + snapshot/restore + sandbox setup-hook boot modes. *Built,
  never wired.* (the "limited impact" island)
- **Jun** — `environment_profile` (+ `_version`, `_issue`) CRUD + SDK + web page.
  *Visible vertical slice.* (the "noticeable effect")
- **Stop point:** `src/do/session-do.ts` `doSpawn` never reads a profile and never sends
  `repo_image_id`/`snapshot_id`, so **profiles and images change nothing about a run today.**

## 2. Why it's stuck (more than "unwired")

1. **Wrong DB.** `getActiveRepositories()` / cleanup read repo metadata + `sandbox_state`
   from D1 (`repo-image-build.ts:108-130, 261-291`), but those columns live in the
   **DO-private SQLite** `session`/`sandbox_state` (`session-do.ts:114-131, 199-220`), not
   the Better Auth D1 `session` table. Waking the cron = waking a path that returns nothing.
2. **Broken Modal build contract.** Cron sends `image_build_id`; `api_build_repo_image`
   wants `build_id` and 400s without it. Modal returns `{build_id, status:"building"}` —
   never `provider_image_id` — so the cron's synchronous "ready" branch (`repo-image-build.ts:215-225`)
   is dead, and it omits the `callback_url` the async builder reports through
   (`image_builder.py:255-285`), so rows would stick in `building`. Delete calls
   `api_delete_image` vs the real `api_delete_provider_image`.
3. **Two competing schedulers.** Worker daily cron (`wrangler.jsonc` `triggers.crons`)
   vs Modal `rebuild_repo_images()` on `modal.Cron("*/30 * * * *")` (`image_builder.py:449`).
4. **`image_builder.py` ignores profiles** — bakes clone + the repo's own
   `.openinspect/setup.sh`, not `environment_profile.setupCommands`. And **repo-image boots
   skip setup** (only `start.sh`), so a warm image is correct only if it baked the same setup.
5. **No org-scoping on `repo_images`** — build sandboxes run arbitrary `setup.sh` +
   `user_env_vars`, so a snapshot can hold org-specific state; cross-org reuse is a tenant leak.

**Deeper truth:** the control plane cannot make environments affect a run without a
**data-plane touch**, because the sandbox only takes setup from the repo's
`.openinspect/setup.sh`, and the warm-image producer is broken + duplicated.

## 3. Decisions

- **Orchestration ownership: Modal owns image builds** (approved). It already has the
  builder + `modal.Cron`. The Worker does **not** run the build loop. Consequence:
  **delete the broken `handleRepoImageCron`** and the Worker `triggers.crons`, OR repurpose
  the Worker endpoint solely as the build-completion **callback receiver** + an
  "active repos / image status" read surface Modal can pull.
- **`repo_images` is org-scoped and keyed on exact `base_sha`.** No "newest-by-branch"
  fallback (stale image + skipped setup = silent wrong state).
- **Spawn consumption is fail-open.** No matching ready image → today's behavior, unchanged.
- **LiteLLM dropped** — not a dependency anywhere in this plan.

## 4. Target end-state (one paragraph)

A repo becomes "warm" when Modal builds a per-(org, repo, branch, base_sha) image from the
repo's verified `environment_profile` recipe and reports `ready` via callback into the
control-plane `repo_images` table. At spawn, `doSpawn` looks up the exact-SHA ready image
for the run's org/repo/branch and, if present, passes `repo_image_id`/`repo_image_sha` to
Modal (which already prefers it), booting a warm sandbox; otherwise it boots fresh exactly
as today. Profiles gain meaning via a validation run that records `environment_issue`s and
flips `validationStatus`/`lastVerifiedCommit`, surfaced as verified/unverified in the web UI.

## 5. Workstreams (ordered; each leaves the app working)

### WS0 — `repo_images` D1 table + Drizzle model  ·  LOCAL-VERIFIABLE  ·  no Modal
The cron already reads/writes this table via raw SQL with an exact shape. Create it to match
the code (do **not** use the app's `timestamp_ms` convention — this code uses
`unixepoch('subsecond')` seconds, compared against `Math.floor(Date.now()/1000)`).

Columns (add `organization_id` for tenant safety — not present in the raw SQL today, so the
cron's queries must also gain it in WS3):

| column | type | notes |
|---|---|---|
| `id` | TEXT PK NOT NULL | |
| `organization_id` | TEXT NOT NULL (FK organization, cascade) | tenant scope (new) |
| `repo_owner` | TEXT NOT NULL | |
| `repo_name` | TEXT NOT NULL | |
| `branch` | TEXT NOT NULL | |
| `base_sha` | TEXT NOT NULL | exact key |
| `status` | TEXT NOT NULL | `pending\|building\|ready\|failed` |
| `provider_image_id` | TEXT NULL | set on ready |
| `created_at` | REAL NOT NULL DEFAULT (unixepoch('subsecond')) | seconds |
| `updated_at` | REAL NOT NULL DEFAULT (unixepoch('subsecond')) | seconds |

Indexes: `(organization_id, repo_owner, repo_name, branch, base_sha, created_at DESC)`,
`(status, created_at)`. New migration `drizzle/0013_repo_images.sql` + `repoImages` model in
`src/db/app-schema.ts`. **Verify:** `wrangler d1 migrations apply --local`, typecheck.

### WS1 — build-completion callback endpoint  ·  LOCAL-VERIFIABLE  ·  no Modal
`POST /internal/repo-image-callback` (HMAC-authed like other Modal callbacks): payload
`{ build_id, organization_id, repo, branch, base_sha, status, provider_image_id? }` → upsert
the `repo_images` row to `ready`/`failed`. This is the missing status surface (WS-fix for
"rows stick in building"). **Verify:** unit test the upsert + auth + tenant scoping.

### WS2 — spawn consumption (the payoff)  ·  doSpawn  ·  unit-testable; not e2e-local
In `doSpawn`, **after** tenancy/entitlement/secret resolution (keep that order — §2), do an
**exact-`base_sha`** `repo_images` lookup for `(org, repo_owner, repo_name, branch, base_sha)`
where `status='ready'`; if found, add `repo_image_id` (+ `repo_image_sha`) to the Modal
`createConfig` (`web_api.py` already accepts them; `manager.py:342-348` prefers them).
Fail-open. Record the selected `repo_image_id` on the DO `sandbox_state` row for later
bookkeeping. **Verify:** unit tests for (a) field threaded when a ready row exists, (b) fail-open
no-op when none, (c) tenant isolation (no cross-org image). E2E needs Modal (deferred, flagged).

### WS3 — producer ownership cleanup  ·  LOCAL-VERIFIABLE  ·  no Modal
Resolve the scheduler fork: **delete** Worker `handleRepoImageCron` + `wrangler.jsonc`
`triggers.crons` (Modal owns the loop), keeping only the WS1 callback. Add a minimal
read endpoint Modal can pull active repos/SHAs from a store it can actually see (the DO is
private — this likely means a small D1 "active repos" projection written on session create,
or Modal callbacks driving it). **Decision needed inside WS3:** how Modal learns "active
repos + current SHA" given the DO-private storage. **Verify:** dead-code removal compiles;
the cron no longer fires into a wrong-DB path.

### WS4 — profile → build recipe  ·  data-plane touch  ·  not e2e-local
Pass the repo's verified `environment_profile` (`baseImage`, `installCommands`,
`setupCommands`, `requiredSecrets`) into `api_build_repo_image` so warm images bake the
profile's deps. Needs an `image_builder.py` / `manager.py` change to honor a control-plane
recipe instead of only the repo's `.openinspect/setup.sh`. **Verify:** unit-test the request
carries the recipe; image build itself is Modal-gated (deferred).

### WS5 — validation run + `environment_issue`  ·  partial-local
A "validate" action spawns a setup/test run; capture pass/fail → set
`environment_profile.validationStatus`/`lastVerifiedCommit`; write `environment_issue` rows
on failure (the table is currently never written). Web surfaces verified/unverified + issues.
Prerequisite for autodiscovery (Detective/Builder/Verifier) later. **Verify:** control-plane
state transitions + issue writes unit-testable; the actual setup execution is Modal-gated.

## 6. Guardrails to preserve (§2 — never weaken)
- Fail-closed `resolveContext`; DO-ID tenant isolation `orgId:sessionId`.
- Image lookup/selection happens **after** entitlement + secret resolution, never before.
- `repo_images` is org-scoped; no cross-org image reuse.
- Audit (best-effort, `ctx.waitUntil`) on image selection + validation; log image **ids**, never contents.
- Fail-open consumption: a missing/`failed` image must never block a run.

## 7. Verification matrix
| WS | Locally verifiable | Needs Modal (deferred, flagged) |
|---|---|---|
| WS0 migration/schema | ✅ d1 apply + typecheck | — |
| WS1 callback | ✅ unit (upsert/auth/tenant) | — |
| WS2 spawn consume | ✅ unit (threaded / fail-open / isolation) | ✅ warm-boot e2e |
| WS3 ownership cleanup | ✅ compile + dead-path gone | — |
| WS4 profile→build | ✅ unit (request shape) | ✅ baked-image build |
| WS5 validation | ✅ state/issue writes | ✅ setup execution |

## 8. Risks / open questions
- **WS3 active-repos source** — Modal can't see DO-private state; needs a D1 projection or
  callback-driven registry. Biggest open design question.
- **WS4 data-plane edits** — the user is wary of touching the sandbox/Modal; can't be e2e
  tested locally (Modal not deployed here). Stage behind WS0-3.
- **In-use image protection** — cleanup must see which images are active; DO-private today.
- **Cost** — turning on real builds (Modal) incurs cost; not triggered by any local/test path here.

## 9. Sequencing
WS0 → WS1 → WS2 (deliver the additive, locally-verifiable spine + the visible payoff)
→ WS3 (resolve ownership, remove dead code) → WS4 (profile-baked images) → WS5 (validation/issues).
WS0-3 are control-plane only and safe; WS4-5 touch the data plane and wait for a Modal-capable
verification path.
