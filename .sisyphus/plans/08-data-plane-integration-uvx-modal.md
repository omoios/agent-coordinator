# agent-coordinator — Playbook 8 Data Plane Integration (phased, ultra-parallel)

## TL;DR

> **Quick Summary**: Execute Playbook 8 in hard-gated phases (0, 8.1, 8.2, 8.3, 8.4, 8.5), maximizing parallel work **inside** each phase while preserving one-sub-playbook-per-branch discipline.
>
> **Deliverables**:
> - Verified prerequisite baseline + Phase 0 unblock using `uvx --from modal modal`
> - Modal infra vendored/deployed with validated API contract
> - Sandbox runtime vendored and booting (supervisor + OpenCode + bridge)
> - SessionDO fully integrated with sandbox lifecycle, event processing, queue, and watchdogs
> - Per-tenant secrets + GitHub App/OAuth split + MCP server session injection
> - Snapshot/restore and three-tier image lookup with retention and fallback behavior
>
> **Estimated Effort**: Large (2-3 weeks, compressed via parallel waves)
> **Parallel Execution**: YES — 6 implementation waves + final verification wave
> **Critical Path**: T1 → T5 → T9 → T13 → T18 → T22 → F1-F4 → user okay

---

## Context

### Original Request
Convert Playbook 8 into a step-by-step phased execution plan that can run as fast as possible, with explicit prerequisites, ultra-parallel structure, and review gates.

### Interview Summary
**Key Decisions**:
- Modal CLI operations will use: `uvx --from modal modal ...`
- Automated test strategy: **tests-after** (not strict TDD)
- Execution boundary: **one sub-playbook per branch** with hard stop-and-review gates

**Updated Feedback (validated in repo/session)**:
- `src/do/session-do.ts` exists and DO binding exists in `wrangler.jsonc`
- `docs/references/01..05` all present
- Reference repo files for modal-infra + sandbox-runtime are present in `~/Code/background-agents-reference/`
- `src/lib/auth.ts` + `src/lib/secret-repo.ts` exist
- `modal` global CLI missing, but `uvx` path is valid:
  - `uvx --from modal modal --version` → modal client 1.4.2
  - `uvx --from modal modal token info` → authenticated workspace present
- Test infra exists (Vitest + Cloudflare pool); coverage and CI workflow are currently missing

### Metis Review (folded into plan)
- Added mandatory preflight for Modal secrets and DO→Modal reachability
- Added explicit no-scope-creep locks for v1
- Added orphan-sandbox cleanup checks at every phase gate
- Added bridge auth mismatch tests and configurable connecting-timeout checks

---

## Work Objectives

### Core Objective
Deliver a production-shaped v1 multi-tenant data plane integration by porting reference architecture seams into this codebase with strict protocol fidelity and phase-gated validation.

### Concrete Deliverables
- `.sisyphus/evidence/playbook-08/phase-0..phase-8.5/` evidence packs with command outputs
- `packages/modal-infra/` vendored and deployed via uvx Modal CLI
- `packages/sandbox-runtime/` vendored and boot-verified
- SessionDO integration modules for lifecycle, event processor, queue, and watchdog behavior
- Secrets/GitHub/MCP integration path verified end-to-end
- Snapshot/restore/image tiering flow validated with timing evidence

### Definition of Done
- [ ] All phase gates pass with evidence files and explicit go/no-go review
- [ ] End-to-end flow works: prompt → sandbox bridge → streamed events → completion/ack
- [ ] Cross-org isolation preserved
- [ ] No orphaned sandboxes after gate validation
- [ ] `npm test` and `npx tsc --noEmit` pass after each phase branch integration

### Must Have
- Preserve bridge protocol message/ack shape
- Preserve DO routing key `${organizationId}:${sessionId}`
- Use `uvx --from modal modal` for all Modal CLI operations
- Persist-before-broadcast event ordering

### Must NOT Have (Guardrails)
- No protocol redesign, no provider swap, no warm-pool expansion in this run
- No secrets in logs, code, or plaintext API responses
- No phase bundling across branches
- No human-only verification criteria

---

## Verification Strategy (MANDATORY)

> **ZERO HUMAN INTERVENTION** — all checks are executable by agent commands/tools.

### Test Decision
- **Infrastructure exists**: YES
- **Automated tests**: Tests-after
- **Framework**: Vitest (Cloudflare pool)
- **Primary commands**:
  - `npm test`
  - `npx tsc --noEmit`
  - `uvx --from modal modal ...`

### QA Policy
Every task includes agent-run QA scenarios (happy path + failure path) with saved evidence under:
`.sisyphus/evidence/playbook-08/task-{N}-{scenario-slug}.{ext}`

---

## Execution Strategy

### Parallel Execution Waves

```
Wave 1 (Phase 0: prerequisites + fast-lane setup)
├── T1: Baseline prerequisite verification pack
├── T2: uvx Modal CLI command standardization
├── T3: Modal secret/state readiness validation
└── T4: Phase gate + evidence scaffolding

Wave 2 (Sub-playbook 8.1: Modal infrastructure)
├── T5: Vendor modal-infra package + deviations ledger
├── T6: Modal secrets/env contract wiring
├── T7: Deploy placeholder modal app via uvx
└── T8: API surface contract tests + provider smoke

Wave 3 (Sub-playbook 8.2: sandbox runtime vendoring)
├── T9: Vendor sandbox-runtime package rename pass
├── T10: Modal image runtime + OpenCode wiring
├── T11: Runtime boot log verification
└── T12: Bridge protocol conformance + graceful-failure tests

Wave 4 (Sub-playbook 8.3: control plane integration)
├── T13: SessionDO schema expansion (7-table target)
├── T14: Dual WS auth paths (client/sandbox)
├── T15: Sandbox lifecycle coordinator integration
├── T16: Event processor + ACK criticals
└── T17: FIFO queue + watchdog + E2E streaming checks

Wave 5 (Sub-playbook 8.4: secrets, GitHub, MCP)
├── T18: Tenant secret injection with safe merge order
├── T19: GitHub App clone token resolver + TTL cache
├── T20: User OAuth PR attribution path
└── T21: Session MCP config flow + command safety checks

Wave 6 (Sub-playbook 8.5: snapshot/restore/image pipeline)
├── T22: Inactivity snapshot trigger path
├── T23: Restore-from-snapshot fast-resume path
└── T24: Repo-image cron + three-tier lookup + retention fallback

Wave FINAL (post-implementation parallel review)
├── F1: Plan compliance audit (oracle)
├── F2: Code quality + build/test review
├── F3: Real QA replay against all scenarios
└── F4: Scope fidelity + contamination check
-> Consolidate results -> explicit user okay
```

### Dependency Matrix (FULL)

| Task | Blocked By | Blocks | Wave |
|---|---|---|---|
| T1 | None | T5 | 1 |
| T2 | None | T5,T7 | 1 |
| T3 | None | T6,T7,T8 | 1 |
| T4 | None | T8,T11,T17,T24 | 1 |
| T5 | T1,T2 | T9 | 2 |
| T6 | T3 | T8,T10,T18 | 2 |
| T7 | T2,T3 | T8,T11 | 2 |
| T8 | T3,T4,T6,T7 | T13 | 2 |
| T9 | T5 | T10,T11 | 3 |
| T10 | T6,T9 | T11,T12 | 3 |
| T11 | T4,T7,T9,T10 | T12,T13 | 3 |
| T12 | T10,T11 | T14,T16 | 3 |
| T13 | T8,T11 | T14,T15,T16 | 4 |
| T14 | T12,T13 | T17 | 4 |
| T15 | T13 | T17,T22 | 4 |
| T16 | T12,T13 | T17,T22 | 4 |
| T17 | T4,T14,T15,T16 | T18,T19,T20,T21 | 4 |
| T18 | T6,T17 | T22 | 5 |
| T19 | T17 | T20,T24 | 5 |
| T20 | T17,T19 | T24 | 5 |
| T21 | T17 | T24 | 5 |
| T22 | T15,T16,T18 | T23,T24 | 6 |
| T23 | T22 | T24 | 6 |
| T24 | T4,T19,T20,T21,T22,T23 | F1,F2,F3,F4 | 6 |
| F1 | T24 | user-okay | FINAL |
| F2 | T24 | user-okay | FINAL |
| F3 | T24 | user-okay | FINAL |
| F4 | T24 | user-okay | FINAL |

### Agent Dispatch Summary

- **Wave 1**: T1/T3/T4 → `quick`, T2 → `quick`
- **Wave 2**: T5/T6/T7 → `quick`, T8 → `unspecified-high`
- **Wave 3**: T9/T10 → `quick`, T11/T12 → `unspecified-high`
- **Wave 4**: T13/T14/T16 → `deep`, T15/T17 → `unspecified-high`
- **Wave 5**: T18/T19/T20 → `unspecified-high`, T21 → `deep`
- **Wave 6**: T22/T23 → `deep`, T24 → `unspecified-high`
- **FINAL**: F1 `oracle`, F2 `unspecified-high`, F3 `unspecified-high`, F4 `deep`

---

## TODOs

- [x] 1. Build prerequisite verification pack (Phase 0)

  **What to do**:
  - Create a reproducible Phase 0 command list and runbook covering SessionDO presence, reference docs, reference repo paths, and current test/typecheck baseline.
  - Store outputs in `.sisyphus/evidence/playbook-08/phase-0/`.

  **Must NOT do**:
  - Must not modify application code in this task.

  **Recommended Agent Profile**:
  - **Category**: `quick`
    - Reason: validation-only task with deterministic checks.
  - **Skills**: [`verification-loop`]
    - `verification-loop`: enforces rigorous checkpoint evidence.
  - **Skills Evaluated but Omitted**:
    - `playwright-best-practices`: no browser interactions needed.

  **Parallelization**:
  - **Can Run In Parallel**: YES
  - **Parallel Group**: Wave 1 (with T2, T3, T4)
  - **Blocks**: T5
  - **Blocked By**: None

  **References**:
  - `src/do/session-do.ts` - verifies SessionDO baseline exists before integration expansion.
  - `wrangler.jsonc` - confirms durable object binding state.
  - `docs/references/01-session-durable-object.md` ... `05-prompt-event-flow.md` - canonical architecture expectations.
  - `test/route.test.ts`, `test/routes-do.test.ts`, `test/session-do.test.ts` - baseline regression scope.

  **Acceptance Criteria**:
  - [ ] Evidence file includes outputs for all prerequisite checks.
  - [ ] `npx tsc --noEmit` passes.
  - [ ] `npm test` passes on baseline branch.

  **QA Scenarios (MANDATORY):**

  ```
  Scenario: Baseline verification success
    Tool: Bash
    Preconditions: Repository root available
    Steps:
      1. Run prerequisite command batch (tsc, tests, file existence checks)
      2. Save outputs to .sisyphus/evidence/playbook-08/phase-0/prereq-check.txt
      3. Assert all commands exit 0
    Expected Result: Complete prerequisite evidence file with all checks passing
    Failure Indicators: Missing evidence file, non-zero exit, missing required file
    Evidence: .sisyphus/evidence/playbook-08/task-1-prereq-success.txt

  Scenario: Missing prerequisite detection
    Tool: Bash
    Preconditions: Intentionally run one invalid path check
    Steps:
      1. Run a check against a non-existent reference path
      2. Assert command fails and is recorded in report as blocker
    Expected Result: Blocker is surfaced explicitly as FAIL condition
    Evidence: .sisyphus/evidence/playbook-08/task-1-prereq-failure.txt
  ```

  **Evidence to Capture:**
  - [ ] Prereq check transcript
  - [ ] Baseline typecheck/test output

  **Commit**: YES
  - Message: `chore(playbook-8-0): add prerequisite verification evidence pack`
  - Files: `.sisyphus/evidence/playbook-08/phase-0/*`, plan updates only
  - Pre-commit: `npx tsc --noEmit && npm test`

- [x] 2. Standardize Modal CLI via uvx

  **What to do**:
  - Define and enforce command convention: `uvx --from modal modal <subcommand>`.
  - Add Phase 0 proof commands (`--version`, `token info`) to runbook and evidence.

  **Must NOT do**:
  - Must not rely on globally installed `modal` binary.

  **Recommended Agent Profile**:
  - **Category**: `quick`
    - Reason: command-path normalization with low complexity.
  - **Skills**: [`verification-loop`]
    - `verification-loop`: ensures command reproducibility.
  - **Skills Evaluated but Omitted**:
    - `uv-package-manager`: not required beyond uvx invocation.

  **Parallelization**:
  - **Can Run In Parallel**: YES
  - **Parallel Group**: Wave 1 (with T1, T3, T4)
  - **Blocks**: T5, T7
  - **Blocked By**: None

  **References**:
  - `docs/references/02-data-plane-spawn.md` - Modal API lifecycle assumptions.
  - `packages/modal-infra/` (target) - deployment entrypoint will use this convention.

  **Acceptance Criteria**:
  - [ ] `uvx --version` passes.
  - [ ] `uvx --from modal modal --version` passes.
  - [ ] `uvx --from modal modal token info` returns active token metadata.

  **QA Scenarios (MANDATORY):**

  ```
  Scenario: uvx modal command path works
    Tool: Bash
    Preconditions: uvx installed
    Steps:
      1. Run uvx --from modal modal --version
      2. Run uvx --from modal modal token info
      3. Assert both exit 0 and produce expected fields
    Expected Result: Stable modal command path without global modal binary
    Failure Indicators: command not found, token command errors
    Evidence: .sisyphus/evidence/playbook-08/task-2-uvx-modal.txt

  Scenario: Global modal fallback rejected
    Tool: Bash
    Preconditions: None
    Steps:
      1. Run modal --version directly
      2. Assert failure is recorded and runbook points to uvx path
    Expected Result: Plan documents uvx as required path
    Evidence: .sisyphus/evidence/playbook-08/task-2-global-modal-fail.txt
  ```

  **Evidence to Capture:**
  - [ ] uvx/modal command outputs
  - [ ] documented command standard in evidence/readme

  **Commit**: YES
  - Message: `chore(playbook-8-0): standardize modal commands via uvx`
  - Files: `.sisyphus/evidence/playbook-08/phase-0/*`
  - Pre-commit: `npx tsc --noEmit && npm test`

- [x] 3. Validate Modal secret and workspace readiness

  **What to do**:
  - Verify required Modal secret names exist for v1: internal API auth, GitHub app auth, provider key bundle.
  - Record workspace/org context and readiness status in evidence.

  **Must NOT do**:
  - Must not print secret values in logs or evidence.

  **Recommended Agent Profile**:
  - **Category**: `quick`
    - Reason: checklist validation and safety checks.
  - **Skills**: [`security-review`]
    - `security-review`: prevents secret leakage in operational logs.
  - **Skills Evaluated but Omitted**:
    - `database-migrations`: no schema changes in this task.

  **Parallelization**:
  - **Can Run In Parallel**: YES
  - **Parallel Group**: Wave 1 (with T1, T2, T4)
  - **Blocks**: T6, T7, T8
  - **Blocked By**: None

  **References**:
  - `docs/references/02-data-plane-spawn.md` - expected env injection and auth fields.
  - `src/lib/secret-repo.ts` - per-tenant key handling model (later 8.4 dependency).

  **Acceptance Criteria**:
  - [ ] `uvx --from modal modal secret list` output captured with required names present.
  - [ ] Missing secret handling path defined (hard fail gate).
  - [ ] No evidence file contains plaintext secret content.

  **QA Scenarios (MANDATORY):**

  ```
  Scenario: Required secret names present
    Tool: Bash
    Preconditions: Modal token available
    Steps:
      1. Run uvx --from modal modal secret list
      2. Assert required secret names are present in output
      3. Save redacted output to evidence
    Expected Result: Readiness marked PASS
    Failure Indicators: Any required secret name missing
    Evidence: .sisyphus/evidence/playbook-08/task-3-secret-readiness.txt

  Scenario: Secret redaction compliance
    Tool: Bash
    Preconditions: Evidence files generated
    Steps:
      1. Scan evidence files for known key-like patterns
      2. Assert no plaintext secret values appear
    Expected Result: No leaks detected
    Evidence: .sisyphus/evidence/playbook-08/task-3-secret-redaction.txt
  ```

  **Evidence to Capture:**
  - [ ] Modal secret-name readiness report
  - [ ] Redaction check report

  **Commit**: YES
  - Message: `chore(playbook-8-0): validate modal secret readiness`
  - Files: `.sisyphus/evidence/playbook-08/phase-0/*`
  - Pre-commit: `npx tsc --noEmit && npm test`

- [x] 4. Establish phase-gate evidence scaffold

  **What to do**:
  - Create evidence directory structure for each phase and gate decision templates (`PASS/FAIL/BLOCKED`).
  - Define gate contract checklist reused after every sub-playbook branch.

  **Must NOT do**:
  - Must not skip gate output after phase completion.

  **Recommended Agent Profile**:
  - **Category**: `writing`
    - Reason: documentation and execution-governance artifact.
  - **Skills**: [`verification-loop`]
    - `verification-loop`: checkpoint rigor and completion discipline.
  - **Skills Evaluated but Omitted**:
    - `architecture-diagrams`: not needed for this gate artifact.

  **Parallelization**:
  - **Can Run In Parallel**: YES
  - **Parallel Group**: Wave 1 (with T1, T2, T3)
  - **Blocks**: T8, T11, T17, T24
  - **Blocked By**: None

  **References**:
  - `.sisyphus/plans/07-follow-up-playbook-v3.md` - prior gate style and audit framing.
  - `docs/references/05-prompt-event-flow.md` - required sequence checkpoints for final integration gate.

  **Acceptance Criteria**:
  - [ ] Gate template exists for phases 0, 8.1, 8.2, 8.3, 8.4, 8.5.
  - [ ] Each template includes blocker list, pass criteria, rollback pointer.
  - [ ] Gate output path defined and used consistently.

  **QA Scenarios (MANDATORY):**

  ```
  Scenario: Gate templates are complete
    Tool: Bash
    Preconditions: Evidence scaffold created
    Steps:
      1. List phase gate template files
      2. Validate each contains PASS/FAIL/BLOCKED sections
      3. Validate rollback section exists
    Expected Result: Template validation PASS for all phases
    Failure Indicators: Missing phase template or missing required section
    Evidence: .sisyphus/evidence/playbook-08/task-4-gate-templates.txt

  Scenario: Gate output path consistency
    Tool: Bash
    Preconditions: Phase scaffold exists
    Steps:
      1. Verify all phase folders exist under .sisyphus/evidence/playbook-08/
      2. Assert naming matches phase ids exactly
    Expected Result: Path contract enforced
    Evidence: .sisyphus/evidence/playbook-08/task-4-gate-paths.txt
  ```

  **Evidence to Capture:**
  - [ ] Gate templates and path verification report

  **Commit**: YES
  - Message: `chore(playbook-8-0): add phase gate evidence scaffold`
  - Files: `.sisyphus/evidence/playbook-08/*`
  - Pre-commit: `npx tsc --noEmit && npm test`

- [x] 5. Vendor `packages/modal-infra` and initialize deviations ledger

  **What to do**:
  - Copy reference modal-infra package into repo and align project/package identifiers.
  - Initialize `packages/modal-infra/DEVIATIONS.md` with source commit + explicit adaptation notes.

  **Must NOT do**:
  - Do not introduce architectural rewrites during vendoring.

  **Recommended Agent Profile**:
  - **Category**: `quick` — deterministic porting task.
  - **Skills**: [`git-workflow`] — clean vendoring history and branch discipline.
  - **Skills Evaluated but Omitted**: `code-refactor-master` (no refactor scope).

  **Parallelization**:
  - **Can Run In Parallel**: NO
  - **Parallel Group**: Wave 2
  - **Blocks**: T9
  - **Blocked By**: T1, T2

  **References**:
  - `~/Code/background-agents-reference/packages/modal-infra/*` - canonical source package.
  - `docs/references/02-data-plane-spawn.md` - endpoint and spawn contract.

  **Acceptance Criteria**:
  - [ ] `packages/modal-infra/` exists with expected source files.
  - [ ] `DEVIATIONS.md` exists and records vendoring origin.

  **QA Scenarios (MANDATORY):**
  ```
  Scenario: Vendor package parity
    Tool: Bash
    Steps:
      1. List required files in packages/modal-infra/src
      2. Compare to reference file list
    Expected Result: Required files present and tracked
    Evidence: .sisyphus/evidence/playbook-08/task-5-vendor-parity.txt

  Scenario: Deviations ledger present
    Tool: Bash
    Steps:
      1. Read DEVIATIONS.md
      2. Assert source commit and rationale entries exist
    Expected Result: Ledger initialized with non-empty content
    Evidence: .sisyphus/evidence/playbook-08/task-5-deviations-ledger.txt
  ```

  **Commit**: YES
  - Message: `feat(playbook-8-1): vendor modal infra package`

- [ ] 6. Wire Modal secret/env contract for control plane + infra

  **What to do**:
  - Define and align required env variables across Worker and Modal infra.
  - Ensure shared internal auth secret contract is documented and enforced.

  **Must NOT do**:
  - Do not expose secret values in code, logs, or committed files.

  **Recommended Agent Profile**:
  - **Category**: `unspecified-high` — cross-system configuration dependency.
  - **Skills**: [`security-review`] — secret-handling guardrails.
  - **Skills Evaluated but Omitted**: `database-migrations` (no DB migration required here).

  **Parallelization**:
  - **Can Run In Parallel**: YES
  - **Parallel Group**: Wave 2
  - **Blocks**: T8, T10, T18
  - **Blocked By**: T3

  **References**:
  - `src/env.ts` and `worker-configuration.d.ts` - Worker env typing and bindings.
  - `docs/references/02-data-plane-spawn.md` - expected control-plane to data-plane auth headers.

  **Acceptance Criteria**:
  - [ ] Env contract includes Modal URL + internal secret bindings.
  - [ ] Secret values are only set via secrets tooling, not source files.

  **QA Scenarios (MANDATORY):**
  ```
  Scenario: Env contract completeness
    Tool: Bash
    Steps:
      1. Validate required variable names appear in env typing/config docs
      2. Validate no placeholder gaps remain
    Expected Result: Complete contract with no missing required names
    Evidence: .sisyphus/evidence/playbook-08/task-6-env-contract.txt

  Scenario: Secret leakage scan
    Tool: Bash
    Steps:
      1. Scan changed files for token/key-like literals
      2. Assert zero matches for plaintext secrets
    Expected Result: No plaintext secrets found
    Evidence: .sisyphus/evidence/playbook-08/task-6-secret-scan.txt
  ```

  **Commit**: YES
  - Message: `chore(playbook-8-1): align modal env and auth secret contract`

- [ ] 7. Deploy placeholder Modal app via uvx

  **What to do**:
  - Deploy modal-infra with placeholder runtime image path (pre-8.2) to validate API surface.
  - Capture deployment endpoint URLs and version metadata.

  **Must NOT do**:
  - Do not block on full runtime boot in this phase.

  **Recommended Agent Profile**:
  - **Category**: `quick` — deploy/verify loop.
  - **Skills**: [`verification-loop`] — deployment checkpoint quality.
  - **Skills Evaluated but Omitted**: `oh-my-openagent` (not required for one deploy action).

  **Parallelization**:
  - **Can Run In Parallel**: YES
  - **Parallel Group**: Wave 2
  - **Blocks**: T8, T11
  - **Blocked By**: T2, T3

  **References**:
  - `packages/modal-infra/deploy.py` - deploy entrypoint.
  - `docs/references/02-data-plane-spawn.md` - expected API endpoints.

  **Acceptance Criteria**:
  - [ ] `uvx --from modal modal deploy ...` succeeds.
  - [ ] Modal app endpoint URLs are captured in evidence.

  **QA Scenarios (MANDATORY):**
  ```
  Scenario: Placeholder deployment success
    Tool: Bash
    Steps:
      1. Run uvx modal deploy command
      2. Capture output and endpoint URL
      3. Assert exit code 0
    Expected Result: Deploy completed with reachable endpoint
    Evidence: .sisyphus/evidence/playbook-08/task-7-modal-deploy.txt

  Scenario: Invalid auth deploy failure handling
    Tool: Bash
    Steps:
      1. Simulate deploy without valid token context
      2. Assert clear auth failure diagnostics
    Expected Result: Failure is explicit and actionable
    Evidence: .sisyphus/evidence/playbook-08/task-7-modal-deploy-auth-fail.txt
  ```

  **Commit**: YES
  - Message: `feat(playbook-8-1): deploy placeholder modal infra`

- [ ] 8. Validate Modal API surface and provider smoke contract

  **What to do**:
  - Exercise create-sandbox endpoint with well-formed payload and validate response shape.
  - Validate control-plane adapter smoke call path returns handle contract.

  **Must NOT do**:
  - Do not require runtime-complete behavior in 8.1 smoke.

  **Recommended Agent Profile**:
  - **Category**: `unspecified-high` — contract validation across services.
  - **Skills**: [`verification-loop`] — enforce schema checks and evidence capture.
  - **Skills Evaluated but Omitted**: `playwright-best-practices` (API-only validation).

  **Parallelization**:
  - **Can Run In Parallel**: NO
  - **Parallel Group**: Wave 2
  - **Blocks**: T13
  - **Blocked By**: T3, T4, T6, T7

  **References**:
  - `docs/references/02-data-plane-spawn.md` - response contract for create sandbox.
  - `src/do/session-do.ts` - future state transitions consuming this contract.

  **Acceptance Criteria**:
  - [ ] API returns 200 with sandbox handle fields (`sandbox_id`, provider id/state data).
  - [ ] Failure path returns explicit non-200 with actionable error shape.

  **QA Scenarios (MANDATORY):**
  ```
  Scenario: Create sandbox contract pass
    Tool: Bash (curl)
    Steps:
      1. POST valid payload to create-sandbox endpoint
      2. Assert 200 and expected JSON fields exist
    Expected Result: Contract-compliant response payload
    Evidence: .sisyphus/evidence/playbook-08/task-8-create-sandbox-pass.json

  Scenario: Invalid payload rejected
    Tool: Bash (curl)
    Steps:
      1. POST malformed payload (missing required field)
      2. Assert non-200 with error details
    Expected Result: Validation failure with explicit reason
    Evidence: .sisyphus/evidence/playbook-08/task-8-create-sandbox-fail.json
  ```

  **Commit**: YES
  - Message: `feat(playbook-8-1): validate modal api contract`

---

- [x] 9. Vendor sandbox runtime package and complete rename adaptation

  **What to do**:
  - Copy reference sandbox runtime package into `packages/sandbox-runtime/`.
  - Rename module/package identifiers to project naming and update imports consistently.

  **Must NOT do**:
  - Do not alter bridge protocol semantics while renaming.

  **Recommended Agent Profile**:
  - **Category**: `quick`
  - **Skills**: [`git-workflow`]
  - **Skills Evaluated but Omitted**: `code-refactor-master` (scope is vendor+rename only).

  **Parallelization**:
  - **Can Run In Parallel**: NO
  - **Parallel Group**: Wave 3
  - **Blocks**: T10, T11
  - **Blocked By**: T5

  **References**:
  - `~/Code/background-agents-reference/packages/sandbox-runtime/src/sandbox_runtime/*` - canonical runtime source.
  - `docs/references/03-supervisor-bootstrap.md` - expected runtime boot sequence.
  - `docs/references/04-bridge-communication.md` - protocol invariants to preserve.

  **Acceptance Criteria**:
  - [ ] Package compiles/imports under renamed namespace.
  - [ ] No unresolved `from sandbox_runtime` imports remain.

  **QA Scenarios (MANDATORY):**
  ```
  Scenario: Import namespace integrity
    Tool: Bash
    Steps:
      1. Run package import smoke command
      2. Search for old import namespace leftovers
    Expected Result: Imports succeed and no stale namespace references remain
    Evidence: .sisyphus/evidence/playbook-08/task-9-runtime-rename.txt

  Scenario: Old namespace regression check
    Tool: Bash
    Steps:
      1. Execute grep for old module name
      2. Assert zero matches in active source files
    Expected Result: No stale references
    Evidence: .sisyphus/evidence/playbook-08/task-9-runtime-old-namespace.txt
  ```

  **Commit**: YES
  - Message: `feat(playbook-8-2): vendor sandbox runtime package`

- [ ] 10. Wire runtime + OpenCode into Modal base image

  **What to do**:
  - Restore runtime inclusion in Modal image build and ensure OpenCode install steps match reference constraints.
  - Rebuild and redeploy infra image via uvx Modal deploy.

  **Must NOT do**:
  - Do not bump OpenCode version during this phase.

  **Recommended Agent Profile**:
  - **Category**: `unspecified-high`
  - **Skills**: [`verification-loop`]
  - **Skills Evaluated but Omitted**: `bun-package-manager` (Python/Modal image task).

  **Parallelization**:
  - **Can Run In Parallel**: YES
  - **Parallel Group**: Wave 3
  - **Blocks**: T11, T12
  - **Blocked By**: T6, T9

  **References**:
  - `packages/modal-infra/src/images/base.py` - image definition to update.
  - `docs/references/03-supervisor-bootstrap.md` - runtime dependencies required at boot.

  **Acceptance Criteria**:
  - [ ] Modal deploy succeeds with runtime included in image.
  - [ ] Build logs show runtime/OpenCode provisioning steps complete.

  **QA Scenarios (MANDATORY):**
  ```
  Scenario: Runtime image build success
    Tool: Bash
    Steps:
      1. Deploy modal infra with updated image
      2. Capture build logs and verify runtime inclusion markers
    Expected Result: Deploy success and expected build steps present
    Evidence: .sisyphus/evidence/playbook-08/task-10-image-build.txt

  Scenario: Missing runtime build failure
    Tool: Bash
    Steps:
      1. Execute controlled build check with runtime path removed (dry-check)
      2. Assert failure diagnostics are explicit
    Expected Result: Clear failure on runtime omission
    Evidence: .sisyphus/evidence/playbook-08/task-10-image-missing-runtime.txt
  ```

  **Commit**: YES
  - Message: `feat(playbook-8-2): include runtime and opencode in modal image`

- [ ] 11. Verify runtime boot sequence from Modal logs

  **What to do**:
  - Spawn validation sandbox and inspect logs for supervisor startup phases, OpenCode startup, and bridge startup.
  - Capture expected bridge connect attempts and backoff behavior.

  **Must NOT do**:
  - Do not treat bridge connect failure as hard-fail at this phase if WS endpoint is intentionally pending.

  **Recommended Agent Profile**:
  - **Category**: `unspecified-high`
  - **Skills**: [`verification-loop`]
  - **Skills Evaluated but Omitted**: `playwright-best-practices` (no UI).

  **Parallelization**:
  - **Can Run In Parallel**: YES
  - **Parallel Group**: Wave 3
  - **Blocks**: T12, T13
  - **Blocked By**: T4, T7, T9, T10

  **References**:
  - `docs/references/03-supervisor-bootstrap.md` - expected phase logs.
  - `docs/references/04-bridge-communication.md` - expected connect/retry semantics.

  **Acceptance Criteria**:
  - [ ] Logs contain supervisor startup entries and OpenCode startup on expected port.
  - [ ] Bridge process starts and attempts connection with retry/backoff.

  **QA Scenarios (MANDATORY):**
  ```
  Scenario: Boot sequence observed
    Tool: Bash
    Steps:
      1. Spawn test sandbox
      2. Stream modal logs for startup window
      3. Assert presence of supervisor/open-code/bridge startup markers
    Expected Result: Full startup sequence visible
    Evidence: .sisyphus/evidence/playbook-08/task-11-boot-sequence.log

  Scenario: Bridge unreachable graceful retry
    Tool: Bash
    Steps:
      1. Use placeholder control-plane WS URL
      2. Confirm bridge retries with backoff and no crash storm
    Expected Result: Controlled retry behavior
    Evidence: .sisyphus/evidence/playbook-08/task-11-bridge-retry.log
  ```

  **Commit**: YES
  - Message: `chore(playbook-8-2): capture runtime boot evidence`

- [ ] 12. Validate bridge protocol conformance and critical ACK contract

  **What to do**:
  - Verify event shapes and ackId handling for critical events against reference protocol.
  - Ensure no protocol schema mutation was introduced during vendoring.

  **Must NOT do**:
  - Do not rename protocol fields or alter event semantics.

  **Recommended Agent Profile**:
  - **Category**: `deep`
  - **Skills**: [`verification-loop`]
  - **Skills Evaluated but Omitted**: `code-architecture-reviewer` (targeted protocol audit only).

  **Parallelization**:
  - **Can Run In Parallel**: NO
  - **Parallel Group**: Wave 3
  - **Blocks**: T14, T16
  - **Blocked By**: T10, T11

  **References**:
  - `docs/references/04-bridge-communication.md` - canonical protocol contract.
  - `docs/references/05-prompt-event-flow.md` - event ordering and completion semantics.

  **Acceptance Criteria**:
  - [ ] Critical events include deterministic `ackId` and receive ACK path.
  - [ ] Protocol diff check reports no unsupported field/schema drift.

  **QA Scenarios (MANDATORY):**
  ```
  Scenario: Critical event ACK path
    Tool: Bash
    Steps:
      1. Replay critical event sequence fixture
      2. Assert ack message emitted with matching ackId
    Expected Result: ACK contract satisfied for critical events
    Evidence: .sisyphus/evidence/playbook-08/task-12-ack-contract.txt

  Scenario: Protocol schema drift detection
    Tool: Bash
    Steps:
      1. Compare runtime event schema against reference definitions
      2. Assert no unauthorized additions/removals
    Expected Result: Zero critical drift
    Evidence: .sisyphus/evidence/playbook-08/task-12-schema-drift.txt
  ```

  **Commit**: YES
  - Message: `chore(playbook-8-2): verify bridge protocol conformance`

---

- [ ] 13. Expand SessionDO SQLite schema to playbook target

  **What to do**:
  - Expand SessionDO local schema to include full playbook target tables needed for event/artifact/sandbox orchestration.
  - Preserve existing behavior while adding required schema compatibility.

  **Must NOT do**:
  - Do not remove existing working tables/columns without migration safety.

  **Recommended Agent Profile**:
  - **Category**: `deep`
  - **Skills**: [`database-migrations`]
  - **Skills Evaluated but Omitted**: `postgres-patterns` (SQLite DO storage task).

  **Parallelization**:
  - **Can Run In Parallel**: NO
  - **Parallel Group**: Wave 4
  - **Blocks**: T14, T15, T16
  - **Blocked By**: T8, T11

  **References**:
  - `docs/references/01-session-durable-object.md` - target schema model.
  - `src/do/session-do.ts` - current schema and initialization path.

  **Acceptance Criteria**:
  - [ ] Schema init completes without errors in local/dev DO.
  - [ ] Required tables for messages/events/artifacts/sandbox/ws mapping exist.

  **QA Scenarios (MANDATORY):**
  ```
  Scenario: Schema creation success
    Tool: Bash
    Steps:
      1. Initialize DO in test runtime
      2. Query sqlite_master for expected tables
    Expected Result: Full target table set present
    Evidence: .sisyphus/evidence/playbook-08/task-13-schema-check.txt

  Scenario: Backward compatibility
    Tool: Bash
    Steps:
      1. Run existing SessionDO tests
      2. Assert no regression in legacy message flows
    Expected Result: Existing tests remain green
    Evidence: .sisyphus/evidence/playbook-08/task-13-schema-regression.txt
  ```

  **Commit**: YES
  - Message: `feat(playbook-8-3): expand session do schema for data-plane`

- [ ] 14. Implement dual websocket auth paths (client + sandbox)

  **What to do**:
  - Add/verify split WS authentication path: client auth (existing) + sandbox auth token/hash path.
  - Enforce stale/terminated sandbox path returning HTTP 410 for bridge shutdown semantics.

  **Must NOT do**:
  - Do not unify client and sandbox auth logic into one permissive path.

  **Recommended Agent Profile**:
  - **Category**: `deep`
  - **Skills**: [`security-review`]
  - **Skills Evaluated but Omitted**: `better-auth-complete` (sandbox path is service auth, not user login).

  **Parallelization**:
  - **Can Run In Parallel**: NO
  - **Parallel Group**: Wave 4
  - **Blocks**: T17
  - **Blocked By**: T12, T13

  **References**:
  - `docs/references/01-session-durable-object.md` - two-socket model.
  - `docs/references/04-bridge-communication.md` - bridge termination semantics on 410.

  **Acceptance Criteria**:
  - [ ] Sandbox WS auth validates token hash + sandbox id.
  - [ ] Invalid token is rejected.
  - [ ] Stale/terminated sandbox gets 410 response path.

  **QA Scenarios (MANDATORY):**
  ```
  Scenario: Sandbox WS auth success
    Tool: Bash (ws client)
    Steps:
      1. Connect with valid sandbox token and sandbox id
      2. Assert connection accepted
    Expected Result: WS established and tagged as sandbox
    Evidence: .sisyphus/evidence/playbook-08/task-14-ws-auth-pass.txt

  Scenario: Sandbox WS stale token/410 path
    Tool: Bash (ws client)
    Steps:
      1. Connect with stale/invalid sandbox auth
      2. Assert rejection and 410 on terminated status
    Expected Result: Connection denied with correct semantics
    Evidence: .sisyphus/evidence/playbook-08/task-14-ws-auth-fail.txt
  ```

  **Commit**: YES
  - Message: `feat(playbook-8-3): add sandbox websocket auth path`

- [ ] 15. Integrate sandbox lifecycle coordinator

  **What to do**:
  - Implement spawn/snapshot/stop coordination layer in SessionDO path using Modal provider adapter.
  - Ensure status transitions are persisted and observable.

  **Must NOT do**:
  - Do not allow parallel spawn racing for same session.

  **Recommended Agent Profile**:
  - **Category**: `unspecified-high`
  - **Skills**: [`verification-loop`]
  - **Skills Evaluated but Omitted**: `autonomous-loops` (workflow orchestration not needed here).

  **Parallelization**:
  - **Can Run In Parallel**: YES
  - **Parallel Group**: Wave 4
  - **Blocks**: T17, T22
  - **Blocked By**: T13

  **References**:
  - `docs/references/02-data-plane-spawn.md` - lifecycle and provider calls.
  - `src/do/session-do.ts` - status update and alarm hooks.

  **Acceptance Criteria**:
  - [ ] Status path observed: `spawning -> connecting -> ready`.
  - [ ] Stop path updates status and invokes provider stop.

  **QA Scenarios (MANDATORY):**
  ```
  Scenario: Spawn lifecycle progression
    Tool: Bash
    Steps:
      1. Trigger prompt with no active sandbox
      2. Poll state transitions
    Expected Result: Ordered lifecycle states without skips
    Evidence: .sisyphus/evidence/playbook-08/task-15-lifecycle-pass.txt

  Scenario: Duplicate spawn suppression
    Tool: Bash
    Steps:
      1. Trigger two spawn requests quickly
      2. Assert only one provider create call accepted
    Expected Result: No duplicate sandbox creation
    Evidence: .sisyphus/evidence/playbook-08/task-15-lifecycle-race.txt
  ```

  **Commit**: YES
  - Message: `feat(playbook-8-3): integrate sandbox lifecycle coordinator`

- [ ] 16. Implement event processor with persist-then-broadcast and ACK criticals

  **What to do**:
  - Add event dispatch path for bridge event types and enforce persistence before client broadcast.
  - ACK critical events (`execution_complete`, `error`, `snapshot_ready`) with deterministic ackId.

  **Must NOT do**:
  - Do not broadcast before persistence.

  **Recommended Agent Profile**:
  - **Category**: `deep`
  - **Skills**: [`verification-loop`]
  - **Skills Evaluated but Omitted**: `error-tracking` (telemetry not primary objective here).

  **Parallelization**:
  - **Can Run In Parallel**: YES
  - **Parallel Group**: Wave 4
  - **Blocks**: T17, T22
  - **Blocked By**: T12, T13

  **References**:
  - `docs/references/05-prompt-event-flow.md` - event ordering and completion semantics.
  - `docs/references/04-bridge-communication.md` - critical ACK behavior.

  **Acceptance Criteria**:
  - [ ] Event rows persisted for processed bridge events.
  - [ ] Client broadcast occurs after persistence.
  - [ ] Critical events are ACKed once with matching ackId.

  **QA Scenarios (MANDATORY):**
  ```
  Scenario: Persist-before-broadcast ordering
    Tool: Bash
    Steps:
      1. Inject bridge token event
      2. Assert DB row exists before client receives payload
    Expected Result: Ordering contract preserved
    Evidence: .sisyphus/evidence/playbook-08/task-16-ordering.txt

  Scenario: Critical event ACK emission
    Tool: Bash
    Steps:
      1. Inject execution_complete with ackId
      2. Assert ACK sent with same ackId and message marked complete
    Expected Result: ACK and completion semantics preserved
    Evidence: .sisyphus/evidence/playbook-08/task-16-ack.txt
  ```

  **Commit**: YES
  - Message: `feat(playbook-8-3): add bridge event processor and critical ack handling`

- [ ] 17. Add FIFO message queue and watchdog behavior; validate E2E stream

  **What to do**:
  - Implement queueing for sequential prompt execution and stop/cancel semantics.
  - Integrate alarm watchdog for connecting timeout, stale heartbeat, and inactivity trigger.
  - Validate end-to-end stream from prompt to execution_complete.

  **Must NOT do**:
  - Do not allow queue starvation or out-of-order dispatch.

  **Recommended Agent Profile**:
  - **Category**: `unspecified-high`
  - **Skills**: [`verification-loop`]
  - **Skills Evaluated but Omitted**: `playwright-best-practices` (API/WS flow verification).

  **Parallelization**:
  - **Can Run In Parallel**: NO
  - **Parallel Group**: Wave 4
  - **Blocks**: T18, T19, T20, T21
  - **Blocked By**: T4, T14, T15, T16

  **References**:
  - `docs/references/01-session-durable-object.md` - queue/alarm model.
  - `docs/references/05-prompt-event-flow.md` - prompt-to-completion sequencing.

  **Acceptance Criteria**:
  - [ ] Two queued prompts execute FIFO.
  - [ ] Watchdog transitions stale/timeout states correctly.
  - [ ] E2E stream returns tokens/events and completion marker.

  **QA Scenarios (MANDATORY):**
  ```
  Scenario: FIFO queue correctness
    Tool: Bash
    Steps:
      1. Submit prompt A and prompt B rapidly
      2. Assert B starts only after A completion event
    Expected Result: Strict FIFO execution order
    Evidence: .sisyphus/evidence/playbook-08/task-17-fifo.txt

  Scenario: Heartbeat staleness watchdog
    Tool: Bash
    Steps:
      1. Stop heartbeat events for active sandbox
      2. Assert status transitions to stale after threshold
    Expected Result: Controlled stale marking and recovery path
    Evidence: .sisyphus/evidence/playbook-08/task-17-watchdog.txt
  ```

  **Commit**: YES
  - Message: `feat(playbook-8-3): add message queue watchdog and e2e stream validation`

---

- [ ] 18. Integrate per-tenant secret injection with safe env merge order

  **What to do**:
  - Pull org-scoped decrypted secrets through repository path and inject into spawn config.
  - Enforce merge order: user vars first, system vars override reserved keys.

  **Must NOT do**:
  - Do not allow user vars to override security-critical system env values.

  **Recommended Agent Profile**:
  - **Category**: `unspecified-high`
  - **Skills**: [`security-review`]
  - **Skills Evaluated but Omitted**: `better-auth-complete` (auth already present).

  **Parallelization**:
  - **Can Run In Parallel**: YES
  - **Parallel Group**: Wave 5
  - **Blocks**: T22
  - **Blocked By**: T6, T17

  **References**:
  - `src/lib/secret-repo.ts` - org-scoped secret retrieval model.
  - `src/lib/crypto.ts` - tenant encryption/decryption contract.
  - `docs/references/02-data-plane-spawn.md` - env injection behavior.

  **Acceptance Criteria**:
  - [ ] Spawn config contains user keys where available.
  - [ ] Reserved system keys remain immutable from user injection.
  - [ ] No plaintext secret values exposed in API responses/logs.

  **QA Scenarios (MANDATORY):**
  ```
  Scenario: Tenant key injection success
    Tool: Bash
    Steps:
      1. Store test tenant key
      2. Trigger spawn config assembly
      3. Assert key appears in injected env map
    Expected Result: Tenant secret available to runtime
    Evidence: .sisyphus/evidence/playbook-08/task-18-tenant-injection.txt

  Scenario: Reserved key override blocked
    Tool: Bash
    Steps:
      1. Attempt to inject reserved key via tenant secret
      2. Assert system value wins in final env map
    Expected Result: Reserved system key cannot be shadowed
    Evidence: .sisyphus/evidence/playbook-08/task-18-reserved-override.txt
  ```

  **Commit**: YES
  - Message: `feat(playbook-8-4): add tenant secret injection with safe precedence`

- [ ] 19. Implement GitHub App installation token resolver with safe TTL cache

  **What to do**:
  - Build server-side installation-token resolver for clone/push operations.
  - Cache token with sub-expiry safety margin to prevent mid-operation expiry.

  **Must NOT do**:
  - Do not use user OAuth token for clone/push path.

  **Recommended Agent Profile**:
  - **Category**: `unspecified-high`
  - **Skills**: [`security-review`]
  - **Skills Evaluated but Omitted**: `x-api` (unrelated API domain).

  **Parallelization**:
  - **Can Run In Parallel**: YES
  - **Parallel Group**: Wave 5
  - **Blocks**: T20, T24
  - **Blocked By**: T17

  **References**:
  - `docs/references/02-data-plane-spawn.md` - clone token injection model.
  - existing auth/org context path in `src/lib/resolve-context.ts` and auth schema.

  **Acceptance Criteria**:
  - [ ] Resolver returns valid installation token for org/repo context.
  - [ ] Cache TTL is below provider expiration threshold.

  **QA Scenarios (MANDATORY):**
  ```
  Scenario: Installation token resolution
    Tool: Bash
    Steps:
      1. Request clone token for installed org/repo
      2. Assert token returned and expiry metadata present
    Expected Result: Valid token available for clone path
    Evidence: .sisyphus/evidence/playbook-08/task-19-installation-token.txt

  Scenario: Cache stale token eviction
    Tool: Bash
    Steps:
      1. Seed near-expiry cache entry
      2. Request token and assert refresh occurs
    Expected Result: Fresh token replaces stale cache
    Evidence: .sisyphus/evidence/playbook-08/task-19-token-refresh.txt
  ```

  **Commit**: YES
  - Message: `feat(playbook-8-4): add github app token resolver and ttl cache`

- [ ] 20. Wire user OAuth path for PR attribution

  **What to do**:
  - Ensure PR create path uses user OAuth token for attribution while clone/push remains App-token path.
  - Validate event-driven trigger path from push complete to PR creation.

  **Must NOT do**:
  - Do not unify clone and PR token paths into one credential model.

  **Recommended Agent Profile**:
  - **Category**: `unspecified-high`
  - **Skills**: [`security-review`]
  - **Skills Evaluated but Omitted**: `git-workflow` (this is auth attribution, not git branching strategy).

  **Parallelization**:
  - **Can Run In Parallel**: YES
  - **Parallel Group**: Wave 5
  - **Blocks**: T24
  - **Blocked By**: T17, T19

  **References**:
  - `src/lib/auth.ts` + auth account schema - user OAuth token source.
  - `docs/references/05-prompt-event-flow.md` - post-push event integration flow.

  **Acceptance Criteria**:
  - [ ] PR creation call path authenticates as user OAuth principal.
  - [ ] Created PR attribution matches user account, not app bot.

  **QA Scenarios (MANDATORY):**
  ```
  Scenario: User-attributed PR creation
    Tool: Bash
    Steps:
      1. Trigger push_complete flow
      2. Assert PR created under user identity
    Expected Result: Correct attribution preserved
    Evidence: .sisyphus/evidence/playbook-08/task-20-pr-attribution.txt

  Scenario: Missing user token failure path
    Tool: Bash
    Steps:
      1. Trigger PR path without valid user OAuth token
      2. Assert explicit failure without fallback to app token
    Expected Result: Fail-closed behavior
    Evidence: .sisyphus/evidence/playbook-08/task-20-pr-missing-token.txt
  ```

  **Commit**: YES
  - Message: `feat(playbook-8-4): enforce user oauth attribution for pr creation`

- [ ] 21. Add session MCP server config flow with command safety checks

  **What to do**:
  - Persist/load per-session MCP server config and inject to runtime config path.
  - Validate command allowlist/safety constraints before applying.

  **Must NOT do**:
  - Do not execute unvalidated arbitrary shell commands from MCP config.

  **Recommended Agent Profile**:
  - **Category**: `deep`
  - **Skills**: [`security-review`, `creating-opencode-extensions`]
  - **Skills Evaluated but Omitted**: `agent-browser` (not browser automation scope).

  **Parallelization**:
  - **Can Run In Parallel**: YES
  - **Parallel Group**: Wave 5
  - **Blocks**: T24
  - **Blocked By**: T17

  **References**:
  - runtime OpenCode config generation path in vendored sandbox runtime.
  - `docs/references/03-supervisor-bootstrap.md` - startup config write timing.

  **Acceptance Criteria**:
  - [ ] Session MCP config reaches runtime config file path.
  - [ ] Unsafe command entries are rejected with explicit validation error.

  **QA Scenarios (MANDATORY):**
  ```
  Scenario: MCP config injection success
    Tool: Bash
    Steps:
      1. Create session with safe MCP config
      2. Spawn runtime and inspect generated mcp config file
    Expected Result: Config loaded and formatted correctly
    Evidence: .sisyphus/evidence/playbook-08/task-21-mcp-config-pass.txt

  Scenario: Unsafe MCP command rejected
    Tool: Bash
    Steps:
      1. Submit config with disallowed command
      2. Assert validation rejection and no runtime config write
    Expected Result: Unsafe command blocked
    Evidence: .sisyphus/evidence/playbook-08/task-21-mcp-config-fail.txt
  ```

  **Commit**: YES
  - Message: `feat(playbook-8-4): add session mcp config with command validation`

- [ ] 22. Add inactivity-triggered snapshot path

  **What to do**:
  - Connect inactivity watchdog to snapshot command dispatch path.
  - Process `snapshot_ready` event and persist snapshot identifiers.

  **Must NOT do**:
  - Do not trigger snapshot for non-ready sandbox states.

  **Recommended Agent Profile**:
  - **Category**: `deep`
  - **Skills**: [`verification-loop`]
  - **Skills Evaluated but Omitted**: `database-migrations` (primarily flow logic).

  **Parallelization**:
  - **Can Run In Parallel**: YES
  - **Parallel Group**: Wave 6
  - **Blocks**: T23, T24
  - **Blocked By**: T15, T16, T18

  **References**:
  - `docs/references/02-data-plane-spawn.md` - snapshot flow.
  - `docs/references/01-session-durable-object.md` - inactivity alarm semantics.

  **Acceptance Criteria**:
  - [ ] Idle threshold triggers snapshot command.
  - [ ] Snapshot id metadata is persisted to session sandbox state.

  **QA Scenarios (MANDATORY):**
  ```
  Scenario: Inactivity snapshot trigger
    Tool: Bash
    Steps:
      1. Let session idle past threshold
      2. Assert snapshot command issued and snapshot_ready handled
    Expected Result: Snapshot metadata persisted
    Evidence: .sisyphus/evidence/playbook-08/task-22-snapshot-trigger.txt

  Scenario: Snapshot blocked when sandbox not ready
    Tool: Bash
    Steps:
      1. Force sandbox status to non-ready
      2. Trigger inactivity check
      3. Assert snapshot command is skipped
    Expected Result: Guard condition enforced
    Evidence: .sisyphus/evidence/playbook-08/task-22-snapshot-guard.txt
  ```

  **Commit**: YES
  - Message: `feat(playbook-8-5): add inactivity snapshot flow`

- [ ] 23. Implement restore-from-snapshot fast resume path

  **What to do**:
  - On next spawn, prioritize snapshot restore when snapshot metadata exists.
  - Verify resumed session state and startup-time improvement.

  **Must NOT do**:
  - Do not assume snapshot validity when repo base state mismatch is detected.

  **Recommended Agent Profile**:
  - **Category**: `deep`
  - **Skills**: [`verification-loop`]
  - **Skills Evaluated but Omitted**: `autonomous-loops`.

  **Parallelization**:
  - **Can Run In Parallel**: NO
  - **Parallel Group**: Wave 6
  - **Blocks**: T24
  - **Blocked By**: T22

  **References**:
  - `docs/references/02-data-plane-spawn.md` - restore API and env semantics.

  **Acceptance Criteria**:
  - [ ] Spawn path selects restore when snapshot id present.
  - [ ] Resume latency shows clear improvement versus cold start baseline.

  **QA Scenarios (MANDATORY):**
  ```
  Scenario: Snapshot restore selected
    Tool: Bash
    Steps:
      1. Create snapshot metadata for session
      2. Trigger next spawn
      3. Assert restore endpoint/path used
    Expected Result: Restore path selected and successful
    Evidence: .sisyphus/evidence/playbook-08/task-23-restore-select.txt

  Scenario: Invalid snapshot fallback
    Tool: Bash
    Steps:
      1. Use invalid snapshot id
      2. Trigger spawn
      3. Assert fallback to non-snapshot path with explicit warning
    Expected Result: Graceful fallback without hard crash
    Evidence: .sisyphus/evidence/playbook-08/task-23-restore-fallback.txt
  ```

  **Commit**: YES
  - Message: `feat(playbook-8-5): add restore from snapshot fast-resume path`

- [ ] 24. Implement repo-image cron + three-tier image lookup + retention cleanup

  **What to do**:
  - Add scheduled repo-image build path and metadata update workflow.
  - Implement spawn-time selection order: snapshot -> repo image -> base image.
  - Add retention cleanup for aged snapshots/images and fallback rules.

  **Must NOT do**:
  - Do not allow failed repo images to be selected over healthy fallback tiers.

  **Recommended Agent Profile**:
  - **Category**: `unspecified-high`
  - **Skills**: [`verification-loop`]
  - **Skills Evaluated but Omitted**: `postgres-patterns` (non-Postgres scope).

  **Parallelization**:
  - **Can Run In Parallel**: NO
  - **Parallel Group**: Wave 6
  - **Blocks**: F1, F2, F3, F4
  - **Blocked By**: T4, T19, T20, T21, T22, T23

  **References**:
  - `docs/references/02-data-plane-spawn.md` - image tiering strategy.
  - `wrangler.jsonc` scheduled trigger contract.

  **Acceptance Criteria**:
  - [ ] Cron trigger configured and observable.
  - [ ] Tier selection logs identify selected tier and fallback reason.
  - [ ] Retention removes stale artifacts without breaking active sessions.

  **QA Scenarios (MANDATORY):**
  ```
  Scenario: Tier selection order correctness
    Tool: Bash
    Steps:
      1. Run spawn with snapshot available -> assert snapshot tier selected
      2. Remove snapshot, keep repo image -> assert repo tier selected
      3. Remove repo image -> assert base tier selected
    Expected Result: Deterministic tier fallback ordering
    Evidence: .sisyphus/evidence/playbook-08/task-24-tier-selection.txt

  Scenario: Failed image fallback and retention safety
    Tool: Bash
    Steps:
      1. Mark repo image failed and trigger spawn
      2. Assert fallback tier selected
      3. Run retention cleanup and assert active image/snapshot preserved
    Expected Result: Safe fallback + non-destructive cleanup
    Evidence: .sisyphus/evidence/playbook-08/task-24-fallback-retention.txt
  ```

  **Commit**: YES
  - Message: `feat(playbook-8-5): add tiered image pipeline and retention policy`

---

## Final Verification Wave (MANDATORY — after ALL implementation tasks)

- [ ] F1. **Plan Compliance Audit** — `oracle`
  - Verify all Must Have / Must NOT Have, evidence presence, and gate outputs.
  - Output: `Must Have [N/N] | Must NOT Have [N/N] | VERDICT`

- [ ] F2. **Code Quality Review** — `unspecified-high`
  - Run `npx tsc --noEmit`, `npm test`, and lint command used by branch.
  - Output: `Typecheck [PASS/FAIL] | Tests [PASS/FAIL] | VERDICT`

- [ ] F3. **Real QA Replay** — `unspecified-high`
  - Replay all task scenarios and verify evidence artifacts.
  - Output: `Scenarios [N/N] | Integration [PASS/FAIL] | VERDICT`

- [ ] F4. **Scope Fidelity Check** — `deep`
  - Verify no out-of-scope expansion and no cross-task contamination.
  - Output: `Scope [CLEAN/ISSUES] | Contamination [CLEAN/ISSUES] | VERDICT`

---

## Commit Strategy

- Branch model: one branch per sub-playbook (`playbook-8-1-modal-infra`, ..., `playbook-8-5-snapshot-pipeline`)
- Gate commits: one gate checkpoint commit per phase after evidence pack is complete
- Commit message format: `feat(playbook-8-x): <phase milestone>` or `chore(playbook-8-x): <verification/gate update>`

---

## Success Criteria

### Verification Commands
```bash
npx tsc --noEmit
npm test
uvx --from modal modal --version
uvx --from modal modal token info
```

### Final Checklist
- [ ] All prerequisites validated (including uvx Modal path)
- [ ] All six implementation waves complete with evidence
- [ ] End-to-end prompt flow operational with bridge ACK semantics
- [ ] Cross-org isolation preserved
- [ ] No orphaned sandboxes at final gate
