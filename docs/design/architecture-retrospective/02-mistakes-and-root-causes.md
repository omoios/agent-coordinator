# 02 — Mistakes & root causes

Each item: **symptom → root cause → fix → verify**. The *verify* step is the
acceptance test. Ordered by likely blast radius.

---

## M1 — Forking a single-tenant system without re-deriving the trust boundary

**Symptom:** General flakiness that clusters around tenancy, credentials, and
cross-service calls; "works in one part, breaks when it reaches the other side."

**Root cause:** The upstream assumes one trust domain, one credential set, one
happy path. Multi-tenancy, BYOK credentials, the LiteLLM gateway, and swappable
providers were layered on top without making the tenant boundary a first-class,
enforced concept.

**Fix:** Make `TenantContext` an explicit value that threads through every port
(see Identity & Tenancy port in `04`). Enforce tenant isolation as an
*assertion*, not an assumption.

**Verify:** A negative test that a principal in tenant A cannot read tenant B's
secrets, sessions, or repos — and that it **fails closed** by default.

---

## M2 — Durable Object routing-key mismatch (highest-probability cause of "syncing")

**Symptom:** Client prompts seem to go nowhere; the bridge appears to connect but
nothing syncs; intermittent "credentials rejected"; the sandbox shuts down for
no clear reason.

**Root cause:** The DO is keyed on `${organizationId}:${sessionId}`, but the
bridge dials `wss://<control>/api/sessions/{session_id}/ws?type=sandbox` with
**only the session_id**. If the WS-upgrade route resolves the DO id differently
from how session creation resolved it, the bridge lands on a *different, empty*
DO. Then:
- Client prompts queue in DO-A; the bridge attaches to DO-B and never sees them.
- DO-B has no `sandbox` row, so `auth_token_hash` is null, so the bridge fails
  the SHA-256 auth check, gets 401/410, raises `SessionTerminatedError`, and
  exits with code 0 — which the supervisor reads as a graceful shutdown and tears
  the whole sandbox down.

One mismatch produces the entire "syncing + messages not delivering + creds
rejected + sandbox dies" cluster.

**Fix:** Make the DO identity derivable from what the bridge actually presents.
Either carry the org in the WS path or a handshake header, or stop keying the DO
on `org:session` and enforce tenancy as a column check *inside* the DO.

**Verify:** A test that creates a session, dials the bridge WS with only the
`session_id`, and asserts the bridge reaches the DO instance holding the matching
`auth_token_hash`.

---

## M3 — HTTP path prefix inconsistency between WS and tool clients

**Symptom:** Streaming "sort of works," but PR creation, media uploads, child
tasks, and OAuth token refresh silently fail.

**Root cause:** `DEVIATIONS.md` change #1 moved the bridge WS dial to
`/api/sessions/{id}/ws`, but the sandbox HTTP tool clients were not moved with
it. These still use the bare `/sessions/...` (or `/sandbox/...`) prefix:

- `tools/_bridge-client.js` → `/sessions/{id}/children` (spawn/cancel/status)
- `bin/upload-media.js` → `/sessions/{id}/media`
- `plugins/inspect-plugin.js` → `/sessions/{id}/pr`
- `plugins/codex-auth-plugin.js` → `/sessions/{id}/openai-token-refresh`
- `entrypoint.py` `_report_fatal_error` → `/sandbox/{id}/error`

If the Hono router mounts session routes under `/api`, every one of these 404s
while the WS works.

**Fix:** Centralize the control-plane base path in one constant on both sides.
Audit every URL the sandbox constructs.

**Verify:** A test that enumerates every control-plane URL built in the sandbox
runtime and asserts the prefix matches the router's mount point.

---

## M4 — Credentials are over-determined (three mechanisms, each silently no-ops)

**Symptom:** "Credentials aren't attaching." Models 401/404 even though a key
was provided somewhere.

**Root cause:** Three layered credential mechanisms, each able to silently fail:

1. **D1 BYOK passthrough** — `user_env_vars` merged into sandbox env, with the
   shared `llm-secrets` Modal secret as a fallback read from `os.environ` on the
   calling function (deliberately not passed to `Sandbox.create`). If the Worker
   never populates `user_env_vars` from the secret store, the key never boards.
2. **LiteLLM gateway (T5)** — the control plane mints a run-scoped virtual key,
   injects `OPENAI_BASE_URL` + `OPENAI_API_KEY`, and **strips all raw provider
   keys**. But the route table only has the `dev-mock` route; real model
   identifiers (`anthropic/…`, `fireworks-ai/…`) are **not mapped**. So when the
   gateway is on, keys are stripped **and** there is no route → guaranteed 401/404
   for any real model. The security invariant is on; the thing that makes
   credentials *work* is off.
3. **`write-auth.js`** maps `OPENAI_API_KEY` → the `openai` provider, but OpenCode
   is asked to run `anthropic/…`. Model id, gateway route, and credential are
   three things that must agree; today they only agree for `dev-mock`.

**Fix:** Pick **one** credential mode for the demo and make it end-to-end. Easiest:
bypass the gateway, pass the tenant's real provider key through `user_env_vars`,
let `write-auth` register it, run a real `anthropic/…` model. Get a green path.
*Then* enable the gateway with real routes as a separate, separately-tested step.
Do not run both half-configured.

**Verify:** End-to-end test: prompt → `execution_complete(success=true)` with a
real provider via the chosen mode. Plus a fault test that a stripped-key +
unrouted-model combination surfaces a `provider_auth_error`, not a silent hang.

---

## M5 — A trace mechanism exists but is unobservable

**Symptom:** "There's no trace in development." Debugging requires correlating by
hand across two systems.

**Root cause:** `TRACE_ID` is injected by the manager, bound to the supervisor
and bridge loggers, sent as `X-Trace-ID` on the WS handshake, and captured by the
DO. The bones are right. But:
- Logs go to **two sinks** — Modal stdout (sandbox) and Cloudflare logs (control
  plane) — with no join.
- The trace only attaches if the Worker **generates** an `x-trace-id` per request;
  if it doesn't, it's blank end-to-end.

**Fix (demo):** Emit a handful of span events (`sandbox.spawn`, `bridge.connect`,
`prompt.start`, `execution_complete`) keyed by `trace_id` into the DO's existing
`events` table and render them in one view. Mint the trace_id at ingress so it's
never blank.

**Fix (durable):** Adopt OpenTelemetry semantics — W3C trace-context propagation
(the formal version of the `TRACE_ID`/`X-Trace-ID` hack), spans, recorded
exceptions, one sink via the Collector. See Observability port in `04`.

**Verify:** A single request produces one trace spanning ingress → DO → sandbox →
bridge, queryable by trace_id in one place.

---

## M6 — "Modal is deleting our resources" is a category error

**Symptom:** Tunnels vanish; proxies stop working; snapshots/sandboxes seem to
disappear.

**Root cause:** Modal sandboxes are ephemeral *by contract*: they terminate on
entrypoint exit, explicit termination, timeout, idle timeout, or OOM. Network
tunnels are active only while the sandbox is in the Started state — they die with
it. Snapshot images are garbage-collected when nothing references them. And the
DO's own alarm actively drives inactivity → snapshot → stop. Nothing is being
"deleted"; the platform is doing what it's designed to do, and standing up a
tunnel/proxy expecting persistence fights it.

**Fix:** Treat tunnels and sandboxes as disposable. Treat the snapshot
`image_id` and `modal_object_id` as the durable handle — persist them
synchronously on create (the `sandbox` table). Make `restore_from_snapshot` the
default resume path. Front any stable address with a control-plane URL, never a
raw Modal tunnel.

**Verify:** Kill a sandbox, then resume the session and confirm state is intact
via restore. A test that `modal_object_id` + snapshot `image_id` are persisted
before the spawn call returns.

---

## M7 — Everything coupled through live infrastructure (can't test in isolation)

**Symptom:** Must mock huge swaths to test anything; can't exercise pieces
separately; flakiness is undiagnosable.

**Root cause:** Components only talk to each other through real infra — the bridge
only speaks to a real DO over real WSS, the DO only speaks to a real Modal
endpoint, credentials only resolve through real D1 and a real provider. There are
no seams to test against. The abstractions that *would* be seams
(`SandboxProvider`, `SourceControlProvider`, the OpenCode-independent bridge
protocol) exist but are unexercised.

**Fix:** Every cross-process boundary becomes a port with an interface, a real
adapter, a fake adapter, and a contract test both pass. The bridge test harness
is the first instance (`05`).

**Verify:** The full prompt → stream → `execution_complete` loop runs in CI with
no Modal, no Cloudflare, no OpenCode binary.
