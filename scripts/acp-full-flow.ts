/**
 * ACP full-flow — watch data move start-to-finish through the pipeline with the
 * REAL OpenCode agent, across a multi-turn conversation. Each stage is labelled
 * so you can see the message enter, flow through the controller + provider +
 * real ACP agent, stream back, and the assembled reply leave.
 *
 *   npx tsx scripts/acp-full-flow.ts
 *
 * This is the Node controller composition (the DO is Workers and can't spawn a
 * child process, so the real agent lives here). The stages mirror the DO path:
 *   client message → controller dispatch → provider spawn → agent stream →
 *   EventSink → assembled reply → client.
 */
import { buildLocalControllerRuntime } from "../src/lib/controller/create-local-controller";
import { openCodeAcpAgent } from "../src/lib/agent/opencode-acp-agent";
import { parseRunContract } from "../src/contracts/agent-run-contract";
import type { AgentEvent } from "../src/lib/agent/coding-agent";

const TURNS = ["Say hello in exactly three words.", "Now say goodbye in exactly three words."];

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

const stage = (n: string, detail: string) => console.log(`  ▸ ${n.padEnd(16)} ${detail}`);

async function main() {
  console.log("== ACP FULL FLOW — real agent, start to finish ==\n");
  const agent = openCodeAcpAgent({ cwd: process.cwd() });
  const { controller, sink } = buildLocalControllerRuntime({ agent });
  const runId = "run-fullflow";

  try {
    // ── INGRESS / SPAWN ────────────────────────────────────────
    stage("client", `opens run ${runId}`);
    const { handle } = await controller.startRun(makeContract(runId));
    stage("controller", `startRun → provider spawned sandbox ${handle.sandboxId.slice(0, 8)}…`);
    stage("agent", `ACP session opened (${agent.name})`);

    let turn = 0;
    for (const userMessage of TURNS) {
      turn += 1;
      console.log(`\n── turn ${turn} ──`);
      // ── MESSAGE IN ───────────────────────────────────────────
      stage("→ message in", JSON.stringify(userMessage));
      const before = sink.eventsFor(runId).length;

      // ── DISPATCH → AGENT STREAM ──────────────────────────────
      const { messageId } = await controller.prompt(runId, userMessage, null);

      // ── EVENTSINK (what the DO would broadcast to the client) ─
      const events: AgentEvent[] = sink.eventsFor(runId).slice(before);
      const counts: Record<string, number> = {};
      let reply = "";
      for (const ev of events) {
        counts[ev.kind] = (counts[ev.kind] ?? 0) + 1;
        if (ev.kind === "token") reply += (ev.payload as { text: string }).text;
      }
      stage("agent stream", `${events.length} events (${Object.entries(counts).map(([k, n]) => `${k}×${n}`).join(", ")})`);
      stage("eventsink", `msg ${messageId.slice(0, 8)}… persisted + (would) broadcast`);

      // ── RESPONSE OUT ─────────────────────────────────────────
      stage("← reply out", JSON.stringify(reply.trim()));
      const terminal = events.at(-1);
      if (terminal?.kind !== "execution_complete") throw new Error(`turn ${turn} did not terminate cleanly: ${terminal?.kind}`);
    }

    // ── CLEANUP ────────────────────────────────────────────────
    console.log();
    await controller.cancel(runId, "done");
    stage("cleanup", "controller.cancel → agent.stop + provider.stop");

    console.log(`\nFULL FLOW OK — ${TURNS.length} turns flowed start→finish through the real agent.`);
  } finally {
    agent.dispose();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("FULL FLOW ERROR:", err);
    process.exit(1);
  });
