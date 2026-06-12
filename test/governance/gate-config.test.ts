/**
 * Gate-config tripwire — enforces that the two CI workflows actually RUN the
 * canonical gate set, at the STEP level.
 *
 * History: this test used to substring-match the whole compliance.yml, which a
 * COMMENT could satisfy (compliance.yml listed the gate words in a comment block
 * while not running the steps). WS5 fixes that: we strip full-line comments
 * first, then assert each required gate appears as a real `run:` command — in
 * BOTH .github/workflows/ci.yml (typescript-tests) and compliance.yml (gate), so
 * the two can't silently drift apart.
 *
 * Uses import.meta.glob (?raw) — vitest runs in a Workers isolate where node:fs
 * is unavailable.
 */

import { describe, it, expect } from "vitest";

function load(glob: Record<string, string>): string | null {
  const keys = Object.keys(glob);
  return keys.length > 0 ? glob[keys[0]] : null;
}

/** Drop full-line YAML comments so a comment can never satisfy a gate check. */
function stripComments(yaml: string): string {
  return yaml
    .split("\n")
    .filter((line) => !/^\s*#/.test(line))
    .join("\n");
}

const CI_RAW = import.meta.glob("../../.github/workflows/ci.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const COMPLIANCE_RAW = import.meta.glob("../../.github/workflows/compliance.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

// The canonical hard gates that MUST run as real steps in BOTH workflows.
const REQUIRED_GATE_COMMANDS = [
  "npm run build --prefix packages/acp-client",
  "npm run typecheck",
  "npm run check:composition-root",
  "npm run test:node",
  "npm run check:adapter-coverage",
  "npm test",
] as const;

// Meta / mutation gates that must run in compliance.yml.
const REQUIRED_COMPLIANCE_CHECKS = [
  "test/ports/conformance-registry.test.ts",
  "test/ports/conformance-suite-tripwire.test.ts",
  "test/governance/rule-coverage.test.ts",
  "test/governance/gate-config.test.ts",
  "test/governance/tripwires/cross-tenant-leak.test.ts",
  "test/governance/tripwires/orphan-on-failure.test.ts",
  "test/governance/tripwires/non-idempotent-retry.test.ts",
] as const;

// Declared in package.json; CI must actually execute it (was dead until WS5).
const CI_ONLY_COMMANDS = ["npm run check:single-transport"] as const;

describe("CI gate config — workflows run the canonical gate set (step-level)", () => {
  const ci = load(CI_RAW);
  const compliance = load(COMPLIANCE_RAW);

  it("both workflow files exist", () => {
    expect(ci, "ci.yml not found at .github/workflows/ci.yml").not.toBeNull();
    expect(compliance, "compliance.yml not found at .github/workflows/compliance.yml").not.toBeNull();
  });

  it("ci.yml runs every canonical hard gate (not in a comment)", () => {
    if (!ci) return;
    const body = stripComments(ci);
    const missing = REQUIRED_GATE_COMMANDS.filter((cmd) => !body.includes(cmd));
    expect(missing, `ci.yml missing gate command(s): ${missing.join(", ")}`).toEqual([]);
  });

  it("compliance.yml runs every canonical hard gate (parity with ci.yml, not in a comment)", () => {
    if (!compliance) return;
    const body = stripComments(compliance);
    const missing = REQUIRED_GATE_COMMANDS.filter((cmd) => !body.includes(cmd));
    expect(missing, `compliance.yml missing gate command(s) ci.yml has: ${missing.join(", ")}`).toEqual([]);
  });

  it("compliance.yml runs every meta + mutation gate", () => {
    if (!compliance) return;
    const body = stripComments(compliance);
    const missing = REQUIRED_COMPLIANCE_CHECKS.filter((c) => !body.includes(c));
    expect(missing, `compliance.yml missing meta/mutation gate(s): ${missing.join(", ")}`).toEqual([]);
  });

  it("ci.yml runs the CI-only gates", () => {
    if (!ci) return;
    const body = stripComments(ci);
    const missing = CI_ONLY_COMMANDS.filter((cmd) => !body.includes(cmd));
    expect(missing, `ci.yml missing CI-only gate(s): ${missing.join(", ")}`).toEqual([]);
  });
});
