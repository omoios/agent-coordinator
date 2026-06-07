/**
 * ACP relay (T3) — the sandbox-side glue. `opencode acp` speaks ACP as
 * newline-delimited JSON over stdio; this relays those frames to/from the DO over
 * a `FrameTransport` (wrap it in `DurableFrameTransport` for reconnect-resume).
 *
 * It is TRANSPARENT — it passes ACP messages through without parsing them; the
 * durability (buffer/ack/reconnect, surviving a WS drop) is supplied entirely by
 * the durable transport underneath. So the DO's `AcpClient` drives `opencode`
 * through this relay exactly as if it were directly connected, but durably.
 *
 * Node-runtime only (child process). Proof: `test/node/acp-relay.e2e.test.ts`.
 */
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { FrameTransport } from "./frame-transport";

/** A newline-delimited (ndjson) duplex to an ACP agent process. */
export interface NdjsonDuplex {
  /** Write one ndjson line to the agent (its stdin). */
  writeLine(line: string): void;
  /** Subscribe to ndjson lines from the agent (its stdout). */
  onLine(handler: (line: string) => void): void;
  /** Tear the agent down. */
  close(): void;
}

/**
 * Relay ACP frames between an ndjson agent and a FrameTransport. Returns a handle
 * to stop. The transport must already be `connect()`ed.
 */
export function startAcpRelay(agent: NdjsonDuplex, transport: FrameTransport): { stop(): void } {
  // agent → DO: each ndjson line is an ACP message; forward as a frame.
  agent.onLine((line) => {
    if (!line.trim()) return;
    let msg: unknown;
    try {
      msg = JSON.parse(line);
    } catch {
      return; // skip non-JSON noise on stdout
    }
    void transport.send(msg);
  });
  // DO → agent: each inbound frame is an ACP message; write it as a line.
  transport.onFrame((frame) => {
    agent.writeLine(JSON.stringify(frame));
  });
  return {
    stop: () => agent.close(),
  };
}

/** Spawn an ACP agent process (`opencode acp`) and expose its stdio as an NdjsonDuplex. */
export function spawnNdjsonProcess(command: string, args: string[], cwd: string): NdjsonDuplex {
  const child = spawn(command, args, { cwd, stdio: ["pipe", "pipe", "inherit"] });
  const reader = createInterface({ input: child.stdout });
  const handlers: Array<(line: string) => void> = [];
  reader.on("line", (line) => {
    for (const handler of handlers) handler(line);
  });
  return {
    writeLine: (line) => {
      child.stdin.write(line + "\n");
    },
    onLine: (handler) => {
      handlers.push(handler);
    },
    close: () => {
      try {
        child.kill("SIGTERM");
      } catch {
        /* already gone */
      }
    },
  };
}
