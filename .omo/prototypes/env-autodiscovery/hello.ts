// Smoke test: prove @oh-my-pi/pi-coding-agent runs on this machine.
//   1. discover auth + refresh the model registry
//   2. print which models actually have auth configured
//   3. drive ONE real prompt through a session and print the reply
//
//   OMP_MODEL=zai-coding-plan/glm-4.6 bun run hello.ts
import {
  ModelRegistry,
  SessionManager,
  createAgentSession,
  discoverAuthStorage,
} from "@oh-my-pi/pi-coding-agent";

function log(message: string): void {
  process.stdout.write(`${message}\n`);
}

async function main(): Promise<void> {
  const auth = await discoverAuthStorage();
  const models = new ModelRegistry(auth);
  await models.refresh();

  const available = models.getAvailable();
  log(`▸ providers discovered: ${models.getDiscoverableProviders().join(", ") || "(none)"}`);
  log(`▸ models with auth configured (${available.length}):`);
  for (const model of available.slice(0, 40)) {
    log(`    ${(model as { provider?: string }).provider}/${(model as { id?: string }).id}`);
  }

  if (available.length === 0) {
    log("✗ no authed models — set up a provider (never default to Anthropic) and retry.");
    return;
  }

  const pattern = process.env.OMP_MODEL;
  log(`\n▸ creating a session${pattern ? ` (model: ${pattern})` : " (default model)"} …`);

  const { session } = await createAgentSession({
    cwd: process.cwd(),
    authStorage: auth,
    modelRegistry: models,
    sessionManager: SessionManager.inMemory(),
    modelPattern: pattern,
    autoApprove: true,
    enableLsp: false,
    enableMCP: false,
  });

  const start = session.messages.length;
  log("▸ prompting: \"Reply with exactly: hello world\"");
  await session.prompt("Reply with exactly the two words: hello world. No punctuation, nothing else.");

  const reply = session.messages
    .slice(start)
    .filter((m) => (m as { role?: string }).role === "assistant")
    .flatMap((m) => ((m as { content?: unknown }).content as Array<{ type?: string; text?: string }>) ?? [])
    .filter((b) => b?.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("\n")
    .trim();

  log(`\n◀ reply: ${JSON.stringify(reply)}`);
  log(reply.toLowerCase().includes("hello world") ? "✓ oh-my-pi works on this machine." : "⚠ got a reply, but not the expected text.");
}

main().catch((error) => {
  process.stderr.write(`${(error as Error)?.stack ?? String(error)}\n`);
  process.exit(1);
});
