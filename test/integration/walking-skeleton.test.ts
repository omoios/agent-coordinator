/**
 * Walking skeleton — the whole run lifecycle, end-to-end, in memory, on the
 * laptop, with ZERO infra (no Modal, no real LLM, no network, no Postgres).
 *
 * Wires the Fake adapter for EVERY port the controller touches into the real
 * `DoAgentController` and drives a full run: parse a real contract → spawn →
 * prompt → assert the GOLDEN event sequence streamed into the sink in order →
 * snapshot → cancel. This is the Tier-0 proof from
 * docs/design/sandboxes-and-snapshots/architecture-ports.md (§7/§9): if this is
 * green, the domain is exercised end-to-end and a real adapter is "fill the slot."
 *
 * @rule R9–R22 — lifecycle, event sourcing, effects, idempotency
 * Search: .opencode/rules/port-contracts.md, event-sourcing.md, effects-outbox.md
 */

import { describe, it, expect } from "vitest";
import { DoAgentController } from "../../src/lib/controller/controller-impl";
import { FakeProvider } from "../../src/lib/sandbox/fake-provider";
import { FakeCodingAgent } from "../../src/lib/agent/fake-coding-agent";
import { MemoryEventSink } from "../../src/lib/controller/event-sink";
import { GOLDEN_RUN_EVENTS } from "../fixtures/golden-event-sequence";
import { parseRunContract } from "../../src/contracts/agent-run-contract";
import type { AgentRunContract } from "../../src/contracts/agent-run-contract";

function skeletonContract(runId: string): AgentRunContract {
  // Parse a REAL contract (validates + fills defaults + checks defaultRoute ∈
  // allowedRoutes). workspaceId = the repo (workspace ≈ repo).
  return parseRunContract({
    tenantId: "tenant-1",
    workspaceId: "acme/web",
    runId,
    repo: {
      id: "acme/web",
      fullName: "acme/web",
      baseBranch: "main",
      workingBranch: `agent/${runId}`,
    },
    environment: { id: "env-1", name: "default", profileId: "prof-1" },
    model: {
      gateway: "litellm",
      baseUrl: "https://gateway.local",
      defaultRoute: "openai/gpt-4o",
      allowedRoutes: ["openai/gpt-4o"],
    },
    policy: { maxRuntimeSeconds: 3600, maxSpendCents: null },
    observability: { traceId: `trace-${runId}` },
  });
}

describe("walking skeleton — full run lifecycle in-memory (all fakes)", () => {
  it("spawns, prompts, streams the golden sequence into the sink, snapshots, cancels", async () => {
    const provider = new FakeProvider();
    const agent = new FakeCodingAgent(GOLDEN_RUN_EVENTS);
    const sink = new MemoryEventSink();
    const controller = new DoAgentController({
      provider,
      agent,
      sink,
      reconnectWindowMs: 1,
    });

    const contract = skeletonContract("run-skeleton-1");

    // 1 — spawn: provider.create + agent.startSession
    const { runId, handle } = await controller.startRun(contract);
    expect(runId).toBe("run-skeleton-1");
    expect(handle.sandboxId).toBeTruthy();
    expect(handle.providerObjectId).toBeTruthy();
    expect((await provider.getStatus(handle)).state).toBe("running");

    // 2 — prompt: the agent's event stream is pumped into the sink
    const { messageId } = await controller.prompt(
      runId,
      "implement the feature",
      contract.model.defaultRoute,
    );
    expect(messageId).toBeTruthy();

    // 3 — the GOLDEN sequence landed in the sink, in order, terminal last
    const events = sink.eventsFor(runId);
    expect(events.length).toBe(GOLDEN_RUN_EVENTS.length);
    expect(events.map((e) => e.kind)).toEqual(
      GOLDEN_RUN_EVENTS.map((e) => e.kind),
    );
    for (let i = 1; i < events.length; i++) {
      expect(events[i].seq).toBeGreaterThan(events[i - 1].seq);
    }
    expect(events.at(-1)?.kind).toBe("execution_complete");
    // resumeFrom (the restart-recovery cursor) tracks the last persisted seq.
    expect(await sink.resumeFrom(runId)).toBe(events.at(-1)?.seq);

    // 4 — snapshot: provider.snapshot yields a restorable ref
    await expect(controller.snapshot(runId, "manual")).resolves.toBeUndefined();

    // 5 — cancel: agent.stop + provider.stop → terminal
    await controller.cancel(runId, "done");
    expect((await provider.getStatus(handle)).state).not.toBe("running");
  });

  it("two runs through one controller stay isolated in the sink", async () => {
    const sink = new MemoryEventSink();
    const c1 = new DoAgentController({
      provider: new FakeProvider(),
      agent: new FakeCodingAgent(GOLDEN_RUN_EVENTS),
      sink,
      reconnectWindowMs: 1,
    });
    await c1.startRun(skeletonContract("run-a"));
    await c1.startRun(skeletonContract("run-b"));
    await c1.prompt("run-a", "a", "openai/gpt-4o");
    await c1.prompt("run-b", "b", "openai/gpt-4o");

    expect(sink.eventsFor("run-a").length).toBe(GOLDEN_RUN_EVENTS.length);
    expect(sink.eventsFor("run-b").length).toBe(GOLDEN_RUN_EVENTS.length);
    // No cross-contamination between the two runs' event logs.
    expect(await sink.resumeFrom("run-a")).toBe(await sink.resumeFrom("run-b"));
  });
});
