import { env, SELF } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { getPgDb } from "../src/db/pg/pool";
import { createSecretRepo } from "../src/lib/secret-repo";
import { TestKit, type TestUser } from "./helpers/test-client";

/**
 * Route coverage for PUT /api/secrets/:key/status — the enable/disable entry
 * point that wraps secretRepo.setStatus.
 *
 * Contract pinned here:
 *   - Disabling flips the row's status to `disabled` (surfaced in the list) AND
 *     excludes it from value reads (repo.get returns null) without deleting it.
 *   - Enabling restores both the status and the value read.
 *   - secrets:write is enforced: no credential → 401, a key lacking the scope
 *     → 403.
 *   - Only active/disabled are accepted; a missing row → 404.
 */
const ENCRYPTION_KEY = env.ENCRYPTION_KEY;
const db = getPgDb((env as unknown as { HYPERDRIVE?: { connectionString: string } }).HYPERDRIVE?.connectionString ?? "");
const repo = createSecretRepo(db);

let user: TestUser;

beforeAll(async () => {
  await TestKit.setup();
  user = await TestKit.signup("secret-status");
});

/** Plant an org-level secret via the real write path and return its key. */
async function seedSecret(value: string): Promise<string> {
  const key = `STATUS_KEY_${crypto.randomUUID().slice(0, 8)}`;
  const put = await user.call("PUT", `/api/secrets/${key}`, { value });
  expect(put.status).toBe(200);
  return key;
}

describe("PUT /api/secrets/:key/status — enable/disable", () => {
  it("disables a secret: status flips and the value is excluded from reads", async () => {
    const key = await seedSecret("sk-status-secret");
    const ctx = { userId: user.userId, organizationId: user.orgId };

    // Sanity: active secret resolves to its value.
    expect(await repo.get(ctx, ENCRYPTION_KEY, key)).toBe("sk-status-secret");

    const res = await user.call("PUT", `/api/secrets/${key}/status`, {
      status: "disabled",
    });
    expect(res.status).toBe(200);

    // Surfaced in the list as disabled.
    const list = await user.call<Array<{ key: string; status?: string | null }>>(
      "GET",
      "/api/secrets",
    );
    expect(list.body?.find((s) => s.key === key)?.status).toBe("disabled");

    // Excluded from value reads (the spawn-critical resolver path).
    expect(await repo.get(ctx, ENCRYPTION_KEY, key)).toBeNull();
  });

  it("re-enables a disabled secret: status and value reads are restored", async () => {
    const key = await seedSecret("sk-reenable-secret");
    const ctx = { userId: user.userId, organizationId: user.orgId };

    expect(
      (await user.call("PUT", `/api/secrets/${key}/status`, { status: "disabled" }))
        .status,
    ).toBe(200);
    expect(await repo.get(ctx, ENCRYPTION_KEY, key)).toBeNull();

    const res = await user.call("PUT", `/api/secrets/${key}/status`, {
      status: "active",
    });
    expect(res.status).toBe(200);

    const list = await user.call<Array<{ key: string; status?: string | null }>>(
      "GET",
      "/api/secrets",
    );
    expect(list.body?.find((s) => s.key === key)?.status).toBe("active");
    expect(await repo.get(ctx, ENCRYPTION_KEY, key)).toBe("sk-reenable-secret");
  });

  it("rejects an unknown status with 400", async () => {
    const key = await seedSecret("sk-bad-status");
    const res = await user.call("PUT", `/api/secrets/${key}/status`, {
      status: "revoked",
    });
    expect(res.status).toBe(400);
  });

  it("returns 404 for a non-existent secret", async () => {
    const res = await user.call("PUT", "/api/secrets/NO_SUCH_KEY/status", {
      status: "disabled",
    });
    expect(res.status).toBe(404);
  });

  it("requires authentication (401 without a credential)", async () => {
    const key = await seedSecret("sk-noauth");
    const res = await SELF.fetch(`http://localhost/api/secrets/${key}/status`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "disabled" }),
    });
    expect(res.status).toBe(401);
  });

  it("enforces secrets:write — a key without the scope is 403, with it is 200", async () => {
    const key = await seedSecret("sk-scope");

    const readOnly = await user.asKey(["secrets:read"]);
    const denied = await readOnly.call("PUT", `/api/secrets/${key}/status`, {
      status: "disabled",
    });
    expect(denied.status).toBe(403);

    const writer = await user.asKey(["secrets:read", "secrets:write"]);
    const allowed = await writer.call("PUT", `/api/secrets/${key}/status`, {
      status: "disabled",
    });
    expect(allowed.status).toBe(200);
  });
});
