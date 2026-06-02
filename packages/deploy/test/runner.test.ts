import { describe, expect, it } from "vitest";
import { runStep } from "../src/runner.js";
import type { DeployStep } from "../src/types.js";

const step = (command: string, args: string[]): DeployStep => ({
  id: "t",
  label: "t",
  command,
  args,
  cwd: process.cwd(),
});

describe("runStep (real spawn)", () => {
  it("resolves 0 when the command exits cleanly", async () => {
    expect(await runStep(step(process.execPath, ["-e", ""]))).toBe(0);
  });

  it("propagates a non-zero exit code", async () => {
    expect(await runStep(step(process.execPath, ["-e", "process.exit(3)"]))).toBe(
      3,
    );
  });

  it("returns 127 when the executable cannot be spawned", async () => {
    expect(await runStep(step("ac-no-such-binary-xyz", []))).toBe(127);
  });
});
