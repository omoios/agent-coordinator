/**
 * ACP sandbox runtime executable — runs INSIDE a local-process sandbox (spawned
 * by LocalProcessProvider). Reads the env the control plane injects, hosts the
 * REAL coding agent behind an ACP router, and dials the control plane over a
 * WsFrameTransport wrapped in a DurableFrameTransport.
 *
 *   SANDBOX_ID=… SESSION_ID=… SANDBOX_AUTH_TOKEN=… CONTROL_PLANE_URL=ws://… \
 *     npx tsx scripts/local-acp-sandbox-runtime.ts
 *
 * Agent = opencode over ACP (stdio) — the real agent, local-only proof.
 * The ACP router replaces the bridge-protocol LocalSandboxBridge entirely.
 *
 * Swap the agent (any CodingAgent) without touching the transport or router:
 *   openCodeAcpAgent  →  real opencode over stdio ACP
 *   EchoCodingAgent   →  echo for controller-mode dev
 *   FakeCodingAgent   →  scripted for tests
 *   OpenCodeAgent     →  HTTP/SSE to opencode serve
 */

import { openCodeAcpAgent } from "../src/lib/agent/opencode-acp-agent";
import { WsFrameTransport } from "../src/lib/sandbox/local-bridge/ws-frame-transport";
import { DurableFrameTransport } from "../src/lib/sandbox/local-bridge/frame-transport";
import { acpIsCritical } from "../src/lib/sandbox/local-bridge/acp-criticality";
import {
  readSandboxIdentity,
} from "../src/lib/sandbox/local-bridge/local-runtime";
import {
  startAcpSandbox,
} from "../src/lib/sandbox/local-bridge/acp-sandbox-runtime";

async function main(): Promise<void> {
  const identity = readSandboxIdentity();
  const agent = openCodeAcpAgent({ cwd: process.cwd() });

  // Dial the control plane sandbox endpoint over WS, wrapped for durability.
  const url = `${identity.controlPlaneUrl}/api/sessions/${identity.sessionId}/ws?type=sandbox`;
  const rawWs = new WsFrameTransport({
    url,
    headers: {
      Authorization: `Bearer ${identity.authToken}`,
      "X-Sandbox-ID": identity.sandboxId,
    },
  });
  const transport = new DurableFrameTransport(rawWs, {
    isCritical: acpIsCritical,
  });

  // startAcpSandbox calls agent.startSession + transport.connect.
  const handle = await startAcpSandbox({ identity, agent, transport });
  console.log(
    `acp-sandbox: connected as ${identity.sandboxId} → ${identity.controlPlaneUrl}`,
  );

  const shutdown = (signal: string): void => {
    void handle.stop(signal).finally(() => process.exit(0));
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((err) => {
  console.error("acp-sandbox FAILED:", (err as Error)?.message ?? err);
  process.exit(1);
});
