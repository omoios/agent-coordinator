/**
 * Node lane — AcpControlPlane.injectSecrets: the LIVE control-plane trigger for
 * on-the-fly secret injection (P3). The control plane is the local twin of the
 * SessionDO; this proves a real (local) session can resolve a tenant's secrets
 * via the SecretsManager port and deliver them through the bound SandboxFiles
 * seam, on demand, while the sandbox runs.
 *
 * Deterministic + CI-safe: FakeSecrets + FakeSandboxFiles, no real process, no
 * agent binary. The end-to-end proof against a REAL LocalProcessProvider sandbox
 * dir is the opt-in scripts/local-acp-inject-e2e.ts.
 *
 * Fail-closed cases are first-class here — injection MUST refuse when there is
 * no secrets manager, no bound tenant, or no bound files seam.
 */
import { afterEach, describe, expect, it } from "vitest";
import { AcpControlPlane } from "../../src/lib/sandbox/local-bridge/acp-control-plane";
import { FakeSecrets } from "../../src/lib/secrets/fake-secrets";
import { FakeSandboxFiles } from "../../src/lib/sandbox/fake-sandbox-files";
import type { SandboxHandle } from "../../src/lib/sandbox/provider";

let cp: AcpControlPlane | undefined;

afterEach(async () => {
  await cp?.close().catch(() => {});
  cp = undefined;
});

/** A handle for the FakeSandboxFiles store — only sandboxId is load-bearing. */
function handleFor(sandboxId: string): SandboxHandle {
  return { provider: "fake", sandboxId, providerObjectId: sandboxId };
}

describe("AcpControlPlane.injectSecrets — live control-plane injection trigger", () => {
  it("resolves the bound tenant's secrets and delivers them as a dotenv file", async () => {
    const secrets = new FakeSecrets();
    await secrets.set({ tenantId: "t1", key: "GITHUB_TOKEN" }, "ghp_live");
    await secrets.set({ tenantId: "t1", key: "NPM_TOKEN" }, "npm_live");

    cp = await AcpControlPlane.start({ secrets });
    const prov = cp.provisionSandbox({ tenantId: "t1" });
    const files = new FakeSandboxFiles();
    cp.bindSandboxFiles(prov.sandboxId, files, handleFor(prov.sandboxId));

    const result = await cp.injectSecrets(prov.sandboxId, ["GITHUB_TOKEN", "NPM_TOKEN", "MISSING_KEY"]);

    expect(result.path).toBe(".env");
    expect(result.injected.sort()).toEqual(["GITHUB_TOKEN", "NPM_TOKEN"]);
    expect(result.missing).toEqual(["MISSING_KEY"]);

    const env = await files.getFile(handleFor(prov.sandboxId), ".env");
    expect(env).toContain('GITHUB_TOKEN="ghp_live"');
    expect(env).toContain('NPM_TOKEN="npm_live"');
    expect(env).not.toContain("MISSING_KEY");
  });

  it("honors a custom path and re-injecting overwrites with the latest value", async () => {
    const secrets = new FakeSecrets();
    await secrets.set({ tenantId: "t1", key: "GITHUB_TOKEN" }, "ghp_v1");

    cp = await AcpControlPlane.start({ secrets });
    const prov = cp.provisionSandbox({ tenantId: "t1" });
    const files = new FakeSandboxFiles();
    cp.bindSandboxFiles(prov.sandboxId, files, handleFor(prov.sandboxId));

    await cp.injectSecrets(prov.sandboxId, ["GITHUB_TOKEN"], { path: "config/.env" });
    expect(await files.getFile(handleFor(prov.sandboxId), "config/.env")).toContain('GITHUB_TOKEN="ghp_v1"');

    // Front-end rotates the secret — the next injection must reflect it (no staleness).
    await secrets.set({ tenantId: "t1", key: "GITHUB_TOKEN" }, "ghp_v2");
    await cp.injectSecrets(prov.sandboxId, ["GITHUB_TOKEN"], { path: "config/.env" });
    const env = await files.getFile(handleFor(prov.sandboxId), "config/.env");
    expect(env).toContain('GITHUB_TOKEN="ghp_v2"');
    expect(env).not.toContain("ghp_v1");
  });

  it("scopes strictly to the bound tenant — another tenant's value never leaks", async () => {
    const secrets = new FakeSecrets();
    await secrets.set({ tenantId: "t1", key: "GITHUB_TOKEN" }, "ghp_t1");
    await secrets.set({ tenantId: "t2", key: "GITHUB_TOKEN" }, "ghp_t2");

    cp = await AcpControlPlane.start({ secrets });
    const prov = cp.provisionSandbox({ tenantId: "t1" });
    const files = new FakeSandboxFiles();
    cp.bindSandboxFiles(prov.sandboxId, files, handleFor(prov.sandboxId));

    await cp.injectSecrets(prov.sandboxId, ["GITHUB_TOKEN"]);
    const env = await files.getFile(handleFor(prov.sandboxId), ".env");
    expect(env).toContain('GITHUB_TOKEN="ghp_t1"');
    expect(env).not.toContain("ghp_t2");
  });

  it("FAIL-CLOSED: refuses when no SecretsManager is configured", async () => {
    cp = await AcpControlPlane.start(); // no secrets
    const prov = cp.provisionSandbox({ tenantId: "t1" });
    cp.bindSandboxFiles(prov.sandboxId, new FakeSandboxFiles(), handleFor(prov.sandboxId));

    await expect(cp.injectSecrets(prov.sandboxId, ["GITHUB_TOKEN"])).rejects.toThrow(
      /no SecretsManager/i,
    );
  });

  it("FAIL-CLOSED: refuses when the sandbox has no tenant bound", async () => {
    cp = await AcpControlPlane.start({ secrets: new FakeSecrets() });
    const prov = cp.provisionSandbox(); // no tenantId
    cp.bindSandboxFiles(prov.sandboxId, new FakeSandboxFiles(), handleFor(prov.sandboxId));

    await expect(cp.injectSecrets(prov.sandboxId, ["GITHUB_TOKEN"])).rejects.toThrow(/no tenant bound/i);
  });

  it("FAIL-CLOSED: refuses when the files seam was never bound", async () => {
    cp = await AcpControlPlane.start({ secrets: new FakeSecrets() });
    const prov = cp.provisionSandbox({ tenantId: "t1" });
    // bindSandboxFiles intentionally NOT called.

    await expect(cp.injectSecrets(prov.sandboxId, ["GITHUB_TOKEN"])).rejects.toThrow(/files not bound/i);
  });

  it("FAIL-CLOSED: refuses an unknown sandbox id", async () => {
    cp = await AcpControlPlane.start({ secrets: new FakeSecrets() });
    await expect(cp.injectSecrets("sb-does-not-exist", ["GITHUB_TOKEN"])).rejects.toThrow(
      /unknown sandbox/i,
    );
  });

  it("bindSandboxFiles refuses an unknown sandbox id", async () => {
    cp = await AcpControlPlane.start({ secrets: new FakeSecrets() });
    expect(() => cp!.bindSandboxFiles("sb-nope", new FakeSandboxFiles(), handleFor("sb-nope"))).toThrow(
      /unknown sandbox/i,
    );
  });

  it("FAIL-CLOSED: bindSandboxFiles refuses a handle for a different sandbox", async () => {
    cp = await AcpControlPlane.start({ secrets: new FakeSecrets() });
    const prov = cp.provisionSandbox({ tenantId: "t1" });
    // A handle whose sandboxId is the real delivery routing key but points
    // elsewhere must be rejected (would misroute secrets into another box).
    expect(() =>
      cp!.bindSandboxFiles(prov.sandboxId, new FakeSandboxFiles(), handleFor("sb-other")),
    ).toThrow(/does not match bound sandbox/i);
  });
});
