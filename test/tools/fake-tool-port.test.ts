import { describe, it, expect } from "vitest";
import { FakeToolPort } from "../../src/lib/tools/fake-tool-port";
import type { ToolPort } from "../../src/lib/tools/tool-port";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function echoPort(): FakeToolPort {
  return new FakeToolPort({
    tools: {
      echo: (_tenantId, args) => args,
    },
  });
}

// ---------------------------------------------------------------------------
// initialize + list
// ---------------------------------------------------------------------------

describe("FakeToolPort — initialize + list", () => {
  it("lists every tool registered in the constructor", async () => {
    const port = new FakeToolPort({
      tools: {
        echo: (_tenantId, args) => args,
        greet: (_tenantId, args) => `Hello, ${(args as { name?: string }).name ?? "world"}!`,
        add: (_tenantId, args) => {
          const { a, b } = args as { a: number; b: number };
          return a + b;
        },
      },
    });
    await port.initialize();
    const tools = await port.list();

    expect(tools).toHaveLength(3);
    expect(tools).toEqual(
      expect.arrayContaining([
        { name: "echo", description: "Fake tool: echo" },
        { name: "greet", description: "Fake tool: greet" },
        { name: "add", description: "Fake tool: add" },
      ]),
    );
  });

  it("returns empty list when no tools are registered", async () => {
    const port = new FakeToolPort();
    await port.initialize();
    const tools = await port.list();
    expect(tools).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// call — known tool
// ---------------------------------------------------------------------------

describe("FakeToolPort — call known tool", () => {
  it("returns {ok:true,output} with the tool's return value", async () => {
    const port = echoPort();
    await port.initialize();
    const result = await port.call("tenant-1", "echo", { msg: "hello" });
    expect(result).toEqual({ ok: true, output: { msg: "hello" } });
  });

  it("passes all args through to the tool function", async () => {
    const port = new FakeToolPort({
      tools: {
        identity: (_tenantId, args) => args,
      },
    });
    await port.initialize();
    const input = { a: 1, b: "two", c: true, nested: { x: 10 } };
    const result = await port.call("t-1", "identity", input);
    expect(result).toEqual({ ok: true, output: input });
  });

  it("passes tenantId to the tool function", async () => {
    let capturedTenant: string | undefined;
    const port = new FakeToolPort({
      tools: {
        capture: (tenantId, args) => {
          capturedTenant = tenantId;
          return Object.keys(args);
        },
      },
    });
    await port.initialize();
    const result = await port.call("tenant-42", "capture", { x: 1 });
    expect(capturedTenant).toBe("tenant-42");
    expect(result).toEqual({ ok: true, output: ["x"] });
  });

  it("works with an async tool function", async () => {
    const port = new FakeToolPort({
      tools: {
        delay: async (_tenantId, args) => {
          const { value } = args as { value: string };
          return `delayed-${value}`;
        },
      },
    });
    await port.initialize();
    const result = await port.call("t-1", "delay", { value: "ok" });
    expect(result).toEqual({ ok: true, output: "delayed-ok" });
  });

  it("enforces tenant isolation — each tenant only sees its own data", async () => {
    const port = new FakeToolPort({
      tools: {
        secret: (tenantId: string, _args) => `${tenantId}:secret`,
      },
    });
    await port.initialize();
    const resultA = await port.call("tenant-a", "secret", {});
    const resultB = await port.call("tenant-b", "secret", {});
    expect(resultA).toEqual({ ok: true, output: "tenant-a:secret" });
    expect(resultB).toEqual({ ok: true, output: "tenant-b:secret" });
    // tenant-a CANNOT observe tenant-b's value
    expect(resultA).not.toEqual({ ok: true, output: "tenant-b:secret" });
  });
});


// ---------------------------------------------------------------------------
// call — unknown tool
// ---------------------------------------------------------------------------

describe("FakeToolPort — call unknown tool", () => {
  it("returns {ok:false,error} for a name not in the registry", async () => {
    const port = echoPort();
    await port.initialize();
    const result = await port.call("t-1", "nonexistent", {});
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/Unknown tool/);
  });

  it("does NOT throw for an unknown tool name", async () => {
    const port = echoPort();
    await port.initialize();
    let result: unknown;
    let threw = false;
    try {
      result = await port.call("t-1", "does-not-exist", {});
    } catch {
      threw = true;
    }
    expect(threw).toBe(false);
    expect(result).toMatchObject({ ok: false });
  });
});

// ---------------------------------------------------------------------------
// call before initialize throws
// ---------------------------------------------------------------------------

describe("FakeToolPort — call before initialize", () => {
  it("throws when call() is invoked before initialize()", async () => {
    const port = echoPort();
    await expect(port.call("t-1", "echo", {})).rejects.toThrow(/not initialized/i);
  });

  it("throws even for a known tool", async () => {
    const port = echoPort();
    await expect(port.call("t-1", "echo", { x: 1 })).rejects.toThrow();
  });
});

// ---------------------------------------------------------------------------
// call after shutdown throws
// ---------------------------------------------------------------------------

describe("FakeToolPort — call after shutdown", () => {
  it("throws when call() is invoked after shutdown()", async () => {
    const port = echoPort();
    await port.initialize();
    await port.shutdown();
    await expect(port.call("t-1", "echo", {})).rejects.toThrow(/shut down/i);
  });

  it("list() still works after shutdown (no lifecycle guard on read ops)", async () => {
    const port = echoPort();
    await port.initialize();
    await port.shutdown();
    // list() is a read — not guarded by the lifecycle check
    const tools = await port.list();
    expect(tools).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// throwing tool function
// ---------------------------------------------------------------------------

describe("FakeToolPort — throwing tool function", () => {
  it("sync throw yields {ok:false,error}", async () => {
    const port = new FakeToolPort({
      tools: {
        fail: (_tenantId) => {
          throw new Error("sync-boom");
        },
      },
    });
    await port.initialize();
    const result = await port.call("t-1", "fail", {});
    expect(result).toEqual({ ok: false, error: "sync-boom" });
  });

  it("async rejection yields {ok:false,error}", async () => {
    const port = new FakeToolPort({
      tools: {
        failAsync: async (_tenantId) => {
          throw new Error("async-boom");
        },
      },
    });
    await port.initialize();
    const result = await port.call("t-1", "failAsync", {});
    expect(result).toEqual({ ok: false, error: "async-boom" });
  });

  it("throws a non-Error value and captures its String representation", async () => {
    const port = new FakeToolPort({
      tools: {
        failWeird: (_tenantId) => {
          throw "string-error"; // eslint-disable-line no-throw-literal
        },
      },
    });
    await port.initialize();
    const result = await port.call("t-1", "failWeird", {});
    expect(result).toEqual({ ok: false, error: "string-error" });
  });

  it("does NOT crash the port when a tool throws", async () => {
    const port = new FakeToolPort({
      tools: {
        fail: (_tenantId) => {
          throw new Error("boom");
        },
        echo: (_tenantId, args) => args,
      },
    });
    await port.initialize();

    // First call — throws
    const failResult = await port.call("t-1", "fail", {});
    expect(failResult).toEqual({ ok: false, error: "boom" });

    // Subsequent call on a healthy tool still works
    const okResult = await port.call("t-1", "echo", { survived: true });
    expect(okResult).toEqual({ ok: true, output: { survived: true } });
  });
});

// ---------------------------------------------------------------------------
// Conformance: satisfies ToolPort
// ---------------------------------------------------------------------------

describe("FakeToolPort — interface conformance", () => {
  it("satisfies the ToolPort interface", () => {
    const port: ToolPort = new FakeToolPort();
    expect(port.name).toBe("fake");
  });
});
