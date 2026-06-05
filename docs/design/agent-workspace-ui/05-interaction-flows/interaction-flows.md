# Interaction Flows

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.

## What it is

The complete user journeys through the agent workspace. Each flow describes
the steps a user takes, what the UI shows at each step, and how the system
responds.

---

## Flat view

Five core flows:

```
1. Sign in + GitHub connect
2. Create a new run (start → chat → streaming agent)
3. Approve / reject agent actions
4. Review run history
5. Configure repo agent rules
```

---

## Flow 1: Sign in + GitHub Connect

```
ASCII:
  User visits /signin
    → clicks "Sign in with GitHub"
    → redirected to GitHub OAuth
    → grants permissions
    → redirected back to /onboarding/github
    → installs GitHub App on repos
    → redirected to /start
    → greets user with "connected to N repos"

Pseudocode:
  1. user clicks sign-in button
  2. browser redirects to GitHub OAuth URL
  3. GitHub redirects back with code
  4. server exchanges code for access token
  5. server creates/finds user record
  6. server redirects to GitHub App install page
  7. user selects repos for the app
  8. server stores installations
  9. server redirects to /start

Code:
  pages/signin.tsx                    → sign-in button
  pages/onboarding/github.tsx         → install flow
  src/lib/control-plane.ts            → API calls for auth + installs
  GET /api/auth/github/login          → redirects to GitHub
  GET /api/auth/github/callback       → handles OAuth callback
```

---

## Flow 2: Create a New Run

```
ASCII:
  User at /start
    → types "Fix the failing auth tests"
    → selects repo "kevin/demo" from dropdown
    → clicks "Start agent"
    → redirected to / (chat workspace)
    → agent streams: text → reasoning → tool calls → diffs → results
    → approval card appears
    → user clicks "Approve"
    → agent opens PR
    → "PR #42 opened" card appears

Pseudocode:
  1. user types task description
  2. user selects repo (or uses last-used)
  3. POST /api/runs { repo, task, mode }
  4. server: creates session, starts sandbox
  5. server: returns session id
  6. redirect to /?session=<sessionId>
  7. chat runtime connects to event stream
  8. events stream in:
     a. token → rendered as assistant text
     b. tool_call → rendered as tool card
     c. reasoning → rendered as thinking block
  9. approval event → rendered as QuestionCard
  10. user approves → agent continues
  11. done event → final state + PR link

Code:
  pages/start.tsx                     → task input + repo selector
  pages/index.tsx                     → chat workspace (event receiver)
  src/lib/chat-runtime-store.ts       → event processing
  packages/assistant-adapter/         → real streaming
  packages/chat/src/lib/mock-adapter.ts  → mock streaming
```

---

## Flow 3: Approval Flow

```
ASCII:
  Agent needs approval to open PR
    → QuestionCard appears: "Open PR with 1 file changed?"
    → card shows:
        Changed files: src/auth/session.test.ts
        Tests: 12/12 passed ✅
        Actions: [Approve] [Request changes] [Discard]
    → user clicks "Approve"
    → agent opens PR
    → PR card appears with link
    → Run state: awaiting_approval → pr_ready

Pseudocode:
  1. adapter yields tool_call with toolName="AskUserQuestion"
  2. QuestionCard renders with options
  3. user selects option + submits
  4. response sent back through adapter to sandbox
  5. sandbox continues or stops based on response
  6. UI updates accordingly

Code:
  src/components/QuestionCard.tsx     → renders approval UI
  src/lib/chat-runtime-store.ts       → routes user response back to adapter
```

---

## Flow 4: Run History Review

```
ASCII:
  User at /runs
    → sees table of all runs
    → filters by repo or status
    → clicks a run row
    → Sheet drawer opens with run details
    → sees: task, status, duration, cost, changed files, PR link
    → clicks "Reopen" → redirected to /?session=<sessionId>
    → conversation loads from store (localStorage)

Pseudocode:
  1. GET /api/runs (or load from demo data)
  2. render table rows
  3. user clicks row → show detail drawer
  4. "Reopen" → navigate to / with session id
  5. store loads persisted conversation

Code:
  pages/runs/index.tsx                → run history table
  store/chat-store.ts                 → persisted messages
```

---

## Flow 5: Configure Repo Agent Rules

```
ASCII:
  User at /repos
    → clicks repo "kevin/demo"
    → sees repo detail page
    → clicks "Settings"
    → Settings page with tabs:
      [Permissions] [Environment] [Secrets] [Models]
    → sets allowed paths: src/*, docs/*
    → sets blocked paths: .env*, infra/*
    → sets test command: pnpm test
    → selects PR mode: Draft only
    → clicks Save

The next run on this repo will respect these rules.

Code:
  pages/repos/[id]/settings.tsx       → settings page with tabs
```

---

## Error recovery

| Error | What happens | User sees |
|---|---|---|
| Agent runtime error | `ErrorCard` appears in thread | Error message + "Retry" button |
| Connection lost (real mode) | Store shows partial state | "Connection lost — retrying..." banner |
| Auth token expired | Redirect to /signin | "Session expired — please sign in again" |
| Abort (user clicked stop) | In-flight stream canceled | Partial message remains as-is |
| Invalid API key | Page shows notice | "Real mode requires an API key" banner |

All errors are non-destructive. The Zustand store persists messages to
localStorage, so even a browser crash preserves the conversation up to the
last event.