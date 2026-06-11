import { CodeBlock, Callout, Badge, FileChip, Cite, PageNav } from "../components/ui";
import { Mermaid } from "../components/Mermaid";

export default function Logging() {
  return (
    <>
      <p className="eyebrow">Observability</p>
      <h1>See what's happening</h1>
      <p className="lede">
        The control plane emits one-line structured JSON logs joined by a{" "}
        <code>trace_id</code>. This page shows how to add a log line and how to
        read the stream.
      </p>

      <section>
        <h2>The logger</h2>
        <p>
          All control-plane logging goes through{" "}
          <FileChip>src/lib/logger.ts</FileChip> — a zero-dependency structured
          wide-event logger. Every line is flat single-line JSON emitted via{" "}
          <code>console.log</code>.
        </p>
        <p>
          Create a logger with{" "}
          <code>createLogger(component, context?, minLevel?)</code>:
        </p>
        <CodeBlock
          code={`import { createLogger, type Logger } from "./lib/logger";

const log = createLogger("session-do");                              // bare
const log = createLogger("router", { trace_id, request_id });        // with correlation context
const log = createLogger("router", { trace_id }, "debug");           // with minimum level
const childLog = log.child({ session_id, sandbox_id });              // derive a merged-context logger`}
          file="src/lib/logger.ts"
        />
        <p>
          <code>component</code> stamps a label on every line.{" "}
          <code>context</code> holds base fields (correlation IDs) merged into
          every line. <code>minLevel</code> defaults to <code>"info"</code> and
          is parsed from <code>env.LOG_LEVEL</code>.
        </p>
        <p>The returned <code>Logger</code> interface:</p>
        <CodeBlock
          code={`export interface Logger {
  debug(msg: string, data?: Record<string, unknown>): void;
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
  child(context: Record<string, unknown>): Logger;
}`}
          where={<>📍 <b>src/lib/logger.ts:20-27</b></>}
        />
        <p>
          The <code>msg</code> is always a dot-separated event name like{" "}
          <code>"controller.dispatch"</code> or <code>"http.request"</code>.
          The <code>data</code> parameter carries structured fields. Reserved
          keys (<code>level</code>, <code>service</code>, <code>component</code>
          , <code>msg</code>, <code>ts</code>, <code>event</code>) are stripped
          if a caller tries to set them. <code>service</code> is hardcoded to{" "}
          <code>"control-plane"</code> and <code>ts</code> (epoch ms) is
          auto-added. <code>Error</code> objects in <code>data.error</code> are
          decomposed to <code>error_message</code>, <code>error_stack</code>,{" "}
          <code>error_type</code>, and <code>error_code</code> before
          serialization.
        </p>
      </section>

      <section>
        <h2>Real examples from the code</h2>
        <p>
          Three verbatim log lines from{" "}
          <FileChip>src/do/session-do.ts</FileChip>.
        </p>
        <CodeBlock
          code={`this.log.info("controller.dispatch", {
  message_id: messageId,
  author_id: authorId,
});`}
          file="src/do/session-do.ts"
          where={<>📍 <b>src/do/session-do.ts</b> — <code>controller.dispatch</code></>}
        />
        <CodeBlock
          code={`this.log.info("controller.prompt.start", {
  message_id: messageId,
  model: session.model ?? null,
});`}
          file="src/do/session-do.ts"
          where={<>📍 <b>src/do/session-do.ts</b> — <code>controller.prompt.start</code></>}
        />
        <CodeBlock
          code={`this.log.error("controller.prompt.failed", {
  message_id: messageId,
  error: err instanceof Error ? err.message : String(err),
});`}
          file="src/do/session-do.ts"
          where={<>📍 <b>src/do/session-do.ts</b> — <code>controller.prompt.failed</code></>}
        />
      </section>

      <section>
        <h2>How trace_id ties it together</h2>
        <p>
          A <code>trace_id</code> is minted or adopted at the edge in the{" "}
          <FileChip>src/index.ts</FileChip> middleware and passed as logger
          context — not per-call. The middleware reads <code>x-trace-id</code>{" "}
          from the inbound request (allowing an external caller to seed it) or
          generates a fresh <code>crypto.randomUUID()</code>. It echoes it back
          as <code>x-trace-id</code> so callers can correlate.
        </p>
        <CodeBlock
          code={`// Whole-stack tracing: mint or adopt a trace_id at the edge
app.use("*", async (c, next) => {
  const correlation = correlationFromHeaders(new Headers(c.req.raw.headers));
  const log = rootLog.child({
    trace_id: correlation.trace_id,
    request_id: correlation.request_id,
  });
  c.set("correlation", correlation);
  c.set("log", log);
  // Echo back to the caller
  c.header("x-trace-id", correlation.trace_id);
  c.header("x-request-id", correlation.request_id);
  ...
});`}
          file="src/index.ts"
          where={<>📍 <b>src/index.ts:84-101</b></>}
        />
        <p>
          The <code>log</code> property on <code>SessionDO</code> is a getter
          that calls <code>this.baseLog.child(this.traceContext())</code>, so
          every log line from the Durable Object automatically carries the
          current <code>session_id</code>, <code>sandbox_id</code>,{" "}
          <code>trace_id</code>, and <code>request_id</code>.
          The <code>CorrelationContext</code> is forwarded to the SessionDO via{" "}
          <code>withCorrelationHeaders()</code> (
          <FileChip>src/lib/correlation.ts:91-95</FileChip>), which copies{" "}
          <code>x-trace-id</code> / <code>x-request-id</code> onto the forwarded
          request so downstream logs are joinable on one <code>trace_id</code>.
        </p>
      </section>

      <section>
        <h2>How to view logs</h2>
        <p>
          Use <code>npm run logs</code> (
          <FileChip>scripts/cf-logs.ts</FileChip>) to query historical Worker
          logs via the Cloudflare Observability Telemetry Query API. Set these
          environment variables first:
        </p>
        <ul>
          <li>
            <code>CLOUDFLARE_API_TOKEN</code> — API token with Workers:Read
            permission
          </li>
          <li>
            <code>CLOUDFLARE_ACCOUNT_ID</code> — Your Cloudflare account ID
          </li>
        </ul>
        <CodeBlock
          code={`npm run logs -- --trace <trace-id>                # search by trace_id
npm run logs -- --session <session-id>            # search by session_id
npm run logs -- --session abc123 --level error    # combine filters
npm run logs -- --trace abc123 --json | pbcopy    # raw JSON, pipe to clipboard for LLM
npm run logs -- --search "http.request" --mins 60 # free-text search, 60 min lookback
npm run logs -- --help                            # full usage`}
          file="scripts/cf-logs.ts"
        />
        <p>
          Flags: <code>--trace</code>, <code>--session</code>,{" "}
          <code>--request-id</code>, <code>--search</code>,{" "}
          <code>--level</code>, <code>--script</code>, <code>--mins</code>{" "}
          (default 30), <code>--limit</code> (default 1000),{" "}
          <code>--json</code>, <code>--all</code>.
        </p>
        <p>For real-time streaming, use wrangler:</p>
        <CodeBlock
          code={`npx wrangler tail               # live tail (needs wrangler.jsonc bindings)
npx wrangler tail --format json # JSON-formatted`}
        />
        <p>
          <code>npx wrangler tail</code> is less structured than the Telemetry
          API query but requires zero setup for live debugging.
        </p>
      </section>

      <Callout kind="warn" tag="Gotcha">
        <p>
          A FAILED agent run logs at <code>info</code> / <code>warn</code> —{" "}
          <code>execution.complete</code> <code>success:false</code> and{" "}
          <code>prompt.provider_error</code> are emitted at{" "}
          <strong>info and warn</strong> levels, <strong>NOT</strong>{" "}
          <code>error</code>. Running{" "}
          <code>npm run logs -- --level error</code> will silently miss failed
          agent executions. Use <code>--level warn</code> or omit the level
          filter to see them. See{" "}
          <FileChip>src/do/session-do.ts</FileChip>.
        </p>
      </Callout>

      <section>
        <h2>Add your own log line</h2>
        <p>A copy-pasteable template for a beginner:</p>
        <CodeBlock
          code={`// 1. Import the factory at the top of your file.
import { createLogger } from "./lib/logger";  // or relative path

// 2. Create a component logger (once, at module or constructor scope).
const log = createLogger("my-component");

// 3. Emit a line. msg is a dot-separated event name.
log.info("my.event_happened", {
  user_id: "usr_abc123",
  item_count: 42,
  // Optional: pass an Error and it gets decomposed automatically.
  // error: someError,
});

// In a SessionDO method (log is already available as this.log):
this.log.info("my.do_event", {
  session_id: this.sessionId,
  detail: "something happened",
});

// The log getter on SessionDO automatically merges trace_id + session_id +
// sandbox_id from the current correlation context -- you don't need to pass
// them manually.`}
        />
      </section>

      <PageNav
        prev={{ to: "/code-map", label: "Where to look" }}
        next={{ to: "/", label: "Back to overview" }}
      />
    </>
  );
}
