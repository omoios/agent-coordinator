/**
 * LocalProvider — SandboxProvider backed by a pluggable SandboxStore.
 * Default store uses the filesystem (~/.local-sandboxes); tests inject
 * an in-memory store so the adapter works in the Workers test pool
 * (which lacks node:fs).
 *
 * Spec: src/lib/sandbox/provider.ts
 * State machine: identical to FakeProvider (NEXT + TERMINAL tables).
 * Invariants: provider-neutral, DI-only, top-level import type.
 */

import { randomUUID } from "node:crypto";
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

// ── SandboxStore seam ─────────────────────────────────────────────────

export interface SandboxStore {
  /** Read a sandbox record. Returns undefined if not found. */
  read(sandboxId: string): LocalSandboxRecord | undefined;
  /** Persist a sandbox record. */
  write(sandboxId: string, rec: LocalSandboxRecord): void;
  /** Delete a sandbox record. */
  delete(sandboxId: string): void;
  /** List all known sandbox IDs. */
  list(): string[];
}

export interface LocalSandboxRecord {
  sandboxId: string;
  state: SandboxState;
  createdAt: number;
  lastHeartbeatAt: number;
  restoredFrom?: string;
  resources: SandboxResources;
  parentId?: string;
}

// ── In-memory store (for tests) ──────────────────────────────────────

export class MemorySandboxStore implements SandboxStore {
  readonly #records = new Map<string, LocalSandboxRecord>();

  read(sandboxId: string): LocalSandboxRecord | undefined {
    return this.#records.get(sandboxId);
  }
  write(sandboxId: string, rec: LocalSandboxRecord): void {
    this.#records.set(sandboxId, rec);
  }
  delete(sandboxId: string): void {
    this.#records.delete(sandboxId);
  }
  list(): string[] {
    return [...this.#records.keys()];
  }
}

// ── Filesystem store (for local dev) ─────────────────────────────────

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { rm } from "node:fs/promises";

export class FsSandboxStore implements SandboxStore {
  readonly #root: string;

  constructor(root?: string) {
    this.#root = resolve(root ?? join(homedir(), ".local-sandboxes"));
    mkdirSync(this.#root, { recursive: true });
  }

  read(sandboxId: string): LocalSandboxRecord | undefined {
    const p = this.#statePath(sandboxId);
    if (!existsSync(p)) return undefined;
    return JSON.parse(readFileSync(p, "utf-8")) as LocalSandboxRecord;
  }
  write(sandboxId: string, rec: LocalSandboxRecord): void {
    const dir = this.#sandboxDir(sandboxId);
    mkdirSync(dir, { recursive: true });
    writeFileSync(this.#statePath(sandboxId), JSON.stringify(rec, null, 2));
  }
  delete(sandboxId: string): void {
    const dir = this.#sandboxDir(sandboxId);
    if (existsSync(dir)) rm(dir, { recursive: true, force: true }).catch(() => {});
  }
  list(): string[] {
    const { readdirSync } = require("node:fs") as typeof import("node:fs");
    try {
      return readdirSync(this.#root, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name);
    } catch {
      return [];
    }
  }

  get root(): string {
    return this.#root;
  }

  #sandboxDir(sandboxId: string): string {
    return join(this.#root, sandboxId);
  }
  #statePath(sandboxId: string): string {
    return join(this.#sandboxDir(sandboxId), "state.json");
  }
}

// ── State machine ─────────────────────────────────────────────────────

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
    "snapshotting", "awaiting_approval", "cancelling",
    "completed", "failed", "timed_out",
    "pausing", "resizing", "restoring",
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

// ── Provider ──────────────────────────────────────────────────────────

/**
 * The control plane pre-generates the sandbox id and stores the auth-token hash
 * keyed by it BEFORE spawn (mirrors the DO seeding `sandbox_state`). When the
 * caller supplies that id via `opts.settings.sandboxId`, honor it so the spawned
 * runtime's dial-back handshake matches; otherwise mint a fresh one.
 */
function resolveSandboxId(opts: CreateOpts): string {
  const requested = opts.settings?.sandboxId;
  return typeof requested === "string" && requested.length > 0 ? requested : randomUUID();
}

export class LocalProvider implements SandboxProvider {
  readonly name = "local";
  readonly #store: SandboxStore;

  constructor(store?: SandboxStore) {
    this.#store = store ?? new FsSandboxStore();
  }

  // ── SandboxProvider ──────────────────────────────────────────────

  async create(
    _contract: AgentRunContract,
    opts: CreateOpts,
  ): Promise<SandboxHandle> {
    const id = resolveSandboxId(opts);
    const handle: SandboxHandle = { provider: "local", sandboxId: id, providerObjectId: id };
    const now = Date.now();
    this.#store.write(id, {
      sandboxId: id, state: "running", createdAt: now, lastHeartbeatAt: now,
      resources: { cpu: 1, memory: 2048, disk: 10000 },
    });
    return handle;
  }

  async restore(
    _contract: AgentRunContract,
    snapshot: SnapshotRef,
    opts: CreateOpts,
  ): Promise<SandboxHandle> {
    const id = resolveSandboxId(opts);
    const handle: SandboxHandle = { provider: "local", sandboxId: id, providerObjectId: id };
    const now = Date.now();
    this.#store.write(id, {
      sandboxId: id, state: "running", createdAt: now, lastHeartbeatAt: now,
      restoredFrom: snapshot.ref,
      resources: { cpu: 1, memory: 2048, disk: 10000 },
    });
    return handle;
  }

  async snapshot(handle: SandboxHandle, reason: SnapshotReason): Promise<SnapshotRef> {
    const rec = this.#require(handle.sandboxId);
    if (rec.state in TERMINAL) {
      throw new Error(`Sandbox "${handle.sandboxId}" is terminal ("${rec.state}")`);
    }
    if (rec.state !== "running") {
      throw new Error(`Expected state "running" but sandbox "${handle.sandboxId}" is "${rec.state}"`);
    }
    rec.state = "snapshotting";
    this.#store.write(rec.sandboxId, rec);

    const snapId = randomUUID();
    rec.state = "running";
    rec.lastHeartbeatAt = Date.now();
    this.#store.write(rec.sandboxId, rec);

    return { provider: "local", ref: snapId, runId: handle.sandboxId, takenAt: Date.now(), reason };
  }

  async reattach(handle: SandboxHandle): Promise<SandboxHandle | null> {
    const rec = this.#store.read(handle.sandboxId);
    if (!rec || rec.state in TERMINAL) return null;
    rec.lastHeartbeatAt = Date.now();
    this.#store.write(rec.sandboxId, rec);
    return { provider: "local", sandboxId: rec.sandboxId, providerObjectId: rec.sandboxId };
  }

  async stop(handle: SandboxHandle): Promise<void> {
    const rec = this.#require(handle.sandboxId);
    if (rec.state in TERMINAL) return;
    this.#transition(rec, "completed");
  }
  async destroy(handle: SandboxHandle): Promise<void> {
    const rec = this.#require(handle.sandboxId);
    // Hard teardown bypasses the state machine (matching FakeProvider).
    rec.state = "destroyed";
    rec.lastHeartbeatAt = Date.now();
    this.#store.write(rec.sandboxId, rec);
    this.#store.delete(handle.sandboxId);
  }

  async getStatus(handle: SandboxHandle): Promise<SandboxStatus> {
    const rec = this.#require(handle.sandboxId);
    return { state: rec.state, lastHeartbeatAt: rec.lastHeartbeatAt };
  }

  // ── Daytona extensions ───────────────────────────────────────────

  async pause(handle: SandboxHandle): Promise<void> {
    const rec = this.#require(handle.sandboxId);
    if (rec.state in TERMINAL) throw new Error(`Sandbox "${handle.sandboxId}" is terminal`);
    if (rec.state !== "running") throw new Error(`Expected "running" but "${rec.state}"`);
    rec.state = "pausing"; this.#store.write(rec.sandboxId, rec);
    rec.state = "paused"; this.#store.write(rec.sandboxId, rec);
  }

  async resume(handle: SandboxHandle): Promise<void> {
    const rec = this.#require(handle.sandboxId);
    if (rec.state !== "paused") throw new Error(`Expected "paused" but "${rec.state}"`);
    this.#transition(rec, "running");
  }

  async archive(handle: SandboxHandle): Promise<void> {
    const rec = this.#require(handle.sandboxId);
    if (rec.state !== "completed") throw new Error(`Archive requires "completed" but "${rec.state}"`);
    rec.state = "archiving"; this.#store.write(rec.sandboxId, rec);
    this.#transition(rec, "archived");
  }

  async recover(handle: SandboxHandle): Promise<void> {
    const rec = this.#require(handle.sandboxId);
    this.#transition(rec, "completed");
  }

  async resize(handle: SandboxHandle, resources: SandboxResources): Promise<void> {
    const rec = this.#require(handle.sandboxId);
    if (rec.state in TERMINAL) throw new Error(`Sandbox "${handle.sandboxId}" is terminal`);
    if (resources.disk < rec.resources.disk) throw new Error("Disk cannot decrease");
    const prev = rec.state;
    rec.state = "resizing"; this.#store.write(rec.sandboxId, rec);
    rec.resources = resources; rec.lastHeartbeatAt = Date.now(); rec.state = prev;
    this.#store.write(rec.sandboxId, rec);
  }

  async fork(handle: SandboxHandle, _name: string): Promise<SandboxHandle> {
    const parent = this.#require(handle.sandboxId);
    const id = randomUUID();
    const forked: SandboxHandle = { provider: "local", sandboxId: id, providerObjectId: id, parentId: handle.sandboxId };
    const now = Date.now();
    this.#store.write(id, {
      sandboxId: id, state: parent.state, createdAt: now, lastHeartbeatAt: now,
      resources: { ...parent.resources }, parentId: handle.sandboxId,
    });
    return forked;
  }

  // ── Test helpers ──────────────────────────────────────────────────

  transitionTo(sandboxId: string, target: SandboxState): void {
    const rec = this.#require(sandboxId);
    const allowed = NEXT[rec.state];
    if (!allowed.includes(target)) {
      throw new Error(`Invalid state transition: "${rec.state}" → "${target}" (allowed: ${allowed.join(", ")})`);
    }
    rec.state = target;
    rec.lastHeartbeatAt = Date.now();
    this.#store.write(sandboxId, rec);
  }

  getRecord(sandboxId: string): LocalSandboxRecord | undefined {
    return this.#store.read(sandboxId);
  }

  // ── Internals ─────────────────────────────────────────────────────

  #require(sandboxId: string): LocalSandboxRecord {
    const rec = this.#store.read(sandboxId);
    if (!rec) throw new Error(`Unknown sandbox "${sandboxId}"`);
    return rec;
  }

  #transition(rec: LocalSandboxRecord, target: SandboxState): void {
    const allowed = NEXT[rec.state];
    if (!allowed.includes(target)) {
      throw new Error(`Invalid state transition: "${rec.state}" → "${target}"`);
    }
    rec.state = target;
    rec.lastHeartbeatAt = Date.now();
    this.#store.write(rec.sandboxId, rec);
  }
}

function homedir(): string {
  return process.env.HOME ?? process.env.USERPROFILE ?? "/tmp";
}
