/**
 * Exploration test: connect to `omp acp` via stdio and test ALL advertised capabilities.
 *
 * Tests: initialize → session/list → session/new → session/fork →
 *        session/resume → session/load (from list) → session/close
 * Also verifies capability flags (mcpCapabilities, promptCapabilities, loadSession).
 *
 * Usage: node --import tsx packages/acp-client/test/explore-omp.ts
 */
import { spawn, type ChildProcess } from "node:child_process";
import { Readable, Writable } from "node:stream";
import {
  ClientSideConnection,
  ndJsonStream,
  type Agent,
  type Client,
  type Stream,
  type InitializeResponse,
} from "@agentclientprotocol/sdk";
import { createHandler } from "../src/handler.js";

// ── stdio transport ────────────────────────────────────────────────────────

function stdioTransport(proc: ChildProcess): { stream: Stream; proc: ChildProcess } {
  const stdin = new WritableStream<Uint8Array>({
    write(chunk) {
      proc.stdin?.write(Buffer.from(chunk));
    },
    close() {
      proc.stdin?.end();
    },
  });

  const stdout = new ReadableStream<Uint8Array>({
    start(controller) {
      proc.stdout?.on("data", (chunk: Buffer) => controller.enqueue(chunk));
      proc.stdout?.on("end", () => controller.close());
    },
  });

  proc.stderr?.on("data", (chunk: Buffer) => process.stderr.write(`[acp:stderr] ${chunk.toString()}`));

  return { stream: ndJsonStream(stdin, stdout), proc };
}

// ── Helpers ─────────────────────────────────────────────────────────────────

let passed = 0;
let failed = 0;

function pass(label: string, detail?: string) {
  passed++;
  console.log(`  ✓ ${label}${detail ? ` — ${detail}` : ""}`);
}

function fail(label: string, err: unknown) {
  failed++;
  const msg = err instanceof Error ? err.message : String(err);
  console.log(`  ✗ ${label} — ${msg}`);
}

// ── Main ───────────────────────────────────────────────────────────────────

async function main() {
  let proc: ChildProcess | undefined;
  let conn: ClientSideConnection | undefined;
  let sessionId: string | undefined;
  let secondSessionId: string | undefined;

  const results: string[] = [];

  try {
    // 1. Spawn
    console.log("=== 1. Spawn `omp acp` ===");
    proc = spawn("omp", ["acp"], {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        OMP_DISABLE_LINTER: "1",
      },
    });

    const { stream } = stdioTransport(proc);

    // Minimal client handler — just log session updates, deny everything else
    const handler = createHandler({
      onSessionUpdate(update) {
        process.stdout.write(`  [session update] ${update.sessionUpdate}: ${JSON.stringify((update as Record<string, unknown>).text ?? "")}\n`);
      },
    });

    conn = new ClientSideConnection(
      (_agent: Agent) => handler as Client,
      stream,
    );

    // 2. Initialize
    console.log("\n=== 2. Initialize ===");
    let init: InitializeResponse;
    try {
      init = await conn.initialize({
        protocolVersion: 1,
        clientInfo: { name: "explore-test", version: "1.0.0" },
      });
      pass("initialize", `agent=${init.agentInfo.name} v${init.agentInfo.version}`);
      console.log(`  Agent: ${JSON.stringify(init.agentInfo)}`);
      console.log(`  Caps: ${JSON.stringify(init.agentCapabilities)}`);
    } catch (e) {
      fail("initialize", e);
      throw e; // Can't continue without init
    }

    const caps = init.agentCapabilities;

    // 3. Verify capability flags
    console.log("\n=== 3. Capability flags ===");

    // 3a. loadSession
    if (caps.loadSession) {
      pass("loadSession flag", "agent advertises loadSession: true");
    } else {
      fail("loadSession flag", "expected true, got false/null");
    }

    // 3b. mcpCapabilities
    const mcp = caps.mcpCapabilities;
    if (mcp) {
      const hasHttp = mcp.http === true;
      const hasSse = mcp.sse === true;
      if (hasHttp && hasSse) {
        pass("mcpCapabilities", `http=${mcp.http}, sse=${mcp.sse}`);
      } else {
        fail("mcpCapabilities", `expected http:true,sse:true got http:${mcp.http}, sse:${mcp.sse}`);
      }
    } else {
      fail("mcpCapabilities", "mcpCapabilities is null/undefined");
    }

    // 3c. promptCapabilities
    const pc = caps.promptCapabilities;
    if (pc) {
      const hasEmbedded = pc.embeddedContext === true;
      const hasImage = pc.image === true;
      if (hasEmbedded && hasImage) {
        pass("promptCapabilities", `embeddedContext=${pc.embeddedContext}, image=${pc.image}`);
      } else {
        fail("promptCapabilities", `expected embeddedContext:true,image:true got embeddedContext:${pc.embeddedContext}, image:${pc.image}`);
      }
    } else {
      fail("promptCapabilities", "promptCapabilities is null/undefined");
    }

    // 4. session/list
    console.log("\n=== 4. session/list ===");
    try {
      const listResp = await conn.listSessions({});
      pass("listSessions", `found ${listResp.sessions.length} session(s)`);
      if (listResp.sessions.length > 0) {
        for (const s of listResp.sessions) {
          console.log(`    session: ${s.sessionId} title="${s.title ?? "(untitled)"}"`);
        }
      }
    } catch (e) {
      fail("listSessions", e);
    }

    // 5. session/new — create a session for further tests
    console.log("\n=== 5. session/new ===");
    try {
      const session = await conn.newSession({
        cwd: process.cwd(),
        mcpServers: [],
        additionalDirectories: [],
      });
      sessionId = session.sessionId;
      pass("newSession", `sessionId=${sessionId}`);
      console.log(`  modes: ${JSON.stringify(session.modes)}`);
      console.log(`  configOptions: ${session.configOptions ? session.configOptions.length : 0} option(s)`);
    } catch (e) {
      fail("newSession", e);
      throw e; // Need session for the rest
    }

    // 6. session/fork (UNSTABLE)
    console.log("\n=== 6. session/fork (unstable) ===");
    try {
      const forkResult = await conn.unstable_forkSession({
        sessionId: sessionId!,
        cwd: process.cwd(),
        mcpServers: [],
        additionalDirectories: [],
      });
      secondSessionId = forkResult.sessionId;
      pass("unstable_forkSession", `forked sessionId=${forkResult.sessionId}`);
    } catch (e) {
      fail("unstable_forkSession", e);
    }

    // 7. session/resume — resume the original session
    console.log("\n=== 7. session/resume ===");
    try {
      const resumeResult = await conn.resumeSession({
        sessionId: sessionId!,
        cwd: process.cwd(),
        mcpServers: [],
        additionalDirectories: [],
      });
      pass("resumeSession", `resumed sessionId=${sessionId}`);
      console.log(`  modes: ${JSON.stringify(resumeResult.modes)}`);
    } catch (e) {
      fail("resumeSession", e);
    }

    // 8. session/load — load the original session (or the forked if we have one)
    console.log("\n=== 8. session/load ===");
    const loadTarget = secondSessionId ?? sessionId!;
    try {
      const loadResult = await conn.loadSession({
        sessionId: loadTarget,
        cwd: process.cwd(),
        mcpServers: [],
        additionalDirectories: [],
      });
      pass("loadSession", `loaded sessionId=${loadTarget}`);
      console.log(`  modes: ${JSON.stringify(loadResult.modes)}`);
      console.log(`  configOptions: ${loadResult.configOptions ? loadResult.configOptions.length : 0} option(s)`);
    } catch (e) {
      fail("loadSession", e);
    }

    // 9. Clean up — close both sessions
    console.log("\n=== 9. Cleanup ===");
    if (sessionId) {
      try {
        await conn.closeSession({ sessionId });
        pass("closeSession (original)", "");
      } catch (e) {
        fail("closeSession (original)", e);
      }
    }
    if (secondSessionId) {
      try {
        await conn.closeSession({ sessionId: secondSessionId });
        pass("closeSession (forked)", "");
      } catch (e) {
        fail("closeSession (forked)", e);
      }
    }

    console.log(`\n=== Result: ${passed} passed, ${failed} failed ===`);
  } finally {
    if (proc) {
      proc.kill();
    }
    console.log("\nDone.");
  }
}

main().catch((err) => {
  console.error(`\nFatal: ${err instanceof Error ? err.message : String(err)}`);
  console.error(err instanceof Error ? err.stack : "");
  process.exitCode = 1;
});
