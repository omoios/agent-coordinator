# ADR-0002 — A port is a bundle; Definition of Done = passing contract + fault tests

- **Status:** Accepted
- **Source:** recovered pack `03-learnings-and-principles.md`, `05-testing-conformance-faults.md`
- **Date:** 2026-06-05

## Context

"Build a swappable sandbox provider" is a prose task an agent can satisfy badly. An
interface alone gives you nothing testable — it's the thing that got us here. We need a
self-checking definition of done that an out-of-context agent literally cannot fake.

## Decision

A **port is a bundle**, not an interface:

```
port = (interface, ≥1 real adapter, 1 fake adapter, 1 contract test, 1 fault catalog)
```

- **Contract test** runs against *every* adapter (real and fake). The fake and the real
  thing must behave identically against it — that is what makes dev↔prod parity real
  rather than aspirational.
- **Fault catalog** = the named failure modes the adapter must handle, each an injectable
  test. **It is the spec, not scaffolding.**
- **"Done" for a port = all adapters pass the contract test AND the fault catalog.**
- **Tasks are phrased as "implement X that passes these tests,"** never as a description.

## Consequences

- An agent handed a port can self-verify; "it looks fixed" is not acceptance.
- **Never weaken a negative test to go green.** Especially fail-closed cases
  (cross-tenant reads). A conformance registry tuned until everything passes is worse than
  none: it reports "fine" when you are not. After any pass that was supposed to be hard,
  re-introduce a known fault and confirm a test goes red (handoff integrity check).
- The Conformance Registry (`test/ports/conformance-registry.test.ts`) enforces the bundle:
  drop a fake, rename a port, or add a port without fake+faults → red build.
