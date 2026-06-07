/**
 * AcpAgent — a GENERIC CodingAgent for ANY Agent Client Protocol agent
 * (OpenCode, Gemini CLI, Claude Code, Zed agents). The agent-specific part is
 * injected as a TRANSPORT, drizzle-style:
 *
 *   drizzle(pgClient)                          // inject a DB driver
 *   new AcpAgent({ transport: spawnAcpTransport("opencode", ["acp"], cwd) })
 *
 * Everything else — initialize/newSession/prompt lifecycle, the Client handler
 * (permission + fs), and the session/update -> AgentEvent mapping — is pure ACP
 * and identical across agents. Swap the transport (spawn a different binary,
 * dial a socket) to drive a different agent; override `policy` or `mapUpdate`
 * for agent-specific quirks.
 *
 * RUNTIME BOUNDARY: the SDK + the spawn transport pull node APIs, so this is a
 * Node-runtime adapter — wire via create-local-controller.ts, never the Workers
 * DO. Determinism: no Date.now/Math.random/uuid (R33-clean); ids come from the
 * agent, seq is a per-prompt counter.
 */
import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";
import { resolve as resolvePath } from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import * as acp from "@agentclientprotocol/sdk";
import type { AgentEvent, CodingAgent } from "./coding-agent";
import type { SandboxHandle } from "../sandbox/provider";

type Update = acp.SessionNotification["update"];
type MapUpdate = (update: Update, messageId: string, nextSeq: () => number) => AgentEvent | null;

/** A live bidirectional ACP stream plus a teardown. */
export interface AcpConnection {
  stream: acp.Stream;
  dispose(): void;
}

/** The injected "driver": how to reach the agent (spawn, socket, …). */
export interface AcpTransport {
  open(): Promise<AcpConnection>;
}

/** Spawn-a-process transport — the common case for CLI ACP agents. */
export function spawnAcpTransport(command: string, args: string[], cwd: string): AcpTransport {
  return {
    async open() {
      const child = spawn(command, args, { cwd, stdio: ["pipe", "pipe", "inherit"] });
      const stream = acp.ndJsonStream(
        Writable.toWeb(child.stdin) as unknown as WritableStream<Uint8Array>,
        Readable.toWeb(child.stdout) as unknown as ReadableStream<Uint8Array>,
      );
      return {
        stream,
        dispose: () => {
          child.kill();
        },
      };
    },
  };
}

/** Observes every ACP JSON-RPC message crossing a transport, both directions. */
export type AcpFrameTap = (
  direction: "client→agent" | "agent→client",
  message: unknown,
) => void;

/**
 * Wrap a transport so every ACP JSON-RPC message is reported to `tap` as it
 * crosses the wire, without mutating it. Pure pass-through (TransformStream each
 * way) — the JSON-RPC inspector for any AcpTransport (spawn, socket, …).
 */
export function tapAcpTransport(inner: AcpTransport, tap: AcpFrameTap): AcpTransport {
  return {
    async open(): Promise<AcpConnection> {
      const conn = await inner.open();
      const outbound = new TransformStream<acp.AnyMessage, acp.AnyMessage>({
        transform(chunk, controller) {
          tap("client→agent", chunk);
          controller.enqueue(chunk);
        },
      });
      const inbound = new TransformStream<acp.AnyMessage, acp.AnyMessage>({
        transform(chunk, controller) {
          tap("agent→client", chunk);
          controller.enqueue(chunk);
        },
      });
      void outbound.readable.pipeTo(conn.stream.writable).catch(() => {});
      void conn.stream.readable.pipeTo(inbound.writable).catch(() => {});
      return {
        stream: { readable: inbound.readable, writable: outbound.writable },
        dispose: conn.dispose,
      };
    },
  };
}

/** Composable Client-side behavior. */
export interface AcpClientPolicy {
  /** Auto-approve tool-permission requests (autonomous server-side agent). */
  autoApprove: boolean;
  /** Service fs read/write requests against the real filesystem, scoped to cwd. */
  fs: boolean;
}

const DEFAULT_POLICY: AcpClientPolicy = { autoApprove: true, fs: true };

export interface AcpAgentDeps {
  /** Provider-neutral adapter name, e.g. "opencode-acp" | "gemini-acp". */
  name: string;
  /** The injected transport driver. */
  transport: AcpTransport;
  /** Working directory advertised to the agent and used to scope fs access. */
  cwd: string;
  /** Optional Client-behavior overrides. */
  policy?: Partial<AcpClientPolicy>;
  /** Optional mapping override for agent-specific session/update shapes. */
  mapUpdate?: MapUpdate;
  /**
   * ACP auth method to invoke between `initialize` and `newSession`. Some agents
   * (e.g. omp) only load their provider credentials after an explicit
   * `authenticate`; others (opencode) load lazily and need none. Only called if
   * the agent actually advertises this id in its initialize response.
   */
  authMethodId?: string;
  /**
   * Model id to select via `setSessionConfigOption` after `newSession` — the
   * same thing a GUI ACP client (Zed) does from its model picker. Without it the
   * agent falls back to its first-available model, which may have no credentials.
   */
  model?: string;
  /**
   * Run owner — stamped onto every prompt's ACP `_meta` as `{ userId }`. The
   * control plane sets this from the authenticated principal; the agent never
   * derives it. Absent → no `_meta` (no phantom identity).
   */
  userId?: string;
}

export class AcpAgent implements CodingAgent {
  readonly name: string;

  readonly #transport: AcpTransport;
  readonly #cwd: string;
  readonly #policy: AcpClientPolicy;
  readonly #mapUpdate: MapUpdate;
  readonly #authMethodId?: string;
  readonly #model?: string;
  readonly #userId?: string;

  #conn?: acp.ClientSideConnection;
  #dispose?: () => void;
  #sessionId?: string;
  #onUpdate?: (update: Update) => void;

  constructor(deps: AcpAgentDeps) {
    this.name = deps.name;
    this.#transport = deps.transport;
    this.#cwd = deps.cwd;
    this.#policy = { ...DEFAULT_POLICY, ...deps.policy };
    this.#mapUpdate = deps.mapUpdate ?? mapAcpSessionUpdate;
    this.#authMethodId = deps.authMethodId;
    this.#model = deps.model;
    this.#userId = deps.userId;
  }

  async startSession(_handle: SandboxHandle): Promise<{ agentSessionId: string }> {
    if (this.#dispose) this.dispose(); // clean restart — never leak a prior connection
    const conn = await this.#transport.open();
    this.#dispose = conn.dispose;

    const client: acp.Client = {
      sessionUpdate: async (params) => {
        if (params.sessionId === this.#sessionId) this.#onUpdate?.(params.update);
      },
      requestPermission: async (params) => {
        if (!this.#policy.autoApprove) return { outcome: { outcome: "cancelled" } };
        const allow =
          params.options.find((o) => o.kind === "allow_once" || o.kind === "allow_always") ??
          params.options[0];
        return allow
          ? { outcome: { outcome: "selected", optionId: allow.optionId } }
          : { outcome: { outcome: "cancelled" } };
      },
      ...(this.#policy.fs
        ? {
            readTextFile: async (params: acp.ReadTextFileRequest) => ({
              content: await readFile(scopedPath(this.#cwd, params.path), "utf8"),
            }),
            writeTextFile: async (params: acp.WriteTextFileRequest) => {
              await writeFile(scopedPath(this.#cwd, params.path), params.content, "utf8");
              return {};
            },
          }
        : {}),
    };

    this.#conn = new acp.ClientSideConnection(() => client, conn.stream);
    const initRes = await this.#conn.initialize({
      protocolVersion: acp.PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: this.#policy.fs, writeTextFile: this.#policy.fs } },
    });
    // Authenticate only when configured AND advertised — loads provider creds for
    // agents that gate the model behind it (omp), no-op for those that don't.
    if (this.#authMethodId && initRes.authMethods?.some((m) => m.id === this.#authMethodId)) {
      await this.#conn.authenticate({ methodId: this.#authMethodId });
    }
    const res = await this.#conn.newSession({ cwd: this.#cwd, mcpServers: [] });
    this.#sessionId = res.sessionId;
    // Select the model (Zed does this from its picker). Config id "model" is the
    // ACP convention; without it the agent uses its first-available default.
    if (this.#model) {
      await this.#conn.setSessionConfigOption({
        sessionId: res.sessionId,
        configId: "model",
        value: this.#model,
      });
    }
    return { agentSessionId: res.sessionId };
  }

  async *prompt(input: {
    content: string;
    model: string | null;
    messageId: string;
    meta?: Record<string, unknown>;
  }): AsyncIterable<AgentEvent> {
    const conn = this.#conn;
    const sessionId = this.#sessionId;
    if (!conn || !sessionId) throw new Error(`${this.name}: prompt before startSession`);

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
      const ev = this.#mapUpdate(update, input.messageId, () => (seq += 1));
      if (ev) push(ev);
    };

    // Per-turn sender identity (meta.userId) overrides the per-run owner (#userId)
    // when stamping ACP _meta; absent both → no _meta (no phantom identity).
    const turnUserId =
      typeof input.meta?.userId === "string" ? input.meta.userId : undefined;
    const effectiveUserId = turnUserId ?? this.#userId;

    conn
      .prompt({
        sessionId,
        prompt: [{ type: "text", text: input.content }],
        ...(effectiveUserId ? { _meta: { userId: effectiveUserId } } : {}),
      })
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
    const alive = !!this.#conn && !this.#conn.signal.aborted;
    return alive ? { healthy: true } : { healthy: false, detail: "acp connection closed" };
  }

  /** Tear down the transport. Not part of CodingAgent; called by the host. */
  dispose(): void {
    this.#dispose?.();
    this.#dispose = undefined;
    this.#conn = undefined;
    this.#sessionId = undefined;
  }
}

// ── Default ACP session/update -> AgentEvent mapping ─────────────────────────

export function mapAcpSessionUpdate(
  update: Update,
  messageId: string,
  nextSeq: () => number,
): AgentEvent | null {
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

function scopedPath(cwd: string, path: string): string {
  const abs = resolvePath(cwd, path);
  if (abs !== cwd && !abs.startsWith(cwd + "/")) {
    throw new Error(`acp fs: path escapes cwd: ${path}`);
  }
  return abs;
}
