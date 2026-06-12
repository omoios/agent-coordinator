# Fault-coverage gaps — the honest waiver ledger (WS5)

> **This file mirrors `faultsWaived` in `test/ports/conformance-suite-registry.ts`.**
> The tripwire `test/ports/conformance-suite-tripwire.test.ts` enforces that every
> catalogued fault is **either** covered by an executable test **or** waived here.
> A new/renamed fault that is neither → **red build**. So this ledger can never go
> silently stale: closing a gap means moving a fault from `faultsWaived` to
> `faultsCovered` (with a real test), and the tripwire forces the ledger to match.

**Status (2026-06-12):** 32 / 70 catalogued faults have an executable fail-closed
test; **38 are waived** (tracked here). Coverage is concentrated in the ports that
have a disruptor seam (Provider, CodingAgent, EventSink, SessionStateLog) plus the
self-testing fakes (BlobStore is the only port at 100%).

## Waived faults by port (no executable test yet)

| Port | Waived faults | Priority |
|------|---------------|----------|
| **ModelGateway** | rate-limit-429, provider-auth-401, quota-exhausted, model-not-routed, context-length-exceeded | **high** — real adapters (LiteLLM/Direct) handle these live |
| **ToolPort** | tool-timeout, tool-auth-failure, prompt-injection, schema-mismatch, tenant-tool-leak | **high** — prompt-injection + tenant-tool-leak are security-relevant |
| **Repository** | transaction-conflict, query-timeout, migration-skew, read-after-write-lag | med — Postgres adapter behavior |
| **SandboxProvider** | idle-kill, oom, tunnel-not-ready, snapshot-gc | med — lifecycle edge cases |
| **CodingAgent** | never-idle-hang, garbled-update, schema-drift | med — the SSE silent-degradation flakes |
| **SessionStateLog** | hibernation-mid-write, concurrent-writers, status-race | med — DO concurrency |
| **Observability** | dropped-span, clock-skew, exporter-backpressure | low — telemetry degradation |
| **EventSink** | non-monotonic-seq, oversized-payload | low |
| **Metering** | payment-failed, metering-lag | low |
| **SourceControl** | token-expired, attribution-missing | low |
| **IdentityTenancy** | cross-tenant-resource-id | low — covered indirectly by the cross-tenant-leak HTTP tripwire |
| **IngressTrigger** | jsonpath-gate-miss | low — only applies to GitHubWebhookIngress (unbuilt) |
| **TransportChannel** | fatal-handshake | low — covered for SandboxBridge, not the channel itself |
| **SandboxBridge** | buffer-overflow | low |
| **SecretsManager** | secret-expired | low — secret-missing/revoked-but-cached/cross-tenant-read are covered |
| **BlobStore** | — | ✅ fully covered |

## How to close a gap

1. Write the fail-closed test (pattern: `test/session/session-state-fault.test.ts`
   for disruptor-seam ports; direct adversarial-input injection otherwise).
2. Move the fault name from `faultsWaived` → `faultsCovered` in
   `test/ports/conformance-suite-registry.ts`, set `faultTest` to the new file.
3. Delete its row here.
4. The tripwire goes green only if the partition still holds and the file exists.

## Suggested first batch (highest value)

- **ToolPort: prompt-injection + tenant-tool-leak** — security-relevant; needs a
  `FakeToolPort` fault mode or a `DisruptingToolPort` seam.
- **ModelGateway: rate-limit-429 + provider-auth-401** — the two failure modes the
  real gateways surface most; assert the gateway maps them to typed errors.
- **Repository: transaction-conflict** — assert the `transaction()` helper rolls back
  and surfaces a typed conflict.
