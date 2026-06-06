import { Link } from "react-router-dom";
import { Badge, Callout, PageNav } from "../components/ui";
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

      <PageNav
        prev={{ to: "/functional-di", label: "Functional DI" }}
        next={{ to: "/code-map", label: "Where to look" }}
      />
    </>
  );
}
