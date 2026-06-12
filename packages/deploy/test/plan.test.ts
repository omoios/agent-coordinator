import { describe, expect, it } from "vitest";
import { parseArgs } from "../src/args.js";
import {
  ALL_ORDER,
  buildPlan,
  expandTarget,
  isTargetName,
} from "../src/plan.js";
import type { Flags } from "../src/types.js";

const ROOT = "/repo";
const base: Flags = {
  dryRun: false,
  skipBuild: false,
  skipPreflight: false,
  yes: false,
};

describe("expandTarget", () => {
  it("expands `all` to control-plane → chat → modal", () => {
    expect(expandTarget("all")).toEqual(["control-plane", "chat", "modal"]);
  });

  it("runs the billable Modal step last in `all`", () => {
    expect(ALL_ORDER.at(-1)).toBe("modal");
  });

  it("maps a concrete target to itself", () => {
    expect(expandTarget("chat")).toEqual(["chat"]);
  });
});

describe("isTargetName", () => {
  it("accepts the concrete targets and `all`", () => {
    for (const t of ["control-plane", "modal", "chat", "all"]) {
      expect(isTargetName(t)).toBe(true);
    }
  });

  it("rejects anything else", () => {
    expect(isTargetName("frontend")).toBe(false);
    expect(isTargetName("web")).toBe(false);
    expect(isTargetName("")).toBe(false);
  });
});

describe("buildPlan", () => {
  it("control-plane is a single `npm run deploy` at the repo root", () => {
    const plan = buildPlan("control-plane", base, ROOT);
    expect(plan.map((s) => s.id)).toEqual(["control-plane"]);
    expect(plan[0]).toMatchObject({
      command: "npm",
      args: ["run", "deploy"],
      cwd: ROOT,
    });
    expect(plan[0].billable).toBeUndefined();
  });


  it("chat runs `void deploy` from packages/chat", () => {
    const plan = buildPlan("chat", base, ROOT);
    expect(plan[0]).toMatchObject({ command: "npx", args: ["void", "deploy"] });
    expect(plan[0].cwd).toBe("/repo/packages/chat");
  });

  it("chat --skip-build appends the flag", () => {
    const plan = buildPlan("chat", { ...base, skipBuild: true }, ROOT);
    expect(plan[0].args).toEqual(["void", "deploy", "--skip-build"]);
  });

  it("modal deploys deploy.py from packages/modal-infra and is billable", () => {
    const plan = buildPlan("modal", base, ROOT);
    expect(plan[0]).toMatchObject({
      command: "modal",
      args: ["deploy", "deploy.py"],
      billable: true,
    });
    expect(plan[0].cwd).toBe("/repo/packages/modal-infra");
  });

  it("`all` orders steps cheap-first, billable-last", () => {
    const plan = buildPlan("all", base, ROOT);
    expect(plan.map((s) => s.id)).toEqual(["control-plane", "chat", "modal"]);
    expect(plan.at(-1)?.billable).toBe(true);
  });

});

describe("parseArgs", () => {
  it("reads the first positional as the target", () => {
    expect(parseArgs(["chat"]).target).toBe("chat");
  });

  it("collects boolean flags and aliases", () => {
    const { flags } = parseArgs(["all", "-n", "--skip-build", "-y"]);
    expect(flags.dryRun).toBe(true);
    expect(flags.skipBuild).toBe(true);
    expect(flags.yes).toBe(true);
    expect(flags.skipPreflight).toBe(false);
  });

  it("flags before the target still parse, target still captured", () => {
    const parsed = parseArgs(["--skip-build", "chat"]);
    expect(parsed.target).toBe("chat");
    expect(parsed.flags.skipBuild).toBe(true);
  });

  it("recognises --help", () => {
    expect(parseArgs(["--help"]).help).toBe(true);
    expect(parseArgs(["-h"]).help).toBe(true);
  });

  it("captures unknown flags and extra positionals", () => {
    const parsed = parseArgs(["chat", "--bogus", "extra"]);
    expect(parsed.unknown).toContain("--bogus");
    expect(parsed.unknown).toContain("extra");
  });
});
