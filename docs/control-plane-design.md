# Control Plane Design — "Everything Hangs Off the Control Plane"

> **Status:** Living design doc. Iteration 1 — 2026-05-30.
> **Companion to:** [`capability-roadmap.md`](./capability-roadmap.md) (the *what/when*); this doc is the *how it fits together*.
> **Goal:** make the "control plane wraps everything" mental model **extremely clear** through diagrams + pseudo-code. Built up iteratively — see the [iteration log](#iteration-log) at the bottom for what's still coming.
> **Diagrams are Mermaid** — they render in GitHub, Obsidian, and VS Code (Markdown Preview Mermaid Support).

---

## 0. The thesis in one sentence

**`agent-coordinator` is the kernel. It owns identity, tenancy, state, memory, and lifecycle. Everything else — OpenCode, Modal sandboxes, the model providers, even the frontends — is a replaceable peripheral that plugs into it.**

The mistake is to think of OpenCode (or Modal) as "the system" and the control plane as glue. It's the inverse. The control plane is the system; OpenCode is just *one* implementation of "a thing that produces tokens and tool calls," and Modal is just *one* implementation of "a thing that runs untrusted compute." Swap either and the kernel doesn't care.

```mermaid
flowchart TB
    subgraph KERNEL["🧠 CONTROL PLANE — owns the truth (Cloudflare Worker + Durable Objects)"]
        direction LR
        ID["Identity &amp; Tenancy<br/>(org : session)"]
        STt["Session State<br/>+ FIFO queue"]
        MEM["Memory &amp; Context<br/>(hot / durable / semantic)"]
        LC["Lifecycle &amp; Watchdogs<br/>(alarms, snapshots)"]
    end

    FE["Peripherals: FRONTENDS<br/>mobile · web · consuming SaaS"] -->|HTTPS / WSS| KERNEL
    KERNEL -->|"commands (WSS)"| OC["Peripheral: OPENCODE<br/>swappable event producer"]
    KERNEL -->|"HMAC HTTP"| MOD["Peripheral: MODAL<br/>swappable compute / sandboxes"]
    KERNEL -->|reads / writes| STORE[("Peripheral: STORAGE TIERS<br/>D1 · DO-SQLite · R2 · Vectorize")]

    classDef kernel fill:#1d4ed8,stroke:#1e3a8a,color:#fff;
    classDef periph fill:#374151,stroke:#111827,color:#fff;
    class ID,STt,MEM,LC kernel;
    class FE,OC,MOD,STORE periph;
```

**Why this framing pays off:** every "how do I add feature X?" question becomes "which kernel responsibility does X extend?" — and the answer is almost never "patch OpenCode." (See [`capability-roadmap.md` §1](./capability-roadmap.md).)

---

## 1. System context (C4 Level 1) — who talks to the kernel

```mermaid
flowchart TD
    subgraph ACTORS["External actors"]
        MOBILE["📱 Mobile app"]
        WEB["💻 Web frontend (IDE UI)"]
        SAAS["🏢 Consuming SaaS<br/>(docs/consumer-saas-example.md)"]
    end

    CP["⚙️ agent-coordinator<br/>CONTROL PLANE<br/>(Hono on Cloudflare Workers)"]

    subgraph DATAPLANE["Data plane (Modal)"]
        SB["📦 Sandbox<br/>OpenCode server + Agent Bridge"]
    end

    subgraph PROVIDERS["3rd-party"]
        LLM["🤖 Model providers<br/>(via OpenCode router)"]
        GH["🐙 GitHub App<br/>(clone/push tokens)"]
    end

    STORAGE[("🗄️ D1 + DO-SQLite + (R2/Vectorize later)")]

    MOBILE & WEB & SAAS -->|"cookie / Bearer / x-api-key"| CP
    CP -->|"HMAC: api_create/warm/snapshot/restore"| SB
    SB -->|"WSS back-channel (Bearer token)"| CP
    SB -->|"localhost SSE"| LLM
    CP -->|"installation tokens"| GH
    CP <--> STORAGE

    classDef cp fill:#1d4ed8,stroke:#1e3a8a,color:#fff;
    class CP cp;
```

**Load-bearing facts (from `CLAUDE.md`):**
- Every request is scoped to a `(userId, organizationId)` tuple by `resolveContext()` — the *single* place org is decided (fail-closed).
- Control plane → Modal auth = HMAC `Bearer <timestamp>.<HMAC-SHA256(MODAL_API_SECRET, timestamp)>`.
- Sandbox → control plane auth = `Bearer <token>` where only the **hash** (`auth_token_hash`, SHA-256) is stored in the DO *before* spawn. The kernel never sees the bare token again.

---

## 2. Container / component view (C4 Level 2) — inside the kernel and the sandbox

```mermaid
flowchart LR
    subgraph WORKER["Cloudflare Worker (src/)"]
        ROUTER["index.ts<br/>Hono router"]
        AUTH["requireAuth + resolveContext<br/>(Better Auth)"]
        subgraph LIB["src/lib/ services"]
            MODALSVC["modal.ts"]
            GHTOK["github-token-resolver.ts"]
            CRYPTO["crypto.ts + secret-repo.ts<br/>(per-tenant AES-GCM)"]
            MCPCFG["mcp-config.ts<br/>(validate MCP configs)"]
        end
        CRON["cron/repo-image-build.ts<br/>(declared, not wired)"]
    end

    D1[("D1<br/>session_index · audit_log · tenant_secret")]

    subgraph DO["SessionDO (src/do/session-do.ts) — one actor per session"]
        SQL[("private SQLite<br/>session · participants · messages<br/>events · artifacts · sandbox_state · ws_client_mapping")]
        QUEUE["FIFO queue<br/>processMessageQueue()"]
        WSHUB["WS hub<br/>(clients + 1 sandbox)"]
        ALARM["alarms / watchdogs<br/>exec 5m · heartbeat 1m · idle 30m"]
    end

    subgraph SANDBOX["Modal sandbox (packages/sandbox-runtime/)"]
        SUP["supervisor"]
        BRIDGE["agent bridge (bridge.py)<br/>WSS · buffer + ACK · SSE→events"]
        OPENCODE["OpenCode server<br/>localhost:4096"]
    end

    ROUTER --> AUTH --> DO
    ROUTER --> LIB
    DO <--> D1
    DO -->|spawn via modal.ts| SANDBOX
    BRIDGE <-->|WSS| WSHUB
    BRIDGE <-->|HTTP + SSE| OPENCODE

    classDef do fill:#7c3aed,stroke:#4c1d95,color:#fff;
    class SQL,QUEUE,WSHUB,ALARM do;
```

---

## 3. Tenancy — isolation by construction

The kernel's strongest property: **one org physically cannot address another org's actor.**

```mermaid
flowchart TB
    subgraph ORGA["org_A"]
        A1["DO id = org_A:sess_1"]
        A2["DO id = org_A:sess_2"]
    end
    subgraph ORGB["org_B"]
        B1["DO id = org_B:sess_9"]
    end
    note["DO id format = ${orgId}:${sessionId}<br/>⛔ org_B can never name org_A's DO<br/>(changing this format = a tenancy break)"]

    A1 -.->|"own SQLite + WS + queue"| A1
    B1 -.->|"own SQLite + WS + queue"| B1
```

This is the same guarantee Cloudflare Durable-Object-per-tenant gives you, and it's *stronger* than namespace-string isolation in a shared DB: there is no shared table to misconfigure. Per-tenant secrets go further — `tenant_secret` uses an AES-GCM key derived via HKDF from `ENCRYPTION_KEY` + `organization_id`, so two tenants with identical plaintext produce different ciphertext and cannot decrypt each other's data.

---

## 4. Storage tiering — where state actually lives

The kernel routes state to the right tier by *access pattern*, exactly like DeepAgents' `CompositeBackend` routes files by path prefix.

```mermaid
flowchart LR
    REQ["a request / a turn"] --> ROUTER{{"kernel routes by<br/>access pattern"}}
    ROUTER -->|"hot, per-session"| HOT[("DO-SQLite<br/>messages, events, sandbox_state<br/>zero-latency, colocated")]
    ROUTER -->|"durable, cross-session, per-org"| WARM[("D1<br/>session_index, audit_log, memory tier")]
    ROUTER -->|"blobs / archives"| COLD[("R2 (future)<br/>transcripts, artifacts, snapshots meta")]
    ROUTER -->|"semantic recall"| SEM[("Vectorize (future)<br/>embeddings, filter by orgId")]
```

| Tier | Store | Scope | Latency | Use |
|---|---|---|---|---|
| **Hot** | DO-SQLite (`this.sql`) | one session | zero (colocated) | live messages, queue, `sandbox_state`, rolling summary |
| **Durable** | D1 | org / cross-session | network hop | `session_index`, audit, the durable memory tier |
| **Cold** | R2 *(future)* | org | network | transcript archives, artifact blobs, signed-URL delivery |
| **Semantic** | Vectorize *(future)* | org (metadata filter) | network | "what did we learn before?" recall |

> Mapping back to the frameworks: **DO-SQLite = LangGraph checkpointer (short-term), D1 = the Store (long-term), Vectorize = the vector-recall layer all four frameworks leave for you to bring.** You already own the equivalent of LangSmith's *managed* persistence — self-hosted.

---

## 5. Core sequence — session create → spawn → prompt → stream

```mermaid
sequenceDiagram
    autonumber
    participant FE as Frontend
    participant W as Worker (Hono)
    participant DO as SessionDO
    participant D1 as D1
    participant MOD as Modal
    participant SB as Sandbox (OpenCode + Bridge)

    FE->>W: POST /api/sessions
    W->>W: requireAuth + resolveContext → orgId
    W->>D1: insert session_index row
    W->>DO: POST /init  (id = orgId:sessionId)
    DO->>DO: initSchema(); store auth_token_hash in sandbox_state
    DO->>MOD: api_create_sandbox (HMAC)
    MOD->>SB: boot image + env vars; start OpenCode + bridge
    SB->>DO: WSS connect (Bearer token) → "ready"
    DO->>DO: verify token hash → mark sandbox connected

    Note over FE,SB: session is live; now a prompt
    FE->>W: POST /api/sessions/:id/message
    W->>DO: enqueue (FIFO, status=pending)
    DO->>DO: processMessageQueue() (only dispatcher)
    DO->>SB: command {type:"prompt", messageId, content}
    SB->>SB: OpenCode prompt_async + GET /event (SSE)
    loop streaming
        SB-->>DO: token / tool_call / step_finish
        DO-->>FE: broadcast over client WS
    end
    SB->>DO: execution_complete (ACKed, retried on reconnect)
    DO->>DO: dequeue → next message
```

The kernel-owned invariants here: **one dispatcher** (`processMessageQueue`), **FIFO** ordering, **ACKed critical events** (`execution_complete`, `error`, `snapshot_ready`, `push_*`) that survive WS drops, and **graceful death** (HTTP 410 → bridge exits clean, no retry storm).

---

## 6. Memory — the bilingual contract (TS owns it, Python is a client)

The key realization from the brainstorm: your system is **bilingual by architecture** (TS kernel, Python data plane). Don't implement memory twice. Define the contract once, **own the storage in TS**, and make Python a thin client over the wire you already have.

```mermaid
flowchart LR
    subgraph TS["TypeScript side — THE OWNER"]
        DOcode["SessionDO methods<br/>memoryGet / Put / Edit / List / Search"]
        TIERS[("DO-SQLite (hot) · D1 (durable) · Vectorize (semantic)")]
        DOcode --> TIERS
    end
    subgraph PY["Python side — THIN CLIENTS"]
        BR["bridge.py"]
        MCP["FastMCP servers"]
    end
    CONTRACT["📜 ONE wire contract<br/>(OpenAPI / JSON-Schema)<br/>→ generate TS types + Python client"]

    BR -->|"WSS / HTTP call"| DOcode
    MCP -->|"HTTP call"| DOcode
    CONTRACT -.generates.-> DOcode
    CONTRACT -.generates.-> BR
```

The language-neutral interface (this is the *definition* that "transfers" between Python and TS — they're just two bindings over it):

```text
Namespace = (orgId, scope, ...keys)        # scope ∈ {assistant, session, subagent}

interface MemoryStore:
    list(ns, prefix)                 -> FileInfo[]
    read(ns, path)                   -> FileData
    write(ns, path, content)         -> WriteResult
    edit(ns, path, oldStr, newStr)   -> EditResult
    search(ns, query, topK)          -> Match[]      # semantic — Vectorize, later
```

```ts
// TS — the OWNER (inside SessionDO). Storage truth lives here, nowhere else.
async memoryEdit(ns: Namespace, path: string, oldStr: string, newStr: string) {
  const key = nsKey(ns, path);                 // e.g. "org_A/assistant/AGENTS.md"
  const cur = await this.sql`SELECT content FROM memory WHERE k=${key}`.one();
  const next = cur.content.replace(oldStr, newStr);
  await this.sql`INSERT OR REPLACE INTO memory(k, content) VALUES(${key}, ${next})`;
  return { ok: true };
}
```

```python
# Python — a THIN CLIENT (bridge or FastMCP). It implements nothing; it calls.
async def memory_edit(ns: Namespace, path: str, old: str, new: str) -> dict:
    return await control_plane.post("/memory/edit", json={
        "ns": ns, "path": path, "old": old, "new": new,
    })  # the DO does the real work, behind the kernel's tenancy + auth
```

The namespace **hierarchy** (what "full assistant memory + sub-agent memory, shared across everything" actually means — tenant-scoped only):

```mermaid
flowchart TD
    ORG["org_A  (organization policies — read-only)"] --> ASST["assistant scope<br/>(persistent identity / learned prefs)"]
    ASST --> SESS["session scope<br/>(this conversation's working set)"]
    SESS --> SUB["sub-agent scope<br/>(forked child's private notes)"]
    SUB -.->|"consolidate up on completion"| ASST
    classDef ro fill:#9a3412,stroke:#7c2d12,color:#fff;
    class ORG ro;
```

> Compare DeepAgents: `namespace: (rt) => [rt.context.orgId]` (org), `[rt.serverInfo.assistantId]` (assistant), `[rt.serverInfo.user.identity]` (user). Same shape — your `nsKey(org, scope, …)` is the same idea, owned by your DO instead of LangGraph's Store.

---

## 7. Future-capability blueprints

These are the [roadmap](./capability-roadmap.md) items, drawn as kernel extensions. **Pseudo-code is illustrative, not committed work.**

### 7.1 Streaming summarizer (roadmap §3.1) — context update without a compaction cycle

```mermaid
sequenceDiagram
    autonumber
    participant OC as OpenCode (SSE)
    participant BR as Bridge
    participant SUM as Side-channel summarizer (cheap model)
    participant DO as SessionDO

    loop each part
        OC-->>BR: part (token / tool_call / step)
        BR-->>DO: typed event (existing path)
        BR->>BR: rollingBuffer.append(part)
        alt at tool-call boundary or N tokens
            BR->>SUM: summarize(rollingBuffer, prevSummary)
            SUM-->>BR: summary
            opt diverged from intent
                BR->>DO: {type:"context_update", summary}
                DO->>DO: sandbox_state.rolling_summary = summary
            end
        end
    end
    Note over DO: next prompt injects rolling_summary<br/>into OpenCode `system` — OpenCode compaction stays OFF
```

```text
on_part(part):
    forward_typed_event(part)                 # unchanged
    buffer.append(part)
    if part.is_tool_boundary() or buffer.tokens() > N:
        s = cheap_model.summarize(buffer, prev_summary)
        if divergence(s, session.intent) > threshold:
            send_event(type="context_update", summary=s)   # DO persists it
        prev_summary = s
# DO.next_prompt(): system = base_system + sandbox_state.rolling_summary
```

### 7.2 Snapshot-fork sub-agent (roadmap §3.2) — fork at a quiescent point

```mermaid
sequenceDiagram
    autonumber
    participant P as Parent SessionDO
    participant MOD as Modal
    participant C as Child SessionDO
    participant CSB as Child sandbox

    Note over P: only on execution_complete (quiescent)
    P->>MOD: api_snapshot_sandbox(parent.sandboxId)
    MOD-->>P: snapshot_image_id   (filesystem only — no mem, no GPU)
    P->>C: init(id = org:parent:child:n, restoreFrom=image, task)
    C->>MOD: api_restore_sandbox(image, child.auth_token_hash)
    MOD->>CSB: boot from snapshot (RESTORED_FROM_SNAPSHOT=true → skip clone)
    CSB->>C: ready → runs task
    CSB->>C: execution_complete
    C->>P: child result + filesystem diff(parentBase, childSnap)
    P->>P: ingest summary into assistant-scope memory
```

```text
fork_subagent(parent, task):
    assert parent.state == QUIESCENT           # execution_complete only
    img      = modal.api_snapshot_sandbox(parent.sandbox_id)
    child_id = f"{org}:{parent.session}:child:{n}"
    child    = SESSION_DO.get(child_id)
    child.init(restore_from=img, parent=parent.session, task=task)
    # child boots from img; on completion:
    diff = snapshot_diff(parent.base_image, child.snapshot)
    parent.ingest_child_result(child_id, child.summary, diff)
```

### 7.3 Programmatic MCP hosting (roadmap §4.1) — define → host → register → inject

```mermaid
flowchart LR
    DEF["define FastMCP server<br/>(Python, in code)"] --> HOST["host on Modal<br/>(streamable-HTTP URL)"]
    HOST --> REG["register in D1<br/>mcp_catalog(orgId, name, url, scope)"]
    REG --> INJ["on spawnSandbox:<br/>mcp-config.ts validates +<br/>injects catalog entries into OpenCode"]
    HOST --> TEST["test harness:<br/>Client(url).list_tools() + sample call"]
    classDef now fill:#166534,stroke:#14532d,color:#fff;
    class REG,INJ now;
```

```text
publish_mcp(org, spec):
    app = build_fastmcp(spec)                    # curated, platform-authored (start here)
    url = modal.serve(app)                       # persistent streamable-http endpoint
    D1.mcp_catalog.insert(org, spec.name, url, scope="assistant")
    return url
# spawn path already exists: buildSandboxEnvVars() + mcp-config.ts validation → OpenCode loads it
```

---

## 8. The kernel contract (what SessionDO *guarantees*)

If you remember nothing else, remember the kernel's promises — every peripheral relies on these and nothing else:

```text
SessionDO guarantees:
  • Identity:    every action runs as exactly one (orgId, sessionId); no cross-tenant reach.
  • Ordering:    messages are FIFO; one dispatcher (processMessageQueue); one prompt in flight.
  • Durability:  critical events are ACKed + retried across WS drops; state survives hibernation.
  • Liveness:    alarms watchdog exec-timeout / heartbeat / connect / idle; stale ⇒ snapshot or cleanup.
  • Auth:        sandbox proves itself by bare token; DO only ever stores the hash.
  • Truth:       memory + state live here (or in tiers the DO routes to); peripherals are clients.

Peripherals (OpenCode, Modal, model providers, frontends) may be swapped freely
as long as they respect this contract. None of them owns truth.
```

---

## Iteration log

**Iteration 1 (2026-05-30):** thesis + "wraps everything" diagram, C4 L1/L2, tenancy, storage tiering, core spawn/prompt sequence, bilingual memory contract + namespace hierarchy, blueprints for streaming summarizer / snapshot-fork / MCP hosting, kernel-contract summary.

**Planned next iterations (not yet drawn):**
- [ ] Event taxonomy diagram — every bridge event + command, with which are ACKed and why.
- [ ] Watchdog/alarm state machine (connecting → ready → executing → stale → snapshot/cleanup).
- [ ] Frontend data-flow diagram — `useStream`-style hook → DO WS → live file-tree-from-tool-events → diff viewer (ties to `capability-roadmap.md` §6).
- [ ] Cost/budget accounting flow — `step_finish` cost events → D1 aggregation → per-org ceiling (roadmap §5c).
- [ ] Checkpoint model — `{message offset + snapshot pointer}` row, rewind sequence, branch = snapshot-fork (roadmap §4.3).
- [ ] Memory consolidation cron flow (roadmap §5d) — wiring the currently-dead `0 2 * * *` trigger.
- [ ] Failure/recovery sequences — sandbox crash mid-prompt, WS reconnect + buffer replay, snapshot-on-idle.
- [ ] Sequence: deterministic replay from the event-sourced log (roadmap §5a/§5h).

> Tell me which of these to draw next and I'll extend this doc. It's built to grow.
