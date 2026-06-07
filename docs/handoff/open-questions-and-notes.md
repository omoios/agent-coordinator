# Open questions & parking lot — Kevin's notes (captured from chat 2026-06-07)

> **Why this file exists:** these are Kevin's in-flight thoughts, captured out of
> chat so they're durable (repo = source of truth; don't lose context). Each has a
> short take, but they are **decisions to revisit**, not settled. Kevin: come back
> to these — they're safe here now.

## North star
**Run everything locally AND deploy it to the cloud — from the same codebase.**
The whole ports/adapters + conformance effort exists to make this true by
construction (same contract tests pass against dev and cloud adapters).

## Q1 — Modal vs Daytona (the cloud sandbox provider)
Kevin's notes (verbatim intent):
- Still need *some* Modal connectivity for now — Modal is genuinely good at
  generate/spawn new sandboxes and has great DX in this space.
- Worry: Modal's **JavaScript/TS support isn't full** (Modal is Python-first).
- Unsure it can be made stable + testable from the start.
- Wants to **start looking into Daytona** (cool system) but isn't sure.
- **Guiding principle: keep it simple before complex; make it work reliably; know
  it's going to work.**

Take / how this is already handled:
- The `SandboxProvider` port makes this a **late, swappable** choice — you do not
  commit now. (§13 OD-2: minimal-Modal first, Daytona/E2B as a port-swap second
  adapter — *override-able*.)
- On the JS worry: with ACP, **Modal doesn't run JS** — the sandbox runs the
  `opencode acp` binary + a small shim; the TS/JS lives in the **Cloudflare DO**
  (control plane). So Modal's JS support is largely irrelevant to this design.
- "Simple + reliable + know-it-works" is exactly what the conformance + fault
  gates deliver: a provider adapter isn't "done" until it passes the same suite
  the fake/local ones pass. **Decide the vendor at S5-cloud; run a provider eval
  then (Modal vs Daytona vs E2B).**

## Q2 — Cloudflare Queues for "durable transport"
Kevin's note: heard CF Queues are durable; you can run a batch job that stores all
records; unsure if it's like Postgres/S3/R2 — feels like it'd "work beautifully."

Take (important nuance — two different layers):
- **CF Queues are an async, at-least-once, batched producer→consumer queue** (with
  DLQ + retries). They are *not* a low-latency bidirectional streaming socket.
- So Queues are a **poor fit for the live WS *transport*** (the reconnect-resume
  layer between sandbox and DO needs sub-second bidirectional streaming — that's
  the durable-WS transport, T1).
- But Queues are a **great fit for the durable *event record / log*** — i.e. an
  alternative or complement to `SqlEventSink`: every event durably enqueued,
  batch-persisted, replayable. That's the **EventSink / event-log** role, not the
  transport role.
- **Open question to evaluate:** use CF Queues behind the `EventSink` port as a
  durable-record adapter (so events survive + replay even if the DO/DB hiccups)?
  This is a clean port-swap experiment, separate from T1's WS transport. Worth a
  spike — but **don't conflate it with the live transport.**

## Q3 — How much Modal to actually deploy
Captured from the deployment discussion (see `acp-durable-transport-design.md` §10):
- Deploy to Cloudflare: the DO control plane.
- Deploy as cloud compute: a **minimal** isolated sandbox provider (spawn / clone /
  run `opencode acp`). Retire `bridge.py`, the repo-image cron, snapshots (defer).
- Hard floor: **untrusted code → per-session isolation is mandatory** (can't be
  local/shared in prod). That's the one thing you can't skip.

## Guiding principles Kevin restated (apply to all tasks)
1. **Simple before complex.**
2. **Make it work reliably.**
3. **Know it's going to work** (= a gate proves it, not prose).
4. **Local-first, then scale to cloud** — same code, swapped adapters.
