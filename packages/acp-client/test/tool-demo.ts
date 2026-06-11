import { spawn } from "node:child_process";
import { ClientSideConnection, ndJsonStream, type Agent, type Client } from "@agentclientprotocol/sdk";
import { createHandler } from "../src/handler.js";
import fs from "node:fs";

async function main() {
  const proc = spawn("omp", ["acp"], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env } });

  const stdin = new WritableStream<Uint8Array>({
    async write(chunk: Uint8Array) { proc.stdin?.write(chunk); },
    async close() { proc.stdin?.end(); },
  });
  const stdout = new ReadableStream<Uint8Array>({
    start(ctrl: ReadableStreamDefaultController<Uint8Array>) {
      proc.stdout?.on("data", (c: Buffer) => ctrl.enqueue(new Uint8Array(c)));
      proc.stdout?.on("end", () => ctrl.close());
    },
  });

  const stream = ndJsonStream(stdin, stdout);
  const handler = createHandler({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    onSessionUpdate: (u: any) => {
      const up = u.update;
      if (up?.sessionUpdate === "agent_message_chunk" && up?.content?.text) {
        process.stdout.write(up.content.text as string);
      }
    },
  });

  const conn = new ClientSideConnection((_a: Agent) => handler as Client, stream);

  await conn.initialize({ protocolVersion: 1, clientInfo: { name: "tool-test", version: "1" } });
  const s = await conn.newSession({ cwd: process.cwd(), mcpServers: [], additionalDirectories: [] });

  console.log("=== 1. read tool: read package.json ===\n");
  const r1 = await conn.prompt({ sessionId: s.sessionId, prompt: [{ type: "text", text: "Use the read tool to read package.json and tell me the name, version, and dependencies." }] });
  console.log(`\nStop: ${r1.stopReason}\n`);

  console.log("=== 2. bash tool: count source lines ===\n");
  const r2 = await conn.prompt({ sessionId: s.sessionId, prompt: [{ type: "text", text: "Use bash to run: wc -l src/*.ts | tail -1" }] });
  console.log(`\nStop: ${r2.stopReason}\n`);

  console.log("=== 3. write tool: create file ===\n");
  const r3 = await conn.prompt({ sessionId: s.sessionId, prompt: [{ type: "text", text: "Use bash to run `date` and capture the output. Then use the write tool to create /tmp/acp-tool-demo.txt with content 'Tool demo: DATE_HERE' (replace DATE_HERE with the actual date output)." }] });
  console.log(`\nStop: ${r3.stopReason}\n`);

  await conn.closeSession({ sessionId: s.sessionId });

  if (fs.existsSync("/tmp/acp-tool-demo.txt")) {
    console.log("=== File created ===\n");
    console.log(fs.readFileSync("/tmp/acp-tool-demo.txt", "utf-8"));
    fs.unlinkSync("/tmp/acp-tool-demo.txt");
  } else {
    console.log("File not found on disk.");
  }
  proc.kill();
}
main().catch(e => { console.error(e); process.exit(1); });
