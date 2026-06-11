/**
 * ACP sandbox runtime executable — runs INSIDE a local-process sandbox (spawned
 * by LocalProcessProvider). Reads the env the control plane injects, hosts the
 * REAL coding agent behind an ACP router, and dials the control plane over a
 * WsFrameTransport wrapped in a DurableFrameTransport.
 *
 *   SANDBOX_ID=… SESSION_ID=… SANDBOX_AUTH_TOKEN=… CONTROL_PLANE_URL=ws://… \
 *     npx tsx scripts/local-acp-sandbox-runtime.ts
 *
 * Agent defaults to `omp acp` (the primary), selected via the registry. Swap with
 * env: ACP_AGENT=<name|"bin args"> and ACP_MODEL=<model-id>. The ACP router +
 * transport are agent-agnostic, so any ACP CodingAgent drops in unchanged.
 */

import {
  DEFAULT_ACP_AGENT,
  buildAcpAgent,
  resolveAcpAgent,
} from "../src/lib/agent/acp-registry";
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
  const selector = process.env.ACP_AGENT ?? DEFAULT_ACP_AGENT;
  const agent = buildAcpAgent(resolveAcpAgent(selector), {
    cwd: process.cwd(),
    model: process.env.ACP_MODEL, // undefined → registry default (omp → zai/glm-5-turbo)
    userId: process.env.RUN_USER_ID, // run owner, stamped on prompt _meta; injected at spawn
  });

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
