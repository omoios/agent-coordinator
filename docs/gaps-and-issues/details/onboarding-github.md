# onboarding-github — Install button dead, static content

[Parent: 2026 onboarding-github](../gaps-and-issues.md#2026-onboarding-github--install-button-dead-static-content)

## Current State

`packages/chat/pages/onboarding/github.tsx` renders a 4-card setup guide page. Three of four cards
contain hardcoded placeholder data. The primary action button links to itself. Only the repos list
is wired to live data (via `repos-store`).

## Trace: Three Static Cards

### Card 1 — "Account" (lines 55–68)

```tsx
// Line 63 — hardcoded
<CheckRow>Signed in as Kevin Hill</CheckRow>

// Line 65 — hardcoded
<CheckRow>GitHub account linked: <span className="font-medium">@kevin</span></CheckRow>
```

No `getSession()` call. No `getGithubStatus()` call. The user's real name and GitHub handle are
baked into source — every user sees "Kevin Hill" and "@kevin".

### Card 2 — "Repository Access" (lines 70–96)

```tsx
// Line 81 — hardcoded org "autoworkz"
GitHub App installed on: <span className="font-medium">autoworkz</span>

// Lines 90–93 — self-referencing link
<Button asChild>
  <a href="/onboarding/github">
    <GithubIcon className="size-4" />
    Install GitHub App
  </a>
</Button>
```

The org name "autoworkz" is hardcoded. The "Install GitHub App" button navigates to the
**same page** — an infinite loop. The instructional text (lines 85–88) is correct but useless
when the only button is dead.

The per-card skip button is missing. After installing (or deciding not to), the user expects
a "Skip →" or "Continue anyway" affordance near this card. Currently they must scroll past
two more cards to find the "Continue to Start" button in the repos card footer (line 140).

### Card 4 — "Connected Repositories" — ACUTALLY WIRED (lines 117–143)

The repos list `displayRepos` (lines 41–50) correctly reads from `useReposStore()` with a
mock/real split. This is the one working piece. The "Continue to Start" button (line 139–142)
is also wired.

## What Dynamic Data Should Replace Hardcoded Strings

### Identity Resolution — Data Sources

| Line | Hardcoded Value | Replacement Data | Source API/Store | Field |
|------|----------------|-----------------|-----------------|-------|
| 63 | `"Kevin Hill"` | User's display name | `GET /api/auth/get-session` (`getSession()`) → `SessionUser.name` | Fallback: `email` then `"User"` |
| 65 | `"@kevin"` | GitHub account login | `GET /api/me/github` (`getGithubStatus()` / `repos-store.githubStatus`) → `GithubStatus.accountId` | Prefix `@` at render time |
| 81 | `"autoworkz"` | GitHub App install account | `GET /api/me/github` → `GithubStatus.installation.accountLogin` | Falls back to `accountId` if no installation |

**Important**: The `GithubStatusSchema` in `src/contracts/user.ts` (lines 22–28) does NOT
include `installation` — but the backend `GET /api/me/github` handler (src/index.ts:482–522)
DOES return it:
```typescript
return c.json({
  linked: true,
  accountId: row.accountId,
  scope: row.scope,
  expiresAt: ...,
  installation,  // { installationId, accountLogin, repositorySelection, repoCount }
});
```

The frontend `GithubStatus` type in `packages/chat/src/lib/control-plane.ts` (line 127–133)
already has `installation?: GithubInstallationSummary | null`. So the type system is ready
— only the page needs wiring.

### Wire State — What to Import and Call

1. **Import `getSession` and `getGithubStatus`** from `../src/lib/control-plane.js`
   (or consume `useReposStore().githubStatus` which already fetches it via `fetchGithubStatus`)

2. **Add useEffect + loading state** (matching the pattern in `account.tsx:34–41`):

```tsx
import { getSession, getGithubStatus, type SessionUser, type GithubStatus } from "../src/lib/control-plane";
import { useReposStore } from "@/store/repos-store";

export default function OnboardingGithubPage() {
  const { repos: storeRepos, fetchRepos, githubStatus, fetchGithubStatus } = useReposStore();
  const [user, setUser] = useState<SessionUser | null>(null);

  useEffect(() => {
    void fetchRepos();
    void fetchGithubStatus();  // ← ADDED: populates githubStatus
    getSession()
      .then(s => setUser(s?.user ?? null))
      .catch(() => {});
  }, [fetchRepos, fetchGithubStatus]);
```

3. **Replace hardcoded lines** with:
   - Line 63: `<CheckRow>Signed in as {user?.name ?? user?.email ?? "User"}</CheckRow>`
   - Line 65: `<CheckRow>GitHub account linked: <span className="font-medium">@{githubStatus?.accountId}</span></CheckRow>` (conditional — only render when linked)
   - Line 81: `GitHub App installed on:{" "}<span className="font-medium">{githubStatus?.installation?.accountLogin ?? "—"}</span>` (conditional — only render when installation exists)

### Loading States

When data hasn't loaded yet, show a brief loading placeholder instead of "Kevin Hill":

```tsx
{user === null && githubStatus === null ? (
  <CardContent><p className="text-sm text-muted-foreground">Loading account info…</p></CardContent>
) : (
  <CardContent className="space-y-2">
    {user && <CheckRow>Signed in as {user.name ?? user.email}</CheckRow>}
    {githubStatus?.linked && (
      <CheckRow>GitHub account linked: <span className="font-medium">@{githubStatus.accountId}</span></CheckRow>
    )}
    {githubStatus?.installation && (
      <CheckRow>GitHub App installed on: <span className="font-medium">{githubStatus.installation.accountLogin}</span></CheckRow>
    )}
  </CardContent>
)}
```

## Real Install URL — What It Should Be

### Current (broken)

```
Line 90: href="/onboarding/github"
```

The button navigates to the page it's on. Dead.

### Target

The GitHub App's install URL follows the pattern:
```
https://github.com/apps/{app-slug}/installations/new
```

The app slug is a property of the registered GitHub App, not of the control-plane deployment.
The correct URL depends on the app name set in GitHub's settings. Two options:

**Option A — Backend provides the URL** (recommended):

Add `githubAppInstallUrl` to `GET /api/config` response (`src/index.ts:162–168` / `routes/api/config.ts:14`):

```typescript
// In src/index.ts or routes/api/config.ts
return c.json({
  emailPassword: Boolean(c.env.BETTER_AUTH_SECRET),
  githubConfigured: Boolean(c.env.GITHUB_CLIENT_ID && c.env.GITHUB_CLIENT_SECRET),
  githubAppConfigured: Boolean(c.env.GITHUB_APP_ID && c.env.GITHUB_APP_PRIVATE_KEY),
  githubAppInstallUrl: "https://github.com/apps/omoios-bg-plane/installations/new",
  //                              ^^^^^^^^^^^^^^^^ from GITHUB_APP_SLUG env var ideally
});
```

**Option B — Frontend constant** (simpler, no backend change):

Set a constant in the control-plane client:
```typescript
// packages/chat/src/lib/control-plane.ts
export const GITHUB_APP_INSTALL_URL =
  "https://github.com/apps/omoios-bg-plane/installations/new";
```

**Why not `GET /api/github/setup`?** That endpoint (src/index.ts:2438) handles the post-install
_callback_ (binds the installation to the user's org). The button should link to GitHub's
install flow directly; GitHub redirects back to `GET /api/github/setup?installation_id=…`
after the user completes the install.

### Install URL Verification

| Check | Expected |
|-------|----------|
| App exists at URL | Open `https://github.com/apps/omoios-bg-plane/installations/new` in browser — should show GitHub's install confirmation page for org `omoios` |
| Redirect target | After install, GitHub redirects to `{VITE_BASE_URL}/api/github/setup?installation_id={id}` — this endpoint must be deployed and accessible |
| Setup endpoint config | `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY` must be set in prod env vars |

If the app slug `omoios-bg-plane` is not correct, find it via:
```bash
# Check the GitHub App settings URL from the GITHUB_APP_ID
# Or: look for app slug in env docs, wrangler.jsonc, or the GitHub App's settings page
# https://github.com/organizations/omoios/settings/apps/
```

## Skip Functionality

### Current

- A "Continue to Start" button exists at line 139 (`CardFooter` of the "Connected Repositories" card)
- But there is no explicit **skip** affordance — the install card offers no "Skip this step" exit
- A user who doesn't want to install the GitHub App must scroll past the install card to find
  the Continue button at the bottom of the repos card

### What to Add

**Near the install button (after line 93), add a skip alternative:**

```tsx
<div className="flex flex-wrap items-center gap-3">
  <Button asChild>
    <a href={GITHUB_APP_INSTALL_URL} target="_blank" rel="noreferrer">
      <GithubIcon className="size-4" />
      Install GitHub App
    </a>
  </Button>
  <Button variant="ghost" asChild>
    <a href="/start">Skip this step →</a>
  </Button>
</div>
```

The "Skip this step" link navigates to `/start` (the main task creation page). The layout
should group install + skip as sibling buttons so the user has a clear choice at the point
of decision, not at the bottom of a different card.

**Optional enhancement**: Track skip as a `localStorage` flag so the page can auto-redirect
on revisit:
```typescript
if (localStorage.getItem("ac-github-setup-skipped") === "true" && !githubStatus?.installation) {
  window.location.href = "/start";
}
// ...in skip handler:
localStorage.setItem("ac-github-setup-skipped", "true");
```

## Complete Files to Modify

| File | Changes |
|------|---------|
| `packages/chat/pages/onboarding/github.tsx` | Lines 63, 65, 81: replace hardcoded strings with dynamic data. Lines 89–94: replace self-referencing href with real install URL, add skip button. Add `useState` for user, `useEffect` for `getSession()` + `fetchGithubStatus()`. Add loading states. |
| `src/index.ts` (or `routes/api/config.ts`) | **Option A only**: Add `githubAppInstallUrl` to `/api/config` response |
| `packages/chat/src/lib/control-plane.ts` | **Option B only**: Export `GITHUB_APP_INSTALL_URL` constant |

No schema changes. No store changes. No new API endpoints needed.

## Mock Mode Behavior

In mock mode (`VITE_CHAT_MODE !== "real"`):

| Data | Source | Mock Value |
|------|--------|-----------|
| User name | `getSession()` → null (no backend) → falls back to `"User"` | Shows "Signed in as User" |
| GitHub linked | `repos-store.githubStatus` → `getDemoGithubStatus()` → `{ linked: true, accountId: "demo-account" }` | Shows "GitHub account linked: @demo-account" |
| GitHub App install | `repos-store.githubStatus.installation` → null in mock | Shows "GitHub App installed on: —" (no install pillar) |
| Install button | Constant URL (Option B) or direct link | Links to real GitHub App install page (works in browser regardless of mock mode) |

The mock mode display is intentionally minimal — it shows "User" and "demo-account" rather than a
hardcoded developer name. Users see their own mock identity. The repos list renders from `DEMO_REPOS`
as it does today.

## Success Criteria

- [ ] "Signed in as" row shows the real user's `name` (or `email` as fallback), not "Kevin Hill"
- [ ] "GitHub account linked" row shows the real `accountId` with `@` prefix, not "@kevin"
- [ ] "GitHub App installed on" row shows the real `installation.accountLogin`, not "autoworkz"
- [ ] "Install GitHub App" button links to a real GitHub App install URL (opens in new tab)
- [ ] Install button opens in `target="_blank"` so the onboarding page stays open
- [ ] "Skip this step" link appears alongside the install button, navigates to `/start`
- [ ] Repos list still renders correctly in both mock and real mode (no regression)
- [ ] Loading state shown while `getSession()` and `fetchGithubStatus()` are in flight
- [ ] Graceful fallback when session/GitHub status APIs fail (catch errors, show partial UI)
- [ ] Mock mode shows "User" and "demo-account" — never "Kevin Hill" or "@kevin"
- [ ] No new TypeScript errors or type mismatches
- [ ] Page renders without crashing in both mock and real `VITE_CHAT_MODE`
