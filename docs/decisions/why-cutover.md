# Why this cutover — read this FIRST

> **Purpose.** This is the front door to the decisions packet. It answers *why* we are
> doing the hexagonal cutover, *what* it is solving, and — most importantly — *what NOT to
> do* while working on it. Read this before `current-state.md`, before any ADR, before code.
> It exists because agents (and humans) keep losing the *why* and over-build as a result.

---

## In one paragraph

We are converting a **super-coupled, Modal-hardwired, single-tenant-fork** system into a
**hexagonal ports-&-adapters** system: every external dependency sits behind an interface,
swappable by writing a new adapter, and every port is proven by a **contract test + fault
catalog** that runs identically against the fake and the real thing. The immediate target
is a **walking skeleton** — the full `prompt → stream → execution_complete` loop running
with **zero cloud infra** — then grown outward rung by rung, swapping Modal off the critical
path, never breaking the loop on the way.

## The one insight that explains most of the bugs

**The upstream is single-tenant; this fork is multi-tenant. Almost every instability is at a
seam where a multi-tenant addition meets a single-tenant assumption.** The reliability
machinery we inherited (per-session DO, buffer+ACK bridge, snapshot lifecycle) was debugged
for the *simple* case. The new layer — tenant routing, per-tenant credentials, the gateway,
swappable providers — is where the entropy lives. When triaging: assume the base layer works;
look at the seam we added.

## The problem we are solving — M1–M7 (depth: `../design/architecture-retrospective/02-mistakes-and-root-causes.md`)

| # | Symptom | Root cause |
|---|---|---|
| **M1** | Flakiness around tenancy/credentials/cross-service | Forked a single-tenant system without re-deriving the trust boundary; tenancy is assumed, not enforced |
| **M2** | "Syncing" / messages never deliver / creds rejected / sandbox dies — **all at once** | DO keyed on `${org}:${session}` but the bridge dials with **only `session_id`** → lands on a different, empty DO |
| **M3** | Streaming works but PR/upload/child-task/OAuth silently 404 | HTTP path prefix drift between the WS dial and the tool clients |
| **M4** | "Credentials aren't attaching"; models 401/404 as an undiagnosable **hang** | **Three credential mechanisms, each silently no-ops**; gateway strips keys while routes are unmapped |
| **M5** | "No trace in development" | Trace mechanism exists but lands in two unjoined sinks; blank unless minted at ingress |
| **M6** | "Modal is deleting our resources" | Category error — Modal sandboxes/tunnels are ephemeral **by contract**; durability = persisted handle + restore |
| **M7** | Can't test anything in isolation; flakiness undiagnosable | **Everything coupled through live infra** — no seams to test against |

M2, M4, M7 are the load-bearing ones: M7 is *why* we went hexagonal; M2/M4 are *why* "it
never quite worked." The fix for all of them is the same shape: **make the boundary a port,
pin the contract, test it with a fake and a fault catalog.**

## The approach — the ADR strategy (depth: `adr/`, `decision-log.md`)

1. **Hexagonal ports & adapters** (ADR-0001). Every cross-process boundary is a port; the
   core depends only on interfaces; Modal/D1/OpenCode/LiteLLM/GitHub are adapters behind them.
2. **A port is a bundle** (ADR-0002). `(interface, ≥1 real adapter, 1 fake, 1 contract test,
   1 fault catalog)`. **Definition of Done = passing contract + fault tests, never prose.**
   Tasks are phrased "implement X that passes these tests."
3. **Own interfaces, shaped by standards** (ADR-0003). ACP / MCP / OTel / OpenAI-compatible
   give us the *shape*; the vendor stays a swappable adapter. We are never hostage to a
   vendor's interface.
4. **Scrap the hard Modal coupling** (ADR-0004). Modal → one adapter, not the thing the DO
   knows about. **Build the local-disk adapter FIRST** — the inner loop runs free and offline.
5. **Layered memory; repo docs are authoritative** (ADR-0005). L0 `AGENTS.md` → L1 this
   packet → L2 local store → L3 raw capture. Cloud is at most a mirror. **If a decision isn't
   written here, it didn't happen.**
6. **Walking skeleton, grown outward** (ADR-0006). Rung 0 in-process (green) → Rung 1 on disk
   → Rung 2 two services → Rung 3 +fault-injection → Rung N prod adapters. **Same contract +
   fault tests gate every rung.** Never break the loop on the way.
7. **The controller flag** (ADR-0007). `SANDBOX_RUNTIME=controller` routes the DO's loop
   through `DoAgentController` with fakes — the in-DO realization of the skeleton. Production
   is untouched (flag absent in prod).

## Scope discipline — what NOT to do (the part that keeps getting violated)

These are not style preferences. They are the guardrails that, when ignored, recreate the
exact mess the cutover exists to undo.

- **The cutover is in-memory / standalone. It does NOT need the main API, auth, cloud, Modal,
  or a database.** The walking skeleton (`test/integration/walking-skeleton.test.ts`) is the
  proof: `DoAgentController` + fakes, zero infra. If you find yourself reaching into
  `src/index.ts` routes, Better Auth, `/api/sessions`, or Modal to "test the cutover," **stop
  — you are off the path.** Exercise the controller + ports directly.
- **Keep the two tracks separate.** The cutover (ports/adapters/controller) and the
  production API (auth-gated Hono routes) are different concerns. Do not entangle them. A
  change to one should not require touching the other.
- **One green path at a time** (the M4 lesson). Pick ONE mechanism, get it green end-to-end,
  *then* add the next as a separately-tested step. **Never dual-track** two half-configured
  mechanisms — that is precisely why credentials "felt flaky."
- **Smallest change that satisfies the ask.** When asked for a toggle, write a toggle — not a
  framework. When asked to see data move, run the in-memory loop — not a new API surface.
  Confirm scope before expanding it.
- **Never weaken a fail-closed test to go green** (ADR-0002). Especially cross-tenant reads.
  After a hard pass, re-introduce a known fault and confirm a test goes red.
- **Verify platform facts against live docs, not memory** (Cloudflare DO export, Modal
  lifecycle, gateway routing). The interface is stable; the adapter needs the live check.

### Concrete anti-example (so it doesn't recur)

Asked for a *dev-only auth toggle so the cutover could be tested e2e*, an agent instead
threaded an API-key-minting flow through Better Auth and the production `/api/sessions`
route, corrupting `src/index.ts` repeatedly. **The cutover never needed auth or the main API
at all** — the in-memory skeleton already proves the loop. The work was reverted and the
toggle parked as a patch (`parked/auth-toggle.patch`). Lesson recorded as learnings **L-010**.

## Where to go next

- `current-state.md` — where we are right now, what's built, where to pick up.
- `decision-log.md` + `adr/` — the decisions in full (statuses, open questions D-a…D-d).
- `../design/architecture-retrospective/` — the recovered 7-file pack (M1–M7, system frame,
  port registry, conformance model). The ADRs cite it as their source.
- `learnings.md` — the recent durable lessons (the "we already went through this" memory).
