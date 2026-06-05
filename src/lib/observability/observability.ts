/**
 * Observability — OpenTelemetry / W3C traceparent abstraction
 * (architecture-ports.md §3, §7).
 *
 * The interface exposes distributed-tracing primitives:
 * - startSpan → Span (with optional parent context)
 * - inject  → W3C traceparent headers for outbound propagation
 * - extract ← W3C traceparent headers for inbound propagation
 * - metric  → one-dimensional numeric observation
 *
 * Adapters: MemoryObservability (test), OpenTelemetryObservability (production).
 *
 * FAULT PHILOSOPHY (§7): every hostile input REJECTS with a typed Error or
 * is a clear no-op/notify — NEVER silently corrupt or crash. Extract of a
 * malformed header returns null (broken propagation ≠ throw); missing headers
 * are not an error, they are the absence of a parent.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SpanCtx {
  traceId: string;
  spanId: string;
}

export interface Span {
  /** Immutable identity established at creation. */
  readonly ctx: SpanCtx;

  /** Mark the span as finished. Idempotent — subsequent calls are no-ops. */
  end(): void;

  /**
   * Attach an exception to the span for error tracking.
   * NEVER throws — a recording failure is swallowed and optionally logged
   * by the adapter (the caller's instrumentation path must not break).
   */
  recordException(err: unknown): void;

  /**
   * Annotate the span with a named event and optional structured attributes.
   * NEVER throws — same rationale as recordException.
   */
  addEvent(name: string, attrs?: Readonly<Record<string, unknown>>): void;
}

// ---------------------------------------------------------------------------
// Port
// ---------------------------------------------------------------------------

export interface Observability {
  /** Adapter label — "memory" | "otel". Never hardcoded in callers. */
  readonly name: string;

  /**
   * Start a new span. When `parent` is provided the child inherits its
   * traceId (distributed-trace continuation); a new spanId is always generated.
   *
   * @param name  Span display name / operation label.
   * @param parent  Optional parent SpanCtx. When absent the span creates a
   *                fresh trace root (new traceId + spanId).
   */
  startSpan(name: string, parent?: SpanCtx): Span;

  /**
   * Serialize a SpanCtx into W3C traceparent headers suitable for outbound
   * HTTP requests or message envelopes.
   *
   * Format: `{ traceparent: "00-${traceId}-${spanId}-01" }`
   * (version=00, trace-id, span-id, trace-flags=01=sampled).
   */
  inject(ctx: SpanCtx): Record<string, string>;

  /**
   * Deserialize W3C traceparent headers from an inbound request.
   *
   * Returns the parsed SpanCtx on success, or `null` when:
   * - the `traceparent` header is absent
   * - the header value does not match the `00-<32hex>-<16hex>-01` format
   * - trace-id or span-id contain non-hex characters or wrong lengths
   *
   * Broken propagation MUST NOT throw — the caller treats null as "no
   * parent context" and continues with a fresh trace.
   */
  extract(headers: Record<string, string>): SpanCtx | null;

  /**
   * Record a one-dimensional numeric observation (counter, gauge, or
   * histogram point).
   *
   * @param name   Metric identifier (e.g. "http_requests_total").
   * @param value  Observed value (monotonic counter values are caller
   *               responsibility; the adapter stores whatever is given).
   */
  metric(name: string, value: number): void;
}
