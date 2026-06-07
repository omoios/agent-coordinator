/**
 * Orphan-on-failure tripwire — proves the controller's compensation path
 * destroys the sandbox when agent.startSession throws.
 *
 * If someone removes the `provider.destroy(handle)` line in the catch block
 * (src/lib/controller/controller-impl.ts:109), this test fails:
 *   "expected >= 1, got 0"
 *
 * @rule R11, R21 — guaranteed release, compensation
 */

import { describe, it, expect } from "vitest";
import { DoAgentController } from "../../../src/lib/controller/controller-impl";
import { FakeProvider } from "../../../src/lib/sandbox/fake-provider";
import { FakeCodingAgent } from "../../../src/lib/agent/fake-coding-agent";
import { MemoryEventSink } from "../../../src/lib/controller/event-sink";
import { DisruptingCodingAgent } from "../../../src/lib/ports/disruptor";
import { parseRunContract } from "../../../src/contracts/agent-run-contract";
import type { AgentRunContract } from "../../../src/contracts/agent-run-contract";

// ---------------------------------------------------------------------------
// Factory — mirror disruption.test.ts
// ---------------------------------------------------------------------------

function contract(runId: string): AgentRunContract {
  return parseRunContract({
    tenantId: "tenant-1",
    workspaceId: "acme/web",
    runId,
    repo: { id: "acme/web", fullName: "acme/web", baseBranch: "main", workingBranch: `agent/${runId}` },
    environment: { id: "env-1", name: "default", profileId: "prof-1" },
    model: { gateway: "litellm", baseUrl: "https://gw.local", defaultRoute: "openai/gpt-4o", allowedRoutes: ["openai/gpt-4o"] },
    policy: { maxRuntimeSeconds: 3600, maxSpendCents: null },
    observability: { traceId: `trace-${runId}` },
  });
}

// ---------------------------------------------------------------------------
// DestroyTrackingProvider — records every destroy(handle) call
// ---------------------------------------------------------------------------

class DestroyTrackingProvider extends FakeProvider {
  readonly destroyed: string[] = [];

  async destroy(handle: Parameters<FakeProvider["destroy"]>[0]): Promise<void> {
    this.destroyed.push(handle.sandboxId);
    await super.destroy(handle);
  }
}

// ---------------------------------------------------------------------------
// Tripwire
// ---------------------------------------------------------------------------

describe("tripwire — orphan-on-failure", () => {
  it("startSession failure triggers sandbox destroy (no orphan)", async () => {
    const provider = new DestroyTrackingProvider();
    const controller = new DoAgentController({
      provider,
      agent: new DisruptingCodingAgent(new FakeCodingAgent(), { failStartSession: true }),
      sink: new MemoryEventSink(),
      reconnectWindowMs: 1,
    });

    // startRun should throw because agent.startSession is disrupted
    await expect(controller.startRun(contract("orphan-trip-1"))).rejects.toThrow();

    // The compensation path must have fired — the created sandbox was destroyed
    expect(provider.destroyed.length).toBeGreaterThanOrEqual(1);
  });

  it("happy path does not call destroy", async () => {
    const provider = new DestroyTrackingProvider();
    const controller = new DoAgentController({
      provider,
      agent: new FakeCodingAgent(),
      sink: new MemoryEventSink(),
      reconnectWindowMs: 1,
    });

    const result = await controller.startRun(contract("orphan-trip-2"));

    expect(result).toHaveProperty("runId");
    expect(result).toHaveProperty("handle");
    expect(provider.destroyed).toHaveLength(0);
  });
});
