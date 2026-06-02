import { describe, it, expect, afterEach } from "vitest";
import { listUserRepos, createUserRepo, GithubApiError } from "../src/lib/github-user";

/**
 * GitHub on-behalf-of-user helpers. Verifies the wire contract (auth header,
 * method, body) and the status→error mapping by stubbing global fetch — no real
 * GitHub call. These back the "view / create my own repos right after sign-in"
 * account UI.
 */

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

interface Captured {
  url: string;
  method: string;
  auth: string | null;
  accept: string | null;
  body: Record<string, unknown> | null;
}

function stubFetch(response: { ok: boolean; status?: number; json?: unknown }): () => Captured[] {
  const calls: Captured[] = [];
  globalThis.fetch = (async (input: unknown, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    calls.push({
      url: String(input),
      method: (init.method ?? "GET").toUpperCase(),
      auth: headers.get("Authorization"),
      accept: headers.get("Accept"),
      body: init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null,
    });
    return {
      ok: response.ok,
      status: response.status ?? (response.ok ? 200 : 500),
      statusText: "stub",
      json: async () => response.json ?? {},
    } as Response;
  }) as unknown as typeof fetch;
  return () => calls;
}

const REPO_PAYLOAD = {
  id: 42,
  name: "hello",
  full_name: "octocat/hello",
  private: true,
  html_url: "https://github.com/octocat/hello",
  description: "hi",
  default_branch: "main",
  updated_at: "2026-01-01T00:00:00Z",
};

describe("listUserRepos", () => {
  it("requests owner repos with a bearer token and maps the payload", async () => {
    const calls = stubFetch({ ok: true, json: [REPO_PAYLOAD] });
    const repos = await listUserRepos("gho_token");

    expect(calls()).toHaveLength(1);
    const call = calls()[0];
    expect(call.method).toBe("GET");
    expect(call.url).toContain("/user/repos");
    expect(call.url).toContain("affiliation=owner");
    expect(call.auth).toBe("Bearer gho_token");
    expect(call.accept).toBe("application/vnd.github+json");

    expect(repos).toEqual([
      {
        id: 42,
        name: "hello",
        fullName: "octocat/hello",
        private: true,
        htmlUrl: "https://github.com/octocat/hello",
        description: "hi",
        defaultBranch: "main",
        updatedAt: "2026-01-01T00:00:00Z",
      },
    ]);
  });

  it("throws GithubApiError carrying the upstream status", async () => {
    stubFetch({ ok: false, status: 401, json: { message: "Bad credentials" } });
    await expect(listUserRepos("bad")).rejects.toMatchObject({
      name: "GithubApiError",
      status: 401,
    });
  });
});

describe("createUserRepo", () => {
  it("POSTs name + private + auto_init and maps the created repo", async () => {
    const calls = stubFetch({ ok: true, status: 201, json: REPO_PAYLOAD });
    const repo = await createUserRepo("gho_token", { name: "hello", private: true });

    const call = calls()[0];
    expect(call.method).toBe("POST");
    expect(call.url).toContain("/user/repos");
    expect(call.auth).toBe("Bearer gho_token");
    expect(call.body).toMatchObject({ name: "hello", private: true, auto_init: true });
    expect(repo.fullName).toBe("octocat/hello");
  });

  it("surfaces 422 (e.g. name already exists) as a GithubApiError", async () => {
    stubFetch({ ok: false, status: 422, json: { message: "name already exists on this account" } });
    await expect(createUserRepo("gho_token", { name: "dupe" })).rejects.toBeInstanceOf(GithubApiError);
  });
});
