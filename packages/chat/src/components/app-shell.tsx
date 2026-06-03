// Shared application shell for the platform pages (runs, settings, audit, …).
// Responsive without JS: a fixed left sidebar on >=md, a top bar + Sheet drawer
// below md. Pure-CSS breakpoints keep SSR and first client render identical, so
// hydration stays clean (the same trap the chat page documents). Plain anchors
// match the existing account-nav convention — Void is file-routed and a full
// SPA link layer isn't needed for this first pass.
import type { ReactNode } from "react";
import {
  LayoutDashboard,
  MessageSquare,
  Play,
  History,
  FolderGit2,
  Boxes,
  KeyRound,
  Cpu,
  ScrollText,
  Settings,
  CreditCard,
  User,
  Menu,
} from "lucide-react";
import { GithubIcon } from "./github-icon.js";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "./ui/sheet.js";
import { ScrollArea } from "./ui/scroll-area.js";
import { cn } from "../lib/utils.js";

export type NavKey =
  | "chat"
  | "start"
  | "runs"
  | "repos"
  | "secrets"
  | "api-keys"
  | "models"
  | "audit"
  | "usage"
  | "org"
  | "account"
  | "onboarding";

type NavItem = { key: NavKey; label: string; href: string; icon: typeof Menu };

// Full demo navigation (design pack §23). Grouped so the sidebar reads cleanly.
const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: "Workspace",
    items: [
      { key: "chat", label: "Chat", href: "/", icon: MessageSquare },
      { key: "start", label: "Start", href: "/start", icon: Play },
      { key: "runs", label: "Runs", href: "/runs", icon: History },
      { key: "repos", label: "Repositories", href: "/repos", icon: FolderGit2 },
    ],
  },
  {
    group: "Configuration",
    items: [
      { key: "secrets", label: "Secrets", href: "/settings/secrets", icon: Boxes },
      { key: "api-keys", label: "API Keys", href: "/settings/api-keys", icon: KeyRound },
      { key: "models", label: "Models", href: "/settings/models", icon: Cpu },
    ],
  },
  {
    group: "Organization",
    items: [
      { key: "audit", label: "Audit Logs", href: "/audit", icon: ScrollText },
      { key: "usage", label: "Usage & Billing", href: "/settings/usage", icon: CreditCard },
      { key: "org", label: "Settings", href: "/settings/org", icon: Settings },
      { key: "account", label: "Account", href: "/account", icon: User },
    ],
  },
];

function NavLinks({ active }: { active?: NavKey }) {
  return (
    <nav className="flex flex-col gap-6 px-3 py-4">
      {NAV.map((section) => (
        <div key={section.group} className="flex flex-col gap-1">
          <p className="px-3 pb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground/70">
            {section.group}
          </p>
          {section.items.map((item) => {
            const Icon = item.icon;
            const isActive = item.key === active;
            return (
              <a
                key={item.key}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors",
                  isActive
                    ? "bg-secondary text-secondary-foreground font-medium"
                    : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground",
                )}
              >
                <Icon className="size-4 shrink-0" />
                <span>{item.label}</span>
              </a>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

function Brand() {
  return (
    <div className="flex items-center gap-2 px-5 py-4 font-semibold">
      <LayoutDashboard className="size-5 text-primary" />
      <span>Agent Platform</span>
    </div>
  );
}

export interface AppShellProps {
  /** Highlighted nav item. */
  active?: NavKey;
  /** Page title shown in the header bar. */
  title?: string;
  /** Optional actions rendered on the right of the header bar. */
  actions?: ReactNode;
  /** Fill the viewport exactly and let `children` own internal scrolling
   *  (used by the chat surface). Default false = normal scrolling page. */
  fullHeight?: boolean;
  children: ReactNode;
}

export function AppShell({ active, title, actions, fullHeight, children }: AppShellProps) {
  return (
    <div
      className={cn(
        "flex bg-background text-foreground",
        fullHeight ? "h-screen overflow-hidden" : "min-h-screen",
      )}
    >
      {/* Desktop sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-border/60 md:flex">
        <Brand />
        <ScrollArea className="flex-1">
          <NavLinks active={active} />
        </ScrollArea>
        <div className="flex items-center gap-2 border-t border-border/60 px-5 py-3 text-xs text-muted-foreground">
          <GithubIcon className="size-3.5" />
          <span>Automation Workz · demo</span>
        </div>
      </aside>

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-border/60 bg-background/95 px-4 py-3 backdrop-blur supports-[backdrop-filter]:bg-background/60">
          {/* Mobile nav trigger */}
          <Sheet>
            <SheetTrigger
              className="inline-flex size-9 items-center justify-center rounded-md border border-border/60 text-muted-foreground hover:bg-secondary/60 md:hidden"
              aria-label="Open navigation"
            >
              <Menu className="size-4" />
            </SheetTrigger>
            <SheetContent side="left" className="w-72 p-0">
              <SheetTitle className="sr-only">Navigation</SheetTitle>
              <Brand />
              <NavLinks active={active} />
            </SheetContent>
          </Sheet>

          {title && <h1 className="truncate text-base font-semibold">{title}</h1>}
          {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
        </header>

        <main className={cn("min-w-0 flex-1", fullHeight && "min-h-0 overflow-hidden")}>
          {children}
        </main>
      </div>
    </div>
  );
}

/** Standard content padding wrapper for shell pages. */
export function PageBody({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mx-auto w-full max-w-6xl px-4 py-6 sm:px-6", className)}>{children}</div>;
}
