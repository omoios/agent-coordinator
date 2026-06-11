import { useEffect, useRef, useState } from "react";
import mermaid from "mermaid";

let initialized = false;

export function Mermaid({ chart }: { chart: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!initialized) {
      mermaid.initialize({
        startOnLoad: false,
        theme: "base",
        themeVariables: {
          primaryColor: "#f3e2dc",
          primaryBorderColor: "#9a3b2e",
          primaryTextColor: "#2b2422",
          lineColor: "#8a7d76",
          secondaryColor: "#f6ead0",
          tertiaryColor: "#e3efe4",
          fontFamily: "ui-sans-serif, -apple-system, system-ui, sans-serif",
          fontSize: "14px",
        },
      });
      initialized = true;
    }
    let cancelled = false;
    const id = "mmd-" + Math.random().toString(36).slice(2);
    mermaid
      .render(id, chart)
      .then(({ svg }) => {
        if (!cancelled && ref.current) ref.current.innerHTML = svg;
      })
      .catch((e) => !cancelled && setError(String(e?.message ?? e)));
    return () => {
      cancelled = true;
    };
  }, [chart]);

  if (error)
    return (
      <div className="mermaidwrap">
        <pre style={{ color: "#9a3b2e", whiteSpace: "pre-wrap" }}>{error}</pre>
      </div>
    );
  return <div className="mermaidwrap" ref={ref} />;
}
