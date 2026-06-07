/**
 * ACP JSON-RPC HARNESS — point it at ANY ACP-speaking agent binary and watch the
 * raw JSON-RPC chat protocol over stdio. No control plane, no sandbox, no WS —
 * just our AcpClient ⇄ the agent, with every message printed.
 *
 *   npx tsx scripts/acp-harness.ts opencode                      # registry name
 *   npx tsx scripts/acp-harness.ts omp                           # → omp acp
 *   npx tsx scripts/acp-harness.ts --cmd "gemini --experimental-acp"
 *   npx tsx scripts/acp-harness.ts omp --prompt "say hi in three words"
 *   npx tsx scripts/acp-harness.ts --list
 *
 * Swap the agent by name (registry) or raw --cmd. The lifecycle is identical for
 * every ACP agent: initialize → session/new → session/prompt → session/update* →
 * result.
 */
import { type AcpFrameTap } from "../src/lib/agent/acp-agent";
import { ACP_AGENTS, buildAcpAgent, resolveAcpAgent } from "../src/lib/agent/acp-registry";

interface Args {
  selector?: string;
  cmd?: string;
  prompt: string;
  list: boolean;
  compact: boolean;
  model?: string;
  user?: string;
}

function parseArgs(argv: string[]): Args {
  const out: Args = { prompt: "Reply with exactly: hello there friend", list: false, compact: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--list") out.list = true;
    else if (a === "--compact") out.compact = true;
    else if (a === "--cmd") out.cmd = argv[++i];
    else if (a === "--model") out.model = argv[++i];
    else if (a === "--prompt") out.prompt = argv[++i];
    else if (a === "--user") out.user = argv[++i];
    else if (!a.startsWith("--") && !out.selector) out.selector = a;
  }
  return out;
}

function makeTap(compact: boolean): AcpFrameTap {
  return (dir, message) => {
    const m = message as Record<string, unknown>;
    const id = m.id !== undefined ? ` id=${String(m.id)}` : "";
    const label =
      typeof m.method === "string"
        ? ` ${m.method}`
        : "result" in m
          ? " (result)"
          : "error" in m
            ? " (error)"
            : "";
    if (compact) {
      // One line per frame: header + a truncated body preview. Always surface
      // _meta (the identity bag) since it's the interesting bit and easily clipped.
      const params = m.params as { update?: { sessionUpdate?: string }; _meta?: unknown } | undefined;
      const kind = params?.update?.sessionUpdate ? ` ${params.update.sessionUpdate}` : "";
      const meta = params?._meta !== undefined ? `  _meta=${JSON.stringify(params._meta)}` : "";
      const body = JSON.stringify(m.params ?? m.result ?? m.error ?? {});
      const preview = body.length > 120 ? `${body.slice(0, 120)}…` : body;
      console.log(`${dir}${id}${label}${kind}  ${preview}${meta}`);
      return;
    }
    console.log(`\n${dir}${id}${label}`);
    console.log(JSON.stringify(m, null, 2));
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.list || (!args.selector && !args.cmd)) {
    console.log("Registered ACP agents (npx tsx scripts/acp-harness.ts <name>):\n");
    for (const [name, spec] of Object.entries(ACP_AGENTS)) {
      console.log(`  ${name.padEnd(14)} ${spec.command} ${spec.args.join(" ")}${spec.about ? `   — ${spec.about}` : ""}`);
    }
    console.log("\nOr a raw command:  --cmd \"<bin> <args…>\"");
    console.log("Custom prompt:     --prompt \"<text>\"");
    console.log("Compact one-liner: --compact");
    if (!args.list) process.exitCode = 1;
    return;
  }

  const spec = resolveAcpAgent(args.cmd ?? args.selector!);
  const cwd = process.cwd();

  console.log(`═══ ACP harness → ${spec.command} ${spec.args.join(" ")}  (cwd ${cwd}) ═══`);

  const agent = buildAcpAgent(spec, { cwd, model: args.model, userId: args.user, tap: makeTap(args.compact) });

  // startSession → initialize + session/new (tapped); the handle is ignored by AcpAgent.
  await agent.startSession({ provider: "harness", sandboxId: "harness", providerObjectId: "harness" });

  console.log(`\n─── prompt: ${JSON.stringify(args.prompt)} ───`);
  let reply = "";
  for await (const ev of agent.prompt({ content: args.prompt, model: null, messageId: "m1" })) {
    if (ev.kind === "token" && typeof ev.payload?.text === "string") reply += ev.payload.text;
  }

  console.log(`\n═══ reply: ${JSON.stringify(reply.trim())} ═══`);
  await agent.stop("done");
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((err) => {
    console.error("ACP HARNESS FAILED:", (err as Error)?.message ?? err);
    process.exit(1);
  });
