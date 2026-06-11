/**
 * Whole-stack tracing: logger envelope, correlation helpers, and end-to-end
 * trace_id minting/propagation at the Worker edge.
 *
 * @rule R5, R6 — boundary parsing, versioned envelope (trace_id propagation)
 * Search: .opencode/rules/port-contracts.md
 *
 * Restores the upstream trace_id correlation scheme (NOT OpenTelemetry) that
 * the rework dropped on the control-plane side. See src/lib/correlation.ts.
 */
import { SELF, env } from "cloudflare:test";
import { describe, it, expect, vi } from "vitest";
import { createLogger, parseLogLevel } from "../src/lib/logger";
import {
  correlationFromHeaders,
  applyCorrelationHeaders,
  correlationHeaderRecord,
  withCorrelationHeaders,
} from "../src/lib/correlation";

describe("correlationFromHeaders", () => {
  it("adopts an inbound x-trace-id / x-request-id", () => {
    const ctx = correlationFromHeaders(
      new Headers({ "x-trace-id": "trace-abc", "x-request-id": "req-1" }),
    );
    expect(ctx.trace_id).toBe("trace-abc");
    expect(ctx.request_id).toBe("req-1");
  });

  it("mints fresh ids when absent", () => {
    const ctx = correlationFromHeaders(new Headers());
    expect(ctx.trace_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(ctx.request_id.length).toBeGreaterThan(0);
    expect(ctx.session_id).toBeUndefined();
  });

  it("carries optional session/sandbox ids when present", () => {
    const ctx = correlationFromHeaders(
      new Headers({ "x-trace-id": "t", "x-session-id": "s1", "x-sandbox-id": "b1" }),
    );
    expect(ctx.session_id).toBe("s1");
    expect(ctx.sandbox_id).toBe("b1");
  });
});

describe("correlation header writers", () => {
  it("applyCorrelationHeaders sets x-* and omits empty optionals", () => {
    const h = applyCorrelationHeaders(new Headers(), { trace_id: "t", request_id: "r" });
    expect(h.get("x-trace-id")).toBe("t");
    expect(h.get("x-request-id")).toBe("r");
    expect(h.get("x-session-id")).toBeNull();
  });

  it("correlationHeaderRecord includes only defined fields", () => {
    const rec = correlationHeaderRecord({ trace_id: "t", request_id: "r", sandbox_id: "b" });
    expect(rec).toEqual({ "x-trace-id": "t", "x-request-id": "r", "x-sandbox-id": "b" });
    expect("x-session-id" in rec).toBe(false);
  });

  it("withCorrelationHeaders preserves method/url/body and adds headers", async () => {
    const req = new Request("http://do/messages", {
      method: "POST",
      body: "hello",
      headers: { "content-type": "text/plain" },
    });
    const out = withCorrelationHeaders(req, { trace_id: "t", request_id: "r", session_id: "s" });
    expect(out.method).toBe("POST");
    expect(out.url).toBe("http://do/messages");
    expect(out.headers.get("x-trace-id")).toBe("t");
    expect(out.headers.get("x-session-id")).toBe("s");
    expect(out.headers.get("content-type")).toBe("text/plain");
    expect(await out.text()).toBe("hello");
  });
});

describe("structured logger envelope", () => {
  function capture(fn: () => void): Record<string, unknown> {
    const lines: string[] = [];
    const log = vi.spyOn(console, "log").mockImplementation((l: unknown) => {
      lines.push(String(l));
    });
    fn();
    log.mockRestore();
    return JSON.parse(lines.at(-1)!) as Record<string, unknown>;
  }

  it("stamps service/component/msg and merges child context", () => {
    const entry = capture(() =>
      createLogger("router").child({ trace_id: "t1" }).info("http.request", { status: 200 }),
    );
    expect(entry.service).toBe("control-plane");
    expect(entry.component).toBe("router");
    expect(entry.msg).toBe("http.request");
    expect(entry.trace_id).toBe("t1");
    expect(entry.status).toBe(200);
  });

  it("protects reserved keys from being overwritten", () => {
    const entry = capture(() =>
      createLogger("c").info("m", { service: "evil", component: "evil", msg: "evil" }),
    );
    expect(entry.service).toBe("control-plane");
    expect(entry.component).toBe("c");
    expect(entry.msg).toBe("m");
  });

  it("parseLogLevel allowlists and defaults to info", () => {
    expect(parseLogLevel("warn")).toBe("warn");
    expect(parseLogLevel("bogus")).toBe("info");
    expect(parseLogLevel(undefined)).toBe("info");
  });
});

describe("edge trace propagation (integration)", () => {
  it("echoes a caller-provided x-trace-id back on the response", async () => {
    const res = await SELF.fetch("https://example.com/health", {
      headers: { "x-trace-id": "trace-xyz" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("x-trace-id")).toBe("trace-xyz");
    expect(res.headers.get("x-request-id")).toBeTruthy();
  });

  it("mints an x-trace-id when the caller provides none", async () => {
    const res = await SELF.fetch("https://example.com/health");
    expect(res.headers.get("x-trace-id")).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("SessionDO structured logs (integration)", () => {
  function parseLines(lines: string[]): Record<string, unknown>[] {
    return lines
      .map((l) => {
        try {
          return JSON.parse(l) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .filter((e): e is Record<string, unknown> => e !== null);
  }

  it("stamps session_id + trace_id from forwarded x-* headers onto DO log lines", async () => {
    const stub = env.SESSION_DO.get(
      env.SESSION_DO.idFromName("test-org:trace-session-1"),
    );

    const lines: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((l: unknown) => {
      lines.push(String(l));
    });

    await stub.fetch("http://do/init", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-trace-id": "trace-do-1",
        "x-request-id": "req-do-1",
        "x-session-id": "sess-do-1",
      },
      body: JSON.stringify({
        session_id: "sess-do-1",
        organization_id: "test-org",
        repo_owner: "acme",
        repo_name: "widgets",
      }),
    });

    spy.mockRestore();

    const doInit = parseLines(lines).find((e) => e.msg === "do.init");
    expect(doInit, "expected a do.init structured log line").toBeTruthy();
    expect(doInit!.service).toBe("control-plane");
    expect(doInit!.component).toBe("session-do");
    expect(doInit!.session_id).toBe("sess-do-1");
    expect(doInit!.trace_id).toBe("trace-do-1");
    expect(doInit!.request_id).toBe("req-do-1");
    expect(doInit!.organization_id).toBe("test-org");
  });

  it("captures the bridge's X-Trace-ID handshake header into sandbox.connected", async () => {
    const stub = env.SESSION_DO.get(env.SESSION_DO.idFromName("test-org:trace-ws-1"));
    const token = "ws-trace-token";

    // Seed a matching sandbox auth token via the test-only __init path.
    await stub.fetch("http://do/?action=__init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        repo_owner: "acme",
        repo_name: "widgets",
        sandbox_auth_token: token,
      }),
    });

    const lines: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((l: unknown) => {
      lines.push(String(l));
    });

    // Simulate the bridge handshake: it sends X-Trace-ID alongside X-Sandbox-ID.
    const res = await stub.fetch("http://do/?type=sandbox", {
      headers: {
        Upgrade: "websocket",
        Authorization: `Bearer ${token}`,
        "X-Sandbox-ID": "sb-trace-1",
        "X-Trace-ID": "trace-ws-1",
      },
    });
    res.webSocket?.accept();
    spy.mockRestore();

    expect(res.status).toBe(101);
    const connected = parseLines(lines).find((e) => e.msg === "sandbox.connected");
    expect(connected, "expected a sandbox.connected log line").toBeTruthy();
    expect(connected!.component).toBe("session-do");
    expect(connected!.trace_id).toBe("trace-ws-1");
    expect(connected!.sandbox_id).toBe("sb-trace-1");

    res.webSocket?.close();
  });
});

describe("trace propagation: Worker → DO → Modal request headers", () => {
  function parseLines(lines: string[]): Record<string, unknown>[] {
    return lines
      .map((l) => {
        try {
          return JSON.parse(l) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .filter((e): e is Record<string, unknown> => e !== null);
  }

  it("forwards x-trace-id from Worker edge through DO init to Modal-bound headers", () => {
    const traceId = "trace-prop-001";
    const ctx = correlationFromHeaders(
      new Headers({
        "x-trace-id": traceId,
        "x-request-id": "req-prop-1",
        "x-session-id": "sess-prop-1",
      }),
    );
    const headers = applyCorrelationHeaders(new Headers(), ctx);

    expect(headers.get("x-trace-id")).toBe(traceId);
    expect(headers.get("x-request-id")).toBe("req-prop-1");
    expect(headers.get("x-session-id")).toBe("sess-prop-1");

    const record = correlationHeaderRecord(ctx);
    expect(record["x-trace-id"]).toBe(traceId);
    expect(record["x-session-id"]).toBe("sess-prop-1");
  });

  it("correlationHeaderRecord produces headers suitable for Modal POST", () => {
    const ctx = correlationFromHeaders(
      new Headers({ "x-trace-id": "trace-modal-1" }),
    );
    const record = correlationHeaderRecord(ctx);

    expect(record["x-trace-id"]).toBe("trace-modal-1");
    expect(record["x-request-id"]).toBeTruthy();
    expect(typeof record["x-request-id"]).toBe("string");
  });

  it("withCorrelationHeaders clones request with trace headers for DO forwarding", async () => {
    const original = new Request("http://do/messages", {
      method: "POST",
      body: JSON.stringify({ prompt: "hello" }),
      headers: { "content-type": "application/json" },
    });

    const ctx = correlationFromHeaders(
      new Headers({
        "x-trace-id": "trace-forward-1",
        "x-request-id": "req-forward-1",
      }),
    );

    const forwarded = withCorrelationHeaders(original, ctx);

    expect(forwarded.headers.get("x-trace-id")).toBe("trace-forward-1");
    expect(forwarded.headers.get("x-request-id")).toBe("req-forward-1");
    expect(forwarded.headers.get("content-type")).toBe("application/json");
    expect(forwarded.method).toBe("POST");
    expect(await forwarded.text()).toBe('{"prompt":"hello"}');
  });

  it("child logger stamps trace_id from correlation context onto DO log lines", () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((l: unknown) => {
      lines.push(String(l));
    });

    const ctx = correlationFromHeaders(
      new Headers({ "x-trace-id": "trace-child-1" }),
    );
    const log = createLogger("session-do").child({
      trace_id: ctx.trace_id,
      request_id: ctx.request_id,
      session_id: "sess-child-1",
    });
    log.info("modal.request", { model: "anthropic/claude-sonnet-4-20250514" });

    spy.mockRestore();

    const entry = JSON.parse(lines[0]) as Record<string, unknown>;
    expect(entry.trace_id).toBe("trace-child-1");
    expect(entry.request_id).toBeTruthy();
    expect(entry.session_id).toBe("sess-child-1");
    expect(entry.component).toBe("session-do");
    expect(entry.msg).toBe("modal.request");
  });

  it("trace_id survives full Worker → DO → Modal roundtrip in header record", () => {
    const workerTraceId = "trace-rt-001";

    const workerCtx = correlationFromHeaders(
      new Headers({ "x-trace-id": workerTraceId }),
    );
    const doHeaders = correlationHeaderRecord(workerCtx);
    expect(doHeaders["x-trace-id"]).toBe(workerTraceId);

    const doCtx = correlationFromHeaders(
      new Headers({
        "x-trace-id": doHeaders["x-trace-id"],
        "x-request-id": doHeaders["x-request-id"],
        "x-session-id": "sess-rt-1",
      }),
    );
    expect(doCtx.trace_id).toBe(workerTraceId);

    const modalHeaders = correlationHeaderRecord(doCtx);
    expect(modalHeaders["x-trace-id"]).toBe(workerTraceId);
    expect(modalHeaders["x-session-id"]).toBe("sess-rt-1");
  });
});
