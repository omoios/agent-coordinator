# ADR-0004 — Scrap the hard Modal coupling; Modal becomes one adapter; local-disk first

- **Status:** Proposed — **DRAFT, confirm** (Kevin stated the intent; scope is open, see D-a)
- **Source:** Kevin 2026-06-05
- **Date:** 2026-06-05

## Context

Kevin's stated reasons to move off Modal as the default data plane:
1. **Billing problems** with Modal.
2. **Secrets injection never worked** end-to-end (recovered pack M4: three credential
   mechanisms, each silently no-ops; gateway strips keys while routes are unmapped).
3. It's **not fun** and "nothing is working like we want" — the coupling makes every
   problem undiagnosable.

The DO currently talks to Modal *by name* (snake_case payloads, endpoints by name —
`session-do.ts:doSpawn`). That hardwiring is the root blocker for both provider-swap and
snapshot/restore (`docs/design/sandboxes-and-snapshots/README.md`).

## Decision (proposed)

- Modal is **demoted to one adapter behind the Compute/Sandbox port**, not the thing the DO
  knows about. The DO calls `provider.create/snapshot/restore/stop/destroy` (the interface),
  never Modal endpoints directly.
- **Build a local-disk / local-process adapter FIRST** (`LocalProcessSandbox`) so the full
  loop runs with zero cloud infra and zero billing — this is the walking skeleton
  (ADR-0006). The `FakeProvider` already in `src/lib/sandbox/fake-provider.ts` is the test
  double; the local adapter is the first *real* one.
- Modal stays as a deprecated adapter (default off) until a local adapter + at least one
  other cloud adapter prove the seam — **then** decide whether to delete `packages/modal-infra`.

## Consequences

- We stop paying Modal to develop; the inner loop is free and offline.
- Secrets get fixed *as a port* (Secrets & Credential port, ADR-0003), not as three Modal
  side-channels. Pick ONE credential mode, get it green end-to-end, then add the gateway as
  a separate tested step (pack M4 fix).
- **Open — D-a:** delete Modal now vs keep-as-adapter-default-off. Recommendation:
  keep-as-adapter; deleting before the replacement is proven re-creates the "nothing works"
  hole. Do not delete `packages/modal-infra` or `packages/sandbox-runtime` in this ADR.
- The bridge (Python, in the sandbox) is Modal-specific plumbing. As the Compute port grows
  a local adapter, the bridge↔DO protocol stays the Transport port contract — keep the
  conformance harness (`packages/sandbox-runtime/tests/harness/`) green so the protocol
  doesn't drift while the provider underneath changes.
