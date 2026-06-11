/**
 * Smoke test: connect to `omp acp` via stdio, run a full conversation.
 * Tests initialize → newSession → prompt (read a file) → prompt (write a file).
 *
 * Usage: node --import tsx packages/acp-client/test/smoke-omp.ts
 */
import { spawn, type ChildProcess } from "node:child_process";
import { Readable, Writable } from "node:stream";
import { ClientSideConnection, ndJsonStream, type Agent, type Client, type Stream } from "@agentclientprotocol/sdk";
import { createHandler } from "../src/handler.js";

// ── stdio transport ────────────────────────────────────────────────────────

function stdioTransport(proc: ChildProcess): { stream: Stream; proc: ChildProcess } {
  const stdin = new WritableStream<Uint8Array>({
    async write(chunk) {
      if (proc.stdin && !proc.stdin.destroyed) proc.stdin.write(chunk);
    },
    async close() {
      if (proc.stdin && !proc.stdin.destroyed) proc.stdin.end();
    },
  });

  const stdout = new ReadableStream<Uint8Array>({
    start(controller) {
      proc.stdout?.on("data", (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk)));
      proc.stdout?.on("end", () => controller.close());
      proc.stdout?.on("error", (err) => controller.error(err));
    },
    cancel() { proc.stdout?.destroy(); },
  });

  proc.stderr?.on("data", (chunk: Buffer) => process.stderr.write(`[acp:stderr] ${chunk.toString()}`));

  return { stream: ndJsonStream(stdin, stdout), proc };
}

// ── Main ───────────────────────────────────────────────────────────────────

async function main() {
  console.log("Spawning `omp acp`...");
  const proc = spawn("omp", ["acp"], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env },
  });

  const { stream } = stdioTransport(proc);

  const updates: unknown[] = [];
  const handler = createHandler({
    onSessionUpdate: (u) => {
      updates.push(u);
      // Pretty-print streaming text chunks
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const up = (u as any).update;
      if (up?.sessionUpdate === "agent_message_chunk" && up?.content?.text) {
        process.stdout.write(up.content.text);
      }
    },
  });

  const conn = new ClientSideConnection(
    (_agent: Agent) => handler as Client,
    stream,
  );

  try {
    // 1. Initialize
    console.log("\n--- initialize ---");
    const init = await conn.initialize({
      protocolVersion: 1,
      clientInfo: { name: "smoke-test", version: "1.0.0" },
    });
    console.log(`\nAgent: ${JSON.stringify(init.agentInfo)}`);
    console.log(`Caps: ${JSON.stringify(init.agentCapabilities)}`);

    // 2. Create session
    console.log("\n--- session/new ---");
    const session = await conn.newSession({
      cwd: process.cwd(),
      mcpServers: [],
      additionalDirectories: [],
    });
    console.log(`Session: ${session.sessionId}`);

    // 3. Prompt: list files
    console.log("\n--- prompt: list files ---");
    updates.length = 0;
    const r1 = await conn.prompt({
      sessionId: session.sessionId,
      prompt: [{ type: "text", text: "List the files in this directory using ls" }],
    });
    console.log(`\nStop: ${r1.stopReason}`);

    // 4. Prompt: read a file
    console.log("\n--- prompt: read package.json ---");
    updates.length = 0;
    const r2 = await conn.prompt({
      sessionId: session.sessionId,
      prompt: [{ type: "text", text: "Read the file package.json and tell me the project name" }],
    });
    console.log(`\nStop: ${r2.stopReason}`);

    // 5. Prompt: write a test file
    console.log("\n--- prompt: write a file ---");
    updates.length = 0;
    const r3 = await conn.prompt({
      sessionId: session.sessionId,
      prompt: [{ type: "text", text: "Create a file called /tmp/acp-smoke-test.txt with the content 'ACP smoke test passed at ' followed by the current date" }],
    });
    console.log(`\nStop: ${r3.stopReason}`);

    // 6. Verify the file was written
    const fs = await import("node:fs");
    if (fs.existsSync("/tmp/acp-smoke-test.txt")) {
      const content = fs.readFileSync("/tmp/acp-smoke-test.txt", "utf-8");
      console.log(`\n--- file written successfully ---`);
      console.log(`Content: ${content}`);
    } else {
      console.log("\n--- file was NOT written ---");
    }

    // 7. Clean up
    await conn.closeSession({ sessionId: session.sessionId });
    console.log("\n--- session closed ---");
  } finally {
    proc.kill();
    console.log("\nDone.");
  }
}

main().catch((err) => {
  console.error("Smoke test failed:", err);
  process.exit(1);
});
