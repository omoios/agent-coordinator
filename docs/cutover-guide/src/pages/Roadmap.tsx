import { Link } from "react-router-dom";
import { Badge, Callout, CodeBlock, PageNav } from "../components/ui";
import { SPRINTS } from "../data/sprints";

const li = (status: string) =>
  status === "done" ? "is-done" : status === "next" ? "is-next" : "is-later";
const badgeKind = (s: string) => (s === "done" ? "done" : s === "next" ? "next" : "later") as
  | "done"
  | "next"
  | "later";

export default function Roadmap() {
  return (
    <>
      <section>
        <p className="eyebrow">The plan · the path back</p>
        <h1>How you'll know you're getting there</h1>
        <p className="lede">
          You get back to a working system by swapping one fake for one real adapter at a time — each
          behind the same interface, each gated by its own tests — then flipping the switch only at
          the very end. Click any rung for what it looks like, what to do, what to expect, and where
          to look.
        </p>
        <span className="cite">docs/decisions/adr/0006 · sprints/epic-01-w1b-cutover.md</span>
      </section>

      <section>
        <h2>The ladder</h2>
        <ul className="ladder">
          {SPRINTS.map((s) => (
            <li className={li(s.status)} key={s.slug}>
              <Link className="ladderitem" to={`/roadmap/${s.slug}`}>
                <span className="rung">{s.id}</span>
                <h3>
                  {s.title} <Badge kind={badgeKind(s.status)}>{s.status}</Badge>
                </h3>
                <p>{s.summary}</p>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <Callout kind="rule" tag="The gate every rung passes">
          <p>
            A real adapter is allowed to become the default only when it passes the{" "}
            <strong>same contract + fault suite</strong> the fake passes, AND the controller test
            stays green using it, AND re-introducing a known fault still turns a test red. Definition
            of done = passing tests, never prose.
            <span className="cite">docs/decisions/adr/0002</span>
          </p>
        </Callout>
      </section>

      <section>
        <h2>Failure modes to fix so it works properly again</h2>
        <Callout kind="warn" tag="Watch">
          <p>
            <strong>Cancel and teardown bypass the controller.</strong> Today stop/teardown go
            straight to the sandbox/Modal, not through the controller — so in controller mode there's
            no cancel path yet. It needs its own seam, the way prompt got one.
          </p>
        </Callout>
        <Callout kind="warn" tag="Watch">
          <p>
            <strong>No execution-timeout alarm in controller mode.</strong> The watchdog alarm is
            only scheduled on the sandbox path; a stalled agent in controller mode would hang forever
            — the "never-idle hang." The echo agent always completes, so this is unproven, not safe.
            Fix it in S6.
          </p>
        </Callout>
        <Callout kind="warn" tag="Watch">
          <p>
            <strong>Long streams have no backpressure.</strong> Every token is one persisted row + one
            WS frame; there's no flow control. Fine for echo, something to watch with a real agent on
            very long outputs. See <Link to="/data-flow">the data-flow page</Link>.
          </p>
        </Callout>
      </section>


      <section>
        <h2>S6 — Known failure modes from the flake catalog</h2>
        <p className="lede">
          The OpenCode bridge has NO interface — 2105 lines of hardwired SSE
          consumption with 10 documented silent-degradation paths. Each flake gets a
          failing conformance test BEFORE any fix.
        </p>

        <Callout kind="warn" tag="F1">
          <p>
            <strong>Dual terminal event.</strong> Stream ends on EITHER{" "}
            <code>session.idle</code> OR <code>session.status with idle</code> —
            if OpenCode emits neither, prompt hangs until 120s SSE-inactivity or
            5400s max-duration timeout.
          </p>
        </Callout>
        <CodeBlock
          code={"// bridge.py — dual terminal detection\nif event.type == 'session.idle':\n    await handle_terminal()\n# ALSO check session.status with idle — version drift = hang\n# FIX: normalise terminal signal to a single event, pre-dispatch\n# Test: inject session events with neither, assert timeout fires"}
          file="packages/sandbox-runtime/.../bridge.py"
        />

        <Callout kind="warn" tag="F2">
          <p>
            <strong>parentID correlation gate.</strong> If OpenCode changes ID
            semantics or the 48-bit counter mask breaks, ALL events are silently
            filtered out — empty response with no error.
          </p>
        </Callout>
        <CodeBlock
          code={"// bridge.py — parentID filter\nif event.parent_id != expected_parent:\n    return  # silently dropped — all events gone\n// FIX: surface a correlation-mismatch error event\n// Test: inject mismatched parentID, assert error surface appears"}
          file="packages/sandbox-runtime/.../bridge.py"
        />

        <Callout kind="warn" tag="F4">
          <p>
            <strong>Shared throttle clock.</strong> One 200ms clock across token AND
            reasoning — a reasoning burst right after token emit is dropped until
            final reconcile.
          </p>
        </Callout>
        <CodeBlock
          code={"// bridge.py — shared throttle\nawait asyncio.sleep(0.2)  # 200ms across ALL event types\nself._maybe_emit_burst()  // reasoning bursts clipped\n// FIX: per-type throttle: 50ms token, 200ms reasoning\n// Test: rapid reasoning burst within 200ms — assert all delivered"}
          file="packages/sandbox-runtime/.../bridge.py"
        />

        <Callout kind="warn" tag="F8">
          <p>
            <strong>Subscribe-vs-prompt race.</strong> SSE subscription opens, then
            prompt is POSTed. If generation starts before subscription is live,
            the first events are missed.
          </p>
        </Callout>
        <CodeBlock
          code={"// bridge.py — subscribe-vs-prompt race\nawait ws.send_json({'type': 'subscribe'})\nawait ws.send_json({'type': 'prompt', 'content': prompt})\n# Race: generation may start before subscribe is confirmed\n# FIX: await subscribe ACK before POSTing prompt\n# Test: inject 0ms delay, assert first event delivered"}
          file="packages/sandbox-runtime/.../bridge.py"
        />

        <Callout kind="warn" tag="F10">
          <p>
            <strong>Final-reconcile duplicate.</strong> The terminal fetch
            re-emits the full message. If part IDs differ between stream and
            fetch, the consumer appends a duplicate.
          </p>
        </Callout>
        <CodeBlock
          code={"// bridge.py — final-reconcile duplicate\nasync def _final_reconcile(self, session_id):\n    full = await self._fetch_session(session_id)\n    for part in full.parts:\n        await self._emit_part(part)  # may duplicate stream parts\n// FIX: dedup by part.id across stream + reconcile, prefer latest\n// Test: inject different part IDs in stream vs fetch, assert no duplicate"}
          file="packages/sandbox-runtime/.../bridge.py"
        />

        <p style={{ marginTop: 16 }}>
          Full catalog (F1–F10):{" "}
          <code>docs/design/coding-agent-seam/current-reality-and-flake-catalog.md</code>.
          See the <Link to="/roadmap/s6">S6 detail page</Link> for the conformance plan.
        </p>
      </section>

      <section>
        <h2>P0 gaps from audit (verify in src/do/session-do.ts)</h2>
        <p className="lede">
          The 2026-06-07 audit found three high-severity state-machine gaps,
          described below. Each gets a deterministic test in S6 before the fix
          lands. Read the real handlers in <code>src/do/session-do.ts</code> —
          no code is reproduced here to avoid drift.
        </p>

        <Callout kind="warn" tag="P0 · GAP 1">
          <p>
            <strong>snapshotting→ready transition missing at DO level.</strong> When the sandbox
            sends <code>snapshot_ready</code>, the DO stores the ref but never returns{" "}
            <code>sandbox_state.status</code> to <code>ready</code> or <code>running</code>.
          </p>
        </Callout>

        <Callout kind="warn" tag="P0 · GAP 2">
          <p>
            <strong>No re-spawn guard.</strong> <code>updateSandboxStatus()</code> performs
            zero validation — <code>spawning</code> can overwrite <code>stopped</code> or{" "}
            <code>failed</code> without any gate.
          </p>
        </Callout>

        <Callout kind="warn" tag="P0 · GAP 3">
          <p>
            <strong>DO-level snapshot→restore path is absent.</strong> <code>doSpawn()</code>{" "}
            always creates fresh. The stored <code>snapshot_id</code> is never used as a
            restore point.
          </p>
        </Callout>
      </section>

      <section>
        <h2>Enforcement — the gates S6 must pass</h2>
        <table className="kv" style={{ marginTop: 8 }}>
          <thead>
            <tr>
              <th>Gate</th>
              <th>What it catches</th>
              <th>Command</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Composition-root guard</td>
              <td>Concrete adapter imported outside create-controller.ts</td>
              <td><code>npm run check:composition-root</code></td>
            </tr>
            <tr>
              <td>Conformance registry</td>
              <td>Port without fake+faults, dropped port, renamed adapter</td>
              <td><code>npx vitest run test/ports</code></td>
            </tr>
            <tr>
              <td>Walking skeleton</td>
              <td>Full run lifecycle broken (all fakes, zero infra)</td>
              <td><code>npx vitest run test/integration/walking-skeleton</code></td>
            </tr>
            <tr>
              <td>Disruption</td>
              <td>Fail-closed broken — cross-tenant or crash on fault</td>
              <td><code>npx vitest run test/integration/disruption</code></td>
            </tr>
            <tr>
              <td>Bridge protocol parity</td>
              <td>TS↔Python wire format desync</td>
              <td><code>npx vitest run test/bridge-protocol-parity</code></td>
            </tr>
            <tr>
              <td>Handoff integrity</td>
              <td>Green pass is a false positive (reintroduce fault → RED)</td>
              <td>After S6 green: break one F1-F10 fix, confirm test goes red</td>
            </tr>
          </tbody>
        </table>
        <span className="cite">docs/decisions/rules-for-agents.md · .opencode/rules/architectural-rules.md</span>
      </section>
      <PageNav
        prev={{ to: "/functional-di", label: "Functional DI" }}
        next={{ to: "/code-map", label: "Where to look" }}
      />
    </>
  );
}
