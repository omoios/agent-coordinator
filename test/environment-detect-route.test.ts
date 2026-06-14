import { SELF } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { sql } from "drizzle-orm";
import { withTestDb, resetSchema } from "./helpers/auth";

/**
 * POST /api/environments/detect — the Environment Detective surfaced via the API.
 * The gates (auth → environments:read scope → environment:read capability) and the
 * pure detection are asserted here. Anonymous denial needs no DB; the authed
 * happy-path / scope-denial need the pg0 stack (auth/org resolution) and skip
 * when unreachable. Detection itself is exhaustively covered by
 * environment-detect.test.ts; this asserts the wiring + response shape.
 */
const SFX = "envdetect-" + crypto.randomUUID().slice(0, 8);
let pgUp = false;

async function signup(email: string): Promise<string> {
  const res = await SELF.fetch("http://localhost/api/auth/sign-up/email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "testpass123", name: "Detect Tester" }),
  });
  expect(res.status).toBe(200);
  let setCookie = res.headers.get("Set-Cookie");
  if (!setCookie && "getSetCookie" in res.headers) {
    const cookies = (res.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
    setCookie = cookies.find((x) => x.includes("better-auth")) || cookies[0];
  }
  if (!setCookie) throw new Error("no signup cookie");
  return setCookie;
}

function withCookie(method: string, path: string, cookie: string, body?: object) {
  const headers: Record<string, string> = { Cookie: cookie };
  if (body) headers["Content-Type"] = "application/json";
  return SELF.fetch(`http://localhost${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function mintKey(cookie: string, scopes: string[]): Promise<string> {
  const res = await withCookie("POST", "/api/me/api-key", cookie, { scopes });
  expect(res.status).toBe(200);
  return ((await res.json()) as { key: string }).key;
}

function withKey(method: string, path: string, key: string, body?: object) {
  return SELF.fetch(`http://localhost${path}`, {
    method,
    headers: { "x-api-key": key, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
}

const NODE_FILES = {
  "package.json": JSON.stringify({ scripts: { test: "vitest run", build: "tsc" } }),
  "package-lock.json": "{}",
  ".env.example": "API_KEY=\nDATABASE_URL=\n",
};

beforeAll(async () => {
  await resetSchema();
  try {
    await withTestDb((db) => db.execute(sql`select 1`));
    pgUp = true;
  } catch {
    pgUp = false;
  }
});

describe("POST /api/environments/detect — gates", () => {
  it("denies anonymous (401) before any work", async () => {
    const res = await SELF.fetch("http://localhost/api/environments/detect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ files: NODE_FILES }),
    });
    expect(res.status).toBe(401);
  });

  it("denies an api-key lacking environments:read (403 insufficient_scope)", async (t) => {
    if (!pgUp) return t.skip();
    const cookie = await signup(`scope-${SFX}@example.com`);
    const key = await mintKey(cookie, ["sessions:read"]);
    const res = await withKey("POST", "/api/environments/detect", key, { files: NODE_FILES });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("insufficient_scope");
  });
});

describe("POST /api/environments/detect — detection", () => {
  let cookie: string;

  beforeAll(async () => {
    if (!pgUp) return;
    cookie = await signup(`ok-${SFX}@example.com`);
  });

  it("detects a Node repo and returns a profile-shaped suggestion (cookie owner)", async (t) => {
    if (!pgUp) return t.skip();
    const res = await withCookie("POST", "/api/environments/detect", cookie, {
      repoOwner: "acme",
      repoName: "app",
      name: "staging",
      files: NODE_FILES,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      suggestion: {
        repoOwner: string;
        name: string;
        packageManager: string;
        installCommands: string[];
        testCommands: string[];
        buildCommands: string[];
        servicesJson: string | null;
        requiredSecrets: string[];
      };
      ecosystems: string[];
      confidence: number;
    };
    expect(body.suggestion.repoOwner).toBe("acme");
    expect(body.suggestion.name).toBe("staging");
    expect(body.suggestion.packageManager).toBe("npm");
    expect(body.suggestion.installCommands).toEqual(["npm install"]);
    expect(body.suggestion.testCommands).toEqual(["npm test"]);
    expect(body.suggestion.buildCommands).toEqual(["npm run build"]);
    expect(body.suggestion.requiredSecrets).toEqual(["API_KEY", "DATABASE_URL"]);
    expect(body.suggestion.servicesJson).toBeNull();
    expect(body.ecosystems).toEqual(["node"]);
    expect(body.confidence).toBeGreaterThan(0);
  });

  it("an api-key WITH environments:read succeeds (200)", async (t) => {
    if (!pgUp) return t.skip();
    const key = await mintKey(cookie, ["environments:read"]);
    const res = await withKey("POST", "/api/environments/detect", key, {
      files: { Makefile: "test:\n\tpytest\nbuild:\n\tgo build\n" },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { suggestion: { testCommands: string[] }; ecosystems: string[] };
    expect(body.ecosystems).toEqual(["make"]);
    expect(body.suggestion.testCommands).toEqual(["make test"]);
  });

  it("rejects a body without a files map (400 + detectionFiles hint)", async (t) => {
    if (!pgUp) return t.skip();
    const res = await withCookie("POST", "/api/environments/detect", cookie, { repoOwner: "acme" });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; detectionFiles: string[] };
    expect(body.detectionFiles).toContain("package.json");
  });
});

describe("POST /api/environments/detect — server-side fetch (entitlement-gated)", () => {
  it("does NOT read files for a repo the caller's org is not entitled to", async (t) => {
    if (!pgUp) return t.skip();
    // A fresh org has no GitHub App installation → entitled to no repo. The
    // server must refuse to fetch (403 entitlement; or 501 if App creds absent in
    // this env) and never return a detection for someone else's repo. This is the
    // cross-tenant gate: without it any authed user could read a repo's
    // DETECTION_FILES (incl. .env.example secret names) via the App token.
    const cookie = await signup(`ent-${SFX}@example.com`);
    const res = await withCookie("POST", "/api/environments/detect", cookie, {
      repoOwner: "omoios",
      repoName: "agent-coordinator",
    });
    expect([403, 501]).toContain(res.status);
    const body = (await res.json()) as { suggestion?: unknown; error?: string };
    expect(body.suggestion).toBeUndefined();
    if (res.status === 403) expect(body.error).toContain("not entitled");
  });

  it("requires files OR repoOwner+repoName (400 on neither)", async (t) => {
    if (!pgUp) return t.skip();
    const cookie = await signup(`neither-${SFX}@example.com`);
    const res = await withCookie("POST", "/api/environments/detect", cookie, { name: "x" });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { detectionFiles: string[] };
    expect(body.detectionFiles).toContain("package.json");
  });
});
