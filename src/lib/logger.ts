/**
 * Structured wide-event logger for the control-plane Worker.
 *
 * Emits flat single-line JSON that Cloudflare Workers Logs indexes for querying.
 * Every line carries `level/service/component/msg/ts`; callers add correlation
 * IDs (`trace_id`, `request_id`, `session_id`, `sandbox_id`) and event fields so
 * a request can be reconstructed end-to-end by filtering on one `trace_id`.
 * Zero dependencies. Ported from the upstream `@open-inspect/shared` logger.
 *
 *   const log = createLogger("router", { trace_id }).child({ session_id });
 *   log.info("http.request", { status: 200, duration_ms: 12 });  // msg = event name
 */

const LEVELS = { debug: 0, info: 1, warn: 2, error: 3 } as const;

/** Recognized log severity levels. */
export type LogLevel = keyof typeof LEVELS;

/** Structured logger handle. */
export interface Logger {
  debug(msg: string, data?: Record<string, unknown>): void;
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
  /** Derive a logger that merges additional context into every line. */
  child(context: Record<string, unknown>): Logger;
}

/** This service's identity, stamped on every line. */
const SERVICE_NAME = "control-plane";

/** Keys the logger owns — context and data cannot overwrite these. */
const RESERVED_KEYS = new Set(["level", "service", "component", "msg", "ts", "event"]);

/** Map a level to the console method that carries the right severity for tooling. */
const CONSOLE_METHOD: Record<LogLevel, "log" | "warn" | "error"> = {
  debug: "log",
  info: "log",
  warn: "warn",
  error: "error",
};

/** Drop reserved keys so callers can't clobber logger-owned fields. */
function stripReserved(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(obj)) {
    if (!RESERVED_KEYS.has(key)) out[key] = obj[key];
  }
  return out;
}

/**
 * Create a structured logger.
 *
 * @param component Logical component (e.g. "router", "session-do").
 * @param context   Base fields included on every line (e.g. correlation IDs).
 * @param minLevel  Minimum severity to emit (default "info").
 */
export function createLogger(
  component: string,
  context: Record<string, unknown> = {},
  minLevel: LogLevel = "info",
): Logger {
  const safeContext = stripReserved(context);

  const emit = (level: LogLevel, msg: string, data?: Record<string, unknown>) => {
    if (LEVELS[level] < LEVELS[minLevel]) return;

    const extra: Record<string, unknown> = data ? stripReserved(data) : {};
    if (extra.error instanceof Error) {
      const err = extra.error;
      extra.error_message = err.message;
      extra.error_stack = err.stack;
      extra.error_type = err.constructor.name;
      if ("code" in err && typeof (err as Record<string, unknown>).code === "string") {
        extra.error_code = (err as Record<string, unknown>).code;
      }
      delete extra.error;
    }

    try {
      console[CONSOLE_METHOD[level]](
        JSON.stringify({
          level,
          service: SERVICE_NAME,
          component,
          msg,
          ...safeContext,
          ...extra,
          ts: Date.now(),
        }),
      );
    } catch {
      // bigint / circular / other stringify failure — never lose the event entirely.
      console.error(
        JSON.stringify({
          level: "error",
          service: SERVICE_NAME,
          component,
          msg: "LOG_SERIALIZE_FAILURE",
          original_msg: msg,
          original_level: level,
          ts: Date.now(),
        }),
      );
    }
  };

  return {
    debug: (msg, data) => emit("debug", msg, data),
    info: (msg, data) => emit("info", msg, data),
    warn: (msg, data) => emit("warn", msg, data),
    error: (msg, data) => emit("error", msg, data),
    child: (childContext) =>
      createLogger(component, { ...safeContext, ...stripReserved(childContext) }, minLevel),
  };
}

/** Parse a LOG_LEVEL env string into a valid level, defaulting to "info". */
export function parseLogLevel(value?: string): LogLevel {
  if (value && Object.prototype.hasOwnProperty.call(LEVELS, value)) return value as LogLevel;
  return "info";
}

const rootLogger = createLogger("app");

/**
 * Backward-compatible helper. Prefer `createLogger(component).child(correlation)`
 * for new code so lines carry component + correlation context.
 */
export function structuredLog(
  level: LogLevel,
  message: string,
  meta?: Record<string, unknown>,
): void {
  rootLogger[level](message, meta);
}
