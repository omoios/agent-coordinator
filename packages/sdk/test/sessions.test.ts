import { describe, expect, it } from "vitest";
import { AgentCoordinator } from "../src/index.js";
import type { SessionRow } from "../src/types.js";

interface Call {
  url: string;
  method: string;
  apiKey: string | null;
  body: string | null;
}

function clientWith(handler: (url: string) => Response) {
  const calls: Call[] = [];
  const fakeFetch = (async (input: unknown, init: RequestInit = {}) => {
    const url = typeof input === "string" ? input : (input as Request).url;
    calls.push({
      url,
      method: (init.method ?? "GET").toUpperCase(),
      apiKey: new Headers(init.headers).get("x-api-key"),
      body: typeof init.body === "string" ? init.body : null,
    });
    return handler(url);
  }) as unknown as typeof fetch;
  const client = new AgentCoordinator({
    apiKey: "k-test",
    url: "https://cp.test",
    fetch: fakeFetch,
  });
  return { client, calls };
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

const ROW = { id: "s1" } as SessionRow;

describe("SessionsResource.create", () => {
  it("maps environmentProfileId → environment_profile_id in the POST body", async () => {
    const { client, calls } = clientWith(() => json(ROW));
    await client.sessions.create({
      title: "linked",
      environmentProfileId: "env_abc123",
    });

    expect(calls[0].url).toBe("https://cp.test/api/sessions");
    expect(calls[0].method).toBe("POST");
    const body = JSON.parse(calls[0].body ?? "{}");
    expect(body).toMatchObject({
      title: "linked",
      environment_profile_id: "env_abc123",
    });
  });

  it("omits environment_profile_id when not provided (backward compatible)", async () => {
    const { client, calls } = clientWith(() => json(ROW));
    await client.sessions.create({ title: "plain", model: "x/y" });
    const body = JSON.parse(calls[0].body ?? "{}");
    expect(body).not.toHaveProperty("environment_profile_id");
    expect(body).toMatchObject({ title: "plain", model: "x/y" });
  });

  it("still passes repo + model + reasoning_effort alongside the profile", async () => {
    const { client, calls } = clientWith(() => json(ROW));
    await client.sessions.create({
      title: "full",
      repo: "octo/demo",
      model: "fireworks-ai/foo",
      reasoningEffort: "high",
      environmentProfileId: "env_1",
    });
    const body = JSON.parse(calls[0].body ?? "{}");
    expect(body).toMatchObject({
      title: "full",
      repo_owner: "octo",
      repo_name: "demo",
      base_branch: "main",
      model: "fireworks-ai/foo",
      reasoning_effort: "high",
      environment_profile_id: "env_1",
    });
  });
});

describe("SessionsResource.update", () => {
  it("PATCHes /api/sessions/:id with the accepted fields", async () => {
    const { client, calls } = clientWith(() => json({ ...ROW, status: "archived" }));
    const row = await client.sessions.update("s1", {
      title: "renamed",
      status: "archived",
    });
    expect(calls[0].url).toBe("https://cp.test/api/sessions/s1");
    expect(calls[0].method).toBe("PATCH");
    expect(JSON.parse(calls[0].body ?? "{}")).toEqual({
      title: "renamed",
      status: "archived",
    });
    expect(row.status).toBe("archived");
  });
});
