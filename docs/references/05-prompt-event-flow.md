# 05 — End-to-end prompt flow

> **TL;DR:** A walkthrough of every hop a prompt makes, from the user typing in the web UI to the PR landing on GitHub. This is the big assembly. Understanding this is what tells you which of the previous four files actually matters in your own version.

---

## The full sequence

```
User types in web UI
   │
   │ 1. WebSocket: { type:'prompt', content, model, attachments }
   ▼
Worker (Cloudflare)
   │
   │ 2. Routes by sessionId → SessionDO
   ▼
SessionDO  (one DO instance)
   │
   │ 3. messageQueue.handlePromptMessage()
   │    • generateId() → messageId
   │    • SQL insert: messages(id, author, content, status='pending')
   │    • SQL insert: events(id, type='user_message', data, messageId)
   │    • broadcast {type:'prompt_queued', messageId, position}
   │    • setSessionStatus('active')
   │    • → processMessageQueue()
   ▼
processMessageQueue
   │
   │ 4a. If sandbox is alive (ws connected):
   │     • SQL: status='processing', started_at=now
   │     • broadcast {type:'processing_status', isProcessing:true}
   │     • alarm.scheduleExecutionTimeout()
   │     • bridge.send({ type:'prompt', messageId, content, model,
   │                     reasoningEffort, author:{scmName,scmEmail} })
   │
   │ 4b. If no sandbox:
   │     • broadcast {type:'sandbox_spawning'}
   │     • lifecycleManager.spawnSandbox()  →  see file 02
   │     • Bridge connects, replays buffered events, then loop returns to 4a
   ▼
Modal Sandbox (Bridge process)
   │
   │ 5. _handle_prompt(cmd):
   │    • configureGitIdentity({name: scmName, email: scmEmail})
   │    • POST  localhost:4096/session/{ocSessionId}/prompt_async
   │           body: { messageID: opencode_msg_id, parts:[{text:content}], model }
   │    • GET   localhost:4096/event   (SSE stream, long-poll)
   ▼
OpenCode Server (localhost:4096)
   │
   │ 6. Runs the agent loop:
   │    • read files, call tools, edit code, run commands
   │    • emits SSE events: text parts, tool parts, step-finish, etc.
   ▼
Bridge — for each SSE event:
   │
   │ 7. _transform_part_to_event(part, messageId):
   │    • text       → { type:'token',       content, messageId }
   │    • tool       → { type:'tool_call',   tool, args, callId, status, messageId }
   │    • tool result→ { type:'tool_result', callId, output, messageId }
   │    • step-finish→ { type:'step_finish', cost, tokens, messageId }
   │
   │ 8. _send_event(event):
   │    • non-critical: ws.send  (no ACK tracked)
   │    • critical: assign ackId, ws.send, store in pending_acks
   │    • offline: append to event_buffer (capped 1000)
   ▼
SessionDO — webSocketMessage(sandbox)
   │
   │ 9. eventProcessor.processSandboxEvent(event):
   │    • heartbeat        → updateSandboxHeartbeat(now)
   │    • token            → upsertTokenEvent(messageId, event)  + broadcast
   │    • tool_call        → if status=='running' or 'completed':
   │                            createEvent(SQL) + broadcast
   │                            notifyToolCall (Slack/Linear callback, async)
   │    • tool_result      → createEvent(SQL) + broadcast
   │    • step_finish      → addSessionCost(event.cost)  + broadcast
   │    • artifact         → createArtifact(SQL) + createEvent + broadcast
   │    • execution_complete → see step 11
   ▼
Connected clients (web, slack)
   │
   │ 10. broadcast → all subscribed sockets receive {type:'sandbox_event', event}
   │     UI streams tokens, renders tool calls, shows artifacts in real time
   │
   │
   │ 11. Bridge sends execution_complete (critical event, ackId set):
   ▼
SessionDO — execution_complete handler
   │
   │ 12. eventProcessor:
   │     • SQL: messages.status = 'completed' or 'failed', completed_at=now
   │     • SQL: upsertExecutionCompleteEvent
   │     • broadcast {type:'sandbox_event', event}
   │     • broadcast {type:'processing_status', isProcessing:false}
   │     • reconcileSessionStatusAfterExecution(success)
   │     • IF ackId: bridge.send({type:'ack', ackId})
   │     • lifecycleManager.scheduleInactivityCheck()
   │     • notifyExecutionComplete (Slack thread reply / Linear update)
   │     • processMessageQueue()  ← if more pending prompts, dispatch the next one
   │
   │ ... time passes ...
   ▼
SessionDO — alarm() fires (inactivity threshold)
   │
   │ 13. lifecycleManager.triggerSnapshot('inactivity'):
   │     • bridge.send({ type:'snapshot' })
   ▼
Bridge → DO
   │
   │ 14. _handle_snapshot(): emit { type:'snapshot_ready', opencodeSessionId }
   ▼
SessionDO
   │
   │ 15. provider.snapshotSandbox(modal_object_id)
   │     → Modal Web API → handle.modal_sandbox.snapshot_filesystem()
   │     → returns image_id
   │     • SQL: sandbox.snapshot_image_id = image_id
   │     • provider.stopSandbox()  → Modal terminates the container
   │     • broadcast {type:'sandbox_status', status:'stopped'}
   │     • next prompt → spawnSandbox() takes the snapshot path
```

---

## A detail that's easy to miss

Steps 4-9 happen **without re-traversing the Worker for each event**. The
sandbox WS connects directly to the DO once and then events stream in for
hours. The Worker's only job is the initial routing and any HTTP REST calls.
This is a big chunk of why event throughput stays cheap.

```pseudo
# What the Worker does (in router.ts)
async function fetch(request, env):
    if request.url == '/sessions/{id}/ws':
        # Once. Just upgrade and forward to the DO.
        sessionDO = env.SESSION_DO.get(env.SESSION_DO.idFromName(sessionId))
        return sessionDO.fetch(request)              # WS upgrade flows through
    # ... other routes
```

Once the WS is upgraded into the DO, the DO is on the hook for every byte
that flows over it. The Worker forgets the request exists.

---

## The PR creation flow (a parallel sub-plot)

When the user asks the agent to push changes and create a PR, a separate
sequence runs:

```
User: "ok push it as a PR"
   │ prompt
   ▼
SessionDO → bridge → OpenCode
   │
   │ Agent decides to use the bash tool: `git add -A && git commit && git push`
   │
   │ But pushing requires the GitHub App token (only the bridge has it).
   │ So the agent calls a tool that signals "please push for me".
   ▼
Bridge — git push (via tool call result):
   │  Actually executed differently: the agent commits locally, then signals
   │  the DO via tool output that a push should happen. The DO sends a
   │  push command back to the bridge:
   ▼
SessionDO → bridge.send({ type:'push', pushSpec:{ targetBranch, refspec }})
   │
   ▼
Bridge — _handle_push(cmd):
   │ • Use GitHub App credentials (already configured in the remote URL)
   │ • git push origin {refspec}
   │ • timeout=300s
   │ • emit {type:'push_complete', branchName} OR {type:'push_error', error}
   │   (both critical events, ACKed)
   ▼
SessionDO — execute pull_request_service:
   │ • Look up the participant who pushed
   │ • Decrypt their scm_access_token (User OAuth, AES-GCM)
   │ • Call GitHub REST API as that user:
   │     POST /repos/{owner}/{name}/pulls
   │   with: title, body, head=branchName, base=base_branch
   │ • Save artifact: { type:'pr', url:pr.html_url, metadata:{...}}
   │ • broadcast {type:'artifact_created', artifact}
```

The split between **App token (push)** and **User OAuth (PR create)** is the
single most important design decision in this codebase. It means:
- Pushes work even if the user's personal token has expired
- PRs are attributed to the actual human (you can't auto-approve your own PR)
- Code review workflows stay intact
- A compromised user token can only mass-create PRs, not push directly to protected branches

---

## What earns its keep

| Mechanism                              | Why it's there                                  |
| -------------------------------------- | ----------------------------------------------- |
| FIFO message queue per DO              | Multiple prompts in flight, processed in order  |
| Single sandbox WS, multiplexed events  | Worker doesn't re-route per event               |
| Critical-event ACKs                    | execution_complete reaches DO across reconnects |
| Inactivity-driven snapshot             | No human needs to "save" — happens automatically |
| App-token push + OAuth-token PR        | Attribution stays correct without delegating write |
| processMessageQueue at execution_complete | Pipeline drains naturally without a scheduler   |
| Cost accumulation on step_finish       | session.total_cost is always live                |

---

## What this looks like for your use case

You said: *writing documents, ACE update systems, pruning skills, creating
skills, like Hermes*. Most of those don't need git. Several don't need a
sandbox. The architecture absorbs that gracefully:

| Your task                         | What you keep    | What you drop                          |
| --------------------------------- | ---------------- | -------------------------------------- |
| Document writer (no code exec)    | DO + WS hub + queue | Sandbox entirely; replace bridge with a Worker that calls the LLM directly |
| ACE update agent                  | DO + queue + lifecycle | Most of the Modal infra; small static sandbox image |
| Skill creator/pruner              | DO + queue + sandbox | Repo cloning (skills live in your own store, not GitHub) |
| Hermes-style background workers   | DO + scheduler + lifecycle | OpenCode (use direct LLM calls) |

The control plane is the reusable kernel. The data plane is one
implementation choice — if your work is pure LLM + small tool calls, you can
run "data plane = nothing" and hit Anthropic from the DO directly. If you
need code execution but not for a real repo, run a tiny Modal image with no
git sync. The Bridge protocol stays useful either way: it gives you typed
events, ACKs, and reconnect-safety for free.

---

## Multi-tenant adaptation hint

The session boundary is already perfect for tenant isolation — each session
lives in one DO with its own SQLite. The hard part is what crosses the
boundary:

```diff
+ Worker route guard:
+   resolveTenant(request) → tenantId
+   if !canCreateSession(tenantId, repo): return 403
+   sessionId = `${tenantId}:${rawSessionId}`   # namespace DO IDs
  sessionDO = env.SESSION_DO.get(env.SESSION_DO.idFromName(sessionId))

+ D1 schema: every cross-session table gets tenant_id + composite indexes
+ MCP server lookup: filter by tenant_id, not just repo
+ Secrets: per-tenant encryption keys in addition to per-repo
+ GitHub App: per-tenant installation; clone token resolved from tenant context
+ Spawn config: include tenant_id in env so audit logs can attribute back
```

The DO ID becomes your enforcement point. As long as you can't cross-route
between tenant DOs (and you can't — DO IDs are opaque), the rest of the
stack is automatically tenant-safe.

That's your wow factor candidate too: most agent harnesses smear state
across a single Postgres. With per-session DOs, each tenant's data is
*physically* isolated by default. You can offer "your prompts and code never
share memory with another customer's" and mean it.
