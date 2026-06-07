# 01 — System frame

## What the system is

A multi-tenant agent-coordination platform with two planes:

- **Control plane** — Cloudflare Workers + per-session Durable Objects (one DO
  per session, SQLite inside, hibernating WebSockets). This is the *durable
  truth*: session state, append-only event log, prompt queue.
- **Data plane** — Modal sandboxes, one per session. Each runs a supervisor
  (PID 1) that boots OpenCode (the agent runtime) and a Python **bridge** that
  connects back to the DO over WSS. Events flow up, commands flow down, critical
  events are ACKed.

It is vendored from `ColeMurray/background-agents` (namespace-renamed to
`agent_coordinator_sandbox_runtime`), with functional changes to `bridge.py`
documented in `DEVIATIONS.md` (the `/api` route prefix, a `file_put` command,
throttled `token`/`reasoning` streaming, and an `X-Trace-ID` handshake header).

## The one insight that explains most of the bugs

**The upstream is deliberately single-tenant. The fork is multi-tenant. Almost
every instability is at a seam where a multi-tenant addition meets a
single-tenant assumption.**

The reference system, by its own README, uses a shared GitHub App for all git
operations, does not check that a user may access a repo before creating a
session, assumes all users are trusted members of one organization, and is meant
to live behind SSO/VPN. Its own multi-tenant guidance is: per-tenant App
installations, access validation at session creation, and tenant isolation in
the data model.

The reliability machinery you inherited (per-session DO, buffer+ACK bridge,
snapshot lifecycle) was debugged for the *simple* case. The layer that is new —
tenant routing, per-tenant credentials, the LiteLLM gateway, swappable providers
— is where the entropy is. When triaging, assume the base layer works and look
at the seam you added.

## The two planes are split correctly; the contract between them is not

The DO-as-truth / Modal-as-ephemeral-compute split is the right shape (it mirrors
how durable coordination should sit in front of disposable compute). The problem
is that the **contract between the planes is not pinned or tested**, so it
drifts. `DEVIATIONS.md` even warns in prose that any bridge change must be
mirrored in `session-do.ts:processSandboxEvent` — that warning is the bug class.
Turn it into a test (see `05`).

## Mental map of the layers

The system decomposes into ~14 generic ports across five planes. Full detail in
`04`, but the shape:

- **Edge & tenancy:** Identity & Tenancy, Ingress/Trigger
- **Coordination:** Session State & Event Log, Transport/Channel
- **Execution:** Compute/Sandbox, Agent Runtime, Tool/Capability
- **Resources:** Model Gateway, Secrets & Credential, Source Control,
  Record/Repository, Blob/Artifact
- **Cross-cutting:** Observability, Metering/Billing, Conformance Registry

The ports with no industry standard (tenancy, transport, secrets, billing,
repository, blob) are the ones that keep breaking, precisely because nothing
forces both sides to agree. Those are where you must author the contract.
