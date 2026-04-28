# 04 — Agent Bridge (the WS back-channel)

> **TL;DR:** The Bridge is a Python process running inside the sandbox. It opens a WebSocket to the session DO over WSS, sends heartbeats every 30s, listens for commands (prompt / stop / snapshot / push / shutdown / ack), and translates OpenCode's local SSE event stream into bridge events for the control plane. It buffers events when disconnected, ACKs critical events, and exits cleanly on HTTP 410 instead of fighting a dead session.

```
   ┌─ Sandbox process ────────────────────────────────────────────┐
   │                                                              │
   │   OpenCode Server          Agent Bridge (bridge.py)          │
   │   localhost:4096           ↓ WSS to control plane            │
   │                                                              │
   │   POST /session            ┌─ run() ────────────────────┐   │
   │   POST /session/{id}/      │ load session ID            │   │
   │     prompt_async   ◀───────│ while not shutdown:        │   │
   │                            │   try _connect_and_run()   │   │
   │   GET  /event   ───SSE────▶│   except ConnectionClosed: │   │
   │   (token/tool/             │     reconnect with backoff │   │
   │    step events)            │   except SessionTerminated:│   │
   │                            │     break  # graceful exit │   │
   │                            └────────────────────────────┘   │
   │                                                              │
   │   ┌─ event buffer ────┐    ┌─ pending ACKs ─────────────┐   │
   │   │ events queued     │    │ critical events sent but   │   │
   │   │ during WS down    │    │ not yet ACKed by DO        │   │
   │   │ (cap 1000)        │    │ resent on reconnect        │   │
   │   └───────────────────┘    └────────────────────────────┘   │
   └──────────────────────────────────────────────────────────────┘
                               │ WSS
                               ▼
                          Session DO
```

Two state stores survive WS drops: the **event buffer** (lossless backlog) and **pending ACKs** (re-sent until the DO confirms receipt with deterministic IDs).

---

## Class skeleton & timeouts

```pseudo
class AgentBridge:

    HEARTBEAT_INTERVAL          = 30.0        # send heartbeat every 30s
    RECONNECT_BACKOFF_BASE      = 2.0
    RECONNECT_MAX_DELAY         = 60.0
    SSE_INACTIVITY_TIMEOUT      = 120.0       # OpenCode SSE: no data → reconnect
    HTTP_CONNECT_TIMEOUT        = 30.0
    OPENCODE_REQUEST_TIMEOUT    = 30.0
    GIT_PUSH_TIMEOUT_SECONDS    = 300.0       # 5 minutes for large pushes
    PROMPT_MAX_DURATION         = 5400.0      # 90-minute upper bound per prompt
    MAX_PENDING_PART_EVENTS     = 2000
    MAX_EVENT_BUFFER_SIZE       = 1000

    CRITICAL_EVENT_TYPES = {                  # these get ackIds + retry-on-reconnect
        'execution_complete',
        'error',
        'snapshot_ready',
        'push_complete',
        'push_error',
    }

    state:
        ws                        : WebSocket | None
        opencode_session_id       : str | None        # OpenCode-side session
        event_buffer              : list[Event]       # FIFO, capped
        pending_acks              : dict[str, Event]  # ackId → event
        current_prompt_task       : Task | None
        shutdown_event            : Event
```

---

## run() — the connection loop

```pseudo
async def run():
    log("bridge.run_start")
    self.http_client = httpx.AsyncClient(...)
    await _load_session_id()                          # opencode session id from /tmp

    reconnect_attempts = 0

    try:
        while not shutdown_event.is_set():
            try:
                await _connect_and_run()              # blocks until WS closes
                reconnect_attempts = 0                # reset on clean cycle

            except SessionTerminatedError:
                # HTTP 410 from control plane = session is over.
                # Don't retry — just exit so the supervisor can shut us down.
                log("bridge.disconnect", reason='session_terminated')
                shutdown_event.set()
                break

            except websockets.ConnectionClosed as e:
                log.warn("bridge.disconnect", reason='connection_closed', ws_close_code=e.code)

            except Exception as e:
                if _is_fatal_connection_error(str(e)):    # 401/403/404/410
                    log.error("bridge.disconnect", reason='fatal_error', exc=e)
                    shutdown_event.set()
                    break
                log.warn("bridge.disconnect", reason='connection_error', detail=str(e))

            if shutdown_event.is_set(): break

            # Exponential backoff: 2s, 4s, 8s, 16s, 32s, 60s, 60s, …
            reconnect_attempts += 1
            delay = min(RECONNECT_BACKOFF_BASE ** reconnect_attempts, RECONNECT_MAX_DELAY)
            await asyncio.sleep(delay)

    finally:
        # Cancel any in-flight prompt task before tearing down resources
        if current_prompt_task and not current_prompt_task.done():
            current_prompt_task.cancel()
        await http_client.aclose()
```

The `_is_fatal_connection_error` check is what makes the supervisor's
"graceful exit ⇒ propagate shutdown" rule work. If the DO has decided this
session is over (e.g., user clicked Stop, sandbox marked stale), it'll reply
HTTP 410 and the bridge exits cleanly with code 0. The supervisor sees
`returncode == 0` and shuts down everything else. No retry storm.

---

## _connect_and_run — single connection cycle

```pseudo
async def _connect_and_run():
    headers = {
        'Authorization' : f'Bearer {auth_token}',
        'X-Sandbox-ID'  : sandbox_id,
    }

    try:
        async with websockets.connect(
            ws_url,                               # wss://control/sessions/{id}/ws?type=sandbox
            additional_headers = headers,
            ping_interval      = 20,              # WS-level keepalive
            ping_timeout       = 10,
        ) as ws:
            self.ws = ws
            log("bridge.connect", outcome='success')

            # 1. Announce we're online
            await _send_event({
                'type'              : 'ready',
                'sandboxId'         : sandbox_id,
                'opencodeSessionId' : opencode_session_id,
            })

            # 2. Replay anything that was queued while we were offline
            just_flushed = await _flush_event_buffer()
            await _flush_pending_acks(skip_ack_ids = just_flushed)

            # 3. Start heartbeat loop in parallel
            heartbeat_task   = asyncio.create_task(_heartbeat_loop())
            background_tasks = set()

            try:
                # 4. Read commands from the control plane forever
                async for message in ws:
                    if shutdown_event.is_set(): break
                    cmd = json.loads(message)
                    task = await _handle_command(cmd)
                    if task:
                        background_tasks.add(task)
                        task.add_done_callback(background_tasks.discard)
            finally:
                heartbeat_task.cancel()
                for t in background_tasks: t.cancel()
                self.ws = None

    except InvalidStatus as e:
        # 401/403/404/410 from the upgrade handshake
        if e.response.status_code in (401, 403, 404, 410):
            raise SessionTerminatedError(f"HTTP {e.response.status_code}") from e
        raise
```

---

## Event sending — buffer + ACK choreography

The most subtle part of the bridge. Three states an event can be in:

1. **Sent and ACKed** — done, dropped from memory
2. **Sent, awaiting ACK** — in `pending_acks`, will be re-sent on reconnect
3. **Buffered (WS down)** — in `event_buffer`, sent on next reconnect

```pseudo
async def _send_event(event):
    event['sandboxId'] = sandbox_id
    event['timestamp'] = event.get('timestamp', time.time())
    is_critical        = event['type'] in CRITICAL_EVENT_TYPES

    # Critical events get a deterministic ackId so dedup works on the DO side
    if is_critical and 'ackId' not in event:
        event['ackId'] = _make_ack_id(event)

    if not ws or ws.state != OPEN:
        _buffer_event(event)                       # offline → queue
        return

    try:
        await ws.send(json.dumps(event))
        if is_critical:
            pending_acks[event['ackId']] = event   # remember until ACKed
    except Exception:
        _buffer_event(event)                       # send failed → queue


def _make_ack_id(event):
    """Deterministic IDs give natural deduplication on the DO side."""
    if event.get('messageId'):
        return f"{event['type']}:{event['messageId']}"          # e.g. "execution_complete:msg_abc"
    return f"{event['type']}:{secrets.token_hex(8)}"            # e.g. "snapshot_ready:9f2a..."


def _buffer_event(event):
    if len(event_buffer) >= MAX_EVENT_BUFFER_SIZE:
        # Buffer full: evict oldest non-critical first; only drop critical as last resort
        for i, buffered in enumerate(event_buffer):
            if buffered['type'] not in CRITICAL_EVENT_TYPES:
                event_buffer.pop(i)
                break
        else:
            event_buffer.pop(0)                    # all critical — drop oldest

    event_buffer.append(event)
```

On reconnect, replay in order:

```pseudo
async def _flush_event_buffer():
    flushed_ack_ids = set()
    while event_buffer and ws.state == OPEN:
        event = event_buffer[0]
        await ws.send(json.dumps(event))
        event_buffer.pop(0)
        if event['type'] in CRITICAL_EVENT_TYPES and 'ackId' in event:
            pending_acks[event['ackId']] = event
            flushed_ack_ids.add(event['ackId'])
    return flushed_ack_ids                          # caller skips these in flush_pending_acks


async def _flush_pending_acks(skip_ack_ids):
    """Re-send events that were sent before disconnect but never ACKed."""
    for ack_id, event in list(pending_acks.items()):
        if ack_id in skip_ack_ids: continue
        if ws.state != OPEN: break
        await ws.send(json.dumps(event))
```

The DO replies with `{type:'ack', ackId}` and the bridge drops it from
`pending_acks`. This is the only way `execution_complete` reliably reaches
the DO across a reconnect.

---

## Command dispatch (DO → bridge)

```pseudo
async def _handle_command(cmd):
    cmd_type = cmd.get('type')

    if cmd_type == 'prompt':
        # Long-running. Run in a background task so the WS listener stays
        # responsive. Don't add it to background_tasks — those get cancelled
        # when the WS closes; prompt tasks must survive WS drops.
        task = asyncio.create_task(_handle_prompt(cmd))
        current_prompt_task = task

        def on_done(t, mid=cmd.get('messageId')):
            if t.cancelled() or t.exception():
                # Make sure execution_complete still flows even on crash
                _send_event({'type':'execution_complete', 'messageId':mid,
                             'success':False, 'error': str(t.exception() or 'cancelled')})
        task.add_done_callback(on_done)
        return None                                  # don't track in background_tasks

    elif cmd_type == 'stop':
        await _handle_stop()                         # cancel current_prompt_task

    elif cmd_type == 'snapshot':
        # Just signal readiness — actual snapshot_filesystem() is called by control plane
        await _send_event({'type':'snapshot_ready',
                           'opencodeSessionId': opencode_session_id})

    elif cmd_type == 'push':
        await _handle_push(cmd)                      # git push using GitHub App token

    elif cmd_type == 'shutdown':
        if current_prompt_task: current_prompt_task.cancel()
        shutdown_event.set()

    elif cmd_type == 'git_sync_complete':
        git_sync_complete.set()                      # signal supervisor's git is ready

    elif cmd_type == 'ack':
        ack_id = cmd.get('ackId')
        if ack_id in pending_acks:
            del pending_acks[ack_id]                 # event was received & persisted

    return None
```

---

## _handle_prompt — the work cycle

```pseudo
async def _handle_prompt(cmd):
    message_id        = cmd['messageId']
    content           = cmd['content']
    model             = cmd.get('model')
    reasoning_effort  = cmd.get('reasoningEffort')
    author            = cmd.get('author', {})

    try:
        # 1. Configure git identity for THIS prompt's author (commit attribution)
        await _configure_git_identity(GitUser(
            name  = author.get('scmName')  or FALLBACK_GIT_USER.name,
            email = author.get('scmEmail') or FALLBACK_GIT_USER.email,
        ))
        # → runs: git config user.name + user.email locally in the repo

        # 2. Ensure we have an OpenCode session
        if not opencode_session_id:
            await _create_opencode_session()         # POST localhost:4096/session

        # 3. Stream OpenCode's response and forward as bridge events
        had_error = False
        error_msg = None
        async for event in _stream_opencode_response_sse(message_id, content, model, reasoning_effort):
            if event['type'] == 'error':
                had_error = True
                error_msg = event.get('error')
            await _send_event(event)                 # forward to control plane

        # 4. Always emit execution_complete (critical event, ACKed)
        await _send_event({
            'type'      : 'execution_complete',
            'messageId' : message_id,
            'success'   : not had_error,
            **({'error': error_msg} if error_msg else {}),
        })

    except Exception as e:
        await _send_event({'type':'execution_complete', 'messageId':message_id,
                           'success':False, 'error':str(e)})
```

---

## OpenCode SSE → bridge event transform

```pseudo
async def _stream_opencode_response_sse(message_id, content, model, reasoning_effort):
    """OpenCode streams parts; we transform them into bridge events.

    Uses messageID-based correlation:
      1. Generate an OpenCode-compatible ascending ID for the user message
      2. OpenCode creates assistant messages with parentID = our ascending ID
      3. Filter events to only process parts from our assistant messages
      4. Use control plane's message_id for events sent back
    """
    opencode_message_id = OpenCodeIdentifier.ascending('message')
    request_body = _build_prompt_request_body(content, model, opencode_message_id, reasoning_effort)

    # Two endpoints in flight at once:
    #   POST /session/{id}/prompt_async — kicks off agent work, returns immediately
    #   GET  /event                    — SSE stream of *all* OpenCode parts/events
    asyncio.create_task(http_client.post(async_url, json=request_body))

    async with http_client.stream('GET', f"{opencode_base_url}/event") as response:
        async for ocode_event in _parse_sse_stream(response, timeout_ctx):
            # OpenCode emits messages with parts; transform each part to a bridge event
            event = _transform_part_to_event(part, message_id)
            if event: yield event


def _transform_part_to_event(part, message_id):
    if part['type'] == 'text':
        return {'type':'token', 'content': part['text'], 'messageId': message_id}

    elif part['type'] == 'tool':
        state = part.get('state', {})
        return {
            'type'      : 'tool_call',
            'tool'      : part['tool'],
            'args'      : state.get('input', {}),
            'callId'    : part['callID'],
            'status'    : state.get('status'),       # pending → running → completed
            'output'    : state.get('output'),
            'messageId' : message_id,
        }

    elif part['type'] == 'step-finish':
        return {'type':'step_finish', 'cost': part.get('cost'),
                'tokens': part.get('tokens'), 'reason': part.get('reason'),
                'messageId': message_id}

    elif part['type'] == 'step-start':
        return {'type':'step_start', 'messageId': message_id}
```

---

## Heartbeat — the liveness signal

```pseudo
async def _heartbeat_loop():
    while not shutdown_event.is_set():
        await asyncio.sleep(HEARTBEAT_INTERVAL)              # 30s
        if ws and ws.state == OPEN:
            await _send_event({
                'type'      : 'heartbeat',
                'sandboxId' : sandbox_id,
                'status'    : 'ready',
                'timestamp' : time.time(),
            })
```

The DO's alarm checks `now - last_heartbeat > STALE_HEARTBEAT_MS` and marks
the sandbox stale if the bridge has gone silent. Stale sandboxes are
candidates for snapshotting + shutdown.

---

## What earns its keep

| Mechanism                                | Why it's there                                |
| ---------------------------------------- | --------------------------------------------- |
| Two parallel state stores (buffer + ACK) | Lossless under transient WS loss              |
| Deterministic ackIds                     | DO can dedupe naturally on retry              |
| Buffer cap + non-critical eviction       | Memory bounded; never drop critical events    |
| Fatal-error detection (401/403/404/410)  | Don't fight a dead session — exit clean       |
| Prompt task survives WS drop             | Long-running work doesn't die on a hiccup     |
| Per-author git identity                  | Commits attributed to the prompting human     |
| OpenCode SSE → typed events              | DO doesn't know about OpenCode's part schema  |
| Background prompt task + done callback   | Always emit execution_complete, even on crash |

---

## Multi-tenant adaptation hint

Bridge code is essentially tenant-agnostic — each bridge serves exactly one
session. The only things to consider:
- **Bridge ↔ DO auth** is already isolated per session (one auth_token_hash)
- **OpenCode runs locally** in the sandbox, so no cross-tenant exposure there
- **MCP servers** loaded in OpenCode could be tenant-scoped (already configurable)

Where you'd want changes for ACE-style use cases (writing docs, pruning skills,
etc.): you don't need OpenCode at all. You can replace the OpenCode SSE
consumer with a direct LLM call loop. The bridge's WS protocol stays the
same — just the producer of events changes.
