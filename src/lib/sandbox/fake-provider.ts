import type { AgentRunContract } from "../../contracts/agent-run-contract";
import type {
  CreateOpts,
  SandboxHandle,
  SandboxProvider,
  SandboxResources,
  SandboxState,
  SandboxStatus,
  SnapshotReason,
  SnapshotRef,
} from "./provider";

// ── Internal record ──────────────────────────────────────────────────

interface FakeSandboxRecord {
  handle: SandboxHandle;
  state: SandboxState;
  createdAt: number;
  lastHeartbeatAt: number;
  restoredFrom?: string;
  errorFlag?: boolean;
  resources: SandboxResources;
  parentId?: string;
}

// ── State machine table ──────────────────────────────────────────────

const TERMINAL: Partial<Record<SandboxState, boolean>> = {
  completed: true,
  failed: true,
  timed_out: true,
  destroyed: true,
  archived: true,
};

const NEXT: Record<SandboxState, ReadonlyArray<SandboxState>> = {
  queued: ["allocating", "failed"],
  allocating: ["booting", "failed"],
  booting: ["bootstrapping", "failed"],
  bootstrapping: ["running", "failed"],
  running: [
    "snapshotting",
    "awaiting_approval",
    "cancelling",
    "completed",
    "failed",
    "timed_out",
    "pausing",
  ],
  snapshotting: ["running", "failed"],
  awaiting_approval: ["running", "completed", "failed", "timed_out"],
  cancelling: ["cleanup_pending", "destroyed"],
  completed: ["cleanup_pending", "archiving"],
  failed: ["cleanup_pending", "completed", "restoring"],
  timed_out: ["cleanup_pending"],
  cleanup_pending: ["destroyed"],
  destroyed: [],
  pausing: ["paused", "failed"],
  paused: ["running", "resizing", "restoring"],
  archiving: ["archived", "failed"],
  archived: [],
  resizing: ["paused", "running", "failed"],
  restoring: ["running", "failed"],
};

// ── Provider ─────────────────────────────────────────────────────────

/**
 * In-memory deterministic SandboxProvider for unit tests.
 *
 * - No network I/O — all state is held in a `Map<sandboxId, Record>`.
 * - `create` / `restore` → `"running"`.
 * - `snapshot` → `running → snapshotting → running`, returns an opaque
 *   `SnapshotRef` with a `fake-snap-<N>` ref.
 * - `restore` produces a fresh handle whose record carries `restoredFrom`.
 * - `reattach` returns the handle if the sandbox is alive (non-terminal),
 *   `null` otherwise.
 * - `stop` → `"completed"`; `destroy` → `"destroyed"`.
 *
 * Test helpers expose `transitionTo` (validates the state machine),
 * `setHeartbeat`, `getRecord`, and `reset`.
 */
export class FakeProvider implements SandboxProvider {
  readonly name = "fake";

  private sandboxes = new Map<string, FakeSandboxRecord>();
  private snapCounter = 0;
  private sboxCounter = 0;

  // ── SandboxProvider interface ─────────────────────────────────────

  async create(
    _contract: AgentRunContract,
    _opts: CreateOpts,
  ): Promise<SandboxHandle> {
    const id = `fake-sbox-${++this.sboxCounter}`;
    const handle: SandboxHandle = {
      provider: "fake",
      sandboxId: id,
      providerObjectId: id,
    };
    const now = Date.now();
    this.sandboxes.set(id, {
      handle,
      state: "running",
      createdAt: now,
      lastHeartbeatAt: now,
      resources: { cpu: 1, memory: 2048, disk: 10000 },
    });
    return handle;
  }

  async restore(
    _contract: AgentRunContract,
    snapshot: SnapshotRef,
    _opts: CreateOpts,
  ): Promise<SandboxHandle> {
    const id = `fake-sbox-${++this.sboxCounter}`;
    const handle: SandboxHandle = {
      provider: "fake",
      sandboxId: id,
      providerObjectId: id,
    };
    const now = Date.now();
    this.sandboxes.set(id, {
      handle,
      state: "running",
      createdAt: now,
      lastHeartbeatAt: now,
      restoredFrom: snapshot.ref,
      resources: { cpu: 1, memory: 2048, disk: 10000 },
    });
    return handle;
  }

  async snapshot(
    handle: SandboxHandle,
    reason: SnapshotReason,
  ): Promise<SnapshotRef> {
    const rec = this.requireRecord(handle);
    if (rec.state in TERMINAL) {
      throw new Error(
        `Sandbox "${handle.sandboxId}" is terminal ("${rec.state}")`,
      );
    }
    if (rec.state !== "running") {
      throw new Error(
        `Expected state "running" but sandbox ` +
          `"${handle.sandboxId}" is "${rec.state}"`,
      );
    }
    rec.state = "snapshotting";
    const ref = `fake-snap-${++this.snapCounter}`;
    rec.state = "running";
    rec.lastHeartbeatAt = Date.now();

    return {
      provider: "fake",
      ref,
      runId: handle.sandboxId,
      takenAt: Date.now(),
      reason,
    };
  }

  async reattach(
    handle: SandboxHandle,
  ): Promise<SandboxHandle | null> {
    const rec = this.sandboxes.get(handle.sandboxId);
    if (!rec || rec.state in TERMINAL) return null;
    rec.lastHeartbeatAt = Date.now();
    return rec.handle;
  }

  async stop(handle: SandboxHandle): Promise<void> {
    const rec = this.requireRecord(handle);
    // Idempotent (conformance invariant C4): stopping an already-terminal
    // sandbox is a graceful no-op, never an error.
    if (rec.state in TERMINAL) return;
    rec.state = "completed";
    rec.lastHeartbeatAt = Date.now();
  }

  async destroy(handle: SandboxHandle): Promise<void> {
    const rec = this.requireRecord(handle);
    rec.state = "destroyed";
    rec.lastHeartbeatAt = Date.now();
  }

  async getStatus(handle: SandboxHandle): Promise<SandboxStatus> {
    const rec = this.requireRecord(handle);
    return { state: rec.state, lastHeartbeatAt: rec.lastHeartbeatAt };
  }

  // ── Daytona lifecycle extensions (optional) ──────────────────────

  async pause(handle: SandboxHandle): Promise<void> {
    const rec = this.requireRecord(handle);
    if (rec.state in TERMINAL) {
      throw new Error(
        `Sandbox "${handle.sandboxId}" is terminal ("${rec.state}")`,
      );
    }
    if (rec.state !== "running") {
      throw new Error(
        `Expected state "running" but sandbox ` +
          `"${handle.sandboxId}" is "${rec.state}"`,
      );
    }
    rec.state = "pausing";
    rec.state = "paused";
    rec.lastHeartbeatAt = Date.now();
  }

  async resume(handle: SandboxHandle): Promise<void> {
    const rec = this.requireRecord(handle);
    if (rec.state !== "paused") {
      throw new Error(
        `Expected state "paused" but sandbox ` +
          `"${handle.sandboxId}" is "${rec.state}"`,
      );
    }
    rec.state = "running";
    rec.lastHeartbeatAt = Date.now();
  }

  async archive(handle: SandboxHandle): Promise<void> {
    const rec = this.requireRecord(handle);
    if (rec.state !== "completed") {
      throw new Error(
        `Archive requires "completed" state but sandbox ` +
          `"${handle.sandboxId}" is "${rec.state}"`,
      );
    }
    rec.state = "archiving";
    rec.state = "archived";
    rec.lastHeartbeatAt = Date.now();
  }

  async recover(handle: SandboxHandle): Promise<void> {
    const rec = this.requireRecord(handle);
    if (!rec.errorFlag) {
      throw new Error(
        `Sandbox "${handle.sandboxId}" has no recoverable error flag`,
      );
    }
    rec.errorFlag = false;
    rec.state = "completed";
    rec.lastHeartbeatAt = Date.now();
  }

  async resize(
    handle: SandboxHandle,
    resources: SandboxResources,
  ): Promise<void> {
    const rec = this.requireRecord(handle);
    if (rec.state in TERMINAL) {
      throw new Error(
        `Sandbox "${handle.sandboxId}" is terminal ("${rec.state}")`,
      );
    }
    if (resources.disk < rec.resources.disk) {
      throw new Error(
        `Disk cannot decrease from ${rec.resources.disk} to ${resources.disk}`,
      );
    }
    const prevState = rec.state;
    rec.state = "resizing";
    rec.resources = resources;
    rec.lastHeartbeatAt = Date.now();
    rec.state = prevState;
  }

  async fork(
    handle: SandboxHandle,
    name: string,
  ): Promise<SandboxHandle> {
    const parentRec = this.requireRecord(handle);
    const id = `fake-sbox-${++this.sboxCounter}`;
    const forkedHandle: SandboxHandle = {
      provider: "fake",
      sandboxId: id,
      providerObjectId: id,
      parentId: handle.sandboxId,
    };
    const now = Date.now();
    this.sandboxes.set(id, {
      handle: forkedHandle,
      state: parentRec.state,
      createdAt: now,
      lastHeartbeatAt: now,
      resources: { ...parentRec.resources },
      parentId: handle.sandboxId,
    });
    return forkedHandle;
  }

  // ── Test helpers ──────────────────────────────────────────────────
  /**
   * Advance a sandbox from its current state to `target`, validating
   * against the state transition table. Throws on invalid transition
   * or unknown sandboxId.
   */
  transitionTo(sandboxId: string, target: SandboxState): void {
    const rec = this.sandboxes.get(sandboxId);
    if (!rec) throw new Error(`Unknown sandbox "${sandboxId}"`);
    const allowed = NEXT[rec.state];
    if (!allowed.includes(target)) {
      throw new Error(
        `Invalid state transition: "${rec.state}" → "${target}" ` +
          `(allowed: ${allowed.join(", ")})`,
      );
    }
    rec.state = target;
    rec.lastHeartbeatAt = Date.now();
  }

  /** Set (or reset to now) the heartbeat timestamp for a sandbox. */
  setHeartbeat(sandboxId: string, ts?: number): void {
    const rec = this.sandboxes.get(sandboxId);
    if (!rec) throw new Error(`Unknown sandbox "${sandboxId}"`);
    rec.lastHeartbeatAt = ts ?? Date.now();
  }

  /** Read-only peek at the internal record. `undefined` if unknown. */
  getRecord(sandboxId: string): Readonly<FakeSandboxRecord> | undefined {
    return this.sandboxes.get(sandboxId);
  }

  /** Wipe all sandbox state. Call between tests. */
  reset(): void {
    this.sandboxes.clear();
    this.snapCounter = 0;
    this.sboxCounter = 0;
  }

  // ── Internals ─────────────────────────────────────────────────────

  private requireRecord(
    handle: SandboxHandle,
  ): FakeSandboxRecord {
    const rec = this.sandboxes.get(handle.sandboxId);
    if (!rec) throw new Error(`Unknown sandbox "${handle.sandboxId}"`);
    return rec;
  }
}
