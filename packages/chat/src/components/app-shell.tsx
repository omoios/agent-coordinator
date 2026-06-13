// Shared application shell — shadcn SidebarProvider/Sidebar for desktop,
// manual Sheet for mobile. SSR strategy:
//   • SidebarProvider renders server-side with defaultOpen=true (expanded).
//   • CSS `hidden md:flex` gates the Sidebar so it's invisible on mobile at
//     SSR paint — no JS layout branching, no hydration mismatch.
//   • Mobile nav uses a standalone Sheet, never useSidebar().isMobile.
//   • SidebarTrigger (desktop collapse toggle) lives in the header and only
//     renders at md+; it calls useSidebar() internally but that's fine because
//     the Sidebar itself is hidden on mobile.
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
import { getChatMode, isBillingEnabled } from "../lib/config.js";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "./ui/sheet.js";
import { ScrollArea } from "./ui/scroll-area.js";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "./ui/sidebar.js";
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
      // Usage/billing surface is hidden in real mode until billing launches
      // (VITE_BILLING_ENABLED). In mock/demo mode it's always reachable so the
      // page (DEMO_USAGE, incl. byKey breakdown) is discoverable for demos.
      ...(isBillingEnabled() || import.meta.env.VITE_CHAT_MODE !== "real"
        ? [{ key: "usage" as const, label: "Usage & Billing", href: "/settings/usage", icon: CreditCard }]
        : []),
      { key: "org", label: "Settings", href: "/settings/org", icon: Settings },
      { key: "account", label: "Account", href: "/account", icon: User },
    ],
  },
];

// ─── Desktop sidebar nav (shadcn SidebarMenu) ────────────────────────────────

function DesktopNav({ active }: { active?: NavKey }) {
  return (
    <>
      {NAV.map((section) => (
        <SidebarGroup key={section.group}>
          <SidebarGroupLabel>{section.group}</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {section.items.map((item) => {
                const Icon = item.icon;
                const isActive = item.key === active;
                return (
                  <SidebarMenuItem key={item.key}>
                    <SidebarMenuButton asChild isActive={isActive}>
                      <a href={item.href} aria-current={isActive ? "page" : undefined}>
                        <Icon />
                        <span>{item.label}</span>
                      </a>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      ))}
    </>
  );
}

// ─── Mobile Sheet nav (plain anchors, same as v1) ────────────────────────────

function MobileNav({ active }: { active?: NavKey }) {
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

function BrandMark() {
  return (
    <div className="flex items-center gap-2 px-5 py-4 font-semibold">
      <LayoutDashboard className="size-5 text-primary" />
      <span>Agent Platform</span>
    </div>
  );
}

// ─── Public interface ─────────────────────────────────────────────────────────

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
    <SidebarProvider
      defaultOpen={true}
      style={
        {
          "--sidebar-width": "15rem",
          "--sidebar-width-icon": "3rem",
        } as React.CSSProperties
      }
      className={cn(
        "bg-background text-foreground",
        fullHeight ? "h-screen overflow-hidden" : "min-h-screen",
      )}
    >
      {/* Desktop sidebar — CSS-gated hidden on <md so SSR and first paint
          never show it on mobile; no isMobile JS needed for visibility. */}
      <Sidebar
        collapsible="icon"
        className="hidden md:flex border-r border-border/60"
      >
        <SidebarHeader className="border-b border-border/60 px-2 py-3">
          <div className="flex items-center gap-2 px-2 font-semibold group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
            <LayoutDashboard className="size-5 shrink-0 text-primary" />
            <span className="truncate group-data-[collapsible=icon]:hidden">Agent Platform</span>
          </div>
        </SidebarHeader>

        <SidebarContent>
          <ScrollArea className="flex-1">
            <DesktopNav active={active} />
          </ScrollArea>
        </SidebarContent>

        <SidebarFooter className="border-t border-border/60">
          <div className="flex items-center gap-2 px-3 py-3 text-xs text-muted-foreground group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
            <GithubIcon className="size-3.5 shrink-0" />
            <span className="truncate group-data-[collapsible=icon]:hidden">
              Automation Workz{getChatMode() === "real" ? "" : ` · ${getChatMode()}`}
            </span>
          </div>
        </SidebarFooter>
      </Sidebar>

      {/* Main column — SidebarInset adjusts its left margin when sidebar collapses */}
      <SidebarInset
        className={cn(
          "flex flex-col min-w-0",
          fullHeight && "overflow-hidden",
        )}
      >
        <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-border/60 bg-background/95 px-4 py-3 backdrop-blur supports-[backdrop-filter]:bg-background/60">
          {/* Desktop collapse toggle — only renders at md+; safe to use useSidebar() here */}
          <SidebarTrigger className="hidden md:inline-flex -ml-1 size-9 text-muted-foreground" />

          {/* Mobile nav trigger — Sheet, no isMobile JS */}
          <Sheet>
            <SheetTrigger
              className="inline-flex size-9 items-center justify-center rounded-md border border-border/60 text-muted-foreground hover:bg-secondary/60 md:hidden"
              aria-label="Open navigation"
            >
              <Menu className="size-4" />
            </SheetTrigger>
            <SheetContent side="left" className="w-72 p-0">
              <SheetTitle className="sr-only">Navigation</SheetTitle>
              <BrandMark />
              <MobileNav active={active} />
            </SheetContent>
          </Sheet>

          {title && <h1 className="truncate text-base font-semibold">{title}</h1>}
          {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
        </header>

        <main
          data-testid={active ? `page-${active}` : undefined}
          className={cn("min-w-0 flex-1", fullHeight && "min-h-0 overflow-hidden")}
        >
          {children}
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}

/** Standard content padding wrapper for shell pages. */
export function PageBody({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("mx-auto w-full max-w-6xl px-4 py-6 sm:px-6", className)}>
      {children}
    </div>
  );
}
