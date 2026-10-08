# Surface Mapping — Sandbox Provider Adapter

## Layer 1: Current Spawn Path (Modal Hardwired)

### `doSpawn` (`src/do/session-do.ts:~L1511-1677`)

**Current flow**:
```
createConfig() → Modal-specific config (snake_case, pydantic schema)
  → Modal api_create_sandbox() → Modal-specific response
  → Store sandbox handle → Modal-specific state
```

**Modal coupling points**:
- `createConfig()` builds Modal-specific payload (`repo_image_id`, `repo_image_sha`, Modal env vars)
- Sandbox handle is Modal-specific (`sandbox_id`, `runtime_id`)
- Heartbeat / status check calls Modal-specific endpoints
- Cleanup calls Modal-specific destroy

### `src/lib/modal.ts`

Thin wrapper around Modal HTTP API. No abstraction layer.

### `pg/schema.ts:58`

Comment: `"hardwired until Slice 7"` — confirms the planned extraction.

## Layer 2: Target Interface

### SandboxProvider (`docs/design/05-sandboxes-and-agent-controller/provider-adapters.md`)

```typescript
interface SandboxProvider {
  create(input: SandboxCreateInput): Promise<SandboxHandle>;
  sendCommand(handle: SandboxHandle, command: SandboxCommand): Promise<void>;
  stop(handle: SandboxHandle): Promise<void>;
  destroy(handle: SandboxHandle): Promise<void>;
  getStatus(handle: SandboxHandle): Promise<SandboxStatus>;
}
```

### `SandboxCreateInput`
- `runId`, `tenantId`, `contractReference`, `runToken`
- `baseImage?`, `setupCommands?`, `envVars`
- `networkPolicy?`, `resourceLimits?`

### `SandboxHandle`
- `providerId`, `sandboxId`, `runtimeUrl`, `createdAt`

## Layer 3: AgentRunContract

### Schema (exists in `agent-run-contract` skill, NOT in `src/lib/`)

```typescript
interface AgentRunContract {
  tenant_id: string;
  workspace_id: string;
  run_id: string;
  repo: { owner: string; name: string; branch?: string };
  environment?: { profileId: string; baseImage?: string };
  model?: { route: string; provider: string; modelId: string };
  policy: { allowedCommands?: string[]; blockedPaths?: string[]; approvalRequired?: boolean };
  observability: { traceId: string; eventCallbackUrl?: string };
  callbacks: { webhookUrl?: string; onComplete?: string };
  metadata: Record<string, unknown>;
}
```

**Currently**: Defined as Zod schema in the skill directory. Not copied to `src/lib/agent-run-contract.ts`. Not built at spawn time. Not signed. Not verified.

## Layer 4: Sandbox Lifecycle

### Current States (`session-do.ts:43-51`)
`running`, `completed`, `failed`, `timed_out`

### Target States (`design/05-sandboxes-and-agent-controller/sandbox-lifecycle.md`)
`queued` → `allocating` → `booting` → `bootstrapping` → `running` → `awaiting_approval` → `cancelling` → `completed` / `failed` / `timed_out` → `cleanup_pending` → `destroyed`

## Layer 5: Command Channel

### Current Commands
`start`, `cancel` — both work. Ack flow exists (`eventType:messageId` as dedup key).

### Missing Commands
`approve`, `reject`, `run_command`, `request_changes` — defined in design, not implemented.

## Layer 6: Agent Controller

### Responsibilities (all unbuilt)
- Consume queued run requests
- Choose provider adapter
- Start sandbox
- Pass bootstrap token
- Monitor heartbeat
- Stream events (pass-through)
- Cancel runs
- Cleanup orphaned sandboxes
- Update run state
- Collect artifacts

## Layer 7: Warm/Snapshot/Restore

### Modal Side
- `api_create_sandbox()` supports `repo_image_id`/`repo_image_sha` — accepts pre-built images
- Snapshot/restore endpoints exist in `web_api.py:230,307,406`

### Control Plane Side
- Snapshots taken on inactivity but **never used** to resume
- Warm pools are dead from the control plane
- No restore-from-snapshot path in session-DO
