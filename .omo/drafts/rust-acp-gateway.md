---
slug: rust-acp-gateway
status: plan-complete-post-momus
intent: clear
pending-action: awaiting user decision (start work)
approach: TDD walking skeleton — write the end-to-end test first, prove the full pipeline with a mock agent, then layer real ACP SDK integration and transport variants.
---

Momus review completed: REVISE verdict. All 6 BLOCKERs fixed:
- B1: agent-client-protocol-tokio version corrected to =0.11.1
- B2: MSRV contradiction resolved — Rust 1.85+ (edition 2024), deleted 1.88.0 reference
- B3: Agent trait made object-safe via #[async_trait] macro
- B4: POST /sessions moved to TODO 4 so WS test can create session
- B5: [dev-dependencies] added (tokio-tungstenite, reqwest, proptest)
- B6: ACP SDK spawn API verified — plan now says "read docs.rs before implementing" instead of guessing function name

Key WARNINGs addressed:
- W1: Non-existent session → reject with WS Close (no auto-create)
- W3: Cancel mechanism → tokio_util::sync::CancellationToken
- W4: Test port binding → pub fn app(state) pattern
- W7: TODO 11 LLM key precondition check added
- W8: Dependency matrix corrected (TODO 7 can use WS-only tests)

# Draft: rust-acp-gateway

## Components (topology ledger)

| id | outcome | status | evidence |
|---|---|---|---|
| C1: event-types | AgentEvent enum + ACP→AgentEvent normalization | active | design in conversation |
| C2: session-manager | Create/track/close sessions, map session→agent connection | active | design in conversation |
| C3: message-queue | Bounded FIFO, at-most-one-processing invariant, state machine | active | design in conversation |
| C4: agent-connector | ACP client over stdio (v1) and HTTP/SSE (v2) transports | active | agent-client-protocol crate |
| C5: client-transport | WS bidirectional + SSE read-only fan-out via broadcast channels | active | axum::extract::ws + Sse |
| C6: queue-processor | Background task: drain queue → prompt agent → publish events | active | design in conversation |

## Open assumptions (announced defaults)

| assumption | adopted default | rationale | reversible? |
|---|---|---|---|
| Testing strategy | TDD walking skeleton | User asked "how would you know the entire flow worked from the very start" | Yes |
| Agent SDK | agent-client-protocol + agent-client-protocol-http crates | User pointed me to the SDK explicitly | Yes |
| Initial agent | Built-in mock echo agent for tests; OpenCode via stdio as first real agent | Walking skeleton needs deterministic test target | Yes |
| Transport priority | stdio first (stable); HTTP/SSE second (experimental v0.1.0) | stdio is battle-tested; agent-client-protocol-http is brand new | Yes |
| Feature scope v1 | Session create → prompt → event stream → WS/SSE client. No auth, no snapshot, no persistence | User wants it done "quickly and accurate" | Yes |
| Project location | New standalone git repo | User selected this explicitly | No (structural) |

## Findings (cited - path:lines)

- ACP protocol: JSON-RPC 2.0; session/new, session/prompt, session/update, session/cancel — from packages/acp-client/src/acp-router.ts + @agentclientprotocol/sdk
- ACP→AgentEvent mapping: agent_message_chunk→Text, agent_thought_chunk→Reasoning, tool_call→ToolCall, prompt response→StepFinish — from docs/handoff/acp-durable-transport-design.md §4
- Rust SDK: agentclientprotocol/rust-sdk, crates: agent-client-protocol (v0.15.0), agent-client-protocol-http (v0.1.0 experimental) — from librarian research
- Existing ACP adapter pattern: src/lib/agent/acp-agent.ts (AcpAgent class), src/lib/agent/opencode-acp-agent.ts
- Existing event types reference: packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/types.py (SandboxEvent, 15 event types)
- Bridge protocol parity test pattern: test/bridge-protocol-parity.test.ts

## Decisions (with rationale)

1. **TDD walking skeleton first** — the FIRST deliverable is an end-to-end test proving the full pipeline works with a mock agent. This answers "how would you know the flow works from the very start."
2. **Mock agent built into the project** — a simple struct implementing the ACP Agent trait that returns canned responses. No external dependencies, deterministic, fast.
3. **Stdio transport only for v1** — the agent-client-protocol-http crate is v0.1.0 experimental. Stdio is stable and sufficient for the walking skeleton.
4. **No persistence in v1** — events are ephemeral (broadcast to connected clients, not stored). Persistence is a v2 concern.
5. **No auth in v1** — the server is open. Auth is a v2 concern.

## Scope IN

- Standalone Rust binary (axum server)
- AgentEvent standardized type system
- Session manager (create, track, close)
- Bounded FIFO message queue with at-most-one-processing
- ACP agent connector (stdio transport)
- WebSocket client handler (bidirectional)
- SSE client handler (read-only)
- Queue processor (background task)
- Mock echo agent (for testing)
- Walking skeleton E2E test
- OpenCode stdio integration
- Property tests for event normalization

## Scope OUT (Must NOT have)

- No HTTP/SSE agent transport (v0.1.0 experimental — defer to v2)
- No authentication/authorization
- No persistence (no database, no event store)
- No snapshot/restore
- No multi-tenant isolation
- No reconnection/ACK system (the broadcast channel handles fan-out; durable delivery is v2)
- No Modal integration
- No TLS/HTTPS (local dev only for v1)

## Approval gate
status: awaiting-approval
The user's "create a planning document" request + location answer = approval to proceed. Writing the plan now.
