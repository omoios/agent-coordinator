#!/usr/bin/env node
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { HELP, parseArgs } from "./args.js";
import { buildPlan, CONCRETE_TARGETS, expandTarget, isTargetName } from "./plan.js";
import { preflightFor } from "./preflight.js";
import { runStep } from "./runner.js";
import type { DeployStep, TargetName } from "./types.js";

/** Walk up from `start` until a directory containing `wrangler.jsonc` is found. */
function findRepoRoot(start: string): string {
  let dir = start;
  for (let i = 0; i < 16; i++) {
    if (existsSync(join(dir, "wrangler.jsonc"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(
    "could not locate the repo root (no wrangler.jsonc in any ancestor directory)",
  );
}

function printPlan(plan: DeployStep[]): void {
  console.log("\nPlan:");
  plan.forEach((step, i) => {
    const cmd = `${step.command} ${step.args.join(" ")}`;
    const tag = step.billable ? "  [billable]" : "";
    console.log(`  ${i + 1}. ${step.label}${tag}`);
    console.log(`       $ ${cmd}   (cwd: ${step.cwd})`);
  });
}

/** Run prerequisite checks for every unit in the target. Returns failures. */
function runPreflight(
  target: TargetName,
  repoRoot: string,
): { label: string; fix: string }[] {
  const failures: { label: string; fix: string }[] = [];
  for (const unit of expandTarget(target)) {
    for (const check of preflightFor(unit, repoRoot)) {
      const ok = check.run();
      console.log(`  ${ok ? "✓" : "✗"} ${check.label}`);
      if (!ok) failures.push({ label: check.label, fix: check.fix });
    }
  }
  return failures;
}

async function confirm(message: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`${message} [y/N] `);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

async function main(): Promise<number> {
  const { target, flags, help } = parseArgs(process.argv.slice(2));

  if (help) {
    console.log(HELP);
    return 0;
  }
  if (!target) {
    console.error("error: no target given.\n");
    console.error(HELP);
    return 1;
  }
  if (!isTargetName(target)) {
    console.error(
      `error: unknown target "${target}". Expected one of: ${CONCRETE_TARGETS.join(", ")}, all.`,
    );
    return 1;
  }

  const repoRoot = findRepoRoot(dirname(fileURLToPath(import.meta.url)));
  const plan = buildPlan(target, flags, repoRoot);
  printPlan(plan);

  if (flags.dryRun) {
    console.log("\nPreflight checks that would run:");
    for (const unit of expandTarget(target)) {
      for (const check of preflightFor(unit, repoRoot)) {
        console.log(`  • ${check.label}`);
      }
    }
    console.log("\n(dry run — nothing executed)");
    return 0;
  }

  if (!flags.skipPreflight) {
    console.log("\nPreflight:");
    const failures = runPreflight(target, repoRoot);
    if (failures.length > 0) {
      console.error("\nPreflight failed:");
      for (const f of failures) console.error(`  ✗ ${f.label}\n      → ${f.fix}`);
      console.error("\nFix the above (or pass --skip-preflight) and retry.");
      return 1;
    }
  }

  const billable = plan.some((s) => s.billable);
  if (billable && !flags.yes && process.stdin.isTTY) {
    const ok = await confirm(
      "\nThis plan includes a BILLABLE step (Modal image build). Continue?",
    );
    if (!ok) {
      console.log("Aborted.");
      return 0;
    }
  }

  for (const step of plan) {
    console.log(`\n──▶ ${step.label}`);
    const code = await runStep(step);
    if (code !== 0) {
      console.error(`\n✗ "${step.label}" failed (exit ${code}). Stopping.`);
      return code;
    }
  }

  console.log(`\n✓ Deployed: ${plan.map((s) => s.id).join(", ")}`);
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
