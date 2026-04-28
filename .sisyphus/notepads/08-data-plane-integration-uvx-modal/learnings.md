# Playbook 08 - Data Plane Integration (uvx + Modal)

## Phase-Gate Evidence Scaffold - Task 4 Completion

**Date:** 2026-04-28  
**Task:** Establish phase-gate evidence scaffold

---

## Created Artifacts

### Directory Structure
```
.sisyphus/evidence/playbook-08/
├── gate-template.md              # Reusable gate decision template
├── gate-contract-checklist.md    # Reusable checklist for sub-playbook branches
├── phase-0/
│   └── gate-decision.md          # Prerequisites phase gate
├── phase-8.1/
│   └── gate-decision.md          # Modal infrastructure phase gate
├── phase-8.2/
│   └── gate-decision.md          # Sandbox runtime phase gate
├── phase-8.3/
│   └── gate-decision.md          # Control plane phase gate
├── phase-8.4/
│   └── gate-decision.md          # Secrets/GitHub/MCP phase gate
└── phase-8.5/
    └── gate-decision.md          # Snapshot/restore phase gate
```

### Gate Template Sections
All gate decision files include:
- **Gate Decision** - PASS/FAIL/BLOCKED status with summary
- **PASS Criteria** - 5 standard completion checks
- **FAIL Criteria** - 4 failure triggers
- **BLOCKED Criteria** - 4 blocked conditions
- **Blocker List** - Table for tracking blockers with severity/owner
- **Rollback Pointer** - Target, procedure, and verification
- **Evidence Artifacts** - Artifact tracking table
- **Output Contracts** - Provided/required contracts tables
- **Sign-off** - Gate keeper approval section

### Gate Contract Checklist
Reusable checklist for after every sub-playbook branch:
- Pre-gate verification (completion, evidence, quality)
- Gate decision framework (PASS/FAIL/BLOCKED criteria)
- Output contract verification (5 standard contracts)
- Rollback verification (5 readiness checks)
- Post-gate actions (PASS/FAIL/BLOCKED workflows)

### Phase-Specific Customizations
Each phase gate includes domain-specific criteria:
- **phase-0:** Modal account, uvx, GitHub access, MCP requirements
- **phase-8.1:** Compute, network, containers, quotas
- **phase-8.2:** Sandbox deployment, uvx integration, isolation
- **phase-8.3:** Control plane API, lifecycle, scheduling, monitoring
- **phase-8.4:** Secrets, GitHub webhooks, MCP servers, auth
- **phase-8.5:** Snapshots, restore, backups, DR procedures

---

## Gate Output Path Convention

**Consistent path pattern:** `.sisyphus/evidence/playbook-08/{phase}/`

**Required gate output files per phase:**
1. `gate-decision.md` - Decision record with status
2. Evidence artifacts as defined in gate template
3. Contract verification documentation

---

## Patterns Established

1. **Template inheritance:** All phase gates derive from `gate-template.md`
2. **Contract chaining:** Each phase lists required contracts from upstream
3. **Rollback chaining:** Each phase points to previous phase as rollback target
4. **Checklist reuse:** `gate-contract-checklist.md` applied after every sub-playbook
5. **Evidence tracking:** Standard artifact table format across all phases

---

## Verification

- [x] 6 phase directories created
- [x] Gate template exists with all required sections
- [x] Gate contract checklist documented
- [x] All phase gates include PASS/FAIL/BLOCKED sections
- [x] All phase gates include blocker list
- [x] All phase gates include rollback pointer
- [x] Output contracts defined for each phase
- [x] Path convention established and used consistently

---

## Task 5 Completion - Vendoring modal-infra Package

**Date:** 2026-04-28  
**Task:** Vendor `packages/modal-infra` from reference repository

---

### Source Information

- **Source Repository:** ~/Code/background-agents-reference/
- **Source Commit:** 6a4fdc7a5af3b8b497344e7e09f73510d01ffc84
- **Vendoring Date:** 2026-04-28
- **Target Location:** packages/modal-infra/

---

### Files Vendored

All 27 files copied successfully:

```
packages/modal-infra/
├── .env.example
├── deploy.py
├── DEVIATIONS.md          (created)
├── pyproject.toml          (identifiers updated)
├── README.md               (identifiers updated)
├── uv.lock
├── src/
│   ├── __init__.py
│   ├── app.py
│   ├── cli.py
│   ├── functions.py
│   ├── log_config.py
│   ├── web_api.py
│   ├── auth/
│   │   ├── __init__.py
│   │   ├── github_app.py
│   │   └── internal.py
│   ├── images/
│   │   ├── __init__.py
│   │   └── base.py
│   ├── sandbox/
│   │   ├── __init__.py
│   │   └── manager.py
│   └── scheduler/
│       ├── __init__.py
│       └── image_builder.py
└── tests/
    ├── __init__.py
    ├── conftest.py
    ├── test_build_sandbox.py
    ├── test_code_server.py
    ├── test_image_builder_v2.py
    ├── test_scheduler.py
    ├── test_sandbox_env_vars.py
    ├── test_ttyd.py
    └── test_tunnel_ports.py
```

---

### Adaptations Made

#### Package Identifiers Updated

| Original | Adapted | Location |
|----------|---------|----------|
| `open-inspect-modal` | `agent-coordinator-modal` | pyproject.toml name field |
| `open-inspect-sandbox-runtime` | `agent-coordinator-sandbox-runtime` | pyproject.toml dependencies |
| `open-inspect-*` endpoints | `agent-coordinator-*` endpoints | README.md documentation |
| Open-Inspect description | agent-coordinator description | pyproject.toml, README.md |

#### Sibling Package Dependency

- `sandbox-runtime` is not yet vendored in this project
- Path reference updated to `../sandbox-runtime` in pyproject.toml
- Will be resolved in Task T9

---

### Verification Criteria

| Criterion | Status |
|-----------|--------|
| All source files copied | ✅ 27 files |
| DEVIATIONS.md created | ✅ Source commit + adaptations documented |
| Package identifiers aligned | ✅ open-inspect → agent-coordinator |
| No architectural rewrites | ✅ Source code unchanged |

---

### Key Patterns

1. **Straight vendoring:** No source code modifications except identifiers
2. **DEVIATIONS.md required:** Documents origin, adaptations, and pending work
3. **Sibling package handling:** Placeholder reference until T9 completes
4. **Consistent naming:** All identifiers aligned to target project name

---

### Blockers

None. Task completed successfully.

---

### Next Steps

- Task T9: Vendor `sandbox-runtime` sibling package
- After T9: Update uv.lock with resolved sibling dependency

## Task T9: Sandbox Runtime Vendoring - 2026-04-28

### Completed
- Copied reference sandbox-runtime from ~/Code/background-agents-reference/
- Renamed module: sandbox_runtime → agent_coordinator_sandbox_runtime
- Updated all 67+ import references across 24 files
- Updated pyproject.toml package metadata
- Created DEVIATIONS.md documenting vendoring

### Namespace Changes
- Package name: open-inspect-sandbox-runtime → agent-coordinator-sandbox-runtime
- Module path: src/sandbox_runtime → src/agent_coordinator_sandbox_runtime
- All imports updated consistently

### Bridge Protocol
- Preserved: WebSocket/SSE semantics, message formats, auth flows
- No functional changes to runtime behavior

### Verification
- Zero stale 'from sandbox_runtime' imports remain
- Zero stale 'import sandbox_runtime' statements remain
- All 44 source files successfully migrated

