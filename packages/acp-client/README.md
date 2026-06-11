# @agent-coordinator/acp-client

Generic ACP (Agent Communication Protocol) client and minimal ACP v1 agent
router. Used by the control plane to talk to ACP-compatible coding agents
(OpenCode, Claude Code, Gemini CLI, etc.) and to serve as an ACP agent endpoint
for tool-calling frontends.

## Client

The `AcpClient` connects **to** an ACP agent over any transport (stdio,
WebSocket, or in-memory). Usage pattern:

```ts
import {
  AcpClient,
  createStdioTransport,
  createWebSocketTransport,
  createMemoryTransport,
} from "@agent-coordinator/acp-client";

// Stdio — spawn a subprocess (e.g. opencode)
const transport = createStdioTransport({ command: "opencode" });
const client = new AcpClient({ stream: transport.stream });

// Or WebSocket — connect to a remote agent
// const transport = createWebSocketTransport({ url: "ws://host:8778/acp" });

await client.initialize();
const session = await client.newSession({ turnId: "..." });
const result = await client.prompt(session.sessionId, { messages: [...] });
console.log(result.response.stopReason);
await session.close();
```

The client accepts a `HandlerCallbacks` object for agent-to-client requests
(permission prompts, file reads/writes, terminal creation). Without one, these
requests are denied or throw.

Transport builders:

| Factory | Use case |
|---|---|
| `createStdioTransport` | Spawns a child process, communicates over stdio via NDJSON |
| `createWebSocketTransport` | Connects to a remote ACP endpoint over WebSocket |
| `createMemoryTransport` | Paired in-memory streams for testing without a real agent |

## Router

`createAcpRouter` is a zero-dependency ACP v1 agent router that can serve as an
ACP agent — receive sessions, handle prompts, and send reverse requests back to
the client. It integrates with [`crossws`](https://github.com/unjs/crossws) via
`acpCrossWsHooks`/`acpCrossWsHandler` for WebSocket transport.

## Test

```sh
npm test            # vitest run
npm run test:watch  # vitest watch mode
```
