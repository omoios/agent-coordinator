# 03 — Learnings & principles

Durable principles to build by. These are the "what to do differently" companion
to the mistakes in `02`.

## On contracts

- **The wire protocol is the join point — pin it in both languages.** The
  bridge↔DO protocol must be a single source of truth that Python and TypeScript
  both assert against, so they cannot drift without a red build. A prose warning
  ("mirror this in the DO") is the bug class; a shared `protocol.json` + a test on
  each side is the fix.
- **A port is a bundle, not an interface.** Every boundary =
  `(interface, ≥1 real adapter, 1 fake adapter, 1 contract test, 1 fault catalog)`.
  An interface alone gives you nothing testable.
- **The cheap test for any abstraction you adopt:** can I write a fake on the
  other side of this boundary, and a contract both the real and fake pass? If the
  abstraction can only be exercised against live infra, it is the thing that got
  you here. Elegance ≠ testability.

## On testability & parity

- **Same contract test runs against dev and prod adapters.** That is how
  "local to production" parity stops being aspirational — in-process vs WebSocket,
  SQLite vs Postgres, LocalProcess vs Modal all pass the same assertions.
- **Test the loop in isolation.** The bridge harness proves prompt → stream →
  `execution_complete`, ACK-replay across a reconnect, and fatal-handshake exit
  with no external infra. Those three behaviors, when they silently break, are
  exactly the "messages aren't delivering / syncing" symptoms.
- **Keep the at-least-once reconnect test if you keep only one.** Leaving a
  critical event unacked, dropping the socket, and asserting the same ackId is
  re-sent is the closest direct probe of the syncing problem.

## On the parts that break

- **The fragile layers are the ones with no industry standard** — tenancy,
  transport, secrets, billing, repository, blob. Nothing forces both sides to
  agree there, so you must author and enforce the contract yourself. The
  standards-backed layers (agent runtime, tools, observability, model gateway)
  largely take care of themselves.
- **Standards mapping:** Agent runtime ← Agent Client Protocol (ACP, JSON-RPC,
  LSP-for-agents, reuses MCP's JSON types). Tools ← Model Context Protocol (MCP).
  Observability ← OpenTelemetry. Model gateway ← LiteLLM (OpenAI-compatible API).
  Your hand-rolled bridge protocol is effectively a private ACP + transport.

## On credentials & ephemerality

- **Don't dual-track. Pick one credential mode and get a green path first.**
  Running BYOK passthrough and the LiteLLM gateway both half-configured is why it
  feels flaky. Green path first, second mode as a separate tested step.
- **Treat ephemeral compute as disposable; durability = persisted handle + pin.**
  Tunnels and sandboxes will be reclaimed. The durable handles (`modal_object_id`,
  snapshot `image_id`) must be persisted on create and pinned, with restore as the
  default resume.

## On observability

- **Trace context must propagate across every hop, including the WS boundary.**
  A trace mechanism that exists but lands in two unjoined sinks is not a trace.
  One sink, keyed by trace_id, minted at ingress.

## On handing work to agents

- **Definition of done = passing contract + fault tests, not prose.**
  "Implement `LocalProcessSandbox` that passes these tests" is a far tighter,
  self-checking spec than "build a swappable sandbox provider."
- **Fault catalogs are load-bearing, not scaffolding.** The negative tests —
  especially fail-closed cases like cross-tenant secret reads — are the most
  valuable assertions and the easiest to quietly soften to make a build green.
  A conformance registry tuned until everything passes is worse than none,
  because it reports "fine" when you are not.
- **Verify present-day platform facts against live docs, not memory.** Cloudflare
  Workers/DO observability export paths and Modal sandbox/tunnel lifecycle are
  exactly the categories where remembered facts go stale. The interface stays
  stable; the adapter needs the live check.
