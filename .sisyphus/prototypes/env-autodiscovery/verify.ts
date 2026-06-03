// Verifier: a second, independent agent reads the full container transcript and
// rules on whether the environment is correctly set up. It only sees the commands
// and their output — it does not re-run anything — so its verdict is a judgement
// over observed evidence, mirroring how the design pack's Verifier closes the loop.
import type { AgentRunner } from "./agent";
import type { ProposedCommands, VerifyVerdict } from "./types";
import { extractJson } from "./json";

export async function verifyRun(
  run: AgentRunner,
  commands: ProposedCommands,
  transcript: string,
): Promise<VerifyVerdict> {
  const prompt = `You are the Verifier in an environment-autodiscovery pipeline.
Another agent (the Detective) proposed these build/test commands:
${JSON.stringify(commands, null, 2)}

They were executed in a clean Docker container started from "${commands.baseImage}".
Here is the complete transcript — every command with its exit code, stdout, and stderr:
--- BEGIN TRANSCRIPT ---
${transcript}
--- END TRANSCRIPT ---

Decide whether the repository's environment was correctly set up and its build &
tests actually pass. A non-zero exit on install/setup/build/test is a failure.
Missing tools, wrong base image, or unresolved dependencies are failures even if
exit codes were masked.

Return ONLY JSON (no prose, no code fence):
{
  "verdict": "pass" | "fail",
  "issues": [ { "kind": "<short_slug>", "detail": "<what went wrong and the likely fix>" } ]
}
"issues" must be empty when verdict is "pass".`;
  return extractJson<VerifyVerdict>(await run(prompt));
}
