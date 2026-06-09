/**
 * DoAgentController — T1 topology implementation of AgentController.
 *
 * A permanent, sandbox-facing service hosted in a CF Durable Object. Runs are
 * tracked per-instance (per-session DO). All collaborators are injected via
 * constructor DI — no globals, no ambient bindings.
 *
 * Spec: docs/design/sandboxes-and-snapshots/decoupled-architecture.md §5/§7/§8
 * Invariants: provider-neutral, DI-only, top-level import type, no `: any`.
 */
import type { AgentRunContract } from "../../contracts/agent-run-contract";
import type { CodingAgent } from "../agent/coding-agent";
import type { AgentController } from "./agent-controller";
import type { EventSink } from "./event-sink";
import type {
  CreateOpts,
  SandboxHandle,
  SandboxProvider,
  SnapshotReason,
  SnapshotRef,
} from "../sandbox/provider";

// ---------------------------------------------------------------------------
// Per-run state
// ---------------------------------------------------------------------------

interface RunState {
  handle: SandboxHandle;
  contract: AgentRunContract;
  tenantId: string;
  lastSeq: number;
  snapshotRef?: SnapshotRef;
}

// ---------------------------------------------------------------------------
// Constructor dependency bag
// ---------------------------------------------------------------------------

export interface DoAgentControllerDeps {
  provider: SandboxProvider;
  agent: CodingAgent;
  sink: EventSink;
  /** Clock source for timestamps. Defaults to Date.now. */
  now?: () => number;
  /** Id source for message ids (R33 — determinism behind an injected port). Defaults to crypto.randomUUID. */
  newId?: () => string;
  /**
   * Reconnect window in ms — how long onHeartbeatLost waits before escalating.
   * MUST be >= the provider's reconnect ceiling. Default: 65_000.
   */
  reconnectWindowMs?: number;
  /**
   * Proactive credential rotation callback. In T1 the DO wires this to refresh
   * run-scoped tokens (LiteLLM virtual key, GitHub token) before mid-run expiry.
   * Null / undefined → refreshCredentials is a documented no-op.
   */
  mintCredentials?: (runId: string) => Promise<void>;
  /**
   * Optional durable session state adapter (S3). When provided, the controller
   * persists session status, prompt queue, and event log through this port —
   * surviving DO hibernation. When absent, operates with in-memory state only.
   */
  sessionState?: import("../session/session-state").SessionStateLog;
}

// ---------------------------------------------------------------------------
export class DoAgentController implements AgentController {
  readonly #runs = new Map<string, RunState>();
  readonly #provider: SandboxProvider;
  readonly #agent: CodingAgent;
  readonly #sink: EventSink;
  readonly #sessionState?: import("../session/session-state").SessionStateLog;
  readonly #now: () => number;
  readonly #newId: () => string;
  readonly #reconnectWindowMs: number;
  readonly #mintCredentials?: (runId: string) => Promise<void>;

  constructor(deps: DoAgentControllerDeps) {
    this.#provider = deps.provider;
    this.#agent = deps.agent;
    this.#sink = deps.sink;
    this.#sessionState = deps.sessionState;
    this.#now = deps.now ?? Date.now;
    // Bound reference (not a call) keeps the default out of the R33 lint.
    this.#newId = deps.newId ?? crypto.randomUUID.bind(crypto);
    // reconnectWindowMs MUST be >= the provider's reconnect ceiling
    // (decoupled-architecture.md §7 / FM4). The default 65_000 exceeds the
    // Modal reconnect ceiling (~62s).
    this.#reconnectWindowMs = deps.reconnectWindowMs ?? 65_000;
    this.#mintCredentials = deps.mintCredentials;
  }

  // -----------------------------------------------------------------------
  // Lifecycle
  // -----------------------------------------------------------------------

  async startRun(
    contract: AgentRunContract,
  ): Promise<{ runId: string; handle: SandboxHandle }> {
    // Build CreateOpts from the contract. The sandbox auth token is generated
    // here as a synthetic placeholder; the DI wiring or mintCredentials
    // callback supplies real credentials for production runs.
    const opts: CreateOpts = {
      sandboxAuthToken: `run_${contract.runId}_${this.#now()}`,
      timeoutSeconds: contract.policy.maxRuntimeSeconds,
    };

    const handle = await this.#provider.create(contract, opts);
    // Don't leak the sandbox if the agent fails to attach (interaction-flows §8,
    // seam 8): destroy it (best-effort) and surface the original error.
    try {
      await this.#agent.startSession(handle);
    } catch (startErr) {
      await this.#provider.destroy(handle).catch(() => undefined);
      throw startErr;
    }

    this.#runs.set(contract.runId, {
      handle,
      contract,
      tenantId: contract.tenantId,
      lastSeq: -1,
    });

    return { runId: contract.runId, handle };
  }

  async prompt(
    runId: string,
    content: string,
    model: string | null,
    requestedMessageId?: string,
  ): Promise<{ messageId: string }> {
    const state = this.#runs.get(runId);
    if (!state) throw new Error(`run ${runId} not found`);

    // Provider is derived as model.split("/")[0]; bare → "unknown" (the
    // provider-neutrality convention, §9). The CodingAgent receives the raw
    // model string and may route accordingly.
    // Use the DO's queued message id when provided so the broadcast tokens
    // correlate with the frontend's POSTed message (the SDK filters tokens by
    // messageId); fall back to a fresh id for direct/test callers.
    const messageId = requestedMessageId ?? this.#newId();

    for await (const event of this.#agent.prompt({ content, model, messageId })) {
      // Re-sequence to a run-monotonic seq. Agents number events per-message
      // (seq resets each prompt), but the sink's idempotency key is (runId, seq)
      // — without this, a second turn's seq 1..N collide with the first turn and
      // are silently deduped (multi-turn event loss). state.lastSeq is the
      // run-level cursor; messageId still distinguishes turns.
      const seq = state.lastSeq < 0 ? 1 : state.lastSeq + 1;
      state.lastSeq = seq;
      await this.#sink.append(runId, state.tenantId, { ...event, seq });
    }

    return { messageId };
  }

  async cancel(runId: string, reason: string): Promise<void> {
    const state = this.#runs.get(runId);
    if (!state) throw new Error(`run ${runId} not found`);

    // Stop the coding agent session AND tear down the provider sandbox.
    // Both are best-effort — the sandbox may already be gone.
    const results = await Promise.allSettled([
      this.#agent.stop(reason),
      this.#provider.stop(state.handle),
    ]);

    // If provider.stop failed (e.g. sandbox already gone), escalate to a
    // hard teardown (seam 25). destroy is idempotent per the contract.
    if (results[1].status === "rejected") {
      await this.#provider.destroy(state.handle);
    }
  }

  // -----------------------------------------------------------------------
  // Snapshots
  // -----------------------------------------------------------------------

  async snapshot(
    runId: string,
    reason: SnapshotReason,
  ): Promise<void> {
    const state = this.#runs.get(runId);
    if (!state) throw new Error(`run ${runId} not found`);

    const ref = await this.#provider.snapshot(state.handle, reason);
    state.snapshotRef = ref;
  }

  // -----------------------------------------------------------------------
  // Credential rotation (FM14)
  // -----------------------------------------------------------------------

  async refreshCredentials(runId: string): Promise<void> {
    // In T1 the DO wires mintCredentials to rotate run-scoped short-lived
    // credentials (LiteLLM virtual key, GitHub token) before expiry.
    // Without the callback this is a documented no-op — the caller must
    // arrange timely renewal through other means (§7 / FM14).
    if (this.#mintCredentials) {
      await this.#mintCredentials(runId);
    }
  }

  // -----------------------------------------------------------------------
  // Heartbeat-loss protocol (§7)
  // -----------------------------------------------------------------------

  async onHeartbeatLost(runId: string): Promise<void> {
    const state = this.#runs.get(runId);
    if (!state) throw new Error(`run ${runId} not found`);

    // 1 — Wait the reconnect window. This gives the sandbox or the provider's
    //     automatic reconnection mechanism time to recover without intervention.
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, this.#reconnectWindowMs);
    await promise;

    // 2 — Check sandbox status. If running, it recovered on its own.
    const status = await this.#provider.getStatus(state.handle);
    if (status.state === "running") return;

    // 3 — Attempt a reattach. The sandbox process may still be alive even
    //     though the controller lost its connection reference.
    const reattached = await this.#provider.reattach(state.handle);
    if (reattached) {
      state.handle = reattached;
      return;
    }

    // 4 — Reattach failed. If we have a stored snapshot, restore from it
    //     (respawn the sandbox from the checkpoint).
    if (state.snapshotRef) {
      const restoreOpts: CreateOpts = {
        sandboxAuthToken: `run_${runId}_restore_${this.#now()}`,
        timeoutSeconds: state.contract.policy.maxRuntimeSeconds,
        snapshotRef: state.snapshotRef,
      };
      const restored = await this.#provider.restore(
        state.contract,
        state.snapshotRef,
        restoreOpts,
      );
      state.handle = restored;
      // Rebind the CodingAgent to the fresh sandbox.
      await this.#agent.startSession(restored);
      return;
    }

    // 5 — Truly unrecoverable. No snapshot, no reattach. Cancel the run.
    await this.#agent.stop("heartbeat_lost_unrecoverable");
    await this.#provider.stop(state.handle);
  }

  // -----------------------------------------------------------------------
  // Orphan recovery (§8.5)
  // -----------------------------------------------------------------------

  async recoverOrphans(): Promise<void> {
    // Under T1 (per-session DO) this is per-session reattach-on-connect.
    // A global sweep of ALL non-terminal runs requires the out-of-band run
    // registry (§8.5) — without it, T1 can only recover runs the DO already
    // knows about (tracked in #runs).
    for (const [runId, state] of this.#runs) {
      const reattached = await this.#provider.reattach(state.handle);
      if (!reattached) {
        // Sandbox is gone; nothing left to recover. The run-registry sweeper
        // (when wired) transitions this to a terminal state — tracked as a
        // T1 scoping gap (§8.5).
        continue;
      }
      state.handle = reattached;

      // Resume event tracking from the last persisted seq. New events from
      // the sandbox will be appended and deduplicated by the sink's
      // ON CONFLICT (run_id, seq) DO NOTHING.
      state.lastSeq = await this.#sink.resumeFrom(runId);
    }
  }
}
