import { describe, expect, it } from "vitest";
import { HELP, parseArgs } from "../src/args.js";

/**
 * `parseArgs` is pure and total: it never throws and never touches the network
 * or filesystem. These cases pin the flag-alias table, positional handling, and
 * the unknown-token bucket so the CLI's error rendering stays predictable.
 */
describe("parseArgs — defaults", () => {
  it("returns all flags false and no target for empty argv", () => {
    const parsed = parseArgs([]);
    expect(parsed.target).toBeUndefined();
    expect(parsed.help).toBe(false);
    expect(parsed.unknown).toEqual([]);
    expect(parsed.flags).toEqual({
      dryRun: false,
      migrate: false,
      skipBuild: false,
      skipPreflight: false,
      yes: false,
    });
  });
});

describe("parseArgs — flag aliases", () => {
  it.each([
    ["--dry-run", "dryRun"],
    ["-n", "dryRun"],
    ["--migrate", "migrate"],
    ["--skip-build", "skipBuild"],
    ["--skip-preflight", "skipPreflight"],
    ["--yes", "yes"],
    ["-y", "yes"],
  ] as const)("%s sets flags.%s", (arg, key) => {
    const { flags } = parseArgs([arg]);
    expect(flags[key]).toBe(true);
  });

  it("only the flags passed are set; the rest stay false", () => {
    const { flags } = parseArgs(["--migrate"]);
    expect(flags.migrate).toBe(true);
    expect(flags.dryRun).toBe(false);
    expect(flags.skipBuild).toBe(false);
    expect(flags.skipPreflight).toBe(false);
    expect(flags.yes).toBe(false);
  });

  it("sets help via --help and -h without consuming a target", () => {
    expect(parseArgs(["--help"]).help).toBe(true);
    expect(parseArgs(["-h"]).help).toBe(true);
    expect(parseArgs(["--help"]).target).toBeUndefined();
  });

  it("collects every recognised flag in one invocation", () => {
    const { flags, help } = parseArgs([
      "all",
      "--dry-run",
      "--migrate",
      "--skip-build",
      "--skip-preflight",
      "--yes",
    ]);
    expect(help).toBe(false);
    expect(flags).toEqual({
      dryRun: true,
      migrate: true,
      skipBuild: true,
      skipPreflight: true,
      yes: true,
    });
  });
});

describe("parseArgs — positionals", () => {
  it("captures the first positional as the target", () => {
    expect(parseArgs(["control-plane"]).target).toBe("control-plane");
  });

  it("keeps the target even when flags precede it", () => {
    const parsed = parseArgs(["-y", "--migrate", "modal"]);
    expect(parsed.target).toBe("modal");
    expect(parsed.flags.yes).toBe(true);
    expect(parsed.flags.migrate).toBe(true);
  });

  it("does not validate the target — that is the caller's job", () => {
    // parseArgs is unopinionated about whether the target is a real TargetName.
    expect(parseArgs(["frontend"]).target).toBe("frontend");
  });

  it("treats a second positional as unknown, not as a replacement target", () => {
    const parsed = parseArgs(["chat", "extra"]);
    expect(parsed.target).toBe("chat");
    expect(parsed.unknown).toEqual(["extra"]);
  });
});

describe("parseArgs — unknown tokens", () => {
  it("buckets unrecognised flags into `unknown` without throwing", () => {
    const parsed = parseArgs(["chat", "--bogus", "--also-bogus"]);
    expect(parsed.unknown).toEqual(["--bogus", "--also-bogus"]);
    expect(parsed.target).toBe("chat");
  });

  it("collects both unknown flags and surplus positionals together", () => {
    const parsed = parseArgs(["all", "--nope", "leftover"]);
    expect(parsed.unknown).toContain("--nope");
    expect(parsed.unknown).toContain("leftover");
  });
});

describe("HELP text", () => {
  it("documents the binary, every target, and every flag alias", () => {
    expect(HELP).toContain("acdeploy");
    for (const target of ["control-plane", "modal", "chat", "all"]) {
      expect(HELP).toContain(target);
    }
    for (const flag of [
      "--dry-run",
      "--migrate",
      "--skip-build",
      "--skip-preflight",
      "--yes",
      "--help",
    ]) {
      expect(HELP).toContain(flag);
    }
  });
});
