# Gap Analysis — Sandbox Provider Adapter

## Gap 1: No SandboxProvider Interface (Large — ~2 weeks)

**Severity**: High — Modal hardwired throughout `session-do.ts`. Adding a second provider requires rewriting the DO spawn path.

**Root cause**: The spawn path was built with Modal as the only provider, without abstracting the provider contract.

**Current evidence**:
- `src/do/session-do.ts:~L1511-1677` — `doSpawn` has Modal-specific `createConfig`, Modal snake_case field names
- `src/lib/modal.ts` — thin wrap, no abstraction
- `pg/schema.ts:58` — comment: "hardwired until Slice 7"

**Fix direction**:
- Define `SandboxProvider` interface: `create/sendCommand/stop/destroy/getStatus`
- Extract Modal adapter as first implementation
- Refactor `doSpawn` to call the interface
- Write integration test proving a second (stub) adapter compiles

## Gap 2: No Signed AgentRunContract (Medium — ~1 week)

**Severity**: High — sandbox cannot verify the authenticity of the run configuration.

**Root cause**: Zod schema exists in the `agent-run-contract` skill but is not in `src/lib/`, not built at spawn, not signed, not verified.

**Current evidence**:
- `.claude/skills/agent-run-contract/SKILL.md` — defines Zod schema
- Not copied to `src/lib/agent-run-contract.ts`
- `src/do/session-do.ts:1511-1524` — createConfig has no contract concept

**Fix direction**:
- Copy Zod schema to `src/lib/agent-run-contract.ts`
- Build contract at spawn time, sign with control plane secret
- Pass contract reference + run token to sandbox
- Sandbox fetches + verifies contract on bootstrap

## Gap 3: Incomplete Lifecycle States (Medium — ~3 days)

**Severity**: Medium — cannot represent pre-run or cleanup states without `queued`/`allocating`/`cleanup_pending`/`destroyed`.

**Current evidence**:
- `session-do.ts:43-51` — only `running`, `completed`, `failed`, `timed_out`
- Design expects: 15 states including `queued`, `allocating`, `booting`, `awaiting_approval`, `cancelling`, `cleanup_pending`, `destroyed`

**Fix direction**: Add missing states. Wire transitions (e.g., `booting` → `running`, `cancelling` → `cleanup_pending` → `destroyed`).

## Gap 4: No Command Channel Approvals (Medium — ~3 days)

**Severity**: Medium — `approve`/`reject`/`run_command` commands exist in design but not in implementation.

**Current evidence**:
- `packages/sandbox-runtime/src/bridge.py:548-616` — has ack flow for start/cancel
- No `approve`/`reject`/`run_command` on either side

**Fix direction**: Add command types to bridge protocol. Wire approval UI buttons to send commands.

## Gap 5: No Agent Controller (Large — ~1 week)

**Severity**: Medium — orphan cleanup and lifecycle transitions lack a centralized owner.

**Current evidence**:
- No controller service exists
- Cleanup responsibility lives in the DO
- No heartbeat monitor, no orphan detection

**Fix direction**: Create a thin controller (can be a DO or a scheduled cron) that monitors heartbeats from all sandboxes, detects orphans, and triggers cleanup.

## Gap 6: Warm/Snapshot/Restore Unwired (Medium — ~3 days)

**Severity**: Low — Modal endpoints exist, control plane doesn't use them.

**Current evidence**:
- `packages/modal-infra/src/web_api.py:230,307,406` — snapshot/restore endpoints exist
- `src/do/session-do.ts:661-672` — snapshot via WS, but never restored
- Warm pools are dead from the control plane

**Fix direction**: Wire restore-to-resume in the DO. Add warm-pool management as a future optimization.
