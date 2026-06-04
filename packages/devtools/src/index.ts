#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { HELP, parseArgs } from "./args.js";
import { COMPOSE_FILE } from "./constants.js";
import { buildPlan, COMMANDS, isCommandName } from "./plan.js";
import {
  confirmDestructive,
  destructiveSummary,
  requiresConfirmation,
  runAction,
} from "./runner.js";
import type { Action, CommandName } from "./types.js";

function findRepoRoot(start: string): string {
  let dir = start;
  for (let i = 0; i < 16; i++) {
    if (existsSync(join(dir, "wrangler.jsonc"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error("could not locate repo root (no wrangler.jsonc in any ancestor)");
}

const ok = (cmd: string, args: string[]): boolean => {
  const r = spawnSync(cmd, args, { stdio: "ignore" });
  return !r.error && r.status === 0;
};

/** Cheap, command-specific prerequisites. Returns actionable failure strings. */
function preflight(command: CommandName, repoRoot: string): string[] {
  const fails: string[] = [];
  if (command === "up" || command === "down") {
    if (!ok("docker", ["info"]))
      fails.push("Docker daemon is not running. Start it (OrbStack: `orb start`).");
  }
  if (command === "up") {
    if (!ok("pg0", ["--version"]))
      fails.push(
        "pg0 not installed. Install: curl -fsSL https://raw.githubusercontent.com/vectorize-io/pg0/main/install.sh | bash",
      );
    if (!existsSync(join(repoRoot, COMPOSE_FILE)))
      fails.push(`Missing ${COMPOSE_FILE} — are you on the right branch?`);
  }
  return fails;
}

function printPlan(plan: Action[]): void {
  console.log("\nPlan:");
  plan.forEach((a, i) => {
    if (a.kind === "shell") {
      console.log(`  ${i + 1}. ${a.label}`);
      console.log(`       $ ${a.command} ${a.args.join(" ")}   (cwd: ${a.cwd})`);
    } else {
      console.log(`  ${i + 1}. ${a.label}  [${a.kind}]`);
    }
  });
}

async function main(): Promise<number> {
  const { command, flags, help } = parseArgs(process.argv.slice(2));

  if (help) {
    console.log(HELP);
    return 0;
  }
  if (!command) {
    console.error("error: no command given.\n");
    console.error(HELP);
    return 1;
  }
  if (!isCommandName(command)) {
    console.error(`error: unknown command "${command}". Expected: ${COMMANDS.join(", ")}.`);
    return 1;
  }

  const repoRoot = findRepoRoot(dirname(fileURLToPath(import.meta.url)));
  const plan = buildPlan(command, flags, repoRoot);
  printPlan(plan);

  if (flags.dryRun) {
    console.log("\n(dry run — nothing executed)");
    return 0;
  }

  if (requiresConfirmation(command, flags)) {
    const proceed = await confirmDestructive(destructiveSummary(flags), flags.yes);
    if (!proceed) {
      console.log("\nAborted.");
      return 1;
    }
  }

  const fails = preflight(command, repoRoot);
  if (fails.length > 0) {
    console.error("\nPreflight failed:");
    for (const f of fails) console.error(`  ✗ ${f}`);
    return 1;
  }

  // `verify` runs every check and reports a summary; the others stop on the
  // first failure (you don't want to migrate if compose-up failed).
  if (command === "verify") {
    console.log("\nVerifying:");
    let allOk = true;
    for (const action of plan) {
      const res = await runAction(action);
      if (!res.ok) allOk = false;
    }
    console.log(allOk ? "\n✓ verify passed" : "\n✗ verify failed");
    return allOk ? 0 : 1;
  }

  for (const action of plan) {
    if (action.kind !== "note") console.log(`\n──▶ ${action.label}`);
    const res = await runAction(action);
    if (!res.ok) {
      console.error(`\n✗ "${action.label}" failed${res.detail ? ` (${res.detail})` : ""}. Stopping.`);
      return 1;
    }
  }
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
