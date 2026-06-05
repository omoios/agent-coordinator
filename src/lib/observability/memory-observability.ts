/**
 * MemoryObservability — in-memory Observability adapter for tests.
 *
 * Records every span, event, exception, and metric into public arrays so
 * tests can assert on the full trace tree without a running OTel collector.
 *
 * - Child spans inherit parent traceId.
 * - inject/extract obey the W3C traceparent format.
 * - extract returns null on any malformed input (never throws).
 *
 * Spec: architecture-ports.md §3, §7.
 */

import type { Observability, Span, SpanCtx } from "./observability";

// ---------------------------------------------------------------------------
// Internal record types
// ---------------------------------------------------------------------------

export interface SpanRecord {
  name: string;
  ctx: SpanCtx;
  parentCtx?: SpanCtx;
  ended: boolean;
  events: Array<{ name: string; attrs?: Readonly<Record<string, unknown>> }>;
  exception?: { message: string; raw: unknown };
}

export interface MetricRecord {
  name: string;
  value: number;
  timestamp: number;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Generate a 32-hex-char trace id (UUID v4 → hex-dash-stripped). */
function newTraceId(): string {
  return crypto.randomUUID().replace(/-/g, "").padEnd(32, "0");
}

/** Generate a 16-hex-char span id. */
function newSpanId(): string {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 16).padEnd(16, "0");
}

/**
 * W3C traceparent format: `00-<32hex>-<16hex>-01`
 *
 * - version: 00 (two hex digits — we only accept 00 to reject future-incompatible versions)
 * - trace-id: 32 hex characters
 * - span-id: 16 hex characters
 * - trace-flags: 01 = sampled
 */
const TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-01$/i;

function parseTraceparent(value: string): SpanCtx | null {
  const m = TRACEPARENT_RE.exec(value);
  if (!m) return null;
  return { traceId: m[1].toLowerCase(), spanId: m[2].toLowerCase() };
}

// ---------------------------------------------------------------------------
// Internal Span implementation
// ---------------------------------------------------------------------------

type OnEnd = () => void;
type OnException = (err: unknown) => void;
type OnEvent = (name: string, attrs?: Readonly<Record<string, unknown>>) => void;

class MemorySpan implements Span {
  readonly ctx: SpanCtx;

  #ended = false;
  #onEnd: OnEnd;
  #onException: OnException;
  #onEvent: OnEvent;

  constructor(
    ctx: SpanCtx,
    onEnd: OnEnd,
    onException: OnException,
    onEvent: OnEvent,
  ) {
    this.ctx = ctx;
    this.#onEnd = onEnd;
    this.#onException = onException;
    this.#onEvent = onEvent;
  }

  end(): void {
    if (this.#ended) return; // idempotent
    this.#ended = true;
    this.#onEnd();
  }

  recordException(err: unknown): void {
    try {
      this.#onException(err);
    } catch {
      // Swallow — instrumentation path must never break.
    }
  }

  addEvent(name: string, attrs?: Readonly<Record<string, unknown>>): void {
    try {
      this.#onEvent(name, attrs);
    } catch {
      // Swallow — same rationale.
    }
  }
}

// ---------------------------------------------------------------------------
// Public adapter
// ---------------------------------------------------------------------------
export class MemoryObservability implements Observability {
  readonly name = "memory";
  readonly tenantId: string;

  constructor(opts?: { tenantId?: string }) {
    this.tenantId = opts?.tenantId ?? "";
  }

  readonly injectCalls: Record<string, string>[] = [];

  readonly #spanRecords: SpanRecord[] = [];
  readonly #metrics: MetricRecord[] = [];

  startSpan(name: string, parent?: SpanCtx): Span {
    const traceId = parent ? parent.traceId : newTraceId();
    const spanId = newSpanId();
    const ctx: SpanCtx = { traceId, spanId };
    const record: SpanRecord = {
      name,
      ctx,
      parentCtx: parent ? { ...parent } : undefined,
      ended: false,
      events: [],
    };

    this.#spanRecords.push(record);

    const span = new MemorySpan(
      ctx,
      () => {
        record.ended = true;
      },
      (err: unknown) => {
        const message =
          typeof err === "object" && err !== null && "message" in err
            ? String((err as { message: string }).message)
            : String(err);
        record.exception = { message, raw: err };
      },
      (evtName: string, attrs?: Readonly<Record<string, unknown>>) => {
        record.events.push({ name: evtName, attrs });
      },
    );

    return span;
  }

  inject(ctx: SpanCtx): Record<string, string> {
    const headers = {
      traceparent: `00-${ctx.traceId}-${ctx.spanId}-01`,
    };
    this.injectCalls.push(headers);
    return headers;
  }

  extract(headers: Record<string, string>): SpanCtx | null {
    const value = headers["traceparent"];
    if (typeof value !== "string") return null;
    return parseTraceparent(value);
  }

  metric(name: string, value: number): void {
    this.#metrics.push({ name, value, timestamp: Date.now() });
  }

  // ── Test helpers ───────────────────────────────────────────────

  /** All spans in creation order. */
  spanRecords(): readonly SpanRecord[] {
    return this.#spanRecords;
  }

  /** All metrics recorded so far. */
  metricRecords(): readonly MetricRecord[] {
    return this.#metrics;
  }
}
