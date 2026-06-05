# Page Routes

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.

## What it is

The URL route map for the agent workspace UI, using Void's file-based routing.
Each page is a file in `pages/` that exports either a React component (client)
or a `loader`/`action` (server).

---

## Flat view

```
/                  → Chat workspace (main page)
/start             → New run / task creation
/signin            → Sign in / GitHub connect
/account           → Account settings
/repos             → Repository list
/repos/:id/settings  → Per-repo agent rules
/runs              → Run history
/runs/:id          → Run detail / diff review
/onboarding/github → GitHub App installation
/settings/api-keys → API key management
/settings/models   → Model configuration
/settings/org      → Organization settings
/settings/usage    → Usage and billing
/audit             → Audit log
```

---

## Route map (from `packages/chat/pages/`)

```txt
pages/
  index.tsx                   → /          Chat workspace
  layout.tsx                  → (all)      Root layout (ThemeProvider, MotionConfig, Toaster)
  start.tsx                   → /start     New run page
  signin.tsx                  → /signin    Sign in
  account.tsx                 → /account   Account settings
  repos.tsx                   → /repos     Repository list
  repos/
    [id]/
      settings.tsx            → /repos/:id/settings  Repo agent rules
  runs/
    index.tsx                 → /runs      Run history
  settings/
    api-keys.tsx              → /settings/api-keys    API key management
    models.tsx                → /settings/models      Model config
    org.tsx                   → /settings/org         Organization
    usage.tsx                 → /settings/usage       Usage/billing
  onboarding/
    github.tsx                → /onboarding/github    GitHub install
  audit.tsx                   → /audit     Audit log
```

---

## Page responsibilities

| Route | Purpose | Key components | Data source |
|---|---|---|---|
| `/` | Live agent workspace | `Thread`, `Composer`, `ToolUIRegistry`, `ContextPanel` | Chat adapter (mock/demo/real) |
| `/start` | New run creation | Search input, suggested tasks, recent repos, repo selector | Demo data → real API |
| `/signin` | GitHub OAuth flow | Sign-in button, GitHub App install link | GitHub OAuth |
| `/account` | Profile + session mgmt | User profile, GitHub link status, active sessions | Control-plane API |
| `/repos` | Connected repos | Repo grid, status badges, create repo button | Control-plane API |
| `/repos/:id/settings` | Agent rules per repo | Tabs: Permissions, Environment, Secrets, Models, Evals, Memory | Control-plane API |
| `/runs` | Run history | Filterable table, search, detail Sheet drawer | Demo data → real API |
| `/runs/:id` | Run detail + diff review | **Missing** — needs file tree, diff viewer, test output, approve/reject | Mock / real API |
| `/onboarding/github` | GitHub App install | Install button, permission checklist | GitHub App manifest |
| `/settings/*` | Configuration pages | API key table, model list, org settings, usage charts | Control-plane API |

---

## Routing architecture

```
Void file-routing scheme:

pages/
  index.tsx         → route "/"                    (exact match)
  runs/
    index.tsx       → route "/runs"                (exact match)
    [id]/
      settings.tsx  → route "/runs/:id/settings"   (dynamic param)
      index.tsx     → route "/runs/:id"             (dynamic param, NOT YET CREATED)

navigation:
  <Link to="/">                     → chat workspace
  <Link to="/start">                → new run
  <Link to={`/runs/${run.id}`}>     → run detail
  <Link to={`/repos/${repo.id}/settings`}> → repo config
```

The `layout.tsx` wraps every page with:

```tsx
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false}>
      <MotionConfig reducedMotion="user">
        <TooltipProvider>
          <Toaster />
          {children}
        </TooltipProvider>
      </MotionConfig>
    </ThemeProvider>
  );
}
```

The `index.tsx` (chat page) wraps its content with `AppShell` which provides
the sidebar + content area. Other pages like `/signin` and `/start` use
their own inner layout.

---

## URL state (proposed)

Run state should survive navigation. The Zustand store persists to
localStorage, so navigating away from `/` and back preserves the conversation.
The `activeThreadId` in the store links to the current run.

For permalink sharing:

```
/chat?session=<sessionId>   → loads a specific session
/chat?task=fix-tests        → starts a new run with pre-filled task
```

These are not yet implemented but follow from the current architecture.