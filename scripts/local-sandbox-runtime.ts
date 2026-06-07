/**
 * Local sandbox runtime executable — runs INSIDE a local-process sandbox (spawned
 * by LocalProcessProvider in S4). Reads the env the control plane injects, hosts
 * the REAL coding agent, and dials the control plane over the bridge.
 *
 *   SANDBOX_ID=… SESSION_ID=… SANDBOX_AUTH_TOKEN=… CONTROL_PLANE_URL=ws://… \
 *     npx tsx scripts/local-sandbox-runtime.ts
 *
 * Agent = opencode over stdio TODAY (needs the `opencode` binary, so this is the
 * local-only / not-CI proof — CI proves the wiring with a fake agent in
 * test/node/local-runtime.e2e.test.ts).
 *
 * ── ONE-LINE SWAP when the ACP-over-WebSocket agent lands ──
 *   const agent = openCodeAcpAgent({ cwd: process.cwd() });
 *   // → const agent = openCodeWsAgent({ url: process.env.OPENCODE_ACP_URL! });
 * (see docs/handoff/acp-ws-agent-integration.md)
 */
import { openCodeAcpAgent } from "../src/lib/agent/opencode-acp-agent";
import { WsBridgeTransport } from "../src/lib/sandbox/local-bridge/ws-bridge-transport";
import { readSandboxIdentity, startLocalSandboxRuntime } from "../src/lib/sandbox/local-bridge/local-runtime";

async function main(): Promise<void> {
  const identity = readSandboxIdentity();
  const agent = openCodeAcpAgent({ cwd: process.cwd() }); // ← swap to openCodeWsAgent when ready
  const transport = new WsBridgeTransport(identity);

  const handle = await startLocalSandboxRuntime({ identity, agent, transport });
  console.log(`local-sandbox-runtime: connected as ${identity.sandboxId} → ${identity.controlPlaneUrl}`);

  const shutdown = (signal: string): void => {
    void handle.stop(signal).finally(() => process.exit(0));
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((err) => {
  console.error("local-sandbox-runtime FAILED:", (err as Error)?.message ?? err);
  process.exit(1);
});
