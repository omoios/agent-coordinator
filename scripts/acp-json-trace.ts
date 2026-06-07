/**
 * ACP JSON-RPC TRACE — run ONE real `opencode acp` chat turn end to end and print
 * every ACP JSON-RPC object on the control-plane ↔ sandbox wire.
 *
 *   npx tsx scripts/acp-json-trace.ts
 *
 * Shows the full chat-style lifecycle with a REAL model:
 *   initialize → session/new → session/prompt → session/update* → prompt result
 * plus the durable-transport acks. Opt-in (needs the `opencode` binary).
 */
import { fileURLToPath } from "node:url";
import { AcpControlPlane, type FrameTap } from "../src/lib/sandbox/local-bridge/acp-control-plane";
import { LocalProcessProvider } from "../src/lib/sandbox/local-process-provider";
import { parseRunContract } from "../src/contracts/agent-run-contract";

const ACP_RUNTIME_SCRIPT = fileURLToPath(
  new URL("./local-acp-sandbox-runtime.ts", import.meta.url).href,
);

const tap: FrameTap = (dir, raw) => {
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return;
  }
  if (obj.t === "ack") {
    console.log(`${dir}   ·· ack ${String(obj.ackId)}`);
    return;
  }
  const acp = (obj.t === "frame" ? obj.payload : obj) as Record<string, unknown>;
  const seq = obj.seq != null ? ` seq=${String(obj.seq)}` : "";
  const label =
    typeof acp.method === "string"
      ? ` ${acp.method}`
      : "result" in acp
        ? " (result)"
        : "error" in acp
          ? " (error)"
          : "";
  console.log(`\n${dir}${seq}${label}`);
  console.log(JSON.stringify(acp, null, 2));
};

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
  const cp = await AcpControlPlane.start({ tap });
  const prov = cp.provisionSandbox();
  const provider = new LocalProcessProvider({
    controlPlaneUrl: prov.controlPlaneUrl,
    args: [ACP_RUNTIME_SCRIPT],
  });
  const handle = await provider.create(makeContract(prov.sessionId), {
    sandboxAuthToken: prov.sandboxAuthToken,
    timeoutSeconds: 120,
    settings: { sandboxId: prov.sandboxId },
  });

  console.log("\n═══════════ ACP JSON-RPC TRACE — control plane ↔ real opencode ═══════════");
  const runtime = await cp.runtimeFor(prov.sandboxId, 60_000);
  await runtime.prompt("m1", "Reply with exactly: hello there friend");
  console.log("\n═══════════ END TRACE ═══════════");
  console.log("reconstructed reply:", JSON.stringify(cp.replyText(prov.sandboxId).trim()));

  await provider.stop(handle);
  await cp.close();
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("ACP JSON TRACE FAILED:", (err as Error)?.message ?? err);
    process.exit(1);
  });
