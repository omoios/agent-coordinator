import { SELF } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { and, count, eq, inArray } from "drizzle-orm";
import { withTestDb, resetSchema } from "./helpers/auth";
import { githubInstallation, installationRepository } from "../src/db/pg/app-schema";

// Matches vitest.config.ts bindings.
const WEBHOOK_SECRET = "test-webhook-secret";
const APP_ID = "3542682";
const SFX = "wh-" + crypto.randomUUID().slice(0, 8);
const ORG = `org-${SFX}`;
const USER = `user-${SFX}`;
const INSTALL = 90_000 + Math.floor(Number(`0x${crypto.randomUUID().slice(0, 4)}`) % 9000);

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
  const rows = await withTestDb((db) =>
    db
      .select({ n: count() })
      .from(installationRepository)
      .where(eq(installationRepository.installationId, INSTALL)),
  );
  return Number(rows[0]?.n ?? 0);
}

describe("POST /api/webhooks/github", () => {
  beforeAll(async () => {
    await resetSchema();
    const now = new Date();
    // A bound installation (Setup would normally create this).
    await withTestDb((db) =>
      db.insert(githubInstallation).values({
        id: crypto.randomUUID(),
        organizationId: ORG,
        installationId: INSTALL,
        accountLogin: "acme",
        accountType: "Organization",
        repositorySelection: "selected",
        createdByUserId: USER,
        createdAt: now,
        updatedAt: now,
      }),
    );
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
    const rows = await withTestDb((db) =>
      db
        .select({ n: count() })
        .from(installationRepository)
        .where(
          and(
            eq(installationRepository.installationId, INSTALL),
            inArray(installationRepository.repoName, ["widgets", "gadgets"]),
          ),
        ),
    );
    expect(Number(rows[0]?.n)).toBe(2);
  });

  it("is idempotent on duplicate added delivery", async () => {
    const body = {
      action: "added",
      installation: { id: INSTALL },
      repositories_added: [{ id: 11, full_name: "acme/widgets" }],
    };
    await post(body, "installation_repositories");
    const after = await withTestDb((db) =>
      db
        .select({ n: count() })
        .from(installationRepository)
        .where(
          and(
            eq(installationRepository.installationId, INSTALL),
            eq(installationRepository.repoName, "widgets"),
          ),
        ),
    );
    expect(Number(after[0]?.n)).toBe(1);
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
    const rows = await withTestDb((db) =>
      db
        .select({ n: count() })
        .from(installationRepository)
        .where(
          and(
            eq(installationRepository.installationId, INSTALL),
            eq(installationRepository.repoName, "gadgets"),
          ),
        ),
    );
    expect(Number(rows[0]?.n)).toBe(0);
  });

  it("suspend sets suspended_at; unsuspend clears it", async () => {
    await post({ action: "suspend", installation: { id: INSTALL } }, "installation");
    let rows = await withTestDb((db) =>
      db
        .select({ suspendedAt: githubInstallation.suspendedAt })
        .from(githubInstallation)
        .where(eq(githubInstallation.installationId, INSTALL))
        .limit(1),
    );
    expect(rows[0]?.suspendedAt).not.toBeNull();

    await post({ action: "unsuspend", installation: { id: INSTALL } }, "installation");
    rows = await withTestDb((db) =>
      db
        .select({ suspendedAt: githubInstallation.suspendedAt })
        .from(githubInstallation)
        .where(eq(githubInstallation.installationId, INSTALL))
        .limit(1),
    );
    expect(rows[0]?.suspendedAt).toBeNull();
  });

  it("installation/deleted removes the binding and cascades repos", async () => {
    const res = await post({ action: "deleted", installation: { id: INSTALL } }, "installation");
    expect(res.status).toBe(200);
    const inst = await withTestDb((db) =>
      db
        .select({ n: count() })
        .from(githubInstallation)
        .where(eq(githubInstallation.installationId, INSTALL)),
    );
    expect(Number(inst[0]?.n)).toBe(0);
    expect(await repoCount()).toBe(0);
  });
});
