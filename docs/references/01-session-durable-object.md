# 01 — Session Durable Object (the per-session brain)

> **TL;DR:** A `SessionDO` is a single-threaded actor on Cloudflare. One DO instance per session. It owns a private SQLite DB, all WebSocket connections (clients + the one sandbox), the message queue, the lifecycle FSM, and an alarm-driven watchdog. Hibernates when idle, costs $0, resumes instantly.

```
┌────────────────────────────────────────────────────────────┐
│  SessionDO  (single-threaded, per-session)                 │
│                                                            │
│  ┌─ SQLite ──────────┐   ┌─ WebSocket Hub ────────────┐   │
│  │ session           │   │ N client sockets            │   │
│  │ participants      │   │ 1 sandbox socket            │   │
│  │ messages          │   │ classify(ws) → kind         │   │
│  │ events (append)   │   │ broadcast / send / persist  │   │
│  │ artifacts         │   └─────────────────────────────┘   │
│  │ sandbox           │                                      │
│  │ ws_client_mapping │   ┌─ Lifecycle Manager ─────────┐   │
│  └───────────────────┘   │ spawn / warm / restore       │   │
│                          │ snapshot / resume            │   │
│  ┌─ Message Queue ──┐    │ circuit breaker              │   │
│  │ FIFO prompts     │    └──────────────────────────────┘   │
│  │ pending → proc.  │                                       │
│  │ → completed      │    ┌─ Alarm Handler ─────────────┐   │
│  └──────────────────┘    │ exec timeout · heartbeat     │   │
│                          │ inactivity → snapshot        │   │
│                          └──────────────────────────────┘   │
└────────────────────────────────────────────────────────────┘
```

---

## Core lifecycle

```pseudo
class SessionDO extends DurableObject:
    # All state initialised lazily on first call
    sql            : SqlStorage              # built-in per-DO SQLite
    repository     : SessionRepository       # CRUD facade over sql
    wsManager      : WebSocketManager        # socket bookkeeping
    lifecycleMgr   : SandboxLifecycleManager # spawn/snapshot/restore
    messageQueue   : SessionMessageQueue     # prompt FIFO
    eventProcessor : SandboxEventProcessor   # ingest from sandbox
    alarmHandler   : AlarmHandler            # watchdogs

    constructor(ctx, env):
        this.sql = ctx.storage.sql
        initSchema(sql)                # idempotent: SCHEMA_SQL + 30 migrations
        # other deps wired lazily — DO may have just hibernated and needs nothing yet
```

---

## SQLite schema (the data spine)

> A *separate* SQLite DB lives inside every DO. The DB is the *only* durable
> state the DO touches synchronously. Hot path = SQL only.

```sql
-- Top-level session row (1 per DO)
session(id, session_name, title, repo_owner, repo_name, repo_id,
        base_branch, branch_name, base_sha, current_sha,
        opencode_session_id, model, reasoning_effort,
        status,                  -- created|active|completed|failed|cancelled|archived
        parent_session_id,       -- NULL for top-level, otherwise child of a parent
        spawn_source,            -- 'user' | 'agent'  (for spawn-task children)
        spawn_depth,
        code_server_enabled, total_cost,
        sandbox_settings,        -- JSON: tunnelPorts, terminalEnabled, …
        created_at, updated_at)

-- Multiplayer roster — owners + members of THIS session only
participants(id, user_id, scm_user_id, scm_login, scm_email, scm_name,
             role,                          -- owner|member
             scm_access_token_encrypted,    -- AES-GCM, used for PR creation
             scm_refresh_token_encrypted,
             ws_auth_token,                 -- SHA-256 hash of token
             joined_at)

-- The prompt queue
messages(id, author_id, content, source,    -- web|slack|extension|github
         model, reasoning_effort,           -- per-message overrides
         attachments,                       -- JSON array
         callback_context,                  -- JSON for Slack thread/Linear issue
         status,                            -- pending|processing|completed|failed
         error_message,
         created_at, started_at, completed_at)

-- Append-only event log (paginated to clients on reconnect)
events(id, type,                            -- token|tool_call|tool_result|artifact|step_finish|...
       data,                                -- raw JSON of the event
       message_id, created_at)

-- Artifacts (PR URLs, screenshots)
artifacts(id, type, url, metadata, created_at)

-- Sandbox state (1 row, the current sandbox)
sandbox(id, modal_sandbox_id, modal_object_id,
        snapshot_id, snapshot_image_id,     -- Modal Image for restore
        auth_token_hash,                    -- bridge auth, hashed
        status,                             -- pending|spawning|connecting|warming|
                                            --   syncing|ready|running|stale|
                                            --   snapshotting|stopped|failed
        git_sync_status,
        last_heartbeat, last_activity,
        last_spawn_error, spawn_failure_count,
        code_server_url, code_server_password,
        tunnel_urls,                        -- JSON: port → URL
        ttyd_url, ttyd_token,
        created_at)

-- Hibernation recovery: which WS-tag belongs to which participant
ws_client_mapping(ws_id, participant_id, client_id, created_at)
```

Key invariant: **everything you can recover after hibernation must be in SQL.**
DO process memory is best-effort. The `ws_client_mapping` table exists *because*
the WS tags need to outlive the JS runtime instance.

---

## fetch() — HTTP request entry

```pseudo
fetch(request):
    ensureInitialized()                     # lazy: build services on first call

    if request.headers.upgrade == 'websocket':
        # Two kinds of WS: client (subscribers) and sandbox (the bridge)
        return handleWebSocketUpgrade(request)

    # REST routes (internal calls from the Worker / Modal callbacks)
    return router.dispatch(request, {
        '/messages'          : handlers.messages,
        '/sandbox/event'     : handlers.sandbox,         # bridge HTTP fallback
        '/ws-token'          : handlers.wsToken,         # mints short-lived tokens
        '/lifecycle'         : handlers.sessionLifecycle,
        '/pull-request'      : handlers.pullRequest,
        '/participants'      : handlers.participants,
        '/spawn-child'       : handlers.childSessions,   # called by parent agent
    })
```

---

## WebSocket upgrade — two kinds of socket

```pseudo
handleWebSocketUpgrade(request):
    pair  = new WebSocketPair()
    [client, server] = pair

    # Cloudflare hibernation API: tag the socket so we can recover
    # which session it belongs to after hibernation
    wsId = generateId()
    type = request.url.query.type             # 'sandbox' | 'client'

    if type == 'sandbox':
        # Authenticate the bridge
        token   = request.headers['Authorization'].replace('Bearer ', '')
        sbxId   = request.headers['X-Sandbox-ID']
        if not constantTimeEqual(sha256(token), session.sandbox.auth_token_hash):
            return 401
        if session.sandbox.status in ('stopped', 'stale'):
            return 410  # bridge sees this and exits gracefully (no retry storm)

        ctx.acceptWebSocket(server, ['sandbox', sbxId, wsId])
        wsManager.acceptAndSetSandboxSocket(server, sbxId)
        # New sandbox connection? Replay any queued prompts immediately
        scheduleAlarm(now + connectingTimeoutMs)

    else:                                     # client
        # Tag with wsId so hibernation recovery works
        ctx.acceptWebSocket(server, ['client', wsId])
        wsManager.acceptClientSocket(server, wsId)
        # Client must send 'subscribe' with a valid WS token within 30s
        enforceAuthTimeout(server, wsId)

    return upgradeResponse(client)
```

---

## webSocketMessage() — the event bus

```pseudo
webSocketMessage(ws, message):
    kind = wsManager.classify(ws)             # reads tags

    if kind == 'sandbox':
        event = JSON.parse(message)
        eventProcessor.process(event)         # see file 04 for details

    else:                                     # client
        data = JSON.parse(message)
        switch data.type:
            'subscribe'      : authenticate + register participant
            'prompt'         : messageQueue.handlePromptMessage(ws, data)
            'stop'           : messageQueue.stopExecution()
            'ping'           : send(ws, {type:'pong'})
            'fetch_history'  : paginated event log (cursor-based)
            'presence_*'     : forward to other clients
```

The DO never blocks on the LLM. It dispatches, then returns control.

---

## webSocketClose() — graceful drift

```pseudo
webSocketClose(ws, code, reason):
    kind = wsManager.classify(ws)

    if kind == 'sandbox':
        # Was this the live sandbox socket, or a stale one being replaced?
        if not wsManager.clearSandboxSocketIfMatch(ws):
            return                            # ignore replaced connections

        if code in (1000, 1001):              # normal close
            updateSandboxStatus('stopped')
        else:                                 # 1006 etc — bridge will reconnect
            scheduleDisconnectCheck()         # alarm fires if no return in N min

    else:
        client = wsManager.removeClient(ws)
        if client:
            broadcast({type:'presence_leave', userId: client.userId})
```

---

## alarm() — the watchdog

The DO has *one* timer slot. Whoever scheduled most recently wins. Handler
checks all the things any of them might have wanted, in order of urgency:

```pseudo
alarm():
    # 1. Stuck-message guard (defense in depth)
    proc = repository.getProcessingMessage()
    if proc and now - proc.started_at > EXECUTION_TIMEOUT_MS:
        markFailed(proc, 'execution timeout')
        broadcast({type:'execution_complete', success:false, reason:'timeout'})

    # 2. Connecting timeout — bridge never showed up
    if sandbox.status == 'connecting' and elapsed > CONNECTING_TIMEOUT:
        markSandboxFailed('bridge did not connect')

    # 3. Heartbeat staleness
    if now - sandbox.last_heartbeat > STALE_HEARTBEAT_MS:
        updateSandboxStatus('stale')
        # Don't stop the sandbox yet — bridge may reconnect

    # 4. Inactivity → snapshot
    if not isProcessing() and now - sandbox.last_activity > INACTIVITY_MS:
        triggerSnapshot('inactivity')         # async: tells bridge to push snapshot
                                              # then control plane stops sandbox

    # 5. Reschedule for the *next* deadline
    nextDeadline = min(processingDeadline, heartbeatDeadline, inactivityDeadline)
    if nextDeadline:
        scheduleAlarm(nextDeadline)
```

---

## Why the design is shaped this way

| Force                                  | Resolution                                         |
| -------------------------------------- | -------------------------------------------------- |
| Hundreds of concurrent sessions        | One DO each → SQLite scales linearly, isolated     |
| Idle sessions cost too much            | DO hibernation: connections preserved, JS unloaded |
| Multiple clients need the same view    | Hub broadcasts, single source of truth in SQL      |
| Network hiccups between DO and sandbox | Bridge buffers + ACKs + reconnects (file 04)       |
| State must survive worker restarts     | Everything ends up in SQL; in-memory is cache only |

---

## Multi-tenant adaptation hint

For your purposes the structural changes are small but consequential:

```diff
  session(id, ..., repo_owner, repo_name, ...)
+ session(id, ..., tenant_id, repo_owner, repo_name, ...)

  CREATE INDEX idx_session_repo ON session(repo_owner, repo_name);
+ CREATE INDEX idx_session_tenant ON session(tenant_id, ...);
```

Plus: tenant-scoped GitHub App installations, tenant-scoped secrets, ACL check
at session creation, and tenant-scoped MCP servers. The DO model itself
already provides isolation — you're just keying it differently.
