# Port Catalog — the whole-app hexagonal inventory

> **Status:** Proposed catalog (authored 2026-06-05). The complete port inventory
> for the agent platform: 15 ports across 5 planes, each mapped to an industry
> standard where one exists, each with an adapter ladder (dev Fake → prod) and a
> fault catalog. The **Conformance Registry** (§7) runs every adapter through the
> shared contract test + its faults, so drift is a red build, not a prod incident.
>
> Companion: `./architecture-ports.md` owns the cheapest→costliest **ladders**,
> the **testing tiers**, and the **walking-skeleton** methodology; this doc owns
> the **inventory + conformance meta-layer**. `./decoupled-architecture.md` is the
> deep dive on the already-built core (SandboxProvider/CodingAgent/Controller/EventSink).

## 1. Why this exists

The single-tenant upstream had none of the tenancy, gateway, metering, or
observability surface a hosted multi-tenant platform needs. Rather than bolt
those on, every external dependency becomes a **port** with a `TenantContext`
threaded through it. The domain core depends only on ports; dev wires Fakes
(in-memory, on a laptop), prod wires real adapters, and **the same contract test
runs against both** so they cannot diverge.

## 2. The 15 ports (5 planes)

| Plane | Port | Maps to | Dev adapter | Prod adapter(s) | Status |
|---|---|---|---|---|---|
| **Edge & tenancy** | Identity & Tenancy | — | static-map | Better Auth + org plugin | new |
| | Ingress / Trigger | — | direct | web/Slack/GitHub/Linear/cron/webhook | new |
| **Coordination** | Session State & Event Log | — | in-memory | DO+SQLite · Postgres+pubsub | partial (EventSink built) |
| | Transport / Channel | — | in-process queue | WebSocket · SSE+POST | partial (harness built) |
| **Execution** | Compute / Sandbox | (Daytona shape) | local subprocess | Modal · Daytona | ✅ `SandboxProvider` |
| | Agent Runtime | **ACP** | scripted/mock | OpenCode · direct LLM loop | ✅ `CodingAgent` |
| | Tool / Capability | **MCP** | in-proc fake tools | local MCP · remote MCP | new |
| **Resource** | Model Gateway | OpenAI Chat/Responses | dev-mock | LiteLLM · direct provider | ✅ `ModelGateway` |
| | Secrets & Credential | (ESO GenericStore) | env/file | D1+AES-GCM · external KMS | ✅ `SecretsManager` (+mint/revoke) |
| | Source Control | — | local git fixture | GitHub App+OAuth · GitLab | new |
| | Record / Repository | — | SQLite | D1 · Postgres | new |
| | Blob / Artifact | — | local FS | Modal image store · S3/R2 | new |
| **Cross-cutting** | Observability | **OpenTelemetry** | console | OTLP/Collector | new |
| | Metering / Billing | — | in-memory | usage store + quota | new (greenfield) |
| | **Conformance Registry + Fault Catalog** | — | — | — | the meta-layer (§7) |

## 3. Port interfaces & fault catalogs (by plane)

### Edge & tenancy
- **Identity & Tenancy** — `authenticate(credential) -> Principal`,
  `resolveTenant(principal) -> TenantContext`, `authorize(principal, resource, action) -> Decision`.
  Threads `TenantContext` through every other port. *Faults:* expired credential,
  principal in wrong tenant, authorize→deny, cross-tenant resource id.
- **Ingress / Trigger** — `verify(rawRequest) -> bool`, `normalize(rawRequest) -> SessionRequest`.
  Normalizes web/Slack/GitHub/Linear/cron/webhook into one `SessionRequest`.
  *Faults:* bad signature, replayed webhook, JSONPath gate miss, malformed payload.

### Coordination
- **Session State & Event Log** — `append(event) -> cursor`, `readSince(cursor) -> [event]`,
  `enqueue(prompt)`, `updateStatus(status)`, `snapshotMeta(handle)`. The DO, as an
  interface. *Faults:* hibernation/restart mid-write, concurrent writers, cursor gap,
  status race. (`EventSink` is the append/readSince slice already built.)
- **Transport / Channel** — `connect(handshake) -> Channel`, `send(event)`,
  `recv() -> command`, `ack(id)`. *Guarantees:* at-least-once for critical, ordered,
  idempotent on replay. *Faults:* disconnection, reconnection replay, fatal handshake
  (401/410), buffer-overflow eviction, out-of-order delivery, duplicate critical.

### Execution
- **Compute / Sandbox** — `create(config) -> Handle`, `warm(repo)`, `snapshot(Handle) -> imageRef`,
  `restore(imageRef) -> Handle`, `stop(Handle)`, `tunnels(Handle) -> {port: url}`.
  See §4 for the Daytona-shaped lifecycle. *Faults:* spawn failure, timeout/idle-kill,
  OOM, tunnel-not-ready-within-timeout, snapshot GC'd / image unpinned.
- **Agent Runtime (ACP)** — `newSession() -> id`, `prompt(id, content, model) -> stream<update>`,
  `cancel(id)`. Adopting ACP's `session/new · session/prompt · session/update · session/cancel`
  makes OpenCode and a direct LLM loop swappable without touching transport.
  *Faults:* model error mid-stream, never-idle hang, partial/garbled update, schema drift across versions.
- **Tool / Capability (MCP)** — `list() -> [tool]`, `call(name, args) -> result`,
  lifecycle `initialize/shutdown`. *Faults:* tool timeout, tool auth failure,
  prompt-injection via tool output, schema mismatch, tenant-scoped tool leaking across tenants.

### Resource
- **Model Gateway** — `route(model) -> upstream`, `mintKey(tenant, scope, ttl) -> virtualKey`,
  `complete(request) -> stream`, `revokeKey(handle)`. Interface = OpenAI Chat/Responses shape
  (an industry default). *Faults (all injectable — each is a real prod failure):* 429,
  401, quota/billing exhausted, model-not-routed, context-length exceeded.
- **Secrets & Credential** — `get(tenant, key)`, `put(tenant, key, value)`,
  `mint(tenant, scope, ttl) -> EphemeralCred`, `revoke(handle)`. Keeping mint/revoke in
  the interface makes BYOK and the LiteLLM virtual key the *same shape*. *Faults:* secret
  missing, expired, revoked-but-cached, **cross-tenant read (must always fail closed)**.
- **Source Control** — `cloneCred(tenant, repo)`, `push(spec)`, `createPR(spec) -> url`.
  *Faults:* token expired, no access for this tenant (ACL), push conflict, attribution missing.
- **Record / Repository** — `get(id)`, `put(record)`, `query(filter) -> [record]`,
  `transaction(fn)`. Define repositories, not D1 queries → D1→Postgres is an adapter swap.
  *Faults:* transaction conflict, query timeout, migration skew, read-after-write lag.
- **Blob / Artifact** — `put(bytes) -> handle`, `get(handle)`, `pin(handle)`, `gcPolicy(handle)`.
  The interface forces a **durable handle + pin policy** — the fix for "Modal deleted our
  resources." *Faults:* handle GC'd, retention expiry, blob too large, handle not persisted
  before sandbox died.

### Cross-cutting
- **Observability (OpenTelemetry)** — `startSpan(name, ctx) -> span`, `inject(ctx) -> headers`,
  `extract(headers) -> ctx`, `event/metric/exception(...)`. The formal version of the
  `TRACE_ID → X-Trace-ID` hack (W3C `traceparent`); collapses the Modal-stdout / CF-logs split
  into one trace. *Faults:* dropped span, broken propagation (the "no trace" bug), clock skew,
  exporter backpressure.
- **Metering / Billing** — `meter(tenant, dimension, qty)`, `checkQuota(tenant, dimension) -> Decision`,
  `usageEvent(...)`. Greenfield (upstream had none). *Faults:* quota exceeded, payment failed,
  metering lag, double-count on retry.

## 4. Compute port — the Daytona-shaped lifecycle (reference)

Daytona is the richest reference for what a Compute adapter's surface looks like;
the `SandboxProvider` lifecycle should be a superset that LocalProcess and Modal
can both satisfy.

- **States:** Unknown → Creating → Starting → Started → Stopping → Stopped →
  (Archiving → Archived) | (Pausing → Paused) | Resizing | Restoring | Error;
  plus build states (Pulling/Building/Build-Pending/Build-Failed). `Error` carries a
  **`recoverable`** flag + `recover()`.
- **Lifecycle methods:** `create/start/stop/forceStop/pause/resume/archive/recover/resize/fork/delete`,
  `snapshot` (fs+memory checkpoint), `getStatus`, `setLabels`, `refreshActivity`.
- **Persistence tiers:** *stop* = fs persists, memory cleared (disk cost only); *pause* =
  fs+memory persists (resume from in-memory state); *archive* = fs moved to object storage
  (cheapest, slower restore). Maps to our snapshot/restore + the EventSink durability fix.
- **Resource model:** cpu/memory/disk with org-level max; resize up live, down when stopped,
  disk increase-only.
- **Egress control:** per-sandbox firewall — `open` | allowlist | block-all. This is the
  `environment.egress` contract field; the Daytona-tier egress caveat lives here.
- **Auto-intervals:** `autoStopInterval` (default 15m; 0 = run forever — note: background
  work does NOT reset the timer, only external interaction does — a real foot-gun for long
  inference), `autoArchiveInterval` (default 7d), `autoDeleteInterval`. These map to our
  inactivity-alarm + snapshot/reclaim logic.
- **Fork:** duplicate fs+memory into an independent child (parent-child fork tree) — the
  copy-on-write snapshot model.

## 5. `TenantContext` threads everywhere

The Identity port resolves `(Principal, TenantContext)`; **every other port takes the
`TenantContext`** (or a tenant-scoped ref). The cross-tenant fault — a resource id from
tenant A reaching tenant B's adapter — is the test that must **always fail closed**, on
every port that touches tenant data (Secrets, Record, Blob, Tool, Source Control).

## 6. Standards adopted (don't reinvent)

| Port | Standard | Why |
|---|---|---|
| Agent Runtime | **ACP** (Agent Client Protocol, JSON-RPC) | Claude Code/OpenCode/Gemini/Codex already speak it |
| Tool / Capability | **MCP** (Model Context Protocol) | the tool ecosystem |
| Model Gateway | **OpenAI Chat/Responses** shape | universal; LiteLLM/Portkey are OpenAI-compatible |
| Observability | **OpenTelemetry** (OTLP, W3C `traceparent`) | one trace across CF + Modal |
| Secrets | **ESO GenericStore** convention | get/put + scoped refs |

## 7. Conformance Registry + Fault Catalog (the meta-layer)

The keystone. A single registry enumerates every port and its adapters; a **shared
contract test** asserts each adapter satisfies the port's behavioral invariants; a
**fault catalog** runs each adapter through its enumerated failure modes asserting
*reject-with-typed-error OR notify — never silent corruption or crash*.

```
for each port P:
  assert every registered adapter implements P (compile-time: Record<Adapter, P>)
  for each adapter A of P:
    runContract(P, A)        // shared invariants — dev Fake and prod adapter both pass
    for each fault F in faultCatalog(P):
      runFault(A, F)         // assert typed error / notify, no crash, no corruption
```

Outcome: **"contract breakage" stops being a category of bug and becomes a red build**
— caught at the boundary, the same way the bridge↔DO event-set test catches drift today,
and the way the `policy-enforcement` and `provider-conformance` tripwires already do.

## 8. Build status (2026-06)

**Built + green** (103+ tests; see `./architecture-ports.md` §0): `SandboxProvider`
(+Modal/Daytona-stub/Fake), `CodingAgent` (+OpenCode/Fake, ACP-aligned), `ModelGateway`
(+Fake), `SecretsManager` (+Fake), `EventSink` (Memory/SQLite/PG), `DoAgentController`,
the **walking skeleton** (full lifecycle in-memory), the golden-event contract, and the
`policy-enforcement` tripwire.

**Scaffolding next** (this build): the 10 new-port interfaces + Fakes + contract tests
(Identity, Ingress, SessionState, Transport, Tool/MCP, SourceControl, Record, Blob,
Observability, Metering), `SecretsManager` mint/revoke, the Daytona-shaped Compute
lifecycle enrichment, and the **Conformance Registry + Fault Catalog** that wires them all.
