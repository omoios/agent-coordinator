// Builder: given a FAILED attempt — the commands that were tried, the Verifier's
// issues, and the raw transcript — propose a revised command set. This is the
// repair half of the design pack's Builder: it iterates on Verifier feedback
// instead of re-detecting from scratch, so each round carries what was learned.
import type { AgentRunner } from "./agent";
import type { ProposedCommands, VerifyVerdict } from "./types";
import { extractJson } from "./json";

export async function repairEnvironment(
  run: AgentRunner,
  previous: ProposedCommands,
  verdict: VerifyVerdict,
  transcript: string,
): Promise<ProposedCommands> {
  const prompt = `You are the Builder in an environment-autodiscovery pipeline.
A previous attempt to build & test this repository in a clean Docker container
FAILED. Propose a corrected command set.

The commands that were tried:
${JSON.stringify(previous, null, 2)}

The Verifier's issues:
${JSON.stringify(verdict.issues, null, 2)}

The full transcript (commands, exit codes, stdout, stderr):
--- BEGIN TRANSCRIPT ---
${transcript}
--- END TRANSCRIPT ---

Fix the root cause. You may change the base image, add missing system packages
to the install step, reorder phases, or correct commands. Stay grounded in what
the repo actually declares — do not paper over a real failure by removing the
failing test or masking exit codes.

Return ONLY a JSON object (no prose, no code fence) in the same shape as before:
{
  "baseImage": "...",
  "packageManager": "...",
  "installCommands": ["..."],
  "setupCommands": ["..."],
  "buildCommands": ["..."],
  "testCommands": ["..."],
  "startCommands": ["..."]
}`;
  return extractJson<ProposedCommands>(await run(prompt));
}
