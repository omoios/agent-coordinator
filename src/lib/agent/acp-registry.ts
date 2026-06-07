/**
 * Known ACP-speaking agent binaries, by short name. This is the pick-list for the
 * JSON-RPC harness (scripts/acp-harness.ts) and any other ACP entry point —
 * `spawnAcpTransport(command, args, cwd)` drives any of them identically.
 *
 * Add an entry to register a new agent; or pass a raw command to the harness
 * (`--cmd "<bin> <args…>"`) for anything not listed. Nothing here is load-bearing
 * — it's a convenience table of defaults.
 */

export interface AcpAgentSpec {
  command: string;
  args: string[];
  /** One-line description for `--list`. */
  about?: string;
}

/** Static lookup table → Record (not Map): fixed string keys, no runtime mutation. */
export const ACP_AGENTS: Record<string, AcpAgentSpec> = {
  opencode: { command: "opencode", args: ["acp"], about: "OpenCode ACP (stdio)" },
  omp: { command: "omp", args: ["acp"], about: "oh-my-openagent ACP (stdio)" },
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
