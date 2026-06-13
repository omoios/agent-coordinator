# Research: Agent Client Protocol (ACP) — adopt literally or stay inspired?

## Context

We are **agent-coordinator**, a hosted coding-agent control plane (Cloudflare Workers Durable Object + Node.js dual runtime). We have a hexagonal `CodingAgent` port:

```ts
interface CodingAgent {
  readonly name: string;                         // "opencode" | "claude-code" | … never a default
  startSession(handle): Promise<{ agentSessionId: string }>;
  prompt(input: { content: string; model: string | null; messageId: string }): AsyncIterable<AgentEvent>;
  stop(reason: string): Promise<void>;
  status(): Promise<{ healthy: boolean; detail?: string }>;
}
```

AgentEvent kinds today: `token | reasoning | tool_call | tool_result | step_finish | execution_complete`. The controller runs any agent from one core with different compositions: (a) a Workers DO (deployed; no `node:fs`, no `child_process`, no `process.fork`) and (b) a local Node process (dev, running OpenCode locally). Streaming reaches the browser over **our own WebSocket**, not ACP's transport. Next build step: a fake coding agent behind a LocalProvider, proving the whole stream end-to-end before swapping in a real agent.

The standing ADR-0003 says **"shaped by ACP"** — our own interface borrowing vocabulary, not adopting it literally. This research is the checkpoint to confirm that decision or reverse it. The tension:

- **Literal ACP** — any ACP-speaking agent (OpenCode, Gemini CLI, Claude Code, Codex CLI, Goose, Qwen Code, …) plugs in without an adapter. But we must implement ACP's client-side protocol in both runtimes, bridge ACP's transport to our own WebSocket, and carry the full protocol surface even for a fake/test agent.
- **ACP-inspired** — we keep our lean `CodingAgent` interface and write N adapters for N agents. Simpler implementation, but every new agent needs an adapter. We miss "free" pluggability.

---

## Questions

### Lens 1 — Protocol fundamentals & transport

Whether `CodingAgent` literally IS an ACP client or just inspired by ACP shapes every downstream interface: the transport stack, session contract, streaming, capability negotiation, and the deployment boundary between Workers DO and local Node. This lens asks: what is ACP on the wire, what does it require of both sides, and can it run unchanged in both our target runtimes?

1. **Spec ownership and stability.** Who owns ACP? What is its stability commitment? Latest version? Does it have a changelog, deprecation policy, migration guides? Has there been a breaking change in the last six months? Is it an Anthropic draft (like early MCP), a ratified standard, or a de-facto multi-vendor convention? Version numbering scheme and backward-compatibility guarantees.

2. **Wire format.** What is the exact on-the-wire shape — JSON-RPC 2.0 over some framing delimiter? SSE streams? Bidirectional or request-response only? Identify every JSON-RPC method an ACP-compliant client must implement, grouped by mandatory vs optional. Specifically: `session/new`, `session/load`, `session/prompt`, `session/cancel`, `session/update`, `session/set_config_option`, `session/request_permission`, `terminal/*`, `initialize`, `authenticate`. For each: method signature, notification vs request, which side sends it.

3. **Required vs optional transports.** What transports does ACP define, which are REQUIRED and which OPTIONAL? Specifically: (a) newline-delimited JSON-RPC over stdio — is this mandatory? (b) Streamable HTTP — what is its status (draft / accepted / shipped)? Does it mandate HTTP/2? (c) WebSocket transport — does it exist as a first-class transport or only inside the Streamable HTTP draft? Provide URLs to each transport spec section.

4. **Initialize handshake.** Exact request/response shape for `initialize` / `initialized`. What parties, what data (protocol version, capabilities, SDK version, server metadata), what sequencing? Gap analysis against our `status()` and `startSession()` — which fields are missing?

5. **Session lifecycle.** Full session method sequence: `session/new`, `session/prompt`, `session/cancel`, `session/update`, `session/load`, `session/set_config_option`. At-most-once vs at-least-once guarantees. Session expiry / timeout behavior — who owns timeout, how is it signalled, can session be resumed after reconnect?

6. **Capability negotiation.** What capabilities are standard? What is the extension mechanism for custom capabilities? How does the client discover server capabilities at initialize time or session creation time? Does the `session/new` response include a `capabilities` or `agentCapabilities` block where we can declare supported methods? If capabilities are closed or Anthropic-curated, we fork by diverging — that argues for inspired-only.

7. **Authentication / authorization / identity.** Does ACP define auth at the protocol level (bearer token, JWT exchange at initialize time) or is identity explicitly out of scope (a transport concern)? Our `startSession(handle)` carries user identity + permissions — if ACP has a slot for identity, we piggyback; if not, we keep it in our adapter layer.

8. **Remote-client support.** ACP's primary transport is stdio (same-machine subprocess). Can ACP work when client and agent are on different machines? Does Streamable HTTP explicitly support the remote-client scenario, or is it designed as an alternative to stdio on the same machine? Are there production deployments where client and agent are networked (Qwen Code, Goose)? For our architecture (DO connecting to container/VM over a network tunnel): what changes — TLS, authentication, session affinity, connection identity across container restarts, tunnel teardown handling?

---

### Lens 2 — Streaming / event model vs our AgentEvent

Our `AgentEvent` kinds (`token | reasoning | tool_call | tool_result | step_finish | execution_complete`) must align with ACP's streaming update model. This lens asks whether the mapping is 1:1, requires a thin adapter, or forces widening our event model.

9. **Exhaustive ACP update type inventory.** List every ACP streaming update / notification type with its JSON schema. For each: is it mandatory (agent MUST emit) or optional (MAY emit)? Which of our `AgentEvent` slots does it map to? Which ACP types have no slot in our model (gaps we must drop or widen for)?

10. **Per-message vs per-session framing.** Does an ACP stream represent a single message exchange or multiplex multiple turns? How does ACP signal "this response is done" vs "the entire session is idle"? Maps to our `step_finish` vs `execution_complete` distinction. If ACP lacks this granularity, we invent it in the adapter.

11. **Token / reasoning granularity.** Are ACP message-chunk events incremental text deltas, word-delimited, or full response segments? Is reasoning a discrete event type with its own content field and streaming, or embedded inline in message chunks as opaque blocks? If reasoning is opaque, we lose progressive streaming.

12. **Tool call and tool result flow.** Does ACP emit a single atomic `tool_use` event once the full call (name + arguments) is decided, or streamed incremental parts (name first, then arguments progressively)? Our `tool_call` assumes full call available at once. How does the agent receive the result and continue generating — `tool_result` event back into the **same** stream, or an entirely new stream for subsequent output? Our controller expects same-stream continuation.

13. **Error and terminal events.** Error event schema — can a stream recover after an error, or is it always terminal? Is there a distinct `cancelled` / `interrupted` terminal event (not an error)? Does success-done carry final metadata (tokens used, cost, duration)? Our model treats errors as throw, not stream events — if ACP emits errors as stream events, our adapter must translate and our controller may need to handle non-terminal errors.

14. **Parallel tool call ordering and sequencing.** For parallel tool calls, are ACP events strictly ordered or can reasoning / `tool_use` interleave? Is there a sequence counter or correlation ID per event? Our controller processes events in arrival order — interleaved events without correlation IDs would break.

15. **Backpressure and flow control.** Does ACP define any mechanism for the client to signal "slow down", "skip next tool result", or "pause generation" (non-terminal)? Our `stop(reason)` is terminal kill. If ACP has non-terminal flow-control, the adapter must either ignore it (safe for MVP) or widen the port.

16. **Idle detection vs explicit events.** Does ACP define periodic heartbeat or status events to signal "still working" during long thinking periods? Our `prompt()` iterator simply blocks; the listener must filter heartbeat events while still resetting a timeout.

17. **Non-text / multimodal content.** Can ACP message-chunk events carry multimodal content (images, audio, structured data)? Our `token` event is a simple string — multimodal payloads would require widening or splitting.

18. **Client-side streaming API.** In `@agentclientprotocol/sdk`, how does `ClientSideConnection` expose streaming responses? Does it use `AsyncIterable<UpdateEvent>`, `ReadableStream`, or a callback/subscribe pattern? How does cancellation work — `session/cancel` JSON-RPC notification, `AbortSignal`, or a `.cancel()` method? What dependencies does it pull in — will it build under `wrangler` (Workers esbuild), or does it import Node-specific modules (`stream`, `events`, `child_process`)?

---

### Lens 3 — Ecosystem, SDKs & conformance

"Any ACP agent plugs in" is the headline benefit. This lens validates whether the ecosystem is real enough to justify literal adoption.

19. **ACP-speaking agents — which have a production-usable endpoint today?** For each agent below, determine: (a) is ACP support built-in (native flag/subcommand) or a third-party adapter? (b) What ACP version/revision? (c) What transport (stdio only, or also Streamable HTTP / WebSocket)? (d) Do they stream incrementally (token-by-token) or deliver complete responses? (e) Which ACP methods do they implement vs stub out?

    Agents to check: OpenCode, Claude Code, Gemini CLI, Codex CLI, Cline, Continue.dev, Zed, Copilot Coding Agent, SWE-agent, Goose, Qwen Code, any others found.

20. **Official TypeScript SDK — full audit.** Is there an `@anthropic/agent-client-protocol` or `@agentclientprotocol/sdk` npm package? License (MIT/Apache vs custom vs missing — can we bundle in a Workers repo without legal friction?). Does the SDK include both CLIENT and SERVER primitives (we need client to drive agents, not server to expose one). What is the `ClientSideConnection` API surface — can we instantiate it with a custom transport that speaks HTTP to our sandbox's tunnel URL, or does it assume local stdio? Does the SDK build under `wrangler` (Workers esbuild / Node compat)? List any Node-specific imports (`stream`, `events`, `child_process`, `net`, `fs`) that would break in Workers.

21. **Drive-loop shape.** What does the canonical TypeScript client example look like? Is the programming model a single POST → stream response (like OpenAI chat completions), a stateful WebSocket with JSON-RPC framing, or something else? Does the protocol require the client to maintain session state that the server also tracks (message ordering, turn-taking), or can we wrap it in our own session abstraction?

22. **Conformance test suite.** Is there an executable test suite (e.g., `@anthropic/acp-conformance`) we can run to validate an ACP implementation? A spec document is not a conformance test. Have any ACP-speaking agents passed such a suite, or is the ecosystem "write until it works with Claude Code"? What happens when two implementations disagree on error handling, backpressure, or event ordering — is there a reference implementation?

23. **OpenCode ACP implementation — specifics from source.** Does `opencode` ship a `--acp-server` flag, an `acp` subcommand, or a `--transport acp` mode? Read its `src/acp/` source: what ACP methods does it implement vs stub? Does it stream `session/update` incrementally (token-by-token) or deliver complete responses? Does it require `session/load`, `authenticate`, `terminal/*`? What breaks first if we implement only `initialize` + `session/new` + `session/prompt` + `session/update` + `session/cancel`?

24. **Existing programmatic integrations — server-side controller patterns.** Has anyone built what we are building — a server-side service that starts ACP agent sessions, streams to a frontend over a non-ACP transport, and manages lifecycle? Look at Cline, Continue, WindSurf, Codex CLI, Goose, Qwen Code — do any expose an ACP client endpoint that another service could call? What architecture patterns do they share (session-per-agent, single agent with multiple sessions, daemon lifespan)?

25. **Maturity signals.** Look at the ACP repo on GitHub. How many open issues/PRs? How many tagged releases? Is there a changelog, migration guide, or deprecation policy? Who maintains it — an Anthropic team, a community WG, or a single contributor? How responsive are maintainers to issues?

---

### Lens 4 — Decision criteria

These questions frame the **adopt vs inspired** choice. Each should yield an answer that directly tips the balance.

26. **DO compatibility — the single decisive constraint.** Does `@agentclientprotocol/sdk` bundle under `wrangler` (Workers esbuild)? If it pulls Node-only dependencies, literal ACP requires either (a) forking the SDK, (b) using a transpiled subset, or (c) writing our own minimal ACP client — all of which change the cost equation significantly. Test this: attempt an actual wrangler build with the SDK imported.

27. **Testing — can we fake the transport?** Does the SDK have an in-process transport or test utilities that let us inject scripted ACP responses without a real stdio process or network socket? Our `FakeCodingAgent` is central to our testing strategy (315 tests, zero infra). If literal ACP requires a running subprocess or HTTP server for testing, we lose the in-memory walking skeleton. Is there a `FakeTransport` / `InMemoryTransport` in the SDK?

28. **Minimal ACP subset — what is the smallest surface that an agent actually connects with?** If we implement only `initialize` + `session/new` + `session/prompt` + `session/update` (streaming) + `session/cancel`, can any real ACP-speaking agent connect and work? Or do agents **require** `session/load`, `authenticate`, `session/set_config_option`, `session/request_permission`, `terminal/*`? Does the `session/new` response `capabilities` block let us declare our subset so a well-behaved agent adapts? **Test**: what breaks when OpenCode ACP mode connects to a server with this minimal subset?

29. **Agent ecosystem reality.** If only 1–2 agents speak ACP well enough to stream a real session (vs deliver complete responses), the pluggability benefit is imaginary for now. How many agents are production-ready with incremental streaming ACP support that works from a remote client (not just local stdio)? Provide names and evidence.

30. **Streaming fidelity cost.** Does our current `OpenCodeAgent` (SSE parsing + delta throttling + part coalescing, ~700 LOC) provide streaming quality (token-by-token, order guarantee, abort semantics) that ACP's transport cannot match? Would adopting ACP's stream degrade UX, or would an adapter sitting between ACP and our WebSocket restore full fidelity?

31. **What ACP patterns to borrow if we stay inspired.** For each pattern, state: (a) adoption cost, (b) what it unlocks, (c) whether it blocks anything if skipped now and added later.

    - Session-level capability advertisement in `startSession()` response
    - `configure()` method for session-level config options (model, mode, temperature, etc.) — currently `prompt()` takes `model` per-call
    - Structured error codes with `code`, `message`, `data` (matching JSON-RPC) — our `AgentEvent.error` has freeform `payload`
    - Permission/approval flow for tool calls (`session/request_permission`) — does the DO call tools automatically, or should the human approve sensitive operations?
    - Session identity as a top-level event field for reattachment — currently `agentSessionId` is used only by the adapter
    - Session-level config options negotiation

32. **What single criterion tips the balance?** Pick the single most decisive constraint:

    - **DO compatibility**: if SDK won't bundle under wrangler, decision is made — inspired it is.
    - **Streaming fidelity**: if ACP's transport loses delta-throttling, order-guarantee, or abort semantics we currently have, we pay a reliability tax for "free" pluggability.
    - **Agent ecosystem**: if only 1–2 agents speak ACP well enough for a remote client, pluggability benefit is not yet real.
    - **Testing cost**: if literal ACP requires network infra for unit tests, we lose the walking skeleton pattern.
    - **Something else** (propose and explain).

33. **Adoption cost estimates.** Fill this table:

    | Path | DO-side LOC | Sandbox-side LOC | New deps | Risk |
    |---|---|---|---|---|
    | **(A) Literal ACP via SDK**: embed `@agentclientprotocol/sdk` ClientSideConnection in DO, write Streamable HTTP/WS transport adapter | | | `@agentclientprotocol/sdk`, `zod` | Workers compat? SDK bumps? |
    | **(B) Literal ACP minimal client**: roll our own minimal ACP client (JSON-RPC over HTTP to sandbox's /acp), no SDK dependency | | | none | maintenance burden, spec drift |
    | **(C) ACP-inspired with adapter**: keep current `CodingAgent` interface, write `AcpCodingAgent` adapter that maps ACP → our events (for sandbox agents that expose /acp) | | | none | each agent needs an adapter |
    | **(D) ACP-inspired current path**: existing `OpenCodeAgent` adapter (HTTP SSE → our events, ~700 LOC), adapters per agent | ~0 (already written) | ~0 | none | adapter count grows linearly |

    Also estimate: time to first end-to-end stream with a fake agent; time to swap in a real agent (OpenCode in sandbox over literal ACP transport); maintenance burden on ACP spec bumps.

---

## Deliverable

Return a single markdown document with these five sections:

### (a) Recommendation

One sentence: **"literal ACP"** or **"ACP-inspired"**. Followed by a one-paragraph rationale citing the decisive findings — which question(s) tipped the balance and why.

### (b) Event mapping table — ACP update type to our AgentEvent kind

A two-column table mapping **every** ACP streaming update/notification type to the corresponding `AgentEvent` kind (`token | reasoning | tool_call | tool_result | step_finish | execution_complete | error`). Use `—` for unmapped ACP events we must drop. Use `⚠` for partial matches with an adapter comment. Also note the reverse: any ACP event that has no `AgentEvent` slot (events we would lose or need to widen `AgentEvent` to hold).

Columns: `ACP event type | AgentEvent kind | Adapter notes`

Example:

| ACP event type | AgentEvent kind | Adapter notes |
|---|---|---|
| `message_chunk` (incremental text delta) | `token` | Straightforward 1:1 |
| `reasoning_chunk` (incremental thinking block) | `reasoning` | 1:1 if reasoning is discrete event type; requires buffering if opaque block |
| `tool_use` (atomic, full arguments) | `tool_call` | 1:1 if atomic; requires buffering if streamed |
| *(any unmapped ACP type)* | — | No slot in our model; must be dropped or `AgentEvent` widened |

### (c) Minimal adoption path (if literal) OR pivot path (if inspired)

**If literal ACP:**
- Which methods to implement first (minimum viable subset that at least one real agent connects with)
- Which transport to use (stdio-proxy sidecar vs Streamable HTTP vs WebSocket) — specify DO side and sandbox side separately
- What changes in the DO vs the sandbox entrypoint
- Phased rollout plan (e.g., Phase 1: FakeAcpCodingAgent over in-process transport. Phase 2: sandbox entrypoint exposes `/acp` endpoint. Phase 3: swap DO to `ClientSideConnection`.)
- How testing changes (can we keep the in-memory walking skeleton, or must we spin network infra?)
- What we lose vs the current path (streaming fidelity? test speed? simplicity?)

**If ACP-inspired:**
- Which patterns from Q31 to adopt now and in what order
- What would need to change to pivot to literal ACP later (is it additive — just write an `AcpCodingAgent` adapter that maps ACP → our `AgentEvent`? Or does it require a rewrite?)
- Adapter surface estimate for the first real agent (OpenCode): how many lines vs the current `OpenCodeAgent` (~700 LOC)

### (d) Red flags / blockers

Explicitly list any findings that are **dealbreakers** for literal adoption:

- `@agentclientprotocol/sdk` won't bundle under `wrangler` (Node-only deps)
- ACP mandates stdio as REQUIRED and Streamable HTTP/WS is still draft / unshipped
- No in-process or fake transport exists in the SDK (testing requires a real socket or subprocess)
- Agents don't actually stream incrementally (deliver complete responses only)
- Fewer than 2 agents speak ACP well enough to connect from a remote client
- SDK license incompatible with our repo
- ACP version is pre-1.0 with frequent breaking changes and no deprecation policy
- *(any other dealbreaker found)*

For each blocker: state the finding, the evidence source (URL), and whether a workaround exists (fork SDK, write transport adapter, test infra changes, etc.).

### (e) Sources consulted

List every source actually read, with URL and the specific finding extracted from it. Distinguish **primary** (the spec repo, SDK source, agent repos) from **secondary** (articles, discussions). Add a confidence level per source:

- `[high]` — read the spec/source directly
- `[medium]` — derived from docs or secondary analysis
- `[low]` — inferred or from memory

Format:

| Source | URL | Key finding | Confidence |
|---|---|---|---|
| ACP spec — transports | `agentclientprotocol.com/protocol/transports` | … | high |
| OpenCode ACP source | `github.com/anomalyco/opencode` src/acp/ | … | high |

---

## Sources to consult

Verify each against the **live spec / source**. Do not trust memory — ACP is early and evolving.

| Source | URL | What to extract |
|---|---|---|
| ACP spec homepage & schema | `agentclientprotocol.com`, `agentclientprotocol.com/protocol/schema` | Full method list (mandatory vs optional), event types, JSON schemas |
| ACP transports | `agentclientprotocol.com/protocol/transports` | Required vs optional transports, Streamable HTTP/WS status |
| Streamable HTTP & WS RFD | `agentclientprotocol.com/rfds/streamable-http-websocket-transport` | Draft status, HTTP/2 requirement, WS support |
| ACP TypeScript SDK | `@agentclientprotocol/sdk` on npm; source at `github.com/agentclientprotocol/typescript-sdk`; docs at `agentclientprotocol-typescript-sdk.mintlify.app` | ClientSideConnection API, transport pluggability, Node deps, bundle output, license |
| ACP protocol repo | `github.com/agentclientprotocol/agent-client-protocol` | Issues, PRs, version history, breaking changes, changelog |
| OpenCode ACP impl | `opencode.ai/docs/acp`; `github.com/anomalyco/opencode` (src/acp/, src/agent/acp-agent.ts) | Native vs adapter, stream granularity, method set, transport |
| Gemini CLI ACP mode | `geminicli.com/docs/cli/acp-mode/`; `github.com/google-gemini/gemini-cli` (packages/cli/src/acp/) | Method support, streaming, cancellation |
| Claude Agent ACP adapter | `github.com/agentclientprotocol/claude-agent-acp` | ACP version, production status, streaming |
| Qwen Code ACP Streamable HTTP | `github.com/QwenLM/qwen-code/pull/4472` | Remote-client ACP pattern, production deployment |
| Goose ACP Streamable HTTP | `github.com/block/goose/pull/6741` | HTTP transport, production status |
| Codex CLI ACP | `github.com/openai/codex` (check acp/ or transport options) | ACP support, transport, method set |
| Cline ACP integration | `github.com/cline/cline` (search for acp/) | Programmatic ACP usage patterns |
| This repo: CodingAgent port | `src/lib/agent/coding-agent.ts` | Current interface, event types |
| This repo: OpenCodeAgent adapter | `src/lib/agent/opencode-agent.ts` | Existing SSE parsing, ~700 LOC, delta throttling, part coalescing |
| This repo: FakeCodingAgent | `src/lib/agent/` (search for Fake or Echo) | Test patterns, in-memory operation |
| This repo: ADR-0003 | `docs/decisions/adr/0003-own-interfaces-shaped-by-standards.md` | Current stance, rationale |
| This repo: walking skeleton test | `test/integration/walking-skeleton.test.ts` | In-memory testing pattern, zero-infra requirement |
| MCP spec (for comparison) | `spec.modelcontextprotocol.io` | Baseline for "protocol inspired vs exact"; ACP may borrow MCP's JSON-RPC layer |
