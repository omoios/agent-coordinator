/**
 * ACP flow watch — SEE the real JSON conversation on the wire. Runs the real
 * AcpClient (DO side) <-> durable transport <-> AcpRouter (agent side) and prints
 * every ACP JSON-RPC message as it crosses, labeled by direction, PLUS the durable
 * transport's internal steps (acks, a mid-flow reconnect that survives).
 *
 *   npx tsx scripts/acp-flow-watch.ts
 *
 * This is the human-confidence companion to the green gates: you send a prompt,
 * the agent streams back, the transport acks + survives a drop — all visible.
 */
import { AcpClient, createAcpRouter } from "@agent-coordinator/acp-client";
import { DurableFrameTransport, type FrameTransport } from "../src/lib/sandbox/local-bridge/frame-transport";
import { acpIsCritical } from "../src/lib/sandbox/local-bridge/acp-criticality";
import { durableAcpStream } from "../src/lib/sandbox/local-bridge/durable-acp-stream";

const DIM = "\x1b[2m";
const CYAN = "\x1b[36m";
const GREEN = "\x1b[32m";
const YELLOW = "\x1b[33m";
const RESET = "\x1b[0m";

/** Pretty one-line render of an ACP frame crossing the wire. */
function render(dir: "→ DO→agent" | "← agent→DO", env: Record<string, unknown>): void {
  if (env.t === "ack") {
    console.log(`   ${GREEN}✓ ack${RESET} ${DIM}${String(env.ackId)}${RESET}`);
    return;
  }
  const msg = env.payload as Record<string, unknown>;
  const arrow = dir.startsWith("→") ? `${CYAN}→${RESET}` : `${YELLOW}←${RESET}`;
  if (typeof msg.method === "string") {
    const id = msg.id !== undefined ? ` ${DIM}#${String(msg.id)}${RESET}` : ` ${DIM}(notify)${RESET}`;
    const params = JSON.stringify(msg.params ?? {});
    const detail = params.length > 90 ? params.slice(0, 90) + "…" : params;
    console.log(`${arrow} ${msg.method}${id}  ${DIM}${detail}${RESET}`);
  } else {
    const body = "result" in msg ? JSON.stringify(msg.result) : JSON.stringify(msg.error);
    const detail = body.length > 90 ? body.slice(0, 90) + "…" : body;
    console.log(`${arrow} ${DIM}response #${String(msg.id)}${RESET}  ${detail}`);
  }
}

// A logging in-memory link — prints every envelope as it crosses.
class LoggingEnd implements FrameTransport {
  peer?: LoggingEnd;
  label!: "→ DO→agent" | "← agent→DO";
  #frame?: (f: unknown) => void;
  #close?: (i: { code: number }) => void | Promise<void>;
  #up = true;
  async connect(): Promise<void> {
    this.#up = true;
  }
  async send(frame: unknown): Promise<void> {
    if (this.#up && this.peer) {
      render(this.label, frame as Record<string, unknown>);
      const peer = this.peer;
      queueMicrotask(() => peer.#frame?.(frame));
    }
  }
  onFrame(h: (f: unknown) => void): void {
    this.#frame = h;
  }
  onClose(h: (i: { code: number }) => void): void {
    this.#close = h;
  }
  async close(): Promise<void> {
    this.#up = false;
  }
  async fireClose(): Promise<void> {
    this.#up = false;
    await this.#close?.({ code: 1006 });
  }
}

async function main(): Promise<void> {
  console.log(`${CYAN}== ACP FLOW (live JSON on the wire) ==${RESET}\n`);

  const doEnd = new LoggingEnd();
  const agentEnd = new LoggingEnd();
  doEnd.peer = agentEnd;
  agentEnd.peer = doEnd;
  doEnd.label = "→ DO→agent";
  agentEnd.label = "← agent→DO";

  const durableDo = new DurableFrameTransport(doEnd, { isCritical: acpIsCritical, sleep: async () => {} });
  await durableDo.connect();
  const client = new AcpClient({ stream: durableAcpStream(durableDo) });

  const durableAgent = new DurableFrameTransport(agentEnd, { isCritical: acpIsCritical, sleep: async () => {} });
  await durableAgent.connect();
  const router = createAcpRouter({
    send: (m) => void durableAgent.send(m),
    runAgent: async function* () {
      for (const chunk of ["Looking at the repo…", " editing app.ts…", " done. Here's your change."]) {
        yield chunk;
      }
    },
  });
  durableAgent.onFrame((f) => void router.handleMessage(f));

  console.log(`${DIM}-- handshake --${RESET}`);
  await client.initialize();
  const session = await client.newSession({ cwd: "/workspace", mcpServers: [], additionalDirectories: [] });

  console.log(`\n${DIM}-- you: "edit app.ts to add a health route" --${RESET}`);
  const r1 = await client.prompt(session.sessionId, {
    prompt: [{ type: "text", text: "edit app.ts to add a health route" }],
  });
  console.log(`${GREEN}reply:${RESET} ${assemble(r1.updates)}  ${DIM}(${r1.response.stopReason})${RESET}`);

  console.log(`\n${YELLOW}⚡ simulating a sandbox WS drop + reconnect…${RESET}`);
  await Promise.all([doEnd.fireClose(), agentEnd.fireClose()]);
  console.log(`${GREEN}↻ reconnected — session survived (durable transport).${RESET}`);

  console.log(`\n${DIM}-- you: "now add a test for it" --${RESET}`);
  const r2 = await client.prompt(session.sessionId, { prompt: [{ type: "text", text: "now add a test for it" }] });
  console.log(`${GREEN}reply:${RESET} ${assemble(r2.updates)}  ${DIM}(${r2.response.stopReason})${RESET}`);

  console.log(`\n${CYAN}== flow complete — prompt → stream → reconnect → prompt, all over the durable transport ==${RESET}`);
}

function assemble(updates: unknown[]): string {
  return updates
    .map((u) => {
      const upd = (u as { update?: Record<string, unknown> }).update ?? (u as Record<string, unknown>);
      const content = (upd as { content?: { text?: string } }).content;
      return content?.text ?? "";
    })
    .join("");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("FLOW WATCH FAILED:", (err as Error)?.message ?? err);
    process.exit(1);
  });
