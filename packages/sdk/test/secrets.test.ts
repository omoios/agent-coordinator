import { describe, expect, it } from "vitest";
import { AgentCoordinator } from "../src/index.js";

interface Call {
  url: string;
  method: string;
  body: string | null;
}

function clientWith(handler: (url: string, method: string) => Response) {
  const calls: Call[] = [];
  const fakeFetch = (async (input: unknown, init: RequestInit = {}) => {
    const url = typeof input === "string" ? input : (input as Request).url;
    const method = (init.method ?? "GET").toUpperCase();
    calls.push({
      url,
      method,
      body: typeof init.body === "string" ? init.body : null,
    });
    return handler(url, method);
  }) as unknown as typeof fetch;
  const client = new AgentCoordinator({
    apiKey: "k-test",
    url: "https://cp.test",
    fetch: fakeFetch,
  });
  return { client, calls };
}

function json(body: unknown, status = 200): Response {
  // 204/205 responses must not carry a body per the Fetch spec.
  if (status === 204 || status === 205) {
    return new Response(null, { status });
  }
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** Pull the query params from a recorded URL for stable assertions. */
function query(url: string): Record<string, string> {
  return Object.fromEntries(new URL(url).searchParams.entries());
}

describe("SecretsResource.list", () => {
  it("lists org secrets with no params by default", async () => {
    const { client, calls } = clientWith(() => json([]));
    await client.secrets.list();
    expect(calls[0].url).toBe("https://cp.test/api/secrets");
  });

  it("passes repo for repo-scoped listing", async () => {
    const { client, calls } = clientWith(() => json([]));
    await client.secrets.list({ repo: "octo/demo" });
    expect(query(calls[0].url)).toEqual({ repo: "octo/demo" });
  });

  it("passes scope=environment with the per-scope environmentProfileId param", async () => {
    const { client, calls } = clientWith(() => json([]));
    await client.secrets.list({
      scope: "environment",
      environmentProfileId: "env_abc",
    });
    expect(query(calls[0].url)).toEqual({
      scope: "environment",
      environmentProfileId: "env_abc",
    });
  });

  it("passes scope=team with teamId and scope=user with userId", async () => {
    const { client, calls } = clientWith(() => json([]));
    await client.secrets.list({ scope: "team", teamId: "tm_1" });
    await client.secrets.list({ scope: "user", userId: "usr_1" });
    expect(query(calls[0].url)).toEqual({ scope: "team", teamId: "tm_1" });
    expect(query(calls[1].url)).toEqual({ scope: "user", userId: "usr_1" });
  });
});

describe("SecretsResource.set", () => {
  it("PUTs an org secret with no scope params", async () => {
    const { client, calls } = clientWith(() => json(null, 204));
    await client.secrets.set("KEY", "val");
    expect(calls[0].url).toBe("https://cp.test/api/secrets/KEY");
    expect(calls[0].method).toBe("PUT");
    expect(JSON.parse(calls[0].body ?? "{}")).toEqual({ value: "val" });
  });

  it("maps scope=environment to scope + generic scope_id query params", async () => {
    const { client, calls } = clientWith(() => json(null, 204));
    await client.secrets.set("KEY", "val", {
      scope: "environment",
      environmentProfileId: "env_abc",
    });
    expect(query(calls[0].url)).toEqual({
      scope: "environment",
      scope_id: "env_abc",
    });
  });

  it("maps scope=team and scope=user to scope_id too", async () => {
    const { client, calls } = clientWith(() => json(null, 204));
    await client.secrets.set("A", "v", { scope: "team", teamId: "tm_9" });
    await client.secrets.set("B", "v", { scope: "user", userId: "usr_9" });
    expect(query(calls[0].url)).toEqual({ scope: "team", scope_id: "tm_9" });
    expect(query(calls[1].url)).toEqual({ scope: "user", scope_id: "usr_9" });
  });

  it("passes repo + excluded_repos for repo-scoped secrets", async () => {
    const { client, calls } = clientWith(() => json(null, 204));
    await client.secrets.set("KEY", "val", {
      repo: "octo/demo",
      excluded_repos: ["octo/other"],
    });
    expect(query(calls[0].url)).toEqual({ repo: "octo/demo" });
    expect(JSON.parse(calls[0].body ?? "{}")).toEqual({
      value: "val",
      excluded_repos: ["octo/other"],
    });
  });

  it("throws when a non-repo scope is missing its scope id", async () => {
    const { client } = clientWith(() => json(null, 204));
    await expect(
      client.secrets.set("KEY", "val", { scope: "team" }),
    ).rejects.toThrow(/teamId/);
  });
});

describe("SecretsResource.delete", () => {
  it("DELETEs an org secret and returns true", async () => {
    const { client, calls } = clientWith(() => json(null, 204));
    const ok = await client.secrets.delete("KEY");
    expect(ok).toBe(true);
    expect(calls[0].url).toBe("https://cp.test/api/secrets/KEY");
    expect(calls[0].method).toBe("DELETE");
  });

  it("maps scope=environment to scope + scope_id query params", async () => {
    const { client, calls } = clientWith(() => json(null, 204));
    await client.secrets.delete("KEY", {
      scope: "environment",
      environmentProfileId: "env_abc",
    });
    expect(query(calls[0].url)).toEqual({
      scope: "environment",
      scope_id: "env_abc",
    });
  });

  it("returns false on a 404 (not found)", async () => {
    const { client } = clientWith(() => json({ error: "Secret not found" }, 404));
    const ok = await client.secrets.delete("MISSING");
    expect(ok).toBe(false);
  });

  it("rethrows non-404 errors", async () => {
    const { client } = clientWith(() => json({ error: "boom" }, 500));
    await expect(client.secrets.delete("KEY")).rejects.toThrow();
  });
});
