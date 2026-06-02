import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { SCHEMA_SQL } from "./schema-sql";

/**
 * Entitlement enforcement at POST /api/sessions. The vitest bindings leave
 * ENTITLEMENT_ENFORCE unset → shadow (log-only) mode, which is also what keeps
 * the rest of route.test's repo sessions working. We assert:
 *  - repo-less create is unaffected,
 *  - a non-entitled repo create is ALLOWED in shadow mode but writes an
 *    entitlement.denied audit row,
 *  - an entitled repo create is clean (no denial) and threads installation_id
 *    into the per-session DO.
 * The enforce-mode 403 branch is covered by repo-entitlement.test.ts (deny) plus
 * the trivial `if (ENTITLEMENT_ENFORCE === "enforce") return 403` guard.
 */
const SFX = "enf-" + crypto.randomUUID().slice(0, 8);
let cookie: string;
let orgId: string;

async function applySchema() {
  for (const stmt of SCHEMA_SQL.split(";").map((s) => s.trim()).filter(Boolean)) {
    await env.DB.prepare(`${stmt};`).run();
  }
}

async function createSession(repo?: { owner: string; name: string }) {
  const body: Record<string, unknown> = { title: `t-${SFX}` };
  if (repo) {
    body.repo_owner = repo.owner;
    body.repo_name = repo.name;
  }
  return SELF.fetch("http://localhost/api/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify(body),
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

describe("entitlement enforcement at POST /api/sessions (shadow mode)", () => {
  beforeAll(async () => {
    await applySchema();
    const email = `enf-${SFX}@example.com`;
    const signupRes = await SELF.fetch("http://localhost/api/auth/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "testpass123", name: "Enf Tester" }),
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
      .bind(crypto.randomUUID(), orgId, 770001, userRow!.id, Date.now(), Date.now())
      .run();
    await env.DB.prepare(
      "INSERT INTO installation_repository (id, installation_id, repo_owner, repo_name, created_at) VALUES (?, ?, 'acme', 'widgets', ?)",
    )
      .bind(crypto.randomUUID(), 770001, Date.now())
      .run();
  });

  it("allows a repo-less session (unaffected by entitlement)", async () => {
    const res = await createSession();
    expect(res.status).toBe(201);
  });

  it("allows a NON-entitled repo in shadow mode but records entitlement.denied", async () => {
    const slug = `acme/not-entitled-${SFX}`;
    const res = await createSession({ owner: "acme", name: `not-entitled-${SFX}` });
    expect(res.status).toBe(201);
    expect(await deniedAuditCount(slug)).toBeGreaterThanOrEqual(1);
  });

  it("allows an entitled repo cleanly and threads installation_id into the DO", async () => {
    const res = await createSession({ owner: "acme", name: "widgets" });
    expect(res.status).toBe(201);
    const created = (await res.json()) as { id: string };

    // No denial recorded for the entitled repo.
    expect(await deniedAuditCount("acme/widgets")).toBe(0);

    // The per-session DO received installation_id via /init.
    const stateRes = await SELF.fetch(
      `http://localhost/api/sessions/${created.id}/ws?action=state`,
      { headers: { Cookie: cookie } },
    );
    expect(stateRes.status).toBe(200);
    const state = (await stateRes.json()) as { session: { installation_id: number | null } };
    expect(state.session.installation_id).toBe(770001);
  });
});
