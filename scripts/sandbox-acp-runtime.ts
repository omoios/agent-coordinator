/**
 * Sandbox ACP runtime executable (T3) — runs INSIDE a sandbox. Reads the env the
 * control plane injects, dials the DO over a DURABLE WebSocket, spawns `opencode
 * acp`, and relays ACP frames between them. The DO's `AcpClient` drives opencode
 * through this, surviving WS drops (the durable transport reconnects + replays).
 *
 *   SANDBOX_ID=… SESSION_ID=… SANDBOX_AUTH_TOKEN=… CONTROL_PLANE_URL=ws://… \
 *     npx tsx scripts/sandbox-acp-runtime.ts
 *
 * Real `opencode` is local-only (needs the binary). The relay logic is proven
 * CI-safe in test/node/acp-relay.e2e.test.ts; the full real-WS loop is T2's gate.
 */
import { readSandboxIdentity } from "../src/lib/sandbox/local-bridge/local-runtime";
import { DurableFrameTransport } from "../src/lib/sandbox/local-bridge/frame-transport";
import { acpIsCritical } from "../src/lib/sandbox/local-bridge/acp-criticality";
import { FatalHandshakeError } from "../src/lib/sandbox/local-bridge/local-sandbox-bridge";
import { WsFrameTransport } from "../src/lib/sandbox/local-bridge/ws-frame-transport";
import { spawnNdjsonProcess, startAcpRelay } from "../src/lib/sandbox/local-bridge/acp-relay";

async function main(): Promise<void> {
  const id = readSandboxIdentity();
  const base = id.controlPlaneUrl.replace(/\/$/, "").replace(/^http/, "ws");
  const url = `${base}/api/sessions/${id.sessionId}/ws?type=sandbox`;

  const raw = new WsFrameTransport({
    url,
    headers: { Authorization: `Bearer ${id.authToken}`, "X-Sandbox-ID": id.sandboxId },
  });
  const durable = new DurableFrameTransport(raw, {
    isCritical: acpIsCritical,
    isFatal: (err) => err instanceof FatalHandshakeError,
  });
  await durable.connect(); // throws on fatal handshake → exit

  const agent = spawnNdjsonProcess(
    process.env.OPENCODE_CMD ?? "opencode",
    (process.env.OPENCODE_ARGS ?? "acp").split(" ").filter(Boolean),
    process.cwd(),
  );
  const relay = startAcpRelay(agent, durable);
  console.log(`sandbox-acp-runtime: relaying opencode acp ↔ ${url}`);

  const shutdown = (): void => {
    relay.stop();
    void durable.close().finally(() => process.exit(0));
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((err) => {
  console.error("sandbox-acp-runtime FAILED:", (err as Error)?.message ?? err);
  process.exit(1);
});
