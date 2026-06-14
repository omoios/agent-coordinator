/**
 * Conformance registry tripwire — binds the port ledger (PORT_REGISTRY) to real
 * code. Every declared fake adapter must resolve to an exported class, every
 * port must carry a plane + a non-empty fault catalog, and every imported fake
 * must be registered. Add a port without its fake/faults, or rename a fake, and
 * this fails — the "contract breakage = red build" guarantee (port-catalog.md §7).
 *
 * The per-port suites EXECUTE each contract + fault; this test guarantees none
 * is missing or orphaned.
 *
 * @rule R1, R2 — port invariant sheets + executable contracts
 * Search: .opencode/rules/port-contracts.md
 */

import { describe, it, expect } from "vitest";
import { PORT_REGISTRY, PORT_COUNT } from "../../src/lib/ports/registry";
import type { Plane } from "../../src/lib/ports/registry";

// Importing every Fake binds the registry to real code: rename/remove a fake
// and this module fails to load.
import { StaticIdentity } from "../../src/lib/identity/static-identity";
import { FakeIngress } from "../../src/lib/ingress/fake-ingress";
import { MemorySessionState } from "../../src/lib/session/memory-session-state";
import { MemoryEventSink } from "../../src/lib/controller/event-sink";
import { InProcessChannel } from "../../src/lib/transport/in-process-channel";
import { FakeProvider } from "../../src/lib/sandbox/fake-provider";
import { FakeCodingAgent } from "../../src/lib/agent/fake-coding-agent";
import { FakeBridge } from "../../src/lib/sandbox/local-bridge/fake-bridge";
import { FakeToolPort } from "../../src/lib/tools/fake-tool-port";
import { FakeModelGateway } from "../../src/lib/model-gateway/fake-model-gateway";
import { FakeSecrets } from "../../src/lib/secrets/fake-secrets";
import { FakeSourceControl } from "../../src/lib/scm/fake-source-control";
import { MemoryRepository } from "../../src/lib/record/memory-repository";
import { MemoryBlobStore } from "../../src/lib/blob/memory-blob-store";
import { MemoryObservability } from "../../src/lib/observability/memory-observability";
import { MemoryMetering } from "../../src/lib/metering/memory-metering";

// Class constructors typed as `unknown` — we only assert they are functions,
// never instantiate (no per-fake constructor coupling here).
const FAKES: Readonly<Record<string, unknown>> = {
  StaticIdentity,
  FakeIngress,
  MemorySessionState,
  MemoryEventSink,
  InProcessChannel,
  FakeProvider,
  FakeCodingAgent,
  FakeBridge,
  FakeToolPort,
  FakeModelGateway,
  FakeSecrets,
  FakeSourceControl,
  MemoryRepository,
  MemoryBlobStore,
  MemoryObservability,
  MemoryMetering,
};

const PLANES: readonly Plane[] = [
  "edge-tenancy",
  "coordination",
  "execution",
  "resource",
  "cross-cutting",
];

describe("conformance registry", () => {
  it("registers the full functional port set with unique names", () => {
    expect(PORT_COUNT).toBe(16);
    const names = PORT_REGISTRY.map((p) => p.port);
    expect(new Set(names).size).toBe(names.length);
  });

  it("every port declares a valid plane, a fake adapter, and a non-empty fault catalog", () => {
    for (const entry of PORT_REGISTRY) {
      expect(PLANES, `plane for ${entry.port}`).toContain(entry.plane);
      expect(entry.fakeAdapter, `fake for ${entry.port}`).toBeTruthy();
      expect(
        entry.faults.length,
        `${entry.port} must enumerate >=1 fault`,
      ).toBeGreaterThan(0);
    }
  });

  it("every declared fake resolves to a real exported class (ledger <-> code)", () => {
    for (const entry of PORT_REGISTRY) {
      expect(
        typeof FAKES[entry.fakeAdapter],
        `fake "${entry.fakeAdapter}" (port ${entry.port}) must be an exported class`,
      ).toBe("function");
    }
  });

  it("every imported fake is registered by exactly one port (no orphan fakes)", () => {
    const declared = PORT_REGISTRY.map((p) => p.fakeAdapter);
    expect(new Set(declared).size, "fake adapters must be unique per port").toBe(
      declared.length,
    );
    for (const name of Object.keys(FAKES)) {
      expect(declared, `imported fake ${name} must be in PORT_REGISTRY`).toContain(
        name,
      );
    }
  });
});
