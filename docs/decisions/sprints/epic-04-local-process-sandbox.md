# Epic 04 — Local-process sandbox over the bridge

> Builds the first **real** (isolating) sandbox that runs off Modal: a local OS
> process that hosts the real ACP coding agent and dials back to the SessionDO
> over the **existing bridge protocol**. This is ADR-0004's "local-disk first"
> made concrete — and the seam that, once proven, lets Modal slot back in
> (E04/S5-cloud) behind the identical contract.
>
> **Planning artifact — contracts + exit lines only, no implementation steps.**
> Read with: the bridge map (`scripts`/this session's Explore), `.opencode/rules/cross-file-sync.md`
> (bridge protocol is a sync invariant), `src/schemas/bridge-protocol.generated.ts`,
> `packages/sandbox-runtime/` (the Python bridge this mirrors in Node).

## Why this is tractable (both ends already exist)

```
[DO / Workers]  ✅ DONE            [ THE GAP — this epic ]        [ACP agent]  ✅ DONE
 handshake + token-hash auth        a Node "local sandbox          spawnAcpTransport
 (session-do.ts:443-463)            runtime": dials the DO,        → opencode acp / stdio
 processSandboxEvent dispatcher     hosts the agent, speaks        (acp-agent.ts —
 (session-do.ts:639-808)            the bridge protocol,           Node, in-process,
 ackId + INSERT OR IGNORE dedup     buffers + acks + reconnects     proven 8/8)
 reconnect window (CONNECTING_      (a TS port of bridge.py)
 TIMEOUT_MS, :46/:870)
```

The DO side and the agent side are complete and **unchanged**. The new code is a
**TS port of `packages/sandbox-runtime/{bridge.py,entrypoint.py}`** against an
**already-frozen wire schema** (`bridge-protocol.generated.ts`) — so there is no
new protocol surface, only a new speaker of an existing one.

## Epic lines

- 🟢 **Green-line:** `LocalProcessProvider.create()` spawns a real OS process that
  hosts the ACP agent and dials the DO over the bridge; a prompt streams real
  agent tokens through `processSandboxEvent` to the client and terminates with
  `execution_complete`; **a mid-stream process disconnect → reconnect resumes
  from the last `seq` with no lost or duplicated events.** All proven by named
  tests; `LocalProcessProvider` passes `runProviderConformanceSuite`; the
  adapter-coverage gate is green for it.
- 🔴 **Red-line:** the production Modal sandbox-WS path stays **behavior-identical**
  — the local bridge speaks the *identical* wire format; **no edits to the protocol
  schema, `processSandboxEvent`, the handshake, or the critical-event ack set**
  (any of those is a `cross-file-sync` violation). No auth bypass (same token-hash
  + `X-Sandbox-ID`). The runtime split holds: runtime is **Node**, the DO stays
  **Workers** — never run the agent in the DO. `session-do.ts` edits serialize.

## Strategy

Build the missing middle as **new files** (parallel-safe), each held to a named
contract, then wire it into the DO behind a `SANDBOX_RUNTIME=local-process` flag
as the very last step. Prove the new units against a **protocol-faithful fake
control plane** (the TS inverse of `packages/sandbox-runtime/tests/harness/
fake_control_plane.py`) so disconnects are injected deterministically — something
a real miniflare DO can't easily do. Contract-first: the acceptance spec (S1) is
written and RED **before** any implementation.

## Sprints

### S1 — Acceptance spec: name the green-line, RED first            [READY]
- 📐 Contracts: `SandboxProvider` (the future `LocalProcessProvider`); the bridge
  wire protocol (consumed from `bridge-protocol.generated.ts`).
- 🟢 Green-line: `scripts/local-process-sandbox-e2e.ts` exists and **fails RED**
  today (imports the unbuilt `LocalProcessProvider` + fake control plane). Its
  asserted spec is the epic green-line: spawn → dial-back → prompt → token stream
  → `execution_complete`; then **disconnect mid-stream → reconnect → resume from
  seq, zero loss / zero dup**. When the later sprints land, this script goes green
  unchanged.
- 🔴 Red-lines: the spec asserts behavior via the **wire protocol only** (no
  peeking at internals); it must encode the reconnect-resume invariant, not just
  the happy path.
- Parallel-safe: new file only. Research-needed: NO. Depends on: none.

### S2 — `LocalSandboxBridge` (Node adapter of the Bridge role)      [READY]
> **Swap model (answer to "is there a bridge interface?"):** the bridge's
> interface is the **wire protocol** (`protocol.py` → `bridge-protocol.generated.ts`
> + parity gate + the harness), NOT a TS `interface` — because the bridge spans a
> process + language boundary. The swap axis is the **`SandboxProvider` port**;
> each provider's runtime ships a protocol-compliant bridge. So the Bridge is a
> **port-bundle with two real adapters** (`PythonBridge` = `bridge.py`,
> `LocalSandboxBridge` = TS), held to **one** shared conformance contract.
- 📐 Contracts: consumes `BridgeEvent`/`ControlCommand` from
  `bridge-protocol.generated.ts`; the dial-back handshake
  (`Authorization: Bearer`, `X-Sandbox-ID`, `?type=sandbox`); critical set
  `{execution_complete, error, snapshot_ready, push_complete, push_error}`. Built
  **decoupled**: the `CodingAgent` (existing port) and the WS transport are
  **injected** — `LocalSandboxBridge` is not hardwired to OpenCode or a socket.
- 🟢 Green-line: `test/node/local-sandbox-bridge.conformance.ts` runs the Node
  bridge through **the same protocol-conformance contract the Python bridge passes**
  (`…/harness/test_bridge_conformance.py`) — connect → `ready` → heartbeat (30s) →
  receive `prompt|stop|snapshot|shutdown` → forward events → **buffer non-critical,
  pending-ack critical, re-send on reconnect until `ack`** → backoff → fatal
  `401/403/404/410` exits. Two adapters, one bar = swappable by construction.
- 🔴 Red-lines: import the generated schema **verbatim** (no re-declared event
  shapes → no TS↔Py drift); ack-id format identical (`{type}:{messageId}`); the
  bar is the shared contract, never a TS-only loosened copy.
- Parallel-safe: new files (`src/lib/sandbox/local-bridge/*`, `test/node/*`).
  Research-needed: NO (mechanics mapped). Depends on: S1.
- 📌 Registry: add **Bridge** as a port-bundle entry (adapters `PythonBridge`,
  `LocalSandboxBridge`; contract = `protocol.py` + harness; faults = reconnect-loss,
  duplicate-critical, fatal-handshake, never-ack) so adapter-coverage governs it.

### S3 — Local runtime entrypoint (Node port of entrypoint.py)      [DONE (wiring); real-agent + cwd isolation → S4]
> **Built:** `local-runtime.ts` (`startLocalSandboxRuntime` + fail-closed
> `readSandboxIdentity`) + `scripts/local-sandbox-runtime.ts` (stdio opencode
> executable, WS-agent swap is one line). Green: `test/node/local-runtime.e2e.test.ts`
> — env → wiring → real-WS dial-back → prompt → terminal, with a FAKE agent (CI-safe).
> Real `opencode` proof is local-only (executable); per-sandbox cwd isolation moves to S4.
> **Agent wrapper integration:** a sibling agent is building the ACP-over-WebSocket
> agent transport. Its contract — the exact seam, the conformance self-test, and
> the hard rules — is `docs/handoff/acp-ws-agent-integration.md`. S3 wires that
> agent into `LocalSandboxBridge` + `WsBridgeTransport`.
- 📐 Contracts: reads `SANDBOX_ID, CONTROL_PLANE_URL, SANDBOX_AUTH_TOKEN,
  REPO_OWNER, REPO_NAME` from env (the `RESERVED_SYSTEM_KEYS` the DO injects);
  hosts the `CodingAgent` (`openCodeAcpAgent`), wires `prompt → agent.prompt`,
  `agent events → bridge`.
- 🟢 Green-line: `npx tsx` runtime vs the fake control plane drives
  prompt→stream→`execution_complete`; the agent runs in an **isolated per-sandbox
  cwd**; `stop`/`shutdown` tears the agent down cleanly.
- 🔴 Red-lines: provider-neutral (bare model → `"unknown"`, never `"anthropic"`);
  reuse `spawnAcpTransport` unchanged; no secret value in any log line.
- Parallel-safe: new files. Research-needed: NO. Depends on: S2.

### S4 — `LocalProcessProvider` (the real-spawn adapter)            [DONE]
> **Built:** `local-process-provider.ts` — delegates the 13-state FSM to an inner
> LocalProvider, adds spawn-on-create / kill-on-stop / cleanup-on-destroy via an
> injected `ProcessSpawner` (default `nodeProcessSpawner`). Green:
> `test/node/local-process-provider.conformance.test.ts` — the shared provider
> suite with a fake spawner (hermetic) + a real-spawn lifecycle test (real pid,
> isolated cwd, real exit, dir cleanup). Registered in `PORT_REGISTRY`; covered.
- 📐 Contracts: `SandboxProvider` 13-state FSM; `create()` returns a handle whose
  `tunnelUrl`/ids reflect the spawned process; `stop()/destroy()` tear it down.
- 🟢 Green-line: **runs through `runProviderConformanceSuite("LocalProcessProvider",
  …)`** (the suite parameterized this session) + a Node real-spawn lifecycle test
  (spawn → running → stop → terminal; process actually exits).
- 🔴 Red-lines: identical lifecycle FSM to `FakeProvider`/`LocalProvider`; one
  process + one isolated workdir per sandbox; no orphan processes on `destroy`.
- Parallel-safe: new file (`src/lib/sandbox/local-process-provider.ts`).
  Research-needed: NO. Depends on: S2, S3.

### S5 — Wire into the DO + prove resilience (the queue hardening)  [READY]
- 📐 Contracts: DO provider selection behind `SANDBOX_RUNTIME=local-process`;
  Transport (`DoWebSocketChannel`) + ack/resend unchanged.
- 🟢 Green-line: **S1's acceptance spec goes green — including reconnect-resume.**
  This is the first proof of "works regardless of what's up" against the **real
  bridge**, not fakes. Existing `disruption` + `controller-mode-disruption` stay
  green (no regression).
- 🔴 Red-lines: prod Modal path untouched (flag-gated); `session-do.ts` change is
  provider-selection only; handshake/ack-set/DO-ID format unchanged.
- Parallel-safe: **serializes on `session-do.ts`.** Research-needed: NO.
  Depends on: S4.

### S6 — Gate it + cleanups                                         [READY]
- 📐 Contracts: the adapter-coverage gate; `PORT_REGISTRY.realAdapters`.
- 🟢 Green-line: `LocalProcessProvider` shows **covered** in
  `check:adapter-coverage`; added to `registry.realAdapters`; a **Node test lane**
  is wired into CI so S2–S5 Node tests + the ACP conformance run as enforced gates
  (not opt-in scripts); the SSE `opencode-agent.ts` orphan is deleted (clears 2/3
  R33 violations); the `rule-coverage` governance gate is green (scoped or tagged).
- 🔴 Red-lines: don't weaken any gate to go green; deleting the SSE agent must not
  break a referenced import (it isn't wired into a composition root — confirm via
  `check:composition-root`).
- Parallel-safe: gate/config/CI files. Research-needed: NO. Depends on: S5.

## Acceptance-test ledger (R24 — name the test before building)

| Sprint | Named acceptance test |
|--------|-----------------------|
| S1 | `scripts/local-process-sandbox-e2e.ts` (RED → green by S5) |
| S2 | `test/node/local-sandbox-bridge.conformance.ts` |
| S3 | `scripts/local-runtime-smoke.ts` (vs fake control plane) |
| S4 | `runProviderConformanceSuite("LocalProcessProvider", …)` + real-spawn lifecycle |
| S5 | S1 goes green incl. reconnect-resume; `controller-mode-disruption` still green |
| S6 | `check:adapter-coverage` green for `LocalProcessProvider`; CI Node lane |

## What reuses what (the leverage)

| Piece | New / Reuse | Anchor |
|---|---|---|
| Dial-back handshake (DO side) | REUSE | `session-do.ts:443-463` |
| Event dispatch + ack/dedup (DO side) | REUSE | `session-do.ts:639-808` |
| Reconnect window | REUSE | `session-do.ts:46, 870` |
| Wire schema | REUSE (import) | `src/schemas/bridge-protocol.generated.ts` |
| ACP agent hosting | REUSE | `src/lib/agent/{acp-agent,opencode-acp-agent}.ts` |
| Provider FSM + conformance suite | REUSE | `local-provider.ts`, `test/sandbox/provider-conformance.test.ts` |
| `LocalSandboxBridge` | NEW (mirror) | `packages/sandbox-runtime/.../bridge.py` |
| Local runtime entrypoint | NEW (mirror) | `packages/sandbox-runtime/.../entrypoint.py` |
| `LocalProcessProvider` | NEW | — |
| Fake control plane (test) | NEW (mirror) | `.../tests/harness/fake_control_plane.py` (uses `ws@8.18`) |
