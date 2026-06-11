import { useParams, Link } from "react-router-dom";
import { PageNav } from "../components/ui";
import data from "../data/traces.json";

interface Hop { n: number; label: string; detail: string; ok: boolean; }
interface TraceEvent { kind: string; detail: string; }
interface TraceRecord {
  scenario: string;
  title: string;
  sessionId: string;
  messageId: string;
  finalStatus: string;
  result: "pass" | "fail";
  hops: Hop[];
  events: TraceEvent[];
}
interface TraceData {
  capturedAt: string;
  source: string;
  path: string;
  traces: TraceRecord[];
}

const traceData = data as TraceData;

const ICON_BY_KIND: Record<string, string> = {
  prompt_queued: "▸",
  token: "⬡",
  reasoning: "◇",
  tool_call: "⬢",
  tool_result: "⬣",
  step_finish: "◆",
  execution_complete: "⬟",
  error: "✕",
};
const iconFor = (kind: string): string => ICON_BY_KIND[kind] ?? "⬠";

function RealBanner() {
  return (
    <div
      style={{
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderLeft: "3px solid var(--accent)",
        borderRadius: 6,
        padding: "10px 14px",
        marginBottom: 20,
        fontSize: "0.85rem",
      }}
    >
      <strong style={{ color: "var(--accent)" }}>● REAL CAPTURE</strong> — these
      traces are the actual output of{" "}
      <code>{traceData.source}</code> driving the real Durable Object, real
      WebSocket, and real D1 over the controller path. They are NOT an animation
      and NOT pre-written.{" "}
      <div style={{ marginTop: 6, color: "var(--muted)" }}>
        Path: {traceData.path}
      </div>
      <div style={{ marginTop: 4, color: "var(--muted)" }}>
        Captured {new Date(traceData.capturedAt).toLocaleString()} · regenerate
        with <code>npm run trace:capture</code>
      </div>
    </div>
  );
}

export function TracesIndex() {
  return (
    <>
      <section>
        <h1>Pipeline Traces</h1>
        <p className="lede">
          {traceData.traces.length} real end-to-end runs through the cutover
          pipeline: HTTP message → DO message queue → DoAgentController →
          EventSink → WebSocket broadcast. Click a scenario to see every hop and
          event by ID.
        </p>
        <RealBanner />
      </section>

      <table className="kv">
        <thead>
          <tr>
            <th>Scenario</th>
            <th>What it exercises</th>
            <th>Events</th>
            <th>Final status</th>
            <th>Result</th>
          </tr>
        </thead>
        <tbody>
          {traceData.traces.map((t) => (
            <tr key={t.scenario}>
              <td>
                <Link to={`/traces/${t.scenario}`}>
                  <code>{t.scenario}</code>
                </Link>
              </td>
              <td>{t.title}</td>
              <td>{t.events.length}</td>
              <td><code>{t.finalStatus}</code></td>
              <td style={{ color: t.result === "pass" ? "var(--accent)" : "var(--danger, #c0392b)" }}>
                {t.result === "pass" ? "✓ pass" : "✗ fail"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export function TraceDetail() {
  const { scenario } = useParams<{ scenario: string }>();
  const trace = traceData.traces.find((t) => t.scenario === scenario);

  if (!trace) {
    return (
      <section>
        <h1>Trace not found</h1>
        <p>
          No scenario <code>{scenario}</code>.{" "}
          <Link to="/traces">Back to trace index</Link>.
        </p>
      </section>
    );
  }

  return (
    <>
      <section>
        <Link to="/traces" className="back">← All traces</Link>
        <h1><code>{trace.scenario}</code></h1>
        <p className="lede">{trace.title}</p>
        <RealBanner />
        <table className="kv" style={{ marginTop: 16 }}>
          <tbody>
            <tr><td>Session ID</td><td><code>{trace.sessionId}</code></td></tr>
            <tr><td>Message ID</td><td><code>{trace.messageId}</code></td></tr>
            <tr><td>Final status</td><td><code>{trace.finalStatus}</code></td></tr>
            <tr>
              <td>Result</td>
              <td style={{ color: trace.result === "pass" ? "var(--accent)" : "var(--danger, #c0392b)" }}>
                {trace.result === "pass" ? "✓ pass" : "✗ fail"}
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      <section>
        <h2>Hops ({trace.hops.length})</h2>
        <table className="kv">
          <thead>
            <tr><th>#</th><th></th><th>Stage</th><th>Detail</th></tr>
          </thead>
          <tbody>
            {trace.hops.map((h) => (
              <tr key={h.n}>
                <td>{h.n}</td>
                <td>{h.ok ? "✓" : "✗"}</td>
                <td>{h.label}</td>
                <td style={{ fontFamily: "var(--mono)" }}>{h.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2>WebSocket events received ({trace.events.length})</h2>
        <p style={{ color: "var(--muted)", fontSize: "0.85rem" }}>
          Exactly what the client WebSocket received from the DO broadcast — by kind, in order.
        </p>
        <table className="kv">
          <thead>
            <tr><th></th><th>Kind</th><th>Raw frame</th></tr>
          </thead>
          <tbody>
            {trace.events.map((ev, i) => (
              <tr key={i}>
                <td>{iconFor(ev.kind)}</td>
                <td>{ev.kind}</td>
                <td style={{ fontFamily: "var(--mono)", fontSize: "0.8rem" }}>{ev.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <PageNav
        prev={{ to: "/traces", label: "All traces" }}
        next={{ to: "/roadmap", label: "Roadmap" }}
      />
    </>
  );
}
