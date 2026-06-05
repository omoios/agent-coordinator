/**
 * Fault-injection tests for DoAgentController (decoupled-architecture.md §7/§8).
 *
 * Exercises recovery paths with in-memory fakes: FakeProvider, FakeCodingAgent,
 * and MemoryEventSink. reconnectWindowMs is set to 1 ms so onHeartbeatLost
 * does not wait the 65 s default.
 *
 * Map to docs/design/sandboxes-and-snapshots/failure-modes.md:
 *   (a) FM1 — startRun creates a sandbox in "running" state.
 *   (b) FM9 — prompt persists streamed events; resumeFrom advances.
 *   (c) FM4 — heartbeat loss recovers when the sandbox reconnects.
 *   (d) FM2 — cancel terminates provider and agent.
 *   (e) FM9 — event-sink append is idempotent on (runId, seq).
 */
import { describe, it, expect } from "vitest";
import { DoAgentController } from "../../src/lib/controller/controller-impl";
import { FakeProvider } from "../../src/lib/sandbox/fake-provider";
import { FakeCodingAgent } from "../../src/lib/agent/fake-coding-agent";
import { MemoryEventSink } from "../../src/lib/controller/event-sink";
import type { SandboxHandle } from "../../src/lib/sandbox/provider";
import type { AgentEvent } from "../../src/lib/agent/coding-agent";
import type { AgentRunContract } from "../../src/contracts/agent-run-contract";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Minimal well-formed AgentRunContract for unit tests. */
function makeContract(runId = "run_test_1"): AgentRunContract {
  return {
    tenantId: "test_org",
    workspaceId: "test_org",
    runId,
    repo: {
      id: "repo_1",
      fullName: "test/repo",
      baseBranch: "main",
      workingBranch: `agent/${runId}`,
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
      baseUrl: "https://litellm.test",
      defaultRoute: "openai/gpt-4o",
      allowedRoutes: ["openai/gpt-4o"],
    },
    policy: {
      allowedPaths: [],
      blockedPaths: [],
      requireApprovalFor: [],
      maxRuntimeSeconds: 3600,
      maxSpendCents: 100,
    },
    observability: {
      traceId: "trace_test",
      logLevel: "normal",
      retainPrompts: false,
    },
  };
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe("DoAgentController — fault injection", () => {
  // -----------------------------------------------------------------------
  // (a) startRun  →  runId + handle; provider "running"
  // -----------------------------------------------------------------------
  it("startRun returns runId and handle; provider state is running", async () => {
    const provider = new FakeProvider();
    const controller = new DoAgentController({
      provider,
      agent: new FakeCodingAgent(),
      sink: new MemoryEventSink(),
      reconnectWindowMs: 1,
    });

    const contract = makeContract();
    const { runId, handle } = await controller.startRun(contract);

    expect(runId).toBe("run_test_1");
    expect(handle.provider).toBe("fake");

    const status = await provider.getStatus(handle);
    expect(status.state).toBe("running");
  });

  // -----------------------------------------------------------------------
  // (b) prompt  →  events persisted in the event sink
  // -----------------------------------------------------------------------
  it("prompt streams events into the sink; resumeFrom advances", async () => {
    const script: AgentEvent[] = [
      { kind: "token", messageId: "", seq: 1, payload: { text: "hello " } },
      { kind: "tool_call", messageId: "", seq: 2, payload: { name: "read" } },
    ];

    const agent = new FakeCodingAgent(script);
    const sink = new MemoryEventSink();
    const controller = new DoAgentController({
      provider: new FakeProvider(),
      agent,
      sink,
      reconnectWindowMs: 1,
    });

    const contract = makeContract();
    const { runId } = await controller.startRun(contract);

    // Before prompt: no events.
    expect(await sink.resumeFrom(runId)).toBe(-1);

    // Prompt streams script events + execution_complete.
    await controller.prompt(runId, "write a test", "openai/gpt-4o");

    // script has 2 events (seq 1, 2); FakeCodingAgent appends
    // execution_complete at seq 3.
    expect(await sink.resumeFrom(runId)).toBe(3);

    const events = sink.eventsFor(runId);
    expect(events).toHaveLength(3);
    expect(events[0].kind).toBe("token");
    expect(events[0].payload).toEqual({ text: "hello " });
    expect(events[1].kind).toBe("tool_call");
    expect(events[2].kind).toBe("execution_complete");
  });

  // -----------------------------------------------------------------------
  // (c) onHeartbeatLost when sandbox is still running  →  resolves
  // -----------------------------------------------------------------------
  it("onHeartbeatLost recovers when sandbox is still running", async () => {
    const provider = new FakeProvider();
    const controller = new DoAgentController({
      provider,
      agent: new FakeCodingAgent(),
      sink: new MemoryEventSink(),
      reconnectWindowMs: 1,
    });

    const { runId } = await controller.startRun(makeContract());

    // Sandbox is "running" — after the tiny reconnect window getStatus
    // returns "running" and onHeartbeatLost resolves without throwing.
    await expect(controller.onHeartbeatLost(runId)).resolves.toBeUndefined();
  });

  // -----------------------------------------------------------------------
  // (d) cancel  →  stops provider and agent
  // -----------------------------------------------------------------------
  it("cancel terminates the provider sandbox", async () => {
    const provider = new FakeProvider();
    const controller = new DoAgentController({
      provider,
      agent: new FakeCodingAgent(),
      sink: new MemoryEventSink(),
      reconnectWindowMs: 1,
    });

    const contract = makeContract();
    const { runId, handle } = await controller.startRun(contract);

    await controller.cancel(runId, "test cancellation");

    // Provider sandbox transitions to "completed" after stop().
    const status = await provider.getStatus(handle);
    expect(status.state).toBe("completed");

    // FakeCodingAgent.stop is a no-op; the call resolves without error.
  });

  // -----------------------------------------------------------------------
  // (f) cancel when provider.stop throws  →  destroy fallback (seam 25)
  // -----------------------------------------------------------------------
  it("cancel with failing stop resolves and invokes destroy", async () => {
    let destroyCalled = false;
    const provider = new (class extends FakeProvider {
      override async stop(_handle: SandboxHandle): Promise<void> {
        throw new Error("sandbox already gone");
      }
      override async destroy(_handle: SandboxHandle): Promise<void> {
        destroyCalled = true;
      }
    })();

    const controller = new DoAgentController({
      provider,
      agent: new FakeCodingAgent(),
      sink: new MemoryEventSink(),
      reconnectWindowMs: 1,
    });

    const contract = makeContract();
    const { runId } = await controller.startRun(contract);

    // Must resolve without throwing despite provider.stop rejecting.
    await expect(
      controller.cancel(runId, "test stop-failure cancel"),
    ).resolves.toBeUndefined();

    expect(destroyCalled).toBe(true);
  });

  // -----------------------------------------------------------------------
  // (e) Event-sink idempotency  →  append same seq only once
  // -----------------------------------------------------------------------
  it("event-sink append is idempotent on (runId, seq)", async () => {
    const sink = new MemoryEventSink();
    const event: AgentEvent = {
      kind: "token",
      messageId: "m1",
      seq: 1,
      payload: { text: "hello" },
    };

    await sink.append("run1", "tenant1", event);
    await sink.append("run1", "tenant1", event); // same (runId, seq) — no-op

    expect(await sink.resumeFrom("run1")).toBe(1);
    expect(sink.eventsFor("run1")).toHaveLength(1);

    // A different seq for the same runId is still appended.
    const event2: AgentEvent = {
      kind: "execution_complete",
      messageId: "m1",
      seq: 2,
      payload: {},
    };
    await sink.append("run1", "tenant1", event2);
    expect(await sink.resumeFrom("run1")).toBe(2);
    expect(sink.eventsFor("run1")).toHaveLength(2);
  });
});
