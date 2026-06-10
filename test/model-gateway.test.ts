import { describe, it, expect, afterEach } from "vitest";
import {
  selectModelGateway,
  LiteLLMGateway,
  BifrostGateway,
  DirectProviderGateway,
  GatewayUnsupportedError,
} from "../src/lib/model-gateway";
import type { Env } from "../src/env";

/**
 * Neutral model-gateway layer. Verifies adapter selection, the BYOK capability
 * split (LiteLLM ❌ / Bifrost ✅), and that each adapter speaks its gateway's
 * wire shape — by stubbing global fetch (the contract, not a live gateway).
 */

const LITELLM_ENV = {
  MODEL_GATEWAY: "litellm",
  LITELLM_BASE_URL: "http://litellm.test",
  LITELLM_MASTER_KEY: "sk-master",
} as unknown as Env;

const BIFROST_ENV = {
  MODEL_GATEWAY: "bifrost",
  BIFROST_BASE_URL: "http://bifrost.test",
} as unknown as Env;

const DIRECT_ENV = {
  MODEL_GATEWAY: "direct",
  MODEL_PROVIDER_BASE_URL: "https://openrouter.ai/api/v1",
} as unknown as Env;

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

interface Captured {
  url: string;
  method: string;
  body: Record<string, unknown>;
}

/** Stub fetch with a queue of responses (one per call, last repeats). */
function stubFetch(responses: Array<{ ok: boolean; status?: number; json?: unknown }>): () => Captured[] {
  const calls: Captured[] = [];
  let i = 0;
  globalThis.fetch = (async (input: unknown, init: RequestInit = {}) => {
    calls.push({
      url: String(input),
      method: (init.method ?? "GET").toUpperCase(),
      body: init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
    });
    const r = responses[Math.min(i++, responses.length - 1)];
    return {
      ok: r.ok,
      status: r.status ?? (r.ok ? 200 : 500),
      json: async () => r.json ?? {},
    } as Response;
  }) as unknown as typeof fetch;
  return () => calls;
}

describe("selectModelGateway", () => {
  it("defaults to LiteLLM and selects Bifrost when asked", () => {
    expect(selectModelGateway({} as unknown as Env)).toBeInstanceOf(LiteLLMGateway);
    expect(selectModelGateway(LITELLM_ENV)).toBeInstanceOf(LiteLLMGateway);
    expect(selectModelGateway(BIFROST_ENV)).toBeInstanceOf(BifrostGateway);
    expect(selectModelGateway(DIRECT_ENV)).toBeInstanceOf(DirectProviderGateway);
  });

  it("throws on an unknown gateway id", () => {
    expect(() => selectModelGateway({ MODEL_GATEWAY: "nope" } as unknown as Env)).toThrow(/Unknown/);
  });

  it("advertises the BYOK capability split", () => {
    expect(selectModelGateway(LITELLM_ENV).capabilities.byok).toBe(false);
    expect(selectModelGateway(BIFROST_ENV).capabilities.byok).toBe(true);
    expect(selectModelGateway(DIRECT_ENV).capabilities.byok).toBe(false);
  });
});

describe("LiteLLMGateway", () => {
  it("mints a run key (ref === secret) scoped to group/principal/models", async () => {
    const get = stubFetch([{ ok: true, json: { key: "sk-v" } }]);
    const gw = new LiteLLMGateway(LITELLM_ENV);
    const minted = await gw.mintRunKey({
      runId: "run-1",
      tenantId: "org-1",
      groupRef: "team-9",
      principalId: "alice",
      models: ["dev-mock"],
    });
    expect(minted).toEqual({ secret: "sk-v", ref: "sk-v" });
    const [call] = get();
    expect(call.url).toBe("http://litellm.test/key/generate");
    expect(call.body.team_id).toBe("team-9");
    expect(call.body.user_id).toBe("alice");
    expect(call.body.models).toEqual(["dev-mock"]);
  });

  it("registerProviderKey fails closed with GatewayUnsupportedError (no BYOK)", async () => {
    const gw = new LiteLLMGateway(LITELLM_ENV);
    await expect(
      gw.registerProviderKey({ provider: "openai", secret: "sk-x" }),
    ).rejects.toBeInstanceOf(GatewayUnsupportedError);
  });

  it("createTenant/createGroup hit the org/team endpoints", async () => {
    const get = stubFetch([
      { ok: true, json: { organization_id: "org-x" } },
      { ok: true, json: { team_id: "team-x" } },
    ]);
    const gw = new LiteLLMGateway(LITELLM_ENV);
    expect(await gw.createTenant({ name: "acme" })).toBe("org-x");
    expect(await gw.createGroup({ name: "eng", tenantRef: "org-x" })).toBe("team-x");
    const calls = get();
    expect(calls[0].url).toBe("http://litellm.test/organization/new");
    expect(calls[1].url).toBe("http://litellm.test/team/new");
    expect(calls[1].body.organization_id).toBe("org-x");
  });
});

describe("BifrostGateway", () => {
  it("mints a virtual key returning {secret:value, ref:id}", async () => {
    const get = stubFetch([
      { ok: true, json: { virtual_key: { id: "vk-id", value: "sk-bf-abc" } } },
    ]);
    const gw = new BifrostGateway(BIFROST_ENV);
    const minted = await gw.mintRunKey({ runId: "r1", tenantId: "t1", groupRef: "team-1" });
    expect(minted).toEqual({ secret: "sk-bf-abc", ref: "vk-id" });
    const [call] = get();
    expect(call.url).toBe("http://bifrost.test/api/governance/virtual-keys");
    expect(call.method).toBe("POST");
    expect(call.body.team_id).toBe("team-1");
  });

  it("revokeKey DELETEs by ref (the VK id), false on failure", async () => {
    const get = stubFetch([{ ok: true, json: {} }]);
    const gw = new BifrostGateway(BIFROST_ENV);
    expect(await gw.revokeKey("vk-id")).toBe(true);
    expect(get()[0].url).toBe("http://bifrost.test/api/governance/virtual-keys/vk-id");
    expect(get()[0].method).toBe("DELETE");
    stubFetch([{ ok: false, status: 500 }]);
    expect(await gw.revokeKey("vk-id")).toBe(false);
    expect(await gw.revokeKey("")).toBe(false);
  });

  it("registerProviderKey ensures provider then adds the key, returning its id", async () => {
    const get = stubFetch([
      { ok: true, json: {} }, // POST /api/providers (ensure)
      { ok: true, json: { id: "key-id-1" } }, // POST /api/providers/openai/keys
    ]);
    const gw = new BifrostGateway(BIFROST_ENV);
    const id = await gw.registerProviderKey({
      provider: "openai",
      secret: "sk-tenant",
      models: ["gpt-4o-mini"],
      name: "acme-byok",
    });
    expect(id).toBe("key-id-1");
    const calls = get();
    expect(calls[0].url).toBe("http://bifrost.test/api/providers");
    expect(calls[1].url).toBe("http://bifrost.test/api/providers/openai/keys");
    expect(calls[1].body.value).toBe("sk-tenant");
    expect(calls[1].body.models).toEqual(["gpt-4o-mini"]);
  });

  it("still registers the key when the provider already exists (ensure is best-effort)", async () => {
    stubFetch([
      { ok: false, status: 400 }, // provider already exists → ignored
      { ok: true, json: { id: "key-id-2" } },
    ]);
    const gw = new BifrostGateway(BIFROST_ENV);
    expect(await gw.registerProviderKey({ provider: "openai", secret: "sk-x" })).toBe("key-id-2");
  });

  it("createTenant/createGroup hit the governance customer/team endpoints", async () => {
    const get = stubFetch([
      { ok: true, json: { customer: { id: "cust-1" } } },
      { ok: true, json: { team: { id: "team-1" } } },
    ]);
    const gw = new BifrostGateway(BIFROST_ENV);
    expect(await gw.createTenant({ name: "Acme", maxBudget: 2000 })).toBe("cust-1");
    expect(await gw.createGroup({ name: "Eng", tenantRef: "cust-1" })).toBe("team-1");
    const calls = get();
    expect(calls[0].url).toBe("http://bifrost.test/api/governance/customers");
    expect(calls[0].body.budget).toMatchObject({ max_limit: 2000 });
    expect(calls[1].body.customer_id).toBe("cust-1");
  });
});

describe("DirectProviderGateway", () => {
  it("is BYOK-direct: no minting, no registration, always available", () => {
    const gw = new DirectProviderGateway(DIRECT_ENV);
    expect(gw.name).toBe("direct");
    expect(gw.capabilities).toEqual({ byok: false, mintsKeys: false });
    expect(gw.isConfigured()).toBe(true);
  });

  it("injects the OpenAI-compatible base URL when set, else null", () => {
    expect(new DirectProviderGateway(DIRECT_ENV).sandboxBaseUrl()).toBe(
      "https://openrouter.ai/api/v1",
    );
    expect(
      new DirectProviderGateway({ MODEL_GATEWAY: "direct" } as unknown as Env).sandboxBaseUrl(),
    ).toBeNull();
  });

  it("fails closed on every key-management method (the tenant key is used directly)", async () => {
    const gw = new DirectProviderGateway(DIRECT_ENV);
    await expect(gw.mintRunKey({ runId: "r", tenantId: "t" })).rejects.toBeInstanceOf(
      GatewayUnsupportedError,
    );
    await expect(gw.createTenant({ name: "x" })).rejects.toBeInstanceOf(GatewayUnsupportedError);
    await expect(gw.createGroup({ name: "x" })).rejects.toBeInstanceOf(GatewayUnsupportedError);
    await expect(
      gw.registerProviderKey({ provider: "openai", secret: "sk" }),
    ).rejects.toBeInstanceOf(GatewayUnsupportedError);
  });

  it("revokeKey is a harmless no-op (nothing was minted)", async () => {
    expect(await new DirectProviderGateway(DIRECT_ENV).revokeKey("anything")).toBe(true);
  });
});
