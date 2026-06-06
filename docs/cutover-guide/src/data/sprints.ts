export type SprintStatus = "done" | "next" | "later";

export interface Sprint {
  id: string;
  slug: string;
  status: SprintStatus;
  title: string;
  port: string;
  summary: string;
  whatItLooksLike: string;
  /** Populated when sprint is done — what was built, patterns, results. */
  whatWasDone?: string;
  /** Why layering/build-up over big-bang. */
  whyThisWay?: string;
  /** SOLID/DI patterns used. */
  patterns?: string;
  /** Test results. */
  tests?: string;
  doThis: string[];
  expect: string[];
  where: { file: string; note: string }[];
}

export const SPRINTS: Sprint[] = [
  {
    id: "S1", slug: "s1", status: "done",
    title: "Controller through the real DO with fakes",
    port: "all (bridgehead)",
    summary: "The decoupled controller runs the prompt loop inside the real SessionDO with all-fake adapters, behind SANDBOX_RUNTIME=controller.",
    whatItLooksLike: "Type a prompt, watch echo tokens stream back through the real Durable Object — no Modal, no LLM, no network beyond the WebSocket. Break a seam on purpose and it fails closed.",
    whatWasDone: "Built the composition root (`src/lib/controller/create-controller.ts`) — the single file that constructs all adapters and wires them into the controller. Controller runs the prompt loop inside the real DO with all-fake adapters (EchoCodingAgent, FakeProvider, InProcessChannel). Gated behind `SANDBOX_RUNTIME=controller`.",
    whyThisWay: "Start with all fakes, one real piece (the DO). Prove the composition root works before swapping any adapter.",
    patterns: "SOLID composition root. DIP: controller imports port interfaces only. DO passes callbacks (persist, broadcast) through buildControllerRuntime.",
    tests: "Walking-skeleton (full lifecycle), disruption (every seam fail-closed), conformance registry. 12/12 green.",
    doThis: ["Wire DoAgentController into the DO behind the controller flag.", "Prove with contract + disruption tests.", "Consolidate adapter construction into buildControllerRuntime()."],
    expect: ["Production untouched — flag absent in prod.", "1075 tests green; guard fails build on adapter import outside root."],
    where: [{ file: "src/lib/controller/create-controller.ts", note: "composition root" }, { file: "src/do/session-do.ts", note: "#buildController delegates here" }],
  },
  {
    id: "S2", slug: "s2", status: "done",
    title: "Real EventSink — durable, ordered",
    port: "EventSink",
    summary: "Swap in-memory event broadcast for a durable sink keyed by monotonic (runId, seq), with duplicate sequences rejected.",
    whatItLooksLike: "Events survive hibernation and replay in order. A reconnecting client resumes from the last seq it saw.",
    whatWasDone: "Extracted `SqlExecutor` port. Built `createDoSqlExecutor(sql)` Drizzle-style factory. Built `SqlEventSink` over `SqlExecutor`. Added `agent_run_events` table. `CompositeDurableSink(durable, legacy)` — strict superset of S1. Memoized `this.sqlExecutor ??= createDoSqlExecutor(this.sql)` on the DO.",
    whyThisWay: "Extract the SQL port first (SqlExecutor), then build adapters on it. Drizzle-style factory: inject connection once, return configured port. One factory, two consumers.",
    patterns: "Drizzle-style factory. `??=` memoization. Composite pattern (durable + legacy).",
    tests: "SqlEventSink conformance, controller-mode-do persistence, integrity check (drop persist → RED → revert → GREEN). 188/188 green.",
    doThis: ["Write DoSqliteEventSink implementing EventSink.", "Conformance + fault test.", "Swap one line in buildControllerRuntime()."],
    expect: ["Monotonic (runId, seq) enforced — duplicate seq rejected.", "Controller unchanged; only adapter behind port changes."],
    where: [{ file: "src/lib/controller/event-sink.ts", note: "EventSink interface" }, { file: "src/lib/controller/sql-executor.ts", note: "SqlExecutor port" }, { file: "src/lib/controller/sqlite-event-sink.ts", note: "the real adapter" }],
  },
  {
    id: "S3", slug: "s3", status: "done",
    title: "Real SessionState port",
    port: "SessionState",
    summary: "Move run/session state behind a port so the controller reads and writes it through an interface — and it survives DO hibernation.",
    whatItLooksLike: "Hibernate the DO mid-run, wake it, and the run picks up exactly where it left off.",
    whatWasDone: "Built `DoSqliteSessionState` over `SqlExecutor` (reusing same `this.sqlExecutor` as SqlEventSink). Three self-contained tables. `DisruptingSessionState` decorator with 6 fault seams. 15 conformance tests via `__session_state_test` DO action. 8 fault tests. Wired into ControllerRuntimeOpts + DoAgentControllerDeps.",
    whyThisWay: "Same SqlExecutor port as S2 — one executor, two adapters. Self-contained tables keep port contract cleanly separable from DO legacy tables.",
    patterns: "Drizzle-style factory reuse. DisruptingSessionState decorator. `??=` memoization.",
    tests: "15 conformance + 8 fault tests. 236/236 green across 26 files.",
    doThis: ["Define minimal SessionState interface.", "Implement DoSqliteSessionState; conformance + fault tests; wire at root."],
    expect: ["Hibernation round-trip preserved; no state read/written outside the port."],
    where: [{ file: "src/lib/session/session-state.ts", note: "SessionStateLog port" }, { file: "src/lib/session/do-sqlite-session-state.ts", note: "the real adapter" }],
  },
  {
    id: "S4", slug: "s4", status: "done",
    title: "Real WebSocketChannel",
    port: "Transport",
    summary: "Put the client+sandbox WebSocket hub behind the Transport port, with at-least-once delivery for critical events.",
    whatItLooksLike: "A shared contract harness proves any TransportChannel implementation. A fake WebSocket hub records frames for assertions.",
    whatWasDone: "Built `DoWebSocketChannel` over injectable `WebSocketHub` seam. Mirrors InProcessChannel's buffer/idempotency/eviction/critical-pinning. `replayPending()` for reconnection. Shared `runChannelContract()` harness: 11 parametric tests. 6 fault tests.",
    whyThisWay: "Adapter is orphaned — built and proven as standalone unit (same pattern as S3). WebSocketHub seam keeps it testable with fake hub. Cutover (wiring into webSocketMessage) is separate phase.",
    patterns: "WebSocketHub injection seam. Shared contract harness (parameterized). Idempotent send + critical-event pinning. Buffer overflow eviction. Reconnection replay.",
    tests: "17 tests: 11 contract (shared harness) + 6 fault. 101 files / 1115 tests green.",
    doThis: ["Implement DoWebSocketChannel against Transport interface.", "Conformance + fault tests.", "Wire at root once green."],
    expect: ["ws-streaming tests green; unacked critical events resend on reconnect."],
    where: [{ file: "src/lib/transport/transport.ts", note: "TransportChannel port" }, { file: "src/lib/transport/do-websocket-channel.ts", note: "the real adapter" }],
  },
  {
    id: "S5", slug: "s5", status: "done",
    title: "Real SandboxProvider — LocalProvider (layer 1)",
    port: "SandboxProvider",
    summary: "Build a filesystem/in-memory SandboxProvider that exercises the full 13-state lifecycle machine — layer 1 of 3 (local → sandbox → Modal).",
    whatItLooksLike: "The controller drives a real lifecycle through the same create/snapshot/restore/stop/destroy interface the fake implements — with real I/O, not just memory.",
    whatWasDone: "Built `LocalProvider` with pluggable `SandboxStore` seam. `MemorySandboxStore` for CI/tests, `FsSandboxStore` for local dev. Full 13-state lifecycle machine (NEXT + TERMINAL tables). 20 conformance + lifecycle tests. Same port interface as FakeProvider.",
    whyThisWay: "Layer 1 of 3: local (no external deps) → sandbox-runtime → Modal. Each layer proves the port before adding complexity. The SandboxStore seam (same Drizzle-style pattern) keeps the adapter testable in Workers pool while using real filesystem in dev.",
    patterns: "SandboxStore injection seam (DIP). Drizzle-style: inject store, swap backend. Same state machine as FakeProvider. `??=` for FsSandboxStore root directory.",
    tests: "20 tests: create, restore, stop/destroy, snapshot, reattach, pause/resume, archive, fork, resize, transitions. 102 files / 1135 tests green.",
    doThis: ["Build LocalProvider with SandboxStore seam.", "Conformance vs lifecycle FSM.", "Prove against FakeProvider contract."],
    expect: ["Full lifecycle exercised with real I/O.", "Same port interface — swap LocalProvider for ModalProvider later."],
    where: [{ file: "src/lib/sandbox/provider.ts", note: "SandboxProvider contract" }, { file: "src/lib/sandbox/local-provider.ts", note: "the real adapter (layer 1)" }, { file: "src/lib/sandbox/fake-provider.ts", note: "the fake to match behavior against" }],
  },
  {
    id: "S6", slug: "s6", status: "later",
    title: "Real CodingAgent — OpenCode",
    port: "CodingAgent",
    summary: "Replace the echo agent with the real OpenCode bridge behind the CodingAgent port.",
    whatItLooksLike: "A real agent streams real tokens; a stalled agent trips the execution-timeout alarm.",
    doThis: ["Implement opencode-agent against CodingAgent interface.", "Conformance (golden event sequence) + fault tests.", "Swap at root."],
    expect: ["Golden sequence parity; stall surfaces timeout, not silent hang."],
    where: [{ file: "src/lib/agent/coding-agent.ts", note: "CodingAgent interface" }, { file: "src/lib/agent/echo-coding-agent.ts", note: "the fake" }],
  },
  {
    id: "S7", slug: "s7", status: "later",
    title: "Real Gateway — LiteLLM",
    port: "Gateway",
    summary: "Route model calls through run-scoped LiteLLM virtual keys behind the Gateway port.",
    whatItLooksLike: "Each run gets a scoped key; 429/5xx/budget errors become retries or surfaced errors.",
    doThis: ["Implement LiteLLMGateway against Gateway interface.", "Conformance + fault tests (429/5xx/budget)."],
    expect: ["No vendor lock-in; swap gateways by writing new adapter."],
    where: [{ file: "src/lib/model-gateway/index.ts", note: "existing selector to mirror" }],
  },
  {
    id: "S8", slug: "s8", status: "later",
    title: "The flip",
    port: "all (composition root)",
    summary: "Build DoAgentController with REAL adapters (S2–S7). Invert the gate, keep inline path one release for rollback.",
    whatItLooksLike: "Controller mode becomes default; old inline Modal path is dead code after soak.",
    doThis: ["Invert gate (controller default, inline for rollback).", "Full suite + real-Modal smoke green.", "Delete inline path after soak."],
    expect: ["Reversible by config until soak passes.", "Golden/replay equivalence vs old path."],
    where: [{ file: "src/lib/controller/create-controller.ts", note: "where real adapters get named" }, { file: "src/do/session-do.ts", note: "the gate you invert" }],
  },
];

export const sprintBySlug = (slug?: string) =>
  SPRINTS.find((s) => s.slug === slug);
