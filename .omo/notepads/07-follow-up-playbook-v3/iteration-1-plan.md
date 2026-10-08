# Iteration 1 — Session Durable Objects

## Task Breakdown

### Sub-task 1.1: Add DO binding to wrangler.jsonc
- Add `durable_objects` section with `SESSION_DO` binding
- Add `migrations` section with `v1` migration using `new_sqlite_classes`
- Run `wrangler types` to generate env.SESSION_DO type

### Sub-task 1.2a: Implement DO skeleton (src/do/session-do.ts)
- Create SessionDO class extending DurableObject
- Implement constructor with ctx.storage.sql initialization
- Implement fetch() handler with routing for WebSocket upgrade vs HTTP
- Create internal SQLite schema for messages table
- Implement basic CRUD on messages via HTTP fetch

### Sub-task 1.2b: Add WebSocket lifecycle
- Implement webSocketMessage handler
- Parse incoming messages, persist to storage
- Broadcast to connected clients
- Implement webSocketClose handler
- Cleanup disconnected clients
- Connection tracking with tag-based routing

### Sub-task 1.2c: Hibernation integration
- Implement ctx.setWebSocketAutoResponse for keepalive
- Add storage limits per DO instance
- Implement alarm() for idle timeout/cleanup
- Test message persistence across hibernation

### Sub-task 1.3: Wire routing layer
- Add GET /api/sessions/:id/ws route
- Resolve context (auth middleware conflict handling)
- Route to DO via ${organizationId}:${sessionId}
- Handle cross-org protection

### Sub-task 1.4: Document DO routing key
- Add comment in session-repo.ts about DO ID format
- Document: ${organizationId}:${sessionId}

### Sub-task 1.5: Tests
- Create test/session-do.test.ts (4-5 DO unit tests)
- Create test/routes-do.test.ts (3-4 routing tests)
- Create test/session-do-integration.test.ts (2-3 integration tests)
- Ensure all 38 existing tests still pass

## Key Decisions
- DO ID format: `${organizationId}:${sessionId}`
- One DO instance per session
- DO SQLite is separate from D1
- Hibernation tags must be reversible
- Transport abstraction: use postMessage internally

## Watch-outs
- Auth middleware conflict: WS upgrade returns 101, not JSON
- DO IDs are forever — can't change format later
- Hibernation does NOT reliably fire in wrangler dev
- DO is not for cross-session queries (use D1/session_index)

## References
- docs/references/01-session-durable-object.md
- docs/references/05-prompt-event-flow.md
