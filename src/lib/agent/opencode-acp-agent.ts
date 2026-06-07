/**
 * OpenCode preset for the generic ACP agent.
 *
 * This is the drizzle-style composition: the generic AcpAgent does all the ACP
 * work; here we just inject the OpenCode transport driver (`opencode acp` over
 * stdio). Driving a different ACP agent is the same one-liner with a different
 * transport, e.g.:
 *
 *   new AcpAgent({ name: "gemini-acp", cwd,
 *                  transport: spawnAcpTransport("gemini", ["--experimental-acp"], cwd) })
 *
 * Node-runtime only (spawns a child process) — wire via create-local-controller.
 */
import { AcpAgent, spawnAcpTransport, type AcpAgentDeps } from "./acp-agent";

export interface OpenCodeAcpOptions {
  /** Binary to spawn. Default "opencode". */
  command?: string;
  /** Args. Default ["acp"]. */
  args?: string[];
  /** Working directory. Default process.cwd(). */
  cwd?: string;
  /** Client-behavior overrides (auto-approve, fs). */
  policy?: AcpAgentDeps["policy"];
}

/** Compose the generic AcpAgent with the OpenCode `acp` transport. */
export function openCodeAcpAgent(opts: OpenCodeAcpOptions = {}): AcpAgent {
  const cwd = opts.cwd ?? process.cwd();
  return new AcpAgent({
    name: "opencode-acp",
    cwd,
    transport: spawnAcpTransport(opts.command ?? "opencode", opts.args ?? ["acp"], cwd),
    policy: opts.policy,
  });
}
