// Thin wrapper around the oh-my-pi SDK. This is the ONLY file that touches
// @oh-my-pi/pi-coding-agent — everything else is harness-agnostic. When you port
// the autodiscovery logic into the control plane (OpenCode + Modal), you replace
// this file and keep detect.ts / builder.ts / verify.ts / run.ts unchanged.
//
// Surface confirmed against @oh-my-pi/pi-coding-agent@15.8.0 dist/types:
//   • createAgentSession({ cwd, modelPattern, autoApprove, ... })  (sdk.d.ts)
//   • session.prompt(text): Promise<void>  — event-driven, returns no text
//   • session.messages: AgentMessage[]     — read the turn's assistant output here
import {
  ModelRegistry,
  SessionManager,
  createAgentSession,
  discoverAuthStorage,
} from "@oh-my-pi/pi-coding-agent";

export type AgentRunner = (prompt: string) => Promise<string>;

export async function createRunner(opts: {
  cwd: string;
  model?: string;
}): Promise<AgentRunner> {
  const auth = await discoverAuthStorage();
  const models = new ModelRegistry(auth);
  await models.refresh();

  const { session } = await createAgentSession({
    cwd: opts.cwd,
    authStorage: auth,
    modelRegistry: models,
    sessionManager: SessionManager.inMemory(),
    // Raw "provider/model" string (e.g. "zai-coding-plan/glm-4.6"), resolved after
    // load. Leave unset to fall back to settings — but never to a hardcoded default.
    modelPattern: opts.model,
    // Headless: no TUI to approve tool calls, so auto-approve read/bash/find/etc.
    // The container boundary, not tool approval, is what contains this run.
    autoApprove: true,
    // LSP warmup is dead weight for command detection; skip it for a faster start.
    enableLsp: false,
  });

  return async (prompt: string): Promise<string> => {
    const start = session.messages.length;
    await session.prompt(prompt);
    return assistantTextSince(session.messages, start);
  };
}

// Concatenate the text blocks of every assistant message produced since `start`
// (a turn may interleave tool calls and text). prompt() resolves when the turn is
// complete in non-streaming mode, so the new tail is exactly this turn's output.
function assistantTextSince(
  messages: ReadonlyArray<{ role?: string; content?: unknown }>,
  start: number,
): string {
  const out: string[] = [];
  for (const message of messages.slice(start)) {
    if (message?.role !== "assistant" || !Array.isArray(message.content)) continue;
    for (const block of message.content as Array<{ type?: string; text?: string }>) {
      if (block?.type === "text" && typeof block.text === "string") out.push(block.text);
    }
  }
  return out.join("\n").trim();
}
