/**
 * FakeBridge — in-memory `SandboxBridge` (the registry slot + a usable test
 * double). Drives the injected agent on `prompt`, forwards events with
 * run-monotonic seq + ackId for critical events, and tracks pending acks. It does
 * NOT do real WS / reconnect / backoff — that behavior lives in `LocalSandboxBridge`
 * and is what the shared protocol-conformance contract exercises (Epic-04 S2).
 * This proves the slot and lets tests drive the bridge with a fake transport.
 */
import type { AgentEvent } from "../../agent/coding-agent";
import { BRIDGE_PROTOCOL } from "../../../schemas/bridge-protocol.generated";
import type {
  BridgeEventType,
  BridgeOutbound,
  ControlInbound,
  SandboxBridge,
  SandboxBridgeDeps,
} from "./bridge";

const CRITICAL = new Set<string>(BRIDGE_PROTOCOL.critical_events);

export class FakeBridge implements SandboxBridge {
  readonly #deps: SandboxBridgeDeps;
  readonly #pending = new Map<string, BridgeOutbound>();
  #seq = 0;
  #connected = false;
  #stopped = false;

  constructor(deps: SandboxBridgeDeps) {
    this.#deps = deps;
  }

  async run(): Promise<void> {
    const { transport, identity } = this.#deps;
    transport.onCommand((cmd) => this.#handle(cmd));
    transport.onClose((info) => this.#onClose(info));
    await transport.connect();
    this.#connected = true;
    await transport.send({ type: "ready", sandboxId: identity.sandboxId });
  }

  /** Reconnect + re-flush un-ack'd criticals — at-least-once survives a drop.
   *  (The DO dedupes by ackId, so duplicate-on-wire is expected & correct.) */
  async #onClose(_info: { code: number }): Promise<void> {
    this.#connected = false;
    if (this.#stopped) return;
    const { transport, identity } = this.#deps;
    await transport.connect();
    this.#connected = true;
    await transport.send({ type: "ready", sandboxId: identity.sandboxId });
    for (const frame of this.#pending.values()) {
      await transport.send(frame);
    }
  }

  async stop(reason: string): Promise<void> {
    this.#stopped = true;
    await this.#deps.agent.stop(reason);
    await this.#deps.transport.close();
    this.#connected = false;
  }

  status(): { connected: boolean; pendingAcks: number } {
    return { connected: this.#connected, pendingAcks: this.#pending.size };
  }

  async #handle(cmd: ControlInbound): Promise<void> {
    switch (cmd.type) {
      case "ack":
        this.#pending.delete(String((cmd as { ackId?: unknown }).ackId ?? ""));
        return;
      case "stop":
      case "shutdown":
        await this.#deps.agent.stop(String((cmd as { reason?: unknown }).reason ?? cmd.type));
        return;
      case "prompt": {
        const content = String((cmd as { content?: unknown }).content ?? "");
        const messageId = String((cmd as { messageId?: unknown }).messageId ?? "");
        const model = ((cmd as { model?: unknown }).model ?? null) as string | null;
        for await (const ev of this.#deps.agent.prompt({ content, model, messageId })) {
          await this.#forward(ev);
        }
        return;
      }
      default:
        return; // file_put / push / snapshot / git_sync_complete / smoke_test — not modeled by the fake
    }
  }

  async #forward(ev: AgentEvent): Promise<void> {
    const seq = ++this.#seq; // run-monotonic (mirrors controller re-sequencing fix 629ee31)
    // Fake forwards the agent kind verbatim; the real bridge maps non-wire kinds
    // (e.g. tool_result) to protocol events in S3.
    const frame: BridgeOutbound = {
      type: ev.kind as BridgeEventType,
      sandboxId: this.#deps.identity.sandboxId,
      seq,
      messageId: ev.messageId,
      payload: ev.payload,
    };
    if (CRITICAL.has(ev.kind)) {
      const ackId = `${ev.kind}:${ev.messageId}`;
      frame.ackId = ackId;
      this.#pending.set(ackId, frame);
    }
    await this.#deps.transport.send(frame);
  }
}
