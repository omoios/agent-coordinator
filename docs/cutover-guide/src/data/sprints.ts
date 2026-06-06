export type SprintStatus = "done" | "next" | "later";

export interface Sprint {
  id: string;
  slug: string;
  status: SprintStatus;
  title: string;
  port: string;
  summary: string;
  whatItLooksLike: string;
  doThis: string[];
  expect: string[];
  where: { file: string; note: string }[];
}

export const SPRINTS: Sprint[] = [
  {
    id: "S1",
    slug: "s1",
    status: "done",
    title: "Controller through the real DO with fakes",
    port: "all (bridgehead)",
    summary:
      "The decoupled controller runs the prompt loop inside the real SessionDO with all-fake adapters, behind SANDBOX_RUNTIME=controller. Adapter construction is consolidated into one composition root.",
    whatItLooksLike:
      "Type a prompt, watch echo tokens stream back through the real Durable Object — no Modal, no LLM, no network beyond the WebSocket. Break a seam on purpose and it fails closed.",
    doThis: [
      "Wire DoAgentController into the DO behind the controller flag.",
      "Prove it with a contract test (echo round-trip) and a disruption test (each seam fails closed).",
      "Consolidate adapter construction into buildControllerRuntime(); add the composition-root guard.",
    ],
    expect: [
      "Production untouched — the flag is absent in prod, so the old Modal path still runs.",
      "1075 tests green; the guard fails the build if any other file imports an adapter.",
    ],
    where: [
      { file: "src/lib/controller/create-controller.ts", note: "the composition root" },
      { file: "src/do/session-do.ts", note: "#buildController delegates here" },
      { file: "test/integration/controller-mode-do.test.ts", note: "the echo round-trip proof" },
    ],
  },
  {
    id: "S2",
    slug: "s2",
    status: "done",
    title: "Real EventSink — durable, ordered",
    port: "EventSink",
    summary:
      "Swap DoEventBroadcaster's in-the-moment behavior for a durable sink keyed by a monotonic (runId, seq), with duplicate sequences rejected.",
    whatItLooksLike:
      "Events survive a hibernation/reclaim and replay in order. A reconnecting client resumes from the last seq it saw instead of losing the stream.",
    doThis: [
      "Write a DoSqliteEventSink adapter that implements the EventSink interface (append + resumeFrom).",
      "Give it its own conformance test (append→read in order, duplicate seq rejected, resumeFrom returns last seq) and a fault test (write failure → fail closed).",
      "Swap one line in buildControllerRuntime() to use it; the controller test must stay green.",
    ],
    expect: [
      "Monotonic (runId, seq) enforced — a duplicate seq is rejected, not silently written.",
      "The controller never changes shape; only the adapter behind the EventSink port changes.",
    ],
    where: [
      { file: "src/lib/controller/event-sink.ts", note: "the EventSink interface + MemoryEventSink/PgEventSink to mirror" },
      { file: "src/lib/controller/do-broadcast-sink.ts", note: "today's fake; the new sink sits beside it" },
      { file: "src/lib/controller/create-controller.ts", note: "the one line you change to swap it in" },
    ],
  },
  {
    id: "S3",
    slug: "s3",
    status: "done",
    title: "Real SessionState port",
    port: "SessionState",
    summary:
      "Move run/session state behind a port so the controller reads and writes it through an interface — and it survives the DO hibernating and waking.",
    whatItLooksLike:
      "Hibernate the DO mid-run, wake it, and the run picks up exactly where it left off — state round-trips cleanly.",
    doThis: [
      "Define the minimal SessionState interface the controller actually needs.",
      "Implement DoSqliteSessionState; conformance + fault tests; wire at the root.",
    ],
    expect: ["Hibernation round-trip preserved; no state read/written outside the port."],
    where: [
      { file: "src/do/session-do.ts", note: "where state currently lives (private SQLite)" },
      { file: "src/lib/controller/controller-impl.ts", note: "the consumer that should read state via a port" },
    ],
  },
  {
    id: "S4",
    slug: "s4",
    status: "next",
    title: "Real WebSocketChannel",
    port: "Transport",
    summary:
      "Put the client+sandbox WebSocket hub behind the Transport port, with at-least-once delivery: critical events are re-sent until the client ACKs.",
    whatItLooksLike:
      "Drop a socket mid-stream, reconnect, and the terminal execution_complete still arrives — it was retained until acknowledged.",
    doThis: [
      "Implement a real WebSocketChannel against the Transport interface.",
      "Conformance (broadcast reaches client; ackId resend until ACK) + fault (dropped socket → fail closed).",
      "Make controller terminal events join the critical-ack set.",
    ],
    expect: ["ws-streaming tests green; unacked critical events resend on reconnect."],
    where: [
      { file: "src/lib/transport/transport.ts", note: "the Transport port" },
      { file: "src/do/session-do.ts", note: "broadcastToClients + the CRITICAL_EVENT_TYPES / pendingAcks logic" },
    ],
  },
  {
    id: "S5",
    slug: "s5",
    status: "later",
    title: "Real SandboxProvider — Modal",
    port: "SandboxProvider",
    summary:
      "Bring Modal back as ONE adapter behind the SandboxProvider port, validated against the lifecycle state machine.",
    whatItLooksLike:
      "The controller drives a real spawn through the same create/snapshot/restore/stop/destroy interface the fake implements — Modal is just one implementation now.",
    doThis: [
      "Finish ModalProvider against the SandboxProvider interface.",
      "Conformance vs the lifecycle FSM + fault tests (create-fail, heartbeat-lost, reattach→restore).",
      "Swap it in at the root once green.",
    ],
    expect: ["Modal is demoted to an adapter; the DO never calls Modal endpoints directly."],
    where: [
      { file: "src/lib/sandbox/provider.ts", note: "the SandboxProvider interface (lifecycle contract)" },
      { file: "src/lib/sandbox/fake-provider.ts", note: "the fake to match behavior against" },
      { file: "src/lib/sandbox/modal-provider.ts", note: "the real adapter you finish" },
    ],
  },
  {
    id: "S6",
    slug: "s6",
    status: "later",
    title: "Real CodingAgent — OpenCode",
    port: "CodingAgent",
    summary:
      "Replace the echo agent with the real OpenCode bridge behind the CodingAgent port — and finally exercise the never-idle hang.",
    whatItLooksLike:
      "A real agent streams real tokens; a stalled agent trips the execution-timeout alarm instead of hanging forever.",
    doThis: [
      "Implement opencode-agent against the CodingAgent interface.",
      "Conformance (golden event sequence) + fault (mid-stream error, reconnect-resume from seq, AND a stall that must fire the timeout alarm).",
      "Swap it in at the root.",
    ],
    expect: ["Golden sequence parity; a stall surfaces a timeout, never a silent hang."],
    where: [
      { file: "src/lib/agent/coding-agent.ts", note: "the CodingAgent interface" },
      { file: "src/lib/agent/echo-coding-agent.ts", note: "the fake it replaces" },
      { file: "src/do/session-do.ts", note: "the alarm() watchdog the stall test must trip" },
    ],
  },
  {
    id: "S7",
    slug: "s7",
    status: "later",
    title: "Real Gateway — LiteLLM",
    port: "Gateway",
    summary:
      "Route model calls through a run-scoped LiteLLM virtual key behind the Gateway port, so routing/budget faults are handled, not hidden.",
    whatItLooksLike:
      "Each run gets a scoped key; a 429/5xx/budget error becomes a retry, a fallback, or a surfaced error — never a silent no-op.",
    doThis: [
      "Implement LiteLLMGateway against the Gateway interface (mint per-run virtual key).",
      "Conformance (route within allowedRoutes; default route ∈ allowedRoutes) + fault (429/5xx/budget → retry · fallback · surface).",
    ],
    expect: ["No vendor lock-in: swap gateways by writing a new adapter against the same interface."],
    where: [
      { file: "src/lib/model-gateway/index.ts", note: "selectModelGateway — the existing two-real-arm selector to mirror" },
    ],
  },
  {
    id: "S8",
    slug: "s8",
    status: "later",
    title: "The flip",
    port: "all (composition root)",
    summary:
      "The composition root builds DoAgentController with REAL adapters (S2–S7). Invert the SANDBOX_RUNTIME gate, keep the inline path one release for rollback, then delete it after a soak.",
    whatItLooksLike:
      "Controller mode becomes the default; the old inline Modal path is dead code you remove once you trust the new one.",
    doThis: [
      "Invert the gate FIRST (controller default, inline path one release for config rollback).",
      "Full suite + a real-Modal smoke green; re-introduce a fault → a test goes red (discipline).",
      "Delete the dead inline path in a follow-up after a soak window.",
    ],
    expect: ["Reversible by config until the soak passes; golden/replay equivalence vs the old path."],
    where: [
      { file: "src/lib/controller/create-controller.ts", note: "where the real adapters get named" },
      { file: "src/do/session-do.ts", note: "the gate you invert, then the inline path you delete" },
    ],
  },
];

export const sprintBySlug = (slug?: string) =>
  SPRINTS.find((s) => s.slug === slug);
