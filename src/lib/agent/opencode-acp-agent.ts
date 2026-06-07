/**
 * OpenCodeAcpAgent — CodingAgent that drives `opencode acp` over stdio JSON-RPC
 * (Agent Client Protocol v1). The clean alternative to the SSE adapter: native
 * ACP means no SSE parsing, no delta-throttle, no 10-flake bridge — we consume
 * `session/update` notifications and map them straight to AgentEvents.
 *
 * Empirically validated against OpenCode 1.16.2 (scripts/acp-spike.mjs):
 *   initialize -> session/new -> session/prompt -> session/update* -> {stopReason}
 *
 * Mapping (ACP session/update.sessionUpdate -> AgentEvent.kind):
 *   agent_message_chunk -> token       agent_thought_chunk -> reasoning
 *   tool_call            -> tool_call   tool_call_update    -> tool_result
 *   session/prompt resp  -> execution_complete (carries stopReason)
 *
 * RUNTIME BOUNDARY: spawns a child process (node:child_process), so this is a
 * Node-runtime adapter — wire it via create-local-controller.ts, never the DO.
 * Determinism: no Date.now / Math.random / uuid here — ids come from OpenCode,
 * seq is a per-prompt counter (R33-clean).
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { AgentEvent, CodingAgent } from "./coding-agent";
import type { SandboxHandle } from "../sandbox/provider";

interface JsonRpc {
  jsonrpc: "2.0";
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

export interface OpenCodeAcpOptions {
  /** Binary to spawn. Default "opencode". */
  command?: string;
  /** Args. Default ["acp"]. */
  args?: string[];
  /** Working directory for the agent session. */
  cwd?: string;
  /** Per-request timeout (initialize / session-new / prompt). Default 120s. */
  requestTimeoutMs?: number;
}

export class OpenCodeAcpAgent implements CodingAgent {
  readonly name = "opencode-acp";

  readonly #command: string;
  readonly #args: string[];
  readonly #cwd: string;
  readonly #requestTimeoutMs: number;

  #child?: ChildProcessWithoutNullStreams;
  #nextId = 1;
  #buf = "";
  #sessionId?: string;
  readonly #pending = new Map<number, { resolve: (r: JsonRpc) => void; reject: (e: Error) => void }>();
  /** Routes session/update notifications to the in-flight prompt(), if any. */
  #onUpdate?: (params: Record<string, unknown>) => void;

  constructor(opts: OpenCodeAcpOptions = {}) {
    this.#command = opts.command ?? "opencode";
    this.#args = opts.args ?? ["acp"];
    this.#cwd = opts.cwd ?? process.cwd();
    this.#requestTimeoutMs = opts.requestTimeoutMs ?? 120_000;
  }

  async startSession(_handle: SandboxHandle): Promise<{ agentSessionId: string }> {
    this.#spawn();
    await this.#request("initialize", {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } },
    });
    const res = await this.#request("session/new", { cwd: this.#cwd, mcpServers: [] });
    const sessionId = (res.result?.sessionId ?? res.result?.id) as string | undefined;
    if (!sessionId) throw new Error("opencode acp: session/new returned no sessionId");
    this.#sessionId = sessionId;
    return { agentSessionId: sessionId };
  }

  async *prompt(input: {
    content: string;
    model: string | null;
    messageId: string;
  }): AsyncIterable<AgentEvent> {
    if (!this.#sessionId) throw new Error("opencode acp: prompt before startSession");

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

    this.#onUpdate = (params) => {
      const ev = mapUpdate(params, input.messageId, () => (seq += 1));
      if (ev) push(ev);
    };

    // Fire the prompt; its response carries the terminal stopReason.
    this.#request("session/prompt", {
      sessionId: this.#sessionId,
      prompt: [{ type: "text", text: input.content }],
    })
      .then((res) => {
        push({
          kind: "execution_complete",
          messageId: input.messageId,
          seq: (seq += 1),
          payload: { stopReason: (res.result?.stopReason as string) ?? "end_turn" },
        });
        finished = true;
        signal();
      })
      .catch((err: Error) => {
        push({
          kind: "error",
          messageId: input.messageId,
          seq: (seq += 1),
          payload: { message: err.message },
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
    if (this.#child && this.#sessionId) {
      this.#notify("session/cancel", { sessionId: this.#sessionId });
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
    for (const { reject } of this.#pending.values()) reject(new Error("disposed"));
    this.#pending.clear();
  }

  // ── JSON-RPC plumbing ────────────────────────────────────────────────────

  #spawn(): void {
    if (this.#child) return;
    const child = spawn(this.#command, this.#args, {
      cwd: this.#cwd,
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d: string) => this.#onData(d));
    child.on("exit", () => {
      for (const { reject } of this.#pending.values()) reject(new Error("acp process exited"));
      this.#pending.clear();
    });
    this.#child = child;
  }

  #onData(chunk: string): void {
    this.#buf += chunk;
    let i: number;
    while ((i = this.#buf.indexOf("\n")) >= 0) {
      const line = this.#buf.slice(0, i).trim();
      this.#buf = this.#buf.slice(i + 1);
      if (!line) continue;
      let msg: JsonRpc;
      try {
        msg = JSON.parse(line) as JsonRpc;
      } catch {
        continue; // ignore non-JSON (banner/log lines)
      }
      this.#handle(msg);
    }
  }

  #handle(msg: JsonRpc): void {
    // Response to one of our requests.
    if (msg.id != null && (msg.result !== undefined || msg.error !== undefined)) {
      const pending = this.#pending.get(msg.id);
      if (!pending) return;
      this.#pending.delete(msg.id);
      if (msg.error) pending.reject(new Error(`acp error ${msg.error.code}: ${msg.error.message}`));
      else pending.resolve(msg);
      return;
    }
    // Notification from the agent.
    if (msg.method && msg.id == null) {
      if (msg.method === "session/update" && msg.params) this.#onUpdate?.(msg.params);
      return;
    }
    // Request FROM the agent TO us (permission / fs). Minimal: decline so the
    // protocol never hangs. (TODO: real permission + fs handling for tool use.)
    if (msg.method && msg.id != null) {
      this.#send({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32601, message: `client does not implement ${msg.method}` },
      });
    }
  }

  #request(method: string, params: Record<string, unknown>): Promise<JsonRpc> {
    const id = this.#nextId++;
    const { promise, resolve, reject } = Promise.withResolvers<JsonRpc>();
    this.#pending.set(id, { resolve, reject });
    const timer = setTimeout(() => {
      if (this.#pending.delete(id)) reject(new Error(`acp ${method} timed out`));
    }, this.#requestTimeoutMs);
    void promise.finally(() => clearTimeout(timer));
    this.#send({ jsonrpc: "2.0", id, method, params });
    return promise;
  }

  #notify(method: string, params: Record<string, unknown>): void {
    this.#send({ jsonrpc: "2.0", method, params });
  }

  #send(obj: JsonRpc): void {
    this.#child?.stdin.write(JSON.stringify(obj) + "\n");
  }
}

// ── ACP session/update -> AgentEvent mapping ─────────────────────────────────

function mapUpdate(
  params: Record<string, unknown>,
  messageId: string,
  nextSeq: () => number,
): AgentEvent | null {
  const update = params.update as Record<string, unknown> | undefined;
  if (!update) return null;
  const kind = update.sessionUpdate as string | undefined;
  const text = textOf(update.content);

  switch (kind) {
    case "agent_message_chunk":
      return text === undefined ? null : { kind: "token", messageId, seq: nextSeq(), payload: { text } };
    case "agent_thought_chunk":
      return text === undefined ? null : { kind: "reasoning", messageId, seq: nextSeq(), payload: { detail: text } };
    case "tool_call":
      return { kind: "tool_call", messageId, seq: nextSeq(), payload: { name: String(update.title ?? update.kind ?? "tool"), args: update.rawInput ?? {} } };
    case "tool_call_update":
      return { kind: "tool_result", messageId, seq: nextSeq(), payload: { result: update.status ?? "", raw: update } };
    default:
      return null; // available_commands_update, usage_update, plan, etc. — ignored
  }
}

function textOf(content: unknown): string | undefined {
  if (!content || typeof content !== "object") return undefined;
  const c = content as Record<string, unknown>;
  return typeof c.text === "string" ? c.text : undefined;
}
