/**
 * LocalProcessProvider — a SandboxProvider that runs each sandbox as a REAL local
 * OS process (`scripts/local-sandbox-runtime.ts`) in an isolated per-sandbox
 * working dir. The 13-state FSM + records are delegated to an inner LocalProvider;
 * this adapter adds spawn-on-create / kill-on-stop / cleanup-on-destroy, and
 * injects the dial-back env the runtime reads (SANDBOX_ID / SESSION_ID /
 * SANDBOX_AUTH_TOKEN / CONTROL_PLANE_URL).
 *
 * Node-runtime only (child_process + fs). Held to the SAME provider-conformance
 * suite as Fake/Local (Node lane), plus a real-spawn lifecycle test. Epic-04 S4.
 *
 * The process is INJECTED via `ProcessSpawner` so the conformance suite runs with
 * a fake (hermetic, no real processes) while the lifecycle test spawns for real.
 */
import { join, dirname, isAbsolute } from "node:path";
import { tmpdir } from "node:os";
import { mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { AgentRunContract } from "../../contracts/agent-run-contract";
import { LocalProvider, MemorySandboxStore, type SandboxStore } from "./local-provider";
import type {
  CreateOpts,
  SandboxHandle,
  SandboxProvider,
  SandboxResources,
  SandboxStatus,
  SnapshotReason,
  SnapshotRef,
} from "./provider";
import type { SandboxFiles } from "./sandbox-files";

/**
 * Absolute path to the sandbox runtime entry, resolved from THIS module's
 * location — never the spawned child's cwd. Each sandbox runs in an isolated
 * per-sandbox workdir (see #spawnFor), so a *relative* script arg would resolve
 * against that empty dir and ENOENT. Keep this absolute.
 */
const DEFAULT_RUNTIME_SCRIPT = fileURLToPath(
  new URL("../../../scripts/local-sandbox-runtime.ts", import.meta.url).href,
);

export interface SpawnSpec {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
}

export interface SpawnedProcess {
  readonly pid: number;
  kill(): void;
  /** Remove the working dir / artifacts (idempotent). */
  cleanup(): void;
  /** Resolves with the process exit code. */
  readonly exited: Promise<number>;
}

export interface ProcessSpawner {
  spawn(spec: SpawnSpec): SpawnedProcess;
}

/** Default spawner — a real child process in an isolated working dir. */
export const nodeProcessSpawner: ProcessSpawner = {
  spawn(spec) {
    mkdirSync(spec.cwd, { recursive: true });
    const child = spawn(spec.command, spec.args, {
      cwd: spec.cwd,
      env: { ...process.env, ...spec.env },
      stdio: ["ignore", "inherit", "inherit"],
    });
    let resolveExit: (code: number) => void = () => {};
    const exited = new Promise<number>((r) => {
      resolveExit = r;
    });
    child.on("exit", (code) => resolveExit(code ?? 0));
    return {
      pid: child.pid ?? -1,
      kill: () => {
        try {
          child.kill("SIGTERM");
        } catch {
          /* already gone */
        }
      },
      cleanup: () => {
        try {
          rmSync(spec.cwd, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
      },
      exited,
    };
  },
};

export interface LocalProcessProviderConfig {
  /** Base ws:// url the spawned runtime dials back to (CONTROL_PLANE_URL). */
  controlPlaneUrl: string;
  /** Default: `tsx scripts/local-sandbox-runtime.ts`. */
  command?: string;
  args?: string[];
  /** Root dir; each sandbox gets `${workdirRoot}/${sandboxId}`. */
  workdirRoot?: string;
  /** Injected spawner — tests pass a fake; default spawns real processes. */
  spawner?: ProcessSpawner;
  /** Injected record store (FSM bookkeeping). */
  store?: SandboxStore;
}

export class LocalProcessProvider implements SandboxProvider, SandboxFiles {
  readonly name = "local-process";
  readonly #inner: LocalProvider;
  readonly #spawner: ProcessSpawner;
  readonly #cfg: LocalProcessProviderConfig;
  readonly #procs = new Map<string, SpawnedProcess>();

  constructor(cfg: LocalProcessProviderConfig) {
    this.#cfg = cfg;
    this.#spawner = cfg.spawner ?? nodeProcessSpawner;
    this.#inner = new LocalProvider(cfg.store ?? new MemorySandboxStore());
  }

  async create(contract: AgentRunContract, opts: CreateOpts): Promise<SandboxHandle> {
    const handle = this.#stamp(await this.#inner.create(contract, opts));
    this.#spawnFor(handle, contract, opts);
    return handle;
  }

  async restore(contract: AgentRunContract, snapshot: SnapshotRef, opts: CreateOpts): Promise<SandboxHandle> {
    const handle = this.#stamp(await this.#inner.restore(contract, snapshot, opts));
    this.#spawnFor(handle, contract, opts);
    return handle;
  }

  async snapshot(handle: SandboxHandle, reason: SnapshotReason): Promise<SnapshotRef> {
    const ref = await this.#inner.snapshot(handle, reason);
    return { ...ref, provider: this.name };
  }

  async reattach(handle: SandboxHandle): Promise<SandboxHandle | null> {
    const h = await this.#inner.reattach(handle);
    return h ? this.#stamp(h) : null;
  }

  async stop(handle: SandboxHandle): Promise<void> {
    this.#procs.get(handle.sandboxId)?.kill();
    await this.#inner.stop(handle);
  }

  async destroy(handle: SandboxHandle): Promise<void> {
    const proc = this.#procs.get(handle.sandboxId);
    proc?.kill();
    proc?.cleanup();
    this.#procs.delete(handle.sandboxId);
    await this.#inner.destroy(handle);
  }

  async getStatus(handle: SandboxHandle): Promise<SandboxStatus> {
    return this.#inner.getStatus(handle);
  }

  // ── Daytona lifecycle extensions — delegate, stamp returned handles ──────────
  async pause(handle: SandboxHandle): Promise<void> {
    await this.#inner.pause?.(handle);
  }
  async resume(handle: SandboxHandle): Promise<void> {
    await this.#inner.resume?.(handle);
  }
  async archive(handle: SandboxHandle): Promise<void> {
    await this.#inner.archive?.(handle);
  }
  async recover(handle: SandboxHandle): Promise<void> {
    await this.#inner.recover?.(handle);
  }
  async resize(handle: SandboxHandle, resources: SandboxResources): Promise<void> {
    await this.#inner.resize?.(handle, resources);
  }
  async fork(handle: SandboxHandle, name: string): Promise<SandboxHandle> {
    return this.#stamp(await this.#inner.fork!(handle, name));
  }

  /** Inspection (tests): the live process for a sandbox, if any. */
  processFor(sandboxId: string): SpawnedProcess | undefined {
    return this.#procs.get(sandboxId);
  }

  #stamp(handle: SandboxHandle): SandboxHandle {
    return { ...handle, provider: this.name };
  }

  // ── SandboxFiles — on-the-fly file delivery into the sandbox temp dir ─────────

  async putFile(handle: SandboxHandle, path: string, content: string): Promise<void> {
    const abs = this.#resolveInWorkdir(handle.sandboxId, path);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }

  async getFile(handle: SandboxHandle, path: string): Promise<string | null> {
    const abs = this.#resolveInWorkdir(handle.sandboxId, path);
    try {
      return readFileSync(abs, "utf8");
    } catch {
      return null; // ENOENT (or any read failure) ⇒ "not present"
    }
  }

  /** Per-sandbox working dir: `${workdirRoot}/${sandboxId}`. */
  #workdir(sandboxId: string): string {
    const root = this.#cfg.workdirRoot ?? join(tmpdir(), "local-process-sandboxes");
    return join(root, sandboxId);
  }

  /** Resolve a sandbox-relative path under the workdir; reject escapes. */
  #resolveInWorkdir(sandboxId: string, path: string): string {
    if (isAbsolute(path) || path.split(/[\\/]/).includes("..")) {
      throw new Error(`Unsafe sandbox path: ${JSON.stringify(path)}`);
    }
    return join(this.#workdir(sandboxId), path);
  }

  #spawnFor(handle: SandboxHandle, contract: AgentRunContract, opts: CreateOpts): void {
    const proc = this.#spawner.spawn({
      command: this.#cfg.command ?? "tsx",
      args: this.#cfg.args ?? [DEFAULT_RUNTIME_SCRIPT],
      cwd: this.#workdir(handle.sandboxId),
      env: {
        SANDBOX_ID: handle.sandboxId,
        SESSION_ID: contract.runId, // run == session (1:1); S5 confirms the provisioning seam
        SANDBOX_AUTH_TOKEN: opts.sandboxAuthToken,
        CONTROL_PLANE_URL: this.#cfg.controlPlaneUrl,
        ...(contract.principal?.userId ? { RUN_USER_ID: contract.principal.userId } : {}),
      },
    });
    this.#procs.set(handle.sandboxId, proc);
  }
}
