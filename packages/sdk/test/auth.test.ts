import { describe, expect, it } from "vitest";
import { AgentCoordinator } from "../src/index.js";

interface Call {
  url: string;
  method: string;
  apiKey: string | null;
  body: string | null;
}

function clientWith(handler: (url: string, method: string) => Response) {
  const calls: Call[] = [];
  const fakeFetch = (async (input: unknown, init: RequestInit = {}) => {
    const url = typeof input === "string" ? input : (input as Request).url;
    calls.push({
      url,
      method: (init.method ?? "GET").toUpperCase(),
      apiKey: new Headers(init.headers).get("x-api-key"),
      body: typeof init.body === "string" ? init.body : null,
    });
    return handler(url, (init.method ?? "GET").toUpperCase());
  }) as unknown as typeof fetch;
  const client = new AgentCoordinator({
    apiKey: "k-test",
    url: "https://cp.test",
    fetch: fakeFetch,
  });
  return { client, calls };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("ApiKeysResource.mint", () => {
  it("POSTs /api/me/api-key with the api key and returns the minted key", async () => {
    const { client, calls } = clientWith(() =>
      json({ id: "key-1", key: "ac_live_secret", name: "ci", scopes: ["runs:read"] }),
    );
    const result = await client.auth.apiKeys.mint({
      name: "ci",
      expiresIn: 3600,
      restrictions: { agentMode: "read_only" },
      limits: { concurrency: 2 },
    });
    expect(calls[0].url).toBe("https://cp.test/api/me/api-key");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].apiKey).toBe("k-test");
    expect(JSON.parse(calls[0].body ?? "{}")).toEqual({
      name: "ci",
      expiresIn: 3600,
      restrictions: { agentMode: "read_only" },
      limits: { concurrency: 2 },
    });
    expect(result.id).toBe("key-1");
    expect(result.key).toBe("ac_live_secret");
  });

  it("sends an empty body when no input is given", async () => {
    const { client, calls } = clientWith(() => json({ id: "k", key: "v" }));
    await client.auth.apiKeys.mint();
    expect(JSON.parse(calls[0].body ?? "{}")).toEqual({});
  });

  it("passes expiresIn: null through (never-expiring key)", async () => {
    const { client, calls } = clientWith(() => json({ id: "k", key: "v" }));
    await client.auth.apiKeys.mint({ expiresIn: null });
    expect(JSON.parse(calls[0].body ?? "{}")).toEqual({ expiresIn: null });
  });
});

describe("ApiKeysResource.list", () => {
  it("GETs /api/auth/api-key/list and returns the keys", async () => {
    const { client, calls } = clientWith(() =>
      json({ keys: [{ id: "k1", name: "one" }, { id: "k2", name: "two" }] }),
    );
    const { keys } = await client.auth.apiKeys.list();
    expect(calls[0].url).toBe("https://cp.test/api/auth/api-key/list");
    expect(calls[0].method).toBe("GET");
    expect(keys.map((k) => k.id)).toEqual(["k1", "k2"]);
  });
});

describe("ApiKeysResource.revoke", () => {
  it("POSTs /api/auth/api-key/revoke with { keyId }", async () => {
    const { client, calls } = clientWith(() => json({ success: true }));
    await client.auth.apiKeys.revoke("key-9");
    expect(calls[0].url).toBe("https://cp.test/api/auth/api-key/revoke");
    expect(calls[0].method).toBe("POST");
    expect(JSON.parse(calls[0].body ?? "{}")).toEqual({ keyId: "key-9" });
  });
});

describe("AuditResource.list", () => {
  it("GETs /api/audit and returns the entries", async () => {
    const { client, calls } = clientWith(() =>
      json([
        {
          id: "a1",
          organizationId: "org-1",
          userId: "u1",
          action: "secret.created",
          targetType: "secret",
          targetId: "KEY",
          metadata: null,
          createdAt: "2026-06-04T00:00:00.000Z",
        },
      ]),
    );
    const entries = await client.audit.list();
    expect(calls[0].url).toBe("https://cp.test/api/audit");
    expect(entries).toHaveLength(1);
    expect(entries[0].action).toBe("secret.created");
  });
});

describe("GithubResource", () => {
  it("status() GETs /api/me/github", async () => {
    const { client, calls } = clientWith(() =>
      json({ linked: true, accountId: "acc", installation: null }),
    );
    const status = await client.github.status();
    expect(calls[0].url).toBe("https://cp.test/api/me/github");
    expect(status.linked).toBe(true);
  });

  it("listRepos() GETs /api/me/github/repos", async () => {
    const { client, calls } = clientWith(() => json({ repos: [] }));
    await client.github.listRepos();
    expect(calls[0].url).toBe("https://cp.test/api/me/github/repos");
    expect(calls[0].method).toBe("GET");
  });

  it("createRepo() POSTs /api/me/github/repos with the body", async () => {
    const { client, calls } = clientWith(() =>
      json({ repo: { id: 1, name: "demo", fullName: "me/demo" } }),
    );
    await client.github.createRepo({ name: "demo", private: true });
    expect(calls[0].url).toBe("https://cp.test/api/me/github/repos");
    expect(calls[0].method).toBe("POST");
    expect(JSON.parse(calls[0].body ?? "{}")).toEqual({
      name: "demo",
      private: true,
    });
  });

  it("installations() GETs /api/me/github/installations", async () => {
    const { client, calls } = clientWith(() => json({ installations: [] }));
    await client.github.installations();
    expect(calls[0].url).toBe("https://cp.test/api/me/github/installations");
  });
});

describe("ModelsResource", () => {
  it("list() GETs /api/models", async () => {
    const { client, calls } = clientWith(() =>
      json({ models: [{ id: "fireworks-ai/foo", provider: "fireworks-ai", label: "Foo" }] }),
    );
    const { models } = await client.models.list();
    expect(calls[0].url).toBe("https://cp.test/api/models");
    expect(models[0].provider).toBe("fireworks-ai");
  });

  it("providerKeys.list() GETs /api/provider-keys", async () => {
    const { client, calls } = clientWith(() => json({ providerKeys: [] }));
    await client.models.providerKeys.list();
    expect(calls[0].url).toBe("https://cp.test/api/provider-keys");
  });

  it("providerKeys.create() POSTs /api/provider-keys", async () => {
    const { client, calls } = clientWith(() => json({ provider: "openai" }));
    await client.models.providerKeys.create({ provider: "openai", apiKey: "sk-x" });
    expect(calls[0].url).toBe("https://cp.test/api/provider-keys");
    expect(calls[0].method).toBe("POST");
    expect(JSON.parse(calls[0].body ?? "{}")).toEqual({
      provider: "openai",
      apiKey: "sk-x",
    });
  });

  it("defaults.get() GETs and defaults.set() PUTs /api/models/defaults", async () => {
    const { client, calls } = clientWith(() => json({ defaultModel: "fireworks-ai/foo" }));
    await client.models.defaults.get();
    await client.models.defaults.set("fireworks-ai/foo");
    expect(calls[0].url).toBe("https://cp.test/api/models/defaults");
    expect(calls[0].method).toBe("GET");
    expect(calls[1].method).toBe("PUT");
    expect(JSON.parse(calls[1].body ?? "{}")).toEqual({
      defaultModel: "fireworks-ai/foo",
    });
  });
});
