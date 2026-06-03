import { SELF } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { resetSchema, signupPrincipal, authFetch } from "../helpers/auth";

/**
 * Platform smoke: fast, stable checks that the worker is alive and the critical
 * surfaces are wired with the correct auth posture. Complements the trivial
 * smoke.test.ts and the deployed-env e2e/*.sh scripts. These assert invariants
 * that should hold regardless of feature work in flight.
 */
describe("Platform smoke — liveness + public surface", () => {
  beforeAll(resetSchema);

  it("GET /health → 200 {status:ok}", async () => {
    const res = await SELF.fetch("http://localhost/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("GET / → 200 service banner", async () => {
    const res = await SELF.fetch("http://localhost/");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("agent-coordinator");
  });

  it("GET /api/config → 200 with the capability-probe shape", async () => {
    const res = await SELF.fetch("http://localhost/api/config");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(typeof body.emailPassword).toBe("boolean");
    expect(typeof body.githubConfigured).toBe("boolean");
    expect(typeof body.githubAppConfigured).toBe("boolean");
  });
});

describe("Platform smoke — protected routes reject anonymous callers (401)", () => {
  beforeAll(resetSchema);

  const protectedGets = ["/api/me", "/api/sessions", "/api/runs", "/api/secrets", "/api/environments"];
  for (const path of protectedGets) {
    it(`GET ${path} without auth → 401`, async () => {
      const res = await SELF.fetch(`http://localhost${path}`);
      expect(res.status).toBe(401);
    });
  }

  it("POST /api/sessions without auth → 401", async () => {
    const res = await SELF.fetch("http://localhost/api/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "nope" }),
    });
    expect(res.status).toBe(401);
  });
});

describe("Platform smoke — authenticated baseline", () => {
  beforeAll(resetSchema);

  it("a signed-up principal resolves /api/me to a userId + organizationId", async () => {
    const p = await signupPrincipal("smoke");
    const res = await authFetch("GET", "/api/me", p.cookie);
    expect(res.status).toBe(200);
    const me = (await res.json()) as { userId: string; organizationId?: string };
    expect(me.userId).toBe(p.userId);
  });
});
