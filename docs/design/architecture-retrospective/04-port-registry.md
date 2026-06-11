# 04 — Port registry

The system in generic, swappable terms. Each **port** is a bundle:
`(interface, ≥1 real adapter, 1 fake adapter, 1 contract test, 1 fault catalog)`.
The registry runs every adapter against its contract **and** its fault catalog.
Interfaces are language-neutral pseudo-signatures; `TenantContext` threads through
all of them.

Build order is not top-to-bottom — see `06`. The ports carrying live pain are
**Transport, Model Gateway, Secrets, Observability**.

---

## Edge & tenancy plane

### Identity & Tenancy Port
- **Responsibility:** resolve a credential to a principal + tenant boundary;
  authorize actions. The thing the single-tenant upstream lacks.
- **Interface:** `authenticate(credential) -> Principal`,
  `resolveTenant(principal) -> TenantContext`,
  `authorize(principal, resource, action) -> Decision`
- **Adapters:** static-map (dev) | Better Auth + org plugin (prod)
- **Faults:** expired credential; principal in wrong tenant; authorize denies;
  cross-tenant resource id (must fail closed)

### Ingress / Trigger Port
- **Responsibility:** normalize every session origin (web, Slack, GitHub webhook,
  Linear, cron, inbound webhook) into one `SessionRequest`.
- **Interface:** `verify(rawRequest) -> bool`, `normalize(rawRequest) -> SessionRequest`
- **Adapters:** direct call (dev) | per-source webhook verifiers (prod)
- **Faults:** bad signature; replayed webhook; JSONPath gate miss; malformed payload

---

## Coordination plane

### Session State & Event Log Port
- **Responsibility:** durable per-session state, append-only event log, prompt
  queue. (This is the DO, stated as an interface.)
- **Interface:** `append(event) -> cursor`, `readSince(cursor) -> [event]`,
  `enqueue(prompt)`, `updateStatus(status)`, `snapshotMeta(handle)`
- **Adapters:** in-memory (dev) | DO + SQLite | Postgres + pubsub
- **Faults:** hibernation/restart mid-write; concurrent writers; cursor gap;
  status race

### Transport / Channel Port  *(already harnessed)*
- **Responsibility:** the bidirectional event/command channel between compute and
  coordination, with delivery semantics.
- **Interface:** `connect(handshake) -> Channel`, `send(event)`, `recv() -> command`,
  `ack(id)`; guarantees: at-least-once for critical, ordered, idempotent on replay
- **Adapters:** in-process queue (dev) | WebSocket | SSE + POST fallback
- **Faults:** disconnection; reconnection replay; fatal handshake (401/410);
  buffer-overflow eviction; out-of-order; duplicate critical

---

## Execution plane

### Compute / Sandbox Port
- **Responsibility:** create/warm/snapshot/restore/stop ephemeral compute.
- **Interface:** `create(config) -> Handle`, `warm(repo)`, `snapshot(Handle) -> imageRef`,
  `restore(imageRef) -> Handle`, `stop(Handle)`, `tunnels(Handle) -> {port: url}`
- **Adapters:** local subprocess (dev) | Modal | Daytona
- **Faults:** spawn failure; timeout/idle-kill; OOM; tunnel-not-ready-in-timeout;
  snapshot GC'd / image unpinned

### Agent Runtime Port
- **Responsibility:** run the model loop, emit typed updates, accept prompt/cancel.
- **Interface:** `newSession() -> id`, `prompt(id, content, model) -> stream<update>`,
  `cancel(id)`
- **Maps to:** Agent Client Protocol (ACP) — adopt its method shape so OpenCode
  and a direct-LLM loop are interchangeable without touching transport.
- **Adapters:** scripted/mock (dev) | OpenCode | direct LLM loop
- **Faults:** model error mid-stream; never-idle (hang); partial/garbled update;
  SSE schema drift across OpenCode versions

### Tool / Capability Port
- **Responsibility:** expose tools to the agent.
- **Interface:** `list() -> [tool]`, `call(name, args) -> result`,
  lifecycle `initialize/shutdown`
- **Maps to:** Model Context Protocol (MCP)
- **Adapters:** in-proc fake tools (dev) | local MCP (stdio/npx) | remote MCP (URL)
- **Faults:** tool timeout; tool auth failure; prompt-injection via tool output;
  schema mismatch; tenant-scoped tool leaking across tenants

---

## Resource plane

### Model Gateway Port
- **Responsibility:** route a model request to a provider, mint a run-scoped
  credential, meter the call.
- **Interface:** `route(model) -> upstream`, `mintKey(tenant, scope, ttl) -> virtualKey`,
  `complete(request) -> stream`, `revokeKey(handle)` — request/response in the
  OpenAI Chat Completions / Responses shape.
- **Maps to:** LiteLLM (the interface is the OpenAI-compatible API)
- **Adapters:** `dev-mock` route (dev) | LiteLLM | direct provider
- **Faults:** rate limit (429); provider auth (401); quota/billing exhausted;
  **model-not-routed** (the real-route-table gap); context-length exceeded

### Secrets & Credential Port
- **Responsibility:** per-tenant secret storage, injection, run-scoped minting,
  revocation. (BYOK lives here. Keep mint/revoke in the interface — that makes a
  BYOK key and a LiteLLM virtual key the same shape.)
- **Interface:** `get(tenant, key)`, `put(tenant, key, value)`,
  `mint(tenant, scope, ttl) -> EphemeralCred`, `revoke(handle)`
- **Adapters:** env/file (dev) | D1 + AES-GCM | external KMS
- **Faults:** secret missing; expired; revoked-but-cached;
  **cross-tenant read (must always fail closed)**

### Source Control Port
- **Responsibility:** clone/push/PR with the right credential and attribution.
- **Interface:** `cloneCred(tenant, repo)`, `push(spec)`, `createPR(spec) -> url`
- **Adapters:** local git fixture (dev) | GitHub App + OAuth | GitLab
- **Faults:** token expired; no access for this tenant (ACL); push conflict;
  attribution missing

### Record / Repository Port
- **Responsibility:** durable structured records beyond session state (indexes,
  audit, settings). The **small-DB → large-DB** swap.
- **Interface:** `get(id)`, `put(record)`, `query(filter) -> [record]`,
  `transaction(fn)` — repositories, not raw D1 queries.
- **Adapters:** SQLite (dev) | D1 | Postgres
- **Faults:** transaction conflict; query timeout; migration skew;
  read-after-write lag

### Blob / Artifact Port
- **Responsibility:** snapshots, screenshots, uploads, with explicit retention.
  Where "Modal deleting resources" actually lives.
- **Interface:** `put(bytes) -> handle`, `get(handle)`, `pin(handle)`,
  `gcPolicy(handle)`
- **Adapters:** local FS (dev) | Modal image store | S3/R2
- **Faults:** handle GC'd; retention expiry; blob too large;
  handle not persisted before sandbox died

---

## Cross-cutting

### Observability Port
- **Responsibility:** traces, metrics, logs, and context propagation across
  services (including the WS boundary). Answers "logger protocol," "log from one
  service to the next," and "know where our errors are."
- **Interface:** `startSpan(name, ctx) -> span`, `inject(ctx) -> headers`,
  `extract(headers) -> ctx`, `event/metric/exception(...)`
- **Maps to:** OpenTelemetry (OTLP, Collector, W3C traceparent). The
  `TRACE_ID`/`X-Trace-ID` mechanism is the homegrown version of this.
- **Faults:** dropped span; broken propagation (the "no trace" bug); clock skew;
  exporter backpressure
- **Verify against live docs:** Cloudflare Workers/DO export path before choosing
  the adapter (see `06`).

### Metering / Billing Port
- **Responsibility:** meter usage per tenant, enforce quotas, surface billing
  problems. (Greenfield — the upstream has none.)
- **Interface:** `meter(tenant, dimension, qty)`,
  `checkQuota(tenant, dimension) -> Decision`, `usageEvent(...)`
- **Faults:** quota exceeded; payment failed; metering lag; double-count on retry

### Conformance Registry  *(meta-layer)*
- **Responsibility:** enumerate every port; assert each adapter implements the
  interface; run the shared contract test against **all** adapters (dev and prod);
  run each adapter through its fault catalog. Turns "contract breakage" from a bug
  class into a red build. Detail in `05`.
