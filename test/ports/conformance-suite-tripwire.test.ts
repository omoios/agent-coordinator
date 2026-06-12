/**
 * Conformance-suite tripwire (WS5) — the prevention layer's teeth.
 *
 * Binds SUITE_COVERAGE (the coverage ledger) to PORT_REGISTRY (the port +
 * fault catalog) and to the real test tree. It is GREEN on the current state
 * (waivers = the honest gaps in docs/gaps-and-issues/fault-coverage-gaps.md)
 * and goes RED the instant coverage drifts:
 *   • a new port in PORT_REGISTRY with no ledger entry          → bijection fails
 *   • a new fault in a catalog, neither covered nor waived      → partition fails
 *   • a renamed fault                                           → partition fails
 *   • a claimed conformance/fault suite file that was moved     → existence fails
 *   • a port that claims covered faults but names no fault test → faultTest check
 *
 * Workers-isolate safe: uses import.meta.glob (not node:fs) for file existence,
 * mirroring test/ports/conformance-registry.test.ts and gate-config.test.ts.
 *
 * @rule R1, R2 — executable contracts + fault catalogs per port.
 */

import { describe, it, expect } from "vitest";
import { PORT_REGISTRY } from "../../src/lib/ports/registry";
import { SUITE_COVERAGE } from "./conformance-suite-registry";

// Every .ts under test/. Keys are relative to this file (test/ports/), e.g.
// "../session/session-state-fault.test.ts"; normalize to repo-relative
// "test/session/...". eager:false → only the paths (keys), not the contents.
const TEST_GLOB = import.meta.glob("../**/*.ts");
const EXISTING_TEST_FILES = new Set(
  Object.keys(TEST_GLOB).map((k) => k.replace(/^\.\.\//, "test/")),
);
const exists = (repoPath: string): boolean => EXISTING_TEST_FILES.has(repoPath);

describe("conformance-suite tripwire — every port proven or explicitly waived", () => {
  it("bijection: PORT_REGISTRY ports ⇔ SUITE_COVERAGE entries", () => {
    const registryPorts = PORT_REGISTRY.map((p) => p.port).sort();
    const ledgerPorts = SUITE_COVERAGE.map((s) => s.port).sort();
    expect(
      ledgerPorts,
      "every port in PORT_REGISTRY needs exactly one SUITE_COVERAGE entry (and vice-versa)",
    ).toEqual(registryPorts);
    expect(new Set(ledgerPorts).size, "duplicate port in SUITE_COVERAGE").toBe(ledgerPorts.length);
  });

  for (const entry of SUITE_COVERAGE) {
    const port = PORT_REGISTRY.find((p) => p.port === entry.port);

    describe(entry.port, () => {
      it("resolves to a PORT_REGISTRY port", () => {
        expect(port, `SUITE_COVERAGE lists "${entry.port}" but no such port in PORT_REGISTRY`).toBeDefined();
      });

      it("faultsCovered ⊎ faultsWaived is an EXACT partition of the fault catalog", () => {
        if (!port) return;
        const catalog = [...port.faults].sort();
        const overlap = entry.faultsCovered.filter((f) => entry.faultsWaived.includes(f));
        expect(overlap, `${entry.port}: fault(s) marked BOTH covered and waived`).toEqual([]);
        const union = [...new Set([...entry.faultsCovered, ...entry.faultsWaived])].sort();
        expect(
          union,
          `${entry.port}: covered+waived must equal the fault catalog exactly — a new/renamed fault must be classified`,
        ).toEqual(catalog);
      });

      it("names a fault test whenever it claims covered faults", () => {
        if (entry.faultsCovered.length > 0) {
          expect(
            entry.faultTest,
            `${entry.port} claims covered faults (${entry.faultsCovered.join(", ")}) but faultTest is null`,
          ).not.toBeNull();
        }
      });

      it("every named conformance/fault file exists", () => {
        expect(exists(entry.conformanceSuite), `missing conformance suite: ${entry.conformanceSuite}`).toBe(true);
        if (entry.faultTest) {
          expect(exists(entry.faultTest), `missing fault test: ${entry.faultTest}`).toBe(true);
        }
      });
    });
  }
});
