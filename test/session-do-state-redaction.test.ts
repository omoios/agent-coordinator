import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";

/**
 * Regression for AUTH-2: GET/POST /ws?action=state must NOT expose the sandbox
 * bridge-handshake credential (`auth_token_hash`) to the session owner. The
 * hash is set by __init (with a sandbox_auth_token) and stored in sandbox_state;
 * getSandboxStateJson must omit it from the response while keeping the rest of
 * the state intact.
 */
function getStub(): DurableObjectStub {
  return env.SESSION_DO.get(env.SESSION_DO.idFromName("session-do-state-redaction"));
}

describe("action=state payload redaction", () => {
  it("omits auth_token_hash but keeps the rest of the sandbox state", async () => {
    const stub = getStub();

    // __init with a sandbox_auth_token causes the DO to store auth_token_hash.
    await stub.fetch("http://localhost/?action=__init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repo_owner: "test",
        repo_name: "test",
        sandbox_auth_token: "super-secret-bridge-token",
      }),
    });

    const stateRes = await stub.fetch("http://localhost/?action=state");
    const state = (await stateRes.json()) as {
      sandbox: Record<string, unknown>;
      session: unknown;
    };

    // The credential field must be gone entirely (not just null).
    expect("auth_token_hash" in state.sandbox).toBe(false);
    // The rest of the state is still present and usable.
    expect(state.sandbox.status).toBeDefined();
    expect(state.session).toBeDefined();

    // And the raw token must never appear anywhere in the serialized payload.
    const raw = JSON.stringify(state);
    expect(raw).not.toContain("super-secret-bridge-token");
  });
});
