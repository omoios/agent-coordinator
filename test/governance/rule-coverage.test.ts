/**
 * Rule-coverage tripwire — every rule (R1–R34) MUST have at least one
 * test file tagging it with `@rule R<N>`.  This test scans every *.test.ts
 * under test/, extracts @rule annotations, and fails if any enforceable
 * rule is uncovered.
 *
 * @rule R24 — process rule, no executable test possible; this file IS
 *            the enforcement.  See .opencode/rules/process.md
 */

import { describe, it, expect } from "vitest";

const ALL_RULES = new Set(
  Array.from({ length: 34 }, (_, i) => `R${i + 1}`),
);

// Static lookup: rules with no executable test (process rules).
const NON_TESTABLE: Record<string, true> = { R24: true };

// Rules enforced outside test/ files (lint scripts, CI gates, Justfile recipes)
// or aspirational rules with no mechanical enforcement yet.
const ENFORCED_ELSEWHERE: Record<string, string> = {
  R7: "aspirational — no I/O catalog exists yet",
  R23: "just compliance pre-flight checklist + CI gate",
  R26: "aspirational — no bounded-queue overflow test",
  R27: "aspirational — no slow-dependency / circuit-breaker test",
  R29: "aspirational — no backpressure test",
  R33: "scripts/check-architectural-rules.ts — lint gate (non-blocking, 3 known violations)",
};

const ENFORCEABLE = [...ALL_RULES].filter(
  (r) => !NON_TESTABLE[r] && !ENFORCED_ELSEWHERE[r],
);

// Vite glob — keyed by relative path, value is raw file content.
// No node:fs needed (not available in workerd).
const TEST_FILES: Record<string, string> = import.meta.glob(
  "../**/*.test.ts",
  { query: "?raw", import: "default", eager: true },
);

describe("rule coverage — every R<N> has a tagged test", () => {
  it("every enforceable rule has a @rule tag in test/ or is declared in ENFORCED_ELSEWHERE", () => {
    const tagged = scanRuleTags();

    const uncovered = ENFORCEABLE.filter((r) => !tagged.has(r));

    expect(
      uncovered,
      `Rules with no @rule-tagged test: ${uncovered.join(", ")}. ` +
      `Rules enforced outside test/: ${Object.keys(ENFORCED_ELSEWHERE).join(", ")}. ` +
      `Non-testable: ${Object.keys(NON_TESTABLE).join(", ")}.`,
    ).toEqual([]);
  });
});

/**
 * Walk every `.test.ts` file under test/ and collect the set of rule
 * numbers mentioned in `@rule` annotations.
 *
 * Handles single rules (`R1`, `R2`), comma-separated (`R1, R2`), and
 * ranges (`R9–R22`, `R9-R22`), including trailing description text
 * like `@rule R1, R2 — port invariant sheets`.
 */
function scanRuleTags(): Set<string> {
  const found = new Set<string>();

  for (const text of Object.values(TEST_FILES)) {
    const tagRe = /@rule\s+(.+)$/gm;

    let m: RegExpExecArray | null;
    while ((m = tagRe.exec(text)) !== null) {
      const remainder = m[1];

      // Extract every R-single and R-range token from the annotation line.
      const ruleRe = /R(\d+)(?:[–-]R(\d+))?/g;

      let rm: RegExpExecArray | null;
      while ((rm = ruleRe.exec(remainder)) !== null) {
        if (rm[2] !== undefined) {
          // Range: R9–R22  → add R9, R10, …, R22
          const start = Number.parseInt(rm[1], 10);
          const end = Number.parseInt(rm[2], 10);
          for (let i = start; i <= end; i++) {
            found.add(`R${i}`);
          }
        } else {
          // Single: R11
          found.add(`R${rm[1]}`);
        }
      }
    }
  }

  return found;
}
