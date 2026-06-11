/**
 * Node lane — AcpControlPlane sandbox provisioning lifecycle (session-owned).
 *
 * Proves the create -> ready -> stop -> destroy flow the control plane now owns,
 * with secret injection auto-firing on create (reusing the P3 trigger). The
 * control plane is the local twin of the prod SessionDO spawn path.
 *
 * Deterministic + CI-safe: a real `LocalProvider` (honors the control-plane
 * pre-minted id; pure FSM, no OS process) + FakeSandboxFiles + FakeSecrets. The
 * real-process proof is the opt-in scripts/local-acp-lifecycle-e2e.ts.
 */
import { afterEach, describe, expect, it } from "vitest";
import { AcpControlPlane } from "../../src/lib/sandbox/local-bridge/acp-control-plane";
import { LocalProvider, MemorySandboxStore } from "../../src/lib/sandbox/local-provider";
import { FakeProvider } from "../../src/lib/sandbox/fake-provider";
import { FakeSandboxFiles } from "../../src/lib/sandbox/fake-sandbox-files";
import { FakeSecrets } from "../../src/lib/secrets/fake-secrets";
import { MINIMAL_CONTRACT } from "../sandbox/provider-conformance-suite";
import type { SandboxHandle, SandboxProvider } from "../../src/lib/sandbox/provider";
import type { SecretsManager } from "../../src/lib/secrets/secrets-manager";
import { WebSocket } from "ws";

const TENANT = MINIMAL_CONTRACT.tenantId; // "fc_tenant"

let cp: AcpControlPlane | undefined;

afterEach(async () => {
  await cp?.close().catch(() => {});
  cp = undefined;
});

function localBundle(files = new FakeSandboxFiles()) {
  return { provider: new LocalProvider(new MemorySandboxStore()), files };
}

function handleFor(sandboxId: string): SandboxHandle {
  return { provider: "fake", sandboxId, providerObjectId: sandboxId };
}

/** Raw sandbox-side dial; resolves whether the control-plane handshake accepted. */
function dialRaw(
  plane: AcpControlPlane,
  sessionId: string,
  sandboxId: string,
  token: string,
): Promise<{ ok: boolean; status?: number }> {
  const url = `${plane.url}/api/sessions/${sessionId}/ws?type=sandbox`;
  const ws = new WebSocket(url, {
    headers: { Authorization: `Bearer ${token}`, "X-Sandbox-ID": sandboxId },
  });
  return new Promise((resolve) => {
    ws.on("open", () => {
      ws.close();
      resolve({ ok: true });
    });
    ws.on("unexpected-response", (_req, res) => resolve({ ok: false, status: res.statusCode }));
    ws.on("error", () => resolve({ ok: false }));
  });
}

/** A SandboxProvider delegating to a real LocalProvider while recording
 *  create/destroy (to prove teardown). */
function spyProvider(): { provider: SandboxProvider; created: string[]; destroyed: string[] } {
  const inner = new LocalProvider(new MemorySandboxStore());
  const created: string[] = [];
  const destroyed: string[] = [];
  const provider: SandboxProvider = {
    name: "spy",
    create: async (c, o) => {
      const h = await inner.create(c, o);
      created.push(h.sandboxId);
      return h;
    },
    restore: (c, s, o) => inner.restore(c, s, o),
    snapshot: (h, r) => inner.snapshot(h, r),
    reattach: (h) => inner.reattach(h),
    stop: (h) => inner.stop(h),
    destroy: async (h) => {
      destroyed.push(h.sandboxId);
      await inner.destroy(h);
    },
    getStatus: (h) => inner.getStatus(h),
  };
  return { provider, created, destroyed };
}

/** A SecretsManager whose list() fails — a DB/network error mid-create. */
const boomSecrets: SecretsManager = {
  name: "boom",
  get: async () => null,
  set: async () => {},
  list: async () => {
    throw new Error("DB down");
  },
  delete: async () => {},
};

describe("AcpControlPlane — sandbox provisioning lifecycle", () => {
  it("create -> running -> stop -> destroy, with secrets auto-injected on create", async () => {
    const secrets = new FakeSecrets();
    await secrets.set({ tenantId: TENANT, key: "GITHUB_TOKEN" }, "ghp_boot");
    await secrets.set({ tenantId: TENANT, key: "NPM_TOKEN" }, "npm_boot");
    const files = new FakeSandboxFiles();

    cp = await AcpControlPlane.start({ secrets, sandboxFactory: () => localBundle(files) });

    const { provisioned, handle, injection } = await cp.createSandbox({ contract: MINIMAL_CONTRACT });

    // The provider honored the control-plane-minted id (handshake invariant).
    expect(handle.sandboxId).toBe(provisioned.sandboxId);

    // Provider FSM reports running (provider-level "ready").
    const status = await cp.sandboxStatus(provisioned.sandboxId);
    expect(status.state).toBe("running");

    // Auto-injection fired with ALL the tenant's keys (no injectKeys given).
    expect(injection).not.toBeNull();
    expect(injection!.injected.sort()).toEqual(["GITHUB_TOKEN", "NPM_TOKEN"]);
    const env = await files.getFile(handle, ".env");
    expect(env).toContain('GITHUB_TOKEN="ghp_boot"');
    expect(env).toContain('NPM_TOKEN="npm_boot"');

    // Graceful stop -> completed.
    await cp.stopSandbox(provisioned.sandboxId);
    expect((await cp.sandboxStatus(provisioned.sandboxId)).state).toBe("completed");

    // Hard teardown drops the state entirely.
    await cp.destroySandbox(provisioned.sandboxId);
    await expect(cp.sandboxStatus(provisioned.sandboxId)).rejects.toThrow(/unknown sandbox/i);
  });

  it("createSandbox with explicit injectKeys delivers only that subset", async () => {
    const secrets = new FakeSecrets();
    await secrets.set({ tenantId: TENANT, key: "GITHUB_TOKEN" }, "ghp_x");
    await secrets.set({ tenantId: TENANT, key: "NPM_TOKEN" }, "npm_x");
    const files = new FakeSandboxFiles();

    cp = await AcpControlPlane.start({ secrets, sandboxFactory: () => localBundle(files) });
    const { handle, injection } = await cp.createSandbox({
      contract: MINIMAL_CONTRACT,
      injectKeys: ["GITHUB_TOKEN"],
    });

    expect(injection!.injected).toEqual(["GITHUB_TOKEN"]);
    const env = await files.getFile(handle, ".env");
    expect(env).toContain('GITHUB_TOKEN="ghp_x"');
    expect(env).not.toContain("NPM_TOKEN");
  });

  it("createSandbox runs the lifecycle with NO injection when no SecretsManager is set", async () => {
    const files = new FakeSandboxFiles();
    cp = await AcpControlPlane.start({ sandboxFactory: () => localBundle(files) });

    const { provisioned, handle, injection } = await cp.createSandbox({ contract: MINIMAL_CONTRACT });

    expect(injection).toBeNull();
    expect((await cp.sandboxStatus(provisioned.sandboxId)).state).toBe("running");
    expect(await files.getFile(handle, ".env")).toBeNull(); // nothing written
  });

  it("FAIL-CLOSED: createSandbox refuses when no sandbox factory is configured", async () => {
    cp = await AcpControlPlane.start({ secrets: new FakeSecrets() });
    await expect(cp.createSandbox({ contract: MINIMAL_CONTRACT })).rejects.toThrow(
      /no sandbox factory/i,
    );
  });

  it("FAIL-CLOSED: a provider that ignores settings.sandboxId is torn down and rejected", async () => {
    // FakeProvider mints its own id, so it can never honor the pre-minted id the
    // dial-back handshake is keyed by — createSandbox must refuse, not orphan it.
    const provider = new FakeProvider();
    cp = await AcpControlPlane.start({
      secrets: new FakeSecrets(),
      sandboxFactory: () => ({ provider, files: new FakeSandboxFiles() }),
    });

    await expect(cp.createSandbox({ contract: MINIMAL_CONTRACT })).rejects.toThrow(
      /must honor settings\.sandboxId/i,
    );
    // The orphan it minted was torn down (its record is in the terminal
    // "destroyed" state — FakeProvider keeps a tombstone rather than deleting).
    expect((await provider.getStatus(handleFor("fake-sbox-1"))).state).toBe("destroyed");
  });

  it("FAIL-CLOSED: stop/status of an unknown sandbox throws", async () => {
    cp = await AcpControlPlane.start({ sandboxFactory: () => localBundle() });
    await expect(cp.stopSandbox("sb-nope")).rejects.toThrow(/unknown sandbox/i);
    await expect(cp.sandboxStatus("sb-nope")).rejects.toThrow(/unknown sandbox/i);
  });

  it("destroySandbox is idempotent for an unknown sandbox (no throw)", async () => {
    cp = await AcpControlPlane.start({ sandboxFactory: () => localBundle() });
    await expect(cp.destroySandbox("sb-nope")).resolves.toBeUndefined();
  });

  it("pins session==run so the spawned box can dial back (handshake invariant)", async () => {
    cp = await AcpControlPlane.start({ sandboxFactory: () => localBundle() });
    const { provisioned } = await cp.createSandbox({ contract: MINIMAL_CONTRACT });

    // The bug this guards: a random sessionId would 401 every real dial-back,
    // since the spawned box dials with SESSION_ID = contract.runId.
    expect(provisioned.sessionId).toBe(MINIMAL_CONTRACT.runId);

    // A sandbox dialing with the run id (== its SESSION_ID) is accepted...
    const accepted = await dialRaw(cp, MINIMAL_CONTRACT.runId, provisioned.sandboxId, provisioned.sandboxAuthToken);
    expect(accepted.ok).toBe(true);

    // ...and a wrong session id is rejected (the check is live, not vacuous).
    const rejected = await dialRaw(cp, "wrong-session", provisioned.sandboxId, provisioned.sandboxAuthToken);
    expect(rejected.ok).toBe(false);
  });

  it("FAIL-CLOSED: tears down the spawned sandbox if secret resolution throws after create", async () => {
    const { provider, created, destroyed } = spyProvider();
    cp = await AcpControlPlane.start({
      secrets: boomSecrets,
      sandboxFactory: () => ({ provider, files: new FakeSandboxFiles() }),
    });

    await expect(cp.createSandbox({ contract: MINIMAL_CONTRACT })).rejects.toThrow(/DB down/);

    // The sandbox was spawned then torn down — no leaked process/state.
    expect(created).toHaveLength(1);
    expect(destroyed).toEqual(created);
  });
});
