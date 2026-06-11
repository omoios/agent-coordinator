# ACP over a durable transport — integration design (cross-agent handoff)

> **Status: DRAFT for review.** The authoritative design for adopting ACP as the
> agent↔control-plane wire **without losing the reconnect-resume durability** the
> system depends on. Hand this to: the **acp-client / sandbox-bridge** agent, the
> **DO-integration** agent, and the **sandbox-runtime / Modal-minimal** agent.
>
> Supersedes the loose mappings in `acp-client-summary.md` and the ACP-mapping
> chat notes where they conflict with this doc (two specific corrections in §3).
> Reads with: `acp-ws-agent-integration.md` (the agent-transport seam),
> `docs/decisions/sprints/epic-04-local-process-sandbox.md` (the durable transport
> we already built), `bridge-protocol.generated.ts` (the frozen wire we're
> generalizing), `.opencode/rules/multi-tenant-invariants.md` (isolation — unchanged).
>
> **START AT §0** — it is what makes this doc *binding* rather than advisory: the
> system-integration wiring, the inter-agent seam contract, and the gate each rule
> must ship with. A task is not done until its gate is red-on-violation (§0.4–§0.5).

---

## 0. System integration + self-enforcement — READ FIRST

> **The rule that makes this doc binding:** following prose is *trust*; a red gate
> is *proof*. **Every load-bearing rule below ships WITH a gate that goes red when
> it is violated.** If you implement a rule but don't gate it, you haven't finished
> the rule — you've written a suggestion. Do not mark a task done until its gate
> exists and a deliberately-introduced violation makes it red (§0.4).

### 0.1 How a prompt flows through the EXISTING system (where new pieces slot in)

You are not building a new pipeline — you are replacing two boxes inside the one
that exists. NEW = `[brackets]`; everything else is already built and must keep working.

```
chat client ──WS──▶ DO route (auth, resolveContext)
                      │
                      ▼
                FIFO message queue  (messages table · processMessageQueue — the ONLY dispatcher)
                      │
                      ▼
                DoAgentController.prompt()                       ← constructed in the composition root
                      │
                      ▼
                [AcpClient]  ──ACP──▶  [durable transport L2]  ──WS──▶  sandbox shim ── stdio ── opencode acp
                      ▲                        ▲ (dedupe inbound, resend criticals)
                      │ onSessionUpdate        │
                      ▼                        │
                EventSink.append(runId,seq) ◀──┘   (SqlEventSink — durable, monotonic)
                      │
                      ▼
                DoEventBroadcaster ──WS──▶ chat client
                      ▲
                heartbeat watchdog · alarms · flushRunToPostgres(terminal)   ← KEEP, NOT ACP
```

Hard wiring facts you must honor:
- The **message queue** (`processMessageQueue`) stays the only dispatcher. ACP `prompt`
  is driven from it, not from a new path.
- Events reach chat **only** via `EventSink.append` → `DoEventBroadcaster`. Do not invent
  a second broadcast path.
- `heartbeat`, alarms, terminal flush-to-Postgres, Modal `snapshot`/`push` are **NOT**
  `session/update`s — keep them on their existing non-ACP path.

### 0.2 Inter-agent seam contract (so the three tasks COMPOSE)

The tasks share **exact** exported symbols. Build to these names or the pieces won't fit.

| Symbol | Owner (task) | Consumers | Shape |
|---|---|---|---|
| `DurableFrameTransport` (interface) | T1 | T2, T3 | `connect/send/onFrame/onClose/close` over opaque JSON frames |
| `isCritical(frame): boolean` (injected) | T1 | T2, T3 | classifies which frames get at-least-once (the ACP `session/prompt` response + errors) |
| `durableAcpStream(transport): acp.Stream` | T1 | T2 (DO `AcpClient`), T3 (sandbox shim) | wraps L2 as the `Stream` the ACP SDK consumes — **the replacement for `cfWsToStream`** |
| `AcpClient` | acp-client pkg | T2 only | constructed in the composition root, never inline in `session-do.ts` |

T1 lands first and exports these; T2/T3 import them. No task invents its own WS transport.

### 0.3 The standing gate suite — keep ALL green, every task

```bash
npx vitest run test/ports/conformance-registry.test.ts      # port bijection
npx vitest run test/integration/walking-skeleton.test.ts    # full lifecycle (fakes)
npx vitest run test/integration/disruption.test.ts          # fail-closed (fakes)
npx vitest run test/sandbox/sandbox-bridge-conformance.test.ts  # L2 contract incl. reconnect-resume
npx tsx  scripts/check-composition-root.ts                  # no adapter leak
npx tsx  scripts/check-adapter-coverage.ts                  # every reachable real adapter covered
npx tsx  scripts/check-single-transport.ts                  # ACP only over the durable transport (T1)
npm run test:node                                           # real-WS durability (Node lane)
npm run typecheck
npm test                                                    # full PG-backed regression (the real check)
```

**Gates with allow/forbid lists you MUST update when you add an adapter** (a new
adapter that isn't added to these silently escapes them):
- `scripts/check-composition-root.ts` — add `acp-client` / the durable transport to the
  forbidden-outside-composition-root list, so `AcpClient` can only be constructed there.
- `src/lib/ports/registry.ts` — the generalized L2 transport stays a registered
  port-bundle (fake + faults); keep `conformance-registry` + `check-adapter-coverage` green.
- `test/agent/coding-agent-conformance.test.ts` / `provider-conformance-suite.ts` — add a
  `runConformanceSuite(...)` line for any new real adapter (the coverage gate looks for it).

### 0.4 Ship each NEW invariant WITH its gate (the part that makes "follow the doc → fine" TRUE)

These rules have **no gate today**. A new gate is part of the task's Definition of Done —
not optional. Without it, an agent can violate the rule and every existing gate stays green.

| Invariant (from this doc) | The gate that makes it enforceable | Owner |
|---|---|---|
| **ACP never on a raw socket** (no naked `cfWsToStream`) | a disruption test that drops the WS mid-run against the **REAL DO ACP adapter** → `execution_complete` survives, no loss/dup. Build on `cfWsToStream` and it goes red. | T2 |
| `request_permission` idle/disconnected → **DENY**, agent not hung | a test: no approver within timeout → tool denied, run continues/fails closed | T2 |
| one WS transport, not two parallel stacks | a `check` (grep-guard, like `check-composition-root`) that forbids importing `acp-client`'s raw WS transport outside T1's durable wrapper | T1 |
| MCP creds resolved from Secrets port, never logged | extend the existing `SHOULD_NOT_APPEAR_IN_LOGS` sentinel (ci.yml) to a test that puts a fake MCP cred through `session/new` and asserts it never appears in any log/event | T4 |
| L2 carries ACP frames with at-least-once across reconnect | `sandbox-bridge-conformance` B6 **re-run with ACP frames** (not just custom frames) | T1 |

### 0.5 Handoff-integrity ritual (do this before claiming a task done)

After your gates are green: **re-introduce a known fault and confirm the gate goes red.**
A gate that stays green when you break the thing it guards is theater (fault-catalog rule:
*never weaken a negative test; prove it can fail*). Examples:
- Comment out the L2 resend → the reconnect-resume test must go red.
- Make `request_permission` auto-approve on timeout → the deny test must go red.
- Construct `AcpClient` inline in `session-do.ts` → `check-composition-root` must go red.

Only then is the task done. DoD = the gate exists, is green for the right reason, and red for the wrong one.

---

## 1. The decision (one sentence)

**Adopt ACP (`@agentclientprotocol/sdk`) as the *semantic* protocol between the
agent and the control plane, and run it *on top of* the reconnect-resume durable
transport from epic-04 S2 — never on a raw socket.** ACP gives semantics; the
durable transport gives at-least-once-across-reconnect. They are two layers, not
two options.

### Why both
- **ACP alone** is JSON-RPC over a stream it *assumes is reliable*. A sandbox WS
  drop (which happens — the reconnect window exists because Modal sandboxes drop
  ~every 62s under load) kills the connection and loses the in-flight terminal.
- **The durable transport alone** carries opaque frames with buffering + ack +
  replay, but has no agent semantics.
- Composed: ACP's `session/prompt` terminal rides as a *critical frame*; if the
  socket drops before it's acked, the transport re-sends it on reconnect and the
  receiver dedupes. The ACP SDK sees a clean, ordered, exactly-once stream.

---

## 2. Layered architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│ L3  Agent semantics — ACP (@agentclientprotocol/sdk)                  │
│     session/new · session/prompt · session/update · session/cancel    │
│     request_permission · fs/read|write · mcpServers                    │
│     OWNS: what the agent says/does, MCP, permission + file gating      │
├─────────────────────────────────────────────────────────────────────┤
│ L2  Durable transport (epic-04 S2 — generalized to opaque frames)     │
│     buffer non-critical · seq · ackId on critical · resend-on-         │
│     reconnect · dedupe inbound · exponential backoff · fatal-exit      │
│     OWNS: at-least-once across a WS drop; the ACP SDK never sees a gap │
├─────────────────────────────────────────────────────────────────────┤
│ L1  Raw WebSocket  (CF DO `ctx.acceptWebSocket` ⇆ sandbox `ws`)        │
└─────────────────────────────────────────────────────────────────────┘
```

Both ends wrap the ACP stream the same way (symmetric):

```
SANDBOX                                            CONTROL PLANE (DO or Node host)
opencode acp ──stdio── durable-shim ══WS(L1)══ durable-shim ── AcpClient ── onSessionUpdate
 (L3 agent)            (L2)                     (L2)            (L3)
```

The naive `cfWsToStream` in `acp-client-summary.md` (lines 76–89) is the **L1↔L3
shortcut that skips L2**. That is the one thing this design forbids: it loses
events on every reconnect. Replace it with a durable-transport-backed Stream.

---

## 3. Corrections to the prior analyses (load-bearing — fix before coding)

1. **`token → authenticate` is WRONG.** Streamed assistant text is
   `session/update` with `sessionUpdate: "agent_message_chunk"`. `authenticate`
   is the ACP auth handshake, unrelated. Corrected mapping in §4.
2. **"Critical ack dance → JSON-RPC request/response (built-in)" is WRONG and
   dangerous.** JSON-RPC id-matching works *within one live stream*; it does not
   survive a reconnect. At-least-once-across-drop is **L2's** job and must be
   kept. Do not delete the ack/resend layer.
3. **"Hono for credential management" is a category error.** Credential *storage*
   is the **Secrets port** (`src/lib/secret-repo.ts` + `crypto.ts`, per-tenant
   AES-GCM) — already built. Hono is only the HTTP route to *set* a credential.
   MCP creds are *resolved from* the Secrets port at `session/new` time (§7).

---

## 4. The wire mapping (corrected, authoritative)

**Sandbox → control plane (agent → client):**
| Old custom event | ACP |
|---|---|
| `token` | `session/update` · `agent_message_chunk` |
| `reasoning` | `session/update` · `agent_thought_chunk` |
| `tool_call` | `session/update` · `tool_call` |
| `tool_result` | `session/update` · `tool_call_update` (status completed/failed) |
| `step_finish` | `session/update` · `tool_call_update` / plan update |
| `execution_complete` | **`session/prompt` response** → `stopReason` |
| `error` | JSON-RPC error / error stop reason |
| `artifact` | `session/update` · `embedded_resource` |
| (agent wants user approval) | **`session/request_permission`** (agent→client request) |
| (agent reads/writes a file) | **`fs/read_text_file` / `fs/write_text_file`** (agent→client request) |

**Control plane → sandbox (client → agent):**
| Old command | ACP |
|---|---|
| `prompt` | `session/prompt` |
| `stop` | `session/cancel` (notification, fire-and-forget) |
| (start a run) | `session/new` (carries `cwd`, `mcpServers`, `additionalDirectories`) |
| (resume after reconnect) | `session/load` |
| `snapshot` / `push` | **Modal-specific** — NOT ACP. Carry as custom notifications or a side channel; the DO handles them outside `onSessionUpdate`. |

### Frame criticality (what L2 must guarantee at-least-once)
The L2 transport takes a classifier `isCritical(frame)`. For ACP:
- **Critical** (held + resent until acked, deduped on receive): the `session/prompt`
  **response** (the run terminal / `stopReason`) and error responses.
- **Best-effort-ordered** (buffered while down, flushed on reconnect, may be lossy
  on a long outage): `agent_message_chunk` / `agent_thought_chunk` streaming.
- This is exactly the existing critical set semantics — generalize, don't reinvent.

---

## 5. What already exists — do NOT rebuild

| Capability | Where | Reuse as |
|---|---|---|
| ACP client (DO→sandbox), handler, transports, MCP | `packages/acp-client/` (theirs, 19 tests, smoke vs `omp acp`) | **L3** — keep |
| ACP router (present ACP) | `packages/acp-client/src/acp-router.ts` | optional (see §11 open decision) |
| Durable transport: buffer/ack/reconnect/backoff/fatal-exit | `src/lib/sandbox/local-bridge/local-sandbox-bridge.ts` + `ws-bridge-transport.ts` | **L2** — generalize to opaque frames |
| Real WS server that enforces the handshake + injects disconnects | `src/lib/sandbox/local-bridge/fake-control-plane.ts` | **test harness** for L2 durability |
| Shared transport conformance suite (incl. reconnect-resume B6) | `test/sandbox/sandbox-bridge-conformance.test.ts` | **the bar** any L2 transport must pass |
| Spawn an isolated sandbox process | `src/lib/sandbox/local-process-provider.ts` | **provider** — keep (dev); prod = cloud provider |
| Runtime wiring (agent + transport, fail-closed env) | `src/lib/sandbox/local-bridge/local-runtime.ts` | **keep** — agent becomes `opencode acp`, wire becomes ACP |
| Frozen wire + TS↔Py parity gate | `src/schemas/bridge-protocol.generated.ts` + parity test | criticality/framing reference; retire the custom *events* as ACP takes over |

**What gets superseded:** the custom *event/command semantics* (`token`/`reasoning`/…)
→ ACP. **What survives:** everything in L2 (durability) + the provider + the runtime
+ the test harness. The bridge stops being a *protocol translator* and becomes a
*durable ACP-frame relay*.

---

## 6. DO integration (corrected — more than "40 lines")

Three real changes in `src/do/session-do.ts`, **keeping** auth, heartbeat-watchdog,
alarms, terminal flush-to-Postgres, and tenant isolation untouched.

1. **Durable-WS → ACP Stream adapter (L2, not the naive L1 one).**
   Replace `cfWsToStream` with an adapter backed by the durable transport: inbound
   frames are deduped (by ackId) and ordered *before* the ACP SDK sees them;
   outbound critical frames are buffered + resent on reconnect. Reuse the L2 logic
   from `local-sandbox-bridge.ts`.
2. **`AcpClient` instead of the `processSandboxEvent` switch.**
   `onSessionUpdate(update)` → `persistAndBroadcast(update)`; on the
   `session/prompt` terminal → `flushRunToPostgres(stopReason)`. **But** keep the
   non-ACP handlers (`heartbeat` watchdog, Modal `snapshot`/`push`) on a separate
   path — they are not `session/update`s.
3. **`request_permission` → chat client, with a fail-closed timeout.**
   Forward to the chat WS, await approve/deny, return to the agent. **A
   disconnected/idle chat client must time out → DENY** (never hang the agent).
   This is new behavior (tool calls used to auto-execute).
4. **`fs/read|write` callbacks with a path allowlist** (deny path traversal /
   outside-cwd — mirrors `mcp-config.ts`’s existing checks).

> **DoD (named tests):** `controller-mode-do` + `controller-acceptance` stay green;
> a NEW disruption test — *sandbox WS drops mid-run → reconnect → run still reaches
> `completed`, terminal not lost, no dup* — passes against a real DO. This is the
> ACP analog of S2's B6 / `controller-mode-disruption`.

---

## 7. The sandbox side

**Use OpenCode's native ACP** (`opencode acp`) — no translation layer. The sandbox
runs the agent over stdio; a **durable WS shim** (L2) relays ACP frames to the DO
with reconnect-resume. This is `local-runtime.ts` with the agent = `opencode acp`
and the transport = the durable WS transport.

```
opencode acp ──stdio── durable-shim(L2) ══WS══ DO
```

On a WS drop, the shim reconnects and replays un-acked criticals; `opencode` keeps
running over stdio (unaware). On the DO side, `session/load` resumes the ACP session.

---

## 8. MCP in the sandbox (operate on other people's code)

Native via `session/new`:
```ts
await client.newSession({
  cwd: "/workspace",
  mcpServers: [
    { type: "sse",   name: "github",     url: "...", headers: [{ name: "Authorization", value: `Bearer ${ghToken}` }] },
    { type: "stdio", name: "other-repo", command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "/shared/other-repo"] },
    { type: "http",  name: "internal",   url: "...", headers: [{ name: "X-API-Key", value: key }] },
  ],
  additionalDirectories: ["/shared/team-project"],
});
```
The DO: stores org/user MCP configs (Postgres), **resolves credentials from the
Secrets port (per-tenant AES-GCM) at session-create time**, injects them into
`mcpServers[].headers`. Every tool call still routes through `request_permission` →
chat client → user approve/deny before code in another repo is touched.

> **Credentials are never in the contract or logs** — they're resolved from the
> Secrets port into the MCP config at spawn, like `RESERVED_SYSTEM_KEYS` today.

---

## 9. Security model — two distinct layers (don't conflate)

| Layer | Mechanism | Owns | Status |
|---|---|---|---|
| **Tenant isolation (invariant)** | DO id `org:session`, handshake token-hash, per-tenant AES-GCM secrets, `RESERVED_SYSTEM_KEYS` merge | *whose data can the agent ever reach* | ✅ unchanged — **do not touch** |
| **Application gating (ACP)** | Zod schema validation at the boundary, `request_permission`, `fs` path-allowlist, `cancel` is fire-and-forget | *what an agent can do once running* | ⚠️ wire in §6 |

ACP is **defense-in-depth on top of** isolation, not a replacement. Keep both. Never
weaken a fail-closed/cross-tenant test to make ACP wiring green (repo rule).

---

## 10. Deployment topology (what to actually ship)

| Component | Where | Notes |
|---|---|---|
| Control plane (Worker + `SessionDO`) | **Cloudflare** | ACP dispatch shrinks the DO; bind D1, Hyperdrive→Neon, secrets |
| Isolated sandbox compute | **cloud provider** (Modal stripped, or Daytona/E2B/Fly) | **hard floor** — untrusted code needs per-session isolation; can't be local/shared in prod |
| Sandbox image | provider | `opencode acp` + durable WS shim + git clone (GitHub-App token) |
| **Retire** | — | `bridge.py` custom protocol, repo-image cron, snapshots (defer), heavy supervisor |
| Local-process provider + Node host | **dev only** | never deploys to CF (Workers can't spawn); the zero-cloud dev mirror |

**Net:** deploy the DO to Cloudflare + a **minimal** isolated sandbox provider. ACP +
MCP standardize the runtime, so the provider footprint is small — but per-session
isolation for untrusted code is non-negotiable.

---

## 11. Work breakdown (agent-dispatchable, DoD = named tests)

**T1 — Durable transport ⊂ generic (acp-client / bridge agent).**
Generalize L2 (`local-sandbox-bridge.ts` + `ws-bridge-transport.ts`) to carry
*opaque frames* with an injected `isCritical(frame)` classifier, and expose a
`Stream` the ACP SDK consumes. Replace the naive `cfWsToStream`.
🟢 *DoD:* `sandbox-bridge-conformance` (B1–B7, incl. reconnect-resume) passes with
ACP frames; a Node-lane test: ACP `session/prompt` terminal survives a real WS drop.

**T2 — DO integration (DO agent).** §6, all four pieces.
🟢 *DoD:* `controller-mode-do` + `controller-acceptance` green; new ACP-disruption
test (WS drop mid-run → `completed`, no loss/dup); `request_permission` timeout→deny
test.

**T3 — Sandbox runtime + minimal Modal (runtime agent).** §7 + §10.
`opencode acp` + durable shim + clone; strip the Modal app to spawn/clone/run-acp.
🟢 *DoD:* a spawned sandbox runs `opencode acp`, makes a real file edit, streams it
through the DO to a chat client; survives a forced sandbox reconnect.

**T4 — MCP provisioning + Secrets resolution (DO agent, after T2).** §8.
🟢 *DoD:* a session created with an MCP server has its creds resolved from the
Secrets port (never logged); a tool call gates through `request_permission`.

---

## 12. Hard rules / red-lines

- **Never run ACP on a raw socket** — always through L2. (The `cfWsToStream` trap.)
- **Tenant isolation invariants are untouchable** (`multi-tenant-invariants.md`).
- **Provider-neutral** — no default model/provider (bare model → `"unknown"`).
- **Fail-closed** — missing dial-back env, idle permission approver, bad handshake
  → reject/deny, never hang or silently degrade.
- **Don't ship two parallel WS transports** — `packages/acp-client`'s WS transport
  and our `WsBridgeTransport` must converge into the single L2 stack.
- DoD is a passing contract + fault test, never prose.

---

## 13. Decisions (settled 2026-06-07)

- **OD-1 — `AcpRouter` (chat speaks ACP to the DO): DEFERRED.** Chat stays on the
  existing event stream (`EventsClient` ← `DoEventBroadcaster`). Permission prompts
  do **not** require it — the **DO translates**: receives ACP `request_permission`
  from the sandbox, emits a normal event to chat, awaits approve/deny, replies to
  the sandbox in ACP. Don't wire `AcpRouter` now; revisit only if chat needs native
  ACP. *(So: §6's permission flow is DO-mediated; T2 owns the translation.)*
- **OD-2 — prod sandbox provider: minimal-Modal FIRST, E2B/Daytona as the planned
  port-swap.** First cloud adapter = minimal Modal (reuse dial-back; with ACP the
  footprint is spawn/clone/run-`opencode acp` — the secrets/bridge pain retires).
  Second adapter = E2B/Daytona, a late, `provider-conformance`-proven swap (the
  actual off-Modal move). **Override-able** — go straight to E2B/Daytona if
  preferred. Either way the `SandboxProvider` port keeps the vendor **late-bound**:
  nothing on the local loop / S7 / DO-ACP-cutover waits on this. Run a focused
  provider eval at S5-cloud time.
- **OD-3 — snapshot/restore: DEFERRED.** Off the prompt→stream→complete critical
  path and the highest operational-complexity piece. The `SandboxProvider`
  interface already reserves the `snapshot`/`restore` seam (local provider
  satisfies it at record level), so deferring costs nothing — the cloud adapter
  implements it when session-persistence is a real product need.
- **OD-4 — durable shim location: SANDBOX-SIDE (confirmed; architecturally forced).**
  The sandbox is the **dialing party**, so it is the only side that can reconnect →
  it owns reconnect + replay-of-un-acked-criticals (L2). The DO keeps a thin
  complementary buffer for its outbound commands. Not a preference — a consequence
  of who-dials-whom. *(T3 builds the shim into the sandbox image; T2's DO side is
  the lighter outbound buffer + dedupe.)*
