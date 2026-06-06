import { SystemGraph } from "../components/SystemGraph";
import { Mermaid } from "../components/Mermaid";
import { Callout, PageNav } from "../components/ui";

const flow = `flowchart LR
  B([Browser / your site]):::client -- WebSocket --> Q
  subgraph DO[SessionDO · Durable Object]
    direction TB
    Q[FIFO message queue]:::do --> CTRL[DoAgentController]:::core
    ROOT[buildControllerRuntime]:::core -. builds .-> CTRL
  end
  CTRL --> P1[/SandboxProvider port/]:::port
  CTRL --> P2[/CodingAgent port/]:::port
  CTRL --> P3[/EventSink port/]:::port
  CTRL --> P4[/SessionState port/]:::port
  CTRL --> P5[/Transport port/]:::port
  P1 --> R1[LocalProvider · S5]:::real
  P2 --> F2[EchoCodingAgent]:::fake
  P3 --> R3[SqlEventSink · S2]:::real
  P4 --> R4[DoSqliteSessionState · S3]:::real
  P5 --> F5[InProcessChannel]:::fake
  R3 -- reuse --> EXEC[SqlExecutor · port]:::exec
  R4 -- reuse --> EXEC
  EXEC -- factory --> SQL[(SqlStorage · DO SQLite)]:::store
  R3 -- broadcast events --> B
  classDef client fill:#e0e9f2,stroke:#335f86,color:#2b2422;
  classDef do fill:#f6ead0,stroke:#b07a1e,color:#2b2422;
  classDef core fill:#ffffff,stroke:#9a3b2e,color:#2b2422;
  classDef port fill:#f7f3ee,stroke:#8a7d76,color:#2b2422,stroke-dasharray:5 4;
  classDef fake fill:#f5e6e6,stroke:#9a3b2e,color:#2b2422,stroke-dasharray:3 3;
  classDef real fill:#e3efe4,stroke:#3f7d4f,color:#2b2422;
  classDef exec fill:#e8f0fe,stroke:#335f86,color:#2b2422,stroke-dasharray:5 4;
  classDef store fill:#fff7e6,stroke:#b07a1e,color:#2b2422;`;

export default function Architecture() {
  return (
    <>
      <section>
        <p className="eyebrow">Understand · the map</p>
        <h1>The architecture, as a system you can poke</h1>
        <p className="lede">
          This is the whole controller-mode system today. The browser talks to a Durable Object over
          one WebSocket; inside it, a composition root builds the controller, which drives three
          ports, which today resolve to fakes. Drag the nodes around — click one to see what it is
          and the file it lives in.
        </p>
      </section>

      <SystemGraph />

      <section>
        <Callout kind="rule" tag="The one rule this picture encodes">
          <p>
            The <strong>core</strong> (DoAgentController) only ever touches the dashed{" "}
            <strong>ports</strong>. It has no idea whether the green fakes or the dotted real
            adapters are behind them. That's why you swap a vendor by writing an adapter, not by
            editing the core — and why the whole thing is testable with zero infrastructure today.
          </p>
        </Callout>
      </section>

      <section>
        <h2>The same picture as a flow</h2>
        <p>
          If the graph is the "what," this is the "which way the data goes." One request in, a stream
          of events back out — all through the Durable Object.
        </p>
        <Mermaid chart={flow} />
        <p className="muted" style={{ fontSize: 13 }}>
          Want the step-by-step version with real code at each hop?{" "}
          <a href="#/data-flow">See "Why isn't it local anymore"</a>.
        </p>
      </section>

      <PageNav
        prev={{ to: "/", label: "Overview" }}
        next={{ to: "/data-flow", label: "Why isn't it local" }}
      />
    </>
  );
}
