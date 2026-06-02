import type { Flags } from "./types.js";

export interface ParsedArgs {
  /** The positional target, or undefined if none was given. */
  readonly target?: string;
  readonly flags: Flags;
  /** True when `--help`/`-h` was requested. */
  readonly help: boolean;
  /** Unknown flags encountered (caller decides how to surface these). */
  readonly unknown: string[];
}

const FLAG_ALIASES: Record<string, keyof Flags | "help"> = {
  "--dry-run": "dryRun",
  "-n": "dryRun",
  "--migrate": "migrate",
  "--skip-build": "skipBuild",
  "--skip-preflight": "skipPreflight",
  "--yes": "yes",
  "-y": "yes",
  "--help": "help",
  "-h": "help",
};

/**
 * Parse argv (already sliced past `node script`). Pure and total: returns the
 * first positional as `target`, recognised boolean flags, and a list of
 * anything unrecognised. No throwing — the caller renders errors.
 */
export function parseArgs(argv: readonly string[]): ParsedArgs {
  const flags: { -readonly [K in keyof Flags]: Flags[K] } = {
    dryRun: false,
    migrate: false,
    skipBuild: false,
    skipPreflight: false,
    yes: false,
  };
  let help = false;
  let target: string | undefined;
  const unknown: string[] = [];

  for (const arg of argv) {
    if (arg.startsWith("-")) {
      const key = FLAG_ALIASES[arg];
      if (key === "help") {
        help = true;
      } else if (key) {
        flags[key] = true;
      } else {
        unknown.push(arg);
      }
    } else if (target === undefined) {
      target = arg;
    } else {
      unknown.push(arg);
    }
  }

  return { target, flags, help, unknown };
}

export const HELP = `acdeploy — deploy agent-coordinator units alongside Void + Modal

Usage:
  acdeploy <target> [flags]

Targets:
  control-plane   Cloudflare Worker (wrangler deploy)
  modal           Modal data plane — open-inspect image (billable build)
  chat            Chat frontend (void deploy)
  all             control-plane → chat → modal (billable last)

Flags:
  -n, --dry-run        Print the plan and exit; run nothing
      --migrate        Run remote D1 migrations before the control-plane deploy
      --skip-build     Pass --skip-build through to \`void deploy\` (chat)
      --skip-preflight Skip prerequisite checks
  -y, --yes            Skip the confirmation prompt for billable steps
  -h, --help           Show this help

Examples:
  acdeploy all --dry-run
  acdeploy control-plane --migrate
  acdeploy chat --skip-build
  acdeploy modal --yes
`;
