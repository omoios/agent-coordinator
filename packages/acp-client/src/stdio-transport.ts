import { ndJsonStream, type Stream } from "@agentclientprotocol/sdk";
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";

export interface StdioTransportOptions {
  /** Command to spawn (e.g. "opencode", "gemini"). */
  command: string;
  /** Arguments passed to the command. */
  args?: string[];
  /** Environment variables to pass to the child process. */
  env?: Record<string, string>;
  /** Working directory for the child process. */
  cwd?: string;
}

export interface StdioTransport {
  stream: Stream;
  /** The child process. */
  process: ChildProcess;
  /** Kill the child process. */
  kill(): void;
}

/**
 * Creates an ACP transport over stdio by spawning a child process.
 *
 * Uses newline-delimited JSON (ndJsonStream) — the standard ACP stdio
 * transport. The child process's stdout is parsed as incoming messages;
 * stdin receives outgoing messages.
 */
export function createStdioTransport(
  opts: StdioTransportOptions,
): StdioTransport {
  const child = spawn(opts.command, opts.args ?? [], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, ...opts.env },
    cwd: opts.cwd,
  });

  // Convert Node.js streams to Web Streams
  const stdin = new WritableStream<Uint8Array>({
    async write(chunk) {
      if (child.stdin && !child.stdin.destroyed) {
        child.stdin.write(chunk);
      }
    },
    async close() {
      if (child.stdin && !child.stdin.destroyed) {
        child.stdin.end();
      }
    },
  });

  const stdout = new ReadableStream<Uint8Array>({
    start(controller) {
      child.stdout?.on("data", (chunk: Buffer) => {
        controller.enqueue(new Uint8Array(chunk));
      });
      child.stdout?.on("end", () => controller.close());
      child.stdout?.on("error", (err) => controller.error(err));
    },
    cancel() {
      child.stdout?.destroy();
    },
  });

  // Pipe stderr to parent for debugging
  child.stderr?.on("data", (chunk: Buffer) => {
    process.stderr.write(`[acp:stderr] ${chunk.toString()}`);
  });

  const stream = ndJsonStream(stdin, stdout);

  return {
    stream,
    process: child,
    kill: () => {
      child.kill();
    },
  };
}
