import type { SandboxHandle } from "../sandbox/provider";
import type { AgentEvent, CodingAgent } from "./coding-agent";

/**
 * Scripted, deterministic CodingAgent for controller and unit tests.
 *
 * `prompt()` yields the injected script events (with `messageId` set to the
 * prompt call's `messageId`); a synthetic `execution_complete` is appended ONLY
 * if the script does not already end in a terminal (`execution_complete`|`error`),
 * so a healthy run always emits exactly one terminal.
 * No OpenCode or agent runtime is needed.
 *
 * @example
 * ```ts
 * const agent = new FakeCodingAgent([
 *   { kind: "token", messageId: "", seq: 1, payload: { text: "hello" } },
 * ]);
 * for await (const ev of agent.prompt({ content: "", model: null, messageId: "m1" })) {
 *   console.log(ev.kind, ev.seq);
 * }
 * ```
 */
export class FakeCodingAgent implements CodingAgent {
  readonly name = "fake";

  private script: readonly AgentEvent[];
  private sessionCounter = 0;
  constructor(script?: readonly AgentEvent[]) {
    this.script = script ? [...script] : [];
  }

  async startSession(_handle: SandboxHandle): Promise<{ agentSessionId: string }> {
    return { agentSessionId: `fake-session-${++this.sessionCounter}` };
  }

  async *prompt(input: {
    content: string;
    model: string | null;
    messageId: string;
  }): AsyncIterable<AgentEvent> {
    let lastSeq = 0;
    let lastKind: AgentEvent["kind"] | null = null;
    for (const event of this.script) {
      yield { ...event, messageId: input.messageId };
      lastSeq = event.seq;
      lastKind = event.kind;
    }

    // Guarantee EXACTLY ONE terminal: only synthesize execution_complete when
    // the script did not already end in a terminal event.
    if (lastKind !== "execution_complete" && lastKind !== "error") {
      yield {
        kind: "execution_complete",
        messageId: input.messageId,
        seq: lastSeq + 1,
        payload: {},
      };
    }
  }

  async stop(_reason: string): Promise<void> {
    // No-op for the fake agent.
  }

  async status(): Promise<{ healthy: boolean; detail?: string }> {
    return { healthy: true };
  }
}
