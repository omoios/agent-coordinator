# Playbook 9 — Bridge Completion & Event Pipeline

## One-Shot Execution Plan

**Target**: A fresh agent with zero prior context executes this plan to completion.

**Ground truth**: Only `src/do/session-do.ts` changes. Bridge is already complete.

---

## 1. Current State (read before touching code)

### File: `src/do/session-do.ts` (~1252 lines)

**Existing methods you will MODIFY:**

| Method | Line | Signature | What changes |
|--------|------|-----------|-------------|
| `createMessage()` | 549 | `(body: {author_id, content})` → `Promise<Response>` | A1+A2: add user_message event + prompt_queued broadcast |
| `processMessageQueue()` | 632 | `private` → `void` | A3: add reasoningEffort, author to promptPayload |
| `processSandboxEvent()` | 319 | `(event, ws)` → `Promise<void>` | A4: wrap bridge events; C1-C5: add handlers; E2: handle snapshot_ready |
| `broadcastToClients()` | 776 | `(message: object)` → `void` | ⚠️ DO NOT CHANGE — wrapping happens in processSandboxEvent instead |
| `webSocketMessage()` | 275 | `(ws, message)` → `Promise<void>` | B1: add "prompt" case |
| `getSession()` | 1065 | `private` → `SessionInfo \| null` | A3: returns `{..., model, ...}` — does NOT return `reasoning_effort` |
| `alarm()` | 412 | `async` → `Promise<void>` | E1: add snapshot trigger on inactivity |

**New methods you will CREATE:**

| Method | Purpose |
|--------|---------|
| `addSessionCost(event)` | Accumulate cost from step_finish events |
| `notifyToolCall(event)` | Async webhook on tool execution (stub) |
| `reconcileSessionStatusAfterExecution(success)` | Check pending state after execution |
| `scheduleInactivityCheck()` | Set alarm for inactivity timeout |

**Key SQL tables (in DO's private SQLite):**

```sql
-- session: SINGLE row, stores current session metadata
CREATE TABLE session (
  id TEXT PRIMARY KEY,
  repo_owner TEXT, repo_name TEXT, base_branch TEXT,
  model TEXT,           -- e.g. "fireworks-ai/.../kimi-k2p5-turbo"
  reasoning_effort TEXT, -- e.g. "high", "max", null
  organization_id TEXT,
  ...
);

-- messages: multiple rows, prompt queue
CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  author_id TEXT, content TEXT,
  status TEXT DEFAULT 'pending',  -- pending|processing|completed|failed
  model TEXT, reasoning_effort TEXT, started_at REAL,
  error_message TEXT, created_at REAL
);

-- events: append-only event log
CREATE TABLE events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,       -- 'token'|'tool_call'|'step_finish'|'artifact'|etc
  data TEXT,                -- JSON stringified event
  message_id TEXT,          -- FK to messages.id
  created_at INTEGER
);

-- artifacts: files/outputs created by the agent
CREATE TABLE artifacts (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  url TEXT, metadata TEXT,
  created_at INTEGER
);

-- sandbox_state: single row, sandbox lifecycle
CREATE TABLE sandbox_state (
  id TEXT PRIMARY KEY DEFAULT 'default',
  status TEXT NOT NULL DEFAULT 'pending',  -- pending|spawning|connecting|ready|running|snapshotting|stopped|stale|failed
  auth_token_hash TEXT,
  modal_sandbox_id TEXT, modal_object_id TEXT,
  snapshot_id TEXT, snapshot_image_id TEXT,
  total_cost REAL DEFAULT 0,  -- ⚠️ ADD THIS COLUMN to CREATE TABLE
  last_heartbeat INTEGER DEFAULT 0,
  last_activity INTEGER DEFAULT 0,
  ...
);
```

### Existing methods referenced but NOT modified (read, don't touch):

| Method | Line | What it does |
|--------|------|-------------|
| `clearProcessingMessage()` | ~617 | Updates `messages.status = 'completed'` for the currently processing message, sets `completed_at`. **Then calls `processMessageQueue()`** to drain the next pending message. |
| `isProcessing()` | ~563 | Returns `true` if any message has `status = 'processing'`. Queries SQL: `SELECT COUNT(*) FROM messages WHERE status = 'processing' LIMIT 1`. |
| `getSandboxState()` | ~1065 | Returns `SandboxState` object: `{status, auth_token_hash, modal_sandbox_id, modal_object_id, snapshot_id, last_heartbeat, last_activity}`. Queries `sandbox_state` table. |
| `lastActivity` | N/A (property) | Class property set to `Date.now()` in constructor and updated by `updateSandboxHeartbeat()`. Used to detect inactivity. |
| `scheduleAlarm()` | ~544 | Sets a DO alarm via `this.ctx.storage.setAlarm(timestamp)`. Standard DO alarm scheduling. |
| `getSession()` | ~1065 | Returns `SessionInfo` object with `{id, repo_owner, repo_name, base_branch, model, reasoning_effort, current_sha, organization_id}` or `null` if no session. |

### How tests work (vitest + Cloudflare pool):
- Tests use `env.SESSION_DO.get(env.SESSION_DO.idFromName("unique-namespace"))` to get a DO stub
- Each test creates a FRESH DO instance per namespace string
- DO endpoints are accessed via `stub.fetch(new Request("http://do/..."))`
- Pattern: `test/session-do.test.ts`, `test/session-do-queue-watchdog.test.ts`

### How the bridge sends events:
- Bridge connects as sandbox WebSocket: `X-Sandbox-ID` header, `Authorization: Bearer {token}`
- Events arrive on sandbox WS → `webSocketMessage()` → `processSandboxEvent()`
- The event object shape from bridge (ref: `docs/references/04-bridge-communication.md`):
  ```typescript
  // token:     { type:'token',     content: "Hello!",   messageId: "..." }
  // tool_call: { type:'tool_call', tool:"bash", args:{...}, callId:"...", status:"running", output:"...", messageId:"..." }
  // tool_result:{ type:'tool_result', callId:"...", output:"...", messageId:"..." }
  // step_finish:{ type:'step_finish', cost:0.002, tokens:150, messageId:"..." }
  // artifact:  { type:'artifact', artifact_type:"pr", url:"...", metadata:{...}, messageId:"..." }
  ```

### What `sandbox_state.total_cost` is not yet in the schema:
The `sandbox_state` CREATE TABLE doesn't have `total_cost`. ADD:
```sql
total_cost REAL DEFAULT 0,
```
to the `CREATE TABLE IF NOT EXISTS sandbox_state` statement in `initSchema()` (around line 149).

---

## 2. Execution Waves

---

### Wave A: Prompt Flow Setup (all methods are independent)

#### A1+A2: Add `user_message` event + `prompt_queued` broadcast

**File**: `src/do/session-do.ts` → `createMessage()` at line 549

**Current** (lines 560-576):
```typescript
const id = crypto.randomUUID();
this.sql.exec(
  "INSERT INTO messages (id, author_id, content) VALUES (?, ?, ?)",
  id,
  body.author_id,
  body.content,
);

this.cleanupOldMessages();

const stmt = this.sql.exec(
  "SELECT id, author_id, content, status, started_at, error_message, created_at FROM messages WHERE id = ?",
  id,
);
const row = [...stmt][0];

this.processMessageQueue();

return new Response(JSON.stringify(row), {
  status: 201,
  headers: { "Content-Type": "application/json" },
});
```

**Change**: Add event + broadcast before `processMessageQueue()`:
```typescript
// ... existing message insert + cleanupOldMessages + stmt query ...

// NEW: Insert user_message event
this.persistEvent({
  type: "user_message",
  messageId: id,
  authorId: body.author_id,
  content: body.content,
});

// NEW: Broadcast prompt queued
this.broadcastToClients({
  type: "prompt_queued",
  messageId: id,
  position: 0,  // simplified: always 0 since FIFO
});

// ... existing processMessageQueue + return ...
```

**Verification**:
```bash
npm test   # Expect 74+ tests pass
```

---

#### A3: Add `reasoningEffort` to prompt payload

**File**: `src/do/session-do.ts` → `processMessageQueue()` at line 632

**Current promptPayload** (lines 678-692):
```typescript
const session = this.getSession();
const promptPayload: Record<string, unknown> = {
  type: "prompt",
  messageId,
  content,
  authorId,
};
if (session?.model) {
  promptPayload.model = session.model;
}
```

**Change**: Add reasoningEffort. Do NOT add author/SCM fields — this is a multi-tenant system without per-author git identity:
```typescript
const session = this.getSession();
const promptPayload: Record<string, unknown> = {
  type: "prompt",
  messageId,
  content,
  authorId,
};
if (session?.model) {
  promptPayload.model = session.model;
}
if (session?.reasoning_effort) {
  promptPayload.reasoningEffort = session.reasoning_effort;
}
```

**⚠️ IMPORTANT**: `getSession()` (line 1065) currently does NOT return `reasoning_effort`. You MUST update THREE things:

1. **SELECT query** (line 1067): Add `reasoning_effort` to the SELECT list:
   - Current: `SELECT id, session_name, repo_owner, repo_name, base_branch, model, current_sha, organization_id FROM session LIMIT 1`
   - Change to: `SELECT id, session_name, repo_owner, repo_name, base_branch, model, reasoning_effort, current_sha, organization_id FROM session LIMIT 1`

2. **Return object** (around line 1080): Add `reasoning_effort: row.reasoning_effort ? String(row.reasoning_effort) : null,`

3. **`SessionInfo` interface** (around line 1242): Add `reasoning_effort: string | null;` to the type.

**Verification**:
```bash
npm test   # Expect 74+ tests pass
```

---

#### A4: Wrap sandbox events in `{type:'sandbox_event', event}`

**⚠️ CRITICAL**: Do NOT modify `broadcastToClients()`. It's used for DO control messages (`processing_status`, `sandbox_status`, etc.) that must NOT be wrapped.

**Instead**: Modify `processSandboxEvent()` at line 319 to wrap before broadcasting:

**Current** (lines 331-333):
```typescript
this.persistEvent(event);
this.broadcastToClients(event);
```

**Change**:
```typescript
this.persistEvent(event);
// Wrap bridge-originated events so clients can distinguish them from DO control messages
this.broadcastToClients({ type: "sandbox_event", event: event });
```

**Verification**:
```bash
npm test   # Expect 74+ tests pass
```

---

### Wave B: WebSocket Prompt Handler

#### B1: Handle `prompt` messages from client WebSockets

**File**: `src/do/session-do.ts` → `webSocketMessage()` at line 275

**Current client switch** (lines 286-316 — find `switch (data.type)` in the file):
```typescript
switch (data.type) {
  case "ping":
    ws.send(JSON.stringify({ type: "pong" }));
    break;
  case "subscribe": /* ... */ break;
  case "start": /* triggers spawnSandbox */ break;
  default: break;
}
```

**Change**: Add a `"prompt"` case INSIDE the switch, after the `"start"` case and before `default`:
```typescript
case "prompt": {
  const content = String(data.content || "");
  const authorId = String(data.author_id || "ws-client");
  if (!content) {
    ws.send(JSON.stringify({ type: "error", error: "content is required" }));
    break;
  }
  const msgId = crypto.randomUUID();
  this.sql.exec(
    "INSERT INTO messages (id, author_id, content) VALUES (?, ?, ?)",
    msgId,
    authorId,
    content,
  );
  this.persistEvent({
    type: "user_message",
    messageId: msgId,
    authorId,
    content,
  });
  this.broadcastToClients({
    type: "prompt_queued",
    messageId: msgId,
    position: 0,
  });
  ws.send(JSON.stringify({ type: "prompt_created", messageId: msgId }));
  this.processMessageQueue();
  break;
}
```

**Verification**:
```bash
npm test   # Expect 74+ tests pass
```

---

### Wave C: Event Processor Expansion

#### C1-C5: Add event handlers to `processSandboxEvent()`

**File**: `src/do/session-do.ts` → `processSandboxEvent()` at line 319

**Current switch** (lines 340-351):
```typescript
switch (eventType) {
  case "heartbeat": break;
  case "execution_complete":
    this.clearProcessingMessage();
    break;
  case "ack":
    this.handleAck(event);
    break;
  default: break;
}
```

**⚠️ Remember — code BEFORE the switch (do NOT modify):**

```typescript
// This runs for EVERY event, before the switch:

this.persistEvent(event);                       // ← Saves to events SQL table
this.broadcastToClients({ type: "sandbox_event", event: event });  // ← A4 wrapping change

// Generic ACK for critical events — sends confirmation to the bridge:
// This prevents the bridge from re-sending un-ACKed events on reconnect.
if (event.ackId) {
    const sandboxSockets = this.ctx.getWebSockets("sandbox");
    for (const ws of sandboxSockets) {
        ws.send(JSON.stringify({ type: "ack", ackId: event.ackId }));
    }
}
```

**Key points**:
- `persistEvent()` saves the raw event to the `events` table with a random UUID
- `broadcastToClients()` sends the wrapped event to all connected client WebSockets (A4 change)
- The **ACK loop** sends `{type:'ack', ackId}` back to the bridge for any critical event. This is a generic handler — do NOT add a separate ACK send in the switch cases.
- The switch below is for **event-specific side effects only** (cost accumulation, artifact storage, lifecycle transitions).

**Also**: `clearProcessingMessage()` (called in execution_complete) internally calls `processMessageQueue()` — it updates `messages.status = 'completed'` and then calls `processMessageQueue()` to drain the next pending message (FIFO). You do NOT need to call `processMessageQueue()` again after `clearProcessingMessage()`.

**Replace with**:
```typescript
switch (eventType) {
  case "heartbeat":
    // Already persisted + broadcast above — no additional handling needed
    break;

  case "token":
    // Text delta — already persisted + broadcast above
    break;

  case "tool_call": {
    // Tool execution — already persisted + broadcast above
    break;
  }

  case "tool_result":
    // Tool result — already persisted + broadcast above
    break;

  case "step_finish":
    this.addSessionCost(event);
    break;

  case "artifact": {
    const artifactId = crypto.randomUUID();
    this.sql.exec(
      "INSERT INTO artifacts (id, type, url, metadata) VALUES (?, ?, ?, ?)",
      artifactId,
      String(event.artifact_type || "unknown"),
      String(event.url || ""),
      event.metadata ? JSON.stringify(event.metadata) : null,
    );
    break;
  }

  case "snapshot_ready":
    // Store snapshot info and mark sandbox for snapshoting
    this.sql.exec(
      "UPDATE sandbox_state SET snapshot_id = ? WHERE id = 'default'",
      String(event.opencodeSessionId || ""),
    );
    break;

  case "execution_complete": {
    this.clearProcessingMessage();
    // Broadcast that processing is complete so connected clients know
    this.broadcastToClients({
      type: "processing_status",
      isProcessing: false,
      messageId: event.messageId as string || null,
    });
    this.reconcileSessionStatusAfterExecution(event.success !== false);
    this.scheduleInactivityCheck();
    break;
  }

  case "ack":
    this.handleAck(event);
    break;

  default:
    break;
}
```

**Verification**:
```bash
npm test   # Expect 74+ tests pass
```

---

### Wave D: Lifecycle Methods

#### D1: `addSessionCost(event)`

**Add after `createMessage()`** (around line 576):
```typescript
private addSessionCost(event: Record<string, unknown>): void {
  const cost = event.cost as number | undefined;
  if (cost !== undefined && cost > 0) {
    this.sql.exec(
      "UPDATE sandbox_state SET total_cost = COALESCE(total_cost, 0) + ? WHERE id = 'default'",
      cost,
    );
  }
}
```

**Also**: Add `total_cost REAL DEFAULT 0` to the `sandbox_state` CREATE TABLE in `initSchema()`. Find the CREATE TABLE sandbox_state statement (around line 149). Look for the column `spawn_failure_count INTEGER DEFAULT 0,` and insert `total_cost REAL DEFAULT 0,` right after it.

**Current sandbox_state columns** (partial):
```
spawn_failure_count INTEGER DEFAULT 0,
code_server_url TEXT,
code_server_password TEXT,
```

**Change to**:
```
spawn_failure_count INTEGER DEFAULT 0,
total_cost REAL DEFAULT 0,
code_server_url TEXT,
code_server_password TEXT,
```

**Verification**:
```bash
npm test   # Expect 74+ tests pass
```

---

#### D2: `notifyToolCall(event)` — stub

**Add after D1**:
```typescript
private async notifyToolCall(event: Record<string, unknown>): Promise<void> {
  // Placeholder for external webhook notification (Slack/Linear).
  // In a future iteration, this would POST to a configurable callback URL.
  // Tool call shape: { tool: "bash", args: {command:"..."}, callId: "...", status: "running" }
  const toolName = String(event.tool || "unknown");
  const callId = String(event.callId || "unknown");
  // Log-only for now:
  // this.log.info("tool_call.notify", { tool: toolName, callId });
}
```

**Verification**:
```bash
npm test   # Expect 74+ tests pass
```

---

#### D3: `reconcileSessionStatusAfterExecution(success)`

**Add after D2**:
```typescript
private reconcileSessionStatusAfterExecution(success: boolean): void {
  const stmt = this.sql.exec(
    "SELECT COUNT(*) as cnt FROM messages WHERE status = 'pending'",
  );
  const row = [...stmt][0];
  const hasPending = row && Number(row.cnt) > 0;

  if (hasPending) {
    // More messages queued — the next processMessageQueue() will dispatch
    return;
  }

  if (!success) {
    this.sql.exec(
      "UPDATE sandbox_state SET status = 'failed' WHERE id = 'default'",
    );
    this.broadcastToClients({ type: "sandbox_status", status: "failed" });
  } else {
    this.sql.exec(
      "UPDATE sandbox_state SET status = 'ready' WHERE id = 'default'",
    );
  }
}
```

**Verification**:
```bash
npm test   # Expect 74+ tests pass
```

---

#### D4: `scheduleInactivityCheck()`

**Add after D3**:
```typescript
private scheduleInactivityCheck(): void {
  const INACTIVITY_MS = 30 * 60 * 1000; // 30 minutes
  this.scheduleAlarm(Date.now() + INACTIVITY_MS);
}
```

**Verification**:
```bash
npm test   # Expect 74+ tests pass
```

---

### Wave E: Inactivity/Snapshot Wiring

#### E1: Send snapshot command to bridge on inactivity

**File**: `src/do/session-do.ts` → `alarm()` at line 412

**Current alarm** — find the section that checks inactivity (around line 441):
```typescript
// 4. Inactivity → cleanup old messages
if (!this.isProcessing() && now - this.lastActivity > INACTIVITY_MS) {
  this.cleanupOldMessages();
}
```

**Change**: Also trigger snapshot when sandbox is idle:
```typescript
// 4. Inactivity → snapshot if sandbox is alive, else cleanup
if (now - this.lastActivity > INACTIVITY_MS) {
  const sandbox = this.getSandboxState();
  if (sandbox.status === "ready" || sandbox.status === "running") {
    const sandboxSockets = this.ctx.getWebSockets("sandbox");
    for (const ws of sandboxSockets) {
      try {
        ws.send(JSON.stringify({ type: "snapshot" }));
      } catch { /* ignore */ }
    }
    this.sql.exec(
      "UPDATE sandbox_state SET status = 'snapshotting' WHERE id = 'default'",
    );
  } else {
    this.cleanupOldMessages();
  }
}
```

**Verification**:
```bash
npm test   # Expect 74+ tests pass
```

---

#### E2: Handle `snapshot_ready` → call Modal API (stub)

This is already handled in the C1-C5 switch above (`case "snapshot_ready"`) — it stores the snapshot_id. The actual Modal API call (`POST /api_snapshot_sandbox`) requires the `MODAL_API_SECRET` and HMAC token generation, which follows the same pattern as `callModalCreateSandbox()` at line 1070. Implement as a follow-up.

**For now**: The `snapshot_ready` handler just stores the snapshot_id. No Modal API call is made in this plan.

**Verification**:
```bash
npm test   # Expect 74+ tests pass
```

---

### Wave F: Final Verification

#### F1: Run full test suite
```bash
npm test
```
Expected: 74+ tests pass.

#### F2: Deploy control plane
```bash
npm run deploy
```

#### F3: Commit and push
```bash
git add src/do/session-do.ts
git commit -m "feat(playbook-9): complete event pipeline with WS prompt handler"
git push
```

---

## 3. Dependency Matrix

```
A1+A2 (createMessage) ──┐
                         ├── B1 (WS prompt handler) ───┐
A3 (processMessageQueue) ┘                             │
                                                       ├── C1-C5 (processSandboxEvent) ──┐
A4 (processSandboxEvent) ──────────────────────────────┘                                  │
                                                                                         ├── D1-D4 (lifecycle) ── E1 (alarm)
```

| Task | Depends On | Modifies | Why |
|------|-----------|----------|-----|
| A1+A2 | — | `createMessage()` | Independent |
| A3 | — | `processMessageQueue()` | Independent |
| A4 | — | `processSandboxEvent()` | Independent |
| B1 | A1+A2, A3 | `webSocketMessage()` | Duplicates A1+A2 patterns; calls modified `processMessageQueue()` |
| C1-C5 | A4 | `processSandboxEvent()` | Same method as A4 — order matters to avoid merge conflicts |
| D1 | C1-C5 | new method | Called from `step_finish` case of C1-C5 |
| D2 | — | new method | Standalone stub — not called from switch yet (future integration) |
| D3 | C1-C5 | new method | Called from `execution_complete` case of C1-C5 |
| D4 | C1-C5 | new method | Called from `execution_complete` case of C1-C5 |
| E1 | C1-C5, D1, D3, D4 | `alarm()` | Modifies alarm handler; uses methods added in C1-C5 + D tasks |
| F1-F3 | all above | — | Verification |

---

## 4. Must Have / Must NOT Have

### Must Have
- Preserve bridge protocol message/ack shape (no field renames)
- Persist-before-broadcast event ordering
- All event types from reference doc are handled
- `npm test` passes after every change

### Must NOT Have
- **DO NOT** modify `broadcastToClients()` — wrapping happens in `processSandboxEvent()`
- **DO NOT** modify `bridge.py` — already complete
- **DO NOT** modify Modal image, deployment, or `wrangler.jsonc`
- **DO NOT** modify test files unless tests actually fail
- **DO NOT** create new files — all changes go in `session-do.ts`
- **DO NOT** add external HTTP calls (webhook, Modal API) — those are future work

---

## 5. Commit Strategy

| Commit | Task | Files |
|--------|------|-------|
| 1 | A1+A2 + A3 + A4 | `src/do/session-do.ts` |
| 2 | B1 | `src/do/session-do.ts` |
| 3 | C1-C5 + D1-D4 + E1 | `src/do/session-do.ts` |
| 4 | F1-F3 | verification |

---

## 6. Key File Reference

| File | Purpose |
|------|---------|
| `src/do/session-do.ts` | **ALL code changes** — SessionDO class |
| `src/index.ts` | Worker routes — no changes needed |
| `docs/references/04-bridge-communication.md` | Bridge protocol reference |
| `docs/references/05-prompt-event-flow.md` | Prompt flow reference |
| `test/session-do.test.ts` | Existing test patterns |
| `.sisyphus/plans/08-data-plane-integration-uvx-modal.md` | Previous playbook (completed) |
