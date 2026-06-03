import { SELF, env } from "cloudflare:test";
import { expect } from "vitest";
import { and, count, eq, isNull } from "drizzle-orm";
import { withPgDb, type PgDatabase } from "../../src/db/pg/client";
import {
  member,
  organization,
  session,
  githubInstallation,
  installationRepository,
  auditLog,
} from "../../src/db/pg/index";

/**
 * Harness-native auth/tenant test factories (Postgres-backed).
 *
 * Why not Better Auth's `testUtils` plugin? That plugin exposes `auth.$context.test.*`
 * for use in a Node test process holding a live auth instance. This project runs on
 * `@cloudflare/vitest-pool-workers`: the auth instance lives INSIDE the worker isolate
 * (`createAuth(env)` per request) and writes to Postgres via the PG adapter, so tests
 * drive it over HTTP via `SELF.fetch()` and read/seed state directly against Postgres
 * through the miniflare `HYPERDRIVE` binding. These helpers are the equivalent
 * factories (createUser/login/addMember/getCookies) expressed in that model, and keep
 * the integration suite faithful by exercising the real worker auth pipeline.
 *
 * (If a Node-context auth unit test is ever needed, the `testUtils` plugin is the right
 * tool there — see the better-auth-test-utils skill.)
 */

/**
 * The Postgres connection string for the test DB, read from the miniflare
 * `HYPERDRIVE` binding. Locally this resolves to pg0
 * (postgres://postgres:postgres@127.0.0.1:5440/agent_coordinator); in CI it
 * resolves to a Neon branch via TEST_DATABASE_URL. Never hardcode a DSN — the
 * binding is the single source of truth, and the runtime (Better Auth + all
 * repos) reads/writes the SAME database, so seeding here is visible to the worker.
 */
export const TEST_CONN = (env as unknown as { HYPERDRIVE: { connectionString: string } })
  .HYPERDRIVE.connectionString;

/** Open a Postgres connection against the test DB, run `fn`, and always close it. */
export async function withTestDb<T>(fn: (db: PgDatabase) => Promise<T>): Promise<T> {
  return withPgDb(TEST_CONN, fn);
}

/**
 * No-op. Schema is ensured ONCE by the vitest globalSetup migrator
 * (test/helpers/pg-global-setup.ts) against the shared pre-migrated DB; test
 * isolation is now by unique random ids/emails per test, not per-file schema reset.
 * Kept as an export so existing beforeAll callers don't need to change.
 */
export async function resetSchema(): Promise<void> {
  return;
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

  const memberRow = await withTestDb((db) =>
    db
      .select({ org: member.organizationId })
      .from(member)
      .where(eq(member.userId, userId))
      .limit(1),
  );
  if (memberRow.length === 0) throw new Error("signup did not create a membership");

  return { cookie, userId, orgId: memberRow[0].org, email };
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
  await withTestDb((db) =>
    db
      .update(member)
      .set({ role })
      .where(and(eq(member.userId, userId), eq(member.organizationId, organizationId))),
  );
}

/** Create a second org and add the user to it with the given role. Returns the org id. */
export async function addOrgMembership(
  userId: string,
  role: string,
  opts?: { name?: string },
): Promise<string> {
  const orgId = "org-" + crypto.randomUUID();
  const slug = "org-" + crypto.randomUUID().slice(0, 12);
  const now = new Date();
  await withTestDb(async (db) => {
    await db.insert(organization).values({
      id: orgId,
      name: opts?.name ?? "Second Org",
      slug,
      createdAt: now,
    });
    await db.insert(member).values({
      id: "mem-" + crypto.randomUUID(),
      organizationId: orgId,
      userId,
      role,
      // +1ms so a later "earliest membership" ordering is deterministic vs the personal org.
      createdAt: new Date(now.getTime() + 1),
    });
  });
  return orgId;
}

/** The user's current session token (for active-org switching). When `activeOrgIsNull`
 *  is true, returns the personal-context token (active_organization_id IS NULL). */
export async function sessionTokenFor(userId: string, activeOrgIsNull = true): Promise<string> {
  const rows = await withTestDb((db) =>
    db
      .select({ token: session.token })
      .from(session)
      .where(
        activeOrgIsNull
          ? and(eq(session.userId, userId), isNull(session.activeOrganizationId))
          : eq(session.userId, userId),
      )
      .limit(1),
  );
  if (rows.length === 0) throw new Error("no session token for user");
  return rows[0].token;
}

/** Point the user's session at a given active org (or null for personal fallback). */
export async function setActiveOrg(token: string, organizationId: string | null): Promise<void> {
  await withTestDb((db) =>
    db
      .update(session)
      .set({ activeOrganizationId: organizationId })
      .where(eq(session.token, token)),
  );
}

/** Entitle an org to a repo by seeding a GitHub App installation that covers it. */
export async function entitleRepo(
  organizationId: string,
  createdByUserId: string,
  opts: { owner: string; name: string; selection?: "all" | "selected"; installationId?: number },
): Promise<number> {
  const installationId = opts.installationId ?? Math.floor(900000 + Math.random() * 99999);
  const selection = opts.selection ?? "selected";
  const now = new Date();
  await withTestDb(async (db) => {
    await db.insert(githubInstallation).values({
      id: crypto.randomUUID(),
      organizationId,
      installationId,
      accountLogin: opts.owner,
      accountType: "Organization",
      repositorySelection: selection,
      createdByUserId,
      createdAt: now,
      updatedAt: now,
    });
    if (selection === "selected") {
      await db.insert(installationRepository).values({
        id: crypto.randomUUID(),
        installationId,
        repoOwner: opts.owner,
        repoName: opts.name,
        createdAt: now,
      });
    }
  });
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
  const rows = await withTestDb((db) =>
    db
      .select({ n: count() })
      .from(auditLog)
      .where(
        targetId
          ? and(eq(auditLog.action, action), eq(auditLog.targetId, targetId))
          : eq(auditLog.action, action),
      ),
  );
  return Number(rows[0]?.n ?? 0);
}

/** Poll for an audit row written via fire-and-forget logAsync (up to ~600ms). */
export async function waitForAudit(action: string, targetId: string): Promise<boolean> {
  for (let i = 0; i < 30; i++) {
    if ((await auditCount(action, targetId)) > 0) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return false;
}
