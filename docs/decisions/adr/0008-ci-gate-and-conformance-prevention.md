# ADR-0008 — CI gate parity + conformance-coverage prevention layer

- **Status:** Accepted
- **Source:** `docs/MASTER-FIX-PLAN.md` WS5 (the 2026-06-12 audit→plan); Kevin 2026-06-12
- **Date:** 2026-06-12

## Context

Two problems, one theme — **the gates didn't actually guard what they claimed.**

1. **Gate drift.** `.github/workflows/compliance.yml` (the PR gate) was missing three HARD
   steps that `ci.yml` (the push gate) ran: the `acp-client` build, `test:node`, and
   `check:adapter-coverage`. A PR could merge through `compliance.yml` that `ci.yml` would
   block. Worse, `test/governance/gate-config.test.ts` substring-matched the whole workflow
   file, so a **comment** listing the gate words satisfied it while the steps were absent.

2. **Conformance coverage was real but unenforced.** ADR-0002 says a port is a bundle
   `(interface, real adapter, fake, contract test, fault catalog)`. The fakes + fault
   catalogs are enforced by `conformance-registry.test.ts` (bijection), but **nothing
   enforced that each fault has an executable test** — coverage was uneven (32/70 catalogued
   faults tested) and invisible, so it could silently rot.

## Decision

- **Parity, enforced at the step level.** `compliance.yml`'s `gate` job mirrors `ci.yml`'s
  `typescript-tests` hard gates. `gate-config.test.ts` now **strips comments** and asserts
  each canonical gate command appears as a real `run:` in **both** workflows — a comment can
  never again satisfy a gate, and the two workflows can't drift apart. `check:single-transport`
  (declared in `package.json`, never run) is now wired into `ci.yml`.

- **A coverage ledger with teeth.** `test/ports/conformance-suite-registry.ts` records, per
  port, its conformance suite + fault test + which catalogued faults are `faultsCovered` vs
  `faultsWaived`. `conformance-suite-tripwire.test.ts` binds it to reality:
  `faultsCovered ⊎ faultsWaived` must be an **exact partition** of the port's fault catalog,
  every named file must exist, and `PORT_REGISTRY ⇔ ledger` must be a bijection.

- **Invariant: every port must declare conformance + fault coverage, or waive it explicitly.**
  Adding a port, or a fault, or renaming one, without registering coverage is a **red build**.
  Waivers are the honest gap list in `docs/gaps-and-issues/fault-coverage-gaps.md`; the
  tripwire keeps that file from going stale (closing a gap = move a fault `waived → covered`
  with a real test, or the partition breaks).

- **Green day one, not blocking-on-existing-gaps.** Per the red-team: the tripwire ships
  enforcing the *current* honest state (38 waived faults), not failing on every unwritten
  test. It escalates only on **new** drift. Closing the 38 waived faults is tracked follow-on
  work, prioritized in the gap doc (ToolPort prompt-injection/tenant-tool-leak + ModelGateway
  rate-limit/auth first).

## Consequences

- The PR gate now actually equals the push gate; a missing step is caught by a unit test, not
  discovered in production.
- New ports/faults can't be added silently uncovered.
- `check:architectural-rules` is non-blocking in **both** workflows (it has 3 known
  violations R2/R32/R33 — out of scope here; fixing them is separate).
- Out of scope (deferred): deleting `routes/middleware/*` dead code → WS6; the ADR-registry
  numbering collision (`docs/adr/0001` vs this sequence) → WS7.
