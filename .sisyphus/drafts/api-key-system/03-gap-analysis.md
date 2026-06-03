# Gap Analysis — API Key System

## Gap 1: No restrictions_json (Large — ~1 week)

**Severity**: High — keys have no repo allowlist, env restriction, or agent-mode controls.

**Root cause**: Better Auth `apikey` row has no columns for restrictions. The `permissions` field handles scopes but not per-key resource restrictions.

**Current evidence**:
- `src/db/auth-schema.ts:103-136` — no `restrictions` column
- `src/index.ts:~L406-490` — self-mint doesn't accept or store restrictions
- No enforcement point at spawn

**Fix direction**: Add `restrictions_json` to apikey model (via Better Auth metadata or sidecar D1 table). Enforce at the spawn safety gate.

## Gap 2: No limits_json (Medium — ~3 days)

**Severity**: Medium — no per-run budget or concurrency cap.

**Root cause**: Same as Gap 1 — no column, no enforcement.

**Current evidence**:
- `src/lib/auth.ts` — no limits concept
- `src/do/session-do.ts` — spawn doesn't check budget

**Fix direction**: Add `limits_json` alongside `restrictions_json`. Enforce per-run budget before spawn. Track concurrency against cap.

## Gap 3: No Ordered Safety Gate (Large — ~1 week)

**Severity**: Critical — spawn path skips steps 4-13 of the run-creation safety checklist.

**Root cause**: The spawn path (`src/index.ts -> session-do.ts`) was built incrementally and never had a unified gate function.

**Current evidence**:
- `src/index.ts:596-685` — spawn creates session, checks repo entitlement, then delegates to DO
- `src/do/session-do.ts:1440-1496` — doSpawn mints tokens, starts sandbox
- No scope check, no restriction check, no budget check
- `checklists/run-creation-safety-checklist.md` defines the 13-step ordered gate

**Fix direction**: Create `src/lib/run-safety-gate.ts` implementing the checklist. Invoke before `doSpawn`.

## Gap 4: No Key Lifecycle (Medium — ~3 days)

**Severity**: Medium — no suspended/revoked states, no revocation cascade.

**Root cause**: Better Auth apikey has `expiresAt` but no lifecycle status column.

**Current evidence**:
- `active` is the only effective state (keys are either active or deleted)
- `src/index.ts` — no revoke endpoint
- `src/lib/auth.ts` — no lifecycle hooks

**Fix direction**: Add status field. Add revoke endpoint. Implement cascade.

## Gap 5: No Key Templates (Small — ~2 days)

**Severity**: Low — nice-to-have for product completeness.

**Root cause**: No key template concept in the design implementation.

**Fix direction**: Define presets for read-only, draft PR, CI repair, eval runner keys. Each with predefined scopes and restrictions.

## Gap 6: Missing Scopes (Small — ~1 day)

**Severity**: Medium — GitHub-action scopes (`repos:*`, `approve`, `evals:*`) not in `KNOWN_SCOPES`.

**Current evidence**: `src/lib/require-scope.ts` — no `repos:`, `approve`, `evals:*` scopes.

**Fix direction**: Add to `KNOWN_SCOPES` for future use. Wire when the corresponding features exist.
