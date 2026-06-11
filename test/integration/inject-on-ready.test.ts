import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { signupPrincipal, authFetch, setRole, type Principal } from "../helpers/auth";

/**
 * WHOLE-SYSTEM: a sandbox that signals `ready` gets its tenant secrets delivered
 * as a dotenv file ON THE FLY over the bridge — the prod (legacy-bridge) twin of
 * the local AcpControlPlane auto-inject-on-create (S5c-2).
 *
 * Drives the REAL chain end to end:
 *   PUT /api/secrets/:key  → tenant_secret (Postgres, per-tenant AES-GCM)
 *     → sandbox WS connects + sends `ready`
 *     → DO processSandboxEvent "ready" → injectSecretsOnReady
 *     → capability-gated resolveEffectiveTenantSecrets (NOT a raw store)
 *     → BridgeSandboxFiles over the bridge file channel → `file_put` command
 *
 * We capture the `file_put` the DO sends back over the sandbox WS and assert the
 * dotenv carries the secret. The fail-closed twin: an actor without
 * secret:use_runtime gets NO file_put.
 */

const SANDBOX_ID = "sb-inject-ready";

async function initWithSandbox(
  p: Principal,
  sessionId: string,
  token: string,
): Promise<DurableObjectStub> {
  const stub = env.SESSION_DO.get(env.SESSION_DO.idFromName(`${p.orgId}:${sessionId}`));
  const init = await stub.fetch("http://localhost/?action=__init", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      organization_id: p.orgId,
      actor_user_id: p.userId,
      repo_owner: "acme",
      repo_name: "web",
      sandbox_auth_token: token,
    }),
  });
  expect(init.status, "__init should succeed").toBe(200);
  return stub;
}

async function connectSandbox(stub: DurableObjectStub, token: string): Promise<WebSocket> {
  const res = await stub.fetch("http://localhost/?type=sandbox", {
    headers: { Upgrade: "websocket", Authorization: `Bearer ${token}`, "X-Sandbox-ID": SANDBOX_ID },
  });
  expect(res.status, "sandbox WS upgrade").toBe(101);
  const ws = res.webSocket!;
  ws.accept();
  return ws;
}

/** Resolve with the first `file_put` command the DO sends, or reject on timeout. */
function nextFilePut(ws: WebSocket, timeoutMs = 5000): Promise<Record<string, unknown>> {
  const { promise, resolve, reject } = Promise.withResolvers<Record<string, unknown>>();
  const timer = setTimeout(() => reject(new Error("no file_put within timeout")), timeoutMs);
  ws.addEventListener("message", (event: MessageEvent) => {
    const msg = JSON.parse(event.data as string) as Record<string, unknown>;
    if (msg.type === "file_put") {
      clearTimeout(timer);
      resolve(msg);
    }
  });
  return promise;
}

/** Resolve `true` when NO `file_put` arrives within the window (fail-closed proof). */
function noFilePutWithin(ws: WebSocket, ms: number): Promise<boolean> {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  let seen = false;
  ws.addEventListener("message", (event: MessageEvent) => {
    const msg = JSON.parse(event.data as string) as Record<string, unknown>;
    if (msg.type === "file_put") seen = true;
  });
  setTimeout(() => resolve(!seen), ms);
  return promise;
}

describe("inject-on-ready — sandbox secrets delivered as dotenv over the bridge", () => {
  it("delivers the tenant's secrets as a .env file_put when the sandbox signals ready", async () => {
    const p = await signupPrincipal("inject-ready");
    await setRole(p.userId, p.orgId, "owner"); // grants secret:use_runtime
    const token = `tok-${crypto.randomUUID()}`;
    const sessionId = crypto.randomUUID();
    const stub = await initWithSandbox(p, sessionId, token);

    const put = await authFetch("PUT", "/api/secrets/GITHUB_TOKEN", p.cookie, { value: "ghp_ready" });
    expect(put.status).toBe(200);

    const sandboxWs = await connectSandbox(stub, token);
    const filePutP = nextFilePut(sandboxWs);

    // Sandbox signals it is up — the DO must inject on the fly.
    sandboxWs.send(JSON.stringify({ type: "ready", sandboxId: SANDBOX_ID, opencodeSessionId: "oc-1" }));

    const filePut = await filePutP;
    expect(filePut.path).toBe(".env");
    expect(String(filePut.content)).toContain('GITHUB_TOKEN="ghp_ready"');

    // Ack so the DO's pending sendFilePut resolves cleanly.
    sandboxWs.send(
      JSON.stringify({ type: "file_put_ack", requestId: filePut.requestId, success: true, path: filePut.path }),
    );
    sandboxWs.close();
  });

  it("FAIL-CLOSED: an actor without secret:use_runtime gets NO file_put on ready", async () => {
    const p = await signupPrincipal("inject-ready-denied");
    await setRole(p.userId, p.orgId, "owner");
    const token = `tok-${crypto.randomUUID()}`;
    const sessionId = crypto.randomUUID();
    const stub = await initWithSandbox(p, sessionId, token);

    // Secret exists (written while owner)…
    const put = await authFetch("PUT", "/api/secrets/GITHUB_TOKEN", p.cookie, { value: "ghp_denied" });
    expect(put.status).toBe(200);
    // …but the actor is downgraded below secret:use_runtime before the run.
    await setRole(p.userId, p.orgId, "member");

    const sandboxWs = await connectSandbox(stub, token);
    const noPut = noFilePutWithin(sandboxWs, 1500);
    sandboxWs.send(JSON.stringify({ type: "ready", sandboxId: SANDBOX_ID, opencodeSessionId: "oc-2" }));

    expect(await noPut, "gate must block delivery").toBe(true);
    sandboxWs.close();
  });
});
