/** A concrete deployable unit, or `all` (which expands to every unit). */
export type TargetName = "control-plane" | "modal" | "chat" | "all";

/** One shell command the runner will execute, with its working directory. */
export interface DeployStep {
  /** Stable id, e.g. `control-plane`, `control-plane:migrate`, `modal`. */
  readonly id: string;
  /** Human-readable label printed in the plan and as a step header. */
  readonly label: string;
  /** Executable to spawn (no shell). */
  readonly command: string;
  /** Arguments passed to `command`. */
  readonly args: readonly string[];
  /** Absolute working directory. */
  readonly cwd: string;
  /** True for steps that can incur cloud cost (e.g. a Modal image build). */
  readonly billable?: boolean;
}

/** Parsed CLI flags. */
export interface Flags {
  /** Print the plan and exit without running anything. */
  readonly dryRun: boolean;
  /** Run remote D1 migrations before the control-plane deploy. */
  readonly migrate: boolean;
  /** Pass `--skip-build` through to `void deploy` (chat target). */
  readonly skipBuild: boolean;
  /** Skip prerequisite checks (escape hatch). */
  readonly skipPreflight: boolean;
  /** Skip the confirmation prompt for billable steps. */
  readonly yes: boolean;
}

/** A single prerequisite check for a target. */
export interface PreflightCheck {
  /** What is being verified. */
  readonly label: string;
  /** Returns true when the prerequisite is satisfied. */
  readonly run: () => boolean;
  /** Actionable remediation shown when `run()` is false. */
  readonly fix: string;
}
