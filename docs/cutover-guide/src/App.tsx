import { useEffect } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";

const groups = [
  { label: "Start", items: [{ to: "/", end: true, ic: "◆", t: "Overview" }] },
  {
    label: "Understand",
    items: [
      { to: "/architecture", ic: "▦", t: "Architecture map" },
      { to: "/data-flow", ic: "⇄", t: "Why it isn't local" },
      { to: "/functional-di", ic: "ƒ", t: "Functional DI" },
    ],
  },
  {
    label: "Do the work",
    items: [
      { to: "/roadmap", ic: "▲", t: "Roadmap & sprints" },
      { to: "/code-map", ic: "❖", t: "Where to look" },
      { to: "/logging", ic: "▤", t: "See what's happening" },
    ],
  },
  {
    label: "Inspect",
    items: [
      { to: "/system-status", ic: "◉", t: "System status" },
      { to: "/inspector", ic: "▶", t: "Live inspector" },
    ],
  },
];
export default function App() {
  const loc = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [loc.pathname]);

  return (
    <div className="shell">
      <aside className="sidebar">
        <NavLink to="/" className="brand">
          agent-coordinator
          <small>cutover guide · interactive</small>
        </NavLink>
        {groups.map((g) => (
          <div className="navgroup" key={g.label}>
            <div className="label">{g.label}</div>
            <nav>
              {g.items.map((it) => (
                <NavLink
                  key={it.to}
                  to={it.to}
                  end={"end" in it ? it.end : undefined}
                  className={({ isActive }) => (isActive ? "active" : "")}
                >
                  <span className="ic">{it.ic}</span>
                  {it.t}
                </NavLink>
              ))}
            </nav>
          </div>
        ))}
      </aside>
      <main className="content">
        <div className="page">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
