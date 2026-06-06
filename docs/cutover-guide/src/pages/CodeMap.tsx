import { FileChip, Callout, PageNav } from "../components/ui";

function Row({
  file,
  what,
  symbol,
  open,
}: {
  file: string;
  what: string;
  symbol: string;
  open: string;
}) {
  return (
    <tr>
      <td>
        <FileChip>{file}</FileChip>
      </td>
      <td>{what}</td>
      <td>
        <code>{symbol}</code>
      </td>
      <td>{open}</td>
    </tr>
  );
}

function Section({ heading, rows }: { heading: string; rows: React.ReactNode }) {
  return (
    <section>
      <h2>{heading}</h2>
      <table className="kv">
        <thead>
          <tr>
            <th>File</th>
            <th>What it is</th>
            <th>Key symbol</th>
            <th>Open when</th>
          </tr>
        </thead>
        <tbody>{rows}</tbody>
      </table>
    </section>
  );
}

export default function CodeMap() {
  return (
    <>
      <section>
        <p className="eyebrow">Navigation</p>
        <h1>Where to look in the code</h1>
        <p className="lede">
          These are the files that matter, grouped by layer — each with what it is and when to open
          it.
        </p>
      </section>

      <Section
        heading="Port interfaces (innermost hexagon)"
        rows={
          <>
            <Row
              file="src/lib/controller/agent-controller.ts"
              what="AgentController interface — the permanent sandbox-facing service that owns provider selection, sandbox lifecycle, heartbeat, orphan cleanup"
              symbol="AgentController (line 18)"
              open="…you need to understand WHAT the controller does: startRun → prompt → cancel → snapshot"
            />
            <Row
              file="src/lib/sandbox/provider.ts"
              what="SandboxProvider interface — 13-state lifecycle contract for any sandbox backend (Modal, Daytona, Fake)"
              symbol="SandboxProvider (line 72)"
              open="…adding a new sandbox provider or changing what the lifecycle contract requires"
            />
            <Row
              file="src/lib/agent/coding-agent.ts"
              what="CodingAgent interface — abstracts any coding agent (OpenCode, Claude Code, Codex, Echo) from the controller"
              symbol="CodingAgent (line 30)"
              open="…swapping the agent inside the sandbox or understanding the prompt → AsyncIterable&lt;AgentEvent&gt; contract"
            />
            <Row
              file="src/lib/controller/event-sink.ts"
              what="EventSink interface + MemoryEventSink + PgEventSink — idempotent event ingestion"
              symbol="EventSink (line 18), PgEventSink (line 42), MemoryEventSink (line 84)"
              open="…persisting controller agent events or writing a test that needs to assert on the event stream"
            />
            <Row
              file="src/lib/transport/transport.ts"
              what="TransportChannel port — ordered, at-least-once, idempotent event↔command pipe to a sandbox"
              symbol="TransportChannel (line 38)"
              open="…changing how control-plane ↔ sandbox events flow"
            />
            <Row
              file="src/lib/ports/registry.ts"
              what="Conformance Registry — declarative ledger of all 15 ports with their planes, fakes, real adapters, and fault catalogs"
              symbol="PORT_REGISTRY (line 42)"
              open="…adding a new port or checking which adapters exist for any port"
            />
          </>
        }
      />

      <Section
        heading="Controller implementation &amp; composition root"
        rows={
          <>
            <Row
              file="src/lib/controller/controller-impl.ts"
              what="DoAgentController — the T1 (per-session DO) controller implementation with provider/agent/sink DI"
              symbol="DoAgentController (line 60)"
              open="…changing how the controller spawns, prompts, snapshots, cancels, or recovers runs"
            />
            <Row
              file="src/lib/controller/create-controller.ts"
              what="Composition root — ONE place that wires concrete adapters into DoAgentController"
              symbol="buildControllerRuntime() (line 56)"
              open="…swapping a fake for a real adapter (one line change per adapter, per architecture rule)"
            />
            <Row
              file="src/lib/controller/do-broadcast-sink.ts"
              what="DoEventBroadcaster — EventSink that pushes agent events onto the DO's persist+broadcast pipeline"
              symbol="DoEventBroadcaster (line 17)"
              open="…understanding how controller events reach the frontend WebSocket"
            />
          </>
        }
      />

      <Section
        heading="Fake / test adapters"
        rows={
          <>
            <Row
              file="src/lib/sandbox/fake-provider.ts"
              what="FakeProvider — in-memory deterministic SandboxProvider with full state machine + test helpers"
              symbol="FakeProvider (line 72)"
              open="…writing a test that needs a sandbox without network or Modal"
            />
            <Row
              file="src/lib/agent/echo-coding-agent.ts"
              what="EchoCodingAgent — echoes prompt words back as token events, no LLM needed"
              symbol="EchoCodingAgent (line 10)"
              open="…testing the DO controller path end-to-end with a local feedback loop"
            />
            <Row
              file="src/lib/ports/disruptor.ts"
              what="Chaos layer — DisruptingProvider / DisruptingCodingAgent / DisruptingEventSink wrappers for fault injection"
              symbol="DisruptingProvider (line 37), DisruptingCodingAgent (line 111), DisruptingEventSink (line 175)"
              open="…adding a fault seam or writing a fail-closed disruption test"
            />
          </>
        }
      />

      <Section
        heading="SessionDO (the core Durable Object)"
        rows={
          <>
            <Row
              file="src/do/session-do.ts"
              what="SessionDO — the one DO/session owning SQLite, WebSocket hub, FIFO message queue, sandbox spawn, controller mode"
              symbol="class SessionDo (line ~155), isControllerMode() (line 350)"
              open="…anything related to DO lifecycle, queue dispatch, bridge event processing, or controller-mode cutover"
            />
          </>
        }
      />

      <Section
        heading="Tests (proving the architecture)"
        rows={
          <>
            <Row
              file="test/integration/walking-skeleton.test.ts"
              what="Walking skeleton — full run lifecycle in-memory with ALL fakes, zero infra, proving the domain works"
              symbol='describe("walking skeleton") (line 47)'
              open="…you need to understand the full controller lifecycle (spawn → prompt → snapshot → cancel)"
            />
            <Row
              file="test/integration/controller-mode-do.test.ts"
              what="Controller-mode cutover proof — same lifecycle THROUGH the real SessionDO with EchoCodingAgent"
              symbol='describe("controller mode") (line ~55)'
              open="…proving the controller+DO integration works end-to-end with the real WS broadcast path"
            />
            <Row
              file="test/integration/controller-mode-disruption-do.test.ts"
              what="Disruption proof — break provider.create / sink.append / agent.error through the real SessionDO, assert fail-closed"
              symbol='describe("controller-mode disruption") (line ~55)'
              open="…making sure each fault seam is exercised through the actual DO (not just in-memory)"
            />
            <Row
              file="test/ports/conformance-registry.test.ts"
              what="Conformance registry tripwire — every declared fake must resolve, every port must have faults"
              symbol='describe("conformance registry") (line 62)'
              open="…renaming a fake adapter or adding a new port without its fake/faults (this test fails = red build)"
            />
            <Row
              file="test/integration/disruption.test.ts"
              what="In-memory disruption tests (DoAgentController + chaos wrappers, no DO) — faster than the DO variant"
              symbol="—"
              open="…iterating on a new fault seam before running the full DO test"
            />
          </>
        }
      />

      <section>
        <Callout kind="rule" tag="The shape">
          <p>
            Innermost = port interfaces (the core depends only on these); around them = the
            controller + the one composition root; outside = adapters (fakes today, real later); the
            DO hosts it; tests prove it.
          </p>
        </Callout>
      </section>

      <PageNav
        prev={{ to: "/roadmap", label: "Roadmap" }}
        next={{ to: "/logging", label: "See what's happening" }}
      />
    </>
  );
}
