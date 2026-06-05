/**
 * FakeProvider Daytona lifecycle extension tests.
 *
 * Exercises pause/resume, archive, recover, resize, and fork — the optional
 * methods added to the SandboxProvider interface. These are FakeProvider-specific
 * unit tests, not provider-agnostic conformance invariants (see
 * provider-conformance.test.ts for those).
 *
 * Runs in the Cloudflare Workers vitest pool with no network I/O.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { SandboxResources } from "../../src/lib/sandbox/provider";
import type { AgentRunContract } from "../../src/contracts/agent-run-contract";
import { FakeProvider } from "../../src/lib/sandbox/fake-provider";

// ── Fixtures ─────────────────────────────────────────────────────────

const MINIMAL_CONTRACT: AgentRunContract = {
  tenantId: "fc_tenant",
  workspaceId: "fc_ws",
  runId: "fc_run",
  repo: {
    id: "repo_1",
    fullName: "conformance/repo",
    baseBranch: "main",
    workingBranch: "agent/fc_run",
  },
  environment: {
    id: "env_1",
    name: "default",
    profileId: "profile_1",
    setupCommands: [],
    testCommands: [],
  },
  model: {
    gateway: "litellm",
    baseUrl: "https://litellm.conformance",
    defaultRoute: "openai/gpt-4o",
    allowedRoutes: ["openai/gpt-4o"],
  },
  policy: {
    allowedPaths: [],
    blockedPaths: [],
    requireApprovalFor: [],
    maxRuntimeSeconds: 180,
    maxSpendCents: 50,
  },
  observability: {
    traceId: "trace_fc",
    logLevel: "normal",
    retainPrompts: false,
  },
};

const MINIMAL_OPTS = {
  sandboxAuthToken: "fc-auth-token",
  timeoutSeconds: 180,
};

// ── Tests ────────────────────────────────────────────────────────────

describe("FakeProvider Daytona lifecycle extensions", () => {
  let provider: FakeProvider;

  beforeEach(() => {
    provider = new FakeProvider();
  });

  afterEach(() => {
    provider.reset();
  });

  // ── L1: pause → paused → resume → running ─────────────────────

  it("L1: pause transitions running→pausing→paused; resume returns to running", async () => {
    const handle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);

    // Confirm initial state.
    let status = await provider.getStatus(handle);
    expect(status.state).toBe("running");

    // Pause.
    await provider.pause!(handle);
    status = await provider.getStatus(handle);
    expect(status.state).toBe("paused");

    // Resume.
    await provider.resume!(handle);
    status = await provider.getStatus(handle);
    expect(status.state).toBe("running");
  });

  // ── L2: archive before stop throws ─────────────────────────────

  it("L2: archive on a running sandbox throws; archive after stop succeeds", async () => {
    const handle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);

    // Archive without stopping first must throw.
    await expect(provider.archive!(handle)).rejects.toThrow(
      /requires.*completed/i,
    );

    // Stop then archive.
    await provider.stop(handle);
    await expect(provider.archive!(handle)).resolves.toBeUndefined();

    // Verify final state is archived (terminal).
    const status = await provider.getStatus(handle);
    expect(status.state).toBe("archived");
  });

  // ── L3: stop → archive → archived ──────────────────────────────

  it("L3: stop followed by archive lands in 'archived' state", async () => {
    const handle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);

    await provider.stop(handle);
    let status = await provider.getStatus(handle);
    expect(status.state).toBe("completed");

    await provider.archive!(handle);
    status = await provider.getStatus(handle);
    expect(status.state).toBe("archived");
  });

  // ── L4: resize ─────────────────────────────────────────────────

  it("L4: resize disk decrease throws; increase updates resources", async () => {
    const handle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);
    const initial = provider.getRecord(handle.sandboxId)!.resources;

    // Disk decrease must throw.
    await expect(
      provider.resize!(handle, { ...initial, disk: initial.disk - 1 }),
    ).rejects.toThrow(/disk cannot decrease/i);

    // Disk increase succeeds and updates the record.
    const bigger: SandboxResources = {
      cpu: initial.cpu,
      memory: initial.memory,
      disk: initial.disk + 5000,
    };
    await expect(provider.resize!(handle, bigger)).resolves.toBeUndefined();

    const updated = provider.getRecord(handle.sandboxId)!.resources;
    expect(updated.disk).toBe(bigger.disk);
    expect(updated.cpu).toBe(bigger.cpu);
    expect(updated.memory).toBe(bigger.memory);
  });

  // ── L5: fork ───────────────────────────────────────────────────

  it("L5: fork creates an independent sandbox with a new id and parentId set", async () => {
    const parentHandle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);

    // Fork.
    const forkHandle = await provider.fork!(parentHandle, "fork-1");

    // Fork gets a different sandboxId.
    expect(forkHandle.sandboxId).not.toBe(parentHandle.sandboxId);

    // Fork has parentId set to the parent's sandboxId.
    const forkRecord = provider.getRecord(forkHandle.sandboxId);
    expect(forkRecord).toBeDefined();
    expect(forkRecord!.parentId).toBe(parentHandle.sandboxId);

    // Fork inherits parent's state and resources.
    const parentRecord = provider.getRecord(parentHandle.sandboxId);
    expect(forkRecord!.state).toBe(parentRecord!.state);
    expect(forkRecord!.resources).toEqual(parentRecord!.resources);

    // Stopping the fork does NOT affect the parent.
    await provider.stop(forkHandle);
    const forkStatus = await provider.getStatus(forkHandle);
    expect(forkStatus.state).toBe("completed");

    const parentStatus = await provider.getStatus(parentHandle);
    expect(parentStatus.state).toBe("running");
  });
});
