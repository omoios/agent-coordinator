/**
 * LOCAL-PROCESS ACP SANDBOX — the full local stack over PURE ACP, real agent.
 *
 *   npx tsx scripts/local-acp-process-e2e.ts
 *   ACP_AGENT=opencode ACP_MODEL=… npx tsx scripts/local-acp-process-e2e.ts
 *
 * Proves end-to-end, zero cloud:
 *   AcpControlPlane (node WS server, the DO's local twin)
 *     ⇄ real WS ⇄
 *   LocalProcessProvider → spawns scripts/local-acp-sandbox-runtime.ts
 *     → real ACP agent (omp by default; ACP_AGENT/ACP_MODEL override) behind
 *       AcpRouter over a DurableFrameTransport
 *
 * The control plane runs initialize → authenticate → newSession → set model →
 * prompt over ACP; the real model's tokens stream back as broadcast events. Then
 * a mid-run socket drop is absorbed (the sandbox re-dials, the CP rebinds) and a
 * second prompt completes.
 *
 * This is the ACP analogue of local-process-sandbox-e2e.ts (bridge protocol).
 * Opt-in (needs the agent binary on PATH); not part of `npm test`.
 */
import { fileURLToPath } from "node:url";
import { AcpControlPlane } from "../src/lib/sandbox/local-bridge/acp-control-plane";
import { LocalProcessProvider } from "../src/lib/sandbox/local-process-provider";
import { parseRunContract } from "../src/contracts/agent-run-contract";

const ACP_RUNTIME_SCRIPT = fileURLToPath(
  new URL("./local-acp-sandbox-runtime.ts", import.meta.url).href,
);

const stage = (n: string, detail: string) => console.log(`  ▸ ${n.padEnd(18)} ${detail}`);
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERT FAILED — ${msg}`);
}

function makeContract(runId: string) {
  return parseRunContract({
    tenantId: "tenant-local",
    workspaceId: "acme/web",
    runId,
    repo: { id: "acme/web", fullName: "acme/web", baseBranch: "main", workingBranch: `agent/${runId}` },
    environment: { id: "env-local", name: "local", profileId: "prof-1" },
    model: { gateway: "litellm", baseUrl: "https://gateway.local", defaultRoute: "openai/gpt-4o", allowedRoutes: ["openai/gpt-4o"] },
    policy: { maxRuntimeSeconds: 3600, maxSpendCents: null },
    observability: { traceId: `trace-${runId}` },
    principal: { userId: "u_local" },
  });
}

function delay(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

async function main() {
  const agentName = process.env.ACP_AGENT ?? "omp";
  const modelName = process.env.ACP_MODEL ?? "(registry default)";
  console.log(`== LOCAL-PROCESS ACP SANDBOX — pure ACP, real agent: ${agentName} / model ${modelName} ==\n`);

  const cp = await AcpControlPlane.start();
  const prov = cp.provisionSandbox();
  stage("control plane", `up at ${prov.controlPlaneUrl}; provisioned ${prov.sandboxId.slice(0, 12)}…`);

  // Spawn the sandbox running the ACP runtime (real ACP agent — omp by default).
  const provider = new LocalProcessProvider({
    controlPlaneUrl: prov.controlPlaneUrl,
    args: [ACP_RUNTIME_SCRIPT],
  });
  const runId = prov.sessionId; // run == session: the runtime dials /api/sessions/{runId}/ws

  try {
    const handle = await provider.create(makeContract(runId), {
      sandboxAuthToken: prov.sandboxAuthToken,
      timeoutSeconds: 180,
      settings: { sandboxId: prov.sandboxId },
    });
    stage("spawn", `process up for ${handle.sandboxId.slice(0, 12)}…`);

    // The CP builds the ACP runtime once the sandbox dials in (initialize + newSession).
    const runtime = await cp.runtimeFor(prov.sandboxId, 60_000);
    stage("acp ready", "initialize + newSession round-tripped with the real agent");

    // ── Turn 1: real model prompt ──────────────────────────────────────────
    const turn1 = await runtime.prompt("m1", "Reply with exactly: hello there friend");
    const reply = cp.replyText(prov.sandboxId).trim();
    stage("turn 1", `stopReason=${turn1.stopReason}; reply=${JSON.stringify(reply)}`);
    assert(turn1.stopReason === "end_turn", "turn 1 completed with end_turn");
    assert(reply.length > 0, "real model streamed a non-empty reply");

    // ── Turn 2: drop the socket mid-stream, reconnect, prompt again ─────────
    cp.dropConnection(prov.sandboxId);
    stage("disrupt", "terminated the sandbox socket; waiting for re-dial…");
    const deadline = Date.now() + 30_000;
    while (cp.connectCount(prov.sandboxId) < 2) {
      if (Date.now() > deadline) throw new Error("sandbox did not reconnect within 30s");
      await delay(50);
    }
    stage("reconnect", `sandbox re-dialed (connectCount=${cp.connectCount(prov.sandboxId)})`);

    const turn2 = await runtime.prompt("m2", "Reply with exactly: still here");
    stage("turn 2", `stopReason=${turn2.stopReason} after reconnect`);
    assert(turn2.stopReason === "end_turn", "turn 2 completed after reconnect");

    await provider.stop(handle);
    stage("cleanup", "provider.stop → agent + process exited");

    console.log("\nLOCAL-PROCESS ACP SANDBOX OK — pure ACP, real agent, reconnect-resume proven.");
  } finally {
    await provider.destroy?.({ provider: "local-process", sandboxId: prov.sandboxId, providerObjectId: prov.sandboxId }).catch(() => {});
    await cp.close();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("LOCAL-PROCESS ACP SANDBOX E2E FAILED:", (err as Error)?.message ?? err);
    process.exit(1);
  });
