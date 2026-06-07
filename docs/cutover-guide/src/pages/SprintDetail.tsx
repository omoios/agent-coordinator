import { useParams, Link } from "react-router-dom";
import { Badge, Callout, CodeBlock, FileChip, PageNav } from "../components/ui";
import { SPRINTS, sprintBySlug } from "../data/sprints";

const badgeKind = (s: string) => (s === "done" ? "done" : s === "next" ? "next" : "later") as
  | "done"
  | "next"
  | "later";

export default function SprintDetail() {
  const { sprint: slug } = useParams();
  const sprint = sprintBySlug(slug);
  if (!sprint) {
    return (
      <>
        <h1>Sprint not found</h1>
        <p>
          <Link to="/roadmap">← Back to the roadmap</Link>
        </p>
      </>
    );
  }
  const idx = SPRINTS.findIndex((s) => s.slug === sprint.slug);
  const prev = SPRINTS[idx - 1];
  const next = SPRINTS[idx + 1];

  return (
    <>
      <section>
        <p className="eyebrow">
          Roadmap · {sprint.id} · port: <code>{sprint.port}</code>
        </p>
        <h1>
          {sprint.id} — {sprint.title}{" "}
          <Badge kind={badgeKind(sprint.status)}>{sprint.status}</Badge>
        </h1>
        <p className="lede">{sprint.summary}</p>
      </section>

      <section>
        <h2>What it looks like when it's done</h2>
        <Callout kind="ok" tag="The feel">
          <p>{sprint.whatItLooksLike}</p>
        </Callout>
      </section>

      {sprint.whatWasDone && (
        <section>
          <h2>What was actually done</h2>
          <Callout kind="ok" tag="Done">
            <p>{sprint.whatWasDone}</p>
          </Callout>
        </section>
      )}

      {(sprint.codeExample || sprint.codeExamples) && (
        <section>
          <h2>Code</h2>
          {sprint.codeExample && (
            <CodeBlock code={sprint.codeExample} file={sprint.codeFile} />
          )}
          {sprint.codeExamples?.map((ce, i) => (
            <div key={i} style={{ marginBottom: 16 }}>
              <h3>{ce.label}</h3>
              <CodeBlock code={ce.code} file={ce.file} />
            </div>
          ))}
        </section>
      )}

      {sprint.whyThisWay && (
        <section>
          <h2>Why this way</h2>
          <p>{sprint.whyThisWay}</p>
        </section>
      )}

      {sprint.patterns && (
        <section>
          <h2>Patterns used</h2>
          <Callout kind="info" tag="SOLID / DIP">
            <p>{sprint.patterns}</p>
          </Callout>
        </section>
      )}

      {sprint.tests && (
        <section>
          <h2>Test results</h2>
          <Callout kind="ok" tag="Verified">
            <p>{sprint.tests}</p>
          </Callout>
        </section>
      )}
      <section>
        <h2>What you need to do</h2>
        <ul className="tick">
          {sprint.doThis.map((d, i) => (
            <li key={i}>{d}</li>
          ))}
        </ul>
      </section>

      <section>
        <h2>What to expect</h2>
        <ul className="tick">
          {sprint.expect.map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
      </section>

      <section>
        <h2>Where to look</h2>
        <table className="kv">
          <thead>
            <tr>
              <th>File</th>
              <th>Why</th>
            </tr>
          </thead>
          <tbody>
            {sprint.where.map((w, i) => (
              <tr key={i}>
                <td>
                  <FileChip>{w.file}</FileChip>
                </td>
                <td>{w.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <Callout kind="rule" tag="The gate (every sprint)">
        <p>
          A real adapter becomes the default only when it passes the <strong>same</strong> contract +
          fault suite the fake passes, the controller test stays green using it, and re-introducing a
          known fault still turns a test red. Definition of done = passing tests, never prose.
          <span className="cite">docs/decisions/adr/0002</span>
        </p>
      </Callout>

      <PageNav
        prev={prev ? { to: `/roadmap/${prev.slug}`, label: `${prev.id} — ${prev.title}` } : { to: "/roadmap", label: "Roadmap" }}
        next={next ? { to: `/roadmap/${next.slug}`, label: `${next.id} — ${next.title}` } : { to: "/code-map", label: "Where to look" }}
      />
    </>
  );
}
