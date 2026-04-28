# Decisions — Iteration 1.2a: SessionDO Skeleton

- **`implements DurableObject` over `extends DurableObject<Env>`** — The `@cloudflare/workers-types` generated file declares `DurableObject` as an interface, not an abstract class. Using `implements` avoids TypeScript error TS2689. The `ctx` and `env` are stored as class properties manually.
- **Exported `Env` type in `src/env.ts`** — Created separate from the inline `Bindings` type in `src/index.ts` so the DO class can import it without circular dependencies.
- **No JSDoc on class** — The code is self-documenting. The reference doc at `docs/references/01-session-durable-object.md` already describes the architecture.
- **Minimal skeleton** — Only messages table and basic CRUD. Participants, events, sandbox tables and lifecycle handlers (webSocketMessage, webSocketClose, alarm) deferred to 1.2b and 1.2c.
- **Connection tracking uses `Map<WebSocket, ClientInfo>`** — In-memory Map for active connections. References `ws_client_mapping` SQLite table for hibernation recovery, but the active map is the source of truth for broadcasting.
- **`broadcast` excludes sender** — Broadcast helper takes optional `exclude: WebSocket[]` so the sender doesn't receive echoes. The `prompt` handler sends confirmation directly via `this.send(ws, ...)` then broadcasts to everyone else.
- **`prompt_queued` includes content in broadcast** — Other connected clients receive `{ content, author_id }` in the broadcast so they can display the message immediately without a separate fetch. The sender only gets `{ messageId, position }` since they already know what they sent.
- **`webSocketClose` drops unauthenticated silently** — If the socket never sent `subscribe` (no `userId`), close handler deletes the mapping but does NOT broadcast `presence_leave` (since there was no `presence_join`).
