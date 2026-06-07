/**
 * Conformance Registry — the completeness ledger for the port layer.
 *
 * One declarative entry per port: its plane, the industry standard it maps to
 * (if any), the in-memory Fake adapter that proves the slot, the real adapters
 * that fill it, and its fault catalog. The conformance test
 * (test/ports/conformance-registry.test.ts) binds this ledger to real code —
 * every `fakeAdapter` must resolve to an exported class, every port must carry
 * a fake + a non-empty fault catalog — so adding a port without its fake/faults,
 * or renaming a fake, is a RED BUILD, not a silent gap.
 *
 * Spec: docs/design/sandboxes-and-snapshots/port-catalog.md (§3 interfaces, §7
 * conformance). The per-port test suites EXECUTE each contract + fault; this
 * registry guarantees none is missing.
 */

export type Plane =
  | "edge-tenancy"
  | "coordination"
  | "execution"
  | "resource"
  | "cross-cutting";

export interface PortEntry {
  /** Port interface name. */
  readonly port: string;
  readonly plane: Plane;
  /** Industry standard the interface mirrors, when one exists. */
  readonly standard?: string;
  /** Class name of the in-memory Fake adapter (the cheapest rung). */
  readonly fakeAdapter: string;
  /** Real adapter names (the costlier rungs); may be unbuilt yet. */
  readonly realAdapters: readonly string[];
  /** Enumerated failure modes — each must be exercised by the port's tests. */
  readonly faults: readonly string[];
}

export const PORT_REGISTRY: readonly PortEntry[] = [
  // ── Edge & tenancy ──────────────────────────────────────────────────────
  {
    port: "IdentityTenancy",
    plane: "edge-tenancy",
    fakeAdapter: "StaticIdentity",
    realAdapters: ["BetterAuthIdentity"],
    faults: ["expired-credential", "principal-wrong-tenant", "authorize-deny", "cross-tenant-resource-id"],
  },
  {
    port: "IngressTrigger",
    plane: "edge-tenancy",
    fakeAdapter: "FakeIngress",
    realAdapters: ["WebIngress", "SlackIngress", "GitHubWebhookIngress", "CronIngress"],
    faults: ["bad-signature", "replayed-webhook", "jsonpath-gate-miss", "malformed-payload"],
  },
  // ── Coordination ────────────────────────────────────────────────────────
  {
    port: "SessionStateLog",
    plane: "coordination",
    fakeAdapter: "MemorySessionState",
    realAdapters: ["DoSqliteSessionState", "PostgresSessionState"],
    faults: ["hibernation-mid-write", "concurrent-writers", "cursor-gap", "status-race"],
  },
  {
    port: "EventSink",
    plane: "coordination",
    fakeAdapter: "MemoryEventSink",
    realAdapters: ["SqlEventSink", "PgEventSink", "DoEventBroadcaster"],
    faults: ["duplicate-run-seq", "non-monotonic-seq", "oversized-payload"],
  },
  {
    port: "TransportChannel",
    plane: "coordination",
    fakeAdapter: "InProcessChannel",
    realAdapters: ["DoWebSocketChannel", "SsePostChannel"],
    faults: ["disconnection", "reconnection-replay", "fatal-handshake", "buffer-overflow-eviction", "out-of-order", "duplicate-critical"],
  },
  // ── Execution ───────────────────────────────────────────────────────────
  {
    port: "SandboxProvider",
    plane: "execution",
    standard: "Daytona-shape",
    fakeAdapter: "FakeProvider",
    realAdapters: ["ModalProvider", "DaytonaProvider", "LocalProvider", "LocalProcessProvider"],
    faults: ["spawn-failure", "idle-kill", "oom", "tunnel-not-ready", "snapshot-gc"],
  },
  {
    port: "CodingAgent",
    plane: "execution",
    standard: "ACP",
    fakeAdapter: "FakeCodingAgent",
    realAdapters: ["OpenCodeAgent", "OpenCodeAcpAgent", "EchoCodingAgent", "DirectLlmAgent"],
    faults: ["model-error-mid-stream", "never-idle-hang", "garbled-update", "schema-drift"],
  },
  {
    // The sandbox-side bridge: dials the control plane, hosts a CodingAgent, pumps
    // commands↔events with buffer/ack/reconnect. SWAP CONTRACT = the wire protocol
    // (bridge-protocol.generated.ts), shared cross-language. Two real adapters:
    // LocalSandboxBridge (TS) + PythonBridge (bridge.py). Epic-04 S2.
    port: "SandboxBridge",
    plane: "execution",
    fakeAdapter: "FakeBridge",
    realAdapters: ["LocalSandboxBridge", "PythonBridge"],
    faults: ["reconnect-event-loss", "duplicate-critical", "fatal-handshake", "never-ack", "buffer-overflow"],
  },
  {
    port: "ToolPort",
    plane: "execution",
    standard: "MCP",
    fakeAdapter: "FakeToolPort",
    realAdapters: ["LocalMcp", "RemoteMcp"],
    faults: ["tool-timeout", "tool-auth-failure", "prompt-injection", "schema-mismatch", "tenant-tool-leak"],
  },
  // ── Resource ────────────────────────────────────────────────────────────
  {
    port: "ModelGateway",
    plane: "resource",
    standard: "OpenAI-shape",
    fakeAdapter: "FakeGateway",
    realAdapters: ["LiteLLMGateway", "BifrostGateway", "DirectProviderGateway"],
    faults: ["rate-limit-429", "provider-auth-401", "quota-exhausted", "model-not-routed", "context-length-exceeded"],
  },
  {
    port: "SecretsManager",
    plane: "resource",
    standard: "ESO-GenericStore",
    fakeAdapter: "FakeSecrets",
    realAdapters: ["AesGcmSecrets", "KmsSecrets"],
    faults: ["secret-missing", "secret-expired", "revoked-but-cached", "cross-tenant-read"],
  },
  {
    port: "SourceControl",
    plane: "resource",
    fakeAdapter: "FakeSourceControl",
    realAdapters: ["GitHubAppScm", "GitLabScm"],
    faults: ["token-expired", "no-access-acl", "push-conflict", "attribution-missing"],
  },
  {
    port: "Repository",
    plane: "resource",
    fakeAdapter: "MemoryRepository",
    realAdapters: ["D1Repository", "PostgresRepository"],
    faults: ["transaction-conflict", "query-timeout", "migration-skew", "read-after-write-lag"],
  },
  {
    port: "BlobStore",
    plane: "resource",
    fakeAdapter: "MemoryBlobStore",
    realAdapters: ["ModalImageStore", "R2BlobStore"],
    faults: ["handle-gc", "retention-expiry", "blob-too-large", "handle-not-persisted", "cross-tenant-read"],
  },
  // ── Cross-cutting ───────────────────────────────────────────────────────
  {
    port: "Observability",
    plane: "cross-cutting",
    standard: "OpenTelemetry",
    fakeAdapter: "MemoryObservability",
    realAdapters: ["OtlpObservability"],
    faults: ["dropped-span", "broken-propagation", "clock-skew", "exporter-backpressure"],
  },
  {
    port: "Metering",
    plane: "cross-cutting",
    fakeAdapter: "MemoryMetering",
    realAdapters: ["UsageStoreMetering"],
    faults: ["quota-exceeded", "payment-failed", "metering-lag", "double-count-on-retry"],
  },
] as const;

/** Count of FUNCTIONAL ports here (16 as of Epic-04: the 15-port set + SandboxBridge,
 *  added for the local-process cutover). NOTE: port-catalog.md §2's table predates
 *  SandboxBridge and composes its 15 differently (counts the Conformance-Registry
 *  meta-layer, folds Session-State + Event-Log) — reconcile the doc when convenient. */
export const PORT_COUNT = PORT_REGISTRY.length;
