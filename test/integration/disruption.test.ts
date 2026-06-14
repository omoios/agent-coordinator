/**
 * Disruption suite — break each seam of the core run flow and assert it fails
 * CLOSED. The chaos wrappers (src/lib/ports/disruptor.ts) wrap the Fakes; the
 * real DoAgentController runs the flow. Seams from interaction-flows.md §2–§3.
 *
 * Findings the disruption surfaces (the "how it doesn't work" data) are recorded
 * inline + in interaction-flows.md §8 — they become fix tasks, not silent passes.
 *
 * @rule R11, R21, R25, R28 — guaranteed release, compensation, seam coverage, partial degradation
 * Search: .opencode/rules/port-contracts.md, effects-outbox.md, resilience.md
 */

import { describe, it, expect } from "vitest";
import { DoAgentController } from "../../src/lib/controller/controller-impl";
import { FakeProvider } from "../../src/lib/sandbox/fake-provider";
import { FakeCodingAgent } from "../../src/lib/agent/fake-coding-agent";
import { MemoryEventSink } from "../../src/lib/controller/event-sink";
import {
  DisruptingProvider,
  DisruptingCodingAgent,
  DisruptingEventSink,
} from "../../src/lib/ports/disruptor";
import { GOLDEN_RUN_EVENTS } from "../fixtures/golden-event-sequence";
import { parseRunContract } from "../../src/contracts/agent-run-contract";
import type { AgentRunContract } from "../../src/contracts/agent-run-contract";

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

describe("disruption — break each seam, assert fail-closed", () => {
  it("happy path is transparent through the chaos wrappers (no disruption)", async () => {
    const sink = new MemoryEventSink();
    const controller = new DoAgentController({
      provider: new DisruptingProvider(new FakeProvider(), []),
      agent: new DisruptingCodingAgent(new FakeCodingAgent(GOLDEN_RUN_EVENTS), {}),
      sink,
      reconnectWindowMs: 1,
    });
    const { runId } = await controller.startRun(contract("ok"));
    await controller.prompt(runId, "go", "openai/gpt-4o");
    expect(sink.eventsFor(runId)).toHaveLength(GOLDEN_RUN_EVENTS.length);
  });

  it("seam 7: provider.create failure → startRun rejects, NO half-run in the sink", async () => {
    const sink = new MemoryEventSink();
    const controller = new DoAgentController({
      provider: new DisruptingProvider(new FakeProvider(), ["create"]),
      agent: new FakeCodingAgent(GOLDEN_RUN_EVENTS),
      sink,
      reconnectWindowMs: 1,
    });
    await expect(controller.startRun(contract("r7"))).rejects.toThrow(/disrupted/);
    expect(sink.eventsFor("r7")).toHaveLength(0);
  });

  it("seam 8: agent.startSession failure → startRun rejects AND destroys the sandbox (no orphan)", async () => {
    class DestroyTrackingProvider extends FakeProvider {
      readonly destroyed: string[] = [];
      async destroy(handle: Parameters<FakeProvider["destroy"]>[0]): Promise<void> {
        this.destroyed.push(handle.sandboxId);
        await super.destroy(handle);
      }
    }
    const provider = new DestroyTrackingProvider();
    const controller = new DoAgentController({
      provider,
      agent: new DisruptingCodingAgent(new FakeCodingAgent(GOLDEN_RUN_EVENTS), { failStartSession: true }),
      sink: new MemoryEventSink(),
      reconnectWindowMs: 1,
    });
    await expect(controller.startRun(contract("r8"))).rejects.toThrow(/disrupted/);
    // FIXED (interaction-flows.md §8, seam 8): startRun destroys the sandbox when
    // the agent fails to attach — the created sandbox is not orphaned.
    expect(provider.destroyed).toHaveLength(1);
  });

  it("seam 12: agent error mid-stream → the `error` event is CAPTURED, not lost", async () => {
    const sink = new MemoryEventSink();
    const controller = new DoAgentController({
      provider: new FakeProvider(),
      agent: new DisruptingCodingAgent(new FakeCodingAgent(GOLDEN_RUN_EVENTS), { errorMidStream: true }),
      sink,
      reconnectWindowMs: 1,
    });
    const { runId } = await controller.startRun(contract("r12"));
    await controller.prompt(runId, "go", "openai/gpt-4o");
    const events = sink.eventsFor(runId);
    expect(events.some((e) => e.kind === "error")).toBe(true);
    // graceful: the error is persisted (the client sees it), the pump completes.
  });

  it("seam 14: sink.append failure → prompt rejects (surfaced, not swallowed)", async () => {
    const controller = new DoAgentController({
      provider: new FakeProvider(),
      agent: new FakeCodingAgent(GOLDEN_RUN_EVENTS),
      sink: new DisruptingEventSink(new MemoryEventSink(), { failAppend: true }),
      reconnectWindowMs: 1,
    });
    const { runId } = await controller.startRun(contract("r14"));
    await expect(controller.prompt(runId, "go", "openai/gpt-4o")).rejects.toThrow(/disrupted/);
    // FINDING (interaction-flows.md §8, seam 14): a sink append failure aborts
    // the whole prompt pump → subsequent events dropped. Fail-closed (surfaced)
    // but not resilient. Fix: isolate per-event append (retry / dead-letter)
    // so one bad write doesn't lose the rest of the turn.
  });

  it("seam 12b: agent throws mid-stream → prompt rejects, partial events still captured", async () => {
    const sink = new MemoryEventSink();
    const controller = new DoAgentController({
      provider: new FakeProvider(),
      agent: new DisruptingCodingAgent(new FakeCodingAgent(GOLDEN_RUN_EVENTS), { throwMidStream: true }),
      sink,
      reconnectWindowMs: 1,
    });
    const { runId } = await controller.startRun(contract("r12b"));
    await expect(controller.prompt(runId, "go", "openai/gpt-4o")).rejects.toThrow(/disrupted/);
    // The token yielded before the throw was appended (fail-closed + partial
    // progress is durable); the throw surfaces, it is not swallowed.
    expect(sink.eventsFor("r12b").length).toBeGreaterThanOrEqual(1);
  });

  it("seam 16: never-idle-hang → cancel surfaces the hang, partial events captured", async () => {
    const sink = new MemoryEventSink();
    const controller = new DoAgentController({
      provider: new FakeProvider(),
      agent: new DisruptingCodingAgent(new FakeCodingAgent(GOLDEN_RUN_EVENTS), { neverIdleHang: true }),
      sink,
      reconnectWindowMs: 1,
    });
    const { runId } = await controller.startRun(contract("rhang"));

    // prompt() will hang because the agent yields tokens forever. We drive it
    // in the background and cancel externally.
    const promptP = controller.prompt(runId, "go", "openai/gpt-4o");

    // Let a couple of hang-tokens flow through before cancelling.
    await new Promise((r) => setTimeout(r, 30));

    // Cancel sets the neverIdleHang flag; the generator loop exits, prompt
    // completes with a messageId.
    await controller.cancel(runId, "hang detected");

    const result = await promptP;
    expect(result).toHaveProperty("messageId");

    // Partial events captured before the hang was broken.
    expect(sink.eventsFor("rhang").length).toBeGreaterThanOrEqual(1);
  });

  it("seam 17: garbled-update → events with malformed payload are still captured, no crash", async () => {
    const sink = new MemoryEventSink();
    const controller = new DoAgentController({
      provider: new FakeProvider(),
      agent: new DisruptingCodingAgent(new FakeCodingAgent(GOLDEN_RUN_EVENTS), { garbledUpdate: true }),
      sink,
      reconnectWindowMs: 1,
    });
    const { runId } = await controller.startRun(contract("rgarb"));
    await controller.prompt(runId, "go", "openai/gpt-4o");

    const events = sink.eventsFor("rgarb");
    expect(events.length).toBeGreaterThan(0);
    // Even garbled events are durable — the controller doesn't validate payload shapes.
    expect(events.at(-1)?.kind).toBe("execution_complete");
  });

  it("seam 18: schema-drift → unknown event kinds are still captured, no crash", async () => {
    const sink = new MemoryEventSink();
    const controller = new DoAgentController({
      provider: new FakeProvider(),
      agent: new DisruptingCodingAgent(new FakeCodingAgent(GOLDEN_RUN_EVENTS), { schemaDrift: true }),
      sink,
      reconnectWindowMs: 1,
    });
    const { runId } = await controller.startRun(contract("rschema"));
    await controller.prompt(runId, "go", "openai/gpt-4o");

    const events = sink.eventsFor("rschema");
    expect(events.length).toBeGreaterThan(0);
    // Unknown kinds are persisted (the type union is a TS fiction, not runtime-enforced).
    expect(events.find((e) => e.kind === "unknown_event_type" || e.kind === "future_protocol_v2")).toBeDefined();
    expect(events.at(-1)?.kind).toBe("execution_complete");
  });
});
