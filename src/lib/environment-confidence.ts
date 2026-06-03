/**
 * Confidence scoring for an environment validation run.
 *
 * Pure + deterministic so every weight and band is unit-testable in isolation.
 * The weights and bands are taken verbatim from the environment-setup design
 * ("Confidence Scoring"): a clean-sandbox run earns points for each command set
 * that passes and each runtime dependency that resolves, and loses points for
 * gaps that make the environment less trustworthy (missing secrets, mocked
 * services, skipped tests). The band turns the raw score into a usage
 * recommendation the UI and the spawn gate can read.
 */

/** A command set the validation run executes, in dependency order. */
export type CommandPhase = "install" | "setup" | "test" | "lint" | "build";

/** Outcome of one command the sandbox ran. */
export interface CommandResult {
  phase: CommandPhase;
  command: string;
  exitCode: number;
  durationMs: number;
  /** Last lines of combined stdout/stderr — never secrets (redacted upstream). */
  outputTail: string;
}

/**
 * The structured result a validation sandbox reports back (via the HMAC
 * callback). Everything the scorer and the issue-writer need, and nothing that
 * could carry a secret value.
 */
export interface ValidationReport {
  commands: CommandResult[];
  /** All required services came up healthy. */
  servicesStarted: boolean;
  /** A required service was stubbed/mocked rather than really started. */
  servicesMocked: boolean;
  /** Declared required-secret keys that resolved into the sandbox. */
  secretsPresent: string[];
  /** Declared required-secret keys that were missing at run time. */
  secretsMissing: string[];
  /** Sandbox-only files the run had to generate to proceed (e.g. a mock .env). */
  generatedFilesUsed: string[];
  /** Tests were configured but skipped (e.g. an external dep was unavailable). */
  testsSkipped: boolean;
  /** A post-setup smoke check passed. */
  smokePassed: boolean;
  /** Some command sets passed and some failed (not a clean all-pass / all-fail). */
  partiallyPassed: boolean;
}

/** Facts about the profile the run validated, needed to score absent commands. */
export interface ProfileFacts {
  hasBuildCommand: boolean;
  hasTestCommand: boolean;
  requiredSecretCount: number;
}

/** Normalized boolean signals the scorer consumes. */
export interface ConfidenceSignals {
  installPassed: boolean;
  testPassed: boolean;
  buildPassed: boolean;
  lintPassed: boolean;
  requiredServicesStarted: boolean;
  requiredSecretsPresent: boolean;
  noGeneratedMocksNeeded: boolean;
  smokePassed: boolean;
  // penalties
  requiredSecretMissing: boolean;
  serviceMocked: boolean;
  testsSkipped: boolean;
  generatedEnvFileRequired: boolean;
  hasBuildCommand: boolean;
  hasTestCommand: boolean;
  partiallyPassed: boolean;
}

export type ConfidenceBand = "unusable" | "partial" | "read_only" | "draft_pr" | "high";

export interface ConfidenceResult {
  /** Clamped to 0..100. */
  score: number;
  band: ConfidenceBand;
  recommendation: string;
}

const RECOMMENDATIONS: Record<ConfidenceBand, string> = {
  unusable: "Not usable — setup failed or could not be verified.",
  partial: "Partial setup — manual intervention likely required.",
  read_only: "Usable for read-only analysis agents.",
  draft_pr: "Safe for draft PR agents, not verified for production-like flows.",
  high: "High confidence — verified for agent runs.",
};

/** True only when a phase ran at least one command and every one exited 0. */
function phasePassed(report: ValidationReport, phase: CommandPhase): boolean {
  const cmds = report.commands.filter((c) => c.phase === phase);
  return cmds.length > 0 && cmds.every((c) => c.exitCode === 0);
}

/**
 * Map a raw report + profile facts into the boolean signals the scorer reads.
 * A profile with zero required secrets is treated as "secrets present" (nothing
 * to be missing); generated sandbox files both forfeit the "no mocks" bonus and
 * incur the "generated file" penalty, since they make the environment less real.
 */
export function deriveSignals(report: ValidationReport, facts: ProfileFacts): ConfidenceSignals {
  const generatedFiles = report.generatedFilesUsed.length > 0;
  return {
    installPassed: phasePassed(report, "install"),
    testPassed: phasePassed(report, "test"),
    buildPassed: phasePassed(report, "build"),
    lintPassed: phasePassed(report, "lint"),
    requiredServicesStarted: report.servicesStarted,
    requiredSecretsPresent:
      facts.requiredSecretCount === 0 || report.secretsMissing.length === 0,
    noGeneratedMocksNeeded: !generatedFiles,
    smokePassed: report.smokePassed,
    requiredSecretMissing: report.secretsMissing.length > 0,
    serviceMocked: report.servicesMocked,
    testsSkipped: report.testsSkipped,
    generatedEnvFileRequired: generatedFiles,
    hasBuildCommand: facts.hasBuildCommand,
    hasTestCommand: facts.hasTestCommand,
    partiallyPassed: report.partiallyPassed,
  };
}

/**
 * Score a set of signals. Positive weights reward proven capability; negative
 * weights penalize gaps. Result is clamped to [0, 100] and mapped to a band.
 */
export function computeConfidence(s: ConfidenceSignals): ConfidenceResult {
  let score = 0;
  if (s.installPassed) score += 20;
  if (s.testPassed) score += 20;
  if (s.buildPassed) score += 15;
  if (s.lintPassed) score += 10;
  if (s.requiredServicesStarted) score += 10;
  if (s.requiredSecretsPresent) score += 10;
  if (s.noGeneratedMocksNeeded) score += 10;
  if (s.smokePassed) score += 5;

  if (s.requiredSecretMissing) score -= 15;
  if (s.serviceMocked) score -= 10;
  if (s.testsSkipped) score -= 10;
  if (s.generatedEnvFileRequired) score -= 10;
  if (!s.hasBuildCommand) score -= 10;
  if (!s.hasTestCommand) score -= 10;
  if (s.partiallyPassed) score -= 20;

  score = Math.max(0, Math.min(100, score));
  const band = bandFor(score);
  return { score, band, recommendation: RECOMMENDATIONS[band] };
}

/** 0-39 unusable · 40-59 partial · 60-74 read-only · 75-89 draft-PR · 90-100 high. */
export function bandFor(score: number): ConfidenceBand {
  if (score < 40) return "unusable";
  if (score < 60) return "partial";
  if (score < 75) return "read_only";
  if (score < 90) return "draft_pr";
  return "high";
}

/** Convenience: derive signals from a report + facts and score in one step. */
export function scoreReport(report: ValidationReport, facts: ProfileFacts): ConfidenceResult {
  return computeConfidence(deriveSignals(report, facts));
}
