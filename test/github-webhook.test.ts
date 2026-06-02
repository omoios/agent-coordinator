import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { SCHEMA_SQL } from "./schema-sql";

// Matches vitest.config.ts bindings.
const WEBHOOK_SECRET = "test-webhook-secret";
const APP_ID = "3542682";
const SFX = "wh-" + crypto.randomUUID().slice(0, 8);
const ORG = `org-${SFX}`;
const USER = `user-${SFX}`;
const INSTALL = 90_000 + Math.floor(Number(`0x${crypto.randomUUID().slice(0, 4)}`) % 9000);
const now = 1_700_000_000_000;

async function applySchema() {
  for (const stmt of SCHEMA_SQL.split(";").map((s) => s.trim()).filter(Boolean)) {
    await env.DB.prepare(`${stmt};`).run();
  }
}

async function sign(body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(WEBHOOK_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `sha256=${hex}`;
}

async function post(body: object, event: string, opts: { sig?: string; targetId?: string } = {}) {
  const raw = JSON.stringify(body);
  return SELF.fetch("http://localhost/api/webhooks/github", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-GitHub-Event": event,
      "X-GitHub-Delivery": crypto.randomUUID(),
      "X-GitHub-Hook-Installation-Target-ID": opts.targetId ?? APP_ID,
      "X-Hub-Signature-256": opts.sig ?? (await sign(raw)),
    },
    body: raw,
  });
}

async function repoCount(): Promise<number> {
  const r = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM installation_repository WHERE installation_id = ?",
  )
    .bind(INSTALL)
    .first<{ n: number }>();
  return Number(r?.n ?? 0);
}

describe("POST /api/webhooks/github", () => {
  beforeAll(async () => {
    await applySchema();
    await env.DB.prepare(
      "INSERT OR IGNORE INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)",
    )
      .bind(USER, "WH Tester", `${USER}@example.com`, now, now)
      .run();
    await env.DB.prepare(
      "INSERT OR IGNORE INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)",
    )
      .bind(ORG, "WH Org", ORG, now)
      .run();
    // A bound installation (Setup would normally create this).
    await env.DB.prepare(
      "INSERT INTO github_installation (id, organization_id, installation_id, account_login, account_type, repository_selection, created_by_user_id, created_at, updated_at) VALUES (?, ?, ?, 'acme', 'Organization', 'selected', ?, ?, ?)",
    )
      .bind(crypto.randomUUID(), ORG, INSTALL, USER, now, now)
      .run();
  });

  it("rejects a tampered signature with 401 and does not mutate", async () => {
    const before = await repoCount();
    const res = await post(
      { action: "added", installation: { id: INSTALL }, repositories_added: [{ id: 1, full_name: "acme/evil" }] },
      "installation_repositories",
      { sig: "sha256=deadbeef" },
    );
    expect(res.status).toBe(401);
    expect(await repoCount()).toBe(before);
  });

  it("rejects no auth header at all (route is not behind requireAuth but needs the HMAC)", async () => {
    const raw = JSON.stringify({ action: "added", installation: { id: INSTALL } });
    const res = await SELF.fetch("http://localhost/api/webhooks/github", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-GitHub-Event": "installation_repositories" },
      body: raw,
    });
    expect(res.status).toBe(401);
  });

  it("rejects a delivery targeting a different app id", async () => {
    const res = await post(
      { action: "added", installation: { id: INSTALL }, repositories_added: [{ id: 2, full_name: "acme/x" }] },
      "installation_repositories",
      { targetId: "999999" },
    );
    expect(res.status).toBe(401);
  });

  it("adds repositories on installation_repositories/added", async () => {
    const res = await post(
      {
        action: "added",
        installation: { id: INSTALL },
        repositories_added: [
          { id: 11, full_name: "acme/widgets" },
          { id: 12, full_name: "acme/gadgets" },
        ],
      },
      "installation_repositories",
    );
    expect(res.status).toBe(200);
    const row = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM installation_repository WHERE installation_id = ? AND repo_name IN ('widgets','gadgets')",
    )
      .bind(INSTALL)
      .first<{ n: number }>();
    expect(Number(row?.n)).toBe(2);
  });

  it("is idempotent on duplicate added delivery", async () => {
    const body = {
      action: "added",
      installation: { id: INSTALL },
      repositories_added: [{ id: 11, full_name: "acme/widgets" }],
    };
    await post(body, "installation_repositories");
    const after = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM installation_repository WHERE installation_id = ? AND repo_name = 'widgets'",
    )
      .bind(INSTALL)
      .first<{ n: number }>();
    expect(Number(after?.n)).toBe(1);
  });

  it("removes repositories on installation_repositories/removed", async () => {
    const res = await post(
      {
        action: "removed",
        installation: { id: INSTALL },
        repositories_removed: [{ id: 12, full_name: "acme/gadgets" }],
      },
      "installation_repositories",
    );
    expect(res.status).toBe(200);
    const row = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM installation_repository WHERE installation_id = ? AND repo_name = 'gadgets'",
    )
      .bind(INSTALL)
      .first<{ n: number }>();
    expect(Number(row?.n)).toBe(0);
  });

  it("suspend sets suspended_at; unsuspend clears it", async () => {
    await post({ action: "suspend", installation: { id: INSTALL } }, "installation");
    let row = await env.DB.prepare(
      "SELECT suspended_at FROM github_installation WHERE installation_id = ?",
    )
      .bind(INSTALL)
      .first<{ suspended_at: number | null }>();
    expect(row?.suspended_at).not.toBeNull();

    await post({ action: "unsuspend", installation: { id: INSTALL } }, "installation");
    row = await env.DB.prepare(
      "SELECT suspended_at FROM github_installation WHERE installation_id = ?",
    )
      .bind(INSTALL)
      .first<{ suspended_at: number | null }>();
    expect(row?.suspended_at).toBeNull();
  });

  it("installation/deleted removes the binding and cascades repos", async () => {
    const res = await post({ action: "deleted", installation: { id: INSTALL } }, "installation");
    expect(res.status).toBe(200);
    const inst = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM github_installation WHERE installation_id = ?",
    )
      .bind(INSTALL)
      .first<{ n: number }>();
    expect(Number(inst?.n)).toBe(0);
    expect(await repoCount()).toBe(0);
  });
});
