# Design Pack Slices — Wiring Skills into the Build

> **Parent gap doc**: [`../gaps-and-issues.md`](../gaps-and-issues.md#2026-design-pack-slices--skills-not-wired-into-build)

**Status**: Unfixed
**Estimated effort**: 4–6 weeks (all five slices, sequential with concurrency where dependencies permit)
**Critical dependency**: `tenant-data-boundary` ADR must be resolved before Slice 4; Slice 4 must land at least as D1 schema before Slice 3 (don't write DO flush path if the target schema isn't settled)

---

## Current State

Five `.claude/skills/` hold design-pack contracts as **checklists + starter artifacts only**:

| Skill | Starter artifact(s) | Artifact size | Imported anywhere? |
|-------|---------------------|---------------|--------------------|
| `governing-agent-runs` | `SKILL.md` (checklist only) | 61 lines | N/A — no code file |
| `agent-run-contract` | `agent-run-contract.schema.ts` | 82 lines (Zod schema + parser) | ❌ Never imported |
| `provider-adapter-contract` | `sandbox-provider.ts` | 82 lines (TS interface + types) | ❌ Never imported |
| `tenant-data-boundary` | `agent-runs.schema.ts` (67 lines), `adr-0001-run-store-and-data-boundary.md` (45 lines) | 112 lines total | ❌ Never imported |
| `environment-profiles` | `SKILL.md` (checklist only) | 48 lines | N/A — no code file |

Each section below is the *implementation plan* for wiring the skill into the build. Sections are ordered by dependency: Slice 4 (data boundary) gates Slice 3 (contract), which gates Slice 1 (safety gate), which the provider adapter (Slice 5+6) and environment profiles (Slice 6) depend on at the spawn boundary.

---

## Slice 4: `tenant-data-boundary` — Durable Run Record + Event Sink (KEYSTONE)

**Design pack ref**: `docs/design/background-agent-platform/12-data-models/conceptual-schema.md`, `docs/design/background-agent-platform/02-architecture/postgres-and-d1-data-boundary.md`

**Current state**: Per-DO SQLite (`session-do.ts:75,137`) is the only record. Run metadata and events die when the DO reclaims. The ADR (Postgres vs D1+R2) is unresolved — it's a stub with two options and no decision.

### Step 1: Resolve ADR 0001

**Copy to**: `docs/decisions/adr/0009-run-store-and-data-boundary.md` (moved 2026-06-12 from `docs/adr/0001`)

The stub at `.claude/skills/tenant-data-boundary/adr-0001-run-store-and-data-boundary.md` must be filled in. Make a concrete choice and justify it.

**Key constraints**:
- **Option A — Postgres (Neon via Hyperdrive)**: Aligns with the design pack. Already have the connection (LiteLLM is on Neon) and the `neon-postgres` skill. Adds a non-D1 dependency in the hot path. Enables cross-tenant billing queries.
- **Option B — D1 + R2**: Stays on-platform (no external DB). But D1 has size/throughput ceilings (~1M rows/month free tier). Diverges from the design pack.

**Done criteria**: A committed ADR with a clear choice, rationale, and named consequences. Not a "we'll decide later" placeholder.

### Step 2: Port `agent-runs.schema.ts` to the real schema file

**File to create**: `src/db/agent-runs-schema.ts`

The starter artifact uses `sqliteTable` (D1). If the ADR picks Postgres, port to `pgTable`:

| D1 column | Postgres equivalent |
|-----------|-------------------|
| `text("id")` | `varchar("id", { length: 64 })` |
| `text("tenant_id")` | `varchar("tenant_id", { length: 64 })` |
| `integer("created_at", { mode: "timestamp_ms" })` | `timestamp("created_at", { withTimezone: true }).defaultNow()` |
| `text("payload", { mode: "json" })` | `jsonb("payload")` |

Tables:
- `agent_runs` — per-run metadata (id, tenant_id, api_key_id, repo_id, environment_id, status, model, model_route, trace_id, pr_url, spend_cents, created_at, completed_at)
- `agent_run_events` — append-only event log (id, run_id, tenant_id, seq, type, payload, created_at)

Indexes (non-negotiable, per `multi-tenant-invariants.md`):
- `agent_runs_tenant_idx` on `tenant_id`
- `agent_run_events_run_idx` on `(run_id, seq)`
- `agent_run_events_tenant_idx` on `tenant_id`

**Done criteria**: `npm run db:generate` produces a migration that applies cleanly. `import { agentRuns } from "@/db/agent-runs-schema"` resolves.

### Step 3: Add flush path from SessionDO

**File to modify**: `src/do/session-do.ts`

Currently only `provider_usage` is mirrored to D1. Add batch flushing for run events.

```typescript
// SessionDO class additions:

private _eventFlushQueue: AgentRunEvent[] = [];
private _flushTimer: ReturnType<typeof setInterval> | null = null;

// Called on every internal event emit — buffers, doesn't flush immediately
private _enqueueFlush(event: AgentRunEvent): void {
  this._eventFlushQueue.push(event);
  if (this._eventFlushQueue.length >= EVENT_FLUSH_BATCH_SIZE) {
    this._flushEvents(); // fire-and-forget
  }
}

// Called by timer every EVENT_FLUSH_INTERVAL_MS
private async _flushEvents(): Promise<void> {
  const batch = this._eventFlushQueue.splice(0, EVENT_FLUSH_BATCH_SIZE);
  try {
    await db.insert(agentRunEvents).values(batch);
  } catch (err) {
    // Failure is swallowed — events stay in the queue for retry on next tick
    // Never crash the DO over a flush failure
    this._eventFlushQueue.unshift(...batch);
    this.log.error("event_flush_failed", { error: err });
  }
}

// On execution_complete or DO teardown, flush everything synchronously
private async _flushFinal(): Promise<void> {
  await this._flushEvents(); // drain the queue
  // Write the agent_runs row
  await db.insert(agentRuns).values({ ...this._buildRunRecord() });
}
```

**Design rules**:
- Flush is **fire-and-forget** — never block the DO's hot path
- Batch: every 50 events or 10 seconds, whichever comes first
- Partial failure: log + retry on next tick; never crash the DO
- Final flush on `execution_complete` or DO alarm/cleanup is synchronous (the DO is shutting down)

**Done criteria**: A completed run's metadata + event log are queryable after the DO hibernates/reclaims. Existing live runs continue streaming unchanged.

### Step 4: Add run history endpoint (Postgres only)

If the ADR picks Postgres, expose:

| Route | Purpose | File |
|-------|---------|------|
| `GET /api/runs` | List runs by org with filters (status, repo, date, actor) | `routes/api/runs/index.ts` (or extend existing) |
| `GET /api/runs/:id` | Single run with events | `routes/api/runs/[id].ts` |
| `GET /api/runs/:id/events` | Paginated event log | `routes/api/runs/[id]/events.ts` |

**File to create**: `src/lib/agent-run-repo.ts`

```typescript
export class AgentRunRepo {
  constructor(private db: PgDatabase) {}

  async listByOrg(orgId: string, filters?: RunFilters): Promise<AgentRun[]> {
    return this.db.select().from(agentRuns)
      .where(eq(agentRuns.tenantId, orgId))
      .orderBy(desc(agentRuns.createdAt))
      .limit(50);
  }

  async getById(runId: string): Promise<AgentRun | null> { /* ... */ }
  async getEvents(runId: string, cursor?: number, limit?: number): Promise<AgentRunEvent[]> { /* ... */ }
}
```

**Done criteria**: Run history survives DO reclamation, queryable via HTTP API. Frontend runs page can switch from DEMO_RUNS to live data.

---

## Slice 3: `agent-run-contract` — Minting + Validation

**Design pack ref**: `docs/design/background-agent-platform/12-data-models/run-contracts.md`, `docs/design/background-agent-platform/04-secrets-byok-litellm/byok-and-litellm.md`

**Current state**: Zod schema + parser exist as a starter artifact but are never imported. The sandbox receives raw env vars (model, provider, keys) rather than a signed contract fetched by reference.

### Step 1: Move schema to `src/lib/`

**Copy**: `.claude/skills/agent-run-contract/agent-run-contract.schema.ts` → `src/lib/agent-run-contract.ts`

No changes needed. The schema is:
- Provider-neutral — no default model (`.opencode/rules/provider-neutrality.md`)
- Lightweight — no DB imports, no side effects
- Validatable at both ends — same `parseRunContract()` function

**Done criteria**: `import { AgentRunContract, parseRunContract } from "@/lib/agent-run-contract"` resolves without errors.

### Step 2: Mint the contract in `doSpawn`

**File to modify**: `src/do/session-do.ts` — inside `doSpawn()`

Before calling `spawnSandbox()`, build the contract from session config:

```typescript
const contract: AgentRunContract = {
  tenantId: ctx.organizationId,
  workspaceId: ctx.organizationId,          // separate workspace concept when built
  runId: this.sessionId,
  repo: {
    id: config.repoId,
    fullName: `${config.repoOwner}/${config.repoName}`,
    baseBranch: config.branch,
    workingBranch: config.workingBranch,
  },
  environment: {
    id: config.environmentId,
    name: config.environmentName,
    profileId: config.environmentProfileId ?? "",
    setupCommands: config.setupCommands ?? [],
    testCommands: config.testCommands ?? [],
  },
  model: {
    gateway: "litellm",
    baseUrl: config.litellmBaseUrl,
    defaultRoute: config.model,
    allowedRoutes: config.allowedModels ?? [config.model],
  },
  policy: {
    allowedPaths: config.allowedPaths ?? [],
    blockedPaths: config.blockedPaths ?? [],
    requireApprovalFor: config.requireApprovalFor ?? [],
    maxRuntimeSeconds: config.maxRuntimeSeconds ?? 3600,
    maxSpendCents: config.maxSpendCents ?? 100,
  },
  observability: {
    traceId: this.traceId,
    logLevel: "normal",
    retainPrompts: false,
  },
};

// Validate at mint time — fail fast, never send a bad contract
const parsed = parseRunContract(contract);

// Store in DO private state (survives hibernation via this.ctx.storage.sql)
await this._storeContract(parsed);
```

**Done criteria**: Every spawn mints a parse-validated contract. A malformed config throws at mint time, not at sandbox runtime.

### Step 3: Hand the contract by reference

**File to modify**: `src/do/session-do.ts` — `buildSandboxEnvVars()`

Replace inline env vars (model, provider, API base URL) with just:

```
RUN_TOKEN=<short-lived-token>
CONTROL_PLANE_URL=<control-plane-base-url>
```

The token is backed by a new endpoint. The sandbox calls `GET /api/run-contract` with this token and gets the full contract as JSON.

**Key rule** (`multi-tenant-invariants.md`): `RESERVED_SYSTEM_KEYS` merge order stays as-is. The removal of model/provider keys from env vars means they're no longer in the `user → system` merge — they're behind the token entirely.

```typescript
// Before (leaks model/provider config into env):
envVars["OPENAI_BASE_URL"] = config.litellmBaseUrl;
envVars["OPENAI_API_KEY"] = config.litellmApiKey;

// After (contract reference only):
envVars["RUN_TOKEN"] = await this._mintRunToken();
envVars["CONTROL_PLANE_URL"] = env.CONTROL_PLANE_URL;
```

**Done criteria**: No model config, no LiteLLM key, no provider identifier is injected into sandbox env vars. The sandbox receives only a URL and a token.

### Step 4: Add contract fetch endpoint

**File to create**: `routes/api/run-contract.ts` (or inline in `src/index.ts` if pre-Void migration)

```typescript
app.get("/api/run-contract", async (c) => {
  const auth = c.req.header("Authorization");
  if (!auth?.startsWith("Bearer ")) return c.text("Unauthorized", 401);

  const token = auth.slice(7);
  // Verify token — look up run from DO or DB (short-lived, HMAC-signed)
  const runId = await verifyRunToken(token);
  if (!runId) return c.text("Invalid or expired token", 401);

  // Fetch contract from DO's stored state or DB
  const contract = await getContract(runId);
  return c.json(contract);
});
```

**Token scheme**: HMAC-SHA256 of `runId + expiry` signed with `BETTER_AUTH_SECRET`. Short TTL (1 hour, same as run lifetime). No DB lookup needed for verification — stateless.

**Done criteria**: `curl -H "Authorization: Bearer <token>" https://.../api/run-contract` returns the full contract JSON.

### Step 5: Fetch + parse on the sandbox side

**File to modify**: `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bridge.py`

In `_create_opencode_session()` (or a new `_fetch_run_contract()`), before bootstrapping OpenCode:

```python
async def _fetch_run_contract(self) -> dict:
    """Fetch the AgentRunContract from the control plane using RUN_TOKEN."""
    async with httpx.AsyncClient() as client:
        resp = await client.get(
            f"{self.control_plane_url}/api/run-contract",
            headers={"Authorization": f"Bearer {self.auth_token}"},
        )
        resp.raise_for_status()
        contract = resp.json()

        # Validate: provider = model.split("/")[0], never defaulted
        # See .opencode/rules/provider-neutrality.md
        self.contract = contract
        return contract

    # Then use contract to configure OpenCode:
    # - Set OPENAI_BASE_URL = contract.model.baseUrl
    # - Set OPENAI_API_KEY = the out-of-band LiteLLM virtual key
    # - Apply contract.policy to OpenCode config
```

**Done criteria**: Sandbox bootstraps from the contract, not from a bag of env vars. No provider key or model default exists in sandbox env.

---

## Slice 1: `governing-agent-runs` — Creation Safety Gate + Teardown

**Design pack ref**: `docs/design/background-agent-platform/checklists/run-creation-safety-checklist.md`, `docs/design/background-agent-platform/03-api-keys/api-key-spawn-flow.md`

**Current state**: No safety gate exists. The spawn path (`doSpawn` → `spawnSandbox`) has inline checks but no ordered, fail-closed gate. No teardown verification exists.

### Step 1: Create `assertRunCreationSafe()`

**File to create**: `src/lib/run-safety-gate.ts`

A single function that walks the 14-step creation gate in order and throws on first failure:

```typescript
export interface SpawnInput {
  repoId: string;
  environmentId: string;
  mode: string;
  model: string;
  secretKeys: string[];
}

export async function assertRunCreationSafe(
  ctx: RequestContext,
  input: SpawnInput,
): Promise<void> {
  const errors: string[] = [];

  // Steps 1–2 are middleware pre-conditions (auth, resolveContext) — assumed done.

  // 3. Repo access — org→repo entitlement
  await assertRepoAccess(ctx, input.repoId);

  // 4. Environment access allowed
  await assertEnvironmentAccess(ctx, input.environmentId);

  // 5. Agent mode allowed
  await assertAgentModeAllowed(ctx, input.mode);

  // 6. Model route allowed — provider-neutral: model.split("/")[0]
  await assertModelRouteAllowed(ctx, input.model);

  // 7. Budget available (needs Slice 4 — sum agent_runs.spend_cents for the org)
  await assertBudgetAvailable(ctx);

  // 8. Required secrets allowed (allowlist from environment profile)
  await assertRequiredSecretsAllowed(ctx, input.environmentId, input.secretKeys);

  // 9. Environment profile available
  await assertEnvironmentReady(ctx, input.environmentId);

  // Steps 10–13 are pre-conditions ensured by the caller or this function:
  assertContractGenerated();  // Slice 3: parsed contract exists
  assertTokenShortLived();    // run token TTL < 1 hour
  assertGatewayKeyShortLived(); // LiteLLM virtual key TTL < 1 hour
  assertGitHubTokenScoped();   // installation token, narrow repo

  // 14. Audit event — non-blocking, failure is swallowed
  await audit.log({ actor: ctx.userId, org: ctx.organizationId, action: "run.created" });

  if (errors.length > 0) throw new RunCreationError(errors);
}
```

Each `assert*` helper fetches from the DB and throws a typed error. The function is ordered — it checks repo access before minting any token.

**Existing helpers to use**:
- `src/lib/repo-entitlement.ts` — step 3 (already exists)
- `src/lib/permissions.ts` — steps 4–5 (already exists)
- `src/lib/audit.ts` — step 14 (already exists)

**New helpers needed**:
- `assertModelRouteAllowed` — reads model routes from `model_provider_keys` or `model_routes` table
- `assertBudgetAvailable` — queries `agent_runs` (Slice 4) for current spend
- `assertRequiredSecretsAllowed` — reads `secret_access_policies` for the environment

**Done criteria**: Calling `assertRunCreationSafe()` before any token minting in `doSpawn`. A test suite exercising every failure mode (14 tests, one per gate step).

### Step 2: Create `assertRunTornDown()`

**File**: `src/lib/run-safety-gate.ts` (same file as above)

```typescript
export async function assertRunTornDown(runId: string): Promise<void> {
  const ops: Array<{ name: string; fn: () => Promise<void> }> = [
    // Each operation is independent — failure in one doesn't block the next
    { name: "record_status", fn: () => updateRunStatus(runId, "completed") },
    { name: "flush_events", fn: () => flushRunEvents(runId) },
    { name: "revoke_litellm_key", fn: () => revokeLiteLLMKey(runId) },
    { name: "revoke_run_token", fn: () => revokeRunToken(runId) },
    { name: "destroy_sandbox", fn: () => destroySandbox(runId) },
    { name: "send_webhook", fn: () => sendRunCompleteWebhook(runId) },
    { name: "finalize_billing", fn: () => finalizeBilling(runId) },
  ];

  for (const op of ops) {
    try {
      await op.fn();
    } catch (err) {
      // Log failure, continue to next operation
      getLogger("teardown").error("teardown_step_failed", { step: op.name, error: err });
    }
  }
}
```

**Done criteria**: Called at the end of every run (in `processSandboxEvent("execution_complete")` and DO alarm/cleanup). Logs success/failure per step; never prevents shutdown.

### Step 3: Wire gate + teardown into spawn/cleanup paths

**File to modify**: `src/do/session-do.ts`

| Location | Hook | Effect |
|----------|------|--------|
| `doSpawn()` before `spawnSandbox()` | `assertRunCreationSafe(ctx, input)` | Gates the spawn — throws, logs audit, returns error |
| `processSandboxEvent("execution_complete")` | `assertRunTornDown(this.sessionId)` | Teardown + flush on success |
| `alarm()` handler | `assertRunTornDown(this.sessionId)` | Teardown on timeout/abandonment |
| `cleanup()` or shutdown path | `assertRunTornDown(this.sessionId)` | Teardown on DO reclamation |

**Done criteria**: Every run exit path (completion, timeout, cancellation, error) goes through both gates. No credential is minted without a gate check.

---

## Slice 5+6: `provider-adapter-contract` — SandboxProvider Interface + ModalAdapter

**Design pack ref**: `docs/design/background-agent-platform/05-sandboxes-and-agent-controller/provider-adapters.md`, `docs/design/background-agent-platform/05-sandboxes-and-agent-controller/command-channel.md`

**Current state**: Modal is hardwired in `session-do.ts:1511-1677` (Modal-shaped config, Modal endpoint calls by name). The `SandboxProvider` interface exists as a starter artifact but is never imported or implemented.

### Step 1: Move the interface to `src/lib/`

**Copy**: `.claude/skills/provider-adapter-contract/sandbox-provider.ts` → `src/lib/sandbox-provider.ts`

No changes. The interface is already:
- Provider-neutral (no Modal types)
- Key-free (`CreateSandboxInput` has `runToken`, not provider keys)
- Lifecycle-complete (`create` → `stop` → `destroy`)

**Done criteria**: `import { SandboxProvider } from "@/lib/sandbox-provider"` resolves.

### Step 2: Create ModalAdapter

**File to create**: `src/lib/providers/modal-adapter.ts`

Move the Modal-specific logic from `session-do.ts:1511-1677` into this class:

```typescript
export class ModalAdapter implements SandboxProvider {
  constructor(private env: Env) {}

  async create(input: CreateSandboxInput): Promise<SandboxHandle> {
    const token = generateModalToken(this.env);
    const response = await fetch(`${this.env.MODAL_API_URL}/api/create-sandbox`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,       // <ts>.<HMAC-SHA256(MODAL_API_SECRET, ts)>
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        sandbox_id: input.runId,
        env: {
          SANDBOX_ID: input.runId,
          CONTROL_PLANE_URL: input.controlPlaneUrl,
          SANDBOX_AUTH_TOKEN: input.runToken,
          // NO model config, NO provider keys — just the reference
        },
        // ... image, resource sizing from Modal adapter config
      }),
    });
    if (!response.ok) throw new ModalError(`create failed: ${response.status}`);
    const data = await response.json();
    return { provider: "modal", id: data.sandbox_id };
  }

  async sendCommand(handle: SandboxHandle, command: CommandEnvelope): Promise<{ ackId: string }> { /* ... */ }
  async stop(handle: SandboxHandle): Promise<void> { /* cleanup + revoke */ }
  async destroy(handle: SandboxHandle): Promise<void> { /* hard teardown */ }
  async getStatus(handle: SandboxHandle): Promise<SandboxStatus> { /* health check */ }
}
```

**What moves from `session-do.ts` into `ModalAdapter`**:
- `generateModalToken()` (currently duplicated in `cron/repo-image-build.ts` — see `cross-file-sync.md`)
- `spawnSandbox()` HTTP call shape
- Sandbox config shaping (resource sizing, image selection, env var assembly minus secrets)
- Current Modal endpoint URLs and auth headers

**What stays in `session-do.ts`**:
- The `SandboxProvider` interface call (`getProvider("modal").create(input)`)
- Run contract minting (Slate 3, step 2)
- Safety gate calls (Slice 1)
- Secret injection (governed by `multi-tenant-invariants.md` `RESERVED_SYSTEM_KEYS`)

**Done criteria**: All Modal endpoint calls are inside `ModalAdapter`. `session-do.ts` calls only the `SandboxProvider` interface. Deleting `src/lib/providers/modal-adapter.ts` and having nothing Modal-related break in `session-do.ts`.

### Step 3: Create provider registry

**File to create**: `src/lib/providers/provider-registry.ts`

```typescript
import { ModalAdapter } from "./modal-adapter";
import type { SandboxProvider } from "../sandbox-provider";

let _instance: ProviderRegistry | null = null;

export class ProviderRegistry {
  private providers = new Map<string, SandboxProvider>();

  constructor(env: Env) {
    this.providers.set("modal", new ModalAdapter(env));
    // Future: this.providers.set("daytona", new DaytonaAdapter(env));
  }

  get(name: string): SandboxProvider {
    const provider = this.providers.get(name);
    if (!provider) throw new Error(`Unknown sandbox provider: "${name}"`);
    return provider;
  }

  static getInstance(env: Env): ProviderRegistry {
    if (!_instance) _instance = new ProviderRegistry(env);
    return _instance;
  }
}
```

**Done criteria**: `doSpawn` calls `ProviderRegistry.getInstance(env).get(sessionConfig.provider).create(input)`. A second adapter (even a stub that throws `"not implemented"`) compiles against the same interface.

### Step 4: Extend DO state to full 12-state lifecycle

**File to modify**: `src/do/session-do.ts`

| Current DO state | Maps to `SandboxState` | Action needed |
|-----------------|----------------------|--------------|
| `connecting` | `booting` | Already exists |
| `spawning` | `allocating` | Already exists |
| `running` / `idle` | `running` | Already exists |
| *(missing)* | `awaiting_approval` | Add — surfaced when policy requires approval |
| `processing` | `running` (with active prompt) | Substates, not a separate DO state |
| `cleanup` | `cleanup_pending` | Rename for consistency |
| *(missing)* | `destroyed` | Add — terminal state after cleanup |
| *(missing)* | `queued` | Add — before alloc, if throttled |
| *(missing)* | `bootstrapping` | Add — between boot and opencode ready |

**Done criteria**: `GET /api/sessions/:id` returns the full `SandboxState`. `awaiting_approval`, `cleanup_pending`, and `destroyed` are reachable states. State transitions are consistent with `SandboxProvider.getStatus()`.

---

## Slice 6: `environment-profiles` — Autodiscovery + Profile Storage

**Design pack ref**: `docs/design/background-agent-platform/06-environments-and-docker/environment-profiles.md`, `docs/design/background-agent-platform/06-environments-and-docker/environment-autodiscovery.md`

**Current state**: Unbuilt. No schema, no discovery agents, no profile storage. Lower urgency than Slices 1–5 but required for production use where repos aren't pre-configured.

### Step 1: Add profile schema

**File to create**: `src/db/environment-profiles-schema.ts` (or merge into `app-schema.ts`)

```typescript
export const environmentProfiles = sqliteTable("environment_profiles", {
  id: text("id").primaryKey(),
  tenantId: text("tenant_id").notNull(),
  repoId: text("repo_id").notNull(),
  name: text("name").notNull(),
  baseImage: text("base_image"),
  packageManager: text("package_manager"),   // "npm" | "pip" | "cargo" | ...
  installCommands: text("install_commands", { mode: "json" }).$type<string[]>(),
  setupCommands: text("setup_commands", { mode: "json" }).$type<string[]>(),
  testCommands: text("test_commands", { mode: "json" }).$type<string[]>(),
  lintCommands: text("lint_commands", { mode: "json" }).$type<string[]>(),
  buildCommands: text("build_commands", { mode: "json" }).$type<string[]>(),
  startCommands: text("start_commands", { mode: "json" }).$type<string[]>(),
  servicesJson: text("services_json", { mode: "json" }),
  requiredSecretsJson: text("required_secrets_json", { mode: "json" }),
  generatedFilesJson: text("generated_files_json", { mode: "json" }),
  networkPolicyJson: text("network_policy_json", { mode: "json" }),
  validationStatus: text("validation_status").default("unverified"),
  lastVerifiedCommit: text("last_verified_commit"),
  lastVerifiedAt: integer("last_verified_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
}, (t) => [
  index("env_profiles_tenant_repo_idx").on(t.tenantId, t.repoId),
]);
```

Also create `environment_profile_versions` table for history (one row per verified commit).

**Done criteria**: `npm run db:generate` produces the migration. Profile CRUD endpoints exist (at minimum `GET/POST /api/environments/:id/profile`).

### Step 2: Build Environment Detective (Modal task)

**File to create**: `packages/modal-infra/src/environments/detective.py`

Inspects a cloned repo and returns a structured profile proposal:

```python
async def detect(repo_path: Path, owner: str, name: str) -> EnvironmentProfileProposal:
    """Inspect repo files and propose an environment profile."""
    proposal = EnvironmentProfileProposal(owner=owner, repo=name)

    # Detect package manager
    if (repo_path / "package.json").exists():
        pkg = json.loads((repo_path / "package.json").read_text())
        if (repo_path / "pnpm-lock.yaml").exists():
            proposal.package_manager = "pnpm"
        elif (repo_path / "yarn.lock").exists():
            proposal.package_manager = "yarn"
        else:
            proposal.package_manager = "npm"
        # Extract scripts
        scripts = pkg.get("scripts", {})
        proposal.install_commands = ["npm install"]  # or pnpm/yarn
        proposal.test_commands = [scripts.get("test", "npm test")]
        proposal.build_commands = [scripts.get("build", "" or None)]
        proposal.start_commands = [scripts.get("start", "" or None)]

    elif (repo_path / "pyproject.toml").exists():
        proposal.package_manager = "pip"
        proposal.install_commands = ["pip install -e ."]
        proposal.test_commands = ["pytest"]

    elif (repo_path / "Cargo.toml").exists():
        proposal.package_manager = "cargo"
        proposal.install_commands = ["cargo build"]
        proposal.test_commands = ["cargo test"]
        proposal.build_commands = ["cargo build --release"]

    # Detect services from docker-compose.yml
    if (repo_path / "docker-compose.yml").exists():
        compose = yaml.safe_load((repo_path / "docker-compose.yml").read_text())
        proposal.services = list((compose.get("services", {}) or {}).keys())

    # Detect required secrets from .env.example
    env_example = repo_path / ".env.example"
    if env_example.exists():
        for line in env_example.read_text().splitlines():
            if "=" in line and not line.startswith("#"):
                key = line.split("=")[0].strip()
                proposal.required_secrets.append(key)

    # Detect base image from Dockerfile
    dockerfile = repo_path / "Dockerfile"
    if dockerfile.exists():
        for line in dockerfile.read_text().splitlines():
            if line.upper().startswith("FROM "):
                proposal.base_image = line.split(None, 2)[1]
                break

    # Read README, AGENTS.md for setup hints
    for readme_file in ["README.md", "AGENTS.md", "CONTRIBUTING.md"]:
        f = repo_path / readme_file
        if f.exists():
            proposal.setup_hints = await _extract_setup_hints(f.read_text())

    return proposal
```

**Done criteria**: Running detective on a cloned repo (npm, pip, cargo) returns a profile proposal with package manager, install/test/build commands, services, and required secrets.

### Step 3: Build Environment Builder + Verifier (Modal tasks)

**File**: `packages/modal-infra/src/environments/builder.py`

```python
async def build(profile: EnvironmentProfileProposal, repo_path: Path) -> BuildResult:
    """Run the install/setup commands in a sandbox, capture results."""
    results = []
    for cmd in profile.install_commands:
        proc = await asyncio.create_subprocess_shell(
            cmd, cwd=repo_path,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        )
        stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=300)
        results.append(CommandResult(command=cmd, exit_code=proc.returncode, stdout=stdout, stderr=stderr))
    return BuildResult(success=all(r.exit_code == 0 for r in results), results=results)
```

**File**: `packages/modal-infra/src/environments/verifier.py`

```python
async def verify(profile: EnvironmentProfile, repo_path: Path) -> ValidationReport:
    """Run test/lint/build commands, report pass/fail."""
    commands = [
        ("test", profile.test_commands),
        ("lint", profile.lint_commands),
        ("build", profile.build_commands),
    ]
    results = []
    for phase, cmds in commands:
        for cmd in cmds:
            proc = await asyncio.create_subprocess_shell(
                cmd, cwd=repo_path,
                stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            )
            stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=300)
            results.append({phase: cmd, exit_code: proc.returncode})
    return ValidationReport(
        overall=all(r["exit_code"] == 0 for r in results),
        results=results,
    )
```

**Done criteria**: Autodiscovery can be triggered from the UI (`POST /api/environments/:id/discover`) and returns a profile proposal. Manual approval saves the profile.

### Step 4: Human approval gates

**Rule** (`environment-profiles` skill): Autodiscovery never auto-saves a profile that would inject secrets or open broad access.

**File to create**: `src/lib/environment-approval.ts`

```typescript
export interface ProfileChange {
  newGeneratedFiles: boolean;
  newDependencies: boolean;
  newSecrets: boolean;
  broadNetworkAccess: boolean;
}

export function requiresApproval(existing: Profile | null, proposed: Profile): ProfileChange {
  return {
    newGeneratedFiles: !existing && proposed.generatedFilesJson.length > 0,
    newDependencies: !existing,  // first profile = all new deps
    newSecrets: proposed.requiredSecretsJson.length > 0,
    broadNetworkAccess: proposed.networkPolicyJson.some((p) => p === "*" || p === "0.0.0.0/0"),
  };
}
```

**Done criteria**: The UI shows an approval dialog when any of the four conditions is true. Autodiscovery never auto-applies.

---

## Migration Order and Dependencies

```
Phase A — Foundation (Week 1)
  ADR → schema file → migration → flush path
  └──► Slice 4 complete — agent_runs + agent_run_events exist

Phase B — Contract (Week 2)
  Schema copy → mint in doSpawn → fetch endpoint → bridge fetch
  └──► Slice 3 complete — contract is the spawn contract

Phase C — Safety Gate (Week 3)
  Creation gate → teardown gate → wire into spawn/cleanup
  └──► Slice 1 complete — no token minted without gate check

Phase D — Provider Adapter (Week 4)
  Interface copy → ModalAdapter → registry → SessionDO injection
  └──► Slices 5+6 complete — Modal is behind SandboxProvider

Phase E — Environment Profiles (Weeks 5–6)
  Profile schema → detective → builder → verifier → approval gates
  └──► Slice 6 complete — repos are auto-detectable
```

## Files Summary

### New files to create (14)

| Path | From skill | Purpose |
|------|-----------|---------|
| `docs/decisions/adr/0009-run-store-and-data-boundary.md` | tenant-data-boundary | Resolved ADR (was `docs/adr/0001`) |
| `src/db/agent-runs-schema.ts` | tenant-data-boundary | Durable run record + event log schema |
| `src/lib/agent-run-repo.ts` | tenant-data-boundary | DB queries for agent_runs |
| `src/lib/agent-run-contract.ts` | agent-run-contract | Copied Zod schema + parseRunContract() |
| `src/lib/run-safety-gate.ts` | governing-agent-runs | assertRunCreationSafe() + assertRunTornDown() |
| `src/lib/sandbox-provider.ts` | provider-adapter-contract | Copied interface |
| `src/lib/providers/modal-adapter.ts` | provider-adapter-contract | Modal implements SandboxProvider |
| `src/lib/providers/provider-registry.ts` | provider-adapter-contract | Provider lookup by name |
| `src/db/environment-profiles-schema.ts` | environment-profiles | Profile schema |
| `src/lib/environment-approval.ts` | environment-profiles | Approval gate logic |
| `routes/api/run-contract.ts` | agent-run-contract | Contract fetch endpoint |
| `packages/modal-infra/src/environments/detective.py` | environment-profiles | Autodiscovery agent |
| `packages/modal-infra/src/environments/builder.py` | environment-profiles | Setup command runner |
| `packages/modal-infra/src/environments/verifier.py` | environment-profiles | Validation runner |

### Files to modify (6)

| Path | Changes |
|------|---------|
| `src/do/session-do.ts` | Add contract minting, safety gate calls, provider adapter calls, event flush path, full 12-state lifecycle |
| `src/index.ts` (or `routes/`) | Add `/api/run-contract` endpoint, profile CRUD endpoints, flush trigger endpoint |
| `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bridge.py` | Fetch + parse contract on startup; remove inline provider key injection |
| `.claude/skills/agent-run-contract/agent-run-contract.schema.ts` | Remove after copy (source of truth moves to `src/lib/`) |
| `.claude/skills/provider-adapter-contract/sandbox-provider.ts` | Remove after copy |
| `.claude/skills/tenant-data-boundary/agent-runs.schema.ts` | Remove after copy |

### What stays in `.claude/skills/` (documentation-only, as designed)

| File | Purpose |
|------|---------|
| All `SKILL.md` files | Checklists + trigger words for Claude Code |
| `.claude/skills/tenant-data-boundary/adr-0001-run-store-and-data-boundary.md` | ADR stub template (formal ADR moves to `docs/adr/`) |
| `.claude/skills/environment-profiles/SKILL.md` | Still documentation-only — profile storage code lives in `src/`, agents in `packages/modal-infra/` |
| `.claude/skills/governing-agent-runs/SKILL.md` | Still documentation-only — gate code lives in `src/lib/` |
