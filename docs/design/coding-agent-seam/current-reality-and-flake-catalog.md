# CodingAgent Seam — Current Reality & Flake Catalog

> **Status:** Code-grounded reference (2026-06-05). Companion to the proposed `CodingAgent`
> interface in `../sandboxes-and-snapshots/decoupled-architecture.md` §4 and the `FakeCodingAgent`
> contract suite in `../sandboxes-and-snapshots/testability.md` §4. This doc maps **what exists
> today** and **every flakiness source** in the live OpenCode integration, so the hardening pass
> targets reality, not the idealized interface. External research (OpenCode protocol, swap
> targets, reliability/testability patterns) lands separately and is referenced where relevant.

The goal: bring the **CodingAgent seam** (the thing that turns a coding agent's stream into the
DO's normalized events) to the same reliability / local-testability / clarity / **zero-flakiness**
bar the sandbox-provider seam now meets.

---

## 1. The seam today (both sides of the wire)

There is **no `CodingAgent` interface yet** — OpenCode is hardwired. The seam is an implicit wire
protocol with a **producer** and a **consumer**, coupled only by reading both files:

| | File | Role |
|---|---|---|
| **Producer** | `packages/sandbox-runtime/.../bridge.py` | Subscribes to OpenCode SSE, POSTs the prompt, **normalizes** OpenCode events → wire events |
| **Consumer** | `src/do/session-do.ts:processSandboxEvent` (:588) | Persists (dedup by `ackId`), broadcasts to clients, drives cost/usage/terminal-flush |
| **(stale) types** | `packages/sandbox-runtime/.../types.py` | Pydantic event classes that **do not match the live wire** (see §3) |

### The actual wire vocabulary (producer → consumer)

Emitted by `bridge.py` and handled by `processSandboxEvent`:
`heartbeat`, `token` (cumulative full text), `reasoning`, `tool_call` (carries `status` +
`output`), `step_start`, `step_finish` (cost/tokens), `artifact`, `push_complete`,
`snapshot_ready`, `execution_complete`, `error`, `smoke_test`, `ack`, `provider_auth_error`,
`file_put_ack`.

### How a prompt actually flows (the fragile dance)

```
DO sends {type:"prompt", messageId, content, model, reasoningEffort, author}
  → bridge._handle_prompt
     → configure git identity, ensure OpenCode session
     → _stream_opencode_response_sse:
          1. OpenCodeIdentifier.ascending("message")  → user msg id that sorts AFTER prior ones
          2. open  GET /event           (SSE subscribe)
          3. POST  /session/{id}/prompt_async   (start generation)   ← race: see FLAKE-8
          4. for each SSE event: filter by sessionID + parentID, transform part → wire event
          5. terminate on session.idle OR session.status{idle}       ← FLAKE-1
          6. _fetch_final_message_state  (reconcile any text the stream missed)
     → emit execution_complete {success}
```

The consumer treats `token`/`reasoning` `content` as **cumulative full text** (each event
supersedes the last), which is why a re-emit with a *different* part id renders as a duplicate
(FLAKE-10).

---

## 2. Why this is the flake epicenter

`_stream_opencode_response_sse` is a ~450-line stateful translator tightly coupled to OpenCode's
**undocumented** event ordering and ID semantics. It carries at least six load-bearing
assumptions about OpenCode internals, any of which silently degrade to **empty / duplicated /
truncated output** rather than a clean error. Catalogued in §4.

---

## 3. Contract clarity gap (the "ease of understanding" problem)

`types.py` is **stale/aspirational** and actively misleads:
- `TokenEvent` declares `content` + `message_id` (snake_case) — the wire uses **`messageId`**
  (camelCase). `ToolCallEvent` uses `call_id`; the wire uses **`callId`**.
- `ToolResultEvent` and `GitSyncEvent` are defined but the **streaming path never emits them** —
  tool results are folded into the `tool_call` event's `output`/`status`, and `git_sync` is not
  produced by the SSE loop. They are dead types.
- The real contract lives implicitly in `handle_part` / `_transform_part_to_event` (producer) and
  the `switch` in `processSandboxEvent` (consumer), "documented" only by the DO's comment
  *"kept in parity with the bridge wire contract (see … DEVIATIONS.md)."*

**There is no single source of truth for the agent→DO event schema.** This is the first thing the
hardening pass fixes: a shared, validated `AgentEvent` schema (the §4 interface's `{kind,
messageId, seq, payload}`) that both sides import, retiring the stale pydantic types.

---

## 4. Flake catalog (each is a real silent-degradation path)

> File refs are `bridge.py` unless noted. "Silent" = degrades output without raising.

| # | Flake | Where | Failure mode | De-flake direction |
|---|---|---|---|---|
| **F1** | **Dual terminal event** — stream ends on EITHER `session.idle` OR `session.status{idle}` | :1479, :1499 | If OpenCode's version emits neither (vocabulary drift), the prompt only ends via the 120 s SSE-inactivity or 5400 s max-duration timeout — looks like a hang | One canonical terminal detector; treat both as aliases behind a single `isTerminal(event)`; add a fast "assistant message finished" fallback |
| **F2** | **parentID + ascending-ID correlation** — accept assistant msgs only if `parentID == ourAscendingId` | :1161, :1346; ID gen :77-102 | If OpenCode changes ID semantics, or the 48-bit counter mask (`& 0xFFFFFFFFFFFF`) or per-ms `_counter` assumption breaks, **all** events are filtered out → empty response | Correlate on the server-assigned response id from the prompt POST if available; treat parentID as a hint, not a gate; assert non-empty output or surface an explicit error |
| **F3** | **Empty-id delta keying** — `message.part.delta` carries empty `part.id`/`messageID`, so state is keyed on a single mutable `current_part_type`/`current_part_id` | :1394-1477 | Assumes exactly one in-flight assistant part; interleaved text/tool/subtask parts can mis-key a delta onto the wrong part | Key deltas by the most-recent `message.part.updated` part id per (session,message); never a single global mutable |
| **F4** | **Throttle clips reasoning** — 200 ms `TOKEN_DELTA_THROTTLE_MS` shares one `last_token_emit_ms` clock across token AND reasoning | :153, :1467-1477 | A short reasoning burst right after a token emit is dropped until the final reconcile; comment admits "can get clipped" | Separate emit clocks per wire-type (token vs reasoning); or emit-on-flush per part |
| **F5** | **Silent pending-part drop** — parts before message authorization buffer up to `MAX_PENDING_PART_EVENTS=2000`, then drop | :147, :1195-1208 | If authorization never arrives (F2 mismatch), up to 2000 parts vanish; only one debug log | Bound + **surface** the drop as an error event; tie buffering lifetime to a deadline, not just a count |
| **F6** | **Compaction mid-stream** — after `session.compacted`, parentID changes; code switches to "accept all non-summary assistant msgs" | :1553-1560, :1362 | The window between compaction firing and the flag flipping can mis-accept/mis-order; relies on `info.summary is True` to exclude the summary | Make compaction a first-class state transition with an explicit re-correlation step |
| **F7** | **Child/sub-task discovery (3 paths)** — `session.created` parentID, task-tool metadata, `message.updated` | :1313, :1411, :1379 | A child discovered late buffers/drops its early parts; parent vs subtask event ordering not guaranteed | Single discovery path keyed off the task tool's authoritative child id; order by seq, not arrival |
| **F8** | **Subscribe-vs-prompt race** — opens `/event` SSE then POSTs `prompt_async` | :1278 then :1289 | If generation starts before the SSE subscription is live, the first events can be missed | Confirm SSE readiness (server.connected) before POST, or use a resumable/replayable event cursor |
| **F9** | **SSE inactivity timeout vs slow providers** — 120 s default, reset per `aiter_text` chunk | :137, :1276, :1583 | A slow/長-thinking model with >120 s between chunks is killed mid-generation unless `BRIDGE_SSE_INACTIVITY_TIMEOUT` tuned | Heartbeat the stream independent of token cadence; distinguish "model thinking" from "connection dead" |
| **F10** | **Final-reconcile duplicate** — `_fetch_final_message_state` re-emits text longer than sent, keyed by `part_id` | :1611-1723 | If part ids differ between stream and final fetch, the consumer (which treats `token` as cumulative) renders a **duplicate** full message | Reconcile against the same part-id space the stream used; or send a terminal "final text" event the consumer treats as authoritative, not additive |

### Cross-cutting
- **No per-message sequence number.** Ordering/exactly-once rely on the dedup key
  `eventType:messageId` (critical events only) + the consumer's `INSERT OR IGNORE`. Non-critical
  `token`/`reasoning` deltas have **no seq**, so a reconnect mid-stream can reorder them. The §4
  `AgentEvent.seq` (monotonic per message) is the fix and must be threaded producer→consumer.
- **Failure is logged at `info`/`warn`, not `error`** (`execution.complete success:false` +
  `prompt.provider_error`) — so flakes are easy to miss in logs (matches `docs/debugging.md`).

---

## 5. What hardening will target (Phase 2)

1. **Shared `AgentEvent` schema** — one validated contract (JSON-Schema / Zod + pydantic
   generated from it) both sides import; retire stale `types.py` classes. Closes §3.
2. **Per-message `seq`** — monotonic counter threaded producer→consumer; ordering/exactly-once by
   `(messageId, seq)` instead of best-effort dedup keys. Closes the cross-cutting gap.
3. **Deterministic terminal detection** — one `isTerminal()` behind which F1's aliases hide.
4. **Recorded-SSE replay + golden transform tests** — capture real OpenCode `/event` transcripts;
   assert the normalized output is byte-stable. Catches F3/F4/F6/F7/F10 regressions deterministically.
5. **`FakeCodingAgent` with adversarial orderings** — out-of-order parts, missing ids, dual
   terminal events, compaction mid-stream, sub-task error, slow-provider gap. Each catalogued
   flake gets a failing test first, then the fix.
6. **Surface silent drops** (F5) and **assert non-empty output** (F2) — turn silent degradation
   into explicit, observable errors.
7. **Extract the OpenCode adapter** behind the `CodingAgent` interface so the swap targets (Claude
   Agent SDK, Codex, aider, crush — see external research) are adapters, not rewrites.

The ordering mirrors the sandbox work: **understand → contract → deterministic tests → fix each
catalogued flake → extract the seam.**

---

## 6. External research findings (verified 2026-06-05, 24/25 claims survived 3-vote)

### 6.1 OpenCode protocol — the REST surface is pinnable, the SSE is NOT
- `opencode serve` (default `127.0.0.1:4096`) publishes an **OpenAPI 3.1 spec at `/doc`** and
  documents sync `POST /session/:id/message` (returns `{info, parts}`) vs fire-and-forget
  `POST /session/:id/prompt_async` (204) — confirms the bridge's architecture.
- **Critical for conformance testing:** the OpenAPI spec rigorously types the **REST** surface but
  is **weak on the SSE event payloads** (`message.part.delta`/`updated`) — exactly the fragile
  zone. **A contract test built only off `/doc` will NOT pin the event shapes.** Those must be
  pinned by **recorded fixtures + golden snapshots**, not the schema. This is the single most
  important testing insight.
- **Behavioral bug to defend against:** `prompt_async` can return **524 behind proxies** (issue
  #16180) because the 204 is wrapped in Hono's `stream()` helper — handle it, don't trust 204.

### 6.2 Swap landscape — favorable, with one opaque outlier
| Agent | Headless mode | Stream schema | Fits `CodingAgent`? |
|---|---|---|---|
| **Claude Code** | `--output-format stream-json --verbose --include-partial-messages` | typed: `system`/`stream_event`/`assistant`/`result`; deltas at `delta.type=='text_delta'`; tools via `input_json_delta`; `result.total_cost_usd` | ✅ clean |
| **Codex** | `codex exec --json` (JSONL) | `thread.started`/`turn.started`/`turn.completed`(usage)/`turn.failed`/`item.*`/`error` | ✅ clean — explicit turn + error |
| **Crush** | `crush run --format json` | `step_start`/`text`/`step_finish`(cost/tokens) (flag spelling version-fragile) | ✅ mostly |
| **Aider** | `--message` one-shot only | **none** — no JSON/event schema; Python `Coder` API explicitly unsupported | ⚠️ **opaque run-to-completion adapter only** (leaks reasoning, tools, tokens) |

**LCD across all of them** = the team's existing model: turn boundaries (`step_start`/`step_finish`)
+ text deltas + `tool_call` + a **distinct completion-with-usage** + a **distinct error** event.
The wire protocol is already the right shape. **Leaks** (per-agent): reasoning, sub-agents/child
sessions, tool-approval gating, cost granularity — surface these explicitly, don't average them away.

### 6.3 Target shape, validated by OpenHands' production SDK
OpenHands models all agent activity as an **immutable, append-only event log** — the single
integration point — with a typed taxonomy (`ActionEvent`/`ObservationEvent`/`MessageEvent`/
`AgentErrorEvent`), `LLMConvertibleEvent` split from internal events, and `ConversationState` as
the **only** mutable component (enabling deterministic replay/resume from `base_state.json`). This
directly validates the proposed `CodingAgent` interface and prescribes the fixes:
- **per-event `id` + `seq` + immutability** → replaces the ascending-ID/parentID reconstruction (**F2/F3**)
- **a distinct `AgentErrorEvent`** (scaffold errors, separate from model output) → the reliable
  terminal/error signal (**F1**), and the place to surface dropped parts instead of silently
  dropping them (**F5**)
- **compaction as a first-class `Condensation` event**, not an implicit mid-stream parentID
  rewrite (**F6**) — adopt this pattern directly.

### 6.4 Flake → validated fix (the hardening map)
| Flake | Validated fix |
|---|---|
| F1 dual terminal | one `isTerminal()`; treat duals as idempotent (accept-first, ignore-second); prefer a single distinct completion + distinct error event |
| F2 parentID/ascending-ID | explicit per-event `id`+`seq` from an immutable event model; parentID is a hint, not a gate |
| F3 empty-id delta keying | key on stable `(messageId, partIndex)`, never a global mutable cursor; reconcile vs final canonical state |
| F4 shared throttle clock | separate emit clocks per event kind (token vs reasoning) |
| F5 silent pending-part drop | a back-pressure cap MUST emit an error event; never drop silently |
| F6 compaction parentID | model compaction as a first-class event with explicit re-correlation |
| F7 child-session discovery | explicit `sessionId`/`parentSessionId` per event; order by `seq`, not arrival |
| F10 final-reconcile dup | reconcile in the same part-id space; send an authoritative "final" the consumer replaces (not appends) |

### 6.5 Testability stack (high confidence, no API key)
1. **Record/replay:** `llmock`/`aimock` capture **per-frame arrival timestamps** (preserve TTFT +
   inter-frame cadence) → the right primitive to exercise the throttle/coalescing logic (F4)
   without flakiness; `vcrpy` cassettes for the bridge's own HTTP calls (deterministic, offline).
   *Caveat:* vcrpy's quirk is request-**matching** of streaming bodies, not replay determinism —
   use a lenient `match_requests_on` and verify SSE bodies record correctly; a purpose-built
   SSE-transcript recorder may be needed for the FakeCodingAgent fixtures.
2. **Golden-file snapshot test** the normalization transform (input agent events → output
   normalized events) — schema drift shows up as a diff. This is what pins the SSE shapes the
   OpenAPI spec can't (§6.1).
3. **`FakeCodingAgent`** emitting scripted adversarial orderings (out-of-order parts, missing/empty
   IDs, dual terminal, compaction mid-stream, sub-task error) — one failing test per catalogued flake.
4. **Property/fuzz** the SSE parser.
5. **Contract tests** pin the **REST** surface to OpenCode's OpenAPI 3.1; the **SSE** surface is
   pinned by 1-2, not the schema.

### 6.6 Open questions (re-confirm against a captured transcript)
- The exact field population of the team's pinned OpenCode version (`part.id`/`messageID`,
  `session.idle` vs `session.status{idle}`) — a captured transcript diffed against `/doc` resolves
  the stable-vs-fragile boundary. **This is the first artifact to capture.**
- How each agent represents **sub-agent/child-session interleaving** — does the normalized stream
  need an explicit `sessionId`/`parentSessionId` per event (likely yes, per F7)?
- The **resume/reconnect** contract on mid-stream SSE disconnect — does any agent support resuming
  from a last-seen event id, or must the consumer always re-derive from a durable log?
