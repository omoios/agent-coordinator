# Design & Roadmap — Sandbox Provider Adapter

## Design Decisions

1. **Interface first, adapter second** — Define `SandboxProvider` interface and the `SandboxHandle`/`SandboxCreateInput`/`SandboxCommand` types before extracting the Modal adapter. This avoids Modal-specific abstractions leaking into the interface.
2. **AgentRunContract is the seam** — The contract is what every provider receives. Define it first, then the interface. This ensures any provider can be swapped without changing the contract.
3. **Lifecycle states are additive** — Add states without removing existing ones. Old code that checks for `'running'` continues to work; new code can check for `'booting'` or `'cleanup_pending'`.
4. **Agent Controller = optional later** — Heartbeat monitoring and orphan cleanup can be added after the adapter and contract exist. Start without it.

## Work Plan

### Wave 1: SandboxProvider Interface (Large — ~2 weeks)

**Depends on**: Phase 2 (env profiles — doSpawn reads profile). Env profiles affect how create() is called.

```
1. Define types:
   - SandboxProvider interface { create, sendCommand, stop, destroy, getStatus }
   - SandboxCreateInput { runId, contractRef, runToken, baseImage?, setup?, envVars?, ... }
   - SandboxHandle { providerId, sandboxId, runtimeUrl, createdAt }
   - SandboxCommand { type, payload }
   - SandboxStatus { status, lastHeartbeat, resources? }
2. Extract ModalAdapter implements SandboxProvider
   - Move Modal-specific logic from session-do.ts to modal-adapter.ts
3. Refactor doSpawn to call provider.create() instead of Modal direct
4. Add tests: Modal adapter integration test, stub adapter compiles
```

### Wave 2: Signed AgentRunContract (Medium — ~1 week)

**Depends on**: Wave 1 (contract is referenced in create input).

```
1. Copy Zod schema from agent-run-contract skill to src/lib/agent-run-contract.ts
2. At spawn time: build contract, sign with control plane secret (HMAC)
3. Pass contract reference + run token to sandbox (via create input)
4. Add bootstrap endpoint: POST /internal/runs/:id/bootstrap
   - Verify run token
   - Return full signed contract
   - Return credentials (gateway URL + virtual key, GitHub token)
   - Return policies and environment profile
5. Add verification in bridge.py: sandbox fetches and verifies contract
6. Add tests: contract built and signed correctly, bootstrap returns contract,
   tampered contract rejected
```

### Wave 3: Full Lifecycle States (Medium — ~3 days)

**Depends on**: Wave 1 (lifecycle states live in the provider types).

```
1. Add states: queued, allocating, booting, bootstrapping, awaiting_approval, 
   cancelling, cleanup_pending, destroyed
2. Wire transitions:
   - Before spawn: queued → allocating → booting
   - After spawn ack: bootstrapping → running
   - Approval needed: running → awaiting_approval → running
   - Cancel: running → cancelling → cleanup_pending → destroyed
3. Wire credential revocation on cleanup_pending → destroyed
4. Add tests: state machine transitions, cleanup revokes tokens
```

### Wave 4: Command Channel Approvals (Medium — ~3 days)

**Depends on**: Wave 2 (contract needs command channel commands defined).

```
1. Add command types: approve, reject, run_command
2. Wire approve/reject to existing approval model
3. Add sandbox-side handlers in bridge.py
4. Wire UI buttons to send commands
5. Add tests: approve command reaches sandbox, reject command reaches sandbox
```

### Wave 5: Agent Controller + Warm/Snapshot (Medium — ~1 week)

**Depends on**: Wave 1 (controller needs provider interface).

```
1. Create thin AgentController:
   - Uses provider.getStatus() for heartbeat monitoring
   - Detects orphans (no heartbeat for N seconds)
   - Triggers cleanup on timeout
2. Wire snapshot restore:
   - Add session-do handler for restore-from-snapshot
   - Pass environment_profile + secrets to restore
3. Add tests: heartbeat timeout triggers cleanup, snapshot restore works
```

## Effort Summary

| Wave | Effort | Parallel With |
|------|--------|---------------|
| Wave 1: Provider interface | ~2 weeks | Governance Wave 3-4 |
| Wave 2: Signed contract | ~1 week | Env runtime Wave 2 |
| Wave 3: Lifecycle states | ~3 days | Governance Wave 5 |
| Wave 4: Command approvals | ~3 days | After Wave 2 |
| Wave 5: Controller + snapshots | ~1 week | After Wave 1 |
| **Total** | **~5 weeks** | (with parallelization: ~3 weeks wall clock) |
