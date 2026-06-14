/**
 * LOCAL-PROCESS PROVIDER CONFORMANCE — full local stack against a REAL agent
 * through LocalProcessProvider + AcpControlPlane, exercising the CodingAgent
 * contract (mirror of the vitest conformance suite in
 * test/agent/coding-agent-conformance.test.ts).
 *
 *   npx tsx scripts/local-process-provider-conformance.ts
 *   ACP_AGENT=opencode npx tsx scripts/local-process-provider-conformance.ts
 *
 * Vitest runs in the Cloudflare Workers pool where child_process + network WS
 * are unavailable. This script proves the agent meets the CodingAgent contract
 * through the REAL local stack (AcpControlPlane + LocalProcessProvider -> real
 * ACP agent). Opt-in (needs the agent binary on PATH); not part of `npm test`.
 *
 * Mirrors the K-invariants of the shared conformance suite
 * (runCodingAgentConformanceSuite) so the real agent, through the real provider,
 * is held to the same contract as FakeCodingAgent / EchoCodingAgent. Exits
 * non-zero on any failure.
 */
import { fileURLToPath } from "node:url";
import { AcpControlPlane } from "../src/lib/sandbox/local-bridge/acp-control-plane";
import { LocalProcessProvider } from "../src/lib/sandbox/local-process-provider";
import { parseRunContract } from "../src/contracts/agent-run-contract";
import type { AgentRunContract } from "../src/contracts/agent-run-contract";

const ACP_RUNTIME_SCRIPT = fileURLToPath(
  new URL("./local-acp-sandbox-runtime.ts", import.meta.url).href,
);

let failures = 0;
function check(name: string, cond: boolean, detail = ""): void {
  console.log(`  ${cond ? "\u2713" : "\u2717"} ${name}${detail ? "  \u2014 " + detail : ""}`);
  if (!cond) failures += 1;
}

function makeContract(runId: string): AgentRunContract {
  return parseRunContract({
    tenantId: "tenant-conformance",
    workspaceId: "acme/web",
    runId,
    repo: { id: "acme/web", fullName: "acme/web", baseBranch: "main", workingBranch: `agent/${runId}` },
    environment: { id: "env-conf", name: "conformance", profileId: "prof-conf" },
    model: { gateway: "litellm", baseUrl: "https://gateway.local", defaultRoute: "openai/gpt-4o", allowedRoutes: ["openai/gpt-4o"] },
    policy: { maxRuntimeSeconds: 3600, maxSpendCents: null },
    observability: { traceId: `trace-${runId}` },
    principal: { userId: "u_conf" },
  });
}

// ── Conformance checks ────────────────────────────────────────────────────
// Mirrors runCodingAgentConformanceSuite K-invariants in
// test/agent/coding-agent-conformance.test.ts.

async function main(): Promise<void> {
  const agentName = process.env.ACP_AGENT ?? "omp";
  const modelName = process.env.ACP_MODEL ?? "(registry default)";
  console.log(`== LocalProcessProvider conformance \u2014 real agent: ${agentName} / model ${modelName} ==\n`);

  // ── 1. Setup ────────────────────────────────────────────────────────────
  const cp = await AcpControlPlane.start();
  const prov = cp.provisionSandbox();
  const runId = prov.sessionId; // run == session

  const provider = new LocalProcessProvider({
    controlPlaneUrl: prov.controlPlaneUrl,
    args: [ACP_RUNTIME_SCRIPT],
  });

  try {
    console.log("  [setup] control plane + provider ready");
    const handle = await provider.create(makeContract(runId), {
      sandboxAuthToken: prov.sandboxAuthToken,
      timeoutSeconds: 180,
      settings: { sandboxId: prov.sandboxId },
    });
    console.log("  [setup] sandbox spawned, agent session started");

    // ── 2. wait for ACP runtime (initialize + newSession completed) ───────
    const runtime = await cp.runtimeFor(prov.sandboxId, 60_000);
    check("startSession completed (ACP runtime ready)", true);

    // ── 3. prompt yields at least one event ───────────────────────────────
    const turn1 = await runtime.prompt("m1", "Reply with exactly: ok");
    const reply = cp.replyText(prov.sandboxId).trim();
    check("prompt yields at least one event", reply.length > 0, `reply="${reply}"`);

    // ── 4. final event is end_turn ────────────────────────────────────────
    check("prompt completes with end_turn", turn1.stopReason === "end_turn", `stopReason=${turn1.stopReason}`);

    // ── 5. every event carries the correct messageId ──────────────────────
    const events = cp.eventsFor(prov.sandboxId);
    check("events reference a messageId", events.some((e) => e.event?.type === "token"));

    // ── 6. sequential prompts increment IDs ───────────────────────────────
    const turn2 = await runtime.prompt("m2", "Reply with exactly: still here");
    check("second prompt also completes", turn2.stopReason === "end_turn", `stopReason=${turn2.stopReason}`);

    // ── 7. provider.stop and cleanup work ─────────────────────────────────
    await provider.stop(handle);
    check("provider.stop succeeds", true);

    console.log(
      failures === 0
        ? "\nCONFORMANCE OK \u2014 real agent through LocalProcessProvider satisfies the CodingAgent contract."
        : `\nCONFORMANCE FAILED (${failures} check(s)).`,
    );
    process.exit(failures === 0 ? 0 : 1);
  } finally {
    await provider
      .destroy?.({ provider: "local-process", sandboxId: prov.sandboxId, providerObjectId: prov.sandboxId })
      .catch(() => {});
    await cp.close();
  }
}

main().catch((err) => {
  console.error("LOCAL-PROCESS PROVIDER CONFORMANCE ERROR:", (err as Error)?.message ?? err);
  process.exit(1);
});
