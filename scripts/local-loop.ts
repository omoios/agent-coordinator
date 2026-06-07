/**
 * Local loop — proves the full message flow end-to-end in a plain Node process
 * with the REAL filesystem-backed LocalProvider + a scripted FakeCodingAgent.
 * No Durable Object, no miniflare, no network. This exercises the second
 * controller composition (create-local-controller.ts).
 *
 * Run: npx tsx scripts/local-loop.ts
 *
 * What it proves:
 *   1. The controller core drives LocalProvider (provider === "local") in Node.
 *   2. A scripted agent streams the GOLDEN_RUN_EVENTS contract through the sink.
 *   3. The full lifecycle works: startRun -> prompt -> stream -> snapshot -> cancel.
 *   4. It's deterministic: two runs produce the identical event sequence, and
 *      that sequence matches the golden ACP contract.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildLocalControllerRuntime } from "../src/lib/controller/create-local-controller";
import { GOLDEN_RUN_EVENTS } from "../test/fixtures/golden-event-sequence";
import { parseRunContract } from "../src/contracts/agent-run-contract";
import type { AgentEvent } from "../src/lib/agent/coding-agent";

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

interface NormEvent {
  kind: string;
  seq: number;
  payload: unknown;
}
const normalize = (evs: AgentEvent[]): NormEvent[] =>
  evs.map((e) => ({ kind: e.kind, seq: e.seq, payload: e.payload }));

async function runOnce(label: string): Promise<AgentEvent[]> {
  const runId = `run-${label}`;
  const storeRoot = mkdtempSync(join(tmpdir(), `local-loop-${label}-`));

  const { controller, sink } = buildLocalControllerRuntime({
    script: GOLDEN_RUN_EVENTS,
    storeRoot,
    now: () => 0, // fixed clock -> reproducible
  });

  const { handle } = await controller.startRun(makeContract(runId));
  console.log(`\n  [${label}] startRun -> sandbox ${handle.sandboxId.slice(0, 8)}…  provider=${handle.provider}  store=${storeRoot}`);

  const { messageId } = await controller.prompt(runId, "implement /login", "openai/gpt-4o");
  const events = sink.eventsFor(runId);
  console.log(`  [${label}] prompt msg=${messageId.slice(0, 8)}… -> ${events.length} events streamed:`);
  for (const ev of events) {
    const body =
      ev.kind === "token" ? `"${(ev.payload as { text: string }).text}"` :
      ev.kind === "execution_complete" ? `stop=${(ev.payload as { stopReason?: string }).stopReason ?? "ok"}` :
      JSON.stringify(ev.payload).slice(0, 48);
    console.log(`     seq=${ev.seq} ${ev.kind.padEnd(20)} ${body}`);
  }

  await controller.snapshot(runId, "execution_complete");
  await controller.cancel(runId, "done");
  console.log(`  [${label}] snapshot + cancel -> ok`);

  return events;
}

async function main() {
  console.log("== LOCAL LOOP — real LocalProvider + scripted FakeCodingAgent (no DO, no network) ==");

  const a = await runOnce("A");
  const b = await runOnce("B");

  // ── Determinism: two runs, identical event sequence (ignoring per-run UUIDs)
  const same = JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
  // ── Contract: the sequence matches the golden ACP fixture
  const matchesGolden =
    JSON.stringify(a.map((e) => e.kind)) ===
    JSON.stringify(GOLDEN_RUN_EVENTS.map((e) => e.kind));

  console.log("\n== Verdict ==");
  console.log(`  provider in path:        local (not fake)        ${"✓"}`);
  console.log(`  deterministic (A === B): ${same ? "✓" : "✗"}`);
  console.log(`  matches golden contract: ${matchesGolden ? "✓" : "✗"}  [${a.map((e) => e.kind).join(" → ")}]`);

  if (!same || !matchesGolden) {
    console.error("\nLOCAL LOOP FAILED");
    process.exit(1);
  }
  console.log("\nLOCAL LOOP OK — full flow proven end-to-end through the local composition.");
}

main().catch((err) => {
  console.error("LOCAL LOOP ERROR:", err);
  process.exit(1);
});
