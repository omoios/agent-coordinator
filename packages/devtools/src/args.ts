import type { Flags } from "./types.js";

export interface ParsedArgs {
  readonly command?: string;
  readonly flags: Flags;
  readonly help: boolean;
  readonly unknown: string[];
}

const FLAG_ALIASES: Record<string, keyof Flags | "help"> = {
  "--dry-run": "dryRun",
  "-n": "dryRun",
  "--volumes": "volumes",
  "--stop-db": "stopDb",
  "--yes": "yes",
  "-y": "yes",
  "--help": "help",
  "-h": "help",
};

/** Pure, total argv parser (argv already sliced past `node script`). */
export function parseArgs(argv: readonly string[]): ParsedArgs {
  const flags: { -readonly [K in keyof Flags]: Flags[K] } = {
    dryRun: false,
    volumes: false,
    stopDb: false,
    yes: false,
  };
  let help = false;
  let command: string | undefined;
  const unknown: string[] = [];

  for (const arg of argv) {
    if (arg.startsWith("-")) {
      const key = FLAG_ALIASES[arg];
      if (key === "help") help = true;
      else if (key) flags[key] = true;
      else unknown.push(arg);
    } else if (command === undefined) {
      command = arg;
    } else {
      unknown.push(arg);
    }
  }

  return { command, flags, help, unknown };
}

export const HELP = `acdev — local dev environment for Postgres (pg0) + LiteLLM

Usage:
  acdev <command> [flags]

Commands:
  up               Start pg0 + LiteLLM, run migrations, print next steps
  down             Stop the LiteLLM stack (pg0 stays up unless --stop-db)
  verify           Prove Postgres + LiteLLM are healthy and answering
  provision-prod   Print the Neon + Hyperdrive production runbook (no resources created)

Flags:
  -n, --dry-run    Print the plan and exit; run nothing
      --volumes    down: also drop the LiteLLM data volume
      --stop-db    down: also stop the pg0 instance
  -y, --yes        Skip confirmation prompts
  -h, --help       Show this help

Examples:
  acdev up
  acdev verify
  acdev down --volumes
  acdev provision-prod
`;
