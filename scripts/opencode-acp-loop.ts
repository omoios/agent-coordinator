/**
 * OpenCode ACP loop — drives the REAL OpenCode agent through the controller via
 * the ACP adapter. Proves S6 end-to-end in Node: controller.startRun spawns
 * `opencode acp`, controller.prompt streams a real model response back through
 * the sink, mapped to AgentEvents. No DO, no SSE bridge.
 *
 * Run: npx tsx scripts/opencode-acp-loop.ts
 * (Uses OpenCode's configured default model — a real call, tiny prompt.)
 */
import { buildLocalControllerRuntime } from "../src/lib/controller/create-local-controller";
import { OpenCodeAcpAgent } from "../src/lib/agent/opencode-acp-agent";
import { parseRunContract } from "../src/contracts/agent-run-contract";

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
  });
}

async function main() {
  console.log("== OPENCODE ACP LOOP — real agent through the controller ==\n");
  const agent = new OpenCodeAcpAgent({ cwd: process.cwd() });
  const { controller, sink } = buildLocalControllerRuntime({ agent });

  try {
    const runId = "run-acp";
    const { handle } = await controller.startRun(makeContract(runId));
    console.log(`startRun -> sandbox=${handle.sandboxId.slice(0, 8)}… agent=${agent.name}  (spawned opencode acp, ACP session opened)`);

    console.log(`prompt -> "Reply with exactly: hello there friend"  (real model, streaming…)\n`);
    const { messageId } = await controller.prompt(runId, "Reply with exactly: hello there friend", null);

    const events = sink.eventsFor(runId);
    let tokens = "";
    const counts: Record<string, number> = {};
    for (const ev of events) {
      counts[ev.kind] = (counts[ev.kind] ?? 0) + 1;
      if (ev.kind === "token") tokens += (ev.payload as { text: string }).text;
    }

    console.log(`events streamed: ${events.length}  (${Object.entries(counts).map(([k, n]) => `${k}×${n}`).join(", ")})`);
    console.log(`message ${messageId.slice(0, 8)}… reconstructed reply: "${tokens.trim()}"`);
    const terminal = events.at(-1);
    console.log(`terminal: ${terminal?.kind}  stopReason=${(terminal?.payload as { stopReason?: string })?.stopReason ?? "?"}`);

    await controller.cancel(runId, "done");

    const ok = terminal?.kind === "execution_complete" && tokens.trim().length > 0;
    console.log(`\n${ok ? "ACP LOOP OK — real OpenCode response streamed through the controller." : "ACP LOOP INCOMPLETE — see events above."}`);
    if (!ok) process.exitCode = 1;
  } finally {
    agent.dispose();
  }
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((err) => {
    console.error("ACP LOOP ERROR:", err);
    process.exit(1);
  });