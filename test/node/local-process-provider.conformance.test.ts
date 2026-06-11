/**
 * Node lane — LocalProcessProvider conformance + real-spawn lifecycle.
 *
 * 1. The SAME provider-conformance suite Fake/Local pass, run with a FAKE spawner
 *    (hermetic — no real processes, no fs) → "held to one bar".
 * 2. A real-spawn lifecycle test: create spawns an ACTUAL process in an isolated
 *    cwd, stop kills it (it really exits), destroy cleans the dir up.
 *
 * @rule R9, R12 — explicit lifecycle + resource cleanup on terminal
 */
import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  LocalProcessProvider,
  type ProcessSpawner,
} from "../../src/lib/sandbox/local-process-provider";
import {
  MINIMAL_CONTRACT,
  MINIMAL_OPTS,
  runProviderConformanceSuite,
} from "../sandbox/provider-conformance-suite";

// Fake spawner — a process that's "alive" until killed, no real OS process/fs.
const fakeSpawner: ProcessSpawner = {
  spawn() {
    let resolveExit: (n: number) => void = () => {};
    const exited = new Promise<number>((r) => {
      resolveExit = r;
    });
    return { pid: 4242, kill: () => resolveExit(0), cleanup: () => {}, exited };
  },
};

runProviderConformanceSuite(
  "LocalProcessProvider",
  () => new LocalProcessProvider({ controlPlaneUrl: "ws://unused", spawner: fakeSpawner }),
);

describe("LocalProcessProvider — real process lifecycle", () => {
  it("create spawns a real process in an isolated cwd; stop kills it; destroy cleans up", async () => {
    const root = mkdtempSync(join(tmpdir(), "lpp-"));
    const provider = new LocalProcessProvider({
      controlPlaneUrl: "ws://127.0.0.1:1",
      command: process.execPath, // node
      args: ["-e", "setInterval(() => {}, 1e9)"], // benign: stay alive until killed
      workdirRoot: root,
    });

    const handle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);
    const proc = provider.processFor(handle.sandboxId)!;
    expect(proc.pid).toBeGreaterThan(0); // a real OS pid
    expect(existsSync(join(root, handle.sandboxId))).toBe(true); // isolated cwd created
    expect((await provider.getStatus(handle)).state).toBe("running");

    await provider.stop(handle);
    await proc.exited; // the real process actually terminated
    expect((await provider.getStatus(handle)).state).toBe("completed");

    await provider.destroy(handle);
    expect(existsSync(join(root, handle.sandboxId))).toBe(false); // cwd cleaned up

    rmSync(root, { recursive: true, force: true });
  });
});

describe("LocalProcessProvider — RUN_USER_ID injection from contract.principal", () => {
  // A spawner that records the env it was handed, so we can assert what the
  // provider injects without spawning a real process.
  function capturingSpawner(): { spawner: ProcessSpawner; lastEnv: () => Record<string, string> } {
    let captured: Record<string, string> = {};
    const spawner: ProcessSpawner = {
      spawn(spec) {
        captured = spec.env;
        let resolveExit: (n: number) => void = () => {};
        const exited = new Promise<number>((r) => {
          resolveExit = r;
        });
        return { pid: 1, kill: () => resolveExit(0), cleanup: () => {}, exited };
      },
    };
    return { spawner, lastEnv: () => captured };
  }

  it("injects RUN_USER_ID when contract.principal.userId is present", async () => {
    const { spawner, lastEnv } = capturingSpawner();
    const provider = new LocalProcessProvider({ controlPlaneUrl: "ws://unused", spawner });
    await provider.create(
      { ...MINIMAL_CONTRACT, principal: { userId: "u_42" } },
      MINIMAL_OPTS,
    );
    expect(lastEnv().RUN_USER_ID).toBe("u_42");
  });

  it("omits RUN_USER_ID when contract has no principal", async () => {
    const { spawner, lastEnv } = capturingSpawner();
    const provider = new LocalProcessProvider({ controlPlaneUrl: "ws://unused", spawner });
    await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);
    expect("RUN_USER_ID" in lastEnv()).toBe(false);
  });
});
