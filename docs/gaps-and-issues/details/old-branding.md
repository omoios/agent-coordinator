# Implementation Plan: OpenInspect / open-inspect Branding — Rename Remaining References

**Parent**: [2026 old-branding — OpenInspect name still referenced in sandbox-runtime](../gaps-and-issues.md#2026-old-branding--openinspect-name-still-referenced-in-sandbox-runtime)

**Date**: 2026-06-04 (initial); 2026-06-04 (comprehensive rewrite — covers ALL files)

---

## 1. Problem Summary

The upstream project was "OpenInspect" (package name `open-inspect`, Modal app name `open-inspect`). When vendoring to `agent-coordinator`, most references were renamed — but 113+ matches across 39 files remain in source code, tests, skill docs, plugin files, docs, and deployment configurations. These are confusing to new contributors, misrepresent the deployed identity, and could cause runtime issues (Modal app name determines the deployed endpoint URL).

---

## 2. Complete Reference Inventory — 113+ Matches Across 39 Files

References fall into 6 categories:

| Category | Count | Severity |
|----------|-------|----------|
| A — **Source code** (Python, JS, docstrings) | 20 | 🔴 Must fix — affects runtime behavior |
| B — **Modal app identity** (deployment) | 4 | 🔴 Must fix — changes deployed API URLs |
| C — **Config / env / scripts** | 10 | 🟡 Should fix — deployment configuration |
| D — **Tests** | 12 | 🟡 Should fix — correct but confusing |
| E — **Docs / comments** (.md files, non-upstream) | 25 | 🟡 Should fix — documentation |
| F — **Upstream reference docs** (vendored) | 42 | 🟢 Leave as-is — upstream copies |

---

### Category A — Source Code (Affects Runtime; 🔴 Must Fix)

#### A1. `bridge.py:38` — Git Fallback Identity

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bridge.py`
**Line 38**:
```python
FALLBACK_GIT_USER = GitUser(name="OpenInspect", email="open-inspect@noreply.github.com")
```
**Change to**:
```python
FALLBACK_GIT_USER = GitUser(name="agent-coordinator", email="agent-coordinator@noreply.github.com")
```
**Impact**: Git author identity for sandbox-pushed commits. Low risk — only used as fallback when no repo-level git user is configured.

**Deployment**: Requires redeploy of Modal image (`modal deploy deploy.py`). No control-plane change.

#### A2. `bridge.py:2083` — Argparse Description

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bridge.py`
**Line 2083**:
```python
parser = argparse.ArgumentParser(description="Open-Inspect Agent Bridge")
```
**Change to**:
```python
parser = argparse.ArgumentParser(description="Agent-Coordinator Sandbox Bridge")
```
**Impact**: Cosmetic — only visible in `--help` output. None on runtime.

**Deployment**: Modal image rebuild.

#### A3. `entrypoint.py:3` — Top-Level Docstring

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py`
**Line 3**:
```python
Sandbox entrypoint - manages OpenCode server and bridge lifecycle.
```
No "Open-Inspect" here, but this docstring relates to the pattern. Not a rename target.

#### A4. `entrypoint.py:50–51` — Hook Script Paths (SHOULD KEEP)

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py`
**Lines 50–51**:
```python
SETUP_SCRIPT_PATH = ".openinspect/setup.sh"
START_SCRIPT_PATH = ".openinspect/start.sh"
```
**Recommendation**: **KEEP AS-IS**. These are paths in the user's cloned repo. Renaming `.openinspect/` → `.agent-coordinator/` would break every consumer repo that has these hook scripts. This is a documented repo convention, not a project name.

#### A5. `entrypoint.py:1049,1468` — `OPENINSPECT_BOOT_MODE` Env Var (SHOULD KEEP)

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py`
**Lines 1049, 1468**:
```python
env["OPENINSPECT_BOOT_MODE"] = self.boot_mode
os.environ["OPENINSPECT_BOOT_MODE"] = self.boot_mode
```
**Recommendation**: **KEEP AS-IS**. This env var serves the `.openinspect/` hooks (A4). Renaming it to `AGENT_COORDINATOR_BOOT_MODE` without renaming the hooks would be inconsistent.

#### A6. `entrypoint.py:1157,1179,1217` — Docstrings

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py`
**Lines 1157, 1179, 1217**:
```
Run .openinspect/setup.sh if it exists in the cloned repo.
repo's .openinspect/setup.sh hook (additive, never a replacement). A
Run .openinspect/start.sh if it exists in the repository.
```
**Recommendation**: Keep as-is — these describe the hook convention, which we're keeping.

#### A7. `__init__.py:1` — Module Docstring

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/__init__.py`
**Line 1**:
```python
"""Provider-agnostic sandbox runtime for Open-Inspect.
```
**Change to**:
```python
"""Provider-agnostic sandbox runtime for agent-coordinator.
```

#### A8. `log_config.py:2` — Docstring

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/log_config.py`
**Line 2**:
```
Structured JSON logging for Open-Inspect modal-infra.
```
**Change to**:
```
Structured JSON logging for agent-coordinator sandbox runtime.
```

#### A9. `auth/__init__.py:1` — Sandbox Runtime Auth Docstring

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/auth/__init__.py`
**Line 1**:
```python
"""Authentication utilities for Open-Inspect sandbox runtime."""
```
**Change to**:
```python
"""Authentication utilities for agent-coordinator sandbox runtime."""
```

#### A10. `src/lib/logger.ts:8` — Comment

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/src/lib/logger.ts`
**Line 8**:
```typescript
 * Zero dependencies. Ported from the upstream `@open-inspect/shared` logger.
```
**Change to**:
```typescript
 * Zero dependencies. Ported from the upstream `@agent-coordinator/shared` logger.
```
**Impact**: None — comment only. No deployment needed.

#### A11. `plugins/inspect-plugin.js:2` — Plugin Header Comment

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/plugins/inspect-plugin.js`
**Line 2**:
```javascript
 * Create Pull Request Tool for Open-Inspect.
```
**Change to**:
```javascript
 * Create Pull Request Tool for agent-coordinator.
```

#### A12. `plugins/codex-auth-plugin.js:2` — Plugin Header Comment

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/plugins/codex-auth-plugin.js`
**Line 2**:
```javascript
 * Codex Auth Proxy Plugin for Open-Inspect.
```
**Change to**:
```javascript
 * Codex Auth Proxy Plugin for agent-coordinator.
```

#### A13. `skills/agent-browser/SKILL.md:24` — Skill Doc

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/skills/agent-browser/SKILL.md`
**Line 24**:
```
Screenshots only appear in the Open-Inspect session after upload.
```
**Change to**:
```
Screenshots only appear in the agent-coordinator session after upload.
```

#### A14. `skills/upload-screenshot/SKILL.md:3` — Skill Metadata

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/skills/upload-screenshot/SKILL.md`
**Line 3**:
```yaml
description: Upload an existing screenshot file to the Open-Inspect session
```
**Change to**:
```yaml
description: Upload an existing screenshot file to the agent-coordinator session
```

#### A15. `skills/upload-screenshot/SKILL.md:9` — Skill Doc

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/skills/upload-screenshot/SKILL.md`
**Line 9**:
```
Open-Inspect session. The screenshot may have been captured by any source: Playwright MCP,
```
**Change to**:
```
agent-coordinator session. The screenshot may have been captured by any source: Playwright MCP,
```

#### A16. `skills/visual-verification/SKILL.md:9` — Skill Doc

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/skills/visual-verification/SKILL.md`
**Line 9**:
```
evidence in the Open-Inspect session.
```
**Change to**:
```
evidence in the agent-coordinator session.
```

#### A17. `packages/modal-infra/src/app.py:2` — Docstring

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/modal-infra/src/app.py`
**Line 2**:
```python
Main Modal application definition for Open-Inspect.
```
**Change to**:
```python
Main Modal application definition for agent-coordinator.
```

#### A18. `packages/modal-infra/src/functions.py:2` — Docstring

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/modal-infra/src/functions.py`
**Line 2**:
```
Modal function definitions for Open-Inspect API.
```
**Change to**:
```
Modal function definitions for agent-coordinator API.
```

#### A19. `packages/modal-infra/src/images/base.py:2` — Docstring

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/modal-infra/src/images/base.py`
**Line 2**:
```
Base image definition for Open-Inspect sandboxes.
```
**Change to**:
```
Base image definition for agent-coordinator sandboxes.
```

#### A20. `packages/modal-infra/src/auth/__init__.py:1` — Docstring

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/modal-infra/src/auth/__init__.py`
**Line 1**:
```python
"""Authentication utilities for Open-Inspect.
```
**Change to**:
```python
"""Authentication utilities for agent-coordinator.
```

---

### Category B — Modal App Identity (Changes Deployed Identity; 🔴 Must Fix)

Changing the Modal app name changes the deployed API endpoint URL. All changes in this category must be applied in a single coordinated commit + deploy cycle.

#### B1. `packages/modal-infra/src/app.py:24` — Modal App Name

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/modal-infra/src/app.py`
**Line 24**:
```python
app = modal.App("open-inspect")
```
**Change to**:
```python
app = modal.App("agent-coordinator")
```
**Impact**: After `modal deploy`, deployed endpoint URLs change:
- Old: `https://{workspace}--open-inspect-api-create-sandbox.modal.run`
- New: `https://{workspace}--agent-coordinator-api-create-sandbox.modal.run`

**All endpoint URLs in the system must change simultaneously** — see Category C.

#### B2. `packages/modal-infra/src/web_api.py:316` — Health Check Service Name

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/modal-infra/src/web_api.py`
**Line 316**:
```python
return {"success": True, "data": {"status": "healthy", "service": "open-inspect-modal"}}
```
**Change to**:
```python
return {"success": True, "data": {"status": "healthy", "service": "agent-coordinator-modal"}}
```

#### B3. `packages/modal-infra/src/functions.py:161` — Health Check Service Name

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/modal-infra/src/functions.py`
**Line 161**:
```python
"service": "open-inspect-modal",
```
**Change to**:
```python
"service": "agent-coordinator-modal",
```

#### B4. `packages/modal-infra/src/sandbox/manager.py:395` — Snapshot Image Registry Tag

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/modal-infra/src/sandbox/manager.py`
**Line 395**:
```python
image = modal.Image.from_registry(f"open-inspect-snapshot:{config.snapshot_id}")
```
**Change to**:
```python
image = modal.Image.from_registry(f"agent-coordinator-snapshot:{config.snapshot_id}")
```
**Impact on existing snapshots**: Snapshots previously pushed as `open-inspect-snapshot:<id>` will not be found under `agent-coordinator-snapshot:<id>`. Must either:
- Option A (safe): Push new snapshots under both tags during a transition period
- Option B (breaking): Accept that old snapshots become unreachable

---

### Category C — Configuration / Env / Scripts (Affects Deploy; 🟡 Should Fix)

#### C1. `wrangler.jsonc:72` — MODAL_API_URL

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/wrangler.jsonc`
**Line 72**:
```jsonc
"MODAL_API_URL": "https://omoios--open-inspect",
```
**Change to**:
```jsonc
"MODAL_API_URL": "https://omoios--agent-coordinator",
```
**Impact**: Must match new Modal app name (B1). Requires `wrangler deploy`.

#### C2. `test/e2e/smoke-test.sh:11,42,63` — Embedded Modal URLs (3 matches)

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/test/e2e/smoke-test.sh`
- **Line 11**: `# export MODAL_API_URL="https://kivo360--open-inspect-api-create-sandbox.modal.run"`
- **Line 42**: `MODAL_HEALTH=$(curl -s --max-time 10 "https://kivo360--open-inspect-api-health.modal.run" 2>&1)`
- **Line 63**: `"https://kivo360--open-inspect-api-create-sandbox.modal.run" \`

Change all `kivo360--open-inspect` → `omoios--agent-coordinator` (or the correct workspace).

#### C3. `test/e2e/full-usage-smoke.sh:23` — Modal URL Default

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/test/e2e/full-usage-smoke.sh`
**Line 23**:
```bash
MODAL_BASE="${MODAL_BASE:-https://kivo360--open-inspect}"
```
**Change to**:
```bash
MODAL_BASE="${MODAL_BASE:-https://omoios--agent-coordinator}"
```

#### C4. `test/e2e/comprehensive-smoke.sh:30` — Modal URL Default

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/test/e2e/comprehensive-smoke.sh`
**Line 30**:
```bash
MODAL_BASE="${MODAL_BASE:-https://kivo360--open-inspect}"
```
**Change to**:
```bash
MODAL_BASE="${MODAL_BASE:-https://omoios--agent-coordinator}"
```

#### C5. `test/modal-url.test.ts:5,9,15,18,21,24` — Test URL Constants (6 matches)

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/test/modal-url.test.ts`
- **Line 5**: `const base = "https://kivo360--open-inspect";`
- **Line 9**: `"https://kivo360--open-inspect-api-create-sandbox.modal.run",`
- **Line 15**: `"https://kivo360--open-inspect-api-stop-sandbox.modal.run",`
- **Line 18**: `"https://kivo360--open-inspect-api-build-repo-image.modal.run",`
- **Line 21**: `"https://kivo360--open-inspect-api-delete-image.modal.run",`
- **Line 24**: `"https://kivo360--open-inspect-api-health.modal.run",`

Change all `kivo360--open-inspect` → `omoios--agent-coordinator`.

#### C6. `packages/deploy/src/plan.ts:85` — Deployment Label

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/deploy/src/plan.ts`
**Line 85**:
```typescript
label: "Deploy Modal data plane (open-inspect image)",
```
**Change to**:
```typescript
label: "Deploy Modal data plane (agent-coordinator image)",
```

#### C7. `packages/deploy/src/args.ts:69` — CLI Help Text

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/deploy/src/args.ts`
**Line 69**:
```typescript
modal           Modal data plane — open-inspect image (billable build)
```
**Change to**:
```typescript
modal           Modal data plane — agent-coordinator image (billable build)
```

#### C8. `packages/modal-infra/.env.example:13,42` — Example URLs (2 matches)

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/modal-infra/.env.example`
- **Line 13**: `CONTROL_PLANE_URL=https://open-inspect-control-plane.<your-subdomain>.workers.dev`
- **Line 42**: `# Example: "open-inspect-control-plane-prod.myaccount.workers.dev,localhost:8787"`

Change both from `open-inspect-*` to `agent-coordinator-*`.

---

### Category D — Tests (Affects Test Correctness; 🟡 Should Fix)

#### D1. `test_bridge_git_identity.py:174-176` — Fallback Identity Assertions

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sandbox-runtime/tests/test_bridge_git_identity.py`
- **Line 174**: `"""Fallback should use Open-Inspect noreply identity."""`
- **Line 175**: `assert FALLBACK_GIT_USER.name == "OpenInspect"`
- **Line 176**: `assert FALLBACK_GIT_USER.email == "open-inspect@noreply.github.com"`

Update assertions to match the new values in A1.

#### D2. `test_bridge_push.py:31-32,78,94` — Test Fixture URLs (4 matches)

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sandbox-runtime/tests/test_bridge_push.py`
- **Line 31**: `"remoteUrl": "https://token@github.com/open-inspect/repo.git",`
- **Line 32**: `"redactedRemoteUrl": "https://***@github.com/open-inspect/repo.git",`
- **Line 78**: `b"fatal: Authentication failed for 'https://token@github.com/open-inspect/repo.git'",`
- **Line 94**: `== "Push failed: fatal: Authentication failed for 'https://***@github.com/open-inspect/repo.git'"`

Change `open-inspect` → `agent-coordinator` in these fixture repo URLs.

#### D3. `test_setup_script.py:27,29,56` — Test Fixtures (3 matches)

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sandbox-runtime/tests/test_setup_script.py`
- **Line 27**: `"""Create .openinspect/setup.sh inside repo_path."""`
- **Line 29**: `setup_dir = repo_path / ".openinspect"`
- **Line 56**: `# repo_path exists but no .openinspect/setup.sh`

**Recommendation**: Keep as-is, matching the `.openinspect/` convention decision in A4.

#### D4. `test_start_script.py:27,29` — Test Fixtures (2 matches)

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sandbox-runtime/tests/test_start_script.py`
- **Line 27**: `"""Create .openinspect/start.sh inside repo_path."""`
- **Line 29**: `setup_dir = repo_path / ".openinspect"`

**Recommendation**: Keep as-is, matching A4.

#### D5. `test_start_script.py:112` — OPENINSPECT_BOOT_MODE Assertion

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sandbox-runtime/tests/test_start_script.py`
**Line 112**:
```python
assert env_arg["OPENINSPECT_BOOT_MODE"] == "repo_image"
```
**Recommendation**: Keep as-is, matching A5.

---

### Category E — Non-Upstream Docs (🟡 Should Fix — documentation that describes THIS project, not upstream)

#### E1. `docs/gaps-and-issues/gaps-and-issues.md:900-911` — This very entry

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/docs/gaps-and-issues/gaps-and-issues.md`
**Lines 900-911**: Reference to `__init__.py:1`, `log_config.py:2`, and other files. Should be updated once the rename is complete.

#### E2. `docs/gaps-and-issues/README.md:94` — Entry in table

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/docs/gaps-and-issues/README.md`
**Line 94**: `- `2026 old-branding` — OpenInspect name still referenced in sandbox-runtime`

Keep as-is (describes what this entry is about).

#### E3. `docs/deploying.md:15` — Deploy table

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/docs/deploying.md`
**Line 15**:
```
| **modal** | `packages/modal-infra` | `open-inspect` app + sandbox image | `modal deploy deploy.py` | Modal |
```
Change `open-inspect` → `agent-coordinator`.

#### E4. `docs/demo.md:106,117` — Demo script (2 matches)

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/docs/demo.md`
- **Line 106**: `deployed `open-inspect` app predates it. First build ≈10 min, billable:`
- **Line 117**: ``modal app logs open-inspect` (data plane), joined by `trace_id`.`,

Update both references.

#### E5. `docs/deployment-guide.md:34,35,67,69,74` — Deployment guide (5 matches)

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/docs/deployment-guide.md`
- **Line 34**: `modal app logs open-inspect          # streams supervisor + bridge + opencode logs`
- **Line 35**: `modal app logs open-inspect | grep <trace_id>   # one request, end-to-end`
- **Line 67**: `# → https://<workspace>--open-inspect-api-create-sandbox.modal.run`
- **Line 69**: `App name is `open-inspect` (`src/app.py`). Cached image layers make redeploys fast.`
- **Line 74**: `MODAL_API_URL=https://<workspace>--open-inspect     # localhost base routes by path (mock); real base uses subdomains`

Update all references to `agent-coordinator`.

#### E6. `docs/references/02-data-plane-spawn.md:227` — Snapshot reference

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/docs/references/02-data-plane-spawn.md`
**Line 227**:
```
image = modal.Image.from_registry(f"open-inspect-snapshot:{config.snapshot_id}")
```
Change to match B4.

#### E7. `docs/references/03-supervisor-bootstrap.md:3,38,60,61,68,192` — Reference doc (6 matches)

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/docs/references/03-supervisor-bootstrap.md`
- **Line 3**: mentions `.openinspect/setup.sh`, `.openinspect/start.sh` (keep — convention)
- **Line 38**: `env.OPENINSPECT_BOOT_MODE = boot_mode` (keep — matching A5)
- **Line 60**: `SETUP_SCRIPT        = '.openinspect/setup.sh'` (keep — convention)
- **Line 61**: `START_SCRIPT        = '.openinspect/start.sh'` (keep — convention)
- **Line 68**: `env.OPENINSPECT_BOOT_MODE = boot_mode` (keep — matching A5)
- **Line 192**: `env={ ...inherited..., 'OPENINSPECT_BOOT_MODE': boot_mode },` (keep — matching A5)

**Recommendation**: Keep `.openinspect/` and `OPENINSPECT_BOOT_MODE` references (matching A4/A5). Only the project-branding context ("Open-Inspect" in prose) should change, but this doc is about the supervisor bootstrap architecture, not the project name.

#### E8. `docs/handoff/session-changelog.md:40` — Handoff doc

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/docs/handoff/session-changelog.md`
**Line 40**:
```
- Deployed `open-inspect` Modal app to the **omoios** workspace (has the trace-aware image).
```
Update to `agent-coordinator` after rename.

#### E9. `docs/handoff/tier3-handoff.md:57,59,78,84` — Handoff doc (4 matches)

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/docs/handoff/tier3-handoff.md`
- **Line 57**: `4. **Point the deployed Worker at omoios** (it currently targets `kivo360--open-inspect`,`
- **Line 59**: `- set `wrangler.jsonc` `vars.MODAL_API_URL=https://omoios--open-inspect`, and`
- **Line 78**: `- Data plane: `modal profile activate omoios && modal app logs open-inspect | grep <trace_id>`.`
- **Line 84**: `- omoios Modal app: `https://omoios--open-inspect-*.modal.run` (has the trace-aware image).`

Update all references.

#### E10. `docs/design/environments-implementation-plan.md:41,48,127` — Design doc (3 matches)

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/docs/design/environments-implementation-plan.md`
- **Line 41**: `.openinspect/setup.sh`, not `environment_profile.setupCommands`. And **repo-image boots`
- **Line 48**: `.openinspect/setup.sh`, and the warm-image producer is broken + duplicated.`
- **Line 127**: `recipe instead of only the repo's `.openinspect/setup.sh`. **Verify:** unit-test the request`

**Recommendation**: Keep — these describe the `.openinspect/` hook convention (A4).

#### E11. `packages/modal-infra/src/app.py:81,105` — Docstring example URLs (2 matches)

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/modal-infra/src/app.py`
- **Line 81**: `Example: "open-inspect-control-plane-prod.myaccount.workers.dev,localhost:8787"`
- **Line 105**: `"open-inspect-control-plane-prod.myaccount.workers.dev,localhost:8787"`

Change `open-inspect-` → `agent-coordinator-`.

#### E12. `packages/modal-infra/src/sandbox/manager.py:364` — Comment

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/modal-infra/src/sandbox/manager.py`
**Line 364**:
```python
# additively, AFTER the repo .openinspect/setup.sh hook. Only present for
```
**Recommendation**: Keep — describes the hook convention (A4).

#### E13. `packages/modal-infra/DEVIATIONS.md` — Multiple references (5+ matches)

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/modal-infra/DEVIATIONS.md`
- **Line 55**: `| `open-inspect-modal` | `agent-coordinator-modal` | Align with target project name |`
- **Line 56**: `| sibling dep `open-inspect-sandbox-runtime` | `agent-coordinator-sandbox-runtime` | Align with target project name |`
- **Line 94**: `Unlike `sandbox-runtime`, the `open-inspect` → `agent-coordinator` rename was`
- **Lines 98-101**: Todo list items referencing `open-inspect`
- **Line 115**: `- [ ] Source-level `open-inspect` → `agent-coordinator` rename`

Update these to reflect the current state and mark completed items.

#### E14. `packages/sandbox-runtime/DEVIATIONS.md:22-23` — Deviations doc

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sandbox-runtime/DEVIATIONS.md`
- **Line 22**: `| `name` | `open-inspect-sandbox-runtime` | `agent-coordinator-sandbox-runtime` |` — Historical, keep as-is.
- **Line 23**: `| `description` | Provider-agnostic sandbox runtime for Open-Inspect coding agent | ...`

Update line 23 to reference `agent-coordinator`.

#### E15. `packages/modal-infra/README.md:15` — Project README

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/modal-infra/README.md`
**Line 15**: Not directly an OpenInspect reference, but the overall README should be checked for any remaining `open-inspect` references in examples.

---

### Category F — Upstream Reference Docs (Vendored Copies; 🟢 Leave as-is)

These are **vendored copies of upstream OpenInspect documentation** in `docs/upstream-reference/`. They reference `@open-inspect/*` packages, `open-inspect` URLs, and `open-inspect` project names extensively — 42 total matches across 6 files:

| File | Match Count |
|------|-------------|
| `docs/upstream-reference/GETTING_STARTED.md` | 23 |
| `docs/upstream-reference/SETUP_GUIDE.md` | 12 |
| `docs/upstream-reference/HOW_IT_WORKS.md` | 8 |
| `docs/upstream-reference/shadcn-ui-integration-plan.md` | 5 |
| `docs/upstream-reference/IMAGE_PREBUILD.md` | 3 |
| `docs/upstream-reference/adr/0002-shared-session-contracts-and-correlation-boundary.md` | 1 |

**Recommendation**: Leave as-is. These are reference copies of the upstream project. If the intent is to maintain adapted docs, a separate pass should rewrite them entirely rather than doing find-and-replace.

---

## 3. Rename Decisions

| Reference | Decision | Rationale |
|-----------|----------|-----------|
| `FALLBACK_GIT_USER` identity | **Rename** | Commits should show `agent-coordinator` |
| `.openinspect/` hook paths | **Keep** | Breaking change for consumer repos |
| `OPENINSPECT_BOOT_MODE` env var | **Keep** | Consistency with `.openinspect/` hooks |
| `modal.App("open-inspect")` | **Rename** | Changes deployed identity |
| `open-inspect-snapshot:` image tag | **Rename** | Align with new app name |
| `"service": "open-inspect-modal"` | **Rename** | Cosmetic but descriptive |
| `wrangler.jsonc` API URL | **Rename** | Must match Modal app name |
| Source code docstrings ("Open-Inspect") | **Rename** | Clean branding |
| Plugin JS file headers | **Rename** | Clean branding |
| Skill SKILL.md files | **Rename** | Clean branding |
| Test URLs referencing `open-inspect` repo | **Rename** | Match updated convention |
| Test fixtures with `.openinspect/` | **Keep** | Match the convention choice |
| Upstream reference docs | **Keep as-is** | Vendored copies of upstream |
| Handoff / session-changelog docs | **Rename** | Reference current project state |
| Deployment guide | **Rename** | Reference current project state |
| Reference docs (02, 03) | **Selective** | Rename project-context references; keep hook convention refs |

---

## 4. Execution Plan: Two-Phase Approach

### Phase 1: Source Code + Config (🔴 No Modal Deploy Required)

These are changes that don't change the deployed Modal app identity:

| # | File | Line(s) | Change | Risk |
|---|------|---------|--------|------|
| 1 | `packages/sandbox-runtime/src/.../bridge.py` | 38 | `"OpenInspect"` → `"agent-coordinator"`, email domain | Low — git commit author |
| 2 | `packages/sandbox-runtime/src/.../bridge.py` | 2083 | argparse `description` | None — --help text |
| 3 | `packages/sandbox-runtime/src/.../__init__.py` | 1 | Module docstring | None |
| 4 | `packages/sandbox-runtime/src/.../log_config.py` | 2 | Module docstring | None |
| 5 | `packages/sandbox-runtime/src/.../auth/__init__.py` | 1 | Module docstring | None |
| 6 | `packages/sandbox-runtime/src/.../plugins/inspect-plugin.js` | 2 | File header comment | None |
| 7 | `packages/sandbox-runtime/src/.../plugins/codex-auth-plugin.js` | 2 | File header comment | None |
| 8 | `packages/sandbox-runtime/src/.../skills/agent-browser/SKILL.md` | 24 | "Open-Inspect" → "agent-coordinator" | None |
| 9 | `packages/sandbox-runtime/src/.../skills/upload-screenshot/SKILL.md` | 3,9 | "Open-Inspect" → "agent-coordinator" | None |
| 10 | `packages/sandbox-runtime/src/.../skills/visual-verification/SKILL.md` | 9 | "Open-Inspect" → "agent-coordinator" | None |
| 11 | `src/lib/logger.ts` | 8 | Comment `@open-inspect/shared` | None |
| 12 | `packages/deploy/src/plan.ts` | 85 | Label `open-inspect image` | None |
| 13 | `packages/deploy/src/args.ts` | 69 | Help text `open-inspect image` | None |
| 14 | `packages/modal-infra/src/app.py` | 2 | Docstring | None |
| 15 | `packages/modal-infra/src/functions.py` | 2 | Docstring | None |
| 16 | `packages/modal-infra/src/images/base.py` | 2 | Docstring | None |
| 17 | `packages/modal-infra/src/auth/__init__.py` | 1 | Docstring | None |
| 18 | `packages/sandbox-runtime/tests/test_bridge_git_identity.py` | 174-176 | Assertions + docstring | Low — test assertion |
| 19 | `packages/sandbox-runtime/tests/test_bridge_push.py` | 31-32,78,94 | Fixture repo URLs | Low — test fixture |
| 20 | `packages/modal-infra/DEVIATIONS.md` | multiple | Update checklist | None — docs |
| 21 | `packages/sandbox-runtime/DEVIATIONS.md` | 23 | Description field | None — docs |
| 22 | `packages/modal-infra/.env.example` | 13,42 | Example URLs | None — docs |
| 23 | `docs/demo.md` | 106,117 | App name references | None — docs |
| 24 | `docs/deploying.md` | 15 | Deploy table | None — docs |
| 25 | `docs/deployment-guide.md` | 34,35,67,69,74 | App name + URL refs | None — docs |
| 26 | `docs/handoff/session-changelog.md` | 40 | App name reference | None — docs |
| 27 | `docs/handoff/tier3-handoff.md` | 57,59,78,84 | Modal URL refs | None — docs |
| 28 | `packages/modal-infra/src/app.py` | 81,105 | Docstring example URLs | None — docs |
| 29 | `docs/gaps-and-issues/gaps-and-issues.md` | 900-911 | This entry's reference list | None — self-referential |

### Phase 2: Modal Identity Change (🔴 Requires Coordinated Deploy)

These changes alter the **deployed Modal app identity**, which changes every API endpoint URL. All must be applied in a single commit + deploy cycle:

| # | File | Line(s) | Change | Coordinated With |
|---|------|---------|--------|------------------|
| 1 | `packages/modal-infra/src/app.py` | 24 | `modal.App("open-inspect")` → `modal.App("agent-coordinator")` | `wrangler.jsonc` |
| 2 | `packages/modal-infra/src/web_api.py` | 316 | `"service": "open-inspect-modal"` → `"agent-coordinator-modal"` | — |
| 3 | `packages/modal-infra/src/functions.py` | 161 | `"service": "open-inspect-modal"` → `"agent-coordinator-modal"` | — |
| 4 | `packages/modal-infra/src/sandbox/manager.py` | 395 | `f"open-inspect-snapshot:{...}"` → `f"agent-coordinator-snapshot:{...}"` | Snapshot availability |
| 5 | `wrangler.jsonc` | 72 | `https://omoios--open-inspect` → `https://omoios--agent-coordinator` | Modal app name |
| 6 | `test/e2e/smoke-test.sh` | 11,42,63 | Update 3 URLs | Deployment |
| 7 | `test/e2e/full-usage-smoke.sh` | 23 | Update URL default | Deployment |
| 8 | `test/e2e/comprehensive-smoke.sh` | 30 | Update URL default | Deployment |
| 9 | `test/modal-url.test.ts` | 5,9,15,18,21,24 | Update 6 URLs | Deployment |

**Phase 2 deploy order**:
1. Commit all changes in Phase 1 + Phase 2
2. `modal deploy deploy.py` (creates new `agent-coordinator` app; retains `open-inspect` app as long as snapshots reference it)
3. Push new snapshots (re-tagging under `agent-coordinator-snapshot:`)
4. `wrangler deploy` (updates `MODAL_API_URL` to new endpoint)
5. Run smoke tests against new URLs
6. Retire old `open-inspect` Modal app once all snapshots migrated

---

## 5. Deployment Considerations

### 5.1 Modal App Name Change is Breaking

When `modal.App("open-inspect")` → `modal.App("agent-coordinator")`:
- **Old URLs stop working**: `https://{workspace}--open-inspect-api-create-sandbox.modal.run` becomes unreachable after the old app is stopped
- **New URLs start working**: `https://{workspace}--agent-coordinator-api-create-sandbox.modal.run`
- **Existing sandboxes**: Any sandbox running under the old app name continues until it shuts down. New sandboxes use the new app.
- **Snapshots**: Existing snapshots are tagged `open-inspect-snapshot:<id>`. The rename in `manager.py:395` means the system looks for `agent-coordinator-snapshot:<id>`. Old snapshots become unreachable unless re-tagged.

### 5.2 Snapshot Migration Strategy

Before deploying Phase 2:
```bash
# List existing snapshots
modal snapshot list open-inspect

# Re-tag each under the new name (modal doesn't have a re-tag command,
# so this requires pushing a new snapshot from the old one)
# OR: Temporarily accept stale snapshots, warm-sandbox from scratch
```

**Simpler option**: Accept that old snapshots are orphaned. Warm pools and fresh sandboxes work immediately. This is acceptable if snapshot usage is low.

### 5.3 Hook Convention Risk

The `.openinspect/` directory convention and `OPENINSPECT_BOOT_MODE` env var are **not being renamed** because:
- Consumer repos use `.openinspect/setup.sh` and `.openinspect/start.sh`
- Renaming would be a breaking change for every repo using this platform
- The `.openinspect/` name is a directory convention, not a project branding issue

### 5.4 Skill SKILL.md Updates Are Non-Breaking

The 3 skill files (agent-browser, upload-screenshot, visual-verification) mention "Open-Inspect session" in documentation visible to users inside sandbox sessions. These can be updated independently — they ship inside the Modal image, so they take effect on the next `modal deploy`.

### 5.5 Plugin JS File Headers

The two plugin JS files (`inspect-plugin.js`, `codex-auth-plugin.js`) have "Open-Inspect" in their header comments. These are OpenCode plugins that ship inside the sandbox image. Renaming requires a Modal image rebuild but no control-plane change.

### 5.6 Rollback Plan

If the rename causes issues:
1. Keep the old `open-inspect` Modal app running (don't delete it)
2. Revert `wrangler.jsonc:72` to the old URL
3. Re-deploy the control plane
4. The old app continues handling requests while you debug

---

## 6. Verification Steps

| # | Phase | Check | Method |
|---|-------|-------|--------|
| 1 | 1 | Source grep clean | `grep -rn "OpenInspect\|open-inspect\|openinspect" packages/sandbox-runtime/src/ --include='*.py' --include='*.js' --include='*.md'` — should return zero matches for changed items (excludes `.openinspect/` and `OPENINSPECT_BOOT_MODE`) |
| 2 | 1 | Tests pass | `cd packages/sandbox-runtime && uv run pytest` — all pass, especially git identity and push tests |
| 3 | 1 | TypeScript tests pass | `npm test` — logger and deploy tests pass |
| 4 | 2 | Modal deploy succeeds | `modal deploy deploy.py` — creates `agent-coordinator` app |
| 5 | 2 | Health endpoint responds | `curl https://omoios--agent-coordinator-api-health.modal.run` — returns `{"service": "agent-coordinator-modal"}` |
| 6 | 2 | wrangler deploy succeeds | `npm run deploy` — control plane uses new URLs |
| 7 | 2 | Smoke tests pass | `bash test/e2e/smoke-test.sh` — creates sandbox, runs task |
| 8 | 2 | Old app still reachable | `modal app list` — `open-inspect` still listed (for rollback) |

---

## 7. Summary of All Changes

### Phase 1 (Source, no deploy — 29 changes across 24 files)

| File | Lines | Change |
|------|-------|--------|
| `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bridge.py` | 38 | `FALLBACK_GIT_USER` name + email |
| `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bridge.py` | 2083 | Argparse description |
| `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/__init__.py` | 1 | Docstring |
| `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/log_config.py` | 2 | Docstring |
| `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/auth/__init__.py` | 1 | Docstring |
| `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/plugins/inspect-plugin.js` | 2 | Header comment |
| `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/plugins/codex-auth-plugin.js` | 2 | Header comment |
| `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/skills/agent-browser/SKILL.md` | 24 | Prose "Open-Inspect" |
| `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/skills/upload-screenshot/SKILL.md` | 3,9 | Description + prose |
| `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/skills/visual-verification/SKILL.md` | 9 | Prose "Open-Inspect" |
| `src/lib/logger.ts` | 8 | Comment |
| `packages/deploy/src/plan.ts` | 85 | Label string |
| `packages/deploy/src/args.ts` | 69 | Help text |
| `packages/modal-infra/src/app.py` | 2 | Docstring |
| `packages/modal-infra/src/app.py` | 81,105 | Example URLs |
| `packages/modal-infra/src/functions.py` | 2 | Docstring |
| `packages/modal-infra/src/images/base.py` | 2 | Docstring |
| `packages/modal-infra/src/auth/__init__.py` | 1 | Docstring |
| `packages/sandbox-runtime/tests/test_bridge_git_identity.py` | 174-176 | Assertions + docstring |
| `packages/sandbox-runtime/tests/test_bridge_push.py` | 31-32,78,94 | Test fixtures |
| `packages/modal-infra/DEVIATIONS.md` | multiple | Update checklist |
| `packages/sandbox-runtime/DEVIATIONS.md` | 23 | Description field |
| `packages/modal-infra/.env.example` | 13,42 | Example URLs |
| `docs/deploying.md` | 15 | Deploy table |
| `docs/demo.md` | 106,117 | App name |
| `docs/deployment-guide.md` | 34,35,67,69,74 | App name + URLs |
| `docs/handoff/session-changelog.md` | 40 | App name |
| `docs/handoff/tier3-handoff.md` | 57,59,78,84 | Modal URLs |
| `docs/gaps-and-issues/gaps-and-issues.md` | 900-911 | Self-reference |

### Phase 2 (Changes deployed identity — 9 changes across 7 files)

| File | Lines | Change |
|------|-------|--------|
| `packages/modal-infra/src/app.py` | 24 | `modal.App("open-inspect")` → `"agent-coordinator"` |
| `packages/modal-infra/src/web_api.py` | 316 | `"service": "open-inspect-modal"` |
| `packages/modal-infra/src/functions.py` | 161 | `"service": "open-inspect-modal"` |
| `packages/modal-infra/src/sandbox/manager.py` | 395 | `"open-inspect-snapshot"` → `"agent-coordinator-snapshot"` |
| `wrangler.jsonc` | 72 | `MODAL_API_URL` value |
| `test/e2e/smoke-test.sh` | 11,42,63 | 3 URL hardcodes |
| `test/e2e/full-usage-smoke.sh` | 23 | URL default |
| `test/e2e/comprehensive-smoke.sh` | 30 | URL default |
| `test/modal-url.test.ts` | 5,9,15,18,21,24 | 6 URL hardcodes |

### Deferred / Keep As-Is

| Reference | Reason |
|-----------|--------|
| `.openinspect/` hook paths (entrypoint.py, tests, comments) | Breaking change for consumer repos |
| `OPENINSPECT_BOOT_MODE` env var (entrypoint.py, tests) | Consistency with `.openinspect/` hooks |
| `docs/upstream-reference/*.md` (6 files, 42 matches) | Vendored upstream copies |
| `docs/references/03-supervisor-bootstrap.md` (hook references) | Architecture doc describing convention |
| Test fixtures with `.openinspect/` paths | Match the convention choice |

---

## 8. Open Questions

1. **Git identity**: What should `FALLBACK_GIT_USER` be? Options: `"agent-coordinator"` / `"Agent Coordinator"` / remove fallback entirely.
2. **Upstream docs**: Should `docs/upstream-reference/` be removed entirely to avoid confusion, or kept as a reference? Currently they document `@open-inspect/*` workflows that no longer exist in this repo.
3. **Skill SKILL.md messaging**: The 3 skill files mention "Open-Inspect session" — should this become "agent-coordinator session" or something more generic like "the current coding session"?
4. **`.openinspect/` long-term**: Is there a plan to eventually deprecate `.openinspect/` in favor of `.agent-coordinator/`? This would require a migration period where both directories are checked.
5. **Modal app name version**: Should the Modal app name include a deployment environment, e.g. `agent-coordinator-prod` vs `agent-coordinator-dev`? Currently there's just one app.
