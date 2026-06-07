/**
 * AcpControlPlane — control plane ↔ sandbox over a REAL WebSocket, pure ACP, end
 * to end. The sandbox dials the CP (the connection direction is sandbox→CP, same
 * as prod), the CP wraps the accepted socket in CfWsFrameTransport and drives it
 * with createAcpDoSandboxRuntime — the SAME code path the SessionDO uses in prod.
 *
 * Agent is a FakeCodingAgent (CI-safe, no opencode binary). The real-opencode
 * proof is the opt-in scripts/local-acp-process-e2e.ts.
 */

import { afterEach, describe, expect, it } from "vitest";
import { AcpControlPlane } from "../../src/lib/sandbox/local-bridge/acp-control-plane";
import { WsFrameTransport } from "../../src/lib/sandbox/local-bridge/ws-frame-transport";
import { DurableFrameTransport } from "../../src/lib/sandbox/local-bridge/frame-transport";
import { acpIsCritical } from "../../src/lib/sandbox/local-bridge/acp-criticality";
import {
  startAcpSandbox,
  type AcpSandboxRuntimeHandle,
} from "../../src/lib/sandbox/local-bridge/acp-sandbox-runtime";
import { FakeCodingAgent } from "../../src/lib/agent/fake-coding-agent";
import type { AgentEvent } from "../../src/lib/agent/coding-agent";
import type { AcpProvisionedSandbox } from "../../src/lib/sandbox/local-bridge/acp-control-plane";

const TOKENS: AgentEvent[] = [
  { kind: "token", messageId: "", seq: 1, payload: { text: "Hello " } },
  { kind: "token", messageId: "", seq: 2, payload: { text: "from sandbox" } },
];

let cp: AcpControlPlane | undefined;
let sandbox: AcpSandboxRuntimeHandle | undefined;

afterEach(async () => {
  await sandbox?.stop("teardown").catch(() => {});
  sandbox = undefined;
  await cp?.close().catch(() => {});
  cp = undefined;
});

/** Dial the CP from the sandbox side over a real WS (durable transport). */
function dialSandbox(
  prov: AcpProvisionedSandbox,
  script?: AgentEvent[],
): Promise<AcpSandboxRuntimeHandle> {
  const url = `${prov.controlPlaneUrl}/api/sessions/${prov.sessionId}/ws?type=sandbox`;
  const rawWs = new WsFrameTransport({
    url,
    headers: {
      Authorization: `Bearer ${prov.sandboxAuthToken}`,
      "X-Sandbox-ID": prov.sandboxId,
    },
  });
  const transport = new DurableFrameTransport(rawWs, {
    isCritical: acpIsCritical,
    reconnect: { baseMs: 20, maxMs: 100 },
  });
  return startAcpSandbox({
    identity: {
      sandboxId: prov.sandboxId,
      sessionId: prov.sessionId,
      authToken: prov.sandboxAuthToken,
      controlPlaneUrl: prov.controlPlaneUrl,
    },
    agent: new FakeCodingAgent(script ?? TOKENS),
    transport,
  });
}

function delay(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

async function waitForReconnect(plane: AcpControlPlane, sandboxId: string, ms = 5_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (plane.connectCount(sandboxId) < 2) {
    if (Date.now() > deadline) throw new Error("sandbox did not reconnect");
    await delay(20);
  }
}

describe("AcpControlPlane — control plane drives a sandbox over pure ACP", () => {
  it("prompt completes: sandbox dials in, CP runs initialize→newSession→prompt, tokens stream back", async () => {
    cp = await AcpControlPlane.start();
    const prov = cp.provisionSandbox();
    sandbox = await dialSandbox(prov);

    const runtime = await cp.runtimeFor(prov.sandboxId);
    const { stopReason } = await runtime.prompt("m1", "say hi");

    expect(stopReason).toBe("end_turn");
    expect(cp.replyText(prov.sandboxId)).toContain("Hello");
    expect(cp.replyText(prov.sandboxId)).toContain("from sandbox");
  });

  it("survives a CP-side socket drop — sandbox re-dials, second prompt completes", async () => {
    cp = await AcpControlPlane.start();
    const prov = cp.provisionSandbox();
    sandbox = await dialSandbox(prov);

    const runtime = await cp.runtimeFor(prov.sandboxId);
    const first = await runtime.prompt("m1", "one");
    expect(first.stopReason).toBe("end_turn");

    // Abnormally terminate the socket → the sandbox's durable transport re-dials.
    cp.dropConnection(prov.sandboxId);
    await waitForReconnect(cp, prov.sandboxId);

    const second = await runtime.prompt("m2", "two");
    expect(second.stopReason).toBe("end_turn");
  });
});
