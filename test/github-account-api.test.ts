import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { SCHEMA_SQL } from "./schema-sql";

/**
 * GitHub account API surface:
 *  - GET /api/config is public and reports whether GitHub OAuth is configured,
 *    so the sign-in page can stay usable (email/password) before credentials.
 *  - The /api/me/github* endpoints are auth-gated (401 with no principal).
 *
 * The OAuth round-trip itself can't run here (it needs a real GitHub app), so
 * these cover the contract the frontend depends on, not the live token flow.
 */

beforeAll(async () => {
  for (const stmt of SCHEMA_SQL.split(";").map((s) => s.trim()).filter(Boolean)) {
    await env.DB.prepare(`${stmt};`).run();
  }
});

describe("GET /api/config", () => {
  it("is public and reports capabilities", async () => {
    const res = await SELF.fetch("http://localhost/api/config");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      emailPassword: boolean;
      githubConfigured: boolean;
      githubAppConfigured: boolean;
    };
    expect(body.emailPassword).toBe(true);
    // Test bindings set a real-looking GITHUB_CLIENT_ID (not "stub").
    expect(body.githubConfigured).toBe(true);
    expect(typeof body.githubAppConfigured).toBe("boolean");
  });
});

describe("/api/me/github* requires authentication", () => {
  const paths = ["/api/me/github", "/api/me/github/token", "/api/me/github/repos"];
  for (const path of paths) {
    it(`401s GET ${path} with no principal`, async () => {
      const res = await SELF.fetch(`http://localhost${path}`);
      expect(res.status).toBe(401);
    });
  }

  it("401s POST /api/me/github/repos with no principal", async () => {
    const res = await SELF.fetch("http://localhost/api/me/github/repos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "x" }),
    });
    expect(res.status).toBe(401);
  });
});
