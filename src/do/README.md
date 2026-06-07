# src/do/ — Durable Object layer

Three files that define the entire DO layer. **`session-do.ts` is the most critical file in the system** (~130KB, one `SessionDO` per session). This is where every running agent session lives, breathes, and dies.

**Files:**
- `session-do.ts` — the main DO class. One instance per session. Owns a private SQLite DB, all WebSocket connections (N clients + 1 sandbox bridge), a FIFO message queue, the lifecycle FSM (pending→spawning→connecting→ready→running→stopped/failed/stale), and an alarm-driven watchdog. Hibernates when idle, zero cost, resumes instantly.
- `sandbox-event-contract.ts` — DO-side mirror of the Python bridge protocol. Exports the canonical sets (`DO_CRITICAL_EVENTS`, `DO_SPECIAL_HANDLED_EVENTS`, `DO_GENERIC_HANDLED_EVENTS`, `DO_COMMANDS_SENT`, `DO_COMMANDS_HANDLED_BUT_NOT_SENT`). Must stay in sync with `packages/sandbox-runtime/src ...` protocol.py; the parity test (`test/bridge-protocol-parity.test.ts`) asserts agreement.
- `org-events-do.ts` — one per org (`org:${organizationId}`). Hibernation-safe WebSocket hub that fans out platform events (run status changes, etc.) to live browser clients. Keeps a bounded in-memory buffer of 50 recent events so reconnecting clients catch up.

**Architecture:** DO IDs are formatted as `{organizationId}:{sessionId}` (parsed at `session-do.ts:2877`), which embeds the tenant boundary directly in the routing key. Hibernation model: Cloudflare Durable Objects can evict from memory while idle; WebSocket connections are preserved by the runtime and `ctx.acceptWebSocket` with auto-ping/pong keeps them alive without JS overhead. Each DO has a private SQLStorage-backed SQLite (`ctx.storage.sql`) holding `session`, `sandbox_state`, `messages`, `events`, `participants`, `artifacts`, etc. The message loop is strict FIFO: one message processes at a time, dispatched either to a real Modal sandbox (production) or an in-memory `DoAgentController` (test/controller mode). The alarm handler checks execution timeout, heartbeat staleness, connecting timeout, and inactivity reclamation.

**Key protocol concepts:**
- **Bridge handshake:** sandbox authenticates via `auth_token_hash`, a SHA-256 hash of the auth token generated during `/init`. Stored in the DO's SQLite; verified on each WebSocket message.
- **Critical events** (e.g. `execution_complete`, `error`, `snapshot_ready`, `push_complete`, `push_error`): the DO sends an `ack` back via WebSocket; the bridge re-sends until acked. Non-critical events (generic path, `default` case) are persisted+broadcast but not acked.
- **POST /init** (`action=init`): seeds the session row with config from the control plane. Idempotent (`INSERT OR REPLACE`). Stores `auth_token_hash`. Must be called before the sandbox can connect.
- **POST /start** (`action=start`): fire-and-forget spawn. Kicks off Modal sandbox creation and returns immediately (results arrive via WebSocket).
- **`__`-prefixed actions** (`__init`, `__trigger_alarm`, `__set_sandbox_status`, `__set_processing_time`, `__set_sandbox_state`, `__set_runtime_mode`, `__set_disruption`): strictly gated to local/dev by `isProductionBlockedDebugAction` — 404 in production.

## Section map (session-do.ts, ~3500 lines)

The class is large on purpose — this is a single-threaded actor, not a service. Co-location keeps state consistent without locks. Find what you need by section markers:

- `// ── Constants ──` — execution timeouts, heartbeat thresholds, role capability grants
- `// ── Types ──` — `ProcessingMessage`, `SandboxState` interfaces
- `// ── SessionDO ──` — class fields, constructor, schema init, `sqlExecutor`/`sessionState` lazy inits
- `// ── Schema ──` — `initSchema()`: creates all per-DO SQLite tables
- `// ── fetch() — HTTP entry ──` — routes to WebSocket upgrade or `handleHttpRequest`
- `// ── WebSocket upgrade ──` — `handleWebSocketUpgrade`: classify WS type (`client`, `sandbox`), tag, accept
- `// ── processSandboxEvent ──` — the big switch: routes every bridge event by type (heartbeat, token, tool_call, step_finish, etc.)
- `// ── alarm() — the watchdog ──` — inactivity, execution timeout, stale heartbeat, connecting timeout checks
- `// ── HTTP handlers ──` — all REST-like GET/POST routes (`/messages`, `/artifacts`, state, `__` debug actions)
- `// ── Lifecycle helpers ──` — `addSessionCost`, run-cost tracking
- `// ── Durable run record (T1) ──` — flush terminal run state + events to Postgres
- `// ── FIFO Message Queue ──` — `dispatchMessage`: dequeue next user prompt, send via WS/controller
- `// ── Spawn logic ──` — the spawn pipeline: resolve clone token, build env vars, select model gateway, create Modal sandbox, wire environment profile
- `// ── Controller-mode runtime ──` — `DoAgentController` path with in-memory fakes (test/dev only)
- `// ── Alarm helpers ──` — `scheduleAlarm`, `getProcessingMessage`
- `// ── Test / debug helpers ──` — `getSandboxStateJson`, `handleInit` (test-only `/init`)
- `// ── Additional Types ──` — file-scoped interfaces at the bottom of the file

## Related docs

- `docs/references/01-session-durable-object.md` — deep-dive reference with ASCII diagrams of the DO internals
- `docs/decisions/` — cutover status, ADRs (especially ADR-0001 hexagonal ports), decision log
- `AGENTS.md` — repo overview for agents
- `docs/design/` — architecture retrospective, LLM gateway design, sandbox/snapshot orchestration
- `test/bridge-protocol-parity.test.ts` — asserts DO contract matches Python bridge contract
