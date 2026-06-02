// Lightweight top nav shared by the auth/account pages. Plain anchors (Void is
// file-routed; a full SPA link layer isn't needed for this first pass).
import { GithubIcon } from "./github-icon.js";

const LINKS = [
  { href: "/signin", label: "Sign in" },
  { href: "/account", label: "Account" },
  { href: "/repos", label: "Repositories" },
  { href: "/", label: "Chat" },
];

export function AccountNav({ active }: { active: string }) {
  return (
    <nav className="flex items-center gap-1 border-b border-border/60 px-4 py-3">
      <div className="mr-3 flex items-center gap-2 font-semibold">
        <GithubIcon className="size-4" />
        <span>Workz&nbsp;·&nbsp;GitHub</span>
      </div>
      {LINKS.map((l) => (
        <a
          key={l.href}
          href={l.href}
          className={
            "rounded-md px-3 py-1.5 text-sm transition-colors " +
            (l.href === active
              ? "bg-secondary text-secondary-foreground"
              : "text-muted-foreground hover:bg-secondary/60")
          }
        >
          {l.label}
        </a>
      ))}
    </nav>
  );
}
