import { describe, expect, it } from "vitest";
import { parseArgs } from "../src/args.js";
import { buildPlan, COMMANDS, isCommandName } from "../src/plan.js";
import type { Flags } from "../src/types.js";

const ROOT = "/repo";
const base: Flags = { dryRun: false, volumes: false, stopDb: false, yes: false };

describe("isCommandName", () => {
  it("accepts the four commands", () => {
    for (const c of ["up", "down", "verify", "provision-prod"]) {
      expect(isCommandName(c)).toBe(true);
    }
    expect(COMMANDS).toHaveLength(4);
  });
  it("rejects anything else", () => {
    expect(isCommandName("start")).toBe(false);
    expect(isCommandName("")).toBe(false);
  });
});

describe("buildPlan up", () => {
  it("ensures pg0, starts compose, waits, migrates, then notes — in order", () => {
    const plan = buildPlan("up", base, ROOT);
    expect(plan.map((a) => a.id)).toEqual([
      "pg0",
      "compose-up",
      "litellm-health",
      "ac-bridge-tunnel",
      "pg-migrate",
      "next",
    ]);
  });
  it("compose-up runs `docker compose -f infra/... up -d` at repo root", () => {
    const composeUp = buildPlan("up", base, ROOT).find((a) => a.id === "compose-up");
    expect(composeUp).toMatchObject({
      kind: "shell",
      command: "docker",
      args: ["compose", "-f", "infra/docker-compose.dev.yml", "up", "-d"],
      cwd: ROOT,
    });
  });
  it("migration step injects the local pg0 DATABASE_URL", () => {
    const migrate = buildPlan("up", base, ROOT).find((a) => a.id === "pg-migrate");
    expect(migrate).toMatchObject({ kind: "shell", command: "npm", args: ["run", "pg:migrate:local"] });
    expect(migrate?.kind === "shell" && migrate.env?.DATABASE_URL).toContain("5440");
  });
});

describe("buildPlan down", () => {
  it("stops compose, keeps the volume and pg0 by default", () => {
    const plan = buildPlan("down", base, ROOT);
    expect(plan.map((a) => a.id)).toEqual(["compose-down"]);
    const down = plan[0];
    expect(down.kind === "shell" && down.args).toEqual([
      "compose",
      "-f",
      "infra/docker-compose.dev.yml",
      "down",
    ]);
  });
  it("--volumes adds -v to compose down", () => {
    const down = buildPlan("down", { ...base, volumes: true }, ROOT)[0];
    expect(down.kind === "shell" && down.args).toContain("-v");
  });
  it("--stop-db appends a pg0 stop step", () => {
    const plan = buildPlan("down", { ...base, stopDb: true }, ROOT);
    expect(plan.map((a) => a.id)).toEqual(["compose-down", "pg0-stop"]);
    const stop = plan[1];
    expect(stop.kind === "shell" && stop.command).toBe("pg0");
  });
});

describe("buildPlan verify / provision-prod", () => {
  it("verify checks pg then litellm", () => {
    const plan = buildPlan("verify", base, ROOT);
    expect(plan.map((a) => a.kind)).toEqual(["check-pg", "check-litellm"]);
  });
  it("provision-prod is a single note (prints runbook, creates nothing)", () => {
    const plan = buildPlan("provision-prod", base, ROOT);
    expect(plan).toHaveLength(1);
    expect(plan[0].kind).toBe("note");
    expect(plan.some((a) => a.kind === "shell")).toBe(false);
  });
});

describe("parseArgs", () => {
  it("captures the command positional", () => {
    expect(parseArgs(["up"]).command).toBe("up");
  });
  it("parses flags and aliases", () => {
    const { flags } = parseArgs(["down", "--volumes", "--stop-db", "-n"]);
    expect(flags).toMatchObject({ volumes: true, stopDb: true, dryRun: true });
  });
  it("recognises help", () => {
    expect(parseArgs(["-h"]).help).toBe(true);
    expect(parseArgs(["--help"]).help).toBe(true);
  });
  it("collects unknown flags", () => {
    expect(parseArgs(["up", "--bogus"]).unknown).toContain("--bogus");
  });
});
