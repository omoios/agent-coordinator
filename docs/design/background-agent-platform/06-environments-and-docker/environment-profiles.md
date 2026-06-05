# Environment Profiles

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Current State (as of 2026-06-05)

> What of this design is **already implemented**, and where. Everything else in this document is target design. Living gap list: [`docs/gaps-and-issues/`](../../../gaps-and-issues/).

- **Profile CRUD (Postgres, tenant-scoped)** — Implemented. `src/lib/environment-repo.ts` — full create/read/update/delete with `EnvironmentConflictError` on duplicate `(tenant, repo, name)`.
- **Append-only version history** — Implemented. `src/db/pg/schema.ts` (`environment_profile_version`) + `environment-repo.ts:appendVersion` — snapshot written on every create/update; `providerImageId` (Modal Image ID) stored on the latest version row.
- **Validation runs + event log + issues** — Implemented. `src/lib/environment-setup-repo.ts` + `src/db/pg/schema.ts` (`environment_setup_run`, `environment_setup_event`, `environment_issue`) — runs move through `queued→running→passed|failed|…`; events are appended in sequence; issues are normalized (kind/severity) and written inside a single transaction that also stamps `validationStatus` on the profile.
- **Confidence scoring** — Implemented. `src/lib/environment-confidence.ts` — deterministic weighted scorer (install 20 pts, test 20, build 15, lint 10, …; penalties for missing secrets, mocked services, skipped tests); bands: `unusable | partial | read_only | draft_pr | high`.
- **Consumption at spawn (verified-only gate)** — Implemented. `src/do/session-do.ts:loadVerifiedEnvironmentProfile` + `buildEnvironmentSpawnFields` — at `doSpawn` time the DO fetches the session's bound profile from Postgres; only a `validationStatus === "verified"` profile injects `base_image`, `setup_commands`, and `repo_image_id` into the Modal create-sandbox call. An unverified or missing profile yields an empty object — spawn is never blocked.
- **DB tables live in Postgres (not D1)** — Implemented. `src/db/pg/schema.ts` lines 195–346 — all five env tables (`environment_profile`, `environment_profile_version`, `environment_setup_run`, `environment_setup_event`, `environment_issue`) are in the shared Postgres DB accessed via the `HYPERDRIVE` binding.
- **Autodiscovery (Detective/Builder/Verifier agents)** — Not yet (target only). No implementation found under `src/`; prototype sketch exists in `.sisyphus/prototypes/` only.

## Purpose

An environment profile makes a repo runnable for agents.

```txt
Repo + Environment Profile + Secrets + Policy + Snapshot = usable workspace
```

## Fields

```txt
id
tenant_id
repo_id
name
base_image
package_manager
install_commands
setup_commands
test_commands
lint_commands
build_commands
start_commands
services_json
required_secrets_json
generated_files_json
network_policy_json
validation_status
last_verified_commit
last_verified_at
```

## Why profiles matter

Without environment profiles, agents waste time rediscovering setup and repeatedly fail on missing dependencies, services, and secrets.
