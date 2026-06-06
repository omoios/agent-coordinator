import { CodeBlock, Callout, PageNav } from "../components/ui";
import { Mermaid } from "../components/Mermaid";

const seqDiagram = `sequenceDiagram
  participant B as Browser
  participant DO as SessionDO (Durable Object)
  participant C as DoAgentController
  participant A as EchoCodingAgent
  participant S as DoEventBroadcaster
  B->>DO: WebSocket: prompt "echo me back now"
  DO->>DO: INSERT message (SQLite) + processMessageQueue()
  DO->>C: #drainControllerPrompt -> ctrl.prompt()
  loop one per word
    C->>A: next event
    A-->>C: token {seq, text}
    C->>S: sink.append(event)
    S->>DO: persistEvent (SQLite) + broadcastToClients
    DO-->>B: WS frame {type token, seq, text}
  end
  A-->>C: execution_complete
  C->>S: append
  S-->>B: WS frame {execution_complete}
`;

export default function DataFlow() {
  return (
    <>
      <section>
        <p className="eyebrow">Your question</p>
        <h1>Why isn&apos;t it local anymore?</h1>
        <p className="lede">
          It <em>was</em> a plain in-process function call (the walking-skeleton test). Now the same
          controller runs inside the <strong>SessionDO</strong> — a stateful Cloudflare Durable
          Object — so your browser reaches it only over a WebSocket, and every event is persisted and
          broadcast on the way out.
        </p>
      </section>

      <section>
        <Callout kind="info" tag="Short answer">
          <p>
            The <strong>DoAgentController</strong> and the <strong>EchoCodingAgent</strong> you
            tested locally were wired directly in one process: a function called a function called a
            function. In controller mode, that same controller lives <em>inside</em> the{" "}
            <strong>SessionDO</strong>. The browser sends a WebSocket <code>prompt</code> message,
            the DO inserts it into SQLite, calls <code>#drainControllerPrompt</code>, and every
            token the agent yields is persisted to DO-local SQLite and broadcast as a WebSocket
            frame. Nothing stays local — everything goes through the Durable Object&apos;s request
            loop.
          </p>
        </Callout>
      </section>

      <section>
        <h2>The hop-by-hop path</h2>
        <p>
          Follow one prompt — <code>&quot;echo me back now&quot;</code> — from the browser through
          the Durable Object into the controller, and the six events that come back.
        </p>

        <h3>Hop 1 — Client opens the WebSocket</h3>
        <p>
          The Worker route <code>GET /api/sessions/:id/ws</code> resolves auth, computes the DO id
          from the org and session, and forwards the request to the SessionDO stub.
        </p>
        <CodeBlock
          code={`const doId = \`\${resolvedOrgId}:\${sessionId}\`;
const doStub = c.env.SESSION_DO.get(c.env.SESSION_DO.idFromName(doId));
return doStub.fetch(c.req.raw);`}
          file="src/index.ts"
          where={<>📍 <b>src/index.ts:1028-1030</b> — worker route forwards to the DO</>}
        />
        <p>
          The DO calls <code>handleWebSocketUpgrade</code> → <code>WebSocketPair()</code> →{" "}
          <code>ctx.acceptWebSocket(server, [&quot;client&quot;, wsId])</code> (line 454) and
          returns 101 Switching Protocols.
        </p>

        <h3>Hop 2 — Client sends <code>&quot;echo me back now&quot;</code> as a <code>&quot;prompt&quot;</code> message</h3>
        <p>
          The WebSocket frame arrives at <code>webSocketMessage</code> where the message row is
          inserted into DO-local SQLite, a <code>user_message</code> event is persisted,{" "}
          <code>prompt_queued</code> is broadcast, and then <code>processMessageQueue()</code> is
          called.
        </p>
        <CodeBlock
          code={`case "prompt": {
  const content = String(data.content || "");
  const authorId = String(data.author_id || "ws-client");
  if (!content) {
    ws.send(JSON.stringify({ type: "error", error: "content is required" }));
    break;
  }
  const msgId = crypto.randomUUID();
  this.sql.exec(
    "INSERT INTO messages (id, author_id, content) VALUES (?, ?, ?)",
    msgId, authorId, content,
  );
  this.persistEvent({ type: "user_message", messageId: msgId, authorId, content });
  this.broadcastToClients({ type: "prompt_queued", messageId: msgId, position: 0 });
  ws.send(JSON.stringify({ type: "prompt_created", messageId: msgId }));
  this.processMessageQueue();
  break;
}`}
          file="src/do/session-do.ts"
          where={<>📍 <b>src/do/session-do.ts:579-606</b> — the <code>&quot;prompt&quot;</code> case</>}
        />

        <h3>Hop 3 — <code>processMessageQueue</code> enqueues the controller drain</h3>
        <p>
          The single-flight guard (<code>isProcessing()</code>) prevents concurrent drains, the FIFO
          SELECT picks the oldest pending message, and the drain runs via{" "}
          <code>ctx.waitUntil()</code> so the DO stays alive while the async prompt runs.
        </p>
        <CodeBlock
          code={`private processMessageQueue(): void {
  if (this.isProcessing()) { return; }
  if (!this.isControllerMode()) {
    sandboxSockets = this.ctx.getWebSockets("sandbox");
    if (sandboxSockets.length === 0) { return; }
  }
  const stmt = this.sql.exec(
    "SELECT id, author_id, content FROM messages WHERE status = 'pending' ORDER BY created_at ASC LIMIT 1",
  );
  if (this.isControllerMode() && session) {
    this.ctx.waitUntil(
      this.#drainControllerPrompt(messageId, content, session),
    );
    return;
  }
}`}
          file="src/do/session-do.ts"
          where={<>📍 <b>src/do/session-do.ts:1774-1840</b> — <code>processMessageQueue</code> (trimmed)</>}
        />

        <h3>Hop 4 — <code>#drainControllerPrompt</code> calls <code>controller.prompt()</code></h3>
        <p>
          <code>#ensureControllerRun</code> lazily builds the <code>DoAgentController</code> on
          first call, then <code>ctrl.prompt()</code> drains the async iteration.
        </p>
        <CodeBlock
          code={`async #drainControllerPrompt(messageId, content, session): Promise<void> {
  try {
    const ctrl = await this.#ensureControllerRun();
    await ctrl.prompt(session.id, content, session.model ?? null);
    this.ctx.waitUntil(this.flushRunToPostgres("completed"));
    this.ctx.waitUntil(this.pushRunStatusChanged("completed", { messageId }));
  } catch (err) {
    this.ctx.waitUntil(this.flushRunToPostgres("failed"));
    this.processMessageQueue();
  }
}`}
          file="src/do/session-do.ts"
          where={<>📍 <b>src/do/session-do.ts:1708-1766</b> — <code>#drainControllerPrompt</code> (trimmed)</>}
        />

        <h3>Hop 5 — <code>DoAgentController.prompt</code> iterates the CodingAgent stream</h3>
        <p>
          Each <code>yield</code> from the EchoCodingAgent becomes one{" "}
          <code>await this.#sink.append(...)</code> — the <code>for await</code> serializes the
          stream so the next event is not consumed until the previous <code>append</code> resolves.
        </p>
        <CodeBlock
          code={`async prompt(runId: string, content: string, model: string | null): Promise<{ messageId: string }> {
  const state = this.#runs.get(runId);
  const messageId = crypto.randomUUID();
  for await (const event of this.#agent.prompt({ content, model, messageId })) {
    await this.#sink.append(runId, state.tenantId, event);
    state.lastSeq = event.seq;
  }
  return { messageId };
}`}
          file="src/lib/controller/controller-impl.ts"
          where={<>📍 <b>src/lib/controller/controller-impl.ts:120-143</b></>}
        />

        <h3>Hop 6 — EchoCodingAgent yields one <code>token</code> per word</h3>
        <p>
          For <code>&quot;echo me back now&quot;</code> this yields 6 events (seq 1–6): 4&times;{" "}
          <code>token</code>, 1&times; <code>step_finish</code>, 1&times;{" "}
          <code>execution_complete</code>.
        </p>
        <CodeBlock
          code={`async *prompt(input: { content: string; model: string | null; messageId: string }): AsyncIterable<AgentEvent> {
  const words = input.content.trim().split(/\\s+/);
  let seq = 0;
  for (const word of words) {
    yield { kind: "token", messageId: input.messageId, seq: ++seq, payload: { text: word + " " } };
  }
  yield { kind: "step_finish", messageId: input.messageId, seq: ++seq, payload: {} };
  yield { kind: "execution_complete", messageId: input.messageId, seq: ++seq, payload: {} };
}`}
          file="src/lib/agent/echo-coding-agent.ts"
          where={<>📍 <b>src/lib/agent/echo-coding-agent.ts:23-52</b></>}
        />

        <h3>Hop 7 — <code>DoEventBroadcaster.append</code> maps AgentEvent to wire + persist + broadcast</h3>
        <p>
          The payload spread (<code>...event.payload</code>) unwraps <code>{`{ text: "echo " }`}</code> so
          the wire event becomes <code>{`{ type: "token", messageId: "...", seq: 1, text: "echo " }`}</code>.
        </p>
        <CodeBlock
          code={`async append(_runId: string, _tenantId: string, event: AgentEvent): Promise<void> {
  const wire: Record<string, unknown> = {
    type: event.kind,
    messageId: event.messageId,
    seq: event.seq,
    ...event.payload,
  };
  this.#persist(wire);
  this.#broadcast({ type: "sandbox_event", event: wire });
}`}
          file="src/lib/controller/do-broadcast-sink.ts"
          where={<>📍 <b>src/lib/controller/do-broadcast-sink.ts:27-44</b></>}
        />

        <h3>Hop 8 — <code>persistEvent</code> writes to DO SQLite with ack-dedup</h3>
        <p>
          Each event is inserted into the <code>events</code> table. Token events (non-critical) have{" "}
          <code>ack_id = NULL</code> and are never deduplicated — every call appends a new row.
        </p>
        <CodeBlock
          code={`private persistEvent(event: Record<string, unknown>): void {
  const id = crypto.randomUUID();
  const eventType = String(event.type || "unknown");
  const messageId = event.messageId as string | null;
  const ackId = (event.ackId as string | undefined) ?? null;
  this.sql.exec(
    "INSERT OR IGNORE INTO events (id, type, data, message_id, ack_id) VALUES (?, ?, ?, ?, ?)",
    id, eventType, JSON.stringify(event), messageId, ackId,
  );
}`}
          file="src/do/session-do.ts"
          where={<>📍 <b>src/do/session-do.ts:767-785</b> — <code>persistEvent</code></>}
        />
        <p>The events table schema (line 280–288):</p>
        <CodeBlock
          code={`CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  data TEXT,
  message_id TEXT,
  ack_id TEXT,
  created_at INTEGER DEFAULT (unixepoch('subsecond'))
)`}
          file="src/do/session-do.ts"
          where={<>📍 <b>src/do/session-do.ts:280-288</b> — events table schema</>}
        />

        <h3>Hop 9 — <code>broadcastToClients</code> sends the WS frame</h3>
        <p>
          The DoEventBroadcaster wraps events in <code>{`{ type: "sandbox_event", event: {...} }`}</code>,
          and the client receives token frames followed by a <code>processing_status</code> frame
          when the drain completes.
        </p>
        <CodeBlock
          code={`private broadcastToClients(message: object): void {
  const payload = JSON.stringify(message);
  const clientSockets = this.ctx.getWebSockets("client");
  for (const ws of clientSockets) {
    try { ws.send(payload); } catch { /* socket may be closed — ignore */ }
  }
}`}
          file="src/do/session-do.ts"
          where={<>📍 <b>src/do/session-do.ts:1954-1964</b></>}
        />
      </section>

      <section>
        <h2>The whole sequence in one diagram</h2>
        <Mermaid chart={seqDiagram} />
      </section>

      <section>
        <h2>Local vs through-the-Durable-Object</h2>
        <p>
          The walking-skeleton test wires the same <code>DoAgentController</code> with all fakes in
          one process — no SQLite, no WebSockets, no serialization boundary. The controller-mode
          test drives the <strong>real SessionDO</strong>. Here is what the Durable Object
          concretely adds:
        </p>
        <table className="kv">
          <thead>
            <tr>
              <th>Concern</th>
              <th>Local (walking skeleton)</th>
              <th>Through the DO</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Event storage</td>
              <td><code>Map&lt;string, AgentEvent[]&gt;</code> in heap</td>
              <td>DO-local SQLite <code>events</code> table (line 280–288)</td>
            </tr>
            <tr>
              <td>Client broadcast</td>
              <td>None (no WS)</td>
              <td><code>broadcastToClients</code> sends to every connected client WS (line 1954–1964)</td>
            </tr>
            <tr>
              <td>Persistence</td>
              <td>Lost on garbage collection</td>
              <td>Survives DO hibernation; flushed to Postgres via <code>flushRunToPostgres</code> (line 1736)</td>
            </tr>
            <tr>
              <td>FIFO queue</td>
              <td>Direct <code>await controller.prompt(...)</code></td>
              <td><code>processMessageQueue</code> SELECTs oldest pending message from <code>messages</code> table (line 1791)</td>
            </tr>
            <tr>
              <td>Single-flight guard</td>
              <td>Caller responsibility</td>
              <td><code>isProcessing()</code> check + <code>messages.status</code> column (line 1805)</td>
            </tr>
            <tr>
              <td>Ack + critical-event resend</td>
              <td>N/A</td>
              <td><code>CRITICAL_EVENT_TYPES</code> + <code>ackId</code> + <code>pendingAcks</code> map (line 468–476, 620–634)</td>
            </tr>
            <tr>
              <td>Execution timeout</td>
              <td>N/A</td>
              <td><code>alarm()</code> watchdog: stuck message + <code>EXECUTION_TIMEOUT_MS</code> (line 864–877)</td>
            </tr>
            <tr>
              <td>Hibernation</td>
              <td>N/A</td>
              <td><code>ctx.setWebSocketAutoResponse(&quot;ping&quot;,&quot;pong&quot;)</code> (line 358–361); alarm reschedule (line 921–924)</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section>
        <h2>Streaming a lot of data — what to expect</h2>

        <h3>Every token is a persisted row + a WS frame</h3>
        <p>
          The EchoCodingAgent yields one <code>token</code> event per word. Each becomes one{" "}
          <code>INSERT</code> into the <code>events</code> table in DO SQLite (via{" "}
          <code>persistEvent</code>) and one <code>JSON.stringify</code> + <code>ws.send()</code>{" "}
          to every connected client (via <code>broadcastToClients</code>). A 1000-word prompt
          produces 1000 token rows and 1000 WS frames, plus the terminal <code>step_finish</code>{" "}
          and <code>execution_complete</code>.
        </p>

        <h3>Ordering by <code>seq</code></h3>
        <p>
          Each event carries a monotonic <code>seq</code> per <code>messageId</code>. The{" "}
          <code>DoAgentController.prompt</code> loop consumes the <code>AsyncIterable</code>{" "}
          sequentially — because <code>append</code> is awaited, the next token is not yielded until
          the previous one is persisted and broadcast. Token order is guaranteed.
        </p>
        <CodeBlock
          code={`for await (const event of this.#agent.prompt(...)) {
  await this.#sink.append(runId, state.tenantId, event);
  state.lastSeq = event.seq;
}`}
          file="src/lib/controller/controller-impl.ts"
          where={<>📍 <b>src/lib/controller/controller-impl.ts:125-131</b> — serialized iteration (trimmed)</>}
        />

        <Callout kind="warn" tag="Inference">
          <p>
            <strong>No backpressure mechanism visible.</strong> There is no buffering, windowing, or
            flow control between the controller loop and the client WS.{" "}
            <code>broadcastToClients</code> calls <code>ws.send(payload)</code> synchronously in a{" "}
            <code>for</code> loop. The DO does not check <code>ws.bufferedAmount</code>. On very long
            streams (tens of thousands of tokens), the in-memory buffer could grow large enough to
            exhaust the DO&apos;s 128 MB memory limit. The DO&apos;s <code>ctx.waitUntil</code> keeps
            the DO alive during the drain, so the buffer is not reclaimed until the prompt completes.
          </p>
        </Callout>

        <h3>Critical-event ackId dedup is not per-token</h3>
        <p>
          Token events are <strong>not</strong> critical. They have <code>ack_id = NULL</code> and
          are never re-sent. The <code>INSERT OR IGNORE</code> on <code>events</code> with a
          non-NULL <code>ack_id</code> does not apply to token rows — every{" "}
          <code>persistEvent</code> for a token appends a new row. Only{" "}
          <code>execution_complete</code>, <code>error</code>, <code>snapshot_ready</code>,{" "}
          <code>push_complete</code>, and <code>push_error</code> receive deterministic ack IDs.
        </p>

        <Callout kind="warn" tag="Inference">
          <p>
            <strong>DO SQLite row growth.</strong> Each token row is roughly 200–400 bytes (UUID +
            type + JSON data + message_id). 1000 tokens ≈ 200–400 KB. The <code>events</code> table
            is never pruned for controller mode — the <code>cleanupOldMessages</code> path in{" "}
            <code>alarm()</code> at line 916 is guarded by <code>isProcessing()</code> and only runs
            for inactivity. Long-running sessions with many prompts accumulate events in DO SQLite
            until the DO is reclaimed.
          </p>
        </Callout>

        <h3>Controller-mode skips the sandbox WS entirely</h3>
        <p>
          In controller mode the <code>processMessageQueue</code> drain goes directly to{" "}
          <code>#drainControllerPrompt</code> — no WS round-trip to a sandbox bridge, no{" "}
          <code>prompt</code> frame encoded/decoded, no bridge latency. The entire latency is the
          DO&apos;s own serialized event loop.
        </p>
        <CodeBlock
          code={`if (!this.isControllerMode()) {
  sandboxSockets = this.ctx.getWebSockets("sandbox");
  if (sandboxSockets.length === 0) { return; }
}`}
          file="src/do/session-do.ts"
          where={<>📍 <b>src/do/session-do.ts:1782-1788</b> — sandbox WS skip (trimmed)</>}
        />

        <Callout kind="warn" tag="Inference">
          <p>
            <strong>Message-size considerations.</strong> The prompt content comes from{" "}
            <code>SELECT content FROM messages</code> (a TEXT column). There is no explicit size
            limit enforced in the controller prompt path — the only constraint is Cloudflare
            DO&apos;s 128 MB memory limit and the maximum DO request size (128 MB). The WebSocket
            frame size limit for Cloudflare DO is 1 MB per frame. A prompt whose JSON-serialized
            form exceeds 1 MB would be broken by the client-side WS framing, not by the DO.
          </p>
        </Callout>
      </section>

      <PageNav
        prev={{ to: "/architecture", label: "Architecture map" }}
        next={{ to: "/functional-di", label: "Functional DI" }}
      />
    </>
  );
}
