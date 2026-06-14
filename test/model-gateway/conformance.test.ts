/**
 * ModelGateway conformance suite — the behavioural contract every gateway adapter
 * must satisfy, expressed with INTERFACE METHODS ONLY (no peeking at internals).
 *
 * Exported as `runModelGatewayConformanceSuite` so that BOTH the FakeModelGateway
 * and every real adapter (DirectProviderGateway, LiteLLMGateway, BifrostGateway)
 * run the same bar.
 *
 * Tests are capability-aware: adapters with `mintsKeys=false` or `byok=false`
 * are expected to throw GatewayUnsupportedError on the unsupported methods,
 * not to silently succeed or produce fake results.
 *
 * @rule R? — port invariant sheets + executable contracts
 * Search: .opencode/rules/port-contracts.md
 */
import { describe, it, expect, beforeEach } from "vitest";
import type {
  ModelGateway,
  CreateTenantInput,
  CreateGroupInput,
  ProviderKeyInput,
} from "../../src/lib/model-gateway/types";
import { GatewayUnsupportedError } from "../../src/lib/model-gateway/types";

const TENANT_INPUT: CreateTenantInput = { name: "conformance-tenant", models: ["gpt-4o"], maxBudget: 5000 };
const GROUP_INPUT: CreateGroupInput = { name: "conformance-group", tenantRef: "t_1", models: ["gpt-4o"], maxBudget: 1000 };
const KEY_INPUT = {
  runId: "run_1",
  tenantId: "t_1",
  traceId: "trace_1",
  groupRef: "g_1",
  principalId: "user_1",
  models: ["gpt-4o"],
};
const PROVIDER_KEY_INPUT: ProviderKeyInput = {
  provider: "openai",
  secret: "sk-test-xxx",
  models: ["gpt-4o"],
  name: "conformance-key",
};

export function runModelGatewayConformanceSuite(
  label: string,
  makeGateway: () => ModelGateway,
): void {
  describe(`ModelGateway conformance — ${label}`, () => {
    let gw: ModelGateway;
    beforeEach(() => {
      gw = makeGateway();
    });

    // ── Structural ──────────────────────────────────────────────

    it("C1: exposes a non-empty name, capabilities, isConfigured, and sandboxBaseUrl", () => {
      expect(typeof gw.name).toBe("string");
      expect(gw.name).toBeTruthy();
      expect(typeof gw.capabilities.byok).toBe("boolean");
      expect(typeof gw.capabilities.mintsKeys).toBe("boolean");
      expect(typeof gw.isConfigured()).toBe("boolean");
      const baseUrl = gw.sandboxBaseUrl();
      expect(baseUrl === null || typeof baseUrl === "string").toBe(true);
    });

    // ── Tenant & Group lifecycles ──────────────────────────────

    it("C2: createTenant returns a non-empty string id or throws GatewayUnsupportedError", async () => {
      try {
        const id = await gw.createTenant(TENANT_INPUT);
        expect(typeof id).toBe("string");
        expect(id).toBeTruthy();
      } catch (e) {
        expect(e).toBeInstanceOf(GatewayUnsupportedError);
      }
    });

    it("C3: createGroup returns a non-empty string id or throws GatewayUnsupportedError", async () => {
      try {
        const id = await gw.createGroup(GROUP_INPUT);
        expect(typeof id).toBe("string");
        expect(id).toBeTruthy();
      } catch (e) {
        expect(e).toBeInstanceOf(GatewayUnsupportedError);
      }
    });

    // ── Key minting & revocation ───────────────────────────────

    it("C4: mintRunKey returns a secret and ref when mintsKeys, or throws GatewayUnsupportedError otherwise", async () => {
      if (!gw.capabilities.mintsKeys) {
        await expect(gw.mintRunKey(KEY_INPUT)).rejects.toThrow(GatewayUnsupportedError);
        return;
      }
      const key = await gw.mintRunKey(KEY_INPUT);
      expect(typeof key.secret).toBe("string");
      expect(key.secret).toBeTruthy();
      expect(typeof key.ref).toBe("string");
      expect(key.ref).toBeTruthy();
      expect(key.secret.length).toBeGreaterThan(0);
      expect(key.ref.length).toBeGreaterThan(0);
    });

    it("C5: revokeKey returns true for a known key and false for unknown/already-revoked (idempotent)", async () => {
      if (!gw.capabilities.mintsKeys) {
        // Without minting, test the basic contract: revokeKey never throws and returns a boolean.
        const r = await gw.revokeKey("nonexistent-ref");
        expect(typeof r).toBe("boolean");
        return;
      }
      const key = await gw.mintRunKey(KEY_INPUT);
      // First revoke → true
      const r1 = await gw.revokeKey(key.ref);
      expect(r1).toBe(true);
      // Second revoke (same ref) → false (already revoked)
      const r2 = await gw.revokeKey(key.ref);
      expect(r2).toBe(false);
      // Unknown ref → false (never existed or no-op)
      const r3 = await gw.revokeKey("nonexistent-ref");
      expect(r3).toBe(false);
    });

    // ── Provider key registration ──────────────────────────────

    it("C6: registerProviderKey returns a non-empty string when byok is true, or throws GatewayUnsupportedError otherwise", async () => {
      if (!gw.capabilities.byok) {
        await expect(gw.registerProviderKey(PROVIDER_KEY_INPUT)).rejects.toThrow(GatewayUnsupportedError);
        return;
      }
      const ref = await gw.registerProviderKey(PROVIDER_KEY_INPUT);
      expect(typeof ref).toBe("string");
      expect(ref).toBeTruthy();
    });
  });
}

// ── Run conformance against every gateway adapter ────────────────────
import { FakeModelGateway } from "../../src/lib/model-gateway/fake-model-gateway";
import { DirectProviderGateway } from "../../src/lib/model-gateway/direct-provider-gateway";
import type { Env } from "../../src/env";

runModelGatewayConformanceSuite("FakeModelGateway", () => new FakeModelGateway());

runModelGatewayConformanceSuite("DirectProviderGateway", () => {
  const stubEnv = {
    MODEL_GATEWAY: "direct",
    LITELLM_BASE_URL: "",
    LITELLM_API_KEY: "",
    BIFROST_BASE_URL: "",
    BIFROST_API_KEY: "",
    BIFROST_BYOK: "",
    MODEL_PROVIDER_BASE_URL: "https://test-provider.example.com/v1",
  } as unknown as Env;
  return new DirectProviderGateway(stubEnv);
});
