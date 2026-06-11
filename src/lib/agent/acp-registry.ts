/**
 * Known ACP-speaking agent binaries, by short name. This is the pick-list for the
 * JSON-RPC harness (scripts/acp-harness.ts) and any other ACP entry point —
 * `spawnAcpTransport(command, args, cwd)` drives any of them identically.
 *
 * Add an entry to register a new agent; or pass a raw command to the harness
 * (`--cmd "<bin> <args…>"`) for anything not listed. Nothing here is load-bearing
 * — it's a convenience table of defaults.
 */
import {
  AcpAgent,
  spawnAcpTransport,
  tapAcpTransport,
  type AcpFrameTap,
} from "./acp-agent";

/** The primary ACP agent when none is specified (env ACP_AGENT overrides). */
export const DEFAULT_ACP_AGENT = "omp";

export interface AcpAgentSpec {
  command: string;
  args: string[];
  /** One-line description for `--list`. */
  about?: string;
  /** ACP auth method to invoke before newSession (loads provider creds for some agents). */
  authMethodId?: string;
  /** Default model id to select via setSessionConfigOption (provider must be authed). */
  model?: string;
}

/** Static lookup table → Record (not Map): fixed string keys, no runtime mutation. */
export const ACP_AGENTS: Record<string, AcpAgentSpec> = {
  opencode: { command: "opencode", args: ["acp"], about: "OpenCode ACP (stdio)" },
  omp: {
    command: "omp",
    args: ["acp"],
    about: "oh-my-openagent ACP (stdio)",
    authMethodId: "agent",
    model: "zai/glm-5-turbo",
  },
  gemini: { command: "gemini", args: ["--experimental-acp"], about: "Gemini CLI experimental ACP" },
  "claude-code": { command: "claude-code", args: ["acp"], about: "Claude Code ACP (if supported)" },
};
/**
 * Resolve an agent spec from a registry name or a raw command line.
 * `selector` is either a known name ("omp") or a raw command ("omp acp",
 * "gemini --experimental-acp"). Registry names win; otherwise the string is
 * split on whitespace into command + args.
 */
export function resolveAcpAgent(selector: string): AcpAgentSpec {
  const known = ACP_AGENTS[selector];
  if (known) return known;
  const parts = selector.trim().split(/\s+/);
  if (parts.length === 0 || parts[0] === "") {
    throw new Error(`empty ACP agent selector`);
  }
  return { command: parts[0], args: parts.slice(1) };
}

/**
 * Build a ready CodingAgent from a spec — the one construction path shared by the
 * harness and the sandbox runtime. `model` overrides the spec default; `userId`
 * is the run owner stamped onto prompt `_meta` (set by the control plane, never
 * derived by the agent); `tap` (harness only) prints every ACP JSON-RPC frame.
 */
export function buildAcpAgent(
  spec: AcpAgentSpec,
  opts: { cwd: string; model?: string; userId?: string; tap?: AcpFrameTap },
): AcpAgent {
  const base = spawnAcpTransport(spec.command, spec.args, opts.cwd);
  return new AcpAgent({
    name: `${spec.command}-acp`,
    cwd: opts.cwd,
    authMethodId: spec.authMethodId,
    model: opts.model ?? spec.model,
    userId: opts.userId,
    transport: opts.tap ? tapAcpTransport(base, opts.tap) : base,
  });
}
