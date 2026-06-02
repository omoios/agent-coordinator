/**
 * Request correlation for whole-stack tracing.
 *
 * A single `trace_id` (plus a per-hop `request_id`, and optional
 * `session_id`/`sandbox_id`) is propagated across every service boundary via
 * `x-*` HTTP headers — Worker → SessionDO → Modal → sandbox bridge → OpenCode.
 * Filtering structured logs on one `trace_id` then reconstructs an end-to-end
 * request. The Modal data plane and sandbox runtime already read these headers
 * (see `packages/modal-infra/src/web_api.py`); this module is the control-plane
 * half that mints and forwards them.
 */

/** Correlation IDs carried across service boundaries. */
export interface CorrelationContext {
  /** End-to-end trace ID (UUID), propagated via `x-trace-id`. */
  trace_id: string;
  /** Per-hop request ID (short), propagated via `x-request-id`. */
  request_id: string;
  /** Session ID, when the operation is session-scoped (`x-session-id`). */
  session_id?: string;
  /** Sandbox ID, when the operation is sandbox-scoped (`x-sandbox-id`). */
  sandbox_id?: string;
}

/**
 * Read correlation from inbound headers, minting fresh IDs when absent.
 * An external caller may seed `x-trace-id` to join its own trace; otherwise we
 * start a new one at the edge.
 */
export function correlationFromHeaders(headers: Headers): CorrelationContext {
  const ctx: CorrelationContext = {
    trace_id: headers.get("x-trace-id") || crypto.randomUUID(),
    request_id: headers.get("x-request-id") || crypto.randomUUID().slice(0, 8),
  };
  const sessionId = headers.get("x-session-id");
  const sandboxId = headers.get("x-sandbox-id");
  if (sessionId) ctx.session_id = sessionId;
  if (sandboxId) ctx.sandbox_id = sandboxId;
  return ctx;
}

/** Set the `x-*` correlation headers on a `Headers` object (returns it for chaining). */
export function applyCorrelationHeaders(
  headers: Headers,
  ctx: CorrelationContext,
): Headers {
  headers.set("x-trace-id", ctx.trace_id);
  headers.set("x-request-id", ctx.request_id);
  if (ctx.session_id) headers.set("x-session-id", ctx.session_id);
  if (ctx.sandbox_id) headers.set("x-sandbox-id", ctx.sandbox_id);
  return headers;
}

/** Correlation headers as a plain record, for `fetch(..., { headers })` calls (e.g. Modal). */
export function correlationHeaderRecord(
  ctx: CorrelationContext,
): Record<string, string> {
  const record: Record<string, string> = {
    "x-trace-id": ctx.trace_id,
    "x-request-id": ctx.request_id,
  };
  if (ctx.session_id) record["x-session-id"] = ctx.session_id;
  if (ctx.sandbox_id) record["x-sandbox-id"] = ctx.sandbox_id;
  return record;
}

/**
 * Clone a request with correlation headers added, for forwarding into the
 * SessionDO. Method, URL, and body are preserved; only headers change.
 */
export function withCorrelationHeaders(
  request: Request,
  ctx: CorrelationContext,
): Request {
  const headers = applyCorrelationHeaders(new Headers(request.headers), ctx);
  return new Request(request, { headers });
}
