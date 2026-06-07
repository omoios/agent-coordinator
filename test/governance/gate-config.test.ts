/**
 * Gate-config tripwire — asserts that .github/workflows/compliance.yml
 * exists and defines every required CI job.
 *
 * Fails NOW with a clear message (compliance.yml doesn't exist yet;
 * this is expected until Increment 7).  The moment someone drops
 * compliance.yml into the workflow directory, this test begins
 * enforcing that all REQUIRED_JOBS are present.
 *
 * Uses import.meta.glob (not node:fs) because vitest runs inside a
 * Workers isolate where node:fs is unavailable.
 */

import { describe, it, expect } from "vitest";

const REQUIRED_JOBS = [
  "typecheck",
  "conformance",
  "disruption",
  "scan-secrets",
  "bijection",
  "architecture-boundary",
] as const;

// Vite glob — keyed by relative path, value is raw file content.
// Path resolves from this file's directory (test/governance/); compliance.yml is
// at .github/workflows/compliance.yml which is ../../.github/workflows/compliance.yml.
const WORKFLOW_FILES: Record<string, string> = import.meta.glob(
  "../../.github/workflows/compliance.yml",
  { query: "?raw", import: "default", eager: true },
);

describe("CI gate config — compliance.yml declares every required job", () => {
  const keys = Object.keys(WORKFLOW_FILES);

  it("compliance.yml exists", () => {
    expect(
      keys.length,
      "compliance.yml not found — expected at .github/workflows/compliance.yml. This is expected until Increment 7.",
    ).toBeGreaterThan(0);
  });

  it("every REQUIRED_JOB appears in compliance.yml", () => {
    if (keys.length === 0) return; // skip — existence check already failed

    const yaml = WORKFLOW_FILES[keys[0]];

    const missing = REQUIRED_JOBS.filter(
      (job) => !yaml.includes(job),
    );

    expect(
      missing,
      `Required job(s) missing from compliance.yml: ${missing.join(", ")}`,
    ).toEqual([]);
  });
});
