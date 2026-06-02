import { spawn } from "node:child_process";
import type { DeployStep } from "./types.js";

/**
 * Run one step, streaming its stdout/stderr straight to the terminal
 * (`stdio: "inherit"`) so the operator sees wrangler/modal/void output live and
 * nothing is buffered. Resolves with the child's exit code; `127` if the
 * executable could not be spawned at all.
 */
export function runStep(step: DeployStep): Promise<number> {
  const { promise, resolve } = Promise.withResolvers<number>();

  const child = spawn(step.command, [...step.args], {
    cwd: step.cwd,
    stdio: "inherit",
    env: process.env,
  });

  child.on("error", (err) => {
    process.stderr.write(`\n  could not start \`${step.command}\`: ${err.message}\n`);
    resolve(127);
  });
  child.on("close", (code) => resolve(code ?? 1));

  return promise;
}
