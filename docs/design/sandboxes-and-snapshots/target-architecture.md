# Target Architecture — Sandboxes & Snapshots

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.

> Deep design reference. Read `./README.md` first for context and the gap matrix.
> Execution lives in `.sisyphus/plans/sandboxes-and-snapshots-plan.md`.

The control plane is TypeScript (Cloudflare Worker + `SessionDO`). The data plane
is Python (`packages/modal-infra` + `packages/sandbox-runtime`). All new
abstractions land in the **control plane**; the Modal side already has the
primitives and is wrapped, not rewritten.

---

## 1. AgentRunContract (the portable run description)

Replaces the ad-hoc `createConfig` object (`src/do/session-do.ts:1511-1524`). One
typed shape that every provider adapter consumes and every sandbox resolves
against. Per `12-data-models/run-contracts.md`.

```ts
// src/lib/run-contract.ts (new)
export interface AgentRunContract {
  schemaVersion: 1;
  tenantId: string;          // organizationId
  workspaceId: string;       // sessionId (or future workspace)
  runId: string;             // first-class run id (currently absent)
  repo: { owner: string; name: string; baseBranch: string };
  environment?: {            // references an environment_profile once that entity exists
    id?: string; name?: string;
  };
  model: { alias: string; provider: string | null };
  policy: {                  // what the run is allowed to do (fail-closed defaults)
    agentMode: "read_only" | "draft_pr" | "open_pr";
    allowNetwork: boolean;
    requireApprovalFor: string[];
  };
  observability: { traceId: string; controlPlaneUrl: string };
  callbacks: { eventsWs: string; contractFetchUrl?: string };
  metadata?: Record<string, string>;
}
```

Delivery, phased:
- **P1 (inline):** the DO builds the contract and the adapter passes it to the
  provider. Secret material is NOT in the contract — secrets stay on the
  provider-specific env path (and, later, the gateway).
- **P8 (signed reference):** the sandbox receives only `{ runId, contractFetchUrl,
  runToken }`; the agent fetches the full contract from an internal control-plane
  endpoint, HMAC-signed. This isolates the internal DB shape from the sandbox and
  enables provider-agnostic bootstrap (`provider-adapters.md` "provider-independent
  start").

`runId` is new and load-bearing: it keys snapshots, retention, audit, and (later)
the run token. It is generated at spawn and stored on the DO `session`/`sandbox_state`.

> Cross-dep: `environment.id` references `environment_profiles.id` from the
> secrets-and-environments plan; until that lands, carry `environment.name` inline.

---

## 2. SandboxProvider interface

The seam. Commands to a running sandbox already flow over the outbound WS hub
(sandbox dials in), so `sendCommand` is **not** a provider concern here — the
interface is about *lifecycle*.

```ts
// src/lib/sandbox/provider.ts (new)
export interface SandboxHandle {
  sandboxId: string;            // control-plane id
  providerObjectId: string;     // provider-opaque (Modal object id, container id, …)
  codeServerUrl?: string;
  codeServerPassword?: string;
  ttydUrl?: string;
  tunnelUrls?: string[];
}

export interface SnapshotRef {
  provider: string;             // "modal"
  imageId: string;              // Modal Image id from snapshot_filesystem()
  runId: string;
  takenAt: number;
  reason: SnapshotReason;
}

export type SnapshotReason =
  | "inactivity" | "pre_timeout" | "execution_complete" | "manual";

export interface SandboxProvider {
  readonly name: string;
  create(contract: AgentRunContract, opts: CreateOpts): Promise<SandboxHandle>;
  restore(contract: AgentRunContract, snapshot: SnapshotRef, opts: CreateOpts): Promise<SandboxHandle>;
  snapshot(handle: SandboxHandle, reason: SnapshotReason): Promise<SnapshotRef>;
  stop(handle: SandboxHandle): Promise<void>;
  destroy(handle: SandboxHandle): Promise<void>;
  getStatus(handle: SandboxHandle): Promise<SandboxLifecycleState>;
}
```

`CreateOpts` carries the non-contract runtime bits the Modal payload needs today:
`sandboxAuthToken`, `cloneToken`, `userEnvVars`, `timeoutSeconds`,
`codeServerEnabled`, `settings`, `repoImageId`.

### ModalProvider (first adapter)

`src/lib/sandbox/modal-provider.ts` absorbs **everything Modal-specific** currently
inline in the DO:
- snake_case payload mapping (from `session-do.ts:1511-1524`),
- `generateModalToken` + `modalCorrelationHeaders` + `modalEndpointUrl`,
- the HTTP calls: `create→api_create_sandbox`, `restore→api_restore_sandbox`,
  `snapshot→api_snapshot_sandbox`, `stop→api_stop_sandbox`,
  `destroy→api_stop_sandbox` (Modal terminates), `getStatus→` (poll/derive).

After extraction the DO holds **zero** Modal vocabulary; `doSpawn` calls
`this.provider.create(contract, opts)`.

### Provider selection

```ts
// src/lib/sandbox/registry.ts
function selectProvider(env, contract): SandboxProvider
```
Default from `env.SANDBOX_PROVIDER` (`"modal"`); overridable per-run via a
`contract.metadata.provider` field. A second adapter (even a stub) must compile
against the interface to prove the seam (P8).

---

## 3. Snapshot capture + id semantics

### The collision to fix
- `snapshot_id` (DO `sandbox_state`, `session-do.ts:162`) currently stores the
  **OpenCode session id** from the `snapshot_ready` WS event (`:526-531`) —
  conversation state.
- `snapshot_image_id` (`:163`) is a **Modal image id**, written/read only by the
  repo-image-build cron (`cron/repo-image-build.ts:266`).
- Modal's filesystem snapshot (`take_snapshot` → `image_id`) is **never stored**.

### Target
Rename for clarity and wire capture:
- `opencode_session_id` ← the OpenCode session (conversation) id (was `snapshot_id`).
- `fs_snapshot_image_id` ← the Modal filesystem image id used for resume.
- `repo_image_id` ← prebuilt repo image (cron) — unchanged role.

Capture flow (DO):
```
trigger (inactivity | pre_timeout | execution_complete)
  -> provider.snapshot(handle, reason)            // → api_snapshot_sandbox → image_id
  -> store SnapshotRef (fs_snapshot_image_id, runId, reason, takenAt)
  -> apply retention policy (§5)
  -> mark lifecycle state
```

Status type fix: add `snapshotting` (currently used at `:672` but absent from the
`SandboxState` union at `:45`) and the new lifecycle states (§6).

---

## 4. Restore-to-resume

`doSpawn` becomes **restore-or-create**:

```
on spawn for an existing session:
  ref = latestValidSnapshot(runId/session)
  if ref && provider.name === ref.provider && !ref.expired:
    handle = provider.restore(contract, ref, opts)   // RESTORED_FROM_SNAPSHOT=true → skip git clone
  else:
    handle = provider.create(contract, opts)          // cold path (current behavior)
  on restore failure: log, fall back to provider.create(...)
```

Modal's `restore_from_snapshot` (`manager.py:590`) already sets
`RESTORED_FROM_SNAPSHOT=true` and skips clone; the adapter just calls
`api_restore_sandbox` with `snapshot_image_id` + the contract-derived
`session_config`. Restore must **re-fetch current secrets** (do not trust the
snapshot's baked-in env) — this aligns with the multi-tenant plan's restore
re-fetch requirement; coordinate so both target the adapter.

Edge cases to handle: snapshot from a different provider (cold create), expired
snapshot (cold create), restore returns unhealthy (terminate + cold create), repo
moved/branch diverged (cold create).

---

## 5. Snapshot retention / GC

Modal images "persist indefinitely" (`web_api.py:322`) — without a policy they
leak and cost. Add a retention module + metadata.

Policy (defaults; decision #3):
- Keep the **last 1** valid filesystem snapshot per session.
- **TTL 7 days** since `takenAt`.
- **Delete on session archive/stop** (final-state cleanup).
- Superseded snapshots deleted on the next successful capture.

Mechanism: a `snapshot_ledger` (DO SQLite or D1) of `SnapshotRef`s; GC runs
(a) inline on capture (delete superseded), (b) on session end (delete all), and
(c) a periodic cron sweeping expired refs → `api_delete_image`. Deletion failures
are retried and never block the run.

---

## 6. Lifecycle state machine + heartbeat + cleanup

### States
Move from the 8 operational statuses (`session-do.ts:45`) toward the pack's
semantic set (`sandbox-lifecycle.md`). Target union:

```
queued | allocating | booting | bootstrapping | running |
snapshotting | awaiting_approval | cancelling |
completed | failed | timed_out | cleanup_pending | destroyed
```

Map existing → new (e.g. `spawning→allocating/booting`, `connecting→bootstrapping`,
`ready/running→running`, `stale→degraded handling`, `stopped→completed/destroyed`).
Keep a compatibility shim for any persisted values.

### Heartbeat-loss protocol (`sandbox-lifecycle.md:20-30`)
The DO already has alarm watchdogs + `last_heartbeat`. Formalize:
```
heartbeat lost
  1. mark run degraded
  2. wait reconnect window (configurable)
  3. provider.getStatus(handle)
  4. if dead or window exceeded → cancel
  5. cleanup (below)
```

### Cleanup revokes (`sandbox-lifecycle.md:32-39`)
`stopSandbox` (`session-do.ts:1886-1913`) currently only flips status. On any
terminal transition, cleanup MUST:
- revoke the sandbox auth token (don't wait for next-spawn rotation),
- revoke/forget the GitHub installation token where possible,
- (later) revoke the run token + LiteLLM virtual key,
- apply the snapshot retention policy,
- transition `cleanup_pending → destroyed`.

---

## 7. Command channel

Outbound-connect WS is correct and stays. Two gaps (`command-channel.md`):

1. **Sequencing/idempotency:** acks use a dedup key `eventType:messageId`
   (`session-do.ts:~461-476`); add a **monotonic per-run sequence number** +
   idempotency key so ordering and exactly-once are guaranteed, not best-effort.
2. **Commands:** add `approve | reject | run_command | open_pr | request_changes`
   to the bridge command set (`packages/sandbox-runtime/.../bridge.py`). The
   approval commands depend on the approvals data model (separate work); ship
   `run_command` and explicit `open_pr` first (PR is currently folded into push).

---

## 8. Agent Controller (optional / later)

The pack's Agent Controller (`agent-controller.md`) — queue consumer, provider
chooser, heartbeat monitor, orphan cleanup, central run state — is **not required**
for provider-swap or snapshots. Once the `SandboxProvider` interface + lifecycle
state machine exist, a thin controller can own orphan cleanup and cross-provider
lifecycle. Tracked as a follow-on, not in the core phases.

---

## 9. What stays as-is (do not rebuild)

- Modal's `snapshot_filesystem`/`restore_from_snapshot`/`take_snapshot`
  (`manager.py`) — wrapped, not changed.
- The outbound WS hub + hibernation-safe alarms + ackable critical-event resend.
- Tenant key vs shared-fallback precedence in `manager.py`.
- The repo-image-build cron (its `repo_image_id` role is distinct from fs snapshots).
- DO-id tenant isolation (`orgId:sessionId`).
