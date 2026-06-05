> Status: Proposed design (authored 2026-06-05)

# Data Plane Failure-Mode and Effects Analysis (FMEA)

## 1. Where Problems Happen — Overview

The current data plane has exactly **one permanent-ish actor** (the DO, `src/do/session-do.ts`) and **everything else inside the ephemeral sandbox**. The bridge (`packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bridge.py`, ~2100 lines) is a Python WebSocket client that lives inside a Modal container with a hard 2h timeout. The supervisor (`entrypoint.py`, ~1700 lines) runs side-by-side and restarts the bridge/OpenCode on crash — but giving up kills the whole sandbox. The DO hibernates when idle and holds all per-event data in SQLite. Postgres gets a best-effort terminal-only snapshot.

```
 Client WS             DO                         Sandbox (Modal container)
   │                   │                              │
   │──── WS connect────▶   accepts, tags="client"      │
   │                   │                              │
   │                   │   spawnSandbox()              │
   │                   │──── Modal API ──────────────▶ │  (manager.py:429-434)
   │                   │                              │
   │                   │◄──── WS connect ──────────────│  bridge._connect_and_run()
   │                   │  tags="sandbox", ping/pong    │  (bridge.py:351-355)
   │                   │  heartbeat every 30s           │
   │                   │                              │
   │                   │◄── event stream (WS) ────────│  bridge._send_event()
   │◄── relay events ──│                              │
   │                   │  persistEvent() → SQLite       │
   │                   │  (session-do.ts:740-758)       │
   │                   │                              │
   │                   │  alarm() watchdog              │
   │                   │  (session-do.ts:804-865)      │
   │                   │                              │
   │  ┌─ terminal ────│──── flushRunToPostgres() ────│  (session-do.ts:1293-1362)
   │  │   transition   │  (best-effort, waitUntil)     │
   │  │                │                              │
   │  └─ abnormal ───│  DO hibernates/reclaimed        │
   │      death       │  → SQLite gone → run lost       │
   │                   │                              │
   │  supervisor       │                              │  entrypoint.py monitors
   │  (entrypoint.py)  │                              │  5-restart limit
   │                   │                              │  /sandbox/{id}/error
   │                   │                              │  (route DOES NOT EXIST)
```

**Key insight**: The bridge's death = the sandbox's death = all data in DO SQLite is the only copy until `flushRunToPostgres` fires. The DO is the only actor that lives across sandbox restarts, but it hibernates and its SQLite is reclaimed by CF.

---

## 2. FMEA Table

| # | Trigger | Mechanism (file:line) | Blast radius | Detected today? (how / latency) | Prevention (post-decoupling) | Residual risk |
|---|---|---|---|---|---|---|
| **FM1** | Modal 24h sandbox ceiling / configured 2h timeout | `manager.py:52` `DEFAULT_SANDBOX_TIMEOUT_SECONDS=7200`. Sandbox dies → bridge, OpenCode, everything in it dies with it. DO sees no heartbeat → stale after `STALE_HEARTBEAT_MS` (60s). | **Partial data loss.** Events in DO SQLite survive until DO reclaimed; PG flush only at terminal transition — if no clean `execution_complete` fires, the flush never happens (inactivity path fires only after `INACTIVITY_MS` 30min). | Yes by watchdog alarm (`session-do.ts:826-830`). Latency: up to 60s stale-heartbeat window. | Controller detects sandbox timeout before expiry via provider status API; triggers proactive snapshot + respawn. | Snapshot-from-different-provider may have incompatible image format. |
| **FM2** | Bridge crashes > `MAX_RESTARTS` (5) | `entrypoint.py:57,969-985`. Supervisor gives up, sets `shutdown_event`, exits the whole sandbox. Fatal error POSTed to `{controlPlane}/sandbox/{id}/error` (`entrypoint.py:1072-1077`) — **that route does NOT exist** in `src/index.ts` or `routes/` (verified: zero matches). | **Total data loss.** No terminal transition → no PG flush. DO learns only via heartbeat staleness (60s) or connecting timeout (30s on reconnect). Error message is silently dropped. | Yes indirectly via heartbeat staleness + connecting timeout. Latency: up to 60s (stale heartbeat) or 30s (abnormal WS close → connecting timer). The fatal error POST is fire-and-forget into a 404 black hole — no detection through that path. | Controller runs bridge logic (not inside sandbox). Bridge crash becomes a caller-side retry on the controller, not a sandbox death. OpenCode death (FM3) also becomes survivable. | Controller itself must be made durable (T1/T2 choice). |
| **FM3** | OpenCode crashes > `MAX_RESTARTS` (5) | `entrypoint.py:931-940` — nukes the session even if bridge is healthy. Supervisor calls `_report_fatal_error` and `shutdown_event.set()`, terminating bridge too. | **Total data loss** (same as FM2). Bridge was healthy but gets killed because one subprocess hit its restart limit. | Same indirect detection via heartbeat/staleness. The error report is also into the same black-hole route. | OpenCode runs behind a `CodingAgent` interface outside the sandbox. Its crash is a controller-side prompt-retry, not a sandbox kill. | OpenCode's HTTP server must be stateless enough to survive reconnect. |
| **FM4** | DO reconnect window (30s) < bridge backoff to max (~62s) | DO arms `CONNECTING_TIMEOUT_MS=30s` on abnormal WS close (`session-do.ts:36,786`). Bridge retries at 2,4,8,16,32,60s (`bridge.py:135-136,294-304`). By retry 5 (~62s), DO has already marked sandbox `failed`. | **False-positive session termination.** A transient network blip puts the DO past `connecting` → `failed` before the bridge completes its exponential backoff. On `failed`, DO stops accepting sandbox WS connections, killing the session permanently. | Yes by `alarm()` (`session-do.ts:820-822`). Latency: 30s. But detection IS the problem: the window is structurally misaligned. | Controller manages reconnection — it can afford a longer connecting timeout (or no timeout, since it's always-on and the provider reports sandbox liveness independently). | If the provider itself drops the sandbox, no timeout change helps; that's a provider-level detection. |
| **FM5** | DO hibernation vs WS ping/pong | Bridge WS lib pings every 20s, timeout 10s (`bridge.py:354-355`). DO is a SQLite DO (hibernatable, `ctx.storage.sql`). When no client WS is connected, CF may hibernate the DO. **Unknown whether CF auto-pongs from the hibernated runtime** — if not, the sandbox sees a ping timeout → drops → reconnect cycle into a potentially still-hibernated DO. | **Connection thrashing.** Sandbox enters tight reconnect loop, burning Modal time and flooding logs. The 30s DO connecting timer may not even arm if the DO is hibernated (alarm might not fire until wake). | No — this is a structural unknown. Must be tested. If CF does NOT auto-pong, the DO wakes on WS message but the ping_timeout (10s) may fire before the DO finishes waking (cold-start + alarm scheduling). | Controller owns the durable WS link to the sandbox (provider tunnel or direct). DO only relays events, not the raw WS. | In T1 (DO as controller), must use `DurableObjectHibernation` WS keepalive or disable hibernation when a sandbox is active. |
| **FM6** | Fatal 4xx classified terminal | `bridge.py:315-334`: 401/403/404/410 → bridge exits with `SessionTerminatedError`, no retry. | **Permanent session death from transient auth/token issues.** A token that expires mid-connection (e.g. GitHub token rotation, run-scoped model key expiry) kills the bridge permanently even if a refresh is possible. | Yes — bridge exits cleanly with code 0 (`entrypoint.py:958-966`), supervisor treats exit-code 0 as "graceful" and sets `shutdown_event`. Detection: DO sees WS close with code 1000/1001, marks sandbox `stopped`. | Token refresh before expiry (the controller can detect > `SAFETY_MARGIN_MS` / 5-minute window and refresh proactively). 404/410 should remain terminal (sandbox gone); 401/403 should trigger token refresh and reconnect. | 404 on restore (sandbox id valid on one provider but not on another after provider swap). |
| **FM7** | No external monitor / orchestrator | When any of FM1–FM6 fires, **nothing** reattaches to a live sandbox or respawns a dead one. Recovery is only client-triggered via DO inactivity path `session-do.ts:832-858` (which marks `reclaimed`). | **Unattended sessions die permanently.** No operator alert, no retry. User must notice and manually restart. | No — the core gap. The DO's alarm fires and handles the local state transition (`failed`/`stale`/`reclaimed`), but there is no out-of-band escalation or re-spawn. | Introduce an Agent Controller that monitors sandbox liveness independently and initiates reattachment or respawn. | Controller's own liveness must be monitored (heartbeat from CF edge or external uptime check). |
| **FM8** | HMAC token replay window (5 min) crossed by clock skew | `modal-auth.ts:61,69`: `maxAgeMs` default 5 min, token contains `timestampMs` HMAC-signed. Age computed as `now - Number(timestamp)`; rejects if `age < -maxAgeMs || age > maxAgeMs`. A Modal worker clock running >5 min ahead/behind of the DO's clock causes all HMAC auth failures (the DO generates the token with `Date.now()`, Modal verifies with its own clock). | **All Modal callbacks fail — image builds, sandbox creation callbacks, environment validation.** The session may still appear running to the client but no callback succeeds. | Yes per-request: `verifyModalToken` returns false → route returns 401. But no escalation. Operators would see "unauthorized" logs on both sides with no indication it's clock drift. | Use NTP-synchronized time sources; reduce `maxAgeMs` only after fixing clock source. Add clock-drift alerting when consecutive HMAC failures have age near the boundary. | If Modal and CF disagree on time by >5min even after NTP, the window must be widened (reducing replay protection). |
| **FM9** | Event buffer overflow eviction | `bridge.py:148` `MAX_EVENT_BUFFER_SIZE=1000`. When WS is down, `_buffer_event` (`bridge.py:477-490`) evicts the oldest non-critical event; if all buffered events are critical, it evicts the oldest critical event. | **Silent data loss.** Non-critical events (token deltas, tool results) are dropped silently. The DO never sees them. For token deltas this is lossless (cumulative_text supersedes), but tool results or intermediate steps are **lost permanently**. | No — eviction is silent (`log.debug`). The DO can't distinguish "bridge couldn't send" from "nothing happened." | Controller receives events directly from OpenCode (HTTP SSE → event stream) — no in-transit buffer. Provider tunnel is the durable link. | If the controller itself needs to buffer during its own reconnect, it must use persistent storage (PG), not a memory buffer. |
| **FM10** | Double-spawn race | `session-do.ts:1762,1948-1950,2088,2442`: `isSpawningSandbox` guard. If `spawnSandbox` is called while already spawning, it returns early (line 1948-1949). The guard is reset in `finally` (line 2442). **If the guard is `true` and the spawn fails, the caller is silently ignored** — no error, no retry. | **Client sees spawn succeed (no error), but no sandbox actually starts.** The DO never enters `connecting` → no connecting timeout arms → session hangs until `INACTIVITY_MS` (30 min) kills it. | No — the guard swallows the second spawn call entirely. Only the `reclaimed` inactivity path (30 min later) would detect the dangling session. | Controller serializes spawn operations with a proper queue and timeouts. | Spawn must be idempotent at the provider level. |
| **FM11** | `cleanupOldMessages` prunes events during active session | `session-do.ts:1748-1760`: keeps `MAX_MESSAGES=1000` most recent messages; deletes `ws_client_mapping` rows older than 24h. Deleted events are gone from DO SQLite permanently. **If `flushRunToPostgres` fires after pruning**, the PG snapshot is incomplete. | **Partial data loss in PG.** The flush `DELETE` + re-INSERT (`session-do.ts:1342-1345`) replaces all events for the run — but `buildRunRecord` reads from SQLite, which has been pruned. PG ends up with fewer events than actually occurred. | No. The flush overwrites (not appends) the PG event log. If a previous flush captured more events, a later flush would *reduce* the event count. | Controller writes events to PG on ingestion (append-only), not at terminal flush. DO SQLite becomes a relay cache, not the source of truth. | Ordering must be guaranteed by monotonic sequence numbers on events. |
| **FM12** | PG flush failure (error swallowed) | `session-do.ts:1355-1360`: `flushRunToPostgres` catches all errors and logs them. `ctx.waitUntil` means the DO doesn't wait for the flush to settle before accepting new events or hibernating. If the DO hibernates before `waitUntil` completes, the fetch might be cancelled. | **Run metadata + events lost from PG.** The DO's alarm or `delete` path may schedule a flush but the DO hibernate/deallocates before the PG write completes. The `waitUntil` promise extends DO lifetime, but CF's `waitUntil` guarantee for DOs may not be as strong as Workers'. | Yes for errors (`log.error` at line 1357), but the error is swallowed at line 1355 — no propagation, no retry, no alert. | Controller owns PG writes directly (always-on service, not `waitUntil`-dependent). Writes are synchronous or queued in PG directly. | PG transient failure during peak load — but a queue (PG itself or sidecar) absorbs this. |
| **FM13** | Sandbox snapshot from different provider on restore | No current abstraction for `SnapshotRef` (see §3 brief). If Modal snapshot `image-xxx` is passed to Daytona's restore API, it fails. The `snapshot_id` stored in DO SQLite (`session-do.ts:681-684`) is Modal-specific. | **Restore fails silently.** DO tries to create a sandbox with a provider-incompatible snapshot id. Provider returns error → spawn fails → circuit breaker trips → session dead. | Yes via circuit breaker (`session-do.ts:1762-1782`): 3 failures in 5 min trips the breaker. But the user sees a dead session with no diagnosis. | `SnapshotRef` is provider-opaque: `{provider, ref, runId, takenAt, reason}`. The adapter rejects a snapshot whose `provider` doesn't match. | Provider migration (e.g. Modal→Daytona mid-project) requires taking a fresh snapshot on the new provider — no cross-provider snapshot conversion. |
| **FM14** | Token rotation / credential expiry mid-run | GitHub installation tokens expire after configurable TTL. `github-token-resolver.ts:13` `SAFETY_MARGIN_MS = 5*60*1000`. The bridge issues a git push (`bridge.py:143` `GIT_PUSH_TIMEOUT_SECONDS=300`). If a push starts before the margin but the token expires during the 300s window, the push fails. | **Git push failure.** The bridge sends `push_error` (a critical event) to the DO. The DO records the error, but cannot retry — no credential refresh path exists inside the sandbox. | Yes — `push_error` is a critical event with ACK (`bridge.py:155-159`). The DO logs it. But recovery requires user action (manual re-push). | Controller refreshes tokens before expiry and re-injects into the sandbox or uses the provider tunnel for git operations (push through controller, not from sandbox). | Sandbox's local git state may diverge if pushes fail midway — snapshot + retry needed. |
| **FM15** | Circuit breaker trip during transient provider outage | `session-do.ts:1762-1782`: 3 consecutive spawn failures trip the breaker for 5 min. A transient Modal API outage (or rate limit) trips the breaker, then the 5-min reset means NO spawns for 5 min even after the provider recovers. | **All session spawns blocked for 5 minutes.** Clients see "spawn failed" or indefinite hang. The DO has no mechanism to half-open the circuit (no probe). | Yes — `isCircuitBreakerOpen()` returns `true`. No alerting outside DO logs. | Controller should use a proper circuit breaker with half-open probe (try one spawn after reset interval; if it works, close the circuit). | Provider-level rate limiting after repeated probes — use `Retry-After` headers. |
| **FM16** | Supervisor self-termination on any subprocess exit-code 0 | `entrypoint.py:958-966`: if bridge exit-code == 0 (including session-terminated error from FM6 where exit is deliberate but supervisor interprets as "graceful"), supervisor sets `shutdown_event` and breaks — killing OpenCode and the entire sandbox. | **Entire sandbox killed by a clean bridge exit.** If the bridge exits because it detected a fatal 4xx (FM6), the supervisor tears everything down including a perfectly healthy OpenCode process. | Yes — supervisor logs `bridge.graceful_exit` (line 962). But by the time anyone reads it, the sandbox is dead. | Controller runs bridge logic; sandbox runs only OpenCode. OpenCode doesn't die when the bridge exits. | OpenCode's own exit after prolonged inactivity (should be a snapshot trigger, not a kill). |
| **FM17** | SSE inactivity timeout vs long-running prompts | `bridge.py:137` `SSE_INACTIVITY_TIMEOUT=120.0`. If OpenCode produces no SSE events for 120s (e.g. long tool execution, slow model reasoning), the bridge fires a noop SSE event. But `bridge.py:145` `PROMPT_MAX_DURATION=5400.0` (90 min) — if the entire prompt takes >90 min, the bridge terminates. | **Long-running prompts killed at 90 min.** The DO receives an `execution_complete` with `success:false`. The client sees the prompt fail after 90 min with no way to extend. | Yes — `PROMPT_MAX_DURATION` is a hard constant; `execution_complete` with `success:false` is sent. | Controller can set or negotiate prompt duration based on model policy (`maxRuntimeSeconds` from `agent-run-contract.ts`). The controller owns the timeout, not the bridge. | Model provider may have its own timeout (independent of the controller's). |

---

## 3. Data-Loss Analysis

### Where per-event data lives TODAY

The **only** authoritative store for per-event data (token, tool_call, reasoning, tool_result events) is the DO's SQLite database:

- **`session-do.ts:740-758`** (`persistEvent`): Every event from the bridge is written to the `events` table. `INSERT OR IGNORE` with a partial-unique index on `ack_id` deduplicates critical events; non-critical events (ack_id NULL) are never constrained and always inserted.
- **`session-do.ts:1748-1760`** (`cleanupOldMessages`): Messages table is pruned to `MAX_MESSAGES=1000`; events table is NOT pruned by this method, but the DO's SQLite storage itself has a soft limit (`ctx.storage.sql` storage quota for the DO).

### PG flush path

Postgres gets a **best-effort terminal-only snapshot**:

| Flush trigger | Call site | Status | Coverage |
|---|---|---|---|
| `execution_complete` | `session-do.ts:710-712` | `waitUntil`, errors swallowed | Covers successful completions |
| User stop (`POST /stop`) | `session-do.ts:1652-1653` | `waitUntil`, errors swallowed | Covers manual stops |
| Session delete (`DELETE /session`) | `session-do.ts:1072` | await-ed (HTTP response waits), errors swallowed | Covers explicit cleanup |
| Inactivity watchdog (no clean terminal) | `session-do.ts:855` | `waitUntil("reclaimed")`, errors swallowed | "Last resort" — the only path for abnormal deaths |
| `RUN_FLUSH_DISABLED === "1"` | `session-do.ts:1307` | Skip entirely | Test mode — legitimate |

**Critical gap**: The `flushRunToPostgres` method (`session-do.ts:1293-1362`) does a **replace** — it `DELETE`s all existing `agentRunEvents` for the `runId` and re-INSERTs (`session-do.ts:1342-1345`). This means:
- A later flush can *reduce* the event count vs an earlier one (if `cleanupOldMessages` has pruned SQLite data between flushes).
- Only one status value is stored (the last `onConflictDoUpdate` wins).

### Data loss on each abnormal-death path

| Death path | DO SQLite survives? | PG has the run? | Events in PG? | Data loss |
|---|---|---|---|---|
| Modal sandbox timeout (FM1) | Yes (DO still alive) | Only if inactivity watchdog fires after `INACTIVITY_MS` (30 min) | Partial — only if flush happened | **Possible total loss** if DO reclaimed before inactivity fires |
| Bridge max restarts (FM2) | Yes | Same as FM1 | Same | **Possible total loss** |
| OpenCode max restarts (FM3) | Yes | Same as FM1 | Same | **Possible total loss** |
| DO reclaimed by CF | **Gone** | Only if flush ran before reclamation | Whatever flush captured | **Total loss** of non-flushed events |
| DO hibernation + data loss | **Gone** on next cold start (hibernation preserves SQLite) | Only if flush ran | Whatever flush captured | **No loss during hibernation** (CF persists SQLite), loss on complete reclamation |
| Operator force-stop | Yes | `flushRunToPostgres("stopped")` runs inline | Full snapshot at stop time | **No loss** (explicit flush before response) |

### How the §5 event-sink fixes this

The brief's §5 proposes writing events to PG on **ingestion**, not at terminal flush:

1. DO receives event → writes to SQLite (fast, local) AND enqueues to PG write (via Hyperdrive or a PG-backed queue).
2. The monotonic sequence number ensures ordering even if events arrive out of order on reconnect.
3. PG becomes the source of truth from the first event onward.
4. Terminal flush becomes a no-op status update only — no bulk event copy.
5. If the DO is reclaimed, at most one in-flight event is lost (the one being written when the DO dies). The client can replay from PG.

---

## 4. Timeout / Window Misalignment Table

Every timeout constant on both sides, with dangerous interactions flagged.

### Bridge side (`bridge.py`)

| Constant | Value | File:line | Purpose |
|---|---|---|---|
| `HEARTBEAT_INTERVAL` | 30.0 s | `bridge.py:134` | Sends `{"type":"heartbeat"}` every 30s over WS |
| `RECONNECT_BACKOFF_BASE` | 2.0 s | `bridge.py:135` | First reconnect delay = 2s |
| `RECONNECT_MAX_DELAY` | 60.0 s | `bridge.py:136` | Backoff capped at 60s |
| `RECONNECT sequence` | 2,4,8,16,32,60,60… | `bridge.py:294-304` | Cumulative: 2,6,14,30,62,122s… |
| `ping_interval` | 20 s | `bridge.py:354` | WebSocket protocol-level ping interval |
| `ping_timeout` | 10 s | `bridge.py:355` | WebSocket pong expected within 10s |
| `SSE_INACTIVITY_TIMEOUT` | 120.0 s | `bridge.py:137` | No SSE from OpenCode → send noop event |
| `PROMPT_MAX_DURATION` | 5400.0 s (90 min) | `bridge.py:145` | Total prompt execution wall-clock limit |

### Supervisor side (`entrypoint.py`)

| Constant | Value | File:line | Purpose |
|---|---|---|---|
| `MAX_RESTARTS` | 5 | `entrypoint.py:57` | Max bridge/opencode restarts before giving up |
| `BACKOFF_BASE` | 2.0 s | `entrypoint.py:58` | Restart backoff base |
| `BACKOFF_MAX` | 60.0 s | `entrypoint.py:59` | Restart backoff cap |
| `RESTART sequence` | 2,4,8,16,32,60… | `entrypoint.py:943,987` | Same exponential as bridge reconnect |

### DO side (`session-do.ts`)

| Constant | Value | File:line | Purpose |
|---|---|---|---|
| `EXECUTION_TIMEOUT_MS` | 300,000 ms (5 min) | `session-do.ts:34` | Stuck message execution guard |
| `INACTIVITY_MS` | 1,800,000 ms (30 min) | `session-do.ts:35` | No client activity → snapshot/cleanup |
| `CONNECTING_TIMEOUT_MS` | 30,000 ms (30 s) | `session-do.ts:36` | Wait for sandbox WS after abnormal close |
| `STALE_HEARTBEAT_MS` | 60,000 ms (1 min) | `session-do.ts:37` | No heartbeat → sandbox marked stale |
| `MAX_MESSAGES` | 1000 | `session-do.ts:38` | Message queue cap (cleanupOldMessages) |
| `CIRCUIT_BREAKER_THRESHOLD` | 3 failures | `session-do.ts:1764` | Max spawn failures before breaker opens |
| `CIRCUIT_BREAKER_RESET_MS` | 300,000 ms (5 min) | `session-do.ts:1765` | How long breaker stays open |

### Modal side

| Constant | Value | File:line | Purpose |
|---|---|---|---|
| `DEFAULT_SANDBOX_TIMEOUT_SECONDS` | 7200 s (2 h) | `manager.py:52` | Hard sandbox lifetime ceiling |

### Dangerous interactions

| Interaction | Window A | Window B | Gap | Consequence |
|---|---|---|---|---|
| **DO connecting timeout vs bridge reconnect backoff** | 30s (`CONNECTING_TIMEOUT_MS`) | ~62s (cumulative to retry 5) | DO times out 32s before bridge's 5th retry | **FM4**: DO marks sandbox `failed` while bridge is still trying to reconnect |
| **WS ping/pong vs DO hibernation** | 20s ping interval / 10s pong timeout | Unknown (CF hibernation behavior) | Not quantified — CF may not auto-pong when DO hibernates | **FM5**: Bridge sees ping timeout → drops WS → reconnect into possibly still-hibernated DO |
| **Heartbeat interval vs stale heartbeat detection** | 30s (bridge sends heartbeat) | 60s (`STALE_HEARTBEAT_MS`) | 30s margin — safe by design IF heartbeats arrive | None currently; but if the bridge sends heartbeats that don't reach the DO (WS backpressure, queue), the DO kills a live sandbox after 60s |
| **HMAC token max age vs Modal callback latency** | 5 min (`maxAgeMs`) | Unknown (modal callback setup time) | If image build + callback round-trip > 5 min, auth fails | **FM8**: All Modal callbacks silently fail |
| **PROMPT_MAX_DURATION vs EXECUTION_TIMEOUT_MS** | 5400s (bridge kills prompt) | 300s (DO kills stuck message) | DO's 5 min fires first → DO marks message failed; bridge continues until 90 min | Mismatch is benign (DO's shorter timeout dominates), but the bridge's 90-min kill is ineffective (the DO already declared failure) |
| **Sandbox timeout (2h) vs inactivity cleanup (30min)** | 7200s (Modal kills sandbox) | 1800s (DO cleans up) | DO would reclaim via inactivity (30min idle) before the 2h timeout — for idle sessions | Safe by design for idle; dangerous for busy sessions that just happen to hit the 2h ceiling (FM1) |
| **Bridge restart backoff (supervisor) vs DO connecting timeout** | 2-60s (supervisor restarts bridge) | 30s (DO wait for new WS) | If bridge crashes and restarts within 30s, DO reconnection succeeds; if backoff pushes past 30s, same gap as FM4 | Covered by FM4 — same root cause |
