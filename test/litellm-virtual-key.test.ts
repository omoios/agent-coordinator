import { describe, it, expect, afterEach } from "vitest";
import {
  isGatewayConfigured,
  stripProviderSecrets,
  mintRunVirtualKey,
  revokeRunVirtualKey,
} from "../src/lib/litellm";
import type { Env } from "../src/env";

/**
 * T5 — LiteLLM gateway helper. Covers the security-critical strip (no raw
 * provider key may survive into the sandbox env) and the mint/revoke HTTP
 * contract (verified by stubbing global fetch — the gateway wire shape, not a
 * data-plane mock).
 */

const ENV = {
  LITELLM_BASE_URL: "http://litellm.test",
  LITELLM_MASTER_KEY: "sk-master",
} as unknown as Env;

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

interface Captured {
  url: string;
  method: string;
  auth: string | null;
  body: Record<string, unknown>;
}

function stubFetch(response: { ok: boolean; status?: number; json?: unknown }): () => Captured[] {
  const calls: Captured[] = [];
  globalThis.fetch = (async (input: unknown, init: RequestInit = {}) => {
    calls.push({
      url: String(input),
      method: (init.method ?? "GET").toUpperCase(),
      auth: new Headers(init.headers).get("Authorization"),
      body: init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
    });
    return {
      ok: response.ok,
      status: response.status ?? (response.ok ? 200 : 500),
      json: async () => response.json ?? {},
    } as Response;
  }) as unknown as typeof fetch;
  return () => calls;
}

describe("isGatewayConfigured", () => {
  it("is true only when both base URL and master key are set", () => {
    expect(isGatewayConfigured(ENV)).toBe(true);
    expect(isGatewayConfigured({ LITELLM_BASE_URL: "x" } as unknown as Env)).toBe(false);
    expect(isGatewayConfigured({ LITELLM_MASTER_KEY: "x" } as unknown as Env)).toBe(false);
    expect(isGatewayConfigured({} as unknown as Env)).toBe(false);
  });
});

describe("stripProviderSecrets", () => {
  it("removes every model-provider key but keeps non-provider secrets", () => {
    const { sanitized, stripped } = stripProviderSecrets({
      ANTHROPIC_API_KEY: "sk-ant",
      OPENAI_API_KEY: "sk-oai",
      FIREWORKS_API_KEY: "fw",
      ZAI_CODING_PLAN: "zai",
      MY_BUILD_TOKEN: "keepme",
      DATABASE_URL: "postgres://keep",
    });
    expect(sanitized).toEqual({ MY_BUILD_TOKEN: "keepme", DATABASE_URL: "postgres://keep" });
    expect(sanitized).not.toHaveProperty("ANTHROPIC_API_KEY");
    expect(sanitized).not.toHaveProperty("OPENAI_API_KEY");
    expect(stripped.sort()).toEqual(
      ["ANTHROPIC_API_KEY", "FIREWORKS_API_KEY", "OPENAI_API_KEY", "ZAI_CODING_PLAN"].sort(),
    );
  });

  it("is a no-op when there are no provider keys", () => {
    const { sanitized, stripped } = stripProviderSecrets({ FOO: "bar" });
    expect(sanitized).toEqual({ FOO: "bar" });
    expect(stripped).toEqual([]);
  });
});

describe("mintRunVirtualKey", () => {
  it("POSTs /key/generate with the master key and run metadata, returns the key", async () => {
    const get = stubFetch({ ok: true, json: { key: "sk-virtual-123" } });
    const key = await mintRunVirtualKey(ENV, {
      runId: "run-1",
      tenantId: "org-1",
      traceId: "trace-1",
    });
    expect(key).toBe("sk-virtual-123");
    const [call] = get();
    expect(call.url).toBe("http://litellm.test/key/generate");
    expect(call.method).toBe("POST");
    expect(call.auth).toBe("Bearer sk-master");
    expect(call.body.metadata).toMatchObject({
      run_id: "run-1",
      tenant_id: "org-1",
      trace_id: "trace-1",
    });
    expect(call.body.duration).toBeTruthy();
  });

  it("throws (fail-closed) when the gateway rejects or returns no key", async () => {
    stubFetch({ ok: false, status: 403 });
    await expect(
      mintRunVirtualKey(ENV, { runId: "r", tenantId: "o" }),
    ).rejects.toThrow(/403/);

    stubFetch({ ok: true, json: {} });
    await expect(
      mintRunVirtualKey(ENV, { runId: "r", tenantId: "o" }),
    ).rejects.toThrow(/no key/i);
  });

  it("throws when the gateway is not configured", async () => {
    await expect(
      mintRunVirtualKey({} as unknown as Env, { runId: "r", tenantId: "o" }),
    ).rejects.toThrow(/not configured/i);
  });
});

describe("revokeRunVirtualKey", () => {
  it("POSTs /key/delete with the key and returns true on success", async () => {
    const get = stubFetch({ ok: true });
    const ok = await revokeRunVirtualKey(ENV, "sk-virtual-123");
    expect(ok).toBe(true);
    const [call] = get();
    expect(call.url).toBe("http://litellm.test/key/delete");
    expect(call.method).toBe("POST");
    expect(call.body).toEqual({ keys: ["sk-virtual-123"] });
  });

  it("returns false (never throws) on failure or when unconfigured", async () => {
    stubFetch({ ok: false, status: 500 });
    expect(await revokeRunVirtualKey(ENV, "sk-x")).toBe(false);
    expect(await revokeRunVirtualKey(ENV, "")).toBe(false);
    expect(await revokeRunVirtualKey({} as unknown as Env, "sk-x")).toBe(false);
  });
});
