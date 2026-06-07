/**
 * Node lane — on-the-fly secret injection via injectSecretsIntoSandbox against a
 * REAL LocalProcessProvider (fake spawner + temp workdirRoot) and FakeSecrets.
 *
 * Proves the whole pipeline: seed → resolve → render → deliver → land on disk.
 *
 * @rule R12 — provider-based resource lifecycle (workdir cleanup in afterAll)
 */
import { describe, expect, it, afterAll } from "vitest";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  LocalProcessProvider,
  type ProcessSpawner,
} from "../../src/lib/sandbox/local-process-provider";
import {
  MINIMAL_CONTRACT,
  MINIMAL_OPTS,
} from "../sandbox/provider-conformance-suite";
import {
  injectSecretsIntoSandbox,
  injectResolvedSecretsIntoSandbox,
} from "../../src/lib/secrets/inject-secrets";
import { FakeSecrets } from "../../src/lib/secrets/fake-secrets";
import { FakeSandboxFiles } from "../../src/lib/sandbox/fake-sandbox-files";
import type { SandboxHandle } from "../../src/lib/sandbox/provider";

// ---------------------------------------------------------------------------
// Shared fixture
// ---------------------------------------------------------------------------

const workdirRoot = mkdtempSync(join(tmpdir(), "inj-test-"));

afterAll(() => rmSync(workdirRoot, { recursive: true, force: true }));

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

describe("injectSecretsIntoSandbox — local-process provider", () => {
  it("injects resolved secrets as a dotenv file", async () => {
    const secrets = new FakeSecrets();
    await secrets.set({ tenantId: "t1", key: "GITHUB_TOKEN" }, "ghp_x");
    await secrets.set({ tenantId: "t1", key: "NPM_TOKEN" }, "npm_y");

    const provider = new LocalProcessProvider({
      controlPlaneUrl: "ws://unused",
      spawner: fakeSpawner,
      workdirRoot,
    });

    const handle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);

    const result = await injectSecretsIntoSandbox({
      secrets,
      files: provider,
      handle,
      tenantId: "t1",
      keys: ["GITHUB_TOKEN", "NPM_TOKEN", "MISSING"],
    });

    expect(result.path).toBe(".env");
    expect([...result.injected].sort()).toEqual(["GITHUB_TOKEN", "NPM_TOKEN"]);
    expect(result.missing).toEqual(["MISSING"]);

    // Verify via the provider's own getFile
    const envContent = await provider.getFile(handle, ".env");
    expect(envContent).toContain('GITHUB_TOKEN="ghp_x"');
    expect(envContent).toContain('NPM_TOKEN="npm_y"');

    // Verify the file physically landed on disk
    const onDisk = readFileSync(join(workdirRoot, handle.sandboxId, ".env"), "utf8");
    expect(onDisk).toBe(envContent);
    expect(onDisk).toContain('GITHUB_TOKEN="ghp_x"');
    expect(onDisk).toContain('NPM_TOKEN="npm_y"');
  });

  it("re-injecting overwrites with the latest value", async () => {
    const secrets = new FakeSecrets();
    await secrets.set({ tenantId: "t2", key: "GITHUB_TOKEN" }, "ghp_v1");

    const provider = new LocalProcessProvider({
      controlPlaneUrl: "ws://unused",
      spawner: fakeSpawner,
      workdirRoot,
    });

    const handle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);

    // First injection
    const r1 = await injectSecretsIntoSandbox({
      secrets,
      files: provider,
      handle,
      tenantId: "t2",
      keys: ["GITHUB_TOKEN"],
    });
    expect(r1.injected).toEqual(["GITHUB_TOKEN"]);
    expect(await provider.getFile(handle, ".env")).toContain('GITHUB_TOKEN="ghp_v1"');

    // Update the secret and inject again
    await secrets.set({ tenantId: "t2", key: "GITHUB_TOKEN" }, "ghp_v2");

    const r2 = await injectSecretsIntoSandbox({
      secrets,
      files: provider,
      handle,
      tenantId: "t2",
      keys: ["GITHUB_TOKEN"],
    });
    expect(r2.injected).toEqual(["GITHUB_TOKEN"]);

    const after = await provider.getFile(handle, ".env");
    expect(after).toContain('GITHUB_TOKEN="ghp_v2"');
    expect(after).not.toContain("ghp_v1");
  });

  it("rejects path traversal", async () => {
    const provider = new LocalProcessProvider({
      controlPlaneUrl: "ws://unused",
      spawner: fakeSpawner,
      workdirRoot,
    });

    const handle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);

    // Relative escape via ".."
    await expect(
      provider.putFile(handle, "../escape", "x"),
    ).rejects.toThrow();

    // Absolute path
    await expect(
      provider.putFile(handle, "/etc/passwd", "x"),
    ).rejects.toThrow();
  });

  it("writes an empty file when no keys resolve", async () => {
    const secrets = new FakeSecrets();

    const provider = new LocalProcessProvider({
      controlPlaneUrl: "ws://unused",
      spawner: fakeSpawner,
      workdirRoot,
    });

    const handle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);

    const result = await injectSecretsIntoSandbox({
      secrets,
      files: provider,
      handle,
      tenantId: "t3",
      keys: ["NONE1", "NONE2"],
    });

    expect(result.injected).toEqual([]);
    expect([...result.missing].sort()).toEqual(["NONE1", "NONE2"]);

    // Should be empty string, not null (the file exists but is empty)
    const content = await provider.getFile(handle, ".env");
    expect(content).toBe("");
  });
});

describe("injectResolvedSecretsIntoSandbox — pre-resolved (gated) map", () => {
  const handle: SandboxHandle = { provider: "bridge", sandboxId: "s1", providerObjectId: "s1" };

  it("renders the caller's already-resolved map as a dotenv (all injected, none missing)", async () => {
    const files = new FakeSandboxFiles();
    const result = await injectResolvedSecretsIntoSandbox({
      files,
      handle,
      secrets: { GITHUB_TOKEN: "ghp_x", NPM_TOKEN: "npm_y" },
    });
    expect(result.path).toBe(".env");
    expect(result.injected.sort()).toEqual(["GITHUB_TOKEN", "NPM_TOKEN"]);
    expect(result.missing).toEqual([]);
    const env = await files.getFile(handle, ".env");
    expect(env).toContain('GITHUB_TOKEN="ghp_x"');
    expect(env).toContain('NPM_TOKEN="npm_y"');
  });

  it("escapes quotes, backslashes and newlines (dotenv-safe)", async () => {
    const files = new FakeSandboxFiles();
    await injectResolvedSecretsIntoSandbox({
      files,
      handle,
      secrets: { TRICKY: 'a"b\\c\nd' },
    });
    const env = await files.getFile(handle, ".env");
    expect(env).toBe('TRICKY="a\\"b\\\\c\\nd"\n');
  });

  it("honors a custom path and writes an empty file for an empty map", async () => {
    const files = new FakeSandboxFiles();
    const result = await injectResolvedSecretsIntoSandbox({
      files,
      handle,
      secrets: {},
      path: "config/.env",
    });
    expect(result.path).toBe("config/.env");
    expect(result.injected).toEqual([]);
    expect(await files.getFile(handle, "config/.env")).toBe("");
  });
});
