import { SELF, env } from "cloudflare:test";
import { expect } from "vitest";
import { SCHEMA_SQL } from "../schema-sql";

/**
 * Harness-native auth/tenant test factories.
 *
 * Why not Better Auth's `testUtils` plugin? That plugin exposes `auth.$context.test.*`
 * for use in a Node test process holding a live auth instance. This project runs on
 * `@cloudflare/vitest-pool-workers`: the auth instance lives INSIDE the worker isolate
 * (`createAuth(env)` per request), so tests drive it over HTTP via `SELF.fetch()` and
 * read/seed state directly through the `env.DB` D1 binding. These helpers are the
 * equivalent factories (createUser/login/addMember/getCookies) expressed in that model,
 * and keep the integration suite faithful by exercising the real worker auth pipeline.
 *
 * (If a Node-context auth unit test is ever needed, the `testUtils` plugin is the right
 * tool there — see the better-auth-test-utils skill.)
 */

/** Apply the full D1 schema. Call in beforeAll; storage is isolated per test file. */
export async function resetSchema(): Promise<void> {
  for (const stmt of SCHEMA_SQL.split(";").map((s) => s.trim()).filter(Boolean)) {
    await env.DB.prepare(`${stmt};`).run();
  }
}

/** Extract the Better Auth session cookie from a Set-Cookie response, with the
 *  workerd getSetCookie() fallback the existing tests use. */
function extractCookie(res: Response): string {
  let setCookie = res.headers.get("Set-Cookie");
  if (!setCookie && "getSetCookie" in res.headers) {
    const cookies = (res.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
    setCookie = cookies.find((x) => x.includes("better-auth")) || cookies[0];
  }
  if (!setCookie) throw new Error("no auth cookie returned from signup");
  return setCookie;
}

export interface Principal {
  cookie: string;
  userId: string;
  /** The personal-workspace org auto-created on signup. */
  orgId: string;
  email: string;
}

/** Sign up a fresh user and resolve their cookie, userId, and personal org id. */
export async function signupPrincipal(emailPrefix: string): Promise<Principal> {
  const email = `${emailPrefix}-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const res = await SELF.fetch("http://localhost/api/auth/sign-up/email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "testpass123", name: "Test User" }),
  });
  expect(res.status, "signup should succeed").toBe(200);
  const cookie = extractCookie(res);

  const me = await SELF.fetch("http://localhost/api/me", { headers: { Cookie: cookie } });
  const userId = ((await me.json()) as { userId: string }).userId;

  const memberRow = await env.DB.prepare(
    "SELECT organization_id AS org FROM member WHERE user_id = ? LIMIT 1",
  )
    .bind(userId)
    .first<{ org: string }>();
  if (!memberRow) throw new Error("signup did not create a membership");

  return { cookie, userId, orgId: memberRow.org, email };
}

/** Authenticated fetch helper (cookie principal). */
export function authFetch(
  method: string,
  path: string,
  cookie: string,
  body?: unknown,
): Promise<Response> {
  const headers: Record<string, string> = { Cookie: cookie };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return SELF.fetch(`http://localhost${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

/** API-key fetch helper. */
export function keyFetch(method: string, path: string, key: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { "x-api-key": key };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return SELF.fetch(`http://localhost${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

/** Set a user's role within an org (defaults to their personal org). */
export async function setRole(userId: string, organizationId: string, role: string): Promise<void> {
  await env.DB.prepare("UPDATE member SET role = ? WHERE user_id = ? AND organization_id = ?")
    .bind(role, userId, organizationId)
    .run();
}

/** Create a second org and add the user to it with the given role. Returns the org id. */
export async function addOrgMembership(
  userId: string,
  role: string,
  opts?: { name?: string },
): Promise<string> {
  const orgId = "org-" + crypto.randomUUID();
  const slug = "org-" + crypto.randomUUID().slice(0, 12);
  await env.DB.prepare(
    "INSERT INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, unixepoch('subsecond') * 1000)",
  )
    .bind(orgId, opts?.name ?? "Second Org", slug)
    .run();
  await env.DB.prepare(
    "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, ?, unixepoch('subsecond') * 1000 + 1)",
  )
    .bind("mem-" + crypto.randomUUID(), orgId, userId, role)
    .run();
  return orgId;
}

/** The user's current session token (for active-org switching). When `activeOrgIsNull`
 *  is true, returns the personal-context token (active_organization_id IS NULL). */
export async function sessionTokenFor(userId: string, activeOrgIsNull = true): Promise<string> {
  const row = await env.DB.prepare(
    `SELECT token FROM session WHERE user_id = ?${activeOrgIsNull ? " AND active_organization_id IS NULL" : ""} LIMIT 1`,
  )
    .bind(userId)
    .first<{ token: string }>();
  if (!row) throw new Error("no session token for user");
  return row.token;
}

/** Point the user's session at a given active org (or null for personal fallback). */
export async function setActiveOrg(token: string, organizationId: string | null): Promise<void> {
  await env.DB.prepare("UPDATE session SET active_organization_id = ? WHERE token = ?")
    .bind(organizationId, token)
    .run();
}

/** Entitle an org to a repo by seeding a GitHub App installation that covers it. */
export async function entitleRepo(
  organizationId: string,
  createdByUserId: string,
  opts: { owner: string; name: string; selection?: "all" | "selected"; installationId?: number },
): Promise<number> {
  const installationId = opts.installationId ?? Math.floor(900000 + Math.random() * 99999);
  const selection = opts.selection ?? "selected";
  await env.DB.prepare(
    "INSERT INTO github_installation (id, organization_id, installation_id, account_login, account_type, repository_selection, created_by_user_id, created_at, updated_at) VALUES (?, ?, ?, ?, 'Organization', ?, ?, ?, ?)",
  )
    .bind(crypto.randomUUID(), organizationId, installationId, opts.owner, selection, createdByUserId, Date.now(), Date.now())
    .run();
  if (selection === "selected") {
    await env.DB.prepare(
      "INSERT INTO installation_repository (id, installation_id, repo_owner, repo_name, created_at) VALUES (?, ?, ?, ?, ?)",
    )
      .bind(crypto.randomUUID(), installationId, opts.owner, opts.name, Date.now())
      .run();
  }
  return installationId;
}

/** Mint an API key for the principal with the given scopes; returns the bare key. */
export async function mintApiKey(cookie: string, scopes: string[]): Promise<string> {
  const res = await authFetch("POST", "/api/me/api-key", cookie, { scopes });
  expect(res.status, "api-key mint should succeed").toBe(200);
  return ((await res.json()) as { key: string }).key;
}

/** Count audit_log rows for an action (optionally scoped to a target id). */
export async function auditCount(action: string, targetId?: string): Promise<number> {
  const sql = targetId
    ? "SELECT COUNT(*) AS n FROM audit_log WHERE action = ? AND target_id = ?"
    : "SELECT COUNT(*) AS n FROM audit_log WHERE action = ?";
  const stmt = targetId
    ? env.DB.prepare(sql).bind(action, targetId)
    : env.DB.prepare(sql).bind(action);
  const r = await stmt.first<{ n: number }>();
  return Number(r?.n ?? 0);
}

/** Poll for an audit row written via fire-and-forget logAsync (up to ~600ms). */
export async function waitForAudit(action: string, targetId: string): Promise<boolean> {
  for (let i = 0; i < 30; i++) {
    if ((await auditCount(action, targetId)) > 0) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return false;
}
