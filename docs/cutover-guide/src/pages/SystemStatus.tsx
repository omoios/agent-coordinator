import { Link } from "react-router-dom";
import { Callout, Badge, PageNav } from "../components/ui";
import { SPRINTS } from "../data/sprints";

type AdapterStatus = "real" | "fake" | "none";

interface PortRow {
  port: string;
  realAdapter: string;
  fakeAdapter: string;
  realStatus: AdapterStatus;
  sprint: string;
  sprintStatus: string;
  tests: string;
}

const PORTS: PortRow[] = [
  { port: "EventSink", realAdapter: "SqlEventSink", fakeAdapter: "MemoryEventSink", realStatus: "real", sprint: "S2", sprintStatus: "done", tests: "188/188" },
  { port: "SessionState", realAdapter: "DoSqliteSessionState", fakeAdapter: "MemorySessionState", realStatus: "real", sprint: "S3", sprintStatus: "done", tests: "236/236" },
  { port: "Transport", realAdapter: "DoWebSocketChannel", fakeAdapter: "InProcessChannel", realStatus: "real", sprint: "S4", sprintStatus: "done", tests: "1115/1115" },
  { port: "SandboxProvider", realAdapter: "LocalProvider", fakeAdapter: "FakeProvider", realStatus: "real", sprint: "S5", sprintStatus: "done", tests: "1135/1135" },
  { port: "CodingAgent", realAdapter: "—", fakeAdapter: "EchoCodingAgent", realStatus: "fake", sprint: "S6", sprintStatus: "later", tests: "—" },
  { port: "Gateway", realAdapter: "—", fakeAdapter: "NoOpGateway", realStatus: "fake", sprint: "S7", sprintStatus: "later", tests: "—" },
  { port: "Controller", realAdapter: "DoAgentController", fakeAdapter: "—", realStatus: "real", sprint: "S1", sprintStatus: "done", tests: "12/12" },
];

const badgeClass = (s: AdapterStatus): "done" | "rust" | "later" =>
  s === "real" ? "done" : s === "fake" ? "rust" : "later";

const statusLabel = (s: AdapterStatus) =>
  s === "real" ? "✓ real" : s === "fake" ? "○ fake" : "— none";

export default function SystemStatus() {
  const done = SPRINTS.filter((s) => s.status === "done").length;
  const total = SPRINTS.length;

  return (
    <>
      <section>
        <p className="eyebrow">Inspector · live view</p>
        <h1>System status — what's real, what's fake</h1>
        <p className="lede">
          Each port in the hexagonal architecture has a real adapter (green), a fake adapter
          (used in tests), or neither. {done} of {total} sprints complete. Click any port
          name to see its sprint detail.
        </p>
      </section>

      <section>
        <h2>Port adapter status</h2>
        <table className="kv" style={{ width: "100%" }}>
          <thead>
            <tr>
              <th>Port</th>
              <th>Real adapter</th>
              <th>Fake adapter</th>
              <th>Status</th>
              <th>Sprint</th>
              <th>Tests</th>
            </tr>
          </thead>
          <tbody>
            {PORTS.map((p) => (
              <tr key={p.port}>
                <td>
                  <Link to={`/roadmap/${p.sprint.toLowerCase()}`} style={{ fontWeight: 600 }}>
                    {p.port}
                  </Link>
                </td>
                <td><code>{p.realAdapter}</code></td>
                <td><code>{p.fakeAdapter}</code></td>
                <td>
                  <Badge kind={badgeClass(p.realStatus)}>
                    {p.realStatus === "real" ? "✓ real" : "○ fake"}
                  </Badge>
                </td>
                <td>
                  <Badge kind={p.sprintStatus === "done" ? "done" : p.sprintStatus === "next" ? "next" : "later"}>
                    {p.sprint} · {p.sprintStatus}
                  </Badge>
                </td>
                <td style={{ fontVariantNumeric: "tabular-nums" }}>{p.tests}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2>Composition chain</h2>
        <Callout kind="info" tag="How it fits together">
          <p>
            <strong>SqlStorage</strong> (DO SQLite) →{" "}
            <code>createDoSqlExecutor(sql)</code> → <strong>SqlExecutor</strong> (port) →{" "}
            <strong>SqlEventSink</strong> + <strong>DoSqliteSessionState</strong>.{" "}
            One executor, two adapters. The controller depends on <code>EventSink</code> and{" "}
            <code>SessionStateLog</code> — never on concrete adapters.
          </p>
        </Callout>
      </section>

      <Callout kind="rule" tag="The gate">
        <p>
          A real adapter becomes the default only when it passes the same contract + fault suite
          the fake passes, the controller test stays green, and re-introducing a known fault
          still turns a test red.
        </p>
      </Callout>

      <PageNav
        prev={{ to: "/roadmap", label: "Roadmap & sprints" }}
        next={{ to: "/inspector", label: "Live inspector" }}
      />
    </>
  );
}
