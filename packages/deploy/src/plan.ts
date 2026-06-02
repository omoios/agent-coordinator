import { join } from "node:path";
import type { DeployStep, Flags, TargetName } from "./types.js";

/**
 * Order `all` runs its units in.
 *
 * Fast/cheap units first so a failure surfaces in seconds; the billable Modal
 * image build runs last so a typo in an earlier target never triggers it.
 *
 * For *redeploys* there is no hard artifact dependency between the units — the
 * control-plane <-> Modal handshake is secret/config that is set once (see
 * `docs/deployment-guide.md` for first-time setup, which is modal-first).
 */
export const ALL_ORDER: readonly TargetName[] = [
  "control-plane",
  "chat",
  "modal",
];

/** The concrete (non-`all`) targets, used for validation and help text. */
export const CONCRETE_TARGETS: readonly TargetName[] = [
  "control-plane",
  "modal",
  "chat",
];

export function isTargetName(value: string): value is TargetName {
  return value === "all" || CONCRETE_TARGETS.includes(value as TargetName);
}

/** Expand `all` to its ordered unit list; concrete targets map to themselves. */
export function expandTarget(target: TargetName): TargetName[] {
  return target === "all" ? [...ALL_ORDER] : [target];
}

/**
 * Build the ordered list of shell steps for a target.
 *
 * Pure: depends only on its arguments, so it is fully unit-testable without
 * touching the network or the filesystem.
 */
export function buildPlan(
  target: TargetName,
  flags: Flags,
  repoRoot: string,
): DeployStep[] {
  const steps: DeployStep[] = [];

  for (const unit of expandTarget(target)) {
    switch (unit) {
      case "control-plane": {
        if (flags.migrate) {
          steps.push({
            id: "control-plane:migrate",
            label: "Apply remote D1 migrations",
            command: "npm",
            args: ["run", "db:migrate:remote"],
            cwd: repoRoot,
          });
        }
        steps.push({
          id: "control-plane",
          label: "Deploy control plane (wrangler)",
          command: "npm",
          args: ["run", "deploy"],
          cwd: repoRoot,
        });
        break;
      }
      case "chat": {
        const args = ["void", "deploy"];
        if (flags.skipBuild) args.push("--skip-build");
        steps.push({
          id: "chat",
          label: "Deploy chat frontend (void)",
          command: "npx",
          args,
          cwd: join(repoRoot, "packages", "chat"),
        });
        break;
      }
      case "modal": {
        steps.push({
          id: "modal",
          label: "Deploy Modal data plane (open-inspect image)",
          command: "modal",
          args: ["deploy", "deploy.py"],
          cwd: join(repoRoot, "packages", "modal-infra"),
          billable: true,
        });
        break;
      }
      case "all":
        // Unreachable: expandTarget never yields "all".
        break;
    }
  }

  return steps;
}
