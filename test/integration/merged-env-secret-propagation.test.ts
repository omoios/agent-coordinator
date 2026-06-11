import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { signupPrincipal, authFetch, setRole, type Principal } from "../helpers/auth";

/**
 * WHOLE-SYSTEM: a secret changed on the front-end reaches the sandbox env.
 *
 * Drives the REAL chain that was previously unobservable (the merge feeds Modal,
 * so a test could never see the sandbox's env over the wire):
 *
 *   PUT /api/secrets/:key  → per-tenant AES-GCM → tenant_secret (Postgres)
 *     → DO resolveEffectiveTenantSecrets (capability gate + decrypt)
 *     → DO buildSandboxEnvVars (reserved-key merge, system wins)
 *     → user_env_vars   ← the exact field Modal maps into the sandbox process
 *
 * The DO exposes that merged map via the dev/test-only `__merged_env` action
 * (hard-gated to local by isProductionBlockedDebugAction). It runs the SAME
 * resolve + merge spawnSandbox uses — no Modal, no model-key mint.
 *
 * The signup user owns their personal org; `owner` grants secret:use_runtime +
 * write, which the resolve path requires.
 */

interface MergedEnv {
  user_env_vars: Record<string, string>;
  can_use_runtime: boolean;
}

/** Seed the per-session DO with the real org + actor (drives secret resolution),
 *  then return the merged sandbox env the spawn would inject. */
async function mergedEnvFor(p: Principal, sessionId: string): Promise<MergedEnv> {
  const stub = env.SESSION_DO.get(env.SESSION_DO.idFromName(`${p.orgId}:${sessionId}`));
  const res = await stub.fetch("http://localhost/?action=__merged_env", { method: "POST" });
  expect(res.status, "merged_env should succeed").toBe(200);
  return (await res.json()) as MergedEnv;
}

async function seedSession(p: Principal): Promise<string> {
  const sessionId = crypto.randomUUID();
  const stub = env.SESSION_DO.get(env.SESSION_DO.idFromName(`${p.orgId}:${sessionId}`));
  const init = await stub.fetch("http://localhost/?action=__init", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      organization_id: p.orgId,
      actor_user_id: p.userId,
      repo_owner: "acme",
      repo_name: "web",
    }),
  });
  expect(init.status, "init should succeed").toBe(200);
  return sessionId;
}

describe("merged-env — a key changed on the front-end reaches the sandbox", () => {
  it("propagates the LATEST value (v1 → v2) through the real PUT → DO merge", async () => {
    const p = await signupPrincipal("merged-env");
    await setRole(p.userId, p.orgId, "owner"); // ensure secret:use_runtime + write
    const sessionId = await seedSession(p);

    // Front-end sets a GitHub key.
    const put1 = await authFetch("PUT", "/api/secrets/GITHUB_TOKEN", p.cookie, { value: "ghp_v1" });
    expect(put1.status).toBe(200);

    const m1 = await mergedEnvFor(p, sessionId);
    expect(m1.can_use_runtime).toBe(true);
    expect(m1.user_env_vars.GITHUB_TOKEN).toBe("ghp_v1");

    // Front-end CHANGES it — the new value must reach the sandbox (no staleness).
    const put2 = await authFetch("PUT", "/api/secrets/GITHUB_TOKEN", p.cookie, { value: "ghp_v2" });
    expect(put2.status).toBe(200);

    const m2 = await mergedEnvFor(p, sessionId);
    expect(m2.user_env_vars.GITHUB_TOKEN).toBe("ghp_v2");
  });

  it("stamps RUN_USER_ID (the run owner) into user_env_vars — the prod injection seam", async () => {
    const p = await signupPrincipal("merged-env-owner");
    await setRole(p.userId, p.orgId, "owner");
    const sessionId = await seedSession(p);

    const m = await mergedEnvFor(p, sessionId);
    expect(m.user_env_vars.RUN_USER_ID).toBe(p.userId);
  });

  it("a tenant secret cannot shadow the reserved RUN_USER_ID (system wins)", async () => {
    const p = await signupPrincipal("merged-env-shadow");
    await setRole(p.userId, p.orgId, "owner");
    const sessionId = await seedSession(p);

    // Hostile: try to override the run owner via a tenant secret.
    const put = await authFetch("PUT", "/api/secrets/RUN_USER_ID", p.cookie, { value: "u_evil" });
    expect(put.status).toBe(200);

    const m = await mergedEnvFor(p, sessionId);
    expect(m.user_env_vars.RUN_USER_ID).toBe(p.userId); // not "u_evil"
  });

  it("injects NO tenant secrets when the actor lacks secret:use_runtime", async () => {
    const p = await signupPrincipal("merged-env-denied");
    await setRole(p.userId, p.orgId, "owner");
    const sessionId = await seedSession(p);

    // The secret exists (written while owner)…
    const put = await authFetch("PUT", "/api/secrets/GITHUB_TOKEN", p.cookie, { value: "ghp_secret" });
    expect(put.status).toBe(200);

    // …but the actor is downgraded below secret:use_runtime before the run.
    await setRole(p.userId, p.orgId, "member");

    const m = await mergedEnvFor(p, sessionId);
    expect(m.can_use_runtime).toBe(false);
    expect(m.user_env_vars.GITHUB_TOKEN).toBeUndefined(); // gate blocks an existing secret
    // The run owner still rides (it is system env, not a tenant secret).
    expect(m.user_env_vars.RUN_USER_ID).toBe(p.userId);
  });
});
