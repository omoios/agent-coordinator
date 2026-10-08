// Orchestrator: seed → Detective → [Docker → Verifier → Builder]* → write back.
//
//   bun run run.ts <repoPath> [<repoOwner/repoName>]
//   OMP_MODEL=zai-coding-plan/glm-4.6 bun run run.ts ~/code/some-repo acme/some-repo
//
// This is the whole loop the DoD caveat says is unbuilt (environment_profile has
// zero runtime effect): a profile gets *proposed*, *exercised in isolation*, and
// *verified* — and on failure the Builder iterates on Verifier feedback until it
// passes or MAX_ATTEMPTS is reached. The verdict is written back to the profile.
import { resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRunner } from "./agent";
import { detectEnvironment } from "./detect";
import { repairEnvironment } from "./builder";
import { verifyRun } from "./verify";
import { DockerSandbox, type ExecResult } from "./docker-sandbox";
import { loadProfile, saveProfile } from "./profile-store";
import type { EnvironmentProfile, ProposedCommands, VerifyVerdict } from "./types";

const exec = promisify(execFile);
const MAX_ATTEMPTS = 3;

async function main(): Promise<void> {
  const repoPath = resolve(process.argv[2] ?? ".");
  const [repoOwner = "local", repoName = "repo"] = (process.argv[3] ?? "local/repo").split("/");
  const model = process.env.OMP_MODEL; // never default to anthropic — pass your zai/glm model

  log(`▸ repo: ${repoPath} (${repoOwner}/${repoName})`);

  let profile = await loadProfile(repoOwner, repoName, "default");

  // Detective — one read of the repo to seed the first attempt.
  log("▸ detective: reading repo …");
  const detective = await createRunner({ cwd: repoPath, model });
  let proposed = await detectEnvironment(detective);

  // Builder/Verifier share a session per run; cheap to reuse across attempts.
  const worker = await createRunner({ cwd: repoPath, model });

  let verdict: VerifyVerdict = { verdict: "fail", issues: [] };
  let transcript = "";

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    log(`▸ attempt ${attempt}/${MAX_ATTEMPTS} — base image: ${proposed.baseImage} (${proposed.packageManager})`);
    profile = { ...profile, ...proposed, validationStatus: "unverified" };
    await saveProfile(profile);

    transcript = await exerciseInDocker(repoPath, proposed);

    log("  verifier: judging transcript …");
    verdict = await verifyRun(worker, proposed, transcript);

    if (verdict.verdict === "pass") {
      log(`✓ verified on attempt ${attempt}`);
      break;
    }

    log(`  ✗ attempt ${attempt} failed — ${verdict.issues.length} issue(s)`);
    for (const issue of verdict.issues) log(`    · ${issue.kind}: ${issue.detail}`);

    if (attempt < MAX_ATTEMPTS) {
      log("  builder: repairing …");
      proposed = await repairEnvironment(worker, proposed, verdict, transcript);
    }
  }

  await writeVerdict(profile, proposed, verdict, await headCommit(repoPath));
}

async function exerciseInDocker(repoPath: string, proposed: ProposedCommands): Promise<string> {
  log("  docker: provisioning env …");
  const sandbox = await DockerSandbox.create(proposed.baseImage, repoPath);
  const lines: string[] = [];
  try {
    const phases: Array<[string, string[]]> = [
      ["install", proposed.installCommands],
      ["setup", proposed.setupCommands],
      ["build", proposed.buildCommands],
      ["test", proposed.testCommands],
    ];
    for (const [phase, commands] of phases) {
      for (const command of commands ?? []) {
        const result = await sandbox.run(command);
        lines.push(formatResult(phase, result));
        log(`    [${phase}] $ ${command} → exit ${result.exitCode}`);
      }
    }
  } finally {
    await sandbox.destroy();
  }
  return lines.join("\n\n");
}

async function writeVerdict(
  profile: EnvironmentProfile,
  proposed: ProposedCommands,
  verdict: VerifyVerdict,
  commit: string | null,
): Promise<void> {
  const base: EnvironmentProfile = { ...profile, ...proposed };
  const next: EnvironmentProfile =
    verdict.verdict === "pass"
      ? {
          ...base,
          validationStatus: "verified",
          lastVerifiedCommit: commit,
          lastVerifiedAt: new Date().getTime(),
          issues: [],
        }
      : {
          ...base,
          validationStatus: "failed",
          issues: verdict.issues.map((issue) => ({ ...issue, status: "open" as const })),
        };
  await saveProfile(next);
  log(`▸ profile written (validationStatus: ${next.validationStatus})`);
}

function formatResult(phase: string, result: ExecResult): string {
  return [
    `### [${phase}] $ ${result.command}`,
    `exit: ${result.exitCode}`,
    `--- stdout ---\n${result.stdout}`,
    `--- stderr ---\n${result.stderr}`,
  ].join("\n");
}

async function headCommit(repoPath: string): Promise<string | null> {
  try {
    const { stdout } = await exec("git", ["-C", repoPath, "rev-parse", "HEAD"]);
    return stdout.trim();
  } catch {
    return null;
  }
}

function log(message: string): void {
  process.stdout.write(`${message}\n`);
}

main().catch((error) => {
  process.stderr.write(`${(error as Error)?.stack ?? String(error)}\n`);
  process.exit(1);
});
