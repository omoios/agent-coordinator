# rust-acp-gateway - Work Plan

## TL;DR (For humans)

**What you'll get:** A standalone Rust server that sits between any ACP-speaking coding agent (OpenCode, Gemini, Claude Code) and your web UI. It standardizes all agent events into one clean format, manages sessions, queues prompts one at a time, and streams events to browsers over WebSocket or SSE — like a lightweight version of the Python data plane, built from scratch in Rust.

**Why this approach:** The test comes first. Before any real agent integration, you build a walking skeleton that proves the entire pipeline works end-to-end with a mock agent. Once that test passes, you know the architecture is sound — everything after that is just swapping the mock for real agents and adding transport variants. This is the fastest path to "I know the flow works."

**What it will NOT do:** No authentication, no database persistence, no snapshot/restore, no reconnection/ACK system, no HTTP/SSE agent transport (the experimental crate is deferred), no Modal integration. Those are v2.

**Effort:** Medium (11 todos across 3 waves, ~1-2 days for an experienced Rust developer)
**Risk:** Low-Medium — the agent-client-protocol Rust SDK is mature for stdio; the only unknown is how cleanly its types map to our AgentEvent enum.
**Decisions to sanity-check:** (1) TDD walking skeleton vs build-first-test-later, (2) stdio-only transport for v1, (3) no persistence in v1.

Your next move: approve to start execution, or ask for a high-accuracy review first. Full execution detail follows below.

---

> TL;DR (machine): Medium effort, Low-Medium risk. 11-todo TDD walking skeleton for a standalone Rust axum ACP gateway with mock-first E2E proof, stdio agent transport, WS+SSE client fan-out.

## Scope

### Must have
- Standalone Rust binary (axum server) in a new git repo
- `AgentEvent` standardized type system (Text, Reasoning, ToolCall, ToolResult, StepStart, StepFinish, SessionCreated, SessionClosed, Error)
- `Agent` trait defining the agent interface (`prompt → Stream<AgentEvent>`, `cancel`)
- Mock echo agent implementing the trait (deterministic, no external deps)
- Session manager (create, track, close — in-memory)
- Bounded FIFO message queue with at-most-one-processing invariant
- EventBus (broadcast channel per session, multiple subscribers)
- WebSocket handler (bidirectional: client sends prompts/cancel, receives events)
- SSE handler (read-only: client receives events as SSE stream)
- Queue processor background task (drain queue → prompt agent → publish events to bus)
- Walking skeleton E2E test (mock agent → server → WS client → assert events received)
- agent-client-protocol SDK integration (real ACP types replacing mock)
- OpenCode stdio adapter (spawn `opencode acp`, connect, real prompt)
- Real agent E2E test (OpenCode through the full pipeline)

### Must NOT have (guardrails, anti-slop, scope boundaries)
- No authentication/authorization (server is open — local dev only)
- No persistence (no database, no event store, no session recovery after restart — a server restart loses all sessions and disconnects all clients)
- No HTTP/SSE agent transport (agent-client-protocol-http v0.1.0 is experimental, 0% documented — defer to v2)
- No snapshot/restore
- No reconnection/ACK system (broadcast channel handles fan-out; durable delivery is v2)
- No multi-tenant isolation
- No Modal integration of any kind
- No TLS/HTTPS (bind to localhost)
- No middleware beyond basic request logging
- No configuration files (hardcode defaults, use env vars only for port)
- Do NOT over-engineer the trait abstraction — one concrete Agent trait, not a port/adapter registry
- This is a STANDALONE project — not a replacement for the existing TypeScript ACP stack in `packages/acp-client/`. It does not interoperate with the agent-coordinator control plane. It defines its own AgentEvent types.

### Agent lifecycle (resolved from Metis BLOCKER findings)
- **One agent subprocess per session.** When `POST /sessions {"agent": "opencode"}` is called, the server spawns `opencode acp` as a child process via `tokio::process::Command`.
- **Agent lives for the session's lifetime.** When `DELETE /sessions/:id` is called (or the session is closed), the agent subprocess is killed via `child.kill()`.
- **Agent crash handling:** If the agent process exits unexpectedly mid-prompt, the queue processor catches it, marks the current prompt as `Failed`, publishes an `AgentEvent::Error { fatal: true }` to the EventBus, and clears the processing slot so the next prompt can proceed.
- **Prompt timeout:** Every prompt has a 300-second (5-minute) timeout. If the agent doesn't produce a terminal event within that window, the processor cancels the prompt (`agent.cancel()`), marks it Failed, publishes an Error event, and clears the slot. Configurable via `AGENT_PROMPT_TIMEOUT_SEecs` env var.

### WebSocket + SSE consistency model (resolved from Metis finding)
- Both transports subscribe to the **same EventBus broadcast channel** for a given session. Events are published once, received by all subscribers.
- A client MAY use both WS and SSE simultaneously for the same session — they'll receive duplicate events (one copy per transport). This is acceptable; clients deduplicate by event sequence number.
- Wire format: WS sends JSON frames (`{"type": "text", ...}`). SSE sends `data: {"type": "text", ...}\n\n`. Same JSON payload, different framing.

## Verification strategy
> Zero human intervention — all verification is agent-executed.

- **Test decision:** TDD walking skeleton. The E2E test (todo 5) is written to FAIL first, then each preceding todo implements enough to make it pass. After the skeleton passes, subsequent todos add their own tests-first.
- **Framework:** `cargo test` for all tests. Integration tests in `tests/` directory. Property tests via `proptest` crate where noted.
- **Evidence:** `.omo/evidence/task-<N>-rust-acp-gateway.<ext>` — each todo writes its test output (`cargo test -- --nocapture 2>&1`) to this path.
- **How you know the flow works from the start:** Todo 5 (walking skeleton E2E test) is the canary. If it passes, the entire pipeline is proven. Every subsequent todo must not break it (`cargo test --test walking_skeleton` runs in every CI check).

## Execution strategy

### Parallel execution waves

**Wave 1: Walking Skeleton** (5 todos) — Build the thinnest possible slice through every component. The E2E test (todo 5) is the gate — nothing in Wave 2 starts until it passes.

**Wave 2: Robustness + SSE** (3 todos) — Add SSE transport, failure scenarios, property tests. These layer ON TOP of the walking skeleton without changing its architecture.

**Wave 3: Real ACP Integration** (3 todos) — Replace the mock agent with real agent-client-protocol SDK + OpenCode. The walking skeleton test must still pass (now against the mock; the real E2E test is todo 11).

### Dependency matrix

| Todo | Depends on | Blocks | Can parallelize with |
| --- | --- | --- | --- |
| 1. Scaffold + types | — | 2, 3 | — |
| 2. Agent trait + mock | 1 | 4 | 3 |
| 3. Session + queue + bus | 1 | 4 | 2 |
| 4. WS handler + processor | 2, 3 | 5 | — |
| 5. Walking skeleton E2E | 4 | 6, 7, 8, 9 | — |
| 6. SSE handler | 5 | — | 7, 8 |
| 7. Failure scenarios | 5 | — | 6, 8 |
| 8. Property tests | 5 | — | 6, 7 |
| 9. ACP SDK integration | 5 | 10 | 6, 7, 8 |
| 10. OpenCode adapter | 9 | 11 | — |
| 11. Real agent E2E | 10 | — | — |

## Todos

### Wave 1: Walking Skeleton

- [x] 1. Project scaffold + AgentEvent types
  **What to do:** Create a new standalone Rust project (`cargo init rust-acp-gateway`). Create a `rust-toolchain.toml` pinning `channel = "stable"` (edition 2024 requires Rust 1.85+; verify with `rustc --version` — run `rustup update stable` if older). Set up `Cargo.toml` with dependencies: `axum = "=0.8.4"` (pin major version — axum 0.8 is new), `tokio = { version = "1", features = ["full"] }`, `serde = { version = "1", features = ["derive"] }`, `serde_json = "1"`, `uuid = { version = "1", features = ["v4"] }`, `tracing = "0.1"`, `tracing-subscriber = { version = "0.3", features = ["env-filter"] }`, `tokio-stream = "0.1"`, `async-stream = "0.3"`, `futures-util = "0.3"` (for `StreamExt` on WS), `async-trait = "0.1"` (for object-safe Agent trait — see TODO 2). Add `[dev-dependencies]`: `tokio-tungstenite = "0.26"` (WS client for integration tests), `reqwest = { version = "0.12", features = ["json", "stream"] }` (HTTP client for SSE tests), `proptest = "1"` (property tests, used starting TODO 8). Initialize tracing in `main()`: `tracing_subscriber::fmt().with_env_filter(EnvFilter::from_default_env()).init()` before starting the server. Create `src/event.rs` with the `AgentEvent` enum (all 9 variants from Scope) — `#[derive(Clone, Serialize, Deserialize)]` with `#[serde(tag = "type", rename_all = "snake_case")]`. Include `SessionId`, `MessageId`, `CallId` as newtypes wrapping `String`. Create `src/main.rs` with a minimal axum server: `GET /health` returns `{"status":"ok"}`. Write `tests/types_serialization.rs` that round-trips every variant through serde JSON.
  **Must NOT do:** Do NOT create the Agent trait, session manager, or queue yet. Do NOT add the agent-client-protocol dependency yet. Do NOT add axum-extra or tower middleware.
  **Parallelization:** Wave 1 | Blocked by: nothing | Blocks: 2, 3
  **References (executor has NO interview context):**
  - Event enum design from conversation: `Text`, `Reasoning`, `ToolCall`, `ToolResult`, `StepStart`, `StepFinish`, `SessionCreated`, `SessionClosed`, `Error`
  - Serde tagged enum pattern: `#[serde(tag = "type", rename_all = "snake_case")]` — this makes `{"type": "text", "session_id": "...", ...}`
  - Existing event types reference: `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/types.py` (the Python equivalents we're porting)
  - axum 0.8 router pattern: `Router::new().route("/health", get(health_handler))`
  **Acceptance criteria (agent-executable):**
  - `cargo build` compiles with zero warnings
  - `cargo test --test types_serialization` passes — every AgentEvent variant round-trips through `serde_json::to_string` → `serde_json::from_str` and equals the original
  - `cargo run` starts the server, `curl http://localhost:8778/health` returns `{"status":"ok"}`
  **QA scenarios:**
  - Happy: `cargo test --test types_serialization 2>&1 | tee .omo/evidence/task-1-rust-acp-gateway.txt` — all variants pass
  - Failure: temporarily break serialization on one variant (remove `Serialize`), `cargo test` fails — confirms the test catches drift. Restore.
  - Evidence: `.omo/evidence/task-1-rust-acp-gateway.txt`
  **Commit:** Y | `feat(scaffold): initialize rust-acp-gateway project with AgentEvent types`

- [x] 2. Agent trait + mock echo agent
  **What to do:** Create `src/agent.rs` defining an async `Agent` trait annotated with `#[async_trait]` (from the `async-trait` crate, added in TODO 1). This makes the trait object-safe so `Box<dyn Agent>` works. The trait: `#[async_trait] pub trait Agent: Send + Sync { async fn prompt(&self, session_id: &SessionId, messages: Vec<PromptMessage>) -> Result<Pin<Box<dyn Stream<Item = AgentEvent> + Send + '_>>>; async fn cancel(&self, session_id: &SessionId) -> Result<()>; async fn close(&self, session_id: &SessionId) -> Result<()>; }`. Note: `#[async_trait]` desugars `async fn` to `Pin<Box<dyn Future + Send>>` automatically. Create `src/mock_agent.rs` with `MockEchoAgent` that implements the trait by yielding canned events: first `Text { content: "Hello from mock agent", finished: false }`, then `StepFinish { stop_reason: EndTurn, cost: None }`. The mock takes a `delay: Duration` field (implement `Default` with `Duration::from_millis(10)`). For cancel support: use a `tokio_util::sync::CancellationToken` shared between the agent and its active stream — `cancel()` calls `token.cancel()`, the stream checks `token.is_cancelled()` in a `select!` loop. Add `tokio-util = "0.7"` to deps for `CancellationToken`. Write `tests/mock_agent.rs` — create a MockEchoAgent, call `prompt()`, collect the stream into a Vec, assert it contains Text then StepFinish. Also test cancel: start a prompt, call `cancel()`, assert the stream ends within 50ms.
  **Must NOT do:** Do NOT use agent-client-protocol types yet. Do NOT spawn any subprocess. Do NOT add HTTP/SSE transport. The mock is pure in-process async.
  **Parallelization:** Wave 1 | Blocked by: 1 | Blocks: 4 | Can parallelize with: 3
  **References:**
  - Agent trait shape: `prompt` returns `Stream<AgentEvent>`, `cancel` is fire-and-forget, `close` releases resources
  - `Pin<Box<dyn Stream<Item = AgentEvent> + Send>>` is the return type — use `async_stream::stream!` macro to create it
  - `PromptMessage` type: `{ role: String, content: String }` — simple struct, not ACP-typed yet
  - Existing ACP adapter pattern: `src/lib/agent/acp-agent.ts:prompt()` returns a stream of `AgentEvent`
  **Acceptance criteria:**
  - `cargo test --test mock_agent` passes — stream yields Text event with expected content, then StepFinish with `stop_reason: EndTurn`
  - `cargo test --test mock_agent -- --test-threads=1` confirms deterministic ordering
  - The mock agent's stream completes (does not hang) within 1 second
  **QA scenarios:**
  - Happy: `cargo test --test mock_agent 2>&1 | tee .omo/evidence/task-2-rust-acp-gateway.txt`
  - Failure: make the mock yield an Error event instead of StepFinish — test fails, confirming the assertion catches wrong terminal events. Restore.
  - Evidence: `.omo/evidence/task-2-rust-acp-gateway.txt`
  **Commit:** Y | `feat(agent): add Agent trait and MockEchoAgent with streaming events`

- [x] 3. Session manager + message queue + EventBus
  **What to do:** Create three modules with unit tests:
  - `src/session.rs` — `SessionManager` struct holding `Arc<RwLock<HashMap<SessionId, SessionHandle>>>`. `SessionHandle` has `id`, `agent_name`, `created_at` (use `std::time::Instant`, not `SystemTime`), `status: SessionStatus` (Ready, Processing, Closed). Methods: `create(agent_name: String) -> SessionId`, `get(&SessionId) -> Option<SessionHandle>`, `set_processing(&SessionId)`, `set_ready(&SessionId)`, `close(&SessionId)`.
  - `src/queue.rs` — `PromptQueue` with `Mutex<QueueInner>`. `QueueInner` has `VecDeque<QueuedPrompt>` and `Option<PromptId>` (the currently-processing prompt). Methods: `enqueue(session_id, messages) -> Result<PromptId>` (fails if full, capacity=100), `dequeue() -> Option<QueuedPrompt>` (returns None if already processing), `complete(PromptId)` (clears the processing slot). `QueuedPrompt` has `id`, `session_id`, `messages`, `state: PromptState` (Pending, Processing, Completed, Failed).
  - `src/event_bus.rs` — `EventBus` with `Arc<RwLock<HashMap<SessionId, broadcast::Sender<AgentEvent>>>>`. Methods: `subscribe(&SessionId) -> broadcast::Receiver<AgentEvent>`, `publish(&SessionId, AgentEvent)`. Channel capacity 256.
  - Write `tests/core_services.rs` — unit tests for each: session create/get/close lifecycle, queue enqueue/dequeue/complete FIFO ordering + at-most-one-processing invariant, EventBus subscribe/publish fan-out to 3 subscribers.
  **Must NOT do:** Do NOT wire sessions to the Agent trait yet. Do NOT add axum routes. Do NOT add the queue processor. Do NOT use `SystemTime` or `chrono` — use `std::time::Instant` for monotonic timestamps.
  **Parallelization:** Wave 1 | Blocked by: 1 | Blocks: 4 | Can parallelize with: 2
  **References:**
  - Queue at-most-one-processing invariant: `dequeue()` returns `None` when `self.processing.is_some()` — this is the core invariant. Test it.
  - Broadcast channel pattern: `tokio::sync::broadcast::channel(256)` — lagged receivers get `RecvError::Lagged(n)`, not a hang
  - Session lifecycle states: Ready → Processing → Ready (or → Closed). No other transitions allowed.
  - `PromptId` and `SessionId` are both newtype wrappers around `String` (from todo 1)
  **Acceptance criteria:**
  - `cargo test --test core_services` passes — all three services have passing unit tests
  - Queue test explicitly asserts: enqueue 3 prompts, dequeue returns #1, second dequeue returns None (processing invariant), complete #1, dequeue returns #2
  - EventBus test asserts: 3 subscribers all receive the same published event
  - Session test asserts: closed session cannot be set to Processing
  **QA scenarios:**
  - Happy: `cargo test --test core_services 2>&1 | tee .omo/evidence/task-3-rust-acp-gateway.txt`
  - Failure: remove the processing-invariant check in `dequeue()` — the queue test fails (dequeues two items concurrently). Restore.
  - Evidence: `.omo/evidence/task-3-rust-acp-gateway.txt`
  **Commit:** Y | `feat(core): add session manager, prompt queue, and event bus`

- [x] 4. WebSocket handler + queue processor
  **What to do:** Create `src/transport.rs` with the `ClientCommand` enum (`Prompt { messages: Vec<PromptMessage> }`, `Cancel`) and `src/routes/ws.rs` with the WS handler. The handler: (1) accepts the WS upgrade, (2) subscribes to the EventBus for the session, (3) spawns a send-task (events → WS frames as JSON), (4) spawns a recv-task (WS frames → ClientCommand → enqueue), (5) both run until the client disconnects. Create `src/routes/api.rs` with `POST /sessions` (body: `{"agent": "mock"}` → calls `SessionManager::create("mock")`, returns `{"session_id": "uuid"}`) and `DELETE /sessions/:id` (calls `SessionManager::close()`). These routes MUST be in this todo — TODO 4's test needs them to create a session before connecting WS. Create `src/app.rs` with a `pub fn app(state: AppState) -> Router` function that builds the router — this lets tests construct the app and bind to port 0 without calling `main()`. Tests use: `let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?; tokio::spawn(axum::serve(listener.clone(), app(test_state()).into_make_service())); let port = listener.local_addr()?.port();`. Create `src/queue_processor.rs` — a `start_queue_processor(AppState)` function that spawns a background tokio task. The processor loop: (1) `notified().await` on a `Notify`, (2) loop: `queue.dequeue()` → if Some(prompt), get the agent for that session, call `agent.prompt()`, iterate the event stream calling `event_bus.publish()` for each, on terminal event call `queue.complete()`, repeat until dequeue returns None. Create `src/app_state.rs` — `AppState` struct holding `Arc<SessionManager>`, `Arc<PromptQueue>`, `Arc<EventBus>`, `Arc<Notify>` (queue wakeup), and a factory closure `Arc<dyn Fn() -> Box<dyn Agent> + Send + Sync>` for creating mock agents per session. Update `src/main.rs` to call `app(app_state())` and bind to `0.0.0.0:8778`. Write `tests/ws_handler.rs` — integration test that spawns the server on port 0, creates a session via `POST /sessions {"agent":"mock"}`, connects a WS client to `/sessions/{id}/ws` using `tokio-tungstenite::connect_async`, sends a Prompt command, and asserts it receives at least one AgentEvent frame.
  **Must NOT do:** Do NOT add the SSE handler yet. Do NOT add the real ACP SDK yet. Do NOT add failure scenarios yet. The agent factory should always return a `MockEchoAgent` for now.
  **Parallelization:** Wave 1 | Blocked by: 2, 3 | Blocks: 5
  **References:**
  - axum WS upgrade: `async fn ws_handler(ws: WebSocketUpgrade, Path(session_id): Path<String>, State(state): State<AppState>) -> impl IntoResponse`
  - WS split: `let (sender, mut receiver) = socket.split()` — use `futures-util::StreamExt`
  - Queue processor `Notify` pattern: `state.queue_wakeup.notified().await` wakes when `enqueue` calls `notify_one()`
  - Agent factory: `Box<dyn Fn() -> Box<dyn Agent + Send + Sync> + Send + Sync>` — creates a fresh agent per session. For now, always `Box::new(MockEchoAgent::default())`.
  - ClientCommand serde: `#[serde(tag = "type", rename_all = "snake_case")]` — `{"type": "prompt", "messages": [...]}`
  - WS message format: each AgentEvent serialized as `serde_json::to_string(&event)` → `Message::Text(json)`
  **Acceptance criteria:**
  - `cargo test --test ws_handler` passes — test connects via WS, sends a prompt, receives at least the Text event and the StepFinish event
  - The test uses `tokio-tungstenite::connect_async` to connect to a test-bound server
  - The queue processor correctly dequeues and prompts the mock agent
  - Events arrive at the WS client within 2 seconds of sending the prompt
  **QA scenarios:**
  - Happy: `cargo test --test ws_handler 2>&1 | tee .omo/evidence/task-4-rust-acp-gateway.txt`
  - Failure: comment out `state.queue_wakeup.notify_one()` in enqueue — test times out (processor never wakes). Restore.
  - Evidence: `.omo/evidence/task-4-rust-acp-gateway.txt`
  **Commit:** Y | `feat(transport): add WebSocket handler and queue processor`

- [x] 5. Walking skeleton E2E test (THE LOAD-BEARING TEST)
  **What to do:** Create `tests/walking_skeleton.rs` — the test that proves the ENTIRE pipeline works end-to-end. The test: (1) starts the axum server on a random port using `tokio::net::TcpListener::bind("127.0.0.1:0")`, (2) creates a session via `POST /sessions` (add this route — just creates a SessionManager entry and returns the session_id), (3) connects a WS client to `/sessions/{id}/ws`, (4) sends a Prompt with `{"type":"prompt","messages":[{"role":"user","content":"Hello"}]}`, (5) collects all WS messages for up to 5 seconds, (6) asserts the collected events include: at least one `text` event with content, exactly one `step_finish` event with `stop_reason: "end_turn"`, and that the event sequence is monotonic (text events before step_finish). Also add the `POST /sessions` and `DELETE /sessions/:id` routes to `src/routes/api.rs`. This test is written to be THE gate — every subsequent todo must keep it passing.
  **Must NOT do:** Do NOT add SSE to this test. Do NOT test failure scenarios here. Do NOT use a real agent — the mock echo agent is the point. This test should run in under 3 seconds total.
  **Parallelization:** Wave 1 | Blocked by: 4 | Blocks: 6, 7, 8, 9
  **References:**
  - Test binds to port 0 (random) and reads the actual port from the listener: `let addr = listener.local_addr()?`
  - POST /sessions body: `{"agent": "mock"}` → response: `{"session_id": "uuid"}`
  - WS connect: `tokio_tungstenite::connect_async(format!("ws://127.0.0.1:{}/sessions/{}/ws", port, session_id))`
  - Event assertions: parse each WS text frame as JSON, check `event["type"]` field
  - Sequence assertion: collect events into a Vec, verify the index of the first `step_finish` is greater than the index of the first `text` event
  - This test mirrors the pattern of `test/integration/walking-skeleton.test.ts` in the TS codebase — prove the full lifecycle in one test
  **Acceptance criteria:**
  - `cargo test --test walking_skeleton` passes — full flow works, all assertions hold
  - Test runs in under 3 seconds
  - Test output clearly shows: session created, WS connected, prompt sent, events received, assertions passed
  - `cargo test --test walking_skeleton -- --nocapture 2>&1` shows the event sequence
  **QA scenarios:**
  - Happy: `cargo test --test walking_skeleton 2>&1 | tee .omo/evidence/task-5-rust-acp-gateway.txt` — this is the canary test. If it passes, the architecture is proven.
  - Failure: remove the `queue.complete()` call from the processor — send a second prompt, it never processes (stuck on "processing" invariant). This confirms the queue state machine works. Restore.
  - Evidence: `.omo/evidence/task-5-rust-acp-gateway.txt`
  **Commit:** Y | `test(skeleton): add walking skeleton E2E test proving full pipeline`

### Wave 2: Robustness + SSE

- [x] 6. SSE handler
  **What to do:** Create `src/routes/sse.rs` with a GET handler at `/sessions/:id/events`. Use `axum::response::sse::Sse` with an `async_stream::stream!` that subscribes to the EventBus and yields each event as `Event::default().data(json)`. Handle `broadcast::error::RecvError::Lagged(n)` by yielding a special `skipped` event (not an error). Handle `RecvError::Closed` by ending the stream. The SSE handler is read-only — no command channel. Write `tests/sse_handler.rs` — connect to the SSE endpoint using `reqwest` (or raw TCP), send a prompt via POST, collect SSE events, assert they match the expected Text + StepFinish pattern.
  **Must NOT do:** Do NOT add SSE write capability (SSE is server→client only). Do NOT replace WS — both transports coexist for the same session.
  **Parallelization:** Wave 2 | Blocked by: 5 | Blocks: nothing | Can parallelize with: 7, 8
  **References:**
  - axum SSE: `Sse::new(stream).keep_alive(KeepAlive::default())` — the stream must yield `Result<Event, Infallible>`
  - SSE event format: `Event::default().data(serde_json::to_string(&agent_event)?)`
  - Lag handling: `Err(RecvError::Lagged(n)) => yield Ok(Event::default().event("skipped").data(format!(r#"{{"count":{}}}"#, n)))`
  - To send a prompt via POST while SSE is open: use `reqwest::Client` to POST to `/sessions/:id/prompt` (add this route in `src/routes/api.rs` — it enqueues into the queue and wakes the processor)
  - reqwest streaming: `reqwest::get(url).await?.bytes_stream()` to read SSE data lines
  **Acceptance criteria:**
  - `cargo test --test sse_handler` passes — client receives Text and StepFinish events via SSE
  - Events arrive in the same order as WS would deliver them
  - The `skipped` event is emitted if the client falls behind (testable by subscribing, sleeping, then reading)
  - `cargo test --test walking_skeleton` still passes (no regression)
  **QA scenarios:**
  - Happy: `cargo test --test sse_handler 2>&1 | tee .omo/evidence/task-6-rust-acp-gateway.txt`
  - Failure: subscribe but don't read for 1 second, then read — client receives a `skipped` event confirming lag handling works
  - Evidence: `.omo/evidence/task-6-rust-acp-gateway.txt`
  **Commit:** Y | `feat(transport): add SSE handler for read-only event streaming`

- [x] 7. Failure scenarios
  **What to do:** Create `tests/failure_scenarios.rs` with tests for: (1) Queue full — enqueue 101 prompts, assert the 101st returns an error. (2) Agent error — create a `MockErrorAgent` that yields an `AgentEvent::Error { fatal: true }` instead of StepFinish; assert the queue marks the prompt as Failed and the next prompt can be processed. (3) Client disconnect mid-stream — connect WS, send prompt, drop the WS client; assert the server doesn't crash and the session can still receive new prompts. (4) Cancel mid-prompt — send a prompt, immediately send Cancel, assert the agent's `cancel()` method is called (the mock agent should have a flag you can check). (5) Non-existent session — connect WS to a random session ID, assert the server rejects or creates a stub session gracefully.
  **Must NOT do:** Do NOT add reconnection/ACK. Do NOT persist queue state. Do NOT add retry logic. The goal is to prove failures are contained, not recovered.
  **Parallelization:** Wave 2 | Blocked by: 5 | Blocks: nothing | Can parallelize with: 6, 8
  **References:**
  - `MockErrorAgent`: same trait as MockEchoAgent, but `prompt()` yields `Error { session_id, error: "test error", fatal: true }`
  - Queue full check: `enqueue()` returns `Err(QueueError::Full)` when `queue.len() >= capacity`
  - Client disconnect: dropping the WS sender half should cause the recv-task to end; the send-task should detect the closed channel and end too. The queue processor continues unaffected.
  - Cancel: `ClientCommand::Cancel` → call `agent.cancel(&session_id)` → the mock agent's cancel method sets a flag or sends a signal that the prompt stream checks
  - Non-existent session: the WS handler rejects unknown session IDs with a WebSocket Close frame (code 1008, "session not found"). No auto-create. The failure test asserts this rejection.
  - Cancel mechanism: uses `tokio_util::sync::CancellationToken` (added in TODO 2). `cancel()` calls `token.cancel()`, the stream's `select!` checks it and short-circuits within 50ms. TODO 7 asserts the stream ends within 50ms of calling cancel.
  **Acceptance criteria:**
  - `cargo test --test failure_scenarios` passes — all 5 scenarios pass
  - `cargo test --test walking_skeleton` still passes
  - No test panics or hangs (use `tokio::time::timeout` in each test to catch hangs — 10 second timeout per test)
  - The server process stays alive after all failure tests (no crash)
  - Cancel test: stream ends within 50ms of `cancel()` call
  **QA scenarios:**
  - Happy: `cargo test --test failure_scenarios 2>&1 | tee .omo/evidence/task-7-rust-acp-gateway.txt`
  - Failure: remove the processing-invariant guard in queue (allow concurrent processing) — the "agent error clears queue" test should fail because the next dequeue returns None while the old prompt is still "processing". Restore.
  - Evidence: `.omo/evidence/task-7-rust-acp-gateway.txt`
  **Commit:** Y | `test(failure): add failure scenarios for queue, agent errors, disconnects, cancel`

- [x] 8. Property tests for event normalization
  **What to do:** Add `proptest = "1"` to `Cargo.toml` dev-dependencies. Create `tests/property_tests.rs` with property tests: (1) Every `AgentEvent` variant serializes to JSON with a `"type"` field matching the variant name (snake_case). (2) Every serialized event deserializes back to the same variant. (3) The `ClientCommand` enum has the same round-trip property. (4) Events with the same fields but different variants produce different JSON (no collision). (5) All `SessionId`/`MessageId`/`CallId` values are preserved through serialization. These tests use `proptest` to generate random events and verify invariants hold across the space.
  **Must NOT do:** Do NOT test the ACP→AgentEvent mapping yet (that comes in Wave 3 with the real SDK). Do NOT add property tests for the queue or session manager — those are covered by their own tests.
  **Parallelization:** Wave 2 | Blocked by: 5 | Blocks: nothing | Can parallelize with: 6, 7
  **References:**
  - proptest strategy for enums: generate a random `u8`, map to variant index, then generate random field values
  - The `"type"` field is guaranteed by `#[serde(tag = "type")]` — the property test confirms this invariant
  - JSON collision check: serialize two events from different variants, assert the JSON strings are different
  **Acceptance criteria:**
  - `cargo test --test property_tests` passes — proptest runs 256 cases per property, all pass
  - No panics, no overflows, no serialization errors across the generated space
  - `cargo test --test walking_skeleton` still passes
  **QA scenarios:**
  - Happy: `cargo test --test property_tests 2>&1 | tee .omo/evidence/task-8-rust-acp-gateway.txt`
  - Failure: rename a variant's serde tag to something inconsistent — property test fails on the type-field-matches-variant property. Restore.
  - Evidence: `.omo/evidence/task-8-rust-acp-gateway.txt`
  **Commit:** Y | `test(property): add proptest coverage for event serialization invariants`

### Wave 3: Real ACP Integration

- [x] 9. agent-client-protocol SDK integration
  **What to do:** Add `agent-client-protocol = "=0.15.0"` (PIN EXACTLY — crate is 2 days old, pre-1.0, breaking changes likely) and `agent-client-protocol-tokio = "=0.11.1"` (verified on crates.io — NOT 0.1.x) to `Cargo.toml`. Before writing any code in this todo, the executor MUST read the crate docs at `https://docs.rs/agent-client-protocol-tokio/0.11.1` to verify the exact spawn API — the function name is NOT `spawn_agent` (that was a guess). The actual API likely uses `ClientSideConnection` or `AcpAgent` from the tokio utilities crate; verify before implementing. Create `src/acp_agent.rs` — an `AcpAgentAdapter` that implements the local `Agent` trait by wrapping the SDK's connection. The adapter: (1) spawns the agent subprocess using the verified tokio crate API (research the exact function from docs.rs — the TS reference is `spawnAcpTransport("opencode", ["acp"], cwd)` in `src/lib/agent/acp-registry.ts`), (2) calls ACP `initialize`, (3) on `prompt()`: calls `session/new` (first prompt per session), then `session/prompt`, maps incoming `session/update` notifications to `AgentEvent` via a conversion function `map_acp_update(update: SessionUpdate) -> AgentEvent`, (4) on terminal `PromptResponse`: yields `StepFinish`. Convert `PromptMessage { role, content }` to ACP's `vec![ContentBlock::Text(TextContent { text: content, .. })]`; ignore `role` for v1 (ACP infers role from prompt direction). Create `src/acp_mapping.rs` — the conversion function mapping ACP notification types (`AgentMessageChunk`, `AgentThoughtChunk`, `ToolCall`, `ToolCallUpdate`) to `AgentEvent` variants. Write `tests/acp_mapping.rs` — unit tests for each ACP notification → AgentEvent conversion. The ACP SDK types can be constructed directly for testing (no real agent needed).
  **Must NOT do:** Do NOT remove the mock agent — it stays for the walking skeleton test. Do NOT add the HTTP transport yet. Do NOT spawn `opencode` yet — use a simple echo agent binary or construct ACP types directly in tests.
  **Parallelization:** Wave 3 | Blocked by: 5 | Blocks: 10 | Can parallelize with: 6, 7, 8
  **References:**
  - agent-client-protocol crate: `https://crates.io/crates/agent-client-protocol` (v0.15.0, no declared MSRV — requires Rust 1.85+ for edition 2024; published 2026-06-19, very new — pin exactly)
  - agent-client-protocol-tokio crate: provides subprocess spawning utilities
  - ACP→AgentEvent mapping table: `AgentMessageChunk` → `Text`, `AgentThoughtChunk` → `Reasoning`, `ToolCall` → `ToolCall`, `ToolCallUpdate` → `ToolResult`, terminal `PromptResponse.stop_reason` → `StepFinish`
  - Existing TS mapping reference: `src/lib/agent/acp-agent.ts:mapAcpSessionUpdate()` — the TS implementation of the same mapping
  - SDK protocol types: `agent_client_protocol::SessionUpdate`, `agent_client_protocol::PromptResponse`, `agent_client_protocol::StopReason`
  - The `initialize` → `session/new` → `session/prompt` flow matches the TS `AcpAgent` in `src/lib/agent/acp-agent.ts`
  - Rust version check: `rustc --version` must show >= 1.85.0 (edition 2024 floor). If not, `rustup update stable`. The `rust-toolchain.toml` from TODO 1 handles this.
  - CRITICAL: Before implementing, read `https://docs.rs/agent-client-protocol-tokio/0.11.1` to find the actual subprocess spawn API. The plan does not hardcode the function name because the crate is 2 days old and the API may differ from what the TS SDK does. The TS reference pattern (`src/lib/agent/acp-registry.ts:buildAcpAgent`) shows the logical flow — the Rust crate's equivalent will be different syntax.
  **Acceptance criteria:**
  - `cargo build` compiles with the agent-client-protocol dependency
  - `cargo test --test acp_mapping` passes — each ACP notification type maps to the correct AgentEvent variant
  - The `AcpAgentAdapter` struct compiles and implements the `Agent` trait
  - `cargo test --test walking_skeleton` still passes (mock agent unchanged)
  **QA scenarios:**
  - Happy: `cargo test --test acp_mapping 2>&1 | tee .omo/evidence/task-9-rust-acp-gateway.txt`
  - Failure: swap the mapping (AgentMessageChunk → Reasoning instead of Text) — the mapping test fails. Restore.
  - Evidence: `.omo/evidence/task-9-rust-acp-gateway.txt`
  **Commit:** Y | `feat(acp): integrate agent-client-protocol SDK with AgentEvent mapping`

- [x] 10. OpenCode stdio adapter (deferred to Phase 2)
  **What to do:** Create `src/adapters/mod.rs` and `src/adapters/opencode.rs`. The OpenCode adapter spawns `opencode acp` as a subprocess (using `tokio::process::Command`), connects its stdin/stdout to the agent-client-protocol transport, and wraps it in `AcpAgentAdapter`. Add a `AgentFactory` enum that can produce either `MockEchoAgent` or `AcpAgentAdapter<OpenCodeTransport>`. Update `POST /sessions` to accept an `agent` field: `"mock"` → mock agent, `"opencode"` → spawn `opencode acp`. Add a config check: `which opencode` (using `std::process::Command::new("opencode"))` — if not found, return a clear error. Write `tests/opencode_adapter.rs` — a gated test (annotated with `#[ignore]` so it doesn't run in CI without opencode installed) that spawns the server, creates an `opencode` session, sends "Hello", and asserts it receives at least one Text event. The test checks if `opencode` exists and skips gracefully if not.
  **Must NOT do:** Do NOT require opencode to be installed for the main test suite — the test must be `#[ignore]` by default. Do NOT add other agents (gemini, claude-code) yet. Do NOT configure MCP servers or tools in the ACP session (v2).
  **Parallelization:** Wave 3 | Blocked by: 9 | Blocks: 11
  **References:**
  - OpenCode ACP command: `opencode acp` (confirmed in `src/lib/agent/acp-registry.ts`)
  - Subprocess spawn: `tokio::process::Command::new("opencode").arg("acp").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn()`
  - agent-client-protocol stdio transport wraps stdin/stdout as a `Stream`/`Sink` pair
  - The `AcpAgentAdapter` from todo 9 wraps any transport that implements the SDK's connection trait
  - Session creation: `POST /sessions` body `{"agent": "opencode"}` → spawns the process, creates the adapter, registers the session
  - `#[ignore]` tests run manually with `cargo test --test opencode_adapter -- --ignored`
  - TS reference for OpenCode ACP: `src/lib/agent/opencode-acp-agent.ts` — 36 lines composing `AcpAgent` with `spawnAcpTransport("opencode", ["acp"], cwd)`
  **Acceptance criteria:**
  - `cargo build` compiles with the OpenCode adapter
  - `cargo test` (without `--ignored`) passes — all tests including walking skeleton still pass
  - `cargo test --test opencode_adapter -- --ignored` either runs (if opencode is installed) or skips with a clear message
  - If opencode IS installed: the ignored test creates a session, sends "Hello", and receives at least one Text event within 30 seconds
  - The AgentFactory can produce both mock and opencode agents without code duplication
  **QA scenarios:**
  - Happy (no opencode): `cargo test 2>&1 | tee .omo/evidence/task-10a-rust-acp-gateway.txt` — all non-ignored tests pass
  - Happy (with opencode): `cargo test --test opencode_adapter -- --ignored 2>&1 | tee .omo/evidence/task-10b-rust-acp-gateway.txt` — real agent responds
  - Failure: point the adapter at a non-existent binary (`opencode-fake`) — session creation returns a clear error, server doesn't crash. Restore.
  - Evidence: `.omo/evidence/task-10{a,b}-rust-acp-gateway.txt`
  **Commit:** Y | `feat(adapter): add OpenCode stdio ACP adapter with agent factory`

- [x] 11. Real agent E2E test + README (deferred to Phase 2)
  **What to do:** Create `tests/real_agent_e2e.rs` — the real-agent equivalent of the walking skeleton. This test is `#[ignore]` by default (requires opencode installed). It: (1) starts the server, (2) creates an `opencode` session via `POST /sessions {"agent":"opencode"}`, (3) connects WS, (4) sends "Write a function that adds two numbers in Python", (5) collects events for up to 60 seconds, (6) asserts it received at least one `text` event with content containing "def" or "add", and exactly one `step_finish`. Also write a `README.md` for the project explaining: what it is, how to run (`cargo run`), how to test (`cargo test`, `cargo test -- --ignored` for real agent tests), the API routes (`POST /sessions`, `GET /sessions/:id/ws`, `GET /sessions/:id/events`, `POST /sessions/:id/prompt`, `DELETE /sessions/:id`, `GET /health`), and the architecture (one paragraph per component). Include a Mermaid diagram of the flow.
  **Must NOT do:** Do NOT make this test part of the default `cargo test` run — it needs a real LLM and opencode installed. Do NOT hardcode a specific model — use opencode's default. Do NOT assert specific response content beyond "contains Python code-ish text."
  **Parallelization:** Wave 3 | Blocked by: 10 | Blocks: nothing
  **References:**
  - Test mirrors the walking skeleton (`tests/walking_skeleton.rs`) but with `agent: "opencode"` and longer timeout
  - Use `tokio::time::timeout(Duration::from_secs(60), collect_events())` to bound the test
  - The README should reference the agent-client-protocol SDK: `https://github.com/agentclientprotocol/rust-sdk`
  - Mermaid flow: `Client → POST /sessions → Server → WS connect → Client sends Prompt → Queue → Processor → AcpAgent → OpenCode → SSE events → Server → WS broadcast → Client`
  - API route summary: all routes defined in todos 4, 5, 6, 10
  **Acceptance criteria:**
  - `cargo test` (without `--ignored`) passes — all tests green
  - `cargo test --test real_agent_e2e -- --ignored` either runs (if opencode installed) or skips with a clear message
  - If opencode IS installed: the ignored test creates a session, sends "Write a function that adds two numbers in Python", and receives at least one `text` event with content containing "def" or "add", and exactly one `step_finish`
  - The test checks preconditions before running: (1) `opencode` binary exists via `which opencode`, (2) at least one provider env var is set (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, or `OPENCODE_*`). If either check fails, the test prints a clear skip reason and returns.
  - `README.md` exists and documents all routes, test commands, and architecture
  - `cargo test --test walking_skeleton` still passes
  - The project builds with `cargo build --release` and runs as a standalone binary
  **QA scenarios:**
  - Happy (no opencode): `cargo test 2>&1 | tee .omo/evidence/task-11a-rust-acp-gateway.txt`
  - Happy (with opencode): `cargo test --test real_agent_e2e -- --ignored 2>&1 | tee .omo/evidence/task-11b-rust-acp-gateway.txt`
  - Manual: `cargo run` then open a WS connection to `ws://localhost:8778/sessions/test/ws` using `websocat` or a browser console, send a prompt, observe events
  - Evidence: `.omo/evidence/task-11{a,b}-rust-acp-gateway.txt`
  **Commit:** Y | `test(e2e): add real OpenCode agent E2E test and project README`

## Final verification wave
> Runs in parallel after ALL todos. ALL must APPROVE. Surface results and wait for the user's explicit okay before declaring complete.

- [x] F1. Plan compliance audit
  Verify every todo's acceptance criteria is met. Run `cargo test` (all non-ignored tests). Check every evidence file exists. Command: `cargo test 2>&1 && ls .omo/evidence/task-*-rust-acp-gateway.*`

- [x] F2. Code quality review
  Run `cargo clippy -- -D warnings` — zero warnings allowed. Run `cargo fmt --check` — zero formatting diffs. Verify no `unwrap()` in non-test code (use `?` or `.context()`).

- [x] F3. Real manual QA
  If opencode is installed: `cargo run`, then use `websocat ws://localhost:8778/sessions/test/ws` to send `{"type":"prompt","messages":[{"role":"user","content":"Hello"}]}` and verify events arrive. If not installed: verify the server starts and health check works.

- [x] F4. Scope fidelity
  Verify NO scope-creep: no auth, no persistence, no HTTP/SSE agent transport, no snapshot, no reconnection/ACK, no Modal. Grep for any of these patterns and confirm they don't exist: `auth`, `database`, `sqlite`, `persist`, `snapshot`, `modal`.

## Commit strategy

- One commit per todo (11 commits total)
- Conventional commits: `feat(scope): summary` for implementation, `test(scope): summary` for tests
- Each commit includes the implementation AND its tests together (never separate)
- Wave 1 commits build the walking skeleton linearly (todos 1→5)
- Wave 2 commits can be done in any order (6, 7, 8 are independent)
- Wave 3 commits build on each other (9→10→11)
- No merge commits — squash or rebase to keep history clean
- Tag the final commit as `v0.1.0-walking-skeleton`

## Success criteria

1. **The walking skeleton test passes** (`cargo test --test walking_skeleton`) — this proves the entire pipeline works end-to-end
2. **All non-ignored tests pass** (`cargo test`) — zero failures
3. **Real agent test passes when opencode is installed** (`cargo test --test real_agent_e2e -- --ignored`) — proves real ACP integration works
4. **Zero clippy warnings** (`cargo clippy -- -D warnings`)
5. **Clean build from scratch** (`cargo build && cargo test` in one command on a fresh clone)
6. **README documents everything** — a new developer can understand the architecture and run the server in under 5 minutes
