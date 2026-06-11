/**
 * Shared SandboxProvider conformance suite — the behavioural contract every
 * provider adapter (Fake, Local, LocalProcess, Modal, Daytona, …) must satisfy,
 * expressed with INTERFACE METHODS ONLY (no peeking at an adapter's internals).
 *
 * Extracted into a (non-`.test`) helper so BOTH lanes import it without
 * re-running each other's invocations: the Workers pool runs Fake/Local
 * (`provider-conformance.test.ts`); the Node lane runs LocalProcessProvider
 * (`test/node/local-process-provider.conformance.test.ts`). One bar, every adapter.
 *
 * @rule R9, R10 — explicit lifecycle, terminal states immutable
 * Search: .opencode/rules/port-contracts.md
 */
import { describe, it, expect, beforeEach } from "vitest";
import type { CreateOpts, SandboxProvider, SandboxState } from "../../src/lib/sandbox/provider";
import type { AgentRunContract } from "../../src/contracts/agent-run-contract";

const ALL_STATES: SandboxState[] = [
  "queued", "allocating", "booting", "bootstrapping", "running",
  "snapshotting", "awaiting_approval", "cancelling", "completed", "failed",
  "timed_out", "cleanup_pending", "destroyed", "pausing", "paused",
  "archiving", "archived", "resizing", "restoring",
];

const isTerminal = (s: SandboxState): boolean =>
  s === "completed" || s === "failed" || s === "timed_out" || s === "destroyed";

export const MINIMAL_CONTRACT: AgentRunContract = {
  tenantId: "fc_tenant",
  workspaceId: "fc_ws",
  runId: "fc_run",
  repo: { id: "repo_1", fullName: "conformance/repo", baseBranch: "main", workingBranch: "agent/fc_run" },
  environment: { id: "env_1", name: "default", profileId: "profile_1", setupCommands: [], testCommands: [] },
  model: {
    gateway: "litellm",
    baseUrl: "https://litellm.conformance",
    defaultRoute: "openai/gpt-4o",
    allowedRoutes: ["openai/gpt-4o"],
  },
  policy: { allowedPaths: [], blockedPaths: [], requireApprovalFor: [], maxRuntimeSeconds: 180, maxSpendCents: 50 },
  observability: { traceId: "trace_fc", logLevel: "normal", retainPrompts: false },
};

export const MINIMAL_OPTS: CreateOpts = { sandboxAuthToken: "fc-auth-token", timeoutSeconds: 180 };

export function runProviderConformanceSuite(
  label: string,
  makeProvider: () => SandboxProvider,
): void {
  describe(`SandboxProvider conformance — ${label}`, () => {
    let provider: SandboxProvider;
    beforeEach(() => {
      provider = makeProvider(); // fresh instance per test — no cross-test state
    });

    it("C1: create returns a handle with non-empty ids; getStatus reports a valid, non-terminal state", async () => {
      const handle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);
      expect(handle.provider).toBe(provider.name);
      expect(typeof handle.sandboxId).toBe("string");
      expect(handle.sandboxId).toBeTruthy();
      expect(typeof handle.providerObjectId).toBe("string");
      expect(handle.providerObjectId).toBeTruthy();
      const status = await provider.getStatus(handle);
      expect(ALL_STATES).toContain(status.state);
      expect(isTerminal(status.state)).toBe(false);
    });

    it("C2: snapshot(handle, 'manual') yields a SnapshotRef with provider, ref, reason, runId, takenAt", async () => {
      const handle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);
      const ref = await provider.snapshot(handle, "manual");
      expect(ref.provider).toBe(provider.name);
      expect(typeof ref.ref).toBe("string");
      expect(ref.ref).toBeTruthy();
      expect(ref.reason).toBe("manual");
      expect(ref.runId).toBe(handle.sandboxId);
      expect(typeof ref.takenAt).toBe("number");
      expect(Number.isFinite(ref.takenAt)).toBe(true);
    });

    it("C3: restore(contract, ref, opts) returns a distinct, non-terminal handle", async () => {
      const handle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);
      const ref = await provider.snapshot(handle, "manual");
      const restored = await provider.restore(MINIMAL_CONTRACT, ref, MINIMAL_OPTS);
      expect(restored.sandboxId).toBeTruthy();
      expect(restored.sandboxId).not.toBe(handle.sandboxId);
      const status = await provider.getStatus(restored);
      expect(ALL_STATES).toContain(status.state);
      expect(isTerminal(status.state)).toBe(false);
    });

    it("C4: stop(handle) twice does not throw; getStatus afterwards is terminal", async () => {
      const handle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);
      await expect(provider.stop(handle)).resolves.toBeUndefined();
      await expect(provider.stop(handle)).resolves.toBeUndefined(); // idempotent
      const status = await provider.getStatus(handle);
      expect(isTerminal(status.state)).toBe(true);
    });

    it("C5: every getStatus().state is a member of the SandboxState union", async () => {
      const handle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);
      const s0 = await provider.getStatus(handle);
      expect(ALL_STATES).toContain(s0.state);
      await provider.stop(handle);
      const s1 = await provider.getStatus(handle);
      expect(ALL_STATES).toContain(s1.state);
      expect(isTerminal(s1.state)).toBe(true);
    });

    it("C6: two manual snapshots produce different ref strings; both restore to distinct, alive sandboxes", async () => {
      const handle = await provider.create(MINIMAL_CONTRACT, MINIMAL_OPTS);
      const ref1 = await provider.snapshot(handle, "manual");
      const ref2 = await provider.snapshot(handle, "manual");
      expect(ref1.ref).not.toBe(ref2.ref);
      const h1 = await provider.restore(MINIMAL_CONTRACT, ref1, MINIMAL_OPTS);
      const h2 = await provider.restore(MINIMAL_CONTRACT, ref2, MINIMAL_OPTS);
      expect(h1.sandboxId).not.toBe(h2.sandboxId);
      expect(isTerminal((await provider.getStatus(h1)).state)).toBe(false);
      expect(isTerminal((await provider.getStatus(h2)).state)).toBe(false);
    });
  });
}
