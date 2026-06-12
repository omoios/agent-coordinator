import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Doc-claim guards (WS7, 2026-06-12). Cheap tripwires that fail the build when a
 * load-bearing doc claim drifts from code/structure — the same "claims must be
 * verifiable" discipline as test/node/no-d1.test.ts.
 */
const ROOT = resolve(__dirname, "..", "..");
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf8");

describe("ADR registry — single, collision-free", () => {
  it("there is exactly ONE numbered ADR registry (docs/decisions/adr/)", () => {
    // docs/adr/ is redirect-only now; it must hold no numbered ADR file.
    const legacy = existsSync(resolve(ROOT, "docs/adr"))
      ? readdirSync(resolve(ROOT, "docs/adr")).filter((f) => /^\d{4}-.*\.md$/.test(f))
      : [];
    expect(
      legacy,
      `docs/adr/ must stay redirect-only — numbered ADRs live in docs/decisions/adr/. Found: ${legacy.join(", ")}`,
    ).toEqual([]);
  });

  it("no ADR number is reused across docs/adr/ and docs/decisions/adr/", () => {
    const nums = (dir: string): string[] =>
      existsSync(resolve(ROOT, dir))
        ? readdirSync(resolve(ROOT, dir))
            .map((f) => f.match(/^(\d{4})-.*\.md$/)?.[1])
            .filter((n): n is string => Boolean(n))
        : [];
    const all = [...nums("docs/adr"), ...nums("docs/decisions/adr")];
    const dupes = all.filter((n, i) => all.indexOf(n) !== i);
    expect(dupes, `ADR number(s) reused across registries: ${dupes.join(", ")}`).toEqual([]);
  });

  it("the run-store ADR lives at its new home and the redirect points there", () => {
    expect(existsSync(resolve(ROOT, "docs/decisions/adr/0009-run-store-and-data-boundary.md"))).toBe(true);
    expect(existsSync(resolve(ROOT, "docs/adr/0001-run-store-and-data-boundary.md"))).toBe(false);
    expect(read("docs/adr/README.md")).toContain("0009-run-store-and-data-boundary");
  });
});

describe("model-gateway docs match the code", () => {
  it("README documents all three adapters", () => {
    const readme = read("src/lib/model-gateway/README.md");
    expect(readme, "README must say 'three adapters'").toContain("three adapters");
    expect(readme, "README must list DirectProviderGateway").toContain("DirectProviderGateway");
  });

  it("env.ts MODEL_GATEWAY documents the 'direct' value (prod uses it)", () => {
    const env = read("src/env.ts");
    // the block right above MODEL_GATEWAY must mention "direct"
    const idx = env.indexOf("MODEL_GATEWAY?:");
    expect(idx, "MODEL_GATEWAY not found in env.ts").toBeGreaterThan(-1);
    expect(env.slice(0, idx), "MODEL_GATEWAY docstring must mention 'direct'").toMatch(/"direct"/);
  });
});

describe("CODEBASE_MAP no longer mislabels docs/adr/", () => {
  it("does not call docs/adr/ 'Legacy ... Superseded'", () => {
    const map = read("CODEBASE_MAP.md");
    const adrRow = map.split("\n").find((l) => l.includes("`docs/adr/`")) ?? "";
    expect(adrRow, "CODEBASE_MAP must not call docs/adr/ 'Superseded'").not.toMatch(/Superseded/);
  });
});
