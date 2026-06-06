import { CodeBlock, Callout, FileChip, PageNav } from "../components/ui";

const classical = `// Classical OOP DI (what you're used to: Java / C# / Angular)
@Injectable()
class AgentController {
  constructor(
    private provider: SandboxProvider,
    private agent: CodingAgent,
    private sink: EventSink,
  ) {}
}
// somewhere: container.register(SandboxProvider, ModalProvider); ...`;

const port = `// A "port" is just a TypeScript interface — COMPILE-TIME ONLY.
export interface CodingAgent {
  readonly name: string;
  startSession(handle: SandboxHandle): Promise<{ agentSessionId: string }>;
  prompt(input: { content: string; model: string | null }): AsyncIterable<AgentEvent>;
  stop(reason: string): Promise<void>;
  status(): Promise<{ healthy: boolean; detail?: string }>;
}`;

const ctor = `// The controller takes dependencies as a plain object of VALUES.
// No container, no decorators, no reflection.
return new DoAgentController({ provider, agent, sink });`;

const root = `// Functional DI = a function that takes deps and returns the wired thing.
export function buildControllerRuntime(opts: ControllerRuntimeOpts): DoAgentController {
  let provider: SandboxProvider = new FakeProvider();      // pick the value...
  let agent: CodingAgent = new EchoCodingAgent();          // ...
  let sink: EventSink = new DoEventBroadcaster(opts.persist, opts.broadcast);
  return new DoAgentController({ provider, agent, sink }); // ...and inject it.
}`;

const drizzleFactory = `// Drizzle-style factory: inject the connection once, return a configured
// port object. Consumer depends on SqlExecutor (interface), never on
// SqlStorage (CF concrete). Swap backends = new factory.
export function createDoSqlExecutor(sql: SqlStorage): SqlExecutor {
  return {
    exec(statement, ...params) { sql.exec(statement, ...params); },
    query<T>(statement, ...params) {
      return sql.exec(statement, ...params).toArray() as unknown as T[];
    },
  };
}
// Usage in the DO — memoized once, reused everywhere:
this.sqlExecutor ??= createDoSqlExecutor(this.sql);`;

const chain = `// One executor, two adapters. Controller sees neither SqlStorage
// nor concrete adapters — only the port interfaces.
// Inside SessionDO.#buildController():
this.sqlExecutor  ??= createDoSqlExecutor(this.sql);
this.sessionState ??= new DoSqliteSessionState(this.sqlExecutor!);

return buildControllerRuntime({
  persist:         (e) => this.persistEvent(e),
  broadcast:       (m) => this.broadcastToClients(m),
  db:              this.sqlExecutor,    // → SqlEventSink (S2)
  sessionState:    this.sessionState,   // → DoSqliteSessionState (S3)
});

// Inside buildControllerRuntime (the composition root):
const sink = new SqlEventSink(opts.db!); // same executor instance
return new DoAgentController({
  provider, agent,
  sink,              // depends on EventSink, never on SqlEventSink
  sessionState: opts.sessionState, // depends on SessionStateLog, never on DoSqliteSessionState
});`;

export default function FunctionalDI() {
  return (
    <>
      <section>
        <p className="eyebrow">The style</p>
        <h1>Functional dependency injection, the JavaScript way</h1>
        <p className="lede">
          You said it well: the object structure is basically gone, and DI "isn't a big deal" — it's
          just a little different from what you're used to. Here's the precise version of that. You're
          doing <strong>functional DI</strong>: dependencies are plain values you pass as arguments,
          and the "container" is a single function you can read top to bottom. No framework, no
          decorators, no reflection.
        </p>
      </section>

      <section>
        <h2>The two kinds of DI</h2>
        <div className="cols">
          <div>
            <div className="col-label before">What you're used to (classical OOP)</div>
            <CodeBlock code={classical} />
            <p className="muted" style={{ fontSize: 14 }}>
              A container resolves dependencies by type, off-screen. You configure it; it wires.
            </p>
          </div>
          <div>
            <div className="col-label after">What we do (functional)</div>
            <CodeBlock code={port} file="src/lib/agent/coding-agent.ts" />
            <CodeBlock code={ctor} file="src/lib/controller/controller-impl.ts" />
            <CodeBlock code={root} file="src/lib/controller/create-controller.ts" />
            <p className="muted" style={{ fontSize: 14 }}>
              Dependencies are values. The "container" is one function. Read it top to bottom.
            </p>
          </div>
        </div>
      </section>

      <section>
        <h2>The one adjustment coming from classical DI</h2>
        <Callout kind="warn" tag="Mind the shift">
          <p>
            Nothing auto-resolves. <strong>You</strong> wire it, by hand, in the composition root —
            register, no lifetime to reason about. If you want to know what's injected, you read{" "}
            <FileChip>src/lib/controller/create-controller.ts</FileChip> — top to bottom, no surprises.
          </p>
        </Callout>
      </section>

      <section>
        <h2>Drizzle-style factory — the pattern we actually use</h2>
        <p className="lede">
          Instead of <code>class SqlEventSink implements EventSink &#123; constructor(sql: SqlStorage) &#125;</code>,
          inject the connection once, return a configured port object. One factory, many consumers.
        </p>
        <CodeBlock code={drizzleFactory} file="src/lib/controller/do-sql-executor.ts" />
        <Callout kind="ok" tag="Why this works">
          <p>
            The consumer depends on <code>SqlExecutor</code> (the interface), never on <code>SqlStorage</code>
            (Cloudflare's concrete API). Swap the backend = write a new factory. The adapter never changes.
            This is DIP without a DI container — just a function that returns an object.
          </p>
        </Callout>
      </section>

      <section>
        <h2>The full composition chain — one executor, two adapters</h2>
        <CodeBlock code={chain} file="src/do/session-do.ts + create-controller.ts" />
        <Callout kind="info" tag="DIP all the way down">
          <p>
            <strong>SqlStorage</strong> (CF concrete) → <strong>SqlExecutor</strong> (our port) →
            <strong>SqlEventSink</strong> (S2) + <strong>DoSqliteSessionState</strong> (S3).
            Both adapters share one executor instance. The controller never sees <code>SqlStorage</code>.
            Swap backends = new factory, zero changes to adapters or controller.
          </p>
        </Callout>
      </section>

      <section>
        <h2>Where to look</h2>
        <table className="kv">
          <tbody>
            <tr>
              <td><FileChip>src/lib/controller/controller-impl.ts</FileChip></td>
              <td>The one stateful object — constructor-injected with ports.</td>
            </tr>
            <tr>
              <td><FileChip>src/lib/controller/create-controller.ts</FileChip></td>
              <td>Functional DI: the function that names values and injects them.</td>
            </tr>
            <tr>
              <td><FileChip>src/lib/controller/do-sql-executor.ts</FileChip></td>
              <td>Drizzle-style factory: SqlStorage → SqlExecutor.</td>
            </tr>
            <tr>
              <td><FileChip>src/lib/session/do-sqlite-session-state.ts</FileChip></td>
              <td>Adapter reusing the same SqlExecutor as SqlEventSink.</td>
            </tr>
          </tbody>
        </table>
      </section>

      <PageNav
        prev={{ to: "/data-flow", label: "Why isn't it local" }}
        next={{ to: "/roadmap", label: "Roadmap & sprints" }}
      />
    </>
  );
}
