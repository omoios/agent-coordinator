# Runbook — Goal-State acceptance (test for an end goal by its state)

A way to verify a feature reached its **end goal** without trusting a "done" label:
encode the goal as **predicates over real, observed state**, then a checker collects
actual state and evaluates each predicate, printing the observed value as evidence.
A pass is a data verdict; a fail names exactly which state is missing.

## The mechanism

- `test/goal-state/goal-state.ts` — the generic evaluator. A `Predicate<S>` is
  `{ id, describe, layer, check(state) → { ok, observed, expected } }`. `evaluateGoal`
  returns a per-predicate `PASS | FAIL | PENDING_LIVE` report; `formatReport` prints it.
- Each predicate is tagged with the **layer** that can honestly observe it:
  - `deterministic` — provable in `npm test` against real control-plane code + the test
    Postgres (no live Modal/model/GitHub).
  - `live` — only an actual run against real infra can produce the state. The evaluator
    reports these `PENDING_LIVE` in the deterministic lane so an unproven step can never
    masquerade as done.

## First instance — env-profile composite image

**End goal:** *a repo is agent-runnable from a pre-built composite image — detect →
profile → validate (builds a composite) → a session bound to the profile spawns from
that image and the run completes.*

`test/goal-state/env-image-goal.test.ts` drives the **real** pipeline (the `/detect`
route → `/api/environments` create → a `running` validation run → the Modal HMAC
callback carrying `provider_image_id` → the `__spawn_config_preview` DO seam) and asserts:

| # | Predicate | Layer | Observed state |
|---|---|---|---|
| G1 | profile carries detected setup | deterministic | `environment_profile`: packageManager + install/test |
| G2 | validation passed → verified | deterministic | `validation_status='verified'` + `last_verified_commit` |
| G3 | composite image recorded | deterministic | latest `environment_profile_version.provider_image_id` |
| G4-logic | verified profile maps `providerImageId → repo-image`; unverified does NOT | deterministic | `buildEnvironmentSpawnFields` output (real DO seam) |
| G4-payload | the real `api_create_sandbox` body carried `repo_image_id == providerImageId` | **live** | `spawn.image_source` log |
| G5 | bound session reached `execution_complete` | **live** | `agent_runs` terminal row |
| G6 | warm spawn (from image) faster than a cold clone+install baseline | **live** | ready-latency vs cold baseline |

Deterministic verdict (proven, with evidence printed by the test):
`G1 PASS, G2 PASS, G3 PASS, G4-logic PASS; live pending: 3`.

### Falsifiability (the predicates have teeth)

The test includes input-variation bites that flip each predicate RED under its failure
state (callback without `provider_image_id` → G3 FAIL; failure callback → G2 FAIL;
empty profile → G1 FAIL; mismatched image → G4-logic FAIL; live predicates stay
`PENDING_LIVE`, never silent PASS). The strongest proof is a one-off **code break**:
temporarily drop the `providerImageId` mapping in `buildEnvironmentSpawnFields`
(`session-do.ts`) and the goal test fails on G4-logic — revert and it passes again.

## The live layer (greenlit smoke — runs against real Modal)

The 3 `live` predicates need a real run; they are **not** asserted in CI. To close them
on a deployed env (with a real GitHub-App-installed repo + an OpenRouter/provider key):

1. **Build a composite**: create + `POST /api/environments/:id/validate` a profile whose
   `base_image` is set. Modal's `environment_validator.py` builds the composite and the
   callback persists `provider_image_id` (G3, live-confirmed).
2. **Spawn a bound session**: create a session with `environment_profile_id = <that profile>`
   and start it.
3. **G4-payload** — pull the spawn's image decision from the structured log:
   `npm run logs --session <sessionId> --search spawn.image_source`
   Expect `{ image_source: "repo_image", repo_image_id: "<the providerImageId>" }`.
   (`cold_base` here would mean the pre-built image was NOT used — the lie G4 catches.)
4. **G5** — the run reached terminal: `agent_runs` row for the session with a terminal
   `status`, and the bridge emitted `execution_complete`.
5. **G6** — compare ready-latency: time-to-`ready` for the image-backed spawn vs a cold
   clone+install baseline (a session on the same repo with no verified profile). Warm < cold.

Until step 1–5 are run and recorded, G4-payload/G5/G6 remain `PENDING_LIVE` — the honest
state, not a false "done".
