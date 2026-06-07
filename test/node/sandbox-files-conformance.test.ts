/**
 * Node lane — SandboxFiles conformance for BOTH adapters.
 *
 * 1. FakeSandboxFiles — in-memory, zero I/O.
 * 2. LocalProcessProvider — real fs under a temp workdir root, no spawned
 *    process needed (synthetic handles are sufficient for putFile/getFile).
 *
 * Both pass the SAME suite exported by the conformance helper.
 */
import { afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeSandboxFiles } from "../../src/lib/sandbox/fake-sandbox-files";
import { LocalProcessProvider } from "../../src/lib/sandbox/local-process-provider";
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
