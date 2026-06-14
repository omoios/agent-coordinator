/**
 * Conformance-suite coverage ledger (WS5 prevention layer).
 *
 * PORT_REGISTRY (src/lib/ports/registry.ts) declares each port + its fault
 * CATALOG. This ledger records, per port, the EXECUTABLE proof: which
 * conformance suite exercises its contract, which fault test exercises its
 * failure modes, and — for each catalogued fault — whether it has a real test
 * (`faultsCovered`) or is a known, tracked gap (`faultsWaived`).
 *
 * The tripwire (conformance-suite-tripwire.test.ts) binds this to reality:
 *   • every PORT_REGISTRY port has exactly one entry here (bijection),
 *   • `faultsCovered ⊎ faultsWaived` is an EXACT partition of the catalog
 *     (a new fault lands in neither → RED; a renamed fault → RED),
 *   • every named suite/fault file exists,
 *   • a port that claims covered faults names a non-null faultTest.
 *
 * So this stays green TODAY (waivers = the honest current gaps) and goes RED
 * the instant a new port or fault is added without registering its coverage.
 * The waiver set mirrors docs/gaps-and-issues/fault-coverage-gaps.md.
 *
 * Coverage grounded 2026-06-12 by reading every named test file.
 */

export interface PortSuiteCoverage {
  /** Must match a PORT_REGISTRY[].port exactly. */
  readonly port: string;
  /** Executable conformance suite (contract / happy path). */
  readonly conformanceSuite: string;
  /** Executable fault test, or null when no failure-mode test exists yet. */
  readonly faultTest: string | null;
  /** Catalog faults with an executable fail-closed test. */
  readonly faultsCovered: readonly string[];
  /** Catalog faults with NO executable test yet (tracked, not silent). */
  readonly faultsWaived: readonly string[];
}

export const SUITE_COVERAGE: readonly PortSuiteCoverage[] = [
  // ── Edge & tenancy ────────────────────────────────────────────────────────
  {
    port: "IdentityTenancy",
    conformanceSuite: "test/identity/static-identity.test.ts",
    faultTest: "test/identity/static-identity.test.ts",
    faultsCovered: ["expired-credential", "principal-wrong-tenant", "authorize-deny"],
    faultsWaived: ["cross-tenant-resource-id"],
  },
  {
    port: "IngressTrigger",
    conformanceSuite: "test/ingress/fake-ingress.test.ts",
    faultTest: "test/ingress/fake-ingress.test.ts",
    faultsCovered: ["bad-signature", "replayed-webhook", "malformed-payload"],
    faultsWaived: ["jsonpath-gate-miss"],
  },
  // ── Coordination ──────────────────────────────────────────────────────────
  {
    port: "SessionStateLog",
    conformanceSuite: "test/session/memory-session-state.test.ts",
    faultTest: "test/session/session-state-fault.test.ts",
    faultsCovered: ["cursor-gap"],
    faultsWaived: ["hibernation-mid-write", "concurrent-writers", "status-race"],
  },
  {
    port: "EventSink",
    conformanceSuite: "test/controller/sqlite-event-sink.test.ts",
    faultTest: "test/controller/fault-injection.test.ts",
    faultsCovered: ["duplicate-run-seq"],
    faultsWaived: ["non-monotonic-seq", "oversized-payload"],
  },
  {
    port: "TransportChannel",
    conformanceSuite: "test/transport/channel-contract.ts",
    faultTest: "test/transport/do-websocket-channel.test.ts",
    faultsCovered: [
      "disconnection",
      "reconnection-replay",
      "buffer-overflow-eviction",
      "out-of-order",
      "duplicate-critical",
    ],
    faultsWaived: ["fatal-handshake"],
  },
  // ── Execution ─────────────────────────────────────────────────────────────
  {
    port: "SandboxProvider",
    conformanceSuite: "test/sandbox/provider-conformance-suite.ts",
    faultTest: "test/integration/disruption.test.ts",
    faultsCovered: ["spawn-failure"],
    faultsWaived: ["idle-kill", "oom", "tunnel-not-ready", "snapshot-gc"],
  },
  {
    port: "CodingAgent",
    conformanceSuite: "test/agent/coding-agent-conformance.test.ts",
    faultTest: "test/integration/disruption.test.ts",
    faultsCovered: ["model-error-mid-stream", "never-idle-hang", "garbled-update", "schema-drift"],
    faultsWaived: [],
  },
  {
    port: "SandboxBridge",
    conformanceSuite: "test/sandbox/sandbox-bridge-conformance.test.ts",
    faultTest: "test/sandbox/sandbox-bridge-conformance.test.ts",
    faultsCovered: ["reconnect-event-loss", "duplicate-critical", "fatal-handshake", "never-ack"],
    faultsWaived: ["buffer-overflow"],
  },
  {
    port: "ToolPort",
    conformanceSuite: "test/tools/fake-tool-port.test.ts",
    faultTest: null,
    faultsCovered: [],
    faultsWaived: [
      "tool-timeout",
      "tool-auth-failure",
      "prompt-injection",
      "schema-mismatch",
      "tenant-tool-leak",
    ],
  },
  // ── Resource ──────────────────────────────────────────────────────────────
  {
    port: "ModelGateway",
    conformanceSuite: "test/model-gateway/conformance.test.ts",
    faultTest: "test/model-gateway/faults.test.ts",
    faultsCovered: [
      "rate-limit-429",
      "provider-auth-401",
      "quota-exhausted",
      "model-not-routed",
      "context-length-exceeded",
    ],
    faultsWaived: [],
  },
  {
    port: "SecretsManager",
    conformanceSuite: "test/secrets/secrets-manager-conformance.test.ts",
    faultTest: "test/secrets/fake-secrets.test.ts",
    faultsCovered: ["secret-missing", "revoked-but-cached", "cross-tenant-read"],
    faultsWaived: ["secret-expired"],
  },
  {
    port: "SourceControl",
    conformanceSuite: "test/scm/fake-source-control.test.ts",
    faultTest: "test/scm/fake-source-control.test.ts",
    faultsCovered: ["no-access-acl", "push-conflict"],
    faultsWaived: ["token-expired", "attribution-missing"],
  },
  {
    port: "Repository",
    conformanceSuite: "test/record/memory-repository.test.ts",
    faultTest: null,
    faultsCovered: [],
    faultsWaived: ["transaction-conflict", "query-timeout", "migration-skew", "read-after-write-lag"],
  },
  {
    port: "BlobStore",
    conformanceSuite: "test/blob/memory-blob-store.test.ts",
    faultTest: "test/blob/memory-blob-store.test.ts",
    faultsCovered: [
      "handle-gc",
      "retention-expiry",
      "blob-too-large",
      "handle-not-persisted",
      "cross-tenant-read",
    ],
    faultsWaived: [],
  },
  // ── Cross-cutting ─────────────────────────────────────────────────────────
  {
    port: "Observability",
    conformanceSuite: "test/observability/memory-observability.test.ts",
    faultTest: "test/observability/memory-observability.test.ts",
    faultsCovered: ["broken-propagation"],
    faultsWaived: ["dropped-span", "clock-skew", "exporter-backpressure"],
  },
  {
    port: "Metering",
    conformanceSuite: "test/metering/memory-metering.test.ts",
    faultTest: "test/metering/memory-metering.test.ts",
    faultsCovered: ["quota-exceeded", "double-count-on-retry"],
    faultsWaived: ["payment-failed", "metering-lag"],
  },
] as const;
