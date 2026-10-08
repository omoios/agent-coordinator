# Sandboxes & Snapshots Plan

## TL;DR
> **Summary**: Make the data plane support swappable sandbox providers and a robust snapshot/restore system. Both unlock from one seam: replace the ad-hoc Modal `createConfig` with a portable `AgentRunContract`, route the DO through a `SandboxProvider` interface (Modal adapter first), then wire snapshot capture → restore-to-resume → retention, then harden the lifecycle (states, heartbeat, cleanup-revokes). The Modal primitives already exist (`snapshot_filesystem`/`restore_from_snapshot`/`api_snapshot_sandbox`/`api_restore_sandbox`) but the control plane never calls them.
> **Design docs**: `docs/design/sandboxes-and-snapshots/README.md` (state + gap matrix + decisions), `docs/design/sandboxes-and-snapshots/target-architecture.md` (interfaces + contract + lifecycle).
> **Deliverables**:
> - `AgentRunContract` type + builder replacing `createConfig` (adds first-class `runId`).
> - `SandboxProvider` interface + `ModalProvider` adapter; DO holds zero Modal vocabulary.
> - Snapshot **capture** wired (DO → `provider.snapshot` → `api_snapshot_sandbox`), id-semantics fixed, status enum corrected.
> - **Restore-to-resume**: `doSpawn` is restore-or-create with fallback.
> - Snapshot **retention/GC** (last-N + TTL + delete-on-archive).
> - Lifecycle state machine + heartbeat-loss protocol + cleanup credential revocation.
> - Command channel sequence numbers + `run_command`/`open_pr` (approval cmds coordinated).
> - Second provider stub + signed/fetched contract (proves the seam).
> **Effort**: XL
> **Parallel**: Partly — provider/contract phases serialize on `session-do.ts`; retention/command/second-provider can branch.
> **Critical Path**: P0 coordination → P1 contract → P2 adapter → P3 capture → P4 restore → P5 retention; P6 lifecycle and P7 commands branch off P2/P6; P8 proves the seam.

## Context

### Original Request
User asked (after a data-plane review) to write a plan for **robust snapshotting** and **swappable sandboxes**, stored under the same places as the prior plan (`docs/design/<folder>/` + `.sisyphus/plans/`).

### Interview Summary
- Two explicit goals: run different sandboxes; robust snapshotting.
- Plans-first posture (another agent is mid-flight) — this is a plan, not execution.
- Root-cause framing accepted: contract + adapter seam unblocks both; snapshot primitives already exist data-plane side and only need control-plane wiring + policy.

### Research Inputs Incorporated
- `docs/design/background-agent-platform/05-sandboxes-and-agent-controller/{provider-adapters,agent-controller,sandbox-lifecycle,command-channel}.md`.
- `docs/design/background-agent-platform/12-data-models/run-contracts.md` + `templates/agent-run-contract.example.json`.
- `docs/design/agent-architecture-review/{current-architecture,gaps-and-risks,recommended-next-slices}.md` (provider/contract/snapshot divergences; run-token & gateway cross-deps).

### Codebase Findings (verified)
- Modal hardwired: DO builds snake_case payload (`session-do.ts:1511-1524`) and calls `api_create_sandbox`/`api_stop_sandbox` (`:1652,1897`); cron uses `api_build_repo_image`/`api_delete_image` (`cron/repo-image-build.ts:187,375`).
- Commands ride the outbound WS hub; ack via dedup key `eventType:messageId` (no sequence numbers).
- Modal snapshot/restore fully built but UNWIRED: `take_snapshot`/`restore_from_snapshot` (`manager.py:515,590`), `api_snapshot_sandbox`/`api_restore_sandbox` (`web_api.py:305,404`); grep of `src/` for `api_restore`/`api_snapshot` empty.
- `createConfig` never passes `snapshot_id`/`repo_image_id` → every resume is a cold create + fresh clone.
- Id semantics collision: `snapshot_id` = OpenCode session id (`:526-531`); `snapshot_image_id` = Modal image, used only by cron (`cron/repo-image-build.ts:266`); fs snapshot image never stored.
- `snapshotting` status used (`:672`) but missing from the `SandboxState` union (`:45`).
- `stopSandbox` flips status only — no final snapshot, no credential revocation (`:1886-1913`).
- Warm pools exist (`manager.py:480`, `api_warm_sandbox`) but are dead from the control plane.
- `restore_from_snapshot` sets `RESTORED_FROM_SNAPSHOT=true` to skip git clone (`manager.py:653`).

### Cross-plan coordination
- `.sisyphus/boulder.json`: `atlas` running `multi-tenant-backend-confidence-plan` (edits `session-do.ts` spawn/restore).
- `secrets-and-environments-scoping-plan` Phase 4 also edits the DO spawn path and introduces `environment_profiles` (referenced by `AgentRunContract.environment`).
- **`src/do/session-do.ts` is the most contended file across all three plans.**

## Work Objectives

### Core Objective
Decouple the control plane from Modal via a portable run contract + provider interface, and turn the existing-but-unwired Modal snapshot/restore primitives into a working, governed snapshot/resume system with a hardened lifecycle — without regressing in-flight multi-tenant/secret work.

### Deliverables
- `src/lib/run-contract.ts` (+ internal fetch endpoint in P8).
- `src/lib/sandbox/{provider.ts, modal-provider.ts, registry.ts}`; refactored `doSpawn`/`stopSandbox`.
- Snapshot capture + `SnapshotRef` storage; renamed columns (`opencode_session_id`, `fs_snapshot_image_id`); status enum fix.
- Restore-or-create spawn; restore re-fetches current secrets.
- `src/lib/sandbox/retention.ts` + retention metadata + GC cron hook.
- Expanded lifecycle state machine + heartbeat-loss protocol + cleanup revocation.
- Command sequence numbers + `run_command`/`open_pr`; bridge updates in `packages/sandbox-runtime`.
- Second `SandboxProvider` stub adapter + signed/fetched contract.
- Tests + evidence under `.sisyphus/evidence/sandboxes-*`.

### Definition of Done (verifiable)
- `npm test` + `npm run typecheck` pass.
- `npx vitest run test/routes-do.test.ts test/session-do-queue-watchdog.test.ts` pass; new `-t "Provider"`, `-t "Snapshot"`, `-t "Restore"` suites pass.
- `cd packages/modal-infra && uv run pytest tests/` and `cd packages/sandbox-runtime && uv run pytest tests/` pass (+ ruff/mypy).
- DO emits **no** Modal-specific vocabulary outside `modal-provider.ts` (grep proof).
- A resumed session restores from a filesystem snapshot (skips clone) when a valid snapshot exists, and cold-creates on miss/failure.
- A snapshot is captured on each configured trigger; superseded/expired images are deleted via `api_delete_image`.
- Terminal transitions revoke the sandbox auth token (+ GitHub token where possible).
- Evidence files per task under `.sisyphus/evidence/sandboxes-*`.

### Must Have
- One portable `AgentRunContract` consumed by the provider interface; first-class `runId`.
- DO routes all sandbox lifecycle through `SandboxProvider`; Modal mapping isolated in the adapter.
- Snapshot capture + restore-to-resume actually invoke `api_snapshot_sandbox`/`api_restore_sandbox`.
- Deterministic restore-or-create with fallback; restore re-fetches secrets.
- Retention policy prevents unbounded image growth.
- Cleanup revokes credentials; lifecycle has terminal `destroyed`.
- Snapshot id semantics disambiguated (fs image vs OpenCode session).

### Must NOT Have
- No concurrent rewrite of `session-do.ts` spawn path while the multi-tenant plan's T3 / secrets Phase 4 are unmerged (P0 gate).
- No new provider integration beyond a compiling stub (real Docker/Daytona is later).
- No removal of the repo-image-build cron or its `repo_image_id` role.
- No snapshot secrets baked into resume env (restore re-fetches).
- No migration number claimed without recording it in `.sisyphus/notepads/migration-registry.md`.
- No Agent Controller service in the core phases (follow-on).

## Verification Strategy
> Agent-executed; every task ships happy-path + failure/edge tests with an evidence file.
- Frameworks: Vitest (`@cloudflare/vitest-pool-workers`) for DO/control plane; pytest/ruff/mypy for `modal-infra` + `sandbox-runtime`.
- Adapter proof: a fake `SandboxProvider` in tests asserts the DO calls `create/restore/snapshot/stop` with the right contract/refs; grep proves no Modal vocab leaks out of the adapter.
- Snapshot/restore proof: mock Modal endpoints; assert capture stores a `SnapshotRef`, resume calls `api_restore_sandbox` with the stored image id, fallback path on restore failure.
- Retention proof: capture N+1 snapshots → assert superseded deleted; archive → assert all deleted.
- Lifecycle proof: simulate heartbeat loss → assert degrade→reconnect→getStatus→cancel→cleanup; assert token revoked on terminal.

## Execution Strategy

### Phase gating (READ FIRST)
- `src/do/session-do.ts` is contended. **P1-P4 and P6 rewrite the spawn/lifecycle region** and MUST land *after* the multi-tenant plan's spawn-injection (T3) and the secrets plan's Phase 4, or rebase onto them.
- **P2 (adapter) is the convergence point**: once `doSpawn` calls `provider.create(contract)`, secret injection lives in the contract builder, reducing future contention. Sequence the adapter *after* the secret-scope work so both plans target the adapter, not raw Modal.
- Migrations claim numbers in `.sisyphus/notepads/migration-registry.md`.

### Dependency Matrix
| Phase | Blocks | Blocked By |
|---|---|---|
| P0 Coordination + contention plan | P1 | none |
| P1 AgentRunContract + builder | P2 | P0 (+ active spawn work landed) |
| P2 SandboxProvider + ModalProvider | P3,P4,P6,P8 | P1 |
| P3 Snapshot capture + id fix + status enum | P4,P5 | P2 |
| P4 Restore-to-resume | P5 | P3 |
| P5 Retention/GC | — | P3,P4 |
| P6 Lifecycle + heartbeat + cleanup revoke | P7 | P2 |
| P7 Command sequencing + run_command/open_pr | — | P6 (+ approvals model for approve/reject) |
| P8 Second provider stub + signed/fetched contract | — | P1,P2 |

## TODOs
> Implementation + Test = ONE task. Each task: What / Must NOT / Agent Profile / Parallelization / References / Acceptance / QA / Commit.

- [ ] 0. Coordination + `session-do.ts` Contention Plan

  **What to do**: Record the spawn/lifecycle contention between this plan, `multi-tenant-backend-confidence-plan` (T3), and `secrets-and-environments-scoping-plan` (Phase 4) in `.sisyphus/notepads/session-do-contention.md`. Define the merge order (active multi-tenant T3 → secrets P4 → this plan P1+), claim migration numbers, and define the `doSpawn` target shape both other plans should converge on (a `provider.create(contract, opts)` call) so they don't re-diverge. No code changes.
  **Must NOT do**: Do not edit `session-do.ts`. Do not start P1 until the gate order is agreed.

  **Recommended Agent Profile**: Category `deep` — cross-plan sequencing. Skills: none.

  **Parallelization**: Can Parallel: YES | Phase 0 | Blocks: P1 | Blocked By: none

  **References**: `.sisyphus/boulder.json`, `.sisyphus/plans/multi-tenant-backend-confidence-plan.md`, `.sisyphus/plans/secrets-and-environments-scoping-plan.md`, `docs/design/sandboxes-and-snapshots/README.md §6`.

  **Acceptance Criteria**:
  - [ ] Contention note exists with merge order + claimed migration numbers + the agreed `doSpawn` convergence shape.
  - [ ] Evidence: `.sisyphus/evidence/sandboxes-0-coordination.md`.

  **Commit**: YES | `docs(plan): sandbox/session-do contention + merge order` | Files: notepad, evidence

- [ ] 1. AgentRunContract Type + Builder

  **What to do**: Add `src/lib/run-contract.ts` with the `AgentRunContract` interface (`target-architecture.md §1`), including a first-class `runId` generated at spawn and persisted on `sandbox_state`/`session`. Add a `buildRunContract(session, env, runtime)` that produces the contract from current state. Replace the ad-hoc `createConfig` object (`session-do.ts:1511-1524`) with the contract + a `CreateOpts` for the non-contract runtime bits (auth token, clone token, user_env_vars, timeout, code_server, settings). Keep the Modal call working by mapping contract→existing payload **inline for now** (the adapter extraction is P2).
  **Must NOT do**: Do not put secret values in the contract. Do not change the Modal wire payload yet (just source it from the contract). Do not start before P0 gate.

  **Recommended Agent Profile**: Category `unspecified-high`. Skills: `vitest`.

  **Parallelization**: Can Parallel: NO | Phase 1 | Blocks: P2 | Blocked By: P0

  **References**: `src/do/session-do.ts:1440-1545`, `docs/design/background-agent-platform/12-data-models/run-contracts.md`, `templates/agent-run-contract.example.json`, `docs/design/sandboxes-and-snapshots/target-architecture.md §1`.

  **Acceptance Criteria**:
  - [ ] `AgentRunContract` built from session state; `runId` generated + persisted.
  - [ ] Modal create payload is derived from the contract; existing spawn tests pass unchanged.
  - [ ] No secret values present in the contract object (test asserts).
  - [ ] Evidence: `.sisyphus/evidence/sandboxes-1-contract.txt`.

  **QA Scenarios**:
  ```
  Scenario: Contract → Modal payload parity
    Tool: Vitest — build contract, derive payload, assert equals prior createConfig fields; runId present.
    Evidence: .sisyphus/evidence/sandboxes-1-contract.txt
  ```

  **Commit**: YES | `feat(runtime): AgentRunContract replaces ad-hoc spawn config` | Files: `src/lib/run-contract.ts`, `src/do/session-do.ts`, tests

- [ ] 2. SandboxProvider Interface + ModalProvider Adapter

  **What to do**: Add `src/lib/sandbox/provider.ts` (interface + `SandboxHandle`/`SnapshotRef`/`SnapshotReason`/`CreateOpts` per `target-architecture.md §2`). Add `src/lib/sandbox/modal-provider.ts` that absorbs ALL Modal-specific code from the DO: snake_case mapping, `generateModalToken`, `modalCorrelationHeaders`, `modalEndpointUrl`, and the calls `create→api_create_sandbox`, `restore→api_restore_sandbox`, `snapshot→api_snapshot_sandbox`, `stop/destroy→api_stop_sandbox`, `getStatus`. Add `src/lib/sandbox/registry.ts` (`selectProvider` from `env.SANDBOX_PROVIDER`, default `modal`). Refactor `doSpawn`/`stopSandbox` to call the interface. The DO must contain zero Modal vocabulary afterward.
  **Must NOT do**: Do not change Modal's Python side. Do not implement snapshot capture wiring yet (P3) beyond exposing `provider.snapshot`. Do not start before P1 + the contended-spawn gate.

  **Recommended Agent Profile**: Category `ultrabrain` — high-risk DO refactor. Skills: `vitest`, `security-review`.

  **Parallelization**: Can Parallel: NO | Phase 2 | Blocks: P3,P4,P6,P8 | Blocked By: P1

  **References**: `src/do/session-do.ts:1641-1677,1886-1913`, `src/lib/modal.ts`, `docs/design/background-agent-platform/05-sandboxes-and-agent-controller/{provider-adapters,agent-controller}.md`, `docs/design/sandboxes-and-snapshots/target-architecture.md §2`.

  **Acceptance Criteria**:
  - [ ] `doSpawn`/`stopSandbox` call `SandboxProvider`; spawn + stop still work end-to-end (mocked Modal).
  - [ ] Grep proof: no `api_create_sandbox`/`modalEndpointUrl`/snake_case Modal payload outside `modal-provider.ts`.
  - [ ] A fake provider injected in tests drives the DO with no Modal dependency.
  - [ ] `env.SANDBOX_PROVIDER` selects the adapter; default `modal`.
  - [ ] Evidence: `.sisyphus/evidence/sandboxes-2-adapter.txt`.

  **QA Scenarios**:
  ```
  Scenario: Adapter isolation
    Tool: Bash+Vitest — grep DO for Modal vocab (expect none outside adapter); run spawn test with a fake provider.
  Scenario: Stop routes through provider
    Tool: Vitest — stopSandbox calls provider.stop with the handle.
    Evidence: .sisyphus/evidence/sandboxes-2-adapter.txt
  ```

  **Commit**: YES | `feat(sandbox): SandboxProvider interface + Modal adapter` | Files: `src/lib/sandbox/*`, `src/do/session-do.ts`, tests

- [ ] 3. Snapshot Capture Wiring + Id Semantics + Status Enum

  **What to do**: Wire the DO to call `provider.snapshot(handle, reason)` on the configured triggers (decision #1: inactivity + pre_timeout + execution_complete), replacing the current WS `{type:"snapshot"}`-only path (`session-do.ts:661-673`). Store the returned `SnapshotRef` (fs image id, runId, reason, takenAt). Rename columns to remove the collision: `snapshot_id`→`opencode_session_id`, and store the Modal fs image in `fs_snapshot_image_id` (distinct from the cron's `repo_image_id`); update the `snapshot_ready` handler (`:526-531`) accordingly. Add `snapshotting` + new states to the `SandboxState` union (`:45`). Migration for any renamed/added columns (claimed number).
  **Must NOT do**: Do not break the repo-image-build cron's `repo_image_id` usage. Do not implement restore yet (P4). Do not delete old snapshots yet (P5).

  **Recommended Agent Profile**: Category `unspecified-high`. Skills: `vitest`, `database-migrations`.

  **Parallelization**: Can Parallel: NO | Phase 3 | Blocks: P4,P5 | Blocked By: P2

  **References**: `src/do/session-do.ts:161-166,526-531,661-673`, `packages/modal-infra/src/sandbox/manager.py:515`, `packages/modal-infra/src/web_api.py:305`, `src/cron/repo-image-build.ts:266`, `docs/design/sandboxes-and-snapshots/target-architecture.md §3`.

  **Acceptance Criteria**:
  - [ ] Each trigger calls `provider.snapshot` and persists a `SnapshotRef` with the Modal fs image id.
  - [ ] `opencode_session_id` and `fs_snapshot_image_id` are stored distinctly; cron `repo_image_id` untouched.
  - [ ] `snapshotting` + new states present in the status union; migration applies clean.
  - [ ] Evidence: `.sisyphus/evidence/sandboxes-3-capture.txt`.

  **QA Scenarios**:
  ```
  Scenario: Capture on execution_complete
    Tool: Vitest — drive execution_complete → assert provider.snapshot called, SnapshotRef stored with reason.
  Scenario: Id disambiguation
    Tool: Vitest — snapshot_ready stores opencode_session_id; fs image stored separately.
    Evidence: .sisyphus/evidence/sandboxes-3-capture.txt
  ```

  **Commit**: YES | `feat(snapshot): wire filesystem snapshot capture + fix id semantics` | Files: `src/do/session-do.ts`, migration, `src/lib/sandbox/*`, tests

- [ ] 4. Restore-to-Resume

  **What to do**: Make `doSpawn` restore-or-create (`target-architecture.md §4`): if a valid, same-provider, non-expired `SnapshotRef` exists, call `provider.restore(contract, ref, opts)` (Modal sets `RESTORED_FROM_SNAPSHOT=true`, skips clone); otherwise cold `provider.create`. On restore failure or unhealthy result, fall back to cold create. Restore MUST re-fetch current secrets (do not trust snapshot-baked env) — coordinate with the multi-tenant plan's restore re-fetch so both target the adapter.
  **Must NOT do**: Do not resume across providers (cold create instead). Do not skip the secret re-fetch.

  **Recommended Agent Profile**: Category `ultrabrain`. Skills: `vitest`, `security-review`.

  **Parallelization**: Can Parallel: NO | Phase 4 | Blocks: P5 | Blocked By: P3

  **References**: `packages/modal-infra/src/sandbox/manager.py:590-660`, `packages/modal-infra/src/web_api.py:404-524`, `docs/design/sandboxes-and-snapshots/target-architecture.md §4`.

  **Acceptance Criteria**:
  - [ ] Valid snapshot → `provider.restore` called; clone skipped; session resumes with workspace state.
  - [ ] No/expired/cross-provider snapshot → cold create.
  - [ ] Restore failure → falls back to cold create (logged).
  - [ ] Restore re-fetches current secrets (asserted).
  - [ ] Evidence: `.sisyphus/evidence/sandboxes-4-restore.txt`.

  **QA Scenarios**:
  ```
  Scenario: Resume from snapshot
    Tool: Vitest — stored SnapshotRef → spawn → assert api_restore path, RESTORED_FROM_SNAPSHOT, no clone.
  Scenario: Fallback on restore failure
    Tool: Vitest — restore throws → assert cold create executed; session still spawns.
    Evidence: .sisyphus/evidence/sandboxes-4-restore.txt
  ```

  **Commit**: YES | `feat(snapshot): restore-to-resume with cold-create fallback` | Files: `src/do/session-do.ts`, `src/lib/sandbox/*`, tests

- [ ] 5. Snapshot Retention / GC

  **What to do**: Add `src/lib/sandbox/retention.ts` + a `SnapshotRef` ledger. Enforce decision #3 (keep last 1 + 7-day TTL + delete-on-archive). Delete superseded snapshots inline on capture; delete all on session archive/stop; add a periodic cron sweep of expired refs → `api_delete_image`. Deletion failures retry, never block the run.
  **Must NOT do**: Do not delete the cron's repo images. Do not block spawn/capture on deletion failure.

  **Recommended Agent Profile**: Category `unspecified-high`. Skills: `vitest`, `database-migrations`.

  **Parallelization**: Can Parallel: YES (own module + cron) | Phase 5 | Blocks: — | Blocked By: P3,P4

  **References**: `packages/modal-infra/src/web_api.py` (`api_delete_image`), `src/cron/repo-image-build.ts` (cron pattern), `docs/design/sandboxes-and-snapshots/target-architecture.md §5`.

  **Acceptance Criteria**:
  - [ ] Capturing a new snapshot deletes the superseded one.
  - [ ] Archiving a session deletes its snapshots.
  - [ ] Expired snapshots swept by cron; deletion failure retried, run unaffected.
  - [ ] Evidence: `.sisyphus/evidence/sandboxes-5-retention.txt`.

  **QA Scenarios**:
  ```
  Scenario: Supersede + archive GC
    Tool: Vitest — capture twice → first deleted; archive → remaining deleted via api_delete_image.
    Evidence: .sisyphus/evidence/sandboxes-5-retention.txt
  ```

  **Commit**: YES | `feat(snapshot): retention policy + GC` | Files: `src/lib/sandbox/retention.ts`, cron, migration, tests

- [ ] 6. Lifecycle State Machine + Heartbeat + Cleanup Revocation

  **What to do**: Expand the `SandboxState` lifecycle toward the pack set (`target-architecture.md §6`) with a compat shim for persisted values. Formalize the heartbeat-loss protocol (degrade → reconnect window → `provider.getStatus` → cancel → cleanup) on the existing alarm watchdog. Make terminal cleanup **revoke** the sandbox auth token immediately (not next-spawn rotation) and revoke/forget the GitHub installation token where possible; apply the retention policy; transition `cleanup_pending → destroyed`.
  **Must NOT do**: Do not remove the existing watchdog/alarm machinery. Do not couple cleanup to a specific provider (go through the interface).

  **Recommended Agent Profile**: Category `ultrabrain`. Skills: `vitest`, `security-review`.

  **Parallelization**: Can Parallel: NO | Phase 6 | Blocks: P7 | Blocked By: P2

  **References**: `src/do/session-do.ts:43-51,1886-1913` + watchdog/alarm code, `src/lib/github-token-resolver.ts`, `docs/design/background-agent-platform/05-sandboxes-and-agent-controller/sandbox-lifecycle.md`, `docs/design/sandboxes-and-snapshots/target-architecture.md §6`.

  **Acceptance Criteria**:
  - [ ] Lifecycle includes terminal `destroyed`; transitions are explicit; persisted-value shim works.
  - [ ] Heartbeat loss runs degrade→reconnect→getStatus→cancel→cleanup.
  - [ ] Terminal cleanup revokes the auth token (+ GitHub token where possible).
  - [ ] Evidence: `.sisyphus/evidence/sandboxes-6-lifecycle.txt`.

  **QA Scenarios**:
  ```
  Scenario: Heartbeat-loss cancel + revoke
    Tool: Vitest — simulate lost heartbeat past window → assert cancel + token revoked + destroyed.
    Evidence: .sisyphus/evidence/sandboxes-6-lifecycle.txt
  ```

  **Commit**: YES | `feat(sandbox): lifecycle states + heartbeat protocol + cleanup revoke` | Files: `src/do/session-do.ts`, `src/lib/sandbox/*`, tests

- [ ] 7. Command Channel Sequencing + run_command/open_pr

  **What to do**: Add a monotonic per-run sequence number + idempotency key to the command/event path (replacing reliance on the `eventType:messageId` dedup key, `session-do.ts:~461-476`). Add `run_command` and an explicit `open_pr` command to the bridge (`packages/sandbox-runtime/.../bridge.py`) and the DO command sender. `approve/reject/request_changes` are stubbed pending the approvals data model (separate work) — wire the transport, gate the handlers.
  **Must NOT do**: Do not change the outbound-connect WS topology. Do not implement the approvals data model here.

  **Recommended Agent Profile**: Category `unspecified-high`. Skills: `vitest`, `python-testing`.

  **Parallelization**: Can Parallel: YES (after P6) | Phase 7 | Blocks: — | Blocked By: P6 (+ approvals model for approve/reject)

  **References**: `src/do/session-do.ts` ack logic, `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bridge.py`, `docs/design/background-agent-platform/05-sandboxes-and-agent-controller/command-channel.md`.

  **Acceptance Criteria**:
  - [ ] Commands/events carry monotonic sequence numbers + idempotency keys; ordering + exactly-once asserted.
  - [ ] `run_command` and explicit `open_pr` round-trip through the bridge.
  - [ ] `approve/reject/request_changes` transport wired, handlers gated/stubbed.
  - [ ] Evidence: `.sisyphus/evidence/sandboxes-7-commands.txt`.

  **Commit**: YES | `feat(channel): sequence numbers + run_command/open_pr` | Files: `src/do/session-do.ts`, `packages/sandbox-runtime/...`, tests

- [ ] 8. Second Provider Stub + Signed/Fetched Contract

  **What to do**: Add a second `SandboxProvider` implementation (Docker or Daytona) — at minimum a compiling stub that satisfies the interface and passes the fake-provider test matrix — to prove the seam. Implement contract-by-reference: the sandbox receives `{ runId, contractFetchUrl, runToken }`; add an internal, HMAC-signed control-plane endpoint that returns the full `AgentRunContract`; update `sandbox-runtime` to fetch it. (Run token coordinates with the architecture-review run-token slice.)
  **Must NOT do**: Do not ship a half-real second provider that can be selected in production by default. Do not block on the full run-token/gateway work — define the seam.

  **Recommended Agent Profile**: Category `deep`. Skills: `security-review`, `vitest`.

  **Parallelization**: Can Parallel: YES | Phase 8 | Blocks: — | Blocked By: P1,P2

  **References**: `docs/design/background-agent-platform/05-sandboxes-and-agent-controller/provider-adapters.md` ("provider-independent start"), `docs/design/agent-architecture-review/recommended-next-slices.md` (run token), `docs/design/sandboxes-and-snapshots/target-architecture.md §1,§2`.

  **Acceptance Criteria**:
  - [ ] A second adapter compiles + passes the provider test matrix.
  - [ ] Sandbox can fetch a signed contract by reference from an internal endpoint.
  - [ ] Default provider remains `modal`; second provider opt-in only.
  - [ ] Evidence: `.sisyphus/evidence/sandboxes-8-second-provider.txt`.

  **Commit**: YES | `feat(sandbox): second provider stub + signed contract fetch` | Files: `src/lib/sandbox/*`, internal endpoint, `packages/sandbox-runtime/...`, tests

## Decisions to Resolve (recommended defaults in design README §7)
1. Snapshot triggers — inactivity + pre_timeout + execution_complete.
2. Restore default — restore-first with cold-create fallback.
3. Retention — last-1 + 7-day TTL + delete-on-archive.
4. Contract delivery — inline (P1) → signed reference (P8).
5. Provider selection — env default + per-run override.
6. Resume snapshot type — Modal filesystem image (OpenCode session id kept as separate metadata).
