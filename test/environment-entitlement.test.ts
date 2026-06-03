import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { SCHEMA_SQL } from "./schema-sql";

/**
 * Repo entitlement at POST /api/environments. An environment profile binds to a
 * repo and feeds the warm-image build + spawn path, so an org must not be able
 * to bind a profile to a repo it is not entitled to (GitHub App installation
 * coverage is the source of truth). This mirrors the gate already enforced at
 * POST /api/sessions (see entitlement-enforcement.test.ts).
 *
 * The vitest bindings leave ENTITLEMENT_ENFORCE unset -> shadow (log-only) mode,
 * which keeps the rest of environments.test's un-entitled creates working. We
 * assert that in shadow mode:
 *  - a NON-entitled repo create is ALLOWED (201) but writes an entitlement.denied
 *    audit row, and
 *  - an entitled repo create is clean (201, no denial recorded).
 * The enforce-mode 403 branch reuses the same guard as POST /api/sessions.
 */
const SFX = "envent-" + crypto.randomUUID().slice(0, 8);
let cookie: string;
let orgId: string;

async function applySchema() {
  for (const stmt of SCHEMA_SQL.split(";").map((s) => s.trim()).filter(Boolean)) {
    await env.DB.prepare(`${stmt};`).run();
  }
}

async function createEnvironment(repo: { owner: string; name: string }, name: string) {
  return SELF.fetch("http://localhost/api/environments", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ repoOwner: repo.owner, repoName: repo.name, name }),
  });
}

async function deniedAuditCount(repoSlug: string): Promise<number> {
  const r = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'entitlement.denied' AND target_id = ?",
  )
    .bind(repoSlug)
    .first<{ n: number }>();
  return Number(r?.n ?? 0);
}

describe("repo entitlement at POST /api/environments (shadow mode)", () => {
  beforeAll(async () => {
    await applySchema();
    const email = `envent-${SFX}@example.com`;
    const signupRes = await SELF.fetch("http://localhost/api/auth/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "testpass123", name: "EnvEnt Tester" }),
    });
    expect(signupRes.status).toBe(200);
    let setCookie = signupRes.headers.get("Set-Cookie");
    if (!setCookie && "getSetCookie" in signupRes.headers) {
      const cookies = (signupRes.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
      setCookie = cookies.find((x) => x.includes("better-auth")) || cookies[0];
    }
    if (!setCookie) throw new Error("no signup cookie");
    cookie = setCookie;

    const userRow = await env.DB.prepare("SELECT id FROM user WHERE email = ?")
      .bind(email)
      .first<{ id: string }>();
    const memberRow = await env.DB.prepare(
      "SELECT organization_id FROM member WHERE user_id = ? LIMIT 1",
    )
      .bind(userRow!.id)
      .first<{ organization_id: string }>();
    orgId = memberRow!.organization_id;

    // Entitle this org to acme/widgets via a selected installation.
    await env.DB.prepare(
      "INSERT INTO github_installation (id, organization_id, installation_id, account_login, account_type, repository_selection, created_by_user_id, created_at, updated_at) VALUES (?, ?, ?, 'acme', 'Organization', 'selected', ?, ?, ?)",
    )
      .bind(crypto.randomUUID(), orgId, 880001, userRow!.id, Date.now(), Date.now())
      .run();
    await env.DB.prepare(
      "INSERT INTO installation_repository (id, installation_id, repo_owner, repo_name, created_at) VALUES (?, ?, 'acme', 'widgets', ?)",
    )
      .bind(crypto.randomUUID(), 880001, Date.now())
      .run();
  });

  it("allows a NON-entitled repo in shadow mode but records entitlement.denied", async () => {
    const repoName = `not-entitled-${SFX}`;
    const slug = `acme/${repoName}`;
    const res = await createEnvironment({ owner: "acme", name: repoName }, `env-${SFX}`);
    expect(res.status).toBe(201);
    expect(await deniedAuditCount(slug)).toBeGreaterThanOrEqual(1);
  });

  it("allows an entitled repo cleanly with no denial recorded", async () => {
    const res = await createEnvironment({ owner: "acme", name: "widgets" }, `wid-${SFX}`);
    expect(res.status).toBe(201);
    expect(await deniedAuditCount("acme/widgets")).toBe(0);
  });
});
