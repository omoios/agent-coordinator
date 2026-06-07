# T3 — Sandbox runtime + minimal Modal

> **Owner:** the sandbox-runtime agent. **Depends on:** T1 (`DurableFrameTransport`,
> `durableAcpStream`). **Parallel with:** T2 (different files). **Spec:** design §7, §10, §13.

## Goal (one line)
Make the sandbox run `opencode acp` natively with a **sandbox-side durable shim**
that dials the DO over the bridge — and strip the Modal app to the minimum that
spawns/clones/runs it.

## Build (design §7, §10)
1. **Sandbox runtime** = `opencode acp` over stdio + the **durable shim** (T1's
   `DurableFrameTransport`) relaying ACP frames to the DO. On WS drop, the shim
   reconnects and replays un-acked criticals; `opencode` keeps running over stdio.
   This is `src/lib/sandbox/local-bridge/local-runtime.ts` with the agent = `opencode
   acp` and the wire = ACP. **The shim lives sandbox-side** (OD-4 — forced: the
   sandbox is the dialing party, so it owns reconnect/replay).
2. **Minimal Modal app** (`packages/modal-infra`): keep only **spawn an isolated
   container + git clone (GitHub-App token) + run the runtime**. **Retire** `bridge.py`'s
   custom protocol, the repo-image cron, snapshots (deferred — OD-3). Keep it simple.

## Provider/vendor (OD-2 — late-bound, override-able)
Build against the `SandboxProvider` **port**. First cloud adapter = **minimal Modal**
(reuse dial-back). Daytona/E2B is a planned **second adapter** = a later port-swap
proven by the same `provider-conformance` suite. Do **not** hardwire Modal specifics
into the runtime — they live behind the port. (See `../open-questions-and-notes.md` Q1.)

## Gates (design §0.3–§0.5)
- **Standing suite green**, including `provider-conformance` for any new provider
  adapter (add a `runProviderConformanceSuite("ModalProvider", …)` line + waive or
  cover per `check-adapter-coverage`).
- **NEW gate:** a spawned sandbox runs `opencode acp`, makes a **real file edit**,
  and streams it through the DO to a chat client; **survives a forced reconnect**
  (the shim replays). (CI-safe variant may use the echo/fake agent like epic-04 S4;
  the real-`opencode` run is the local-only proof.)
- `bridge-protocol-parity`: if the custom protocol is retired in favor of ACP,
  reconcile or remove the parity gate deliberately — don't let it rot.

## DoD
The spawn→edit→stream→reconnect gate green; provider adapter covered; standing suite
green; **handoff-integrity**: kill the shim's replay → the reconnect gate goes red.

## Red-lines
Per-session **isolation is mandatory** (untrusted code — §10 hard floor). Sandbox-side
shim (not DO-side). `RESERVED_SYSTEM_KEYS` merge order untouched. GitHub-App token for
clone, never a user token. Keep it simple — minimal Modal, not the full vendored infra.
