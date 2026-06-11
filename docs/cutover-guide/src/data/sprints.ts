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
  /** Key code example showing the port/adapter pattern. Rendered as CodeBlock. */
  codeExample?: string;
  /** Optional: file label for the code block. */
  codeFile?: string;
  /** Additional code examples (named). */
  codeExamples?: { label: string; code: string; file?: string }[];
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
    codeExample: `// create-controller.ts — the single DI assembly point
export function buildControllerRuntime(opts: ControllerRuntimeOpts) {
  // Adapter set: all fakes (walking-skeleton backend)
  // To swap in a real adapter: replace ONE line below after
  // its conformance + fault suite passes. One line, one diff.

  let sink = new DoEventBroadcaster(opts.persist, opts.broadcast);
  let provider: SandboxProvider = new FakeProvider();
  let agent: CodingAgent     = new EchoCodingAgent();

  // Disruption seams (dev only — fail-closed gate)
  if (seams?.has("provider.create"))
    provider = new DisruptingProvider(provider, ["create"]);
  if (seams?.has("agent.error"))
    agent = new DisruptingCodingAgent(agent, { throwMidStream: true });

  return new DoAgentController({ provider, agent, sink });
}`,
    codeFile: "src/lib/controller/create-controller.ts",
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
    tests: "SqlEventSink conformance, controller-mode-do persistence, integrity check (drop persist → RED → revert → GREEN). 188 cutover tests at S2.",
    doThis: ["Write DoSqliteEventSink implementing EventSink.", "Conformance + fault test.", "Swap one line in buildControllerRuntime()."],
    expect: ["Monotonic (runId, seq) enforced — duplicate seq rejected.", "Controller unchanged; only adapter behind port changes."],
    where: [{ file: "src/lib/controller/event-sink.ts", note: "EventSink interface" }, { file: "src/lib/controller/sql-executor.ts", note: "SqlExecutor port" }, { file: "src/lib/controller/sqlite-event-sink.ts", note: "the real adapter" }],
    codeExample: `class SqlEventSink implements EventSink {
  #db: SqlExecutor;
  #table = "agent_run_events";

  async append(runId: string, tenantId: string, event: AgentEvent) {
    this.#db.exec(
      \`INSERT OR IGNORE INTO \${this.#table}
       (run_id, tenant_id, type, data, seq)
       VALUES (?, ?, ?, ?, ?)\`,
      runId, tenantId, event.kind,
      JSON.stringify(event.payload), event.seq
    ); // dedup: (run_id, seq) UNIQUE constraint
  }
    return rows[0]?.max_seq ?? 0;
  }
}`,
    codeFile: "src/lib/controller/sqlite-event-sink.ts",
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
    tests: "15 conformance + 8 fault tests (this sprint).",
    doThis: ["Define minimal SessionState interface.", "Implement DoSqliteSessionState; conformance + fault tests; wire at root."],
    expect: ["Hibernation round-trip preserved; no state read/written outside the port."],
    where: [{ file: "src/lib/session/session-state.ts", note: "SessionStateLog port" }, { file: "src/lib/session/do-sqlite-session-state.ts", note: "the real adapter" }],
    codeExample: `class DoSqliteSessionState implements SessionStateLog {
  name = "do-sqlite";
  #db: SqlExecutor; // same instance as SqlEventSink

  async append(tenantId: string, event: SessionEvent) {
    const rows = this.#db.query<{max_seq: number}>(
      "SELECT COALESCE(MAX(seq),0) AS max_seq
       FROM session_state_events WHERE tenant_id = ?", tenantId
    );
    const seq = 1 + (rows[0]?.max_seq ?? 0);
    this.#db.exec(
      "INSERT INTO session_state_events (tenant_id, seq, type, data)
       VALUES (?, ?, ?, ?)",
      tenantId, seq, event.type, JSON.stringify(event.data)
    );
    return seq; // monotonic per-tenant
  }
}`,
    codeFile: "src/lib/session/do-sqlite-session-state.ts",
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
    codeExample: `class DoWebSocketChannel implements TransportChannel {
  #hub: WebSocketHub;  #seen = new Set<string>();
  #buffer: ChannelEvent[] = [];
  #pendingCritical = new Set<string>();

  async send(event: ChannelEvent): Promise<void> {
    if (this.#seen.has(event.id)) return; // idempotent
    this.#seen.add(event.id);
    this.#buffer.push(event);

    // Evict oldest non-critical on overflow
    while (this.#buffer.length > this.#maxBuffer) {
      const idx = this.#buffer.findIndex(e => !(e.critical));
      if (idx === -1) break; // all critical — pins
      this.#buffer.splice(idx, 1);
    }
    if (event.critical) this.#pendingCritical.add(event.id);
    for (const sock of this.#hub.sandboxSockets()) sock.send(data);
  }
}`,
    codeFile: "src/lib/transport/do-websocket-channel.ts",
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
    tests: "20 tests (this sprint): create, restore, stop/destroy, snapshot, reattach, pause/resume, archive, fork, resize, transitions.",
    doThis: ["Build LocalProvider with SandboxStore seam.", "Conformance vs lifecycle FSM.", "Prove against FakeProvider contract."],
    expect: ["Full lifecycle exercised with real I/O.", "Same port interface — swap LocalProvider for ModalProvider later."],
    where: [{ file: "src/lib/sandbox/provider.ts", note: "SandboxProvider contract" }, { file: "src/lib/sandbox/local-provider.ts", note: "the real adapter (layer 1)" }, { file: "src/lib/sandbox/fake-provider.ts", note: "the fake to match behavior against" }],
    codeExample: `// Sandbox FSM (provider.ts): 13 canonical + 6 provider extensions = 19.
// LocalProvider and FakeProvider share the SAME table.
const NEXT: Record<SandboxState, ReadonlyArray<SandboxState>> = {
  queued:           ["allocating", "failed"],
  allocating:       ["booting", "failed"],
  booting:          ["bootstrapping", "failed"],
  bootstrapping:    ["running", "failed"],
  running:          ["snapshotting","awaiting_approval","cancelling",
                     "completed","failed","timed_out",
                     "pausing","resizing","restoring"],
  snapshotting:     ["running", "failed"],          // cycle
  awaiting_approval:["running","completed","failed","timed_out"],
  cancelling:       ["cleanup_pending","destroyed"],
  completed:        ["cleanup_pending","archiving"],
  failed:           ["cleanup_pending","completed","restoring"],
  timed_out:        ["cleanup_pending"],
  cleanup_pending:  ["destroyed"],
  destroyed:        [],
  // Daytona extensions:
  pausing:  ["paused","failed"],   paused:  ["running","resizing","restoring"],
  archiving:["archived","failed"], archived:[],
  resizing: ["paused","running","failed"], restoring:["running","failed"],
};  // terminal: completed, failed, timed_out, destroyed, archived`,
    codeFile: "src/lib/sandbox/provider.ts",
    codeExamples: [{
      label: "LocalProvider.create (verbatim)",
      code: `// local-provider.ts — writes "running" directly; no queued/#transition
async create(_contract, _opts): Promise<SandboxHandle> {
  const id = randomUUID();
  const handle = { provider: "local", sandboxId: id, providerObjectId: id };
  const now = Date.now();
  this.#store.write(id, {
    sandboxId: id, state: "running", createdAt: now, lastHeartbeatAt: now,
    resources: { cpu: 1, memory: 2048, disk: 10000 },
  });
  return handle;
}`,
      file: "src/lib/sandbox/local-provider.ts",
    }],
  },
  {
    id: "S6", slug: "s6", status: "next",
    title: "Real CodingAgent — OpenCode bridge",
    port: "CodingAgent",
    summary: "Replace the echo agent with the real OpenCode bridge behind the CodingAgent port. Hardest sprint — the bridge has no interface, only a 2105-line hardwired SSE consumer with 10 silent-degradation flakes.",
    whatItLooksLike: "A real agent streams real tokens; a stalled agent trips the execution-timeout alarm. Every flake from the catalog is caught by a deterministic test before it becomes a silent regression.",
    whatWasDone: undefined,
    whyThisWay: "The CodingAgent port (ACP-aligned) is the interface. The existing OpenCode bridge (bridge.py, 2105 lines) is the real adapter. The gap is that the bridge has no conformance suite, no per-message sequence numbers, and 10 documented silent-degradation paths (dual terminal detection, parentID correlation, empty-id delta keying, shared throttle clock, silent pending-part drop, compaction mid-stream, child-session discovery, subscribe-vs-prompt race, SSE inactivity timeout, final-reconcile duplicate). Before any real agent runs, each flake gets a failing test → fix → conformance gate.",
    patterns: "CodingAgent conformance suite (testability.md §4): K1-K6 invariants. Golden event sequence (ACP session_start → token/reasoning/tool_call → execution_complete). FakeCodingAgent with adversarial orderings. Recorded-SSE replay tests. Per-message monotonic seq. Deterministic terminal detection.",
    tests: "Conformance: K1-K6 (startSession, prompt order, stop respect, idempotent stop, error propagation, stall detection). Fault: F1-F10 (dual terminal, parentID, delta keying, throttle, pending-part drop, compaction, child discovery, race, inactivity timeout, duplicate). Bridge↔DO parity. 10 flake-to-test pairs.",
    doThis: [
      "RESEARCH: Capture an OpenCode SSE transcript (the first artifact).",
      "Confirm REST surface (OpenAPI /doc) and SSE surface (fixtures, not schema).",
      "Build FakeCodingAgent with scripted adversarial orderings (testability.md §4).",
      "Write conformance suite (shared driver per testability.md).",
      "Link each flake catalog entry (F1–F10) to a failing test FIRST, then fix.",
      "Implement opencode-agent.ts behind CodingAgent interface.",
      "Swap at composition root (create-controller.ts), gated by the existing cutover suite + new tests staying green.",
      "Wire execution-timeout alarm in controller mode (currently absent — Roadmap warning #2)."
    ],
    expect: [
      "Golden sequence parity — every ACP event maps 1:1 to AgentEvent.",
      "All 10 flakes caught by deterministic tests, not silent.",
      "Stall surfaces timeout, not silent hang.",
      "Per-message seq monotonic — reordered delivery tolerated, duplicates rejected.",
      "Bridge protocol parity test still green (cross-file-sync rule).",
      "Cancel path wired through controller (currently bypasses — Roadmap warning #1)."
    ],
    where: [
      { file: "src/lib/agent/coding-agent.ts", note: "CodingAgent interface (ACP-aligned)" },
      { file: "src/lib/agent/echo-coding-agent.ts", note: "the fake to match behavior against" },
      { file: "src/lib/agent/opencode-agent.ts", note: "the real adapter (NEW)" },
      { file: "test/agent/coding-agent-conformance.test.ts", note: "shared conformance driver (NEW)" },
      { file: "packages/sandbox-runtime/.../bridge.py", note: "the existing SSE consumer (2105 lines, 10 flakes)" },
      { file: "docs/design/coding-agent-seam/current-reality-and-flake-catalog.md", note: "flake catalog — read FIRST" }
    ],
    codeExample: `// src/lib/agent/coding-agent.ts — the real CodingAgent port
export interface CodingAgent {
  readonly name: string;  // "opencode" | "claude-code" | … never a default
  startSession(handle: SandboxHandle): Promise<{ agentSessionId: string }>;
  prompt(input: {
    content: string;
    model: string | null;   // "provider/id"; bare → "unknown"
    messageId: string;
  }): AsyncIterable<AgentEvent>;
  stop(reason: string): Promise<void>;
  status(): Promise<{ healthy: boolean; detail?: string }>;
}`,
    codeFile: "src/lib/agent/coding-agent.ts",
    codeExamples: [{
      label: "EchoCodingAgent — the current stub (verbatim)",
      code: `// src/lib/agent/echo-coding-agent.ts — streams the prompt back word-by-word
async *prompt(input: { content: string; model: string | null; messageId: string }) {
  const words = input.content.trim().split(/\\s+/);
  let seq = 0;
  for (const word of words)
    yield { kind: "token", messageId: input.messageId, seq: ++seq,
            payload: { text: word + " " } };
  yield { kind: "step_finish", messageId: input.messageId, seq: ++seq, payload: {} };
  yield { kind: "execution_complete", messageId: input.messageId, seq: ++seq, payload: {} };
}`,
      file: "src/lib/agent/echo-coding-agent.ts",
    }, {
      label: "F1 — Dual terminal detection (flake catalog §6.1)",
      code: "// bridge.py — dual terminal detection\nif event.type == 'session.idle':\n    await handle_terminal()\n// ALSO check session.status with idle — version drift = hang\n// No test: if OpenCode changes status signal shape, silent hang\n// FIX: normalise terminal signal, test with both event shapes",
      file: "packages/sandbox-runtime/.../bridge.py",
    }, {
      label: "F2 — parentID correlation gate (§6.2)",
      code: "// bridge.py — parentID filter\nif event.parent_id != expected_parent:\n    return  // silently dropped — entire stream empty\n// FIX: surface correlation-mismatch error event\n// Test: inject mismatched parentID, assert error surfaced",
      file: "packages/sandbox-runtime/.../bridge.py",
    }, {
      label: "F4 — Shared throttle clock (§6.4)",
      code: "// bridge.py — shared throttle\nawait asyncio.sleep(0.2)  // 200ms across ALL event types\nself._maybe_emit_burst()  // reasoning bursts clipped\n// FIX: per-type throttle — 50ms token, 200ms reasoning\n// Test: burst reasoning within 200ms, assert all delivered",
      file: "packages/sandbox-runtime/.../bridge.py",
    }, {
      label: "F10 — Final-reconcile duplicate (§6.10)",
      code: "// bridge.py — final-reconcile duplicate\nasync def _final_reconcile(self, session_id):\n    full = await self._fetch_session(session_id)\n    for part in full.parts:\n        await self._emit_part(part)  // may duplicate stream parts\n// FIX: dedup by part.id across stream + reconcile\n// Test: different part IDs in stream vs fetch, assert no duplicate",
      file: "packages/sandbox-runtime/.../bridge.py",
    }, {
      label: "F8 — Subscribe-vs-prompt race (flake catalog §6.8)",
      code: `// bridge.py — SSE subscription opens, THEN prompt is POSTed.
// If generation starts before subscription is live,
// the first events are silently missed.
// FIX: race-free handshake — subscribe, then POST, await first event
// before declaring 'ready'. Test: inject 0ms delay, assert first event.`,
    }],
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
