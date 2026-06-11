/**
 * Smoke test using the fixed AcpClient wrapper (not raw SDK).
 * Usage: npx tsx packages/acp-client/test/smoke-acpclient.ts
 */
import { spawn } from "node:child_process";
import { AcpClient, createStdioTransport } from "../src/index.js";

async function main() {
  console.log("Spawning `omp acp`...");
  const proc = spawn("omp", ["acp"], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env } });

  const transport = createStdioTransport({
    command: "omp",
    args: ["acp"],
    cwd: process.cwd(),
  });

  const streamed: string[] = [];
  const client = new AcpClient({
    stream: transport.stream,
    handler: {
      onSessionUpdate: (u) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const up = (u as any).update;
        if (up?.sessionUpdate === "agent_message_chunk" && up?.content?.text) {
          streamed.push(up.content.text);
          process.stdout.write(up.content.text);
        }
      },
    },
  });

  try {
    // 1. Initialize
    console.log("\n--- initialize ---");
    const init = await client.initialize();
    console.log(`\nAgent: ${init.agentInfo?.name} v${(init.agentInfo as Record<string,unknown>)?.version}`);

    // 2. Create session
    console.log("\n--- session/new ---");
    const sess = await client.newSession({ cwd: process.cwd(), mcpServers: [], additionalDirectories: [] });
    console.log(`Session: ${sess.sessionId}`);

    // 3. Prompt: what files are here?
    console.log("\n--- prompt: list files ---");
    streamed.length = 0;
    const r1 = await client.prompt(sess.sessionId, {
      prompt: [{ type: "text", text: "List the files in the current directory" }],
    });
    console.log(`\n  Stop: ${r1.response.stopReason}, updates: ${r1.updates.length}`);

    // 4. Prompt: read and report
    console.log("\n--- prompt: read package.json ---");
    streamed.length = 0;
    const r2 = await client.prompt(sess.sessionId, {
      prompt: [{ type: "text", text: "Read package.json and tell me the project name and version" }],
    });
    console.log(`\n  Stop: ${r2.response.stopReason}, updates: ${r2.updates.length}`);

    // 5. Prompt: write a file
    console.log("\n--- prompt: write file ---");
    streamed.length = 0;
    const r3 = await client.prompt(sess.sessionId, {
      prompt: [{ type: "text", text: "Write 'acp-client smoke test passed' to /tmp/acp-smoke2.txt" }],
    });
    console.log(`\n  Stop: ${r3.response.stopReason}, updates: ${r3.updates.length}`);

    // Verify
    const fs = await import("node:fs");
    const exists = fs.existsSync("/tmp/acp-smoke2.txt");
    console.log(`\n  File exists: ${exists}`);
    if (exists) {
      console.log(`  Content: ${fs.readFileSync("/tmp/acp-smoke2.txt", "utf-8").trim()}`);
      fs.unlinkSync("/tmp/acp-smoke2.txt");
    }

    // 6. Close session
    await sess.close();
    console.log("\n--- session closed ---");

    console.log("\nAll AcpClient smoke tests passed.");
  } finally {
    proc.kill();
  }
}

main().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
