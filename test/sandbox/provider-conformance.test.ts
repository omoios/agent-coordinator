/**
 * SandboxProvider conformance invariants.
 *
 * Asserts every method on the SandboxProvider interface against a
 * `new FakeProvider()`. These tests check the behavioural contract that any
 * provider adapter (Modal, Daytona, e2b, Fly) must satisfy — they are
 * provider-agnostic invariants, not FakeProvider-specific unit tests.
 *
 * Runs in the Cloudflare Workers vitest pool with no network I/O.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type {
  CreateOpts,
  SandboxState,
} from "../../src/lib/sandbox/provider";
import type { AgentRunContract } from "../../src/contracts/agent-run-contract";
import { FakeProvider } from "../../src/lib/sandbox/fake-provider";

// ── Helpers ──────────────────────────────────────────────────────────

// Every value in the 13-state lifecycle.
const ALL_STATES: SandboxState[] = [
  "queued",
  "allocating",
  "booting",
  "bootstrapping",
  "running",
  "snapshotting",
  "awaiting_approval",
  "cancelling",
  "completed",
  "failed",
  "timed_out",
  "cleanup_pending",
  "destroyed",
  "pausing",
  "paused",
  "archiving",
  "archived",
  "resizing",
  "restoring",
];

// Small static lookup — the four terminal states.
const isTerminal = (s: SandboxState): boolean =>
  s === "completed" ||
  s === "failed" ||
  s === "timed_out" ||
  s === "destroyed";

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

const MINIMAL_OPTS: CreateOpts = {
  sandboxAuthToken: "fc-auth-token",
  timeoutSeconds: 180,
};

// ── Tests ────────────────────────────────────────────────────────────

describe("SandboxProvider conformance invariants", () => {
  let provider: FakeProvider;

  beforeEach(() => {
    provider = new FakeProvider();
  });

  afterEach(() => {
    provider.reset();
  });

  // ── C1: create → handle → running ───────────────────────────────

  it("C1: create returns handle with non-empty sandboxId + providerObjectId; getStatus eventually running", async () => {
    const handle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);

    expect(handle.provider).toBe("fake");
    expect(handle.sandboxId).toBeTruthy();
    expect(typeof handle.sandboxId).toBe("string");
    expect(handle.providerObjectId).toBeTruthy();
    expect(typeof handle.providerObjectId).toBe("string");

    // FakeProvider reaches "running" immediately upon create.
    const status = await provider.getStatus(handle);
    expect(status.state).toBe("running");
    // Non-terminal implies the sandbox is alive.
    expect(isTerminal(status.state)).toBe(false);
  });

  // ── C2: manual snapshot ─────────────────────────────────────────

  it("C2: snapshot(handle, 'manual') yields a SnapshotRef with provider, ref, reason", async () => {
    const handle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);
    const ref = await provider.snapshot(handle, "manual");

    expect(ref.provider).toBe(provider.name);
    expect(ref.ref).toBeTruthy();
    expect(typeof ref.ref).toBe("string");
    expect(ref.reason).toBe("manual");
    expect(ref.runId).toBe(handle.sandboxId);
    expect(typeof ref.takenAt).toBe("number");
    expect(Number.isFinite(ref.takenAt)).toBe(true);
  });

  // ── C3: restore → restoredFrom ──────────────────────────────────

  it("C3: restore(contract, ref, opts) returns handle whose record carries restoredFrom", async () => {
    const handle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);
    const ref = await provider.snapshot(handle, "manual");

    const restoredHandle = await provider.restore(
      MINIMAL_CONTRACT,
      ref,
      MINIMAL_OPTS,
    );

    // The restored handle is a DIFFERENT sandbox (new id).
    expect(restoredHandle.sandboxId).toBeTruthy();
    expect(restoredHandle.sandboxId).not.toBe(handle.sandboxId);

    // Inspect the fake's internal record.
    const record = provider.getRecord(restoredHandle.sandboxId);
    expect(record).toBeDefined();
    expect(record!.restoredFrom).toBe(ref.ref);
  });

  // ── C4: stop idempotency + terminal state ───────────────────────

  it("C4: stop(handle) twice does not throw; getStatus afterwards is terminal", async () => {
    const handle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);

    // First stop.
    await expect(provider.stop(handle)).resolves.toBeUndefined();

    // Second stop — the conformance invariant requires idempotency (no throw).
    // FakeProvider currently throws on a terminal sandbox, so this assertion
    // will fail until that gap is resolved.
    await expect(provider.stop(handle)).resolves.toBeUndefined();

    // The sandbox must be in a terminal state.
    const status = await provider.getStatus(handle);
    expect(isTerminal(status.state)).toBe(true);
  });

  // ── C5: state membership ────────────────────────────────────────

  it("C5: every getStatus().state is a member of the SandboxState union", async () => {
    const handle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);

    // After create → "running".
    const s0 = await provider.getStatus(handle);
    expect(ALL_STATES).toContain(s0.state);

    // After stop → "completed" (terminal).
    await provider.stop(handle);
    const s1 = await provider.getStatus(handle);
    expect(ALL_STATES).toContain(s1.state);
    expect(isTerminal(s1.state)).toBe(true);
  });

  // ── C6: distinct snapshot refs + multiple restores ──────────────

  it("C6: two manual snapshots produce different ref.ref strings; both restore without throwing", async () => {
    const handle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);

    const ref1 = await provider.snapshot(handle, "manual");
    const ref2 = await provider.snapshot(handle, "manual");

    // Each snapshot gets a distinct ref string.
    expect(ref1.ref).not.toBe(ref2.ref);

    // Both restores succeed and reference the correct snapshot.
    const h1 = await provider.restore(MINIMAL_CONTRACT, ref1, MINIMAL_OPTS);
    expect(provider.getRecord(h1.sandboxId)?.restoredFrom).toBe(ref1.ref);

    const h2 = await provider.restore(MINIMAL_CONTRACT, ref2, MINIMAL_OPTS);
    expect(provider.getRecord(h2.sandboxId)?.restoredFrom).toBe(ref2.ref);
  });
});
