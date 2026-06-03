import { SELF } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { and, count, eq } from "drizzle-orm";
import { auditLog } from "../src/db/pg/app-schema";
import {
  signupPrincipal,
  entitleRepo,
  withTestDb,
} from "./helpers/auth";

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
let userId: string;
// The installation_id column is globally unique; the test DB is shared and
// persistent (pg0 / Neon branch), so a fixed id collides across runs. Let
// entitleRepo allocate a random one and assert against the value it returns.
let installationId: number;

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

/** Count entitlement.denied audit rows for a specific repo slug, scoped to this
 *  test's org so assertions are isolated from parallel test runs. */
async function deniedAuditCount(repoSlug: string): Promise<number> {
  const rows = await withTestDb((db) =>
    db
      .select({ n: count() })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, "entitlement.denied"),
          eq(auditLog.targetId, repoSlug),
          eq(auditLog.organizationId, orgId),
        ),
      ),
  );
  return Number(rows[0]?.n ?? 0);
}

describe("entitlement enforcement at POST /api/sessions (shadow mode)", () => {
  beforeAll(async () => {
    const principal = await signupPrincipal(`enf-${SFX}`);
    cookie = principal.cookie;
    orgId = principal.orgId;
    userId = principal.userId;

    // Entitle this org to acme/widgets via a selected installation. The
    // installation id is allocated by entitleRepo (random, collision-free on
    // the shared DB) and asserted against below.
    installationId = await entitleRepo(orgId, userId, {
      owner: "acme",
      name: "widgets",
      selection: "selected",
    });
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

    // No denial recorded for the entitled repo (scoped to this test's org).
    expect(await deniedAuditCount("acme/widgets")).toBe(0);

    // The per-session DO received installation_id via /init.
    const stateRes = await SELF.fetch(
      `http://localhost/api/sessions/${created.id}/ws?action=state`,
      { headers: { Cookie: cookie } },
    );
    expect(stateRes.status).toBe(200);
    const state = (await stateRes.json()) as { session: { installation_id: number | null } };
    expect(state.session.installation_id).toBe(installationId);
  });
});
