# Fault catalog — the load-bearing bearings

> **DRAFT — confirm/edit each row.** Kevin asked: for each load-bearing fault, *what it is,
> how it is, why it is* + a few thoughts. This is that. "Bearings" = the faults the whole
> structure rests on — the negative tests you must never weaken to go green. If one of these
> is soft, the registry lies.
>
> Format per fault: **What** (the failure) · **How** (how it manifests / how we inject &
> assert it) · **Why** (why it's load-bearing — what breaks silently if it's missing) ·
> **Thoughts** (open questions for Kevin).
>
> Ports & faults are from `docs/design/architecture-retrospective/04-port-registry.md`.
> Mistakes referenced as M1–M7 are from `…/02-mistakes-and-root-causes.md`.

---

## Tier 1 — the five that probe our actual historical bugs

These five, from recovered pack `05`, map 1:1 to the failures that actually bit us. If we
keep only five tests, these are them.

### F1 · DO routing-key resolution (probes M2 — the "syncing" cluster)
- **What:** a `session_id`-only bridge dial must reach the *same* DO instance that holds the
  matching `auth_token_hash` — not a different, empty `org:session` DO.
- **How:** create a session; dial the sandbox WS with only the `session_id`; assert the DO
  reached is the one carrying that session's `auth_token_hash` (auth succeeds, prompt queue
  is the same one the client wrote to).
- **Why:** one routing mismatch produces the *entire* "syncing + messages not delivering +
  creds rejected + sandbox dies" cluster — the bridge lands on an empty DO, fails the
  SHA-256 check, gets 401/410, exits 0, supervisor reads graceful shutdown, tears the
  sandbox down. This is the single highest-probability cause of our pain.
- **Thoughts:** the durable fix is making DO identity *derivable from what the bridge
  presents* — carry org in the WS path/handshake header, or stop keying the DO on
  `org:session` and enforce tenancy as a column check inside the DO. Which? (ADR candidate.)

### F2 · At-least-once reconnect (probes the sync guarantee directly)
- **What:** an unacked **critical** event survives a dropped socket and is re-sent with the
  *same* ackId on reconnect — exactly once observed at the client.
- **How:** leave a critical event unacked; drop the WS; reconnect; assert the same ackId is
  re-sent and the client sees it once (idempotent dedup on `(run_id, ackId)`).
- **Why:** "messages aren't delivering" is this guarantee failing. It's the closest direct
  probe of the reliability property the whole transport exists to provide.
- **Thoughts:** keep this even if we keep nothing else. Critical set = `execution_complete,
  error, snapshot_ready, push_complete, push_error`. Confirm that set hasn't grown.

### F3 · Cross-tenant fail-closed (probes M1 — the tenancy boundary)
- **What:** a principal in tenant A **cannot** read tenant B's secrets, sessions, or repos —
  and the default on any ambiguity is *deny*.
- **How:** seed two tenants; with A's principal, attempt to read B's secret / session / repo
  by id; assert deny (not empty-200, not partial — explicit closed).
- **Why:** we forked a single-tenant system; almost every instability is a multi-tenant
  addition meeting a single-tenant assumption. This is the one fault that is a security
  incident, not a bug. **Never, ever soften this to go green.**
- **Thoughts:** this must hold at *every* port that takes a tenant id (Secrets, Record,
  Source Control, Session). It's not one test — it's a property asserted per port.

### F4 · Credential end-to-end, one mode (probes M4)
- **What:** prompt → `execution_complete(success=true)` through **one** chosen credential
  mode; and a stripped-key + unrouted-model combo surfaces `provider_auth_error`, **not a
  silent hang**.
- **How:** happy path with the chosen mode (BYOK passthrough first); then the negative —
  gateway-on + real model unmapped → assert a typed auth error reaches the client fast.
- **Why:** today three credential mechanisms each silently no-op; the security invariant
  (strip keys) is on while the thing that makes creds *work* (real routes) is off → guaranteed
  401/404 that presents as a hang. A hang is the worst failure: undiagnosable. Make it loud.
- **Thoughts:** **pick one mode, get it green, then add the gateway as a separate tested
  step.** Do not run BYOK + LiteLLM both half-configured (that's why it "feels flaky").

### F5 · Bridge↔DO event-set conformance (probes the drift class)
- **What:** both languages assert against one shared contract — the DO handles every event
  the bridge can emit, and emits only commands the bridge understands; the bridge's
  `CRITICAL_EVENT_TYPES` matches the contract.
- **How:** a shared `protocol.json`; a TS test (DO side) + a Python test (bridge side) both
  load it and assert. Changing one side without the other → red build.
- **Why:** `DEVIATIONS.md` warns *in prose* "mirror any bridge change in the DO." A prose
  warning is the bug class. This turns it into a build failure — the gRPC/Avro "schema
  violation throws loud flags" intuition Kevin described.
- **Thoughts:** harness exists (`packages/sandbox-runtime/tests/harness/`). Confirm the TS
  side asserts against the *same* `protocol.json`, not a hand-copied list.

---

## Tier 2 — per-port load-bearing fault (the one that must fail loud)

For each port, the single fault that, if soft, makes the port lie. Full fault lists live in
the port registry; these are the bearings.

| Port | Load-bearing fault | What / How / Why (condensed) |
|---|---|---|
| **Identity & Tenancy** | cross-tenant resource id | *What:* B's id presented in A's context. *How:* inject foreign id; assert deny-closed. *Why:* see F3 — security, not bug. |
| **Ingress / Trigger** | replayed webhook | *What:* same signed webhook delivered twice. *How:* replay; assert second is rejected/idempotent. *Why:* a replayed trigger spawns a duplicate run / double-bills. |
| **Session State & Event Log** | hibernation mid-write | *What:* DO hibernates/restarts between append and ack. *How:* kill mid-append; reopen; assert no lost/dup event, cursor gap tolerated. *Why:* this *is* our durability promise; a lost critical event = lost run. |
| **Transport / Channel** | duplicate critical / out-of-order | *What:* same critical event twice, or seq 8 before 7. *How:* inject; assert dedup by `(run_id,seq)` + reorder at read via `ORDER BY seq`, no head-of-line block. *Why:* gaps must be *tolerated*, dupes *dropped* — else syncing stalls or double-renders. |
| **Compute / Sandbox** | snapshot GC'd / handle unpersisted | *What:* restore from an image Modal already GC'd, or sandbox dies before its handle was persisted. *How:* expired/unreferenced ref → assert fall back to cold create, never boot silently-empty; assert `modal_object_id`+`image_id` persisted *before* create returns. *Why:* M6 — "Modal deleting our resources" is really us not persisting the durable handle. |
| **Agent Runtime** | never-idle hang | *What:* model loop streams then stalls forever past the inactivity timeout. *How:* fake agent stalls 120s; assert stall-timeout fires, `stop()` called, degraded status surfaced. *Why:* a hang is the undiagnosable failure; the timeout converts it to a named event. |
| **Tool / Capability** | tenant-scoped tool leak | *What:* a tool scoped to tenant A is callable / returns data for B; or prompt-injection via tool output escalates. *How:* call B's tool as A; assert deny + injection contained. *Why:* tools are the widest blast radius for a tenancy break. |
| **Model Gateway** | model-not-routed | *What:* a real model id (`anthropic/…`) with no route while keys are stripped. *How:* assert explicit `model_not_routed` / `provider_auth_error`, not a hang. *Why:* the exact M4 gap — the gateway's security invariant is on, its routing is off. |
| **Secrets & Credential** | cross-tenant read / revoked-but-cached | *What:* A reads B's secret, or a revoked cred still works from cache. *How:* assert fail-closed read; revoke then assert next use fails. *Why:* the most valuable negative test in the registry; the easiest to quietly soften. |
| **Source Control** | no-access-for-tenant (ACL) | *What:* tenant lacks access to a repo but clone/push proceeds. *How:* assert ACL blocks clone/push; assert attribution present on push. *Why:* upstream skips access-validation entirely (single-tenant assumption); this is where it bites. |
| **Record / Repository** | migration skew / txn conflict | *What:* schema drift between adapters, or a lost-update under concurrent writers. *How:* assert migration parity dev↔prod; assert txn conflict surfaces, not silently last-write-wins. *Why:* the small-DB→large-DB swap (D1→PG) hides skew bugs that only appear in one adapter. |
| **Blob / Artifact** | handle not persisted before death | *What:* snapshot/screenshot handle lost because sandbox died before we stored it. *How:* kill sandbox post-capture/pre-persist; assert handle was persisted synchronously (or the loss is reported, never silent). *Why:* silent artifact loss = "where did my snapshot go." |
| **Observability** | broken propagation across the WS hop | *What:* trace context doesn't cross the WS boundary into the bridge → blank/split trace. *How:* one request; assert one trace spans ingress → DO → sandbox → bridge, queryable by `trace_id` in one place. *Why:* M5 — a trace that lands in two unjoined sinks is not a trace. |
| **Metering / Billing** | double-count on retry | *What:* a retried operation meters twice. *How:* force a retry; assert metering is idempotent per `(run_id, dimension, op)`. *Why:* greenfield port; double-billing is a trust-killer and the obvious retry bug. |

---

## How we run the bearings

- Every row above is an injectable test. Tier 1 lives close to the loop (the conformance
  harness + `test/integration/`); Tier 2 lives in each port's fault catalog.
- **Disruption while running** (Kevin's "add errors in and it still works"): the disruptor
  (`src/lib/ports/disruptor.ts`) wraps an adapter and triggers these faults mid-run; the
  assertion is *keeps working* **or** *fails at the named seam* — never silent.
- **Handoff integrity check:** after any pass that was supposed to be hard, re-introduce one
  bearing fault (e.g. a cross-tenant read) and confirm a test goes red. If everything still
  passes, a contract or fault got declawed — find it.
