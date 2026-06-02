# Product Pages

The product can start with one strong page and expand into five pages. Each page should map to real backend resources, even while everything is mocked.

## 1. Chat Workspace

This is the core product surface.

```txt
┌──────────────────────────────────────────────────────────────────┐
│ Repo ▼  Branch ▼  Environment ▼  Agent Mode ▼  Status           │
├───────────────┬───────────────────────────────┬──────────────────┤
│ History       │ Agent Thread                  │ Context          │
│               │                               │                  │
│ Fix tests     │ User: Fix auth tests          │ Current Repo     │
│ Add Stripe    │ Agent: I'll investigate.      │ Environment      │
│ Refactor UI   │                               │ Changed Files    │
│               │ [Tool: Search Code]           │ Test Status      │
│               │ [Tool: Run Tests]             │ PR Status        │
│               │ [Subagent: Tester]            │ Active Evals     │
│               │ [Diff Preview]                │ Agent Rules      │
├───────────────┴───────────────────────────────┴──────────────────┤
│ Type a task...                                                   │
└──────────────────────────────────────────────────────────────────┘
```

Primary responsibilities:

- Start agent tasks.
- Stream assistant tokens.
- Render tool cards, terminal cards, subagent cards, diff cards, eval cards, and approval cards.
- Show active repo, branch, environment, secrets status, preferences, changed files, and PR status.
- Let the user approve/reject actions.
- Make storage visible through memory/policy/skill cards without turning the page into a file manager.

Important UI cards:

```txt
Repo selected
Environment setup running
Tool call started/completed
Terminal output
Subagent activity
Diff preview
Eval result
Approval required
PR ready
Memory candidate
```

## 2. Initialization / Start Page

This is a starter page that routes into the chat workspace.

```txt
┌────────────────────────────────────────────────────┐
│        What would you like the agent to do?         │
│                                                    │
│  [ central text bar ]                              │
│                                                    │
│  Repo: [ dropdown ]   Environment: [ dropdown ]    │
│                                                    │
│  Suggested tasks:                                  │
│  [ Fix failing tests ] [ Review PR ] [ Add feature ]│
│                                                    │
│  Recent repos                                      │
│  Recent sessions                                   │
└────────────────────────────────────────────────────┘
```

Primary responsibilities:

- Quickly start a task.
- Pick repo/environment/evals before starting.
- Show recent repos and sessions.
- Provide demo scenarios when the backend is mocked.

## 3. Diff / PR Review Page

A focused review screen for agent-generated changes.

```txt
┌─────────────────────────────────────────────────────────────┐
│ Draft PR: Fix auth session expiry                           │
├───────────────┬─────────────────────────────────────────────┤
│ Files         │ Diff Viewer                                 │
│               │                                             │
│ session.ts    │ - expiry = seconds                          │
│ tests.ts      │ + expiry = milliseconds                     │
│ auth.ts       │                                             │
├───────────────┴─────────────────────────────────────────────┤
│ Tests: PASS  Evals: PASS  Environment: verified             │
│                                                             │
│ [Approve PR] [Request Changes] [Discard] [Rerun Tests]       │
└─────────────────────────────────────────────────────────────┘
```

Primary responsibilities:

- Show changed files.
- Show split diff.
- Show test results.
- Show eval results.
- Show agent summary and risk notes.
- Allow PR approval/request changes/discard/rerun.

## 4. Agent Rules / Environment Page

This is the repo-specific control page for behavior, environments, policies, secrets, and eval defaults.

```txt
┌────────────────────────────────────────────────────┐
│ Agent Rules / Environment                          │
├────────────────────────────────────────────────────┤
│ Tabs: Rules | Environment | Secrets | Evals | Skills│
│                                                    │
│ Allowed paths: src/**, tests/**                    │
│ Blocked paths: .env*, infra/**                     │
│ Base image: node:22-bookworm                       │
│ Install: pnpm install                              │
│ Test: pnpm test                                    │
│ Services: postgres, redis                          │
│ PR mode: Draft PR                                  │
│ Approval gates: dependencies, migrations, prod      │
└────────────────────────────────────────────────────┘
```

Primary responsibilities:

- Edit allowed/blocked paths.
- Edit install/test/lint/build commands.
- Configure base Docker image or environment profile.
- Configure secrets and required services.
- Bind default evals.
- Edit AGENTS.md-style repo instructions.
- View inherited org/team/repo/environment policy.

## 5. Run History Page

A searchable audit and replay page.

```txt
┌────────────────────────────────────────────────────┐
│ Previous Runs                                      │
├────────────────────────────────────────────────────┤
│ #1024 Fix tests       PASS  PR Open  Evals Passed  │
│ #1023 Add Stripe      PASS  Merged   2 iterations  │
│ #1022 Refactor auth   FAIL  Closed   Env failed    │
│                                                    │
│ Click any run to reopen the thread.                │
└────────────────────────────────────────────────────┘
```

Primary responsibilities:

- Show previous runs.
- Show status, repo, PR link, evals, environment, cost/runtime, and changed files.
- Reopen a run.
- Fork a run.
- Convert successful lessons into memory candidates.

## Future: Multi-Agent View

This is a future concept screen that shows the planner/searcher/implementer/tester/reviewer agents.

```txt
┌─────────────────────────────────────────────────────────────┐
│ Task: Add OAuth Login                                      │
├─────────────────────────────────────────────────────────────┤
│ Planner      │ Complete                                    │
│ Searcher     │ Searching codebase                          │
│ Implementer  │ Editing files                               │
│ Tester       │ Running tests                               │
│ Reviewer     │ Waiting                                     │
├─────────────────────────────────────────────────────────────┤
│ Shared Context                                             │
└─────────────────────────────────────────────────────────────┘
```
