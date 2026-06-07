/**
 * Opt-in conformance for the REAL OpenCodeAcpAgent against the CodingAgent
 * contract. This is a Node runner — NOT a vitest test — because the project's
 * vitest runs in the Cloudflare Workers pool, which cannot spawn child
 * processes (node:child_process is unavailable there). It spawns `opencode acp`
 * and makes one real model call, so it's opt-in (run on demand), not in CI.
 *
 *   npx tsx scripts/opencode-acp-conformance.ts
 *
 * Mirrors the K-invariants of test/agent/coding-agent-conformance.test.ts so the
 * real agent is held to the same contract as FakeCodingAgent / EchoCodingAgent.
 * Exits non-zero on any failure.
 */
import { OpenCodeAcpAgent } from "../src/lib/agent/opencode-acp-agent";
import type { AgentEvent } from "../src/lib/agent/coding-agent";
import type { SandboxHandle } from "../src/lib/sandbox/provider";

const handle: SandboxHandle = {
  provider: "test",
  sandboxId: "sb_conf_1",
  providerObjectId: "obj_conf_1",
  tunnelUrl: "http://localhost:4096",
};

let failures = 0;
function check(name: string, cond: boolean, detail = ""): void {
  console.log(`  ${cond ? "✓" : "✗"} ${name}${detail ? "  — " + detail : ""}`);
  if (!cond) failures += 1;
}

async function main() {
  console.log("== OpenCodeAcpAgent conformance (real agent, opt-in) ==");
  const agent = new OpenCodeAcpAgent({ cwd: process.cwd() });
  try {
    check("name is a non-empty string", typeof agent.name === "string" && agent.name.length > 0, agent.name);

    const { agentSessionId } = await agent.startSession(handle);
    check("startSession returns a non-empty agentSessionId", typeof agentSessionId === "string" && agentSessionId.length > 0, agentSessionId);

    const events: AgentEvent[] = [];
    for await (const ev of agent.prompt({ content: "Reply with exactly: ok", model: null, messageId: "m1" })) {
      events.push(ev);
    }
    check("prompt yields at least one event", events.length >= 1, `${events.length} events`);

    let monotonic = true;
    for (let i = 1; i < events.length; i++) if (!(events[i].seq > events[i - 1].seq)) monotonic = false;
    check("prompt yields strictly increasing seq", monotonic);

    check("final event is execution_complete", events.at(-1)?.kind === "execution_complete", events.at(-1)?.kind);
    check("every event echoes the prompt's messageId", events.every((e) => e.messageId === "m1"));

    await agent.stop("done");
    check("stop(reason) resolves", true);

    const status = await agent.status();
    check("status returns healthy: true while running", status.healthy === true, JSON.stringify(status));
  } finally {
    agent.dispose();
  }

  console.log(failures === 0 ? "\nCONFORMANCE OK — real agent satisfies the CodingAgent contract." : `\nCONFORMANCE FAILED (${failures} check(s)).`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("CONFORMANCE ERROR:", err);
  process.exit(1);
});
