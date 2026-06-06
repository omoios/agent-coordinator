import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

/* ---- tiny, safe syntax highlighter (escapes everything, then wraps tokens) ---- */
const KEYWORDS =
  "const|let|var|function|return|if|else|for|of|in|new|class|interface|type|enum|export|import|from|as|async|await|throw|try|catch|extends|implements|readonly|public|private|static|null|undefined|true|false|void|boolean|string|number|this|switch|case|break|continue|default|yield";
const TOKEN = new RegExp(
  `(\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/)` + // comments
    `|(\`(?:\\\\.|[^\`\\\\])*\`|"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*')` + // strings
    `|(#?\\b(?:${KEYWORDS})\\b)`, // keywords
  "g",
);
const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function highlight(src: string): string {
  let out = "";
  let last = 0;
  let m: RegExpExecArray | null;
  TOKEN.lastIndex = 0;
  while ((m = TOKEN.exec(src))) {
    out += esc(src.slice(last, m.index));
    if (m[1]) out += `<span class="tok-c">${esc(m[1])}</span>`;
    else if (m[2]) out += `<span class="tok-s">${esc(m[2])}</span>`;
    else if (m[3]) out += `<span class="tok-k">${esc(m[3])}</span>`;
    last = m.index + m[0].length;
  }
  out += esc(src.slice(last));
  return out;
}

export function CodeBlock({
  code,
  file,
  where,
}: {
  code: string;
  file?: string;
  where?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard?.writeText(code.trim());
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };
  return (
    <div className="codeblock">
      <div className="bar">
        <span className="dot" />
        <span className="dot" />
        <span className="dot" />
        {file && <span className="file">{file}</span>}
        <button className="copy" onClick={copy}>
          {copied ? "copied ✓" : "copy"}
        </button>
      </div>
      <pre dangerouslySetInnerHTML={{ __html: highlight(code.replace(/^\n/, "")) }} />
      {where && <div className="where">{where}</div>}
    </div>
  );
}

export function Callout({
  kind = "info",
  tag,
  children,
}: {
  kind?: "info" | "rule" | "warn" | "ok";
  tag: string;
  children: ReactNode;
}) {
  return (
    <div className={`callout ${kind}`}>
      <span className="tag">{tag}</span>
      <div>{children}</div>
    </div>
  );
}

export function Badge({
  kind,
  children,
}: {
  kind: "done" | "next" | "later" | "rust";
  children: ReactNode;
}) {
  return <span className={`badge ${kind}`}>{children}</span>;
}

export function FileChip({ children }: { children: ReactNode }) {
  return <span className="filechip">{children}</span>;
}

export function Cite({ children }: { children: ReactNode }) {
  return <span className="cite">{children}</span>;
}

export function PageNav({
  prev,
  next,
}: {
  prev?: { to: string; label: string };
  next?: { to: string; label: string };
}) {
  return (
    <div className="pagenav">
      {prev ? (
        <Link to={prev.to}>
          <small>Back</small>
          {prev.label}
        </Link>
      ) : (
        <span />
      )}
      {next && (
        <Link className="nxt" to={next.to}>
          <small>Next</small>
          {next.label} →
        </Link>
      )}
    </div>
  );
}
