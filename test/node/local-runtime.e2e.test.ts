/**
 * Node lane — the local sandbox RUNTIME layer: env → wiring → dial-back, end to
 * end through a real WebSocket against the FakeControlPlane, with a FAKE agent
 * (deterministic, no `opencode` binary → CI-safe). Proves the plumbing the S3
 * executable depends on; the real `opencode` stdio agent is the local-only proof
 * (scripts/local-sandbox-runtime.ts), and the WS agent is a one-line swap.
 *
 * @rule R8 — required env is validated at the boundary; missing → fail-closed
 */
import { afterEach, describe, expect, it } from "vitest";
import { FakeCodingAgent } from "../../src/lib/agent/fake-coding-agent";
import type { AgentEvent } from "../../src/lib/agent/coding-agent";
import { startFakeControlPlane, type FakeControlPlane } from "../../src/lib/sandbox/local-bridge/fake-control-plane";
import { WsBridgeTransport } from "../../src/lib/sandbox/local-bridge/ws-bridge-transport";
import {
  readSandboxIdentity,
  startLocalSandboxRuntime,
  type LocalRuntimeHandle,
} from "../../src/lib/sandbox/local-bridge/local-runtime";

const TOKENS: AgentEvent[] = [{ kind: "token", messageId: "", seq: 1, payload: { text: "hi" } }];

let cp: FakeControlPlane;
let handle: LocalRuntimeHandle | undefined;

afterEach(async () => {
  await handle?.stop("teardown").catch(() => {});
  handle = undefined;
  await cp?.close();
});

describe("local sandbox runtime — env → wiring → dial-back", () => {
  it("readSandboxIdentity fails closed when a required env var is missing", () => {
    expect(() => readSandboxIdentity({ SANDBOX_ID: "x" })).toThrow(/missing required env/);
    expect(() =>
      readSandboxIdentity({ SANDBOX_ID: "x", SESSION_ID: "s", SANDBOX_AUTH_TOKEN: "t" }),
    ).toThrow(/CONTROL_PLANE_URL/);
  });

  it("reads injected env, wires the bridge, dials back, and streams a prompt to terminal", async () => {
    cp = await startFakeControlPlane();
    const sb = cp.provisionSandbox();

    // The control plane injects these env vars at spawn (S5 wires the real DO).
    const identity = readSandboxIdentity({
      SANDBOX_ID: sb.sandboxId,
      SESSION_ID: sb.sessionId,
      SANDBOX_AUTH_TOKEN: sb.sandboxAuthToken,
      CONTROL_PLANE_URL: sb.controlPlaneUrl,
    });

    handle = await startLocalSandboxRuntime({
      identity,
      agent: new FakeCodingAgent(TOKENS),
      transport: new WsBridgeTransport(identity),
      bridgeOptions: { heartbeatMs: 0, reconnect: { baseMs: 10, maxMs: 50, maxAttempts: 5 } },
    });

    await cp.waitForReady(sb.sandboxId);
    cp.send(sb.sandboxId, { type: "prompt", content: "hi", messageId: "m1", model: null });
    await cp.waitForEvent(sb.sandboxId, (e) => e.type === "execution_complete");

    expect(cp.countOf(sb.sandboxId, "token")).toBeGreaterThanOrEqual(1);
    expect(cp.countOf(sb.sandboxId, "execution_complete")).toBe(1);
  });
});
