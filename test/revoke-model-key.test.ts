/**
 * Credential-teardown coverage: revokeModelKey() must clear the run-scoped
 * LiteLLM virtual key from sandbox_state when a session is torn down (POST
 * /flush), so a key never lingers in the DO after the run is gone.
 *
 * Talks directly to a SessionDO stub (like do-bridge-events.test.ts). The
 * __litellm_key debug action (local-only) seeds + reads the raw column — there
 * is deliberately no client-facing surface that exposes the secret. The gateway
 * itself is unconfigured in the test pool, so revokeKey() no-ops (returns false
 * without a network call) but the column is NULLed regardless, which is the
 * security-relevant behaviour.
 */
import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";

function stubFor(name: string): DurableObjectStub {
  return env.SESSION_DO.get(env.SESSION_DO.idFromName(name));
}

async function init(stub: DurableObjectStub): Promise<void> {
  await stub.fetch("http://localhost/?action=__init", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ repo_owner: "acme", repo_name: "x", sandbox_auth_token: "t" }),
  });
}

async function litellmKey(
  stub: DurableObjectStub,
  body: { key?: string },
): Promise<string | null> {
  const res = await stub.fetch("http://localhost/?action=__litellm_key", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return ((await res.json()) as { litellm_virtual_key: string | null }).litellm_virtual_key;
}

describe("revokeModelKey teardown", () => {
  it("clears the run-scoped LiteLLM virtual key from sandbox_state on /flush", async () => {
    const stub = stubFor("revoke-key-happy");
    await init(stub);

    const seeded = await litellmKey(stub, { key: "sk-run-abc123" });
    expect(seeded).toBe("sk-run-abc123");

    const flush = await stub.fetch("http://localhost/flush", { method: "POST" });
    expect(flush.status).toBe(200);
    expect(((await flush.json()) as { flushed?: boolean }).flushed).toBe(true);

    // The key must be gone — no lingering credential after teardown.
    expect(await litellmKey(stub, {})).toBeNull();
  });

  it("is a no-op when no key was minted (early return, flush still succeeds)", async () => {
    const stub = stubFor("revoke-key-none");
    await init(stub);

    const flush = await stub.fetch("http://localhost/flush", { method: "POST" });
    expect(flush.status).toBe(200);
    expect(await litellmKey(stub, {})).toBeNull();
  });
});
