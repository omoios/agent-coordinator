import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { preflightFor } from "../src/preflight.js";
import type { TargetName } from "../src/types.js";

/**
 * `preflightFor` is documented as cheap and side-effect-free to *construct*: it
 * returns descriptive {label, run, fix} checks. The probes inside `run()` only
 * touch the local filesystem or shell out to `--version`/`whoami` — never the
 * network — so the whole surface is exercisable offline.
 *
 * Filesystem probes are made deterministic with a real temp repo root that we
 * populate (or not) per case. Command probes (`wrangler whoami`, `modal
 * --version`) depend on the host, so those assertions only check that `run()`
 * returns a boolean, never its value.
 */

let repoRoot: string;

function touch(...segments: string[]): void {
  const path = join(repoRoot, ...segments);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, "");
}

function checkByLabelFragment(checks: ReturnType<typeof preflightFor>, fragment: string) {
  const found = checks.find((c) => c.label.includes(fragment));
  if (!found) throw new Error(`no preflight check matching "${fragment}"`);
  return found;
}

beforeEach(() => {
  repoRoot = mkdtempSync(join(tmpdir(), "acdeploy-preflight-"));
});

afterEach(() => {
  rmSync(repoRoot, { recursive: true, force: true });
});

describe("preflightFor — shape", () => {
  it("every check exposes a label, a boolean run(), and an actionable fix", () => {
    for (const unit of ["control-plane", "modal", "chat"] as TargetName[]) {
      const checks = preflightFor(unit, repoRoot);
      expect(checks.length).toBeGreaterThan(0);
      for (const check of checks) {
        expect(typeof check.label).toBe("string");
        expect(check.label.length).toBeGreaterThan(0);
        expect(typeof check.fix).toBe("string");
        expect(check.fix.length).toBeGreaterThan(0);
        expect(typeof check.run).toBe("function");
        expect(typeof check.run()).toBe("boolean");
      }
    }
  });

  it("`all` returns no checks (callers expand it to concrete units first)", () => {
    expect(preflightFor("all", repoRoot)).toEqual([]);
  });

  it("does not mutate the repoRoot it is given", () => {
    const frozen = Object.freeze(repoRoot);
    expect(() => preflightFor("modal", frozen)).not.toThrow();
  });
});

describe("preflightFor — control-plane", () => {
  it("checks for the repo-root wrangler binary and a Cloudflare login", () => {
    const labels = preflightFor("control-plane", repoRoot).map((c) => c.label);
    expect(labels.some((l) => l.includes("wrangler installed"))).toBe(true);
    expect(labels.some((l) => l.includes("Cloudflare login"))).toBe(true);
  });

  it("wrangler-installed probe is false until the binary exists, true after", () => {
    const probe = () =>
      checkByLabelFragment(
        preflightFor("control-plane", repoRoot),
        "wrangler installed",
      ).run();

    expect(probe()).toBe(false);
    touch("node_modules", ".bin", "wrangler");
    expect(probe()).toBe(true);
  });

  it("the wrangler-installed fix points at `npm install`", () => {
    const check = checkByLabelFragment(
      preflightFor("control-plane", repoRoot),
      "wrangler installed",
    );
    expect(check.fix).toContain("npm install");
  });
});

describe("preflightFor — modal", () => {
  it("checks for the modal CLI, an authenticated profile, and deploy.py", () => {
    const labels = preflightFor("modal", repoRoot).map((c) => c.label);
    expect(labels.some((l) => l.includes("modal CLI installed"))).toBe(true);
    expect(labels.some((l) => l.includes("Modal authenticated"))).toBe(true);
    expect(labels.some((l) => l.includes("deploy.py"))).toBe(true);
  });

  it("deploy.py probe is false until packages/modal-infra/deploy.py exists", () => {
    const probe = () =>
      checkByLabelFragment(preflightFor("modal", repoRoot), "deploy.py").run();

    expect(probe()).toBe(false);
    touch("packages", "modal-infra", "deploy.py");
    expect(probe()).toBe(true);
  });

  it("the modal-CLI fix points at `pip install modal`", () => {
    const check = checkByLabelFragment(
      preflightFor("modal", repoRoot),
      "modal CLI installed",
    );
    expect(check.fix).toContain("pip install modal");
  });
});

describe("preflightFor — chat", () => {
  it("checks for the void CLI, a Void login, and a linked project", () => {
    const labels = preflightFor("chat", repoRoot).map((c) => c.label);
    expect(labels.some((l) => l.includes("void CLI installed"))).toBe(true);
    expect(labels.some((l) => l.includes("Void login"))).toBe(true);
    expect(labels.some((l) => l.includes("Void project linked"))).toBe(true);
  });

  it("void-CLI probe is false until packages/chat/node_modules/.bin/void exists", () => {
    const probe = () =>
      checkByLabelFragment(preflightFor("chat", repoRoot), "void CLI installed").run();

    expect(probe()).toBe(false);
    touch("packages", "chat", "node_modules", ".bin", "void");
    expect(probe()).toBe(true);
  });

  it("project-linked probe is false until packages/chat/.void/project.json exists", () => {
    const probe = () =>
      checkByLabelFragment(preflightFor("chat", repoRoot), "Void project linked").run();

    expect(probe()).toBe(false);
    touch("packages", "chat", ".void", "project.json");
    expect(probe()).toBe(true);
  });

  it("the project-linked fix mentions `void project link`", () => {
    const check = checkByLabelFragment(
      preflightFor("chat", repoRoot),
      "Void project linked",
    );
    expect(check.fix).toContain("void project link");
  });
});
