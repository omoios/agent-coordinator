/**
 * DO-internal contract pins for the sandbox bridge handshake + FSM watchdog.
 *
 * Pins two DoD gaps directly against the real SessionDO (env.SESSION_DO stub,
 * driven over its HTTP surface with the `__`-prefixed test actions that
 * vitest.config.ts unlocks via ALLOW_LOCAL_ORIGIN=1):
 *
 *   GAP #4  — auth_token_hash is stored as sha256(token) and is never readable
 *             back through any state-dump surface (the bridge presents the raw
 *             token once; the DO only ever persists/compares its hash).
 *
 *   GAP #16 — sandbox FSM: a fresh DO reports `pending`; `__init` lands it in
 *             `ready`; the alarm watchdog only flips a sandbox to `failed` when
 *             it is in `connecting` past CONNECTING_TIMEOUT_MS (30s), and leaves
 *             a non-`connecting` sandbox alone (guard verification).
 *
 * Harness mirror: test/session-do.test.ts, test/session-do-queue-watchdog.test.ts,
 * and test/bridge-do-integration.test.ts. Only assertions this harness already
 * supports are made; anything needing a new `__` action is it.skip + reported.
 */

import { env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";

// --- sha256(hex) computed exactly as src/do/session-do.ts:sha256() does, so the
// test recomputes the expected hash independently of the DO's response. ---
async function sha256Hex(input: string): Promise<string> {
  const encoder = new TextEncoder();
  const hashBuffer = await crypto.subtle.digest("SHA-256", encoder.encode(input));
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// Distinct namespace per test so DO state (sandbox_state row) does not bleed
// across cases — each idFromName(...) is an independent DO instance.
function stubFor(name: string): DurableObjectStub {
  return env.SESSION_DO.get(env.SESSION_DO.idFromName(name));
}

type InitResponse = {
  success: boolean;
  auth_token_hash: string;
  raw_token: string;
  session_id: string;
};

type StateResponse = {
  sandbox: {
    status: string;
    last_heartbeat: number;
    last_activity: number;
    modal_sandbox_id: string | null;
    // auth_token_hash must NOT appear here (redacted by getSandboxStateJson)
    auth_token_hash?: string;
  };
  session: unknown;
};

async function initDo(
  stub: DurableObjectStub,
  token: string,
): Promise<InitResponse> {
  const res = await stub.fetch("http://localhost/?action=__init", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      repo_owner: "test",
      repo_name: "test",
      sandbox_auth_token: token,
    }),
  });
  expect(res.status).toBe(200);
  const body: InitResponse = await res.json();
  return body;
}

async function readState(stub: DurableObjectStub): Promise<StateResponse> {
  const res = await stub.fetch("http://localhost/?action=state");
  expect(res.status).toBe(200);
  const body: StateResponse = await res.json();
  return body;
}

describe("GAP #4 — bridge auth token is stored as sha256 and never readable back", () => {
  const NAMESPACE = "do-auth-fsm-gap4";
  const TOKEN = "bridge-secret-token-abc-123";

  beforeAll(async () => {
    await initDo(stubFor(NAMESPACE), TOKEN);
  });

  it("persists auth_token_hash === sha256(rawToken), not the raw token", async () => {
    const stub = stubFor(NAMESPACE);
    // Re-run __init to read back the hash it computed for the known token.
    const init = await initDo(stub, TOKEN);
    const expectedHash = await sha256Hex(TOKEN);

    expect(init.auth_token_hash).toBe(expectedHash);
    // Hash must not equal the plaintext token.
    expect(init.auth_token_hash).not.toBe(TOKEN);
    // sha256 hex digest is 64 lowercase hex chars.
    expect(init.auth_token_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("redacts auth_token_hash from the ?action=state dump", async () => {
    const stub = stubFor(NAMESPACE);
    await initDo(stub, TOKEN);
    const state = await readState(stub);

    // getSandboxStateJson strips auth_token_hash via destructuring — the
    // session owner must not be able to read the bridge credential's hash.
    expect(state.sandbox).toBeDefined();
    expect("auth_token_hash" in state.sandbox).toBe(false);
    expect(state.sandbox.auth_token_hash).toBeUndefined();
  });

  it("never returns the raw token through ?action=state", async () => {
    const stub = stubFor(NAMESPACE);
    await initDo(stub, TOKEN);
    const state = await readState(stub);

    // No field of the public sandbox state may contain the plaintext token.
    const serialized = JSON.stringify(state.sandbox);
    expect(serialized).not.toContain(TOKEN);
  });

  it("rejects a sandbox WS handshake whose token does not hash to the stored hash", async () => {
    const stub = stubFor(NAMESPACE);
    await initDo(stub, TOKEN);

    // The bridge presents the bare token; the DO hashes it and compares to the
    // stored auth_token_hash. A wrong token must not authenticate.
    const res = await stub.fetch("http://localhost/?type=sandbox", {
      headers: {
        Upgrade: "websocket",
        Authorization: "Bearer not-the-real-token",
        "X-Sandbox-ID": "gap4-sandbox",
      },
    });
    expect(res.status).toBe(401);
  });

  it("accepts a sandbox WS handshake whose token hashes to the stored hash", async () => {
    const stub = stubFor(NAMESPACE);
    await initDo(stub, TOKEN);

    const res = await stub.fetch("http://localhost/?type=sandbox", {
      headers: {
        Upgrade: "websocket",
        Authorization: `Bearer ${TOKEN}`,
        "X-Sandbox-ID": "gap4-sandbox",
      },
    });
    expect(res.status).toBe(101);
    expect(res.webSocket).toBeDefined();
    res.webSocket?.accept();
    res.webSocket?.close();
  });
});

describe("GAP #16 — sandbox FSM + connecting→failed watchdog", () => {
  it("a fresh DO reports sandbox status 'pending'", async () => {
    // No __init: getSandboxState seeds/returns the default 'pending' row.
    const stub = stubFor("do-auth-fsm-fresh");
    const state = await readState(stub);
    expect(state.sandbox.status).toBe("pending");
  });

  it("__init lands the sandbox in 'ready'", async () => {
    const stub = stubFor("do-auth-fsm-ready");
    await initDo(stub, "ready-token");
    const state = await readState(stub);
    // handleInit sets status='ready' alongside auth_token_hash.
    expect(state.sandbox.status).toBe("ready");
  });

  it("alarm does NOT flip a non-'connecting' sandbox to 'failed' (guard verification)", async () => {
    const stub = stubFor("do-auth-fsm-guard");
    await initDo(stub, "guard-token"); // status='ready', not 'connecting'

    await stub.fetch("http://localhost/?action=__trigger_alarm", {
      method: "POST",
    });

    const state = await readState(stub);
    // The connecting-timeout branch is guarded by `status === 'connecting'`,
    // so a 'ready' sandbox must survive the alarm untouched.
    expect(state.sandbox.status).not.toBe("failed");
    expect(state.sandbox.status).toBe("ready");
  });

  // The connecting→failed transition (CONNECTING_TIMEOUT_MS = 30s): the sandbox
  // is forced into status='connecting' with a stale last_activity via the
  // __set_sandbox_state action, then the alarm is fired.
  it("transitions connecting→failed after CONNECTING_TIMEOUT_MS", async () => {
    const stub = stubFor("do-auth-fsm-connecting");
    await initDo(stub, "connecting-token"); // status='ready'

    // Force status='connecting' with last_activity 60s in the past (> 30s timeout).
    const set = await stub.fetch("http://localhost/?action=__set_sandbox_state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "connecting", last_activity: Date.now() - 60_000 }),
    });
    expect(set.status).toBe(200);

    await stub.fetch("http://localhost/?action=__trigger_alarm", { method: "POST" });

    const state = await readState(stub);
    // alarm() branch 2: status==='connecting' && now-last_activity > CONNECTING_TIMEOUT_MS
    // → updateSandboxStatus('failed').
    expect(state.sandbox.status).toBe("failed");
  });
});
