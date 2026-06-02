/** acdev sub-commands. */
export type CommandName = "up" | "down" | "verify" | "provision-prod";

/** Parsed flags. */
export interface Flags {
  /** Print the plan and exit; run nothing. */
  readonly dryRun: boolean;
  /** `down`: also drop the LiteLLM data volume. */
  readonly volumes: boolean;
  /** `down`: also stop the pg0 instance (off by default — pg0 is shared). */
  readonly stopDb: boolean;
  /** Skip confirmation prompts. */
  readonly yes: boolean;
}

/** One unit of work. The planner emits these; the runner interprets them. */
export type Action =
  /** Idempotently ensure the pg0 instance is running. */
  | { readonly kind: "ensure-pg0"; readonly id: string; readonly label: string }
  /** Spawn a shell command (streamed). */
  | {
      readonly kind: "shell";
      readonly id: string;
      readonly label: string;
      readonly command: string;
      readonly args: readonly string[];
      readonly cwd: string;
      readonly env?: Readonly<Record<string, string>>;
    }
  /** Poll the LiteLLM liveness endpoint until healthy. */
  | { readonly kind: "wait-litellm"; readonly id: string; readonly label: string }
  /** Verify: pg0 answers `select 1`. */
  | { readonly kind: "check-pg"; readonly id: string; readonly label: string }
  /** Verify: LiteLLM health + mint a virtual key + a keyless mock completion. */
  | { readonly kind: "check-litellm"; readonly id: string; readonly label: string }
  /** Print informational lines (next steps, prod runbook). */
  | {
      readonly kind: "note";
      readonly id: string;
      readonly label: string;
      readonly lines: readonly string[];
    };

/** Outcome of running one action. */
export interface ActionResult {
  readonly id: string;
  readonly ok: boolean;
  readonly detail?: string;
}
