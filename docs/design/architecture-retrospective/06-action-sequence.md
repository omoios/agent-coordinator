# 06 — Action sequence

Prioritized so each step turns a class of "undiagnosable flakiness" into a named,
tested boundary. Do not build all 14 ports at once.

## Remediation sequence

1. **Prove or disprove the routing key (M2).**
   One test: a `session_id`-only bridge dial reaches the DO holding the matching
   `auth_token_hash`. This likely resolves the bulk of the syncing problem.
   *Done when:* the test passes against the real DO.

2. **Audit control-plane URL prefixes (M3).**
   Centralize the base path on both sides. One test enumerating every URL the
   sandbox runtime constructs and asserting the prefix matches the router mount.
   *Done when:* PR creation, media upload, child tasks, and OAuth refresh all
   reach a real handler.

3. **Get one credential mode green end-to-end (M4).**
   Pick BYOK passthrough. Prompt → `execution_complete(success=true)` with a real
   provider. Gateway + real routes come later as a separate tested step.
   *Done when:* a real model responds, and a stripped-key/unrouted combo surfaces
   `provider_auth_error` rather than hanging.

4. **Stand up the isolation harness (M7).**
   Fake control plane + local sandbox provider + `dev-mock` model so the whole
   loop runs in CI with no external infra. (Bridge harness already covers the
   transport leg.)
   *Done when:* `pytest tests/harness` is green in CI.

5. **Write the bridge↔DO event conformance test.**
   Shared `protocol.json`; Python asserts the bridge's critical set; TS asserts
   the DO handles every event and emits only known commands.
   *Done when:* changing one side without the other turns the build red.

6. **Fix durability of ephemeral resources (M6).**
   Persist `modal_object_id` + snapshot `image_id` synchronously on create; make
   `restore_from_snapshot` the default resume; stop expecting tunnels to outlive
   sandboxes.
   *Done when:* killing a sandbox and resuming restores state intact.

7. **Make the trace observable (M5).**
   Mint trace_id at ingress; emit span events keyed by trace_id into the DO
   `events` table for the demo; plan the OpenTelemetry adapter for durable.
   *Done when:* one request yields one trace, ingress → DO → sandbox → bridge,
   queryable in one place.

Then expand the remaining ports (`04`) behind their interfaces, each with fake +
contract + fault catalog, lowest-pain ports last.

## Verify against live docs before designing these adapters

These are platform facts that change and must not be designed from memory. Pin
them against current vendor docs first; the **interface stays stable, only the
adapter needs the live check.**

- **Cloudflare Workers / Durable Objects observability export.** Confirm how a
  trace leaves the Worker/DO and reaches the same sink as Modal logs — OTLP
  export vs a tail/logpush consumer vs an analytics binding — and the propagation
  header story across the WS boundary into the bridge. If the export mechanism is
  assumed wrong, every instrumented span inherits the mistake. (Observability port.)

- **Modal sandbox & tunnel lifecycle.** Confirm current termination triggers
  (entrypoint exit, explicit terminate, timeout, idle timeout, OOM), that tunnels
  are live only while the sandbox runs, and that snapshot images are GC'd when
  unreferenced. Drives the durability fix in step 6. (Compute/Sandbox + Blob ports.)

- **LiteLLM gateway API + routing config.** Confirm the current model-routing
  config shape and the OpenAI-compatible request surface before wiring real
  routes (the gap behind M4). (Model Gateway port.)

## Handoff guardrails (for the agents doing this work)

- **Definition of done is passing contract + fault tests**, not a description.
  Phrase tasks as "implement X that passes these tests."
- **Fault catalogs are the spec.** Do not soften a negative test — especially
  fail-closed cases — to go green.
- **Spot-check the registry still has teeth** after each pass: re-introduce a
  known fault and confirm a test goes red.
