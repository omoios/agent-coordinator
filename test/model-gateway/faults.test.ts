/**
 * ModelGateway fault-catalog tests — exercises every catalogued failure mode
 * asserting the gateway FAILS CLOSED (surfaces an error, never silently returns
 * a usable key).
 *
 * The DisruptingModelGateway (src/lib/model-gateway/disrupting-model-gateway.ts)
 * wraps a FakeModelGateway and injects the named fault on a chosen seam.
 *
 * @rule R11, R21 — guaranteed release, compensation
 * Search: .opencode/rules/port-contracts.md
 */
import { describe, it, expect } from "vitest";
import { FakeModelGateway } from "../../src/lib/model-gateway/fake-model-gateway";
import {
  DisruptingModelGateway,
  GatewayFaultError,
  type NamedFault,
} from "../../src/lib/model-gateway/disrupting-model-gateway";
import type { ModelGateway } from "../../src/lib/model-gateway/types";

/** Minimal RunKeyInput — values must be non-empty. */
const KEY_INPUT = {
  runId: "fault-run",
  tenantId: "t_fault",
  traceId: "trace_fault",
  groupRef: "g_fault",
  principalId: "user_fault",
  models: ["gpt-4o"],
};

const FAULTS: NamedFault[] = [
  "rate-limit-429",
  "provider-auth-401",
  "quota-exhausted",
  "model-not-routed",
  "context-length-exceeded",
];

describe("ModelGateway fault catalog", () => {
  FAULTS.forEach((fault) => {
    it(`F1: ${fault} on mintRunKey → throws GatewayFaultError (fail-closed)`, async () => {
      const inner = new FakeModelGateway();
      const gw: ModelGateway = new DisruptingModelGateway(inner, {
        mintRunKey: fault,
      });

      let error: unknown;
      let result: unknown = "UNSET";
      try {
        result = await gw.mintRunKey(KEY_INPUT);
      } catch (e) {
        error = e;
      }

      // MUST throw — never silently return a usable key.
      expect(error).toBeDefined();
      expect(error).toBeInstanceOf(GatewayFaultError);
      if (error instanceof GatewayFaultError) {
        expect(error.fault).toBe(fault);
        // When the fault carries an HTTP status, assert it.
        if (fault === "rate-limit-429") expect(error.statusCode).toBe(429);
        if (fault === "provider-auth-401") expect(error.statusCode).toBe(401);
      }
      // The "result" variable MUST NOT hold a real key with secret/ref.
      // If it resolves (shouldn't), the value isn't a proper MintedRunKey.
      if (result && typeof result === "object" && "secret" in (result as Record<string, unknown>)) {
        throw new Error(`FAIL-CLOSED VIOLATION: ${fault} produced a key`);
      }
    });
  });

  // ── Additional seam coverage ──────────────────────────────────

  it("F2: rate-limit-429 on createTenant → throws (fail-closed)", async () => {
    const inner = new FakeModelGateway();
    const gw: ModelGateway = new DisruptingModelGateway(inner, {
      createTenant: "rate-limit-429",
    });

    await expect(gw.createTenant({ name: "test" })).rejects.toThrow(GatewayFaultError);
  });

  it("F3: provider-auth-401 on createGroup → throws (fail-closed)", async () => {
    const inner = new FakeModelGateway();
    const gw: ModelGateway = new DisruptingModelGateway(inner, {
      createGroup: "provider-auth-401",
    });

    await expect(gw.createGroup({ name: "test" })).rejects.toThrow(GatewayFaultError);
  });

  it("F4: rate-limit-429 on revokeKey → throws (fail-closed)", async () => {
    const inner = new FakeModelGateway();
    const gw: ModelGateway = new DisruptingModelGateway(inner, {
      revokeKey: "rate-limit-429",
    });

    await expect(gw.revokeKey("some-ref")).rejects.toThrow(GatewayFaultError);
  });

  it("F5: context-length-exceeded on registerProviderKey → throws (fail-closed)", async () => {
    const inner = new FakeModelGateway();
    const gw: ModelGateway = new DisruptingModelGateway(inner, {
      registerProviderKey: "context-length-exceeded",
    });

    await expect(
      gw.registerProviderKey({ provider: "openai", secret: "sk-test" }),
    ).rejects.toThrow(GatewayFaultError);
  });
});
