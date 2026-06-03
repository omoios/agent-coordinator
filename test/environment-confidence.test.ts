import { describe, it, expect } from "vitest";
import {
  computeConfidence,
  deriveSignals,
  bandFor,
  scoreReport,
  type ConfidenceSignals,
  type ValidationReport,
  type ProfileFacts,
  type CommandResult,
} from "../src/lib/environment-confidence";

/**
 * Confidence scoring is pure, so every weight, band boundary, and clamp is
 * asserted directly. Neutral baseline = nothing passed, no penalties (the
 * profile DOES declare build+test commands so the "missing command" penalties
 * don't fire) → score 0.
 */
function baseSignals(overrides: Partial<ConfidenceSignals> = {}): ConfidenceSignals {
  return {
    installPassed: false,
    testPassed: false,
    buildPassed: false,
    lintPassed: false,
    requiredServicesStarted: false,
    requiredSecretsPresent: false,
    noGeneratedMocksNeeded: false,
    smokePassed: false,
    requiredSecretMissing: false,
    serviceMocked: false,
    testsSkipped: false,
    generatedEnvFileRequired: false,
    hasBuildCommand: true,
    hasTestCommand: true,
    partiallyPassed: false,
    ...overrides,
  };
}

describe("computeConfidence — positive weights", () => {
  it("a perfect run scores exactly 100 (high)", () => {
    const r = computeConfidence(
      baseSignals({
        installPassed: true,
        testPassed: true,
        buildPassed: true,
        lintPassed: true,
        requiredServicesStarted: true,
        requiredSecretsPresent: true,
        noGeneratedMocksNeeded: true,
        smokePassed: true,
      }),
    );
    expect(r.score).toBe(100);
    expect(r.band).toBe("high");
    expect(r.recommendation).toMatch(/High confidence/);
  });

  it.each([
    ["installPassed", 20],
    ["testPassed", 20],
    ["buildPassed", 15],
    ["lintPassed", 10],
    ["requiredServicesStarted", 10],
    ["requiredSecretsPresent", 10],
    ["noGeneratedMocksNeeded", 10],
    ["smokePassed", 5],
  ] as [keyof ConfidenceSignals, number][])(
    "%s adds %d points from the neutral baseline",
    (signal, points) => {
      expect(computeConfidence(baseSignals()).score).toBe(0);
      expect(computeConfidence(baseSignals({ [signal]: true })).score).toBe(points);
    },
  );
});

describe("computeConfidence — penalties + clamping", () => {
  it("clamps to 0 — every penalty, no positives", () => {
    const r = computeConfidence(
      baseSignals({
        requiredSecretMissing: true,
        serviceMocked: true,
        testsSkipped: true,
        generatedEnvFileRequired: true,
        hasBuildCommand: false,
        hasTestCommand: false,
        partiallyPassed: true,
      }),
    );
    expect(r.score).toBe(0);
    expect(r.band).toBe("unusable");
  });

  it("a missing build command costs 10", () => {
    // Start from a perfect 100, drop the build command → 100 - 10 (no penalty for
    // build *passing* since it can't pass without a command, but the perfect base
    // assumed it passed; here we model "no build command at all").
    const perfectButNoBuild = baseSignals({
      installPassed: true,
      testPassed: true,
      lintPassed: true,
      requiredServicesStarted: true,
      requiredSecretsPresent: true,
      noGeneratedMocksNeeded: true,
      smokePassed: true,
      buildPassed: false,
      hasBuildCommand: false,
    });
    // 20+20+10+10+10+10+5 = 85, minus 10 (no build command) = 75
    expect(computeConfidence(perfectButNoBuild).score).toBe(75);
  });

  it("partiallyPassed subtracts 20", () => {
    const a = computeConfidence(baseSignals({ installPassed: true }));
    const b = computeConfidence(baseSignals({ installPassed: true, partiallyPassed: true }));
    expect(a.score - b.score).toBe(20);
  });
});

describe("bandFor — boundaries", () => {
  it.each([
    [0, "unusable"],
    [39, "unusable"],
    [40, "partial"],
    [59, "partial"],
    [60, "read_only"],
    [74, "read_only"],
    [75, "draft_pr"],
    [89, "draft_pr"],
    [90, "high"],
    [100, "high"],
  ] as [number, string][])("score %d → %s", (score, band) => {
    expect(bandFor(score)).toBe(band);
  });
});

describe("deriveSignals — report → signals mapping", () => {
  function cmd(over: Partial<CommandResult> & { phase: CommandResult["phase"] }): CommandResult {
    return { command: "x", exitCode: 0, durationMs: 1, outputTail: "", ...over };
  }
  const emptyReport: ValidationReport = {
    commands: [],
    servicesStarted: false,
    servicesMocked: false,
    secretsPresent: [],
    secretsMissing: [],
    generatedFilesUsed: [],
    testsSkipped: false,
    smokePassed: false,
    partiallyPassed: false,
  };
  const facts: ProfileFacts = { hasBuildCommand: true, hasTestCommand: true, requiredSecretCount: 2 };

  it("a phase passes only if it ran ≥1 command and all exited 0", () => {
    const r: ValidationReport = {
      ...emptyReport,
      commands: [
        cmd({ phase: "install", exitCode: 0 }),
        cmd({ phase: "test", exitCode: 1 }),
      ],
    };
    const s = deriveSignals(r, facts);
    expect(s.installPassed).toBe(true);
    expect(s.testPassed).toBe(false);
    expect(s.buildPassed).toBe(false); // absent phase never "passes"
  });

  it("missing required secrets flips present→false and missing→true", () => {
    const s = deriveSignals({ ...emptyReport, secretsMissing: ["DATABASE_URL"] }, facts);
    expect(s.requiredSecretsPresent).toBe(false);
    expect(s.requiredSecretMissing).toBe(true);
  });

  it("zero required secrets counts as 'present' even with none resolved", () => {
    const s = deriveSignals(emptyReport, { ...facts, requiredSecretCount: 0 });
    expect(s.requiredSecretsPresent).toBe(true);
    expect(s.requiredSecretMissing).toBe(false);
  });

  it("generated files forfeit the no-mocks bonus AND incur the penalty", () => {
    const s = deriveSignals({ ...emptyReport, generatedFilesUsed: [".env.mock"] }, facts);
    expect(s.noGeneratedMocksNeeded).toBe(false);
    expect(s.generatedEnvFileRequired).toBe(true);
  });
});

describe("scoreReport — end to end", () => {
  it("a clean full-pass report lands in draft_pr or higher", () => {
    const report: ValidationReport = {
      commands: [
        { phase: "install", command: "pnpm install", exitCode: 0, durationMs: 9000, outputTail: "" },
        { phase: "test", command: "pnpm test", exitCode: 0, durationMs: 4000, outputTail: "" },
        { phase: "build", command: "pnpm build", exitCode: 0, durationMs: 7000, outputTail: "" },
      ],
      servicesStarted: true,
      servicesMocked: false,
      secretsPresent: ["DATABASE_URL"],
      secretsMissing: [],
      generatedFilesUsed: [],
      testsSkipped: false,
      smokePassed: false,
      partiallyPassed: false,
    };
    const facts: ProfileFacts = { hasBuildCommand: true, hasTestCommand: true, requiredSecretCount: 1 };
    const r = scoreReport(report, facts);
    // 20 install + 20 test + 15 build + 10 services + 10 secrets + 10 no-mocks = 85
    expect(r.score).toBe(85);
    expect(r.band).toBe("draft_pr");
  });
});
