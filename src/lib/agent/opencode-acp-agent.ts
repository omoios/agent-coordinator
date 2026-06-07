/**
 * OpenCodeAcpAgent — CodingAgent that drives `opencode acp` via the OFFICIAL
 * Agent Client Protocol SDK (@agentclientprotocol/sdk). The clean alternative to
 * the 866-line SSE adapter: typed ClientSideConnection over stdio, streaming
 * session/update notifications mapped straight to AgentEvents. No SSE parsing,
 * no delta-throttle, no flake catalog.
 *
 * Client handler implements the ACP feature surface we use:
 *   - sessionUpdate      -> stream mapping (token/reasoning/tool_call/tool_result)
 *   - requestPermission  -> auto-approve (autonomous server-side agent)
 *   - readTextFile/writeTextFile -> serviced from the real fs, scoped to cwd
 *   (terminal/* intentionally omitted — OpenCode runs tools in-process and never
 *    delegates terminal to the client; capability is not advertised.)
 *
 * RUNTIME BOUNDARY: spawns a child process and pulls the SDK + node:stream, so
 * this is a Node-runtime adapter — wire via create-local-controller.ts, never
 * the Workers DO. Determinism: no Date.now/Math.random/uuid (R33-clean); ids
 * come from OpenCode, seq is a per-prompt counter.
 */
import { spawn, type ChildProcessByStdio } from "node:child_process";
import { Readable, Writable } from "node:stream";
import { resolve as resolvePath } from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import * as acp from "@agentclientprotocol/sdk";
import type { AgentEvent, CodingAgent } from "./coding-agent";
import type { SandboxHandle } from "../sandbox/provider";

export interface OpenCodeAcpOptions {
  command?: string;
  args?: string[];
  cwd?: string;
}

type Update = acp.SessionNotification["update"];

export class OpenCodeAcpAgent implements CodingAgent {
  readonly name = "opencode-acp";

  readonly #command: string;
  readonly #args: string[];
  readonly #cwd: string;

  #child?: ChildProcessByStdio<Writable, Readable, null>;
  #conn?: acp.ClientSideConnection;
  #sessionId?: string;
  /** Routes session/update notifications to the in-flight prompt(), if any. */
  #onUpdate?: (update: Update) => void;

  constructor(opts: OpenCodeAcpOptions = {}) {
    this.#command = opts.command ?? "opencode";
    this.#args = opts.args ?? ["acp"];
    this.#cwd = opts.cwd ?? process.cwd();
  }

  async startSession(_handle: SandboxHandle): Promise<{ agentSessionId: string }> {
    if (this.#child) this.dispose(); // clean restart — never leak a prior child
    const child = spawn(this.#command, this.#args, {
      cwd: this.#cwd,
      stdio: ["pipe", "pipe", "inherit"],
    });
    this.#child = child;

    const stream = acp.ndJsonStream(
      Writable.toWeb(child.stdin) as unknown as WritableStream<Uint8Array>,
      Readable.toWeb(child.stdout) as unknown as ReadableStream<Uint8Array>,
    );

    const client: acp.Client = {
      sessionUpdate: async (params) => {
        if (params.sessionId === this.#sessionId) this.#onUpdate?.(params.update);
      },
      requestPermission: async (params) => {
        const allow =
          params.options.find((o) => o.kind === "allow_once" || o.kind === "allow_always") ??
          params.options[0];
        return allow
          ? { outcome: { outcome: "selected", optionId: allow.optionId } }
          : { outcome: { outcome: "cancelled" } };
      },
      readTextFile: async (params) => ({ content: await readFile(this.#scoped(params.path), "utf8") }),
      writeTextFile: async (params) => {
        await writeFile(this.#scoped(params.path), params.content, "utf8");
        return {};
      },
    };

    this.#conn = new acp.ClientSideConnection(() => client, stream);
    await this.#conn.initialize({
      protocolVersion: acp.PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: true, writeTextFile: true } },
    });
    const res = await this.#conn.newSession({ cwd: this.#cwd, mcpServers: [] });
    this.#sessionId = res.sessionId;
    return { agentSessionId: res.sessionId };
  }

  async *prompt(input: {
    content: string;
    model: string | null;
    messageId: string;
  }): AsyncIterable<AgentEvent> {
    const conn = this.#conn;
    const sessionId = this.#sessionId;
    if (!conn || !sessionId) throw new Error("opencode acp: prompt before startSession");

    let seq = 0;
    const queue: AgentEvent[] = [];
    let finished = false;
    let wake: (() => void) | null = null;
    const signal = () => {
      wake?.();
      wake = null;
    };
    const push = (ev: AgentEvent) => {
      queue.push(ev);
      signal();
    };

    this.#onUpdate = (update) => {
      const ev = mapUpdate(update, input.messageId, () => (seq += 1));
      if (ev) push(ev);
    };

    conn
      .prompt({ sessionId, prompt: [{ type: "text", text: input.content }] })
      .then((res) => {
        push({
          kind: "execution_complete",
          messageId: input.messageId,
          seq: (seq += 1),
          payload: { stopReason: res.stopReason },
        });
        finished = true;
        signal();
      })
      .catch((err: unknown) => {
        push({
          kind: "error",
          messageId: input.messageId,
          seq: (seq += 1),
          payload: { message: err instanceof Error ? err.message : String(err) },
        });
        finished = true;
        signal();
      });

    try {
      while (true) {
        while (queue.length) yield queue.shift() as AgentEvent;
        if (finished) {
          while (queue.length) yield queue.shift() as AgentEvent;
          return;
        }
        const { promise, resolve } = Promise.withResolvers<void>();
        wake = resolve;
        await promise;
      }
    } finally {
      this.#onUpdate = undefined;
    }
  }

  async stop(_reason: string): Promise<void> {
    if (this.#conn && this.#sessionId) {
      await this.#conn.cancel({ sessionId: this.#sessionId }).catch(() => undefined);
    }
  }

  async status(): Promise<{ healthy: boolean; detail?: string }> {
    const alive = !!this.#child && this.#child.exitCode === null && !this.#child.killed;
    return alive ? { healthy: true } : { healthy: false, detail: "acp process not running" };
  }

  /** Terminate the child process. Not part of CodingAgent; called by the host. */
  dispose(): void {
    this.#child?.kill();
    this.#child = undefined;
    this.#conn = undefined;
    this.#sessionId = undefined;
  }

  /** Resolve a path and confine it to the session cwd. */
  #scoped(path: string): string {
    const abs = resolvePath(this.#cwd, path);
    if (abs !== this.#cwd && !abs.startsWith(this.#cwd + "/")) {
      throw new Error(`acp fs: path escapes cwd: ${path}`);
    }
    return abs;
  }
}

// ── ACP session/update -> AgentEvent mapping ─────────────────────────────────

function mapUpdate(update: Update, messageId: string, nextSeq: () => number): AgentEvent | null {
  switch (update.sessionUpdate) {
    case "agent_message_chunk": {
      const text = update.content.type === "text" ? update.content.text : undefined;
      return text === undefined
        ? null
        : { kind: "token", messageId, seq: nextSeq(), payload: { text } };
    }
    case "agent_thought_chunk": {
      const text = update.content.type === "text" ? update.content.text : undefined;
      return text === undefined
        ? null
        : { kind: "reasoning", messageId, seq: nextSeq(), payload: { detail: text } };
    }
    case "tool_call":
      return {
        kind: "tool_call",
        messageId,
        seq: nextSeq(),
        payload: { name: update.title ?? update.kind ?? "tool", toolCallId: update.toolCallId, status: update.status },
      };
    case "tool_call_update":
      return {
        kind: "tool_result",
        messageId,
        seq: nextSeq(),
        payload: { toolCallId: update.toolCallId, status: update.status },
      };
    default:
      return null; // plan, available_commands_update, usage_update, user_message_chunk, …
  }
}
