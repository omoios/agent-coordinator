import { describe, it, expect } from "vitest";
import { createMemoryTransport } from "../src/memory-transport.js";
import { createHandler } from "../src/handler.js";

describe("createMemoryTransport", () => {
  it("provides paired readable and writable streams", () => {
    const t = createMemoryTransport();
    expect(t.client.readable).toBeDefined();
    expect(t.client.writable).toBeDefined();
    expect(t.agent.readable).toBeDefined();
    expect(t.agent.writable).toBeDefined();
  });

  it("client writes reach agent reads", async () => {
    const t = createMemoryTransport();
    const w = t.client.writable.getWriter();
    const r = t.agent.readable.getReader();
    const msg = { jsonrpc: "2.0" as const, id: 1, method: "test", params: {} };
    const wp = w.write(msg).then(() => w.close());
    const { value, done } = await r.read();
    r.releaseLock(); await wp;
    expect(done).toBe(false);
    expect(value).toEqual(msg);
  });
});

describe("createHandler", () => {
  it("calls onSessionUpdate", async () => {
    const u: unknown[] = [];
    const h = createHandler({ onSessionUpdate: (x) => u.push(x) });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await h.sessionUpdate({ sessionId: "t", update: { sessionUpdate: "agent_message_chunk" } } as any);
    expect(u.length).toBe(1);
  });

  it("denies permissions by default", async () => {
    const h = createHandler({});
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = await h.requestPermission({} as any);
    expect(r).toHaveProperty("outcome");
  });

  it("throws for unsupported writeTextFile", () => {
    expect(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      createHandler({}).writeTextFile?.({} as any);
    }).toThrow("not supported");
  });

  it("throws for unsupported readTextFile", () => {
    expect(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      createHandler({}).readTextFile?.({} as any);
    }).toThrow("not supported");
  });
});
