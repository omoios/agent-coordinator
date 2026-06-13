import { afterEach, describe, expect, it, vi } from "vitest";
import { mintApiKey } from "./control-plane.js";

// Regression lock: key minting MUST go through the signed-in session cookie,
// never the SDK's x-api-key transport. A self-minted key is least-privilege
// (no `keys:mint`), so an x-api-key mint 403s `insufficient_scope` — the exact
// bug that broke Settings → Create key. See me.ts:113 (requireScope keys:mint).
describe("mintApiKey transport", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("mints via the cookie session, never the x-api-key transport", async () => {
    vi.stubEnv("VITE_BASE_URL", "https://cp.test");
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ id: "k1", key: "ac_secret" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await mintApiKey({ name: "ci", limits: { concurrency: 2 } });
    expect(result).toEqual({ id: "k1", key: "ac_secret" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://cp.test/api/me/api-key");
    expect(init.method).toBe("POST");
    // The fix: cookie rides along → full-scope human principal.
    expect(init.credentials).toBe("include");
    // The bug: the SDK transport stamps x-api-key (a least-privilege key) →
    // requireScope("keys:mint") rejects it. This header must be absent.
    expect(new Headers(init.headers).has("x-api-key")).toBe(false);
    expect(JSON.parse(init.body as string)).toMatchObject({
      name: "ci",
      limits: { concurrency: 2 },
    });
  });
});

describe("settings writes use the cookie session", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  // The Secrets + Models pages perform secrets:write ops; the SPA's own
  // x-api-key lacks that scope, so these MUST ride the cookie like mintApiKey.
  it("createProviderKey + setDefaultModel never send x-api-key", async () => {
    vi.stubEnv("VITE_BASE_URL", "https://cp.test");
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { createProviderKey, setDefaultModel } = await import("./control-plane.js");
    await createProviderKey({ provider: "zai-coding-plan", apiKey: "z" });
    await setDefaultModel("zai-coding-plan/glm-4.6");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const call of fetchMock.mock.calls as unknown as [string, RequestInit][]) {
      const [, init] = call;
      expect(init.credentials).toBe("include");
      expect(new Headers(init.headers).has("x-api-key")).toBe(false);
    }
    const [pkUrl] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(pkUrl).toBe("https://cp.test/api/provider-keys");
    const [dmUrl] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(dmUrl).toBe("https://cp.test/api/models/defaults");
  });
});
