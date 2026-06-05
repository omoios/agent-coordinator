import type { SandboxHandle } from "../sandbox/provider";
import type { AgentEvent, CodingAgent } from "./coding-agent";

/**
 * CodingAgent that echoes the prompt content as token events — each word
 * becomes a token, followed by step_finish + execution_complete.
 *
 * No real LLM, no sandbox, no network. Pure local feedback loop for
 * controller-mode development and testing: send a message, watch it stream
 * back word-by-word through the DO's broadcast path.
 */
export class EchoCodingAgent implements CodingAgent {
  readonly name = "echo";

  private sessionCounter = 0;

  async startSession(
    _handle: SandboxHandle,
  ): Promise<{ agentSessionId: string }> {
    return { agentSessionId: `echo-session-${++this.sessionCounter}` };
  }

  async *prompt(input: {
    content: string;
    model: string | null;
    messageId: string;
  }): AsyncIterable<AgentEvent> {
    const words = input.content.trim().split(/\s+/);
    let seq = 0;

    for (const word of words) {
      yield {
        kind: "token",
        messageId: input.messageId,
        seq: ++seq,
        payload: { text: word + " " },
      };
    }

    yield {
      kind: "step_finish",
      messageId: input.messageId,
      seq: ++seq,
      payload: {},
    };

    yield {
      kind: "execution_complete",
      messageId: input.messageId,
      seq: ++seq,
      payload: {},
    };
  }

  async stop(_reason: string): Promise<void> {
    // No-op — the echo agent has no persistent state to tear down.
  }

  async status(): Promise<{ healthy: boolean; detail?: string }> {
    return { healthy: true };
  }
}
