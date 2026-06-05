import { describe, it, expect } from "vitest";
import type { Observability, SpanCtx } from "../../src/lib/observability/observability";
import { MemoryObservability } from "../../src/lib/observability/memory-observability";

function isObservability(_o: Observability): void {
  /* compile-time conformance guard */
}

describe("MemoryObservability", () => {
  // ── Conformance ─────────────────────────────────────────────────

  it("satisfies the Observability interface", () => {
    const obs = new MemoryObservability();
    isObservability(obs);
    expect(obs.name).toBe("memory");
  });

  // ── startSpan ───────────────────────────────────────────────────

  it("startSpan creates a root span with new traceId and spanId", () => {
    const obs = new MemoryObservability();
    const span = obs.startSpan("root-op");

    expect(span.ctx.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(span.ctx.spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(obs.spanRecords()).toHaveLength(1);
  });

  it("child span inherits parent traceId", () => {
    const obs = new MemoryObservability();
    const parent = obs.startSpan("parent");
    const child = obs.startSpan("child", parent.ctx);

    expect(child.ctx.traceId).toBe(parent.ctx.traceId);
    // child must have a different spanId
    expect(child.ctx.spanId).not.toBe(parent.ctx.spanId);
    expect(child.ctx.spanId).toMatch(/^[0-9a-f]{16}$/);
  });

  it("child span records the parent context", () => {
    const obs = new MemoryObservability();
    const parent = obs.startSpan("parent");
    const child = obs.startSpan("child", parent.ctx);

    const records = obs.spanRecords();
    expect(records[1].parentCtx).toBeDefined();
    expect(records[1].parentCtx!.traceId).toBe(parent.ctx.traceId);
    expect(records[1].parentCtx!.spanId).toBe(parent.ctx.spanId);
  });

  it("two root spans have different traceIds", () => {
    const obs = new MemoryObservability();
    const a = obs.startSpan("a");
    const b = obs.startSpan("b");

    expect(a.ctx.traceId).not.toBe(b.ctx.traceId);
  });

  // ── Span.end() ──────────────────────────────────────────────────

  it("end() marks the span as ended; idempotent", () => {
    const obs = new MemoryObservability();
    const span = obs.startSpan("op");
    expect(obs.spanRecords()[0].ended).toBe(false);

    span.end();
    expect(obs.spanRecords()[0].ended).toBe(true);

    // second call is a no-op
    span.end();
    expect(obs.spanRecords()[0].ended).toBe(true);
  });

  // ─── inject ─────────────────────────────────────────────────────

  it("inject returns W3C traceparent headers", () => {
    const obs = new MemoryObservability();
    const ctx: SpanCtx = {
      traceId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      spanId: "bbbbbbbbbbbbbbbb",
    };
    const headers = obs.inject(ctx);

    expect(headers).toEqual({
      traceparent: "00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-01",
    });
  });

  it("inject records the call", () => {
    const obs = new MemoryObservability();
    const ctx: SpanCtx = { traceId: "a".repeat(32), spanId: "b".repeat(16) };
    obs.inject(ctx);
    expect(obs.injectCalls).toHaveLength(1);
    expect(obs.injectCalls[0].traceparent).toBe(
      `00-${"a".repeat(32)}-${"b".repeat(16)}-01`,
    );
  });

  // ─── extract ────────────────────────────────────────────────────

  it("extract/inject round-trip", () => {
    const obs = new MemoryObservability();
    const span = obs.startSpan("op");
    const headers = obs.inject(span.ctx);
    const extracted = obs.extract(headers);

    expect(extracted).not.toBeNull();
    expect(extracted!.traceId).toBe(span.ctx.traceId);
    expect(extracted!.spanId).toBe(span.ctx.spanId);
  });

  it("extract returns null when traceparent header is absent", () => {
    const obs = new MemoryObservability();
    expect(obs.extract({})).toBeNull();
  });

  it("extract returns null for malformed traceparent (wrong version)", () => {
    const obs = new MemoryObservability();
    // version 01 is not 00
    expect(
      obs.extract({
        traceparent:
          "01-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-01",
      }),
    ).toBeNull();
  });

  it("extract returns null for malformed traceparent (wrong trace-id length)", () => {
    const obs = new MemoryObservability();
    expect(
      obs.extract({
        traceparent: "00-aa-bbbbbbbbbbbbbbbb-01",
      }),
    ).toBeNull();
  });

  it("extract returns null for malformed traceparent (wrong span-id length)", () => {
    const obs = new MemoryObservability();
    expect(
      obs.extract({
        traceparent:
          "00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bb-01",
      }),
    ).toBeNull();
  });

  it("extract returns null for malformed traceparent (non-hex chars)", () => {
    const obs = new MemoryObservability();
    expect(
      obs.extract({
        traceparent:
          "00-zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz-bbbbbbbbbbbbbbbb-01",
      }),
    ).toBeNull();
  });

  it("extract returns null for malformed traceparent (wrong trace-flags)", () => {
    const obs = new MemoryObservability();
    // trace-flags must be 01
    expect(
      obs.extract({
        traceparent:
          "00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-00",
      }),
    ).toBeNull();
  });

  it("extract returns null for empty traceparent", () => {
    const obs = new MemoryObservability();
    expect(obs.extract({ traceparent: "" })).toBeNull();
  });

  it("extract normalises hex case", () => {
    const obs = new MemoryObservability();
    const headers = obs.inject({
      traceId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      spanId: "bbbbbbbbbbbbbbbb",
    });
    // Upper-case the header value
    const upper = { traceparent: headers.traceparent.toUpperCase() };
    const extracted = obs.extract(upper);
    expect(extracted).not.toBeNull();
    expect(extracted!.traceId).toBe("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    expect(extracted!.spanId).toBe("bbbbbbbbbbbbbbbb");
  });

  it("extract never throws on any input", () => {
    const obs = new MemoryObservability();
    const inputs = [
      {},
      { traceparent: null as unknown as string },
      { traceparent: undefined as unknown as string },
      { traceparent: "garbage" },
      { traceparent: "00-123-456-01" },
    ];
    for (const input of inputs) {
      expect(() => obs.extract(input)).not.toThrow();
    }
  });

  // ─── recordException ────────────────────────────────────────────

  it("recordException captures Error objects", () => {
    const obs = new MemoryObservability();
    const span = obs.startSpan("op");
    const err = new Error("boom");
    span.recordException(err);

    const records = obs.spanRecords();
    expect(records[0].exception).toBeDefined();
    expect(records[0].exception!.message).toBe("boom");
    expect(records[0].exception!.raw).toBe(err);
  });

  it("recordException captures non-Error thrown values", () => {
    const obs = new MemoryObservability();
    const span = obs.startSpan("op");
    span.recordException("string error");

    const records = obs.spanRecords();
    expect(records[0].exception).toBeDefined();
    expect(records[0].exception!.message).toBe("string error");
  });

  it("recordException captures null", () => {
    const obs = new MemoryObservability();
    const span = obs.startSpan("op");
    span.recordException(null);

    const records = obs.spanRecords();
    expect(records[0].exception).toBeDefined();
    expect(records[0].exception!.message).toBe("null");
  });

  it("recordException never throws", () => {
    const obs = new MemoryObservability();
    const span = obs.startSpan("op");
    // Even after end(), the span still accepts exceptions
    span.end();
    expect(() => span.recordException(new Error("after-end"))).not.toThrow();
    const records = obs.spanRecords();
    expect(records[0].exception!.message).toBe("after-end");
  });

  // ─── addEvent ───────────────────────────────────────────────────

  it("addEvent records a named event", () => {
    const obs = new MemoryObservability();
    const span = obs.startSpan("op");
    span.addEvent("cache-hit");

    const records = obs.spanRecords();
    expect(records[0].events).toHaveLength(1);
    expect(records[0].events[0].name).toBe("cache-hit");
    expect(records[0].events[0].attrs).toBeUndefined();
  });

  it("addEvent records event with attributes", () => {
    const obs = new MemoryObservability();
    const span = obs.startSpan("op");
    span.addEvent("db.query", { db: "users", duration_ms: 42 });

    const records = obs.spanRecords();
    expect(records[0].events).toHaveLength(1);
    expect(records[0].events[0].name).toBe("db.query");
    expect(records[0].events[0].attrs).toEqual({ db: "users", duration_ms: 42 });
  });

  it("addEvent never throws after end()", () => {
    const obs = new MemoryObservability();
    const span = obs.startSpan("op");
    span.end();
    expect(() => span.addEvent("late-event")).not.toThrow();
    // Events still recorded even after end (adapter choice — user observation)
    const records = obs.spanRecords();
    expect(records[0].events).toHaveLength(1);
  });

  // ─── metric ─────────────────────────────────────────────────────

  it("metric records a named value", () => {
    const obs = new MemoryObservability();
    obs.metric("http_requests_total", 1);
    obs.metric("http_requests_total", 2);

    const records = obs.metricRecords();
    expect(records).toHaveLength(2);
    expect(records[0].name).toBe("http_requests_total");
    expect(records[0].value).toBe(1);
    expect(records[1].name).toBe("http_requests_total");
    expect(records[1].value).toBe(2);
  });

  it("metric records different names independently", () => {
    const obs = new MemoryObservability();
    obs.metric("cpu_usage", 0.5);
    obs.metric("memory_mb", 256);

    expect(obs.metricRecords()).toHaveLength(2);
    expect(obs.metricRecords()[1].name).toBe("memory_mb");
  });

  it("metric timestamps are set", () => {
    const obs = new MemoryObservability();
    const before = Date.now();
    obs.metric("latency_ms", 100);
    const after = Date.now();

    const ts = obs.metricRecords()[0].timestamp;
    expect(ts).toBeGreaterThanOrEqual(before);
    expect(ts).toBeLessThanOrEqual(after);
  });
});
