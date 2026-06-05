# 2026 dead-links — Fix Details

> **Parent gap doc**: [`../gaps-and-issues.md`](../gaps-and-issues.md#2026-dead-links--multiple-href-and-self-referencing-links)
> **Priority**: 🔴 DEMO-BLOCKING (#4 of 5)
> **Status**: Unfixed
> **Estimated effort**: 2-3 hours (7 fixes × ~15-30 min each)

## Problem

The app has 7 distinct dead/broken links that a demo user will click and see no
response. Six are in `packages/chat/pages/`, one is in `packages/chat/src/components/`.

---

## Dead Link 1: Artifact links in run detail sheet

**File**: `packages/chat/pages/runs/index.tsx`
**Lines**: 180-187

```tsx
{selected.artifacts.map((a) => (
  <a
    key={a}
    href="#"
    className="rounded-md border bg-muted px-2 py-1 font-mono text-xs hover:bg-accent"
  >
    {a}
  </a>
))}
```

**Current href**: `"#"` — scrolls page to top, shows nothing

**Available artifact filenames** from `demo-data.ts`:

| Run ID | Artifacts |
|--------|-----------|
| 1024 | `terminal.log`, `diff.patch`, `eval-report.md` |
| 1023 | `terminal.log`, `env-report.md` |
| 1019 | `summary.md` |
| 1012 | `terminal.log`, `review.md` |

**Target**: Link to a downloadable/viewable artifact URL.

### Option A (recommended — no backend change)

In demo mode, artifacts are filenames only — never real files. A practical approach:
use `href="#"` with `onClick` handler that calls `toast.info("Artifact downloads not available in demo mode.")`. This is honest and avoids dead clicks.

### Option B (backend route needed)

Create `GET /api/runs/:id/artifacts/:filename` endpoint that serves artifact files
from the sandbox's artifact storage (R2 or similar). Then link to:

```tsx
href={`/api/runs/${selected.id}/artifacts/${encodeURIComponent(a)}`}
```

This requires:
- A new route in `src/index.ts` or `routes/api/runs/[id]/artifacts/[filename].ts`
- Backend logic to fetch from sandbox artifact storage
- No demo-mode equivalent (artifacts are fictional)

---

## Dead Link 2: "Open thread" button in run detail sheet

**File**: `packages/chat/pages/runs/index.tsx`
**Lines**: 192-194

```tsx
<Button asChild variant="outline">
  <a href="/">Open thread</a>
</Button>
```

**Current href**: `"/"` — goes to chat home page with no session/run context.
User lands on a blank chat with no connection to the run they were viewing.

### Route analysis

The chat page at `packages/chat/pages/index.tsx` currently **does not read or use
any route parameters**. It calls `useChatRuntime()` from `chat-runtime-store.ts`
and doesn't parse `useParams` or query strings. There is no `[sessionId]` route
variant for the chat page.

### Target

Link to the chat page with a session identifier so the chat page can load the
existing conversation thread. Options:

| Option | URL | Backend needed | Chat page change |
|--------|-----|----------------|------------------|
| A. Query param on index | `/?sessionId={run.id}` | No — uses URL param only | Parse `?sessionId=SESSION_ID`, call `useSessionsStore().fetchSessions()` then switch to that session |
| B. Dedicated route | `/chat/{sessionId}` | No — Void file route | Create `pages/chat/[id].tsx` that reuses chat components with a loaded session |
| C. SDK lookup | `/?sessionId={run.id}` | No — SDK can `sessions.get(id)` | Parse param, call SDK, wire runtime to existing session |

**Recommendation**: Option A (query param) is simplest and avoids creating a new
route file. The chat page would need to:

1. Import `useSearchParams` from `@void/react` (or parse `window.location.search`)
2. If `?sessionId=X` is present, call `sessionsStore.createSession(...)` or
   navigate directly — but the session already exists (it was created when the run
   was started). Need `sessionsStore.getSession(id)` which doesn't exist yet.
3. Alternatively: since this is a demo-only link in mock mode, link to `/?demoRun={run.id}`
   and show a toast explaining "Chat threads for past runs coming soon."

**Immediate fix** (minimal change for demo): Change to `href="/"` with an `onClick`
handler that shows a toast: `toast.info("Opening this run's thread in chat (coming soon).")`.

---

## Dead Link 3: Changed files links in run review page

**File**: `packages/chat/pages/runs/[id]/review.tsx`
**Lines**: 137-145

```tsx
{CHANGED_FILES.map((f) => (
  <a
    key={f}
    href="#"
    className="rounded-md px-2 py-1.5 font-mono text-xs hover:bg-accent"
  >
    {f}
  </a>
))}
```

**Current href**: `"#"` — does nothing

**Hardcoded files**: `["checkout/session.ts", "checkout.test.ts", "package.json"]`

**Target**: Link to a GitHub file URL for the specific commit/branch, or scroll to
the diff viewer pane.

### Option A (recommended — immediate, no config needed)

Scroll anchor to the diff pane below. Each changed file link scrolls the page to
the split diff section. Implement as:

```tsx
<a
  key={f}
  href="#diff"
  onClick={(e) => {
    e.preventDefault();
    document.getElementById('diff')?.scrollIntoView({ behavior: 'smooth' });
  }}
>
  {f}
</a>
```

Add `id="diff"` to the diff `Card` at line 149.

### Option B (requires repo/branch context)

Build a GitHub URL from the run's repo info:

```tsx
href={`https://github.com/${run.repo}/blob/${DEFAULT_BRANCH}/${f}`}
```

Requires knowing the branch (not available in `DemoRun` type) and works only for
the "before" view. Not practical for demo data.

---

## Dead Link 4: Org settings section links to non-existent pages

**File**: `packages/chat/pages/settings/org.tsx`
**Lines**: 38-54 (4 of 9 section entries)

```tsx
const SECTIONS: SectionRow[] = [
  { label: "Members", href: "#", icon: Users },           // Line 38
  { label: "Teams", href: "#", icon: UsersRound },        // Line 39
  { label: "GitHub Installations", href: "/onboarding/github", icon: GithubIcon },  // ✅ works
  { label: "API Keys", href: "/settings/api-keys", icon: KeyRound },                // ✅ works
  { label: "Secrets", href: "/settings/secrets", icon: Lock },                      // ✅ works
  { label: "Models", href: "/settings/models", icon: Cpu },                         // ✅ works
  ...(isBillingEnabled() ? [{ label: "Usage & Billing", href: "/settings/usage", icon: CreditCard }] : []), // ✅ works when enabled
  { label: "Audit Logs", href: "/audit", icon: ScrollText },                         // ✅ works
  { label: "Retention Policy", href: "#", icon: Archive },       // Line 53 — DEAD
  { label: "Security", href: "#", icon: ShieldCheck },           // Line 54 — DEAD
];
```

**Four dead links**:

| Label | Current href | Target | Page exists? |
|-------|-------------|--------|-------------|
| Members | `"#"` | `/settings/members` | ❌ No page — needs creation |
| Teams | `"#"` | `/settings/teams` | ❌ No page — needs creation |
| Retention Policy | `"#"` | `/settings/retention` | ❌ No page — needs creation |
| Security | `"#"` | `/settings/security` | ❌ No page — needs creation |

**Backend context**: Better Auth has an `organization` plugin registered that
auto-mounts REST endpoints under `/api/auth/organization/*`. The frontend has
no page for member/team/retention policy management.

### Option A (recommended — immediate, no new pages)

Replace all `href="#"` entries with `href` pointing to the intended route but
show a toast on click explaining the page is coming:

```tsx
{ label: "Members", href: "/settings/members", icon: Users },
{ label: "Teams", href: "/settings/teams", icon: UsersRound },
{ label: "Retention Policy", href: "/settings/retention", icon: Archive },
{ label: "Security", href: "/settings/security", icon: ShieldCheck },
```

Then create minimal placeholder pages at:

| Route | File to create |
|-------|---------------|
| `/settings/members` | `packages/chat/pages/settings/members.tsx` |
| `/settings/teams` | `packages/chat/pages/settings/teams.tsx` |
| `/settings/retention` | `packages/chat/pages/settings/retention.tsx` |
| `/settings/security` | `packages/chat/pages/settings/security.tsx` |

Each placeholder page renders:
```tsx
import { AppShell, PageBody } from "@/components/app-shell";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { FileText } from "lucide-react";

export default function PlaceholderPage() {
  return (
    <AppShell active="org" title="Section Name">
      <PageBody>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon"><FileText /></EmptyMedia>
            <EmptyTitle>Coming Soon</EmptyTitle>
            <EmptyDescription>This section is under development.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </PageBody>
    </AppShell>
  );
}
```

### Option B (minimal — fastest)

Delete the four dead entries from `SECTIONS` entirely. Hidden nav items can't be
clicked. Re-add them when the pages are built.

---

## Dead Link 5: "Install GitHub App" button links to itself

**File**: `packages/chat/pages/onboarding/github.tsx`
**Lines**: 89-94

```tsx
<Button asChild>
  <a href="/onboarding/github">
    <GithubIcon className="size-4" />
    Install GitHub App
  </a>
</Button>
```

**Current href**: `"/onboarding/github"` — links back to the same page.
Clicking does nothing (it's a full-page reload of the current page).

### Target

Link to the GitHub App installation URL. From the parent gap doc
(`gaps-and-issues.md:313`):

```
https://github.com/organizations/omoios/settings/apps/omoios-bg-plane
```

### Option A (recommended — dynamic, wire to config endpoint)

Read the installation URL from the control-plane `/api/config` endpoint.
The `getConfig()` function in `control-plane.ts` already fetches this:

```typescript
export interface AppConfig {
  emailPassword: boolean;
  githubConfigured: boolean;
  githubAppConfigured: boolean;
}
```

Extend `AppConfig` to include a `githubAppInstallUrl` field, then:

```tsx
// In pages/onboarding/github.tsx
const [config, setConfig] = useState<AppConfig | null>(null);
useEffect(() => { getConfig().then(setConfig); }, []);

// In the JSX:
<Button asChild>
  <a
    href={config?.githubAppInstallUrl ?? "https://github.com/organizations/omoios/settings/apps/omoios-bg-plane"}
    target="_blank"
    rel="noreferrer"
  >
    <GithubIcon className="size-4" />
    Install GitHub App
  </a>
</Button>
```

Backend changes needed:
- Add `githubAppInstallUrl` field to `GET /api/config` response
- Set it from `env.GITHUB_APP_INSTALL_URL` in `src/index.ts` config endpoint

### Option B (immediate — hardcode the known URL)

Hardcode the install URL from the gaps doc:

```tsx
<a
  href="https://github.com/organizations/omoios/settings/apps/omoios-bg-plane"
  target="_blank"
  rel="noreferrer"
>
  <GithubIcon className="size-4" />
  Install GitHub App
</a>
```

Adds `target="_blank"` and `rel="noreferrer"` to open in a new tab (the user
needs to complete the installation flow on GitHub and return).

---

## Dead Link 6: Sheet footer actions — Export report, Fork run

**File**: `packages/chat/pages/runs/index.tsx`
**Lines**: 199-200

```tsx
<Button variant="outline">Export report</Button>
<Button variant="outline">Fork run</Button>
```

**Current state**: Both are `<Button>` elements with no `href`, no `onClick`, and
no `asChild` wrapper. They render as buttons that do nothing when clicked.

### Export report

**Target**: Generate or download a run summary report.

| Option | URL | Notes |
|--------|-----|-------|
| A. Print-page route | `/runs/{id}/report` | New page optimized for printing (clean layout, no nav) |
| B. API download | `GET /api/runs/{id}/report` | Returns a markdown or PDF file |
| C. Demo toast | No navigation | `toast.info("Report export coming soon.")` |

### Fork run

**Target**: Re-run with the same config as this run.

| Option | URL | Notes |
|--------|-----|-------|
| A. Pre-populate start page | `/start?fork={id}` | Load run config, pre-fill repo/env/mode selects on the Start page |
| B. Direct re-run | No navigation | Call SDK to create a new run with same params |

**Recommendation**: For both, add `onClick` handlers that show toasts for now:

```tsx
<Button variant="outline" onClick={() => toast.info("Report export coming soon.")}>
  Export report
</Button>
<Button variant="outline" onClick={() => toast.info("Run forking coming soon.")}>
  Fork run
</Button>
```

---

## Dead Link 7: Nav entries in app-shell

**File**: `packages/chat/src/components/app-shell.tsx`
**Lines**: 69-98

**All nav entries verified — zero dead links in the sidebar!**

| Group | Item | href | Page exists | Status |
|-------|------|------|-------------|--------|
| **Workspace** | Chat | `/` | `pages/index.tsx` | ✅ |
| | Start | `/start` | `pages/start.tsx` | ✅ |
| | Runs | `/runs` | `pages/runs/index.tsx` | ✅ |
| | Repositories | `/repos` | `pages/repos.tsx` | ✅ |
| **Configuration** | Secrets | `/settings/secrets` | `pages/settings/secrets.tsx` | ✅ |
| | API Keys | `/settings/api-keys` | `pages/settings/api-keys.tsx` | ✅ |
| | Models | `/settings/models` | `pages/settings/models.tsx` | ✅ |
| **Organization** | Audit Logs | `/audit` | `pages/audit.tsx` | ✅ |
| | Usage & Billing | `/settings/usage` | `pages/settings/usage.tsx` | ✅ (conditional) |
| | Settings | `/settings/org` | `pages/settings/org.tsx` | ✅ |
| | Account | `/account` | `pages/account.tsx` | ✅ |

**No action needed on the sidebar nav.** All items point to real pages.

---

## Fix Summary

| # | File | Lines | Element | Current href | Fix | Effort |
|---|------|-------|---------|-------------|------|--------|
| 1 | `runs/index.tsx` | 182 | Artifact `<a>` tags | `"#"` | `onClick` toast or scroll-to-anchor | 10 min |
| 2 | `runs/index.tsx` | 194 | "Open thread" `<a>` | `"/"` | Add `onClick` toast + query param pattern; wire chat page to accept `?sessionId=` | 30 min |
| 3 | `runs/[id]/review.tsx` | 140 | Changed file `<a>` tags | `"#"` | Scroll anchor to diff pane (`#diff`) | 10 min |
| 4 | `settings/org.tsx` | 38,39,53,54 | 4 section `<a>` tags | `"#"` | Point to real routes + create placeholder pages, OR delete entries | 30 min |
| 5 | `onboarding/github.tsx` | 90 | "Install GitHub App" `<a>` | `self` | Link to GitHub App URL + add `target="_blank"` | 10 min |
| 6 | `runs/index.tsx` | 199-200 | Export report, Fork run buttons | no handler | Add `onClick` with toasts | 10 min |
| 7 | **app-shell.tsx** | 69-98 | Sidebar nav | — | **No dead links found** | 0 min |

**Note on Dead Link 2 (thread -> session routing)**: The `?sessionId=` pattern
requires the chat page to parse query params and load a session runtime. This
is the highest-effort fix (~30 min) and depends on upstream work: the chat page
currently has no session-aware mode. A simpler "beacon" approach adds an
`onClick` toast + preserves the `href="/"` forwarding for future wiring.

**Total estimated effort**: 1.5-2 hours (all 6 actionable fixes)

---

## Verification

After implementing:

```bash
cd packages/chat && npm run dev
```

1. Click an artifact in the run detail sheet -> toast or scroll (no `#` in URL bar)
2. Click "Open thread" -> toast about coming soon (or navigates to chat with session)
3. Click a changed file in review page -> scrolls to diff viewer
4. Click Members/Teams/Retention/Security in org settings -> goes to placeholder page (or removed)
5. Click "Install GitHub App" -> opens GitHub App install page in new tab
6. Click "Export report" / "Fork run" -> toasts "coming soon"
7. Verify all sidebar nav items still work

---

## Files Changed

| File | Change |
|------|--------|
| `packages/chat/pages/runs/index.tsx` | Fix artifact links, "Open thread" button, export/fork buttons |
| `packages/chat/pages/runs/[id]/review.tsx` | Fix changed file links |
| `packages/chat/pages/settings/org.tsx` | Fix Members/Teams/Retention/Security links |
| `packages/chat/pages/settings/members.tsx` | **New** — placeholder page |
| `packages/chat/pages/settings/teams.tsx` | **New** — placeholder page |
| `packages/chat/pages/settings/retention.tsx` | **New** — placeholder page |
| `packages/chat/pages/settings/security.tsx` | **New** — placeholder page |
| `packages/chat/pages/onboarding/github.tsx` | Fix install button href |
| `packages/chat/src/lib/control-plane.ts` | Optional: add `githubAppInstallUrl` to `AppConfig` |
| `src/index.ts` | Optional: add `githubAppInstallUrl` to `GET /api/config` |

Or, if Option 4B is chosen (delete dead org entries instead of creating pages):

| File | Change |
|------|--------|
| `packages/chat/pages/settings/org.tsx` | Remove 4 dead section entries |
