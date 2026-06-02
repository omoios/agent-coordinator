# Agent-Coordinator — Capability Roadmap, Open Questions & Confidence-Rated Recommendations

> **Status:** Parked thinking / future-proofing. Captured 2026-05-30.
> **Author of the capture:** Claude (Opus 4.8), from a brainstorm with Kevin.
> **Why this exists:** Kevin threw out a pile of "wouldn't it be amazing if…" ideas for this platform while focused on frontend + outreach. This document freezes all of it — decoded, rated, and with the open questions preserved — so it can be picked up later without re-deriving the thread.
> **Companion:** [`control-plane-design.md`](./control-plane-design.md) — the diagrams + pseudo-code for *how it all fits together* (the "control plane wraps everything" model). This doc is the *what/when*; that one is the *how*.

---

## 0. Reality check — read this first

**Your current job is the frontend and messaging people. None of the backend capabilities below should pull you off that.** Two of your own saved lessons apply directly:

- *"The bottleneck is SENDING proposals, not analysis. Don't over-build."*
- *"Don't substitute analysis for outreach."*

So treat this whole doc as a **park lot**. The *only* section that touches your current work is **§6 (DeepAgents JS frontend patterns)** — those are directly stealable for the UI you're building. Everything else is "later, maybe, in this order, if at all."

The single honest meta-recommendation: **build almost none of this soon.** Ship the frontend, land clients. The platform is already impressive and *works*; resist the urge to make it a cathedral before it has paying users.

---

## How to read the ratings

Each capability carries four tags:

| Tag | Meaning |
|---|---|
| **Verdict** | ✅ Build (high-leverage) · 🟢 Worth it, later · 🟡 Nice-to-have · 🟠 Trap / time-sink (resist for now) · 🔴 Don't (over-build / crazy) |
| **Confidence** | How sure I am the *verdict* is right: High / Medium / Low |
| **Effort** | S = hours · M = a day or two · L = ~a week · XL = multi-week |
| **Lives in** | Which layer of your stack it belongs to |

When my verdict and your enthusiasm disagree, I say so plainly — that's what you asked for.

---

## 1. The thesis (the one thing to remember)

**OpenCode is a model-router + tool-loop, not an extension platform. Stop extending OpenCode; extend the layer you already own — the bridge + the SessionDO + D1.**

Evidence:
- OpenCode's plugin surface is ~25 mostly-observational hooks, **no first-class storage-backend hook**, and a v2/experimental API explicitly in flux. "Memory" is just `AGENTS.md` + a compaction agent.
- Your own `docs/references/04-bridge-communication.md:455` already says it: *"you don't need OpenCode at all… replace the OpenCode SSE consumer with a direct LLM call loop. The bridge's WS protocol stays the same — just the producer of events changes."*
- You already have the better primitives: per-session Durable Object with private SQLite + alarms, D1, per-tenant AES-GCM crypto, and Modal `snapshot_filesystem()` / `restore_from_snapshot`.

Every feature that feels "harder than it should be to add to OpenCode" is almost always a feature that wants to live in the **bridge** or the **DO**, where you have real tools instead of a thin hook.

**Division of labor:**

| Keep in OpenCode | Pull up into bridge / DO / D1 |
|---|---|
| Model providers & routing (the part you love) | Persistent / cross-session memory |
| Tool-execution loop | Multi-tenancy & isolation (you already do this) |
| SSE part stream | Sub-agent spawn / fork orchestration |
| Local tool definitions | Rolling summarization & context injection |
| | Snapshot / checkpoint lifecycle |
| | Programmatic MCP server hosting |

---

## 2. Current baseline (what already exists — grounding for future-you)

- **Control plane:** Cloudflare Worker (Hono), Better Auth (cookie / Bearer / `x-api-key`), everything scoped to `(userId, organizationId)`.
- **Tenancy by construction:** DO ID = `${orgId}:${sessionId}`. One org cannot name another's DO. *Do not change this format.*
- **SessionDO** (`src/do/session-do.ts`, ~1500 lines, one actor on purpose): private SQLite (`session`, `participants`, `messages`, `events`, `artifacts`, `sandbox_state`, `ws_client_mapping`), hibernation-safe WebSockets, alarm-driven watchdogs, FIFO message queue.
- **Data plane:** Modal (`packages/modal-infra`) — `api_create_sandbox`, `api_warm_sandbox`, `api_snapshot_sandbox`, `api_restore_sandbox`. `take_snapshot()` = Modal `snapshot_filesystem()` (**filesystem only — no process memory, no GPU**). HMAC auth, GitHub-App token issuance.
- **Bridge** (`packages/sandbox-runtime`): Python process in the sandbox, WSS back-channel to the DO, heartbeats, event buffer + ACK choreography, transforms OpenCode SSE parts → typed bridge events. Critical events (`execution_complete`, `error`, `snapshot_ready`, `push_complete`, `push_error`) are ACKed + retried.
- **MCP today:** `src/lib/mcp-config.ts` validates user-supplied MCP server configs before they reach the sandbox (rejects shell metacharacters, path traversal, absolute paths). So you already *inject* MCP servers into OpenCode — you just don't *generate or host* them yet.

---

## 3. Highest-leverage capabilities (already half-built)

### 3.1 — Bridge-side streaming summarizer ✅
- **Verdict:** ✅ Build first · **Confidence:** High · **Effort:** S–M · **Lives in:** bridge SSE loop + DO
- **What it is (decoded):** As OpenCode streams parts, tee the stream into a cheap async summarizer that maintains a *rolling "current understanding"* in the DO. When it detects the agent diverging from intent, you **update the injected context on the next turn instead of triggering OpenCode's compaction**. This is exactly your "update the context without doing a compression cycle" idea.
- **Why it's first:** Smallest, fully self-contained in `_stream_opencode_response_sse` + an `events`/`sandbox_state` write. Touches neither Modal nor OpenCode internals. Directly scratches the itch you named. It also *proves the thesis* (features live in the bridge) on a low-risk surface.
- **Open question it raises:** what triggers a context update — every N tokens, on tool-call boundaries, or only on detected divergence? (Recommend: tool-call boundaries + a divergence check; cheapest signal-to-noise.)

### 3.2 — Snapshot-fork sub-agents 🟢
- **Verdict:** 🟢 Worth it, later · **Confidence:** Medium-High · **Effort:** L · **Lives in:** Modal + DO + bridge + tenancy
- **What it is:** Spawn a sub-agent into a **filesystem snapshot** of the current sandbox. `api_snapshot_sandbox` → `api_restore_sandbox` into a new sandbox + a **child SessionDO** (`${orgId}:${parentSession}:child:${n}`, tenancy preserved). "Send major changes back" = diff the child snapshot against the parent base.
- **The load-bearing caveat:** `snapshot_filesystem()` captures OpenCode's *on-disk* session DB but **not** the live in-memory agent loop. **Fork only at quiescent points** (on `execution_complete`), never mid-prompt — mid-prompt forks resume from the last persisted part, not the live cursor. The "minus the GPU" you wanted is automatic: filesystem snapshots never touch GPU or process memory.
- **Why second:** Powerful, but spans four layers and introduces child-DO lifecycle, cost, and cleanup. Do it after the summarizer proves the pattern.

---

## 4. The brainstorm threads (decoded + rated)

### 4.1 — Programmatic MCP servers (+ FastMCP hosting + "push up")
The ask: *"Create MCP servers programmatically… push something up… I love FastMCP and streamable-HTTP client testing."*

This is actually **three separable features** hiding in one sentence. Rated individually:

| Sub-feature | Verdict | Conf. | Effort | Notes |
|---|---|---|---|---|
| **(a) Define a FastMCP server in code, host it on Modal at a streamable-HTTP URL** | 🟢 Worth it | Medium | M | Natural fit — your data plane is Python/Modal. Modal can run a persistent FastMCP app behind a web endpoint. |
| **(b) Auto-register it in a tenant catalog so your OpenCode sessions auto-load it** | ✅ Build | Medium-High | S–M | You're 70% there — `mcp-config.ts` already injects MCP configs. "Push up" = write the URL into a per-tenant `mcp_catalog` row, inject on spawn. |
| **(c) The *agent* writes its own MCP server in a sandbox and promotes it to reusable** | 🟠 Trap (for now) | High | XL | Gorgeous idea, huge surface: codegen, sandboxed build, security review, versioning, lifecycle. This is a whole product. Resist until a-b exist. |
| **(d) Cross-tenant MCP "marketplace"** | 🔴 Don't (yet) | High | XL+ | A separate company. Not now. |

- **On "streamable-HTTP client testing":** FastMCP's `Client` can hit a server in-process *or* over streamable HTTP with the same code — keep that as your test harness. The platform version: a "test this MCP server" endpoint that spins the server and runs a `Client` against it, returning the tool list + a sample call. **Verdict on building that:** 🟡 nice-to-have, S, do it as a dev convenience only.
- **Recommended starting shape:** **curated, platform-authored FastMCP servers on Modal (a) + auto-inject catalog (b).** Skip agent-authored (c) and marketplace (d) entirely for the foreseeable future.

### 4.2 — "Share session info across everything"
This is **two features with opposite designs.** Splitting them is the whole point:

| Flavor | What it means | Verdict | Conf. | Effort |
|---|---|---|---|---|
| **(A) Live sync / multiplayer** | One session, many live viewers (mobile + web watch the same stream/state) | 🟢 Worth it — you mostly have it | Medium-High | M to finish | You already broadcast over the DO WS; OpenCode even ships a `SyncApi` event-sourcing concept. Finishing = cross-device reconnect + presence. |
| **(B) Shared knowledge across sessions** | Different sessions/sub-agents read/write a memory tier *above* the session | 🟢 Worth it | Medium | M–L | This is the memory **hierarchy**: `session → sub-agent → assistant/org`, tenant-scoped. Maps onto DeepAgents' `thread / user / assistant` namespaces. |

- **Hard constraint:** tenant-scoped only. Never cross-tenant — that breaks your isolation-by-construction invariant. (Confidence: High.)
- **Recommendation:** treat (A) and (B) as different projects. (A) is a frontend/UX win and ties into §6. (B) is the durable-memory tier and pairs with §5.x (memory consolidation + semantic recall).

### 4.3 — Snapshots **and** checkpoints (time-travel + branching)
You already have *snapshots* (filesystem). "Checkpoints" = a **second, finer primitive you don't have**: restorable points in the *session timeline* (conversation + agent state).

| Version | Verdict | Conf. | Effort | Notes |
|---|---|---|---|---|
| **Cheap checkpoint** = `{message offset + pointer to the matching FS snapshot}` | 🟢 Worth it | Medium | M | A checkpoint is just a row: where in the message log + which snapshot image. Restore = rewind messages + restore that snapshot. No fancy machinery. |
| **Bundled restore** (conversation + filesystem as one atomic unit) | 🟡 Nice-to-have | Medium | L | The clean UX, but coordination is fiddly (snapshot timing vs message boundary). |
| **Branching** (fork a new timeline from any checkpoint) | 🟠 Trap unless you already shipped snapshot-fork (§3.2) | Medium | L–XL | Branching *is* snapshot-fork wearing a UI. Don't build the branch UI before the fork plumbing is solid. |
| **Full time-travel debugger UI** | 🔴 Over-build for now | High | XL | Beautiful, premature. |

- **Recommendation:** ship the **cheap checkpoint** (a row + the snapshot you already take), expose "rewind to here," and stop. Branching falls out of §3.2 for free later.

---

## 5. The "what else would be amazing" menu (each rated)

| # | Capability | Verdict | Conf. | Effort | Why / note |
|---|---|---|---|---|---|
| a | **Event-sourced session log** (replay/scrub any session like a recording) | 🟢 Worth it | Medium-High | M | You're already event-driven (`events` table, ACKed criticals). Persist the full ordered log → replay, debugging, and (h) for free. |
| b | **Tenant-scoped tool/skill registry** (promote agent-written tools into versioned reusables) | 🟢 Worth it | Medium | M–L | The DeepAgents "skills" idea. Pairs with 4.1. Don't over-engineer versioning v1. |
| c | **Cost / budget governance** (per-tenant/session token + sandbox + GPU accounting) | ✅ Build | High | S–M | **Cheap + sellable.** You *already emit* `step_finish` cost/token events — just aggregate them per `(org, session)` into D1 and add a ceiling. This is a real product feature, not plumbing. |
| d | **Memory consolidation agent** (cron/alarm distills sessions → durable facts) | 🟢 Worth it | Medium | M | The OpenAI/DeepAgents long-term pattern. Your dead cron (`wrangler.jsonc` `0 2 * * *`) is a natural host once wired. Pairs with 4.2(B). |
| e | **Semantic recall** (Vectorize over shared memory) | 🟢 Worth it — *after* (B) + (d) | Medium | M | Fills the gap *all four* frameworks leave (none ship vector memory). Don't build before there's memory to recall. |
| f | **Human-in-the-loop approval gates** as a product feature | 🟢 Worth it | Medium-High | S–M | You already have `permission.ask`. Elevating it to "approve this tool call" gates is cheap and **sellable** to risk-averse buyers. |
| g | **Multi-agent topologies** (supervisor/worker fan-out) | 🟠 Resist | Medium | L–XL | Depends entirely on §3.2 being rock-solid. Sexy, but a fan-out of flaky forks is worse than one good agent. |
| h | **Eval / replay harness** (capture real sessions → regression tests) | 🟢 Worth it | Medium | M | Compounds with (a). Great for *your* reliability story and dovetails with your committed "production-reliability" offer. |
| i | **Outbound webhooks** (consuming SaaS reacts to session lifecycle) | ✅ Build | High | S | **Cheap + sellable.** The downstream SaaS pattern (`docs/consumer-saas-example.md`) basically demands it. Low effort, high integration value. |
| j | **Cross-device handoff** (start on mobile, resume on web mid-session) | 🟢 Worth it | Medium | M | This is 4.2(A) made concrete. Strong demo, real UX value given your mobile+web setup. |

**If I had to pick the "cheap + sellable" cluster to do *eventually*:** **c (cost governance), i (webhooks), f (HITL gates).** All small, all things a buyer pays for, none a rabbit hole.

---

## 6. DeepAgents JS frontend patterns — the ONE section relevant to your current work

You're building the frontend now, so these are directly stealable. DeepAgents' JS docs show a clean sandbox-IDE frontend you can mirror — and notably **they use Hono too**, so the API shape ports straight into your worker.

**Streaming hook.** They expose a `useStream` hook (`@langchain/react`, also vue/svelte/angular):
```tsx
const stream = useStream({ apiUrl, assistantId: "coding_agent", threadId, onThreadId });
```
Your equivalent: a hook over your DO WebSocket that yields the typed bridge events (`token`, `tool_call`, `step_finish`).

**Live file tree from the event stream — the clever bit.** They watch the message stream for file-mutating tool calls and refresh just those files:
```ts
const FILE_MUTATING_TOOLS = new Set(["write_file", "edit_file", "execute"]);
```
When a `ToolMessage` for one of those arrives, refresh that file (or all files on `execute`). **You already emit `tool_call` events through the bridge** — so you can build the exact same "files update as the agent works, not after" behavior with what you have.

**Filesystem-over-HTTP endpoints** (served from a Hono app):
- `GET /api/sandbox/:threadId/tree` → file tree (filtered to exclude `node_modules`)
- `GET /api/sandbox/:threadId/file` → file content
Thread ID in the URL guarantees the frontend hits the right sandbox. Your version: route through the SessionDO so it stays tenant-scoped.

**Changed-files detection:** snapshot file contents before a run, diff after, return a `Set<string>` of changed paths → render amber dots on the tree.

**Recommended 3-panel layout:** file tree (~208px) · code/diff viewer (flex) · chat (~320px). Diff libs: React `@pierre/diffs` (`FileDiff`), or `@git-diff-view/*`.

**Lifecycle:** persist `threadId` in `sessionStorage` so reloads reconnect to the same sandbox; thread-scoped sandboxes resolved by one shared `getOrCreateSandboxForThread` used by *both* backend and API server.

**Tool-result rendering:** compact read-only results (`Read router.js L1-42`), fuller display for mutations.

> **Verdict for right now:** ✅ steal the file-tree-from-tool-events pattern and the 3-panel layout. **Confidence: High.** It's the highest-ROI thing in this whole document *for your current sprint*, because it turns your existing `tool_call` event stream into a live IDE with almost no new backend.

---

## 7. Open questions (preserved, with my pick + confidence per option)

> Answer whenever; even partial answers move things forward.

**Q1 — Who authors the programmatic MCP servers?**
- A) You/platform (curated) — **my pick. Confidence: High.** Start here; smallest safe surface.
- B) Each tenant (BYO) — fine v2. Medium.
- C) The agent writes + promotes its own — 🟠 Low confidence it's worth it soon (XL surface).
- D) All eventually — true, but sequence A→B→C.

**Q2 — Where do MCP servers run?**
- A) Modal-hosted FastMCP, always-on URL — **my pick. Confidence: Medium-High.** Matches your Python/Modal stack.
- B) In-sandbox ephemeral — good for session-private tools; Medium.
- C) Cloudflare Worker (edge) — viable but splits your MCP runtime across two languages; Low-Medium.

**Q3 — "Push up" means…**
- A) Host at a stable URL — part of it. Medium.
- B) Register in a catalog my sessions auto-load — **my pick. Confidence: Medium-High.** You're nearly there via `mcp-config.ts`.
- C) Shared marketplace — 🔴 not now. High confidence it's premature.
- D) Separate features in order A→B then maybe C — agree.

**Q4 — "Share across everything" is mostly…**
- A) Live multi-viewer — strong, you mostly have it. Medium-High.
- B) Durable shared memory within a tenant — strong, pairs with consolidation. Medium.
- C) Parent↔sub-agents only — narrower; Medium.
- D) **Both A and B, tenant-scoped only — my pick. Confidence: High** (especially the "tenant-scoped only" guardrail).

**Q5 — "Checkpoints" you want…**
- A) Rewind conversation — yes, cheap. Medium-High.
- B) Rewind conversation + filesystem together — nice, L. Medium.
- C) Branch a new timeline — falls out of §3.2; don't build standalone. Medium.
- D) All three — **eventual yes, but my pick is "A now, B/C later."** Confidence: Medium-High.

**Q6 — Which "what else" items light you up?** (your call — I've pre-rated all in §5.) My unsolicited ranking for *value-per-effort*: **i, c, f** (cheap+sellable) → **a, d, j** → **b, e, h** → **g** (only after §3.2).

---

## 8. The trap list — "things I'd love to add but probably shouldn't (yet)"

You flagged that some of these would eat huge time. Here's the explicit "resist for now" set, with why:

| Idea | Why it's a trap *right now* |
|---|---|
| Agent-authored MCP servers (4.1c) | XL: codegen + sandboxed build + security + versioning. A product, not a feature. |
| Cross-tenant MCP marketplace (4.1d) | A separate business. |
| Full time-travel debugger UI (4.3) | Beautiful, premature; needs event-sourcing first anyway. |
| Multi-agent topologies (5g) | Fan-out of an unproven fork primitive = compounding flakiness. |
| Branching UI before snapshot-fork plumbing (4.3) | You'd build the UI for machinery that doesn't exist yet. |

**The discipline:** every one of these is *cool*. None of them sends a proposal or ships your frontend. Park them here; they'll still be cool later.

---

## 9. Suggested order (whenever "later" arrives)

1. **§6 frontend patterns** — *now*, because it's your actual current work.
2. **§3.1 streaming summarizer** — proves the thesis, smallest backend bet.
3. **§5i webhooks + §5c cost governance + §5f HITL gates** — the cheap, sellable cluster.
4. **§4.1a-b curated MCP hosting + auto-inject catalog.**
5. **§4.2 shared layer** (A live sync, then B durable memory) + **§5d consolidation** + **§5e semantic recall**.
6. **§3.2 snapshot-fork** → then **§4.3 cheap checkpoints** → then branching/topologies if ever.

---

## Appendix — Framework research that started this (condensed reference)

How the four agent frameworks handle **memory / storage / multi-tenancy** (the comparison that kicked off the thread):

| | Memory model | Storage abstraction | Multi-tenancy | Notable gap |
|---|---|---|---|---|
| **LangChain DeepAgents** | Short-term = LangGraph state per `thread_id`; long-term = `StoreBackend` (file-based, namespaced) | `BackendProtocol`: State/Filesystem/Store/Composite/Sandbox backends; `CompositeBackend` routes by path prefix | `thread_id` / `user.identity` / `assistant_id` namespaces; LangSmith authz; `FilesystemPermission` deny-rules | **No built-in vector recall** (filename-based memory) |
| **OpenCode** | None semantic — `AGENTS.md` + in-session compaction | Local SQLite (`opencode.db`) + blob store; hierarchical-key `Storage` service | Effectively none in OSS (single basic-auth pw); enterprise adds SSO + R2 | No cross-session memory, no namespacing, thin plugin extension surface |
| **OpenAI Agents SDK** | `Session` (message log) + sandbox `MEMORY.md` (long-term) | `SessionABC` protocol (4 methods); SQLite/SQLAlchemy/Redis/Mongo/Dapr/Encrypted backends | `session_id` per user + `context` object for identity | **No built-in vector recall** (BYO vector store as a tool) |
| **Cloudflare Agents** | DO `this.state` + colocated SQLite (`this.sql`) | Durable Object embedded SQLite (10GB) + D1 + R2 + KV + Vectorize | **DO-per-tenant = isolation by architecture** (`getAgentByName`) — strongest guarantee | You assemble the memory tiers yourself |

**The convergence:** all four reduce to the same spec — *a thin storage protocol + namespacing by (tenant, scope) + an optional consolidation pass + (usually BYO) semantic search.* **Your stack already is the Cloudflare row** (DO-per-session + D1 + Modal + R2-capable), which is why building DeepAgents-grade memory on top of it is a matter of *assembling* primitives you have, not importing a framework.

### Source links
- DeepAgents (JS): [frontend/sandbox](https://docs.langchain.com/oss/javascript/deepagents/frontend/sandbox) · [memory#how-memory-works](https://docs.langchain.com/oss/javascript/deepagents/memory#how-memory-works) · [context-engineering#complete-system-prompt](https://docs.langchain.com/oss/javascript/deepagents/context-engineering#complete-system-prompt)
- DeepAgents (Python): [overview](https://docs.langchain.com/oss/python/deepagents/overview) · [backends](https://docs.langchain.com/oss/python/deepagents/backends) · [comparison](https://docs.langchain.com/oss/python/deepagents/comparison)
- OpenCode: [SDK](https://opencode.ai/docs/sdk/) · [server](https://opencode.ai/docs/server/) · [plugins](https://opencode.ai/docs/plugins/)
- OpenAI Agents SDK: [sessions](https://openai.github.io/openai-agents-python/sessions/) · [memory ref](https://openai.github.io/openai-agents-python/ref/memory/)
- Cloudflare: [Agents](https://developers.cloudflare.com/agents/) · [DO SQLite storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) · [Vectorize](https://developers.cloudflare.com/vectorize/)
- Internal: `docs/references/04-bridge-communication.md` · `packages/modal-infra/src/sandbox/manager.py` (`take_snapshot`, `restore_from_snapshot`) · `src/lib/mcp-config.ts` · `docs/consumer-saas-example.md`

---

*End of capture. Nothing here is committed work — it's a rated menu. Come back when the frontend ships and the pipeline has paying clients.*
