/**
 * Node lane — SandboxFiles conformance for ALL adapters.
 *
 * 1. FakeSandboxFiles — in-memory, zero I/O.
 * 2. LocalProcessProvider — real fs under a temp workdir root, no spawned
 *    process needed (synthetic handles are sufficient for putFile/getFile).
 * 3. BridgeSandboxFiles — the cloud adapter, over a FakeBridgeFileChannel
 *    (the same suite the local adapters pass; plus fault-path tests below).
 *
 * One bar, every adapter.
 */
import { afterAll, describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeSandboxFiles } from "../../src/lib/sandbox/fake-sandbox-files";
import { LocalProcessProvider } from "../../src/lib/sandbox/local-process-provider";
import {
  BridgeSandboxFiles,
  FakeBridgeFileChannel,
  type BridgeFileChannel,
} from "../../src/lib/sandbox/bridge-sandbox-files";
import { runSandboxFilesConformance } from "../sandbox/sandbox-files-conformance-suite";
import type { SandboxHandle } from "../../src/lib/sandbox/provider";

// ── FakeSandboxFiles ──────────────────────────────────────────────────────────

const handle = (id: string): SandboxHandle => ({
  provider: "x",
  sandboxId: id,
  providerObjectId: id,
});

runSandboxFilesConformance("FakeSandboxFiles", {
  make: () => new FakeSandboxFiles(),
  handle,
});

// ── LocalProcessProvider ───────────────────────────────────────────────────────

const workdirRoot = mkdtempSync(join(tmpdir(), "sfiles-conformance-"));

runSandboxFilesConformance("LocalProcessProvider", {
  make: () => new LocalProcessProvider({ controlPlaneUrl: "ws://unused", workdirRoot }),
  handle,
});

// Cleanup temp directory after all tests in the module.
afterAll(() => {
  rmSync(workdirRoot, { recursive: true, force: true });
});

// ── BridgeSandboxFiles (cloud adapter) ──────────────────────────────────────────

runSandboxFilesConformance("BridgeSandboxFiles", {
  make: () => new BridgeSandboxFiles(new FakeBridgeFileChannel()),
  handle,
});

// Fault paths: the channel (the real bridge) reports failure — the adapter must
// surface it as a throw for put, and as a throw (not null) for a get error.
describe("BridgeSandboxFiles — channel fault mapping", () => {
  const failing: BridgeFileChannel = {
    putFile: async () => ({ success: false, error: "ack timed out" }),
    getFile: async () => ({ success: false, error: "bridge error" }),
  };

  it("putFile throws when the channel reports failure", async () => {
    const files = new BridgeSandboxFiles(failing);
    await expect(files.putFile(handle("s1"), ".env", "X=1")).rejects.toThrow(/ack timed out/);
  });

  it("getFile throws on a real channel error (distinct from missing->null)", async () => {
    const files = new BridgeSandboxFiles(failing);
    await expect(files.getFile(handle("s1"), ".env")).rejects.toThrow(/bridge error/);
  });

  it("getFile returns null when the channel reports success with null content (missing file)", async () => {
    const missing: BridgeFileChannel = {
      putFile: async () => ({ success: true }),
      getFile: async () => ({ success: true, content: null }),
    };
    const files = new BridgeSandboxFiles(missing);
    await expect(files.getFile(handle("s1"), "nope.txt")).resolves.toBeNull();
  });
});
