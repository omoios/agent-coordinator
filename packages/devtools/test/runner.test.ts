import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  confirmDestructive,
  destructiveSummary,
  requiresConfirmation,
  runAction,
} from "../src/runner.js";
import type { Action, Flags } from "../src/types.js";

const base: Flags = { dryRun: false, volumes: false, stopDb: false, yes: false };

// `process.execPath` is always present, so node-as-the-command gives us a
// deterministic shell action without depending on docker/pg0/the network.
const NODE = process.execPath;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("requiresConfirmation", () => {
  it("never prompts for non-destructive commands", () => {
    expect(requiresConfirmation("up", base)).toBe(false);
    expect(requiresConfirmation("verify", base)).toBe(false);
    expect(requiresConfirmation("provision-prod", base)).toBe(false);
  });
  it("does not prompt for a plain `down` (keeps data)", () => {
    expect(requiresConfirmation("down", base)).toBe(false);
  });
  it("prompts for `down --volumes` (drops the data volume)", () => {
    expect(requiresConfirmation("down", { ...base, volumes: true })).toBe(true);
  });
  it("prompts for `down --stop-db` (stops the shared pg0)", () => {
    expect(requiresConfirmation("down", { ...base, stopDb: true })).toBe(true);
  });
  it("never prompts for destructive flags on a non-down command", () => {
    expect(requiresConfirmation("up", { ...base, volumes: true, stopDb: true })).toBe(false);
  });
});

describe("destructiveSummary", () => {
  it("describes only the volume drop", () => {
    const s = destructiveSummary({ ...base, volumes: true });
    expect(s).toContain("data volume");
    expect(s).not.toContain("pg0");
  });
  it("describes only the pg0 stop", () => {
    const s = destructiveSummary({ ...base, stopDb: true });
    expect(s).toContain("pg0");
    expect(s).not.toContain("data volume");
  });
  it("joins both losses with `and`", () => {
    const s = destructiveSummary({ ...base, volumes: true, stopDb: true });
    expect(s).toContain("data volume");
    expect(s).toContain("pg0");
    expect(s).toContain(" and ");
  });
});

describe("confirmDestructive", () => {
  it("short-circuits to true when skip (the --yes flag) is set, without reading input", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const readSpy = vi.fn();
    input.on("data", readSpy);
    await expect(confirmDestructive("drop everything", true, input, output)).resolves.toBe(true);
    expect(readSpy).not.toHaveBeenCalled();
  });

  it("accepts a lowercase `y`", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const p = confirmDestructive("drop the volume", false, input, output);
    input.write("y\n");
    await expect(p).resolves.toBe(true);
  });

  it("accepts `Y` and trims surrounding whitespace", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const p = confirmDestructive("drop the volume", false, input, output);
    input.write("  Y  \n");
    await expect(p).resolves.toBe(true);
  });

  it("declines an explicit `n`", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const p = confirmDestructive("drop the volume", false, input, output);
    input.write("n\n");
    await expect(p).resolves.toBe(false);
  });

  it("declines an empty answer (the safe default)", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const p = confirmDestructive("drop the volume", false, input, output);
    input.write("\n");
    await expect(p).resolves.toBe(false);
  });

  it("declines a non-y answer like `yes-please`", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const p = confirmDestructive("drop the volume", false, input, output);
    input.write("yes-please\n");
    await expect(p).resolves.toBe(false);
  });

  it("declines on EOF (input closed without an answer)", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const p = confirmDestructive("drop the volume", false, input, output);
    input.end();
    await expect(p).resolves.toBe(false);
  });

  it("writes the prompt (including the summary) to the output stream", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    let written = "";
    output.on("data", (d) => (written += d));
    const p = confirmDestructive("drop the LiteLLM data volume", false, input, output);
    input.write("y\n");
    await p;
    expect(written).toContain("drop the LiteLLM data volume");
    expect(written.toLowerCase()).toContain("proceed");
  });
});

describe("runAction — note", () => {
  it("prints each line and reports ok", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const action: Action = {
      kind: "note",
      id: "next",
      label: "Next steps",
      lines: ["line one", "line two"],
    };
    const res = await runAction(action);
    expect(res).toEqual({ id: "next", ok: true });
    expect(log).toHaveBeenCalledWith("line one");
    expect(log).toHaveBeenCalledWith("line two");
  });
});

describe("runAction — shell", () => {
  it("reports ok when the command exits 0", async () => {
    const action: Action = {
      kind: "shell",
      id: "ok-cmd",
      label: "exit zero",
      command: NODE,
      args: ["-e", "process.exit(0)"],
      cwd: process.cwd(),
    };
    const res = await runAction(action);
    expect(res).toEqual({ id: "ok-cmd", ok: true });
  });

  it("reports failure with the exit code as detail when the command exits non-zero", async () => {
    const action: Action = {
      kind: "shell",
      id: "bad-cmd",
      label: "exit three",
      command: NODE,
      args: ["-e", "process.exit(3)"],
      cwd: process.cwd(),
    };
    const res = await runAction(action);
    expect(res).toMatchObject({ id: "bad-cmd", ok: false, detail: "exit 3" });
  });

  it("reports 127 when the command cannot be spawned", async () => {
    const action: Action = {
      kind: "shell",
      id: "missing-cmd",
      label: "no such binary",
      command: "this-binary-does-not-exist-acdev",
      args: [],
      cwd: process.cwd(),
    };
    const res = await runAction(action);
    expect(res).toMatchObject({ id: "missing-cmd", ok: false, detail: "exit 127" });
  });

  it("passes the action env through to the child process", async () => {
    const action: Action = {
      kind: "shell",
      id: "env-cmd",
      label: "check env var",
      command: NODE,
      // Exit 0 only when ACDEV_TEST_FLAG is the injected value.
      args: ["-e", "process.exit(process.env.ACDEV_TEST_FLAG === 'set' ? 0 : 9)"],
      cwd: process.cwd(),
      env: { ACDEV_TEST_FLAG: "set" },
    };
    const res = await runAction(action);
    expect(res).toEqual({ id: "env-cmd", ok: true });
  });
});

describe("runAction — wait-litellm", () => {
  it("reports ok when the liveness endpoint responds healthy", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("ok", { status: 200 })),
    );
    const res = await runAction({ kind: "wait-litellm", id: "lite", label: "wait" });
    expect(res).toEqual({ id: "lite", ok: true });
  });
});

describe("runAction — check-litellm", () => {
  it("fails fast when the health endpoint is unreachable", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("connection refused");
      }),
    );
    const res = await runAction({ kind: "check-litellm", id: "ll", label: "litellm check" });
    expect(res).toEqual({ id: "ll", ok: false });
  });

  it("succeeds through health -> key/generate -> completion", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const fetchMock = vi.fn(async (url: string | URL) => {
      const u = String(url);
      if (u.endsWith("/health/liveliness")) return new Response("ok", { status: 200 });
      if (u.endsWith("/key/generate"))
        return new Response(JSON.stringify({ key: "sk-virtual" }), { status: 200 });
      if (u.endsWith("/v1/chat/completions"))
        return new Response(
          JSON.stringify({ choices: [{ message: { content: "pong-from-litellm" } }] }),
          { status: 200 },
        );
      return new Response("not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const res = await runAction({ kind: "check-litellm", id: "ll", label: "litellm check" });
    expect(res).toEqual({ id: "ll", ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("fails when /key/generate returns no key", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        const u = String(url);
        if (u.endsWith("/health/liveliness")) return new Response("ok", { status: 200 });
        if (u.endsWith("/key/generate")) return new Response(JSON.stringify({}), { status: 200 });
        return new Response("unexpected", { status: 500 });
      }),
    );
    const res = await runAction({ kind: "check-litellm", id: "ll", label: "litellm check" });
    expect(res).toEqual({ id: "ll", ok: false });
  });
});
