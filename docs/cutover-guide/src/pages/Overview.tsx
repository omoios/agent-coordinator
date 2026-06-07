import { Link } from "react-router-dom";
import { Callout, PageNav } from "../components/ui";

export default function Overview() {
  return (
    <>
      <section className="hero">
        <p className="eyebrow">What you're actually doing</p>
        <h1>Putting your system back together — one seam at a time.</h1>
        <p className="lede">
          You had this working. Then it grew coupled to Modal, the seams disappeared, and one broken
          thing took down five others at once. This guide is the map back: decouple the moving parts
          behind clean interfaces, prove each one in isolation, and swap the real machinery back in
          one piece at a time — without ever shipping a half-built piece that fails silently.
        </p>
        <p className="lede" style={{ marginTop: 12 }}>
          It's an interactive, multi-page walkthrough grounded entirely in your own decision packet
          (<code>docs/decisions/</code>) and live source.
        </p>
      </section>

      <section>
        <h2>The journey in one breath</h2>
        <div className="grid two">
          <div className="card">
            <p className="num">WHERE IT WENT WRONG</p>
            <h3>Super-coupled, no seams</h3>
            <p>
              Everything talked through live infra: bridge → real DO → real Modal → real DB → real
              provider. Nothing could be tested in isolation, so failures were undiagnosable and
              <em> "a lot of the shit didn't even conform."</em>
            </p>
            <span className="cite">docs/decisions/adr/0001 · fault-catalog</span>
          </div>
          <div className="card">
            <p className="num">WHERE YOU'RE HEADED</p>
            <h3>Ports &amp; adapters</h3>
            <p>
              Each moving part sits behind an interface (a "port"). The core depends only on the
              interface; the real vendor (Modal, LiteLLM, OpenCode) is a swappable adapter. Swap a
              vendor by writing a new adapter — never by changing the core.
            </p>
            <span className="cite">docs/decisions/adr/0003 · adr/0004</span>
          </div>
        </div>
      </section>

      <section>
        <h2>Where things stand right now</h2>
        <Callout kind="ok" tag="Done · S1–S5">
          <p>
            Four ports have real adapters built: EventSink (S2, SqlEventSink — wired) and
            SessionState (S3, DoSqliteSessionState — wired); SandboxProvider (S5, LocalProvider —
            built, but FakeProvider is still the controller-mode default) and Transport (S4,
            DoWebSocketChannel — built, but InProcessChannel still fills the slot). The CodingAgent
            is still the EchoCodingAgent stub (S6). All gated behind{" "}
            <code>SANDBOX_RUNTIME=controller</code>; production untouched. 315 cutover-surface tests
            green across 33 files (verified 2026-06-07). Adapter construction consolidated into one
            composition root with a build-failing guard.
          </p>
        </Callout>
        <Callout kind="warn" tag="Next · S6">
          <p>
            <strong>Real CodingAgent — OpenCode bridge.</strong> Hardest sprint. The bridge has no
            interface — just 2105 lines of hardwired SSE consumption with 10 documented
            silent-degradation flakes. Before any real agent runs, each flake gets a failing
            conformance test (
            <code>docs/design/coding-agent-seam/current-reality-and-flake-catalog.md</code>
            ), then fixed. The gate engine is already in place: composition-root guard,
            conformance registry, walking skeleton, disruption suite, bridge protocol parity,
            handoff integrity check. 315 cutover-surface tests green.
          </p>
        </Callout>

      </section>

      <section>
        <h2>Start here</h2>
        <div className="grid two">
          <Link className="card" to="/architecture">
            <p className="num">UNDERSTAND</p>
            <h3>Architecture map →</h3>
            <p>A drag-and-drop graph of the whole system + a Mermaid flow. Click any node to see what it is and where it lives.</p>
          </Link>
          <Link className="card" to="/data-flow">
            <p className="num">YOUR QUESTION</p>
            <h3>Why isn't it local anymore? →</h3>
            <p>It used to be a function call; now it streams through a Durable Object. Here's exactly what's happening, hop by hop.</p>
          </Link>
          <Link className="card" to="/functional-di">
            <p className="num">THE STYLE</p>
            <h3>Functional dependency injection →</h3>
            <p>You "basically eliminated the object structure" — but DI is still here, done the JavaScript way. What that means.</p>
          </Link>
          <Link className="card" to="/roadmap">
            <p className="num">THE PLAN</p>
            <h3>Roadmap &amp; per-sprint detail →</h3>
            <p>S1 → S8. Click any rung: what it looks like, what to do, what to expect, where to look.</p>
          </Link>
          <Link className="card" to="/code-map">
            <p className="num">NAVIGATION</p>
            <h3>Where to look in the code →</h3>
            <p>The 18 files that matter, each with "open this when you want to ___."</p>
          </Link>
          <Link className="card" to="/logging">
            <p className="num">OBSERVABILITY</p>
            <h3>See what's happening →</h3>
            <p>How to add a log line, how to read the stream, and the gotcha that hides failed runs.</p>
          </Link>
        </div>
      </section>

      <PageNav next={{ to: "/architecture", label: "Architecture map" }} />
    </>
  );
}
