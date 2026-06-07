# agent-coordinator — architecture retrospective & build reference

This is a hand-off pack distilled from a working session reviewing the
`agent-coordinator` platform (a multi-tenant fork of
`ColeMurray/background-agents`: per-session Cloudflare Durable Objects ↔ Modal
sandboxes running OpenCode + a Python bridge).

It exists to do two things:
1. Record the **major mistakes and their root causes** so they aren't re-learned.
2. Give the build a **set of contracts and a working definition of done** so the
   rewrite is testable and swappable rather than flaky and undiagnosable.

## Read order

| File | Purpose |
|------|---------|
| `01-system-frame.md` | What the system is and the one insight that explains most of the bugs. |
| `02-mistakes-and-root-causes.md` | The concrete failures: symptom → root cause → fix → how to verify. |
| `03-learnings-and-principles.md` | The durable principles to build by. |
| `04-port-registry.md` | The layered interface map (14 ports + conformance meta-layer). |
| `05-testing-conformance-faults.md` | The test model: contracts, fakes, fault catalogs, the registry. |
| `06-action-sequence.md` | Prioritized remediation, and what must be verified against live docs. |

## How an agent should use this pack

- Treat `02` as the bug backlog. Each item has a **verify** step — that is the
  acceptance test, not "it looks fixed."
- Treat `04` as the interface spec. Each port is a bundle:
  `(interface, ≥1 real adapter, 1 fake adapter, 1 contract test, 1 fault catalog)`.
  "Done" for a port = all adapters pass the contract test **and** the fault catalog.
- Treat the **fault catalogs in `05` as load-bearing**. Do not weaken a negative
  test (especially fail-closed cases like cross-tenant secret reads) to make a
  build green. A registry tuned until everything passes is worse than none.
- Where a fact about a third-party platform is needed (Cloudflare observability
  export path, Modal sandbox/tunnel lifecycle), **verify against current docs**
  before designing an adapter. These change; the interface does not.

## Scope note

This pack is design + diagnosis. The companion bridge test harness
(`protocol.py`, `fake_control_plane.py`, `mock_opencode.py`,
`test_bridge_conformance.py`) is the first concrete instance of the model
described in `05` and should sit at `packages/sandbox-runtime/tests/harness/`.
