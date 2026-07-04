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

describe("EnvironmentsResource.list", () => {
  it("GETs /api/environments with no query string when no options", async () => {
    const { client, calls } = clientWith(() => json([]));
    await client.environments.list();
    expect(calls[0].url).toBe("https://cp.test/api/environments");
    expect(calls[0].method).toBe("GET");
    expect(calls[0].body).toBeNull();
    expect(calls[0].apiKey).toBe("k-test");
  });

  it("appends ?repo=<encoded> when a repo filter is given", async () => {
    const { client, calls } = clientWith(() => json([]));
    await client.environments.list({ repo: "acme/my repo" });
    expect(calls[0].url).toBe(
      "https://cp.test/api/environments?repo=acme%2Fmy%20repo",
    );
  });

  it("omits the query string when repo is undefined", async () => {
    const { client, calls } = clientWith(() => json([]));
    await client.environments.list({ repo: undefined });
    expect(calls[0].url).toBe("https://cp.test/api/environments");
  });

  it("returns the environment profiles array verbatim", async () => {
    const { client } = clientWith(() => json([{ id: "env-1", name: "node" }]));
    const result = await client.environments.list();
    expect(result).toEqual([{ id: "env-1", name: "node" }]);
  });
});

describe("EnvironmentsResource.get", () => {
  it("GETs /api/environments/<id> with the id URL-encoded", async () => {
    const { client, calls } = clientWith(() => json({ id: "a b" }));
    await client.environments.get("a b");
    expect(calls[0].url).toBe("https://cp.test/api/environments/a%20b");
    expect(calls[0].method).toBe("GET");
  });
});

describe("EnvironmentsResource.create", () => {
  it("POSTs the environment input as JSON", async () => {
    const { client, calls } = clientWith(() => json({ id: "e1" }));
    const input = {
      repoOwner: "acme",
      repoName: "demo",
      name: "node",
      installCommands: ["npm ci"],
    };
    const result = await client.environments.create(input);
    expect(calls[0].url).toBe("https://cp.test/api/environments");
    expect(calls[0].method).toBe("POST");
    expect(JSON.parse(calls[0].body ?? "null")).toEqual(input);
    expect(result).toEqual({ id: "e1" });
  });
});

describe("EnvironmentsResource.update", () => {
  it("PUTs the patch to /api/environments/<id>", async () => {
    const { client, calls } = clientWith(() => json({ id: "e1", name: "x" }));
    await client.environments.update("e 1", { name: "renamed" });
    expect(calls[0].url).toBe("https://cp.test/api/environments/e%201");
    expect(calls[0].method).toBe("PUT");
    expect(JSON.parse(calls[0].body ?? "null")).toEqual({ name: "renamed" });
  });

  it("forwards validationStatus through the patch", async () => {
    const { client, calls } = clientWith(() => json({ id: "e1" }));
    await client.environments.update("e1", { validationStatus: "valid" });
    expect(JSON.parse(calls[0].body ?? "null")).toEqual({
      validationStatus: "valid",
    });
  });

  it("URL-encodes the id in the path", async () => {
    const { client, calls } = clientWith(() => json({ id: "e1" }));
    await client.environments.update("env/with space", { name: "x" });
    expect(calls[0].url).toBe(
      "https://cp.test/api/environments/env%2Fwith%20space",
    );
  });
});

describe("EnvironmentsResource.delete", () => {
  it("returns true on a 204 success and issues a DELETE", async () => {
    const { client, calls } = clientWith(
      () => new Response(null, { status: 204 }),
    );
    const ok = await client.environments.delete("e1");
    expect(ok).toBe(true);
    expect(calls[0].method).toBe("DELETE");
    expect(calls[0].url).toBe("https://cp.test/api/environments/e1");
  });

  it("returns true on a 200 JSON success", async () => {
    const { client } = clientWith(() => json({ ok: true }));
    const ok = await client.environments.delete("e1");
    expect(ok).toBe(true);
  });

  it("returns false on a 404 (already gone)", async () => {
    const { client } = clientWith(() => json({ error: "not found" }, 404));
    const ok = await client.environments.delete("missing");
    expect(ok).toBe(false);
  });

  it("rethrows non-404 errors (500)", async () => {
    const { client } = clientWith(() => json({ error: "boom" }, 500));
    await expect(client.environments.delete("e1")).rejects.toThrow("boom");
  });

  it("rethrows a 401 as a typed error with status 401, not swallowed", async () => {
    const { client } = clientWith(() => json({ error: "no" }, 401));
    await expect(client.environments.delete("e1")).rejects.toMatchObject({
      status: 401,
    });
  });

  it("URL-encodes the id in the DELETE path", async () => {
    const { client, calls } = clientWith(
      () => new Response(null, { status: 204 }),
    );
    await client.environments.delete("a b/c");
    expect(calls[0].url).toBe("https://cp.test/api/environments/a%20b%2Fc");
  });
});

describe("EnvironmentsResource.secretStatus", () => {
  it("GETs /api/environments/<id>/secret-status", async () => {
    const { client, calls } = clientWith(() =>
      json({
        environmentId: "e1",
        required: ["A", "B"],
        present: ["A"],
        missing: ["B"],
      }),
    );
    const result = await client.environments.secretStatus("e1");
    expect(calls[0].url).toBe(
      "https://cp.test/api/environments/e1/secret-status",
    );
    expect(calls[0].method).toBe("GET");
    expect(result).toEqual({
      environmentId: "e1",
      required: ["A", "B"],
      present: ["A"],
      missing: ["B"],
    });
  });
});
