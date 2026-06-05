# ADR-0007 — `SANDBOX_RUNTIME=controller`: adopt the intent, hold the context

- **Status:** Accepted
- **Source:** uncommitted working tree (`src/do/session-do.ts`, `src/env.ts`); Kevin 2026-06-05
- **Date:** 2026-06-05

## Context

The `SANDBOX_RUNTIME=controller` wiring in the working tree was written by **a separate
coding agent that had no context** for our decisions. Kevin's concern is not the code's
intent — it's correct (route the DO's spawn + message loop through `DoAgentController` with
fakes instead of Modal; the in-DO realization of the walking skeleton, ADR-0006). The
concern is that it was produced **without the decision context**, which is exactly the
failure mode this packet exists to prevent.

## Decision

- **Keep the intent.** A flag-gated, in-process controller path through the DO is the right
  bridge from Rung 0 (pure in-memory skeleton) to Rung 1 (on disk). Production is untouched:
  the flag is absent in prod, so the old Modal path runs unchanged.
- **Re-derive the implementation with context** rather than trusting the uncontextualized
  diff line-for-line. Before this code becomes load-bearing it must satisfy ADR-0002: the
  controller path needs its own contract + fault tests (it currently leans on the fakes'
  tests, not its own), and it must reach the frontend (D-d).
- **Give it history.** This ADR + the action log are that history. Decide separately
  whether to commit the working-tree diff as-is or re-land it in reviewed pieces.

## Consequences

- We neither blindly keep nor blindly revert an out-of-context agent's work — we adopt the
  decision and hold the context.
- Follow-ups before it's trusted: ~~(a) controller-path contract test; (b) disruption seams
  (`__set_disruption`) exercised through the real DO with assertions~~; (c) the chat UI shows
  the streamed echo loop — deferred to Phase D frontend reach. S1 bridgehead landed 2026-06-05.
  (a) and (b) delivered; (c) gated on Phase D.
