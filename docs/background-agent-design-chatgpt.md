# Background Agent Web Interface

**User:** Anonymous  
**Created:** 5/30/2026 8:28:53  
**Updated:** 6/3/2026 4:41:54  
**Exported:** 6/3/2026 7:58:05  
**Link:** [https://chatgpt.com/g/g-p-6a1fc910271481918585525f1adf70ec/c/6a1ac9eb-87c0-832c-accc-fb833ab38f8a](https://chatgpt.com/g/g-p-6a1fc910271481918585525f1adf70ec/c/6a1ac9eb-87c0-832c-accc-fb833ab38f8a)  

## Prompt:
5/30/2026, 8:28:51 AM

Let's say I was making a background agent web interface. What I wanted people to do was sign in with their GitHub, where it attaches and allows us to manage their Git repos, submit PRs, and change PR status.

I wanted a way to get a user to interact with it, change a few settings, and have the background agents run on their codebase. I'd be running maybe an open code system.

What is the bare minimum? What are the bare minimum pages I need in order to let people actually operate a background coding agent, and what goes on each page?

## Response:
5/30/2026, 8:28:54 AM

I’ll frame this as an MVP product surface: just enough for GitHub auth, repo access, agent configuration, task execution, review, and safety controls.

Bare minimum: **5 pages**.

## 1. Sign in / Connect GitHub

Purpose: get identity + permissions.

What goes on it:
- “Sign in with GitHub”
- GitHub App install flow
- Permission explanation:
  - read repo contents
  - create branches
  - open PRs
  - comment on PRs/issues
  - update commit statuses/checks
- Organization/repo selection after install

This should use a **GitHub App**, not only OAuth, because Apps are better for repo-scoped permissions and webhook events.

---

## 2. Repository Dashboard

Purpose: choose where agents operate.

What goes on it:
- List of connected repos
- Repo status:
  - connected / needs permissions / webhook active
  - default branch
  - last agent run
  - open agent PRs
- Button: “Configure agent”
- Button: “New task”

This is the user’s home screen.

---

## 3. Repo Settings / Agent Configuration

Purpose: define how the agent is allowed to work.

What goes on it:
- Agent mode:
  - “Suggest only”
  - “Open PRs”
  - “Auto-fix allowed issues”
- Branch naming convention
- Allowed paths:
  - `src/**`
  - `docs/**`
  - block `infra/**`, `.env`, secrets, etc.
- Test command:
  - `npm test`
  - `pytest`
  - `pnpm lint`
- PR rules:
  - draft PRs or ready-for-review
  - require human approval before merge
- Secrets/environment setup status
- Webhook status

This is the safety-critical page.

---

## 4. New Task / Agent Run

Purpose: tell the agent what to do.

What goes on it:
- Repo selector
- Task prompt:
  - “Fix failing tests”
  - “Refactor auth module”
  - “Add Stripe webhook handler”
- Optional issue/PR link
- Scope selector:
  - entire repo
  - specific folder
  - specific files
  - specific GitHub issue
- Agent settings override:
  - max runtime
  - open PR automatically?
  - run tests?
- Button: “Start agent”

This is the main interaction page.

---

## 5. Run Detail / Review Page

Purpose: see what the agent did and approve/reject.

What goes on it:
- Timeline:
  - repo cloned
  - files inspected
  - changes made
  - tests run
  - PR opened
- Changed files list
- Diff viewer
- Agent reasoning summary, not raw chain-of-thought
- Test results / logs
- PR link
- Actions:
  - approve
  - request changes
  - stop run
  - rerun
  - push more changes
  - close PR

This is where trust is built.

```mermaid
flowchart TD
  A[Sign in with GitHub] --> B[Install GitHub App]
  B --> C[Repository Dashboard]
  C --> D[Repo Agent Settings]
  C --> E[New Agent Task]
  E --> F[Background Agent Run]
  F --> G[Run Detail / Review]
  G --> H[GitHub PR]
  H --> G
```

## Absolute MVP navigation

You could ship with this sidebar:

- **Repos**
- **Runs**
- **Settings**
- **Billing** later
- **Admin** later

## Minimum backend objects

You need:

```txt
User
GitHubInstallation
Repository
AgentConfig
AgentRun
AgentRunLog
PullRequest
```

## Minimum happy path

1. User signs in with GitHub.
2. User installs your GitHub App on one repo.
3. User configures agent permissions for that repo.
4. User creates a task.
5. Agent clones repo, creates branch, edits code, runs tests.
6. Agent opens PR.
7. User reviews run and PR.
8. User merges manually in GitHub.

The biggest MVP rule: **do not auto-merge at first**. Let the agent create PRs, but keep the human in control.

## Prompt:
5/30/2026, 8:29:58 AM

So, uh, big question. Could you make that website for me with React, ChatCN, Assistant UI, and Tool UI?

## Response:
5/30/2026, 8:30:00 AM

> **Pensando para darte una mejor respuesta**
>
> 
>
> **Buscando documentación sobre herramientas y librerías UI**
>
> [Thread Component — assistant-ui (React Chat UI for AI)](https://www.assistant-ui.com/docs/ui/thread)
> [Next.js - shadcn/ui](https://ui.shadcn.com/docs/installation/next)
> [REST API endpoints for GitHub App installations - GitHub Docs](https://docs.github.com/en/rest/apps/installations)
> [GitHub - assistant-ui/assistant-ui: Typescript/React Library for AI ...](https://github.com/assistant-ui/assistant-ui)
> [@assistant-ui/react - npm](https://www.npmjs.com/package/%40assistant-ui/react)
> [Install shadcn/ui Next.js](https://www.shadcn.io/ui/installation/nextjs)
> [Next.js - shadcn/ui](https://shadcn.usame.link/docs/installation/next)
> [Core React Library | assistant-ui/assistant-ui | DeepWiki](https://deepwiki.com/assistant-ui/assistant-ui/2-core-components)
> [Installation - shadcn/ui](https://v3.shadcn.com/docs/installation)
> [Assistant UI - UX of ChatGPT | All Shadcn](https://allshadcn.com/tools/assistant-ui/)
>
> Pensado durante 5s

Yes. I can give you a working MVP scaffold rather than just a page list. I’ll assume “ChatCN” means **shadcn/ui**, and I’ll target a modern React/Next.js app with placeholder backend routes you can wire to GitHub and your agent runner.

Yes. I’d build it as a **Next.js + React + shadcn/ui + assistant-ui** app.

Use:

```bash
npx create-next-app@latest background-agent-ui --ts --tailwind --app
cd background-agent-ui

pnpm dlx shadcn@latest init
pnpm dlx shadcn@latest add button card badge tabs textarea input select switch table separator scroll-area dialog

pnpm add @assistant-ui/react lucide-react
```

shadcn/ui supports Next.js via its CLI setup, and assistant-ui provides React chat primitives like `Thread`, `Composer`, and runtime integration options for custom backends. ([Shadcn UI](https://ui.shadcn.com/docs/installation/next?utm_source=chatgpt.com))

## MVP app structure

```txt
app/
  page.tsx                         # Landing / GitHub connect
  repos/page.tsx                   # Repo dashboard
  repos/[owner]/[repo]/page.tsx    # Repo detail
  repos/[owner]/[repo]/settings/page.tsx
  repos/[owner]/[repo]/new-run/page.tsx
  runs/[runId]/page.tsx            # Agent run review
  api/
    github/callback/route.ts
    github/installations/route.ts
    repos/route.ts
    runs/route.ts
    chat/route.ts
components/
  app-shell.tsx
  repo-card.tsx
  agent-config-form.tsx
  new-run-form.tsx
  run-timeline.tsx
  agent-chat.tsx
  diff-viewer.tsx
lib/
  mock-data.ts
  types.ts
```

## Core pages

### `/`
Landing + GitHub connect.

```tsx
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function HomePage() {
  return (
    <main className="min-h-screen grid place-items-center p-6">
      <Card className="max-w-xl w-full">
        <CardHeader>
          <CardTitle className="text-3xl">Background Coding Agent</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-muted-foreground">
            Connect GitHub, choose a repo, configure safe boundaries, and let agents open PRs.
          </p>
          <Button asChild className="w-full">
            <a href="/api/github/login">Sign in with GitHub</a>
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
```

### `/repos`
Repo dashboard.

```tsx
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

const repos = [
  { owner: "kevin", name: "agent-demo", status: "Connected", runs: 3, prs: 1 },
];

export default function ReposPage() {
  return (
    <main className="p-6 space-y-6">
      <h1 className="text-3xl font-bold">Repositories</h1>

      <div className="grid gap-4 md:grid-cols-2">
        {repos.map((repo) => (
          <Card key={repo.name}>
            <CardHeader>
              <CardTitle>{repo.owner}/{repo.name}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <Badge>{repo.status}</Badge>
              <p className="text-sm text-muted-foreground">
                {repo.runs} agent runs · {repo.prs} open PR
              </p>
              <div className="flex gap-2">
                <Button asChild>
                  <a href={`/repos/${repo.owner}/${repo.name}/new-run`}>New task</a>
                </Button>
                <Button variant="outline" asChild>
                  <a href={`/repos/${repo.owner}/${repo.name}/settings`}>Settings</a>
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </main>
  );
}
```

### `/repos/[owner]/[repo]/settings`
Agent safety/config page.

```tsx
"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";

export default function RepoSettingsPage() {
  const [autoPr, setAutoPr] = useState(true);

  return (
    <main className="p-6 max-w-3xl space-y-6">
      <h1 className="text-3xl font-bold">Agent Settings</h1>

      <Card>
        <CardHeader>
          <CardTitle>Repo boundaries</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <label className="space-y-2 block">
            <span className="text-sm font-medium">Allowed paths</span>
            <Textarea defaultValue={"src/**\ndocs/**\ntests/**"} />
          </label>

          <label className="space-y-2 block">
            <span className="text-sm font-medium">Blocked paths</span>
            <Textarea defaultValue={".env*\ninfra/**\nsecrets/**"} />
          </label>

          <label className="space-y-2 block">
            <span className="text-sm font-medium">Test command</span>
            <Input defaultValue="pnpm test && pnpm lint" />
          </label>

          <div className="flex items-center justify-between">
            <span>Allow agent to open PRs</span>
            <Switch checked={autoPr} onCheckedChange={setAutoPr} />
          </div>

          <Button>Save settings</Button>
        </CardContent>
      </Card>
    </main>
  );
}
```

### `/repos/[owner]/[repo]/new-run`
Task creation page.

```tsx
"use client";

import { useState } from "react";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function NewRunPage() {
  const [task, setTask] = useState("");

  async function startRun() {
    const res = await fetch("/api/runs", {
      method: "POST",
      body: JSON.stringify({ task }),
    });

    const data = await res.json();
    window.location.href = `/runs/${data.id}`;
  }

  return (
    <main className="p-6 max-w-3xl space-y-6">
      <h1 className="text-3xl font-bold">New Agent Task</h1>

      <Card>
        <CardHeader>
          <CardTitle>What should the agent do?</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Textarea
            rows={8}
            placeholder="Fix the failing tests and open a PR with the smallest safe change."
            value={task}
            onChange={(e) => setTask(e.target.value)}
          />

          <Button onClick={startRun} disabled={!task.trim()}>
            Start agent
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
```

### `/runs/[runId]`
Run review page.

```tsx
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function RunDetailPage() {
  return (
    <main className="p-6 grid gap-6 lg:grid-cols-[1fr_420px]">
      <section className="space-y-6">
        <div>
          <h1 className="text-3xl font-bold">Run #1024</h1>
          <Badge>PR opened</Badge>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Timeline</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p>✅ Repo cloned</p>
            <p>✅ Branch created: agent/fix-tests-1024</p>
            <p>✅ 4 files changed</p>
            <p>✅ Tests passed</p>
            <p>✅ Pull request opened</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Changed files</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm font-mono">
            <p>src/auth/session.ts</p>
            <p>src/auth/session.test.ts</p>
            <p>package.json</p>
          </CardContent>
        </Card>

        <div className="flex gap-2">
          <Button>Approve</Button>
          <Button variant="outline">Request changes</Button>
          <Button variant="destructive">Stop run</Button>
        </div>
      </section>

      <aside>
        <Card className="h-[calc(100vh-3rem)]">
          <CardHeader>
            <CardTitle>Agent Chat</CardTitle>
          </CardHeader>
          <CardContent>
            {/* assistant-ui Thread would go here */}
            <p className="text-sm text-muted-foreground">
              Ask follow-up questions or tell the agent to revise the PR.
            </p>
          </CardContent>
        </Card>
      </aside>
    </main>
  );
}
```

## GitHub App note

For PRs, repo contents, checks, and installation-scoped repo access, use a **GitHub App**. GitHub’s docs specifically cover installation APIs and installation access tokens, and GitHub check runs require GitHub App authentication. ([GitHub Docs](https://docs.github.com/en/rest/apps/installations?utm_source=chatgpt.com))

## MVP implementation order

Build in this order:

1. Static UI with mock data  
2. GitHub login + GitHub App install  
3. Repo list from installation  
4. Save repo agent settings  
5. Create agent run  
6. Show run timeline/logs  
7. Open PR from agent branch  
8. Add assistant-ui chat panel for follow-up commands  

The first shippable version should let agents **open PRs only**, not merge them.

---

**Sources:**

- [Next.js - shadcn/ui](https://ui.shadcn.com/docs/installation/next?utm_source=chatgpt.com)
- [REST API endpoints for GitHub App installations - GitHub Docs](https://docs.github.com/en/rest/apps/installations?utm_source=chatgpt.com)

## Prompt:
5/30/2026, 8:40:09 AM

So this is going to be a coding agent like Claude Code or Codex or OpenCode. The UI should most certainly resemble whatever coding agents normally have.

## Response:
5/30/2026, 8:40:12 AM

That changes the shape: it should feel less like a generic SaaS dashboard and more like a hosted coding workspace with a run console, file diffs, terminal-style logs, and chat/task control. I’ll anchor the MVP around the patterns users already expect from Claude Code/Codex-style tools.

Exactly. Then the MVP should be a **coding-agent cockpit**, not a normal SaaS dashboard.

Current coding-agent patterns are:

- **Codex-style:** task list → isolated cloud sandbox → logs/diffs/tests → PR proposal. Codex is described as running tasks in separate cloud sandboxes and proposing PRs. ([OpenAI](https://openai.com/index/introducing-codex/?utm_source=chatgpt.com))
- **Claude Code-style:** GitHub issue/PR invocation, `@claude` comments, PR creation, code review, repo-standard-aware automation. ([Claude Code](https://code.claude.com/docs/en/github-actions?utm_source=chatgpt.com))
- **OpenCode-style:** terminal/TUI-first interaction with real-time agent work. ([GitHub](https://github.com/opencode-ai/opencode?utm_source=chatgpt.com))

So your core UI should be this:

```txt
┌─────────────────────────────────────────────────────────────┐
│ Repo / Branch / Agent / Status                              │
├───────────────┬───────────────────────────────┬─────────────┤
│ Sessions      │ Agent Workspace               │ Context     │
│               │                               │             │
│ - Fix tests   │ Chat / task thread            │ Files       │
│ - Add auth    │ Terminal logs                 │ PR status   │
│ - Refactor    │ Tool calls                    │ Tests       │
│               │ Diffs                         │ Settings    │
└───────────────┴───────────────────────────────┴─────────────┘
```

## Bare minimum pages, coding-agent version

### 1. **Connect GitHub**

Still needed, but make it quick.

Contains:
- Sign in with GitHub
- Install GitHub App
- Choose repos
- Permission explanation
- “Go to workspace”

Do not make this feel like onboarding hell.

---

### 2. **Agent Workspace**

This is the main product.

This replaces a boring “repo dashboard.”

Contains:

Left sidebar:
- connected repos
- active sessions
- recent runs
- open agent PRs

Center panel:
- chat/task thread
- streaming agent messages
- terminal-style logs
- tool calls:
  - `read_file`
  - `edit_file`
  - `run_tests`
  - `git_diff`
  - `open_pr`
- error messages
- resumable run status

Right panel:
- selected repo
- current branch
- changed files
- test status
- PR status
- safety mode
- buttons:
  - Stop
  - Approve command
  - Open PR
  - Request changes
  - Rerun tests

This is the most important page.

---

### 3. **Diff / PR Review**

Could be a tab inside Workspace, but I’d make it a focused view.

Contains:
- file tree of changed files
- split diff viewer
- commit summary
- test output
- agent explanation
- PR title/body preview
- actions:
  - approve PR creation
  - edit PR body
  - request revision
  - discard run

This is where users decide whether they trust the agent.

---

### 4. **Repo Agent Rules**

Settings, but make it agent-native.

Contains:
- allowed files/folders
- blocked files/folders
- test/lint/build commands
- package manager
- branch naming
- PR mode:
  - draft PR only
  - ready PR
  - never auto-open PR
- command approval:
  - safe commands auto-run
  - dangerous commands require approval
- environment variables/secrets status
- `AGENTS.md` / repo instructions editor

This page matters because coding agents need guardrails.

---

### 5. **Runs / Sessions History**

Contains:
- all previous agent sessions
- repo
- task
- status
- PR link
- files changed
- tests passed/failed
- cost/tokens/runtime
- reopen session

This gives users confidence and auditability.

## The actual MVP UI route structure

```txt
/
  Connect GitHub

/workspace
  Main coding agent cockpit

/workspace/:sessionId
  Active or previous coding session

/workspace/:sessionId/diff
  Focused diff + PR review

/repos/:owner/:repo/rules
  Repo-specific agent rules

/runs
  Session history
```

## Main workspace layout

```tsx
<AppShell>
  <SessionSidebar />

  <main className="grid grid-cols-[1fr_360px]">
    <AgentThread />
    <RunInspector />
  </main>
</AppShell>
```

The center should feel like:

```txt
User:
Fix the failing auth tests and open a draft PR.

Agent:
I'll inspect the repo and run the test suite.

Tool: list_files
Tool: read_file src/auth/session.ts
Tool: run_command pnpm test auth

Agent:
I found the failure. The mock session expiry is using seconds while the implementation expects milliseconds.

Tool: edit_file src/auth/session.test.ts
Tool: run_command pnpm test auth

Result:
✅ 12 tests passed

Agent:
Draft PR is ready.
```

## Strong recommendation

Build **one great page first**:

> `/workspace/:sessionId`

Everything else can be secondary.

The page should have:

- Chat/task input
- streaming agent log
- terminal output
- file changes
- diff preview
- PR button
- stop button
- command approval modal

That is the heart of a Claude Code / Codex / OpenCode-style web product.

---

**Sources:**

- [Introducing Codex - OpenAI](https://openai.com/index/introducing-codex/?utm_source=chatgpt.com)
- [Claude Code GitHub Actions](https://code.claude.com/docs/en/github-actions?utm_source=chatgpt.com)
- [GitHub - opencode-ai/opencode: A powerful AI coding agent. Built for ...](https://github.com/opencode-ai/opencode?utm_source=chatgpt.com)

## Prompt:
5/30/2026, 8:42:58 AM

And how would I simulate token streaming skills, subagents, commands, all that kind of stuff? Assistant UI is great. They also have a sister library called tool UI. It allows you to make more complex renderings.

## Response:
5/30/2026, 8:43:00 AM

I’ll treat this as a product/architecture question: how to fake a convincing coding-agent runtime in the UI before the real agent backend is complete, while keeping the event model compatible with the real thing later.

Yes - simulate it with an **agent event stream**, not fake chat messages.

Think of the UI as rendering events like this:

```ts
type AgentEvent =
  | { type: "token"; text: string }
  | { type: "tool:start"; tool: string; callId: string; args: unknown }
  | { type: "tool:delta"; callId: string; patch: unknown }
  | { type: "tool:result"; callId: string; result: unknown }
  | { type: "subagent:start"; name: string; goal: string }
  | { type: "subagent:done"; name: string; summary: string }
  | { type: "command:start"; command: string; cwd?: string }
  | { type: "command:output"; stream: "stdout" | "stderr"; text: string }
  | { type: "command:done"; exitCode: number }
  | { type: "diff"; file: string; patch: string }
  | { type: "approval:required"; id: string; reason: string }
  | { type: "run:done"; prUrl?: string };
```

Assistant UI handles the **chat/thread runtime and streaming UX**, and its docs describe real-time tool visualization and streaming tool interactions. Tool UI is the right layer for turning structured tool outputs into richer React renderings instead of dumping JSON/text. ([assistant-ui](https://www.assistant-ui.com/docs/guides/tools?utm_source=chatgpt.com))

## The simulation architecture

```txt
Frontend
  Assistant UI Thread
  Tool UI renderers
  Agent workspace panels
        ↑
        | Server-Sent Events / fetch stream
        ↓
Mock Agent Runtime
  event generator
  fake subagents
  fake commands
  fake diffs
  fake PR creation
```

## Start with one API route

`POST /api/agent-runs`

It should return a streaming response.

```ts
// app/api/agent-runs/route.ts

const encoder = new TextEncoder();

function sse(data: unknown) {
  return encoder.encode(`data: ${JSON.stringify(data)}\n\n`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function POST(req: Request) {
  const { task } = await req.json();

  const stream = new ReadableStream({
    async start(controller) {
      controller.enqueue(sse({ type: "token", text: "I'll inspect the repo first.\n" }));
      await sleep(500);

      controller.enqueue(sse({
        type: "tool:start",
        tool: "list_files",
        callId: "tool_1",
        args: { path: "src/auth" },
      }));
      await sleep(700);

      controller.enqueue(sse({
        type: "tool:result",
        callId: "tool_1",
        result: {
          files: ["src/auth/session.ts", "src/auth/session.test.ts"],
        },
      }));

      controller.enqueue(sse({
        type: "subagent:start",
        name: "Test Investigator",
        goal: "Find why auth tests are failing",
      }));
      await sleep(800);

      controller.enqueue(sse({
        type: "command:start",
        command: "pnpm test src/auth/session.test.ts",
        cwd: "/repo",
      }));

      for (const line of [
        "Running auth tests...\n",
        "FAIL src/auth/session.test.ts\n",
        "Expected expiry in milliseconds, received seconds.\n",
      ]) {
        await sleep(400);
        controller.enqueue(sse({
          type: "command:output",
          stream: "stdout",
          text: line,
        }));
      }

      controller.enqueue(sse({ type: "command:done", exitCode: 1 }));

      await sleep(500);
      controller.enqueue(sse({
        type: "diff",
        file: "src/auth/session.test.ts",
        patch: `- expect(expiry).toBe(3600)\n+ expect(expiry).toBe(3600 * 1000)`,
      }));

      controller.enqueue(sse({
        type: "command:start",
        command: "pnpm test src/auth/session.test.ts",
      }));

      await sleep(600);
      controller.enqueue(sse({
        type: "command:output",
        stream: "stdout",
        text: "PASS src/auth/session.test.ts\n12 tests passed\n",
      }));

      controller.enqueue(sse({ type: "command:done", exitCode: 0 }));

      controller.enqueue(sse({
        type: "approval:required",
        id: "approve_pr_1",
        reason: "Agent wants to open a draft PR with 1 changed file.",
      }));

      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
```

## Frontend event consumer

```ts
async function startMockRun(task: string, onEvent: (event: AgentEvent) => void) {
  const res = await fetch("/api/agent-runs", {
    method: "POST",
    body: JSON.stringify({ task }),
  });

  const reader = res.body!.getReader();
  const decoder = new TextDecoder();

  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });

    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() ?? "";

    for (const chunk of chunks) {
      const line = chunk.replace(/^data: /, "");
      if (!line.trim()) continue;
      onEvent(JSON.parse(line));
    }
  }
}
```

## How to render it

Use **Assistant UI** for:
- user prompt
- assistant streaming text
- message thread
- follow-up input
- branching/retry UX

Use **Tool UI** for rich blocks:
- command execution card
- file diff card
- test result card
- subagent activity card
- approval card
- PR preview card

Tool UI’s purpose is exactly this kind of schema-to-component rendering for AI tool outputs. ([DeepWiki](https://deepwiki.com/assistant-ui/tool-ui?utm_source=chatgpt.com))

## The fake tools you should simulate first

```ts
const mockTools = [
  "list_files",
  "read_file",
  "search_code",
  "edit_file",
  "run_command",
  "git_diff",
  "create_branch",
  "commit_changes",
  "open_pull_request",
  "request_human_approval",
];
```

## Fake subagents

Subagents are mostly a UI grouping concept at first.

```ts
const subagents = [
  {
    name: "Planner",
    goal: "Break the user request into steps",
  },
  {
    name: "Code Searcher",
    goal: "Find relevant files and symbols",
  },
  {
    name: "Implementer",
    goal: "Apply code changes",
  },
  {
    name: "Tester",
    goal: "Run tests and diagnose failures",
  },
  {
    name: "Reviewer",
    goal: "Summarize risks and prepare PR",
  },
];
```

Render them like collapsible cards:

```txt
Planner
  ✅ Made implementation plan

Code Searcher
  ✅ Found src/auth/session.ts

Tester
  ⚠️ Test failed
  ✅ Test passed after fix
```

## For maximum realism

Do not stream only text. Stream **interleaved events**:

```txt
assistant token
tool start
tool result
assistant token
subagent start
command output
diff
command output
approval required
```

That gives the UI the Claude Code / Codex / OpenCode feeling.

## MVP simulation goal

Before you build real agents, make the UI believe this is real:

```txt
User asks task
→ agent streams plan
→ tools appear
→ terminal logs stream
→ subagents activate
→ diffs appear
→ tests pass/fail
→ approval card appears
→ fake PR link appears
```

Once that feels good, replace the mock event generator with your real agent runtime.

---

**Sources:**

- [Tool Calling — assistant-ui (React Chat UI for AI)](https://www.assistant-ui.com/docs/guides/tools?utm_source=chatgpt.com)
- [assistant-ui/tool-ui | DeepWiki](https://deepwiki.com/assistant-ui/tool-ui?utm_source=chatgpt.com)

## Prompt:
5/30/2026, 8:50:05 AM

There should be a single chat page that I can use to get quick access to pretty much anything I want. I'm just going to start with this one page.

## Response:
5/30/2026, 8:50:06 AM

Yes — start with **one page: `/chat`**.

Make it a **command-center chat workspace**:

```txt
┌──────────────────────────────────────────────────────────────┐
│ Repo selector · Branch · Agent mode · Run status             │
├───────────────────────┬──────────────────────────────────────┤
│ Chat / Agent Thread   │ Context Drawer                       │
│                       │                                      │
│ User prompts          │ Current repo                         │
│ Assistant streaming   │ Changed files                        │
│ Tool cards            │ Terminal output                      │
│ Subagent cards        │ Diffs                                │
│ Approval cards        │ PR preview                           │
│                       │ Settings                             │
├───────────────────────┴──────────────────────────────────────┤
│ Composer: “Fix tests”, “Open PR”, “Show diff”, “Change repo” │
└──────────────────────────────────────────────────────────────┘
```

## One-page MVP sections

### 1. Top bar

Contains:

```txt
GitHub account | Repo selector | Branch | Agent mode | Status
```

Example:

```txt
kevin · autoworkz/resume-builder · main · PR mode · idle
```

### 2. Chat thread

This is the main interface.

Users can type:

```txt
Connect my GitHub
Show my repos
Use autoworkz/resume-builder
Fix the failing tests
Show me the diff
Open a draft PR
Change agent rules
```

### 3. Tool cards inside chat

Render rich cards for:

```txt
GitHub connection
Repo picker
File search
Command execution
Test result
Diff preview
PR preview
Approval required
Settings editor
Subagent activity
```

### 4. Right context drawer

Shows whatever matters now:

```txt
Current repo
Active run
Changed files
Terminal logs
Diff summary
PR status
Agent rules
```

On mobile, make it a slide-over drawer.

### 5. Composer command shortcuts

Under the input:

```txt
Fix tests
Explain repo
Find TODOs
Create PR
Show diff
Run tests
Edit rules
```

## Mental model

The whole app is one conversation, but tool cards make it feel like an IDE.

```mermaid
flowchart TD
  A[User types in chat] --> B{Intent}
  B --> C[Connect GitHub]
  B --> D[Select repo]
  B --> E[Configure rules]
  B --> F[Start agent run]
  F --> G[Stream tokens]
  F --> H[Render tool cards]
  F --> I[Show terminal output]
  F --> J[Show diffs]
  J --> K[Approve PR]
```

## Minimal route structure

```txt
/chat
/api/chat
/api/agent-events
/api/github/login
/api/github/callback
/api/github/installations
```

You do **not** need separate pages yet.

Everything can be a chat tool:

```ts
type ChatTool =
  | "connect_github"
  | "select_repo"
  | "update_agent_rules"
  | "start_agent_run"
  | "run_command"
  | "show_diff"
  | "open_pr"
  | "request_approval";
```

## Best MVP rule

Do not build dashboards yet.

Build one amazing chat page where the user can say:

> “Use my resume-builder repo, fix the failing tests, and open a draft PR.”

And the page responds with:

```txt
Repo selected ✅
Agent run started ✅
Tests failed ⚠️
Patch created ✅
Tests passed ✅
Draft PR ready for approval ✅
```

That is the product.

## Prompt:
5/30/2026, 8:53:35 AM

The starter page should be almost like a cursor, with their little chat online. I also have a Google bar where I can drop down and pick a repo to start something new. I can see my history. I'll start with the chat page first, then work my way to that fake page. The fake page will route to the real page using fake memes. They're basically just for mocking, so this entire interface is going to work for mocking at the very beginning.

Once I have that, I'm going to flesh out both pages as much as I possibly can and figure out whatever interfaces I can get. I think I might try to do something like that for state manipulation, but it's like adding a bus seat iteratively to get it figured out. What do you think? How should I aerate this so I'm always having something fully complete and demoable at each step? Also, when I mock, I mock the flow of things, and I can always swap it out for the real thing. That is probably really useful.

## Response:
5/30/2026, 8:53:37 AM

Yes — your instinct is right: **mock the flow, not the backend**.

Build it in **demoable slices**, where each slice feels complete even if it is fake.

## The right approach

Think in layers:

```txt
1. Fake UI
2. Fake state
3. Fake event stream
4. Fake tools
5. Real GitHub auth
6. Real repo metadata
7. Real agent runtime
8. Real PR creation
```

Never jump straight to the real agent. Make the interface feel alive first.

## Demoable milestones

### Milestone 1: Static Cursor-like chat page

Goal: it looks real.

Include:
- top repo/search dropdown
- chat thread
- right-side context panel
- history sidebar
- composer
- command chips

Demo phrase:

> “This is the agent workspace shell.”

No backend.

---

### Milestone 2: Mock conversation flows

Goal: user can click/type and the UI responds.

Fake commands:

```txt
/connect-github
/select-repo
/fix-tests
/show-diff
/open-pr
```

Use hardcoded mock data.

Demo phrase:

> “The full user journey is clickable.”

---

### Milestone 3: Fake streaming agent

Goal: it feels like Claude Code/Codex.

Simulate:
- token streaming
- tool calls
- terminal output
- subagents
- test results
- diff cards
- approval cards

This is probably your most important early milestone.

---

### Milestone 4: Mock state machine

Goal: every run has a lifecycle.

```ts
type RunStatus =
  | "idle"
  | "planning"
  | "searching"
  | "editing"
  | "testing"
  | "awaiting_approval"
  | "pr_ready"
  | "failed";
```

Now your UI is no longer random. It has structure.

---

### Milestone 5: Fake page routes to real page

Goal: landing/demo page drives people into `/chat`.

Routes:

```txt
/              fake marketing/start page
/chat          real working mock interface
/chat/:runId   optional persisted mock run
```

The fake page can have cards like:

```txt
Fix failing tests
Review this PR
Add auth flow
Refactor dashboard
Explain this repo
```

Clicking one starts a fake session in the real chat page.

---

### Milestone 6: Swap fake repo data for real GitHub data

Goal: only one real integration.

Replace:

```ts
mockRepos
```

with:

```ts
githubRepos
```

Everything else stays fake.

This is the key: **do not replace the whole app at once**.

---

### Milestone 7: Real agent event stream

Goal: replace the mock event generator.

Your UI should not care whether events are fake or real.

```ts
interface AgentRuntime {
  startRun(input: StartRunInput): AsyncIterable<AgentEvent>;
}
```

Then you can have:

```ts
mockAgentRuntime
realAgentRuntime
```

Same UI. Different backend.

## The architecture I’d use

```txt
/chat
  ChatShell
    TopCommandBar
    HistorySidebar
    AgentThread
    ContextPanel
    Composer

/lib/agent-events.ts
/lib/mock-agent-runtime.ts
/lib/real-agent-runtime.ts later
/lib/run-state-machine.ts
/lib/mock-scenarios.ts
```

## Mock scenarios are your superpower

Create fake scenarios like:

```ts
const scenarios = {
  fixTests: [...events],
  addFeature: [...events],
  openPr: [...events],
  failingBuild: [...events],
  needsApproval: [...events],
  permissionDenied: [...events],
};
```

Then your demo can show multiple believable paths.

## State should be boring

Use something like Zustand at first:

```ts
type AgentStore = {
  selectedRepo: Repo | null;
  runs: AgentRun[];
  activeRunId: string | null;
  events: AgentEvent[];
  startMockRun: (scenario: string) => void;
};
```

Do not over-architect early. A clean event model matters more than perfect state management.

## Best build order

1. `/chat` visual shell
2. fake repo dropdown
3. chat input + command chips
4. mock history sidebar
5. fake streaming events
6. tool cards
7. diff card
8. terminal card
9. approval card
10. fake start page that launches scenarios
11. real GitHub repo list
12. real agent runtime

## Guiding principle

Every step should answer:

> “Can I show this to someone and have them understand the product?”

Your first complete demo should be:

```txt
Open app
Pick fake repo
Type “fix tests”
Agent streams work
Subagents appear
Terminal runs
Diff appears
Tests pass
PR approval card appears
```

That is enough to sell the idea before the backend is real.

## Prompt:
5/30/2026, 9:04:35 AM

I think I will start with the advice you had about picking the chat page (the one with the floating agent), then fleshing it out with fake information as much as I possibly can, and animating it with information that I load in dynamically. Once I do that, I will figure out how to route from another page, which would be the central text bar with chat information.

I will start purely with the chat, with all the coding agent features that I would want to add to it, and then move on to the initialization page. Yeah, very simple.

## Response:
5/30/2026, 9:04:42 AM

Yes. That’s the cleanest path.

Start with:

```txt
/chat
```

Build it as the **real product surface**, even while the data is fake.

Your first complete version should have:

```txt
Floating agent chat
Repo dropdown
Run history
Streaming fake agent messages
Tool cards
Subagent cards
Terminal output
Diff preview
Approval / PR card
Right-side context panel
```

Then your build order is:

```txt
1. Chat shell
2. Fake repo selector
3. Fake history
4. Fake streaming run
5. Fake tools + commands
6. Fake diffs + PR preview
7. Dynamic mock scenarios
8. Initialization/start page
9. Route start-page prompts into /chat
10. Replace fake pieces with real integrations
```

The key move is this:

```ts
mockScenario → AgentEvent[] → UI
realAgent    → AgentEvent[] → same UI
```

So you are not “throwing away” the mock. You are building the final interface against a fake runtime first.

That is exactly how I’d do it.

## Prompt:
6/2/2026, 1:39:25 AM

Could you create an ASCII section for all the pages? And could you brainstorm possible actors who might be using an online coding agent?

## Response:
6/2/2026, 1:39:26 AM

Absolutely. Before building pages, I'd think about **actors**, because actors determine what cards, tools, workflows, and context panels eventually appear in the UI.

# Potential Actors

## 1. Solo Developer

The most obvious user.

Tasks:

```txt
Fix tests
Implement feature
Refactor code
Upgrade dependencies
Review PRs
Generate docs
```

Needs:

```txt
Repo selector
Diffs
Terminal output
PR creation
```

---

## 2. Startup Founder

Not necessarily technical.

Tasks:

```txt
Build landing page
Add Stripe
Fix deployment
Create API endpoint
```

Needs:

```txt
High-level explanations
Approve/reject changes
PR previews
Cost visibility
```

---

## 3. Engineering Manager

Not coding directly.

Tasks:

```txt
Check progress
Review changes
Assign work
Understand codebase
```

Needs:

```txt
Run history
Subagent summaries
PR dashboard
Code explanations
```

---

## 4. Open Source Maintainer

Tasks:

```txt
Review issues
Triage bugs
Create releases
Respond to contributors
```

Needs:

```txt
Issue integration
PR review
Release notes
```

---

## 5. Team Lead

Tasks:

```txt
Delegate coding tasks
Review architecture
Monitor changes
```

Needs:

```txt
Multiple agents
Agent assignments
Review queue
```

---

## 6. QA Engineer

Tasks:

```txt
Generate tests
Reproduce bugs
Analyze failures
```

Needs:

```txt
Terminal logs
Test output
Bug reports
```

---

## 7. DevOps Engineer

Tasks:

```txt
Fix CI
Update infrastructure
Analyze deployments
```

Needs:

```txt
Logs
Pipelines
Deployment history
```

---

## 8. Security Engineer

Tasks:

```txt
Scan vulnerabilities
Review secrets
Patch dependencies
```

Needs:

```txt
Security reports
Dependency trees
```

---

## 9. Product Manager

Tasks:

```txt
Ask questions about code
Track feature progress
Generate specs
```

Needs:

```txt
Natural language interface
Project context
Summaries
```

---

## 10. Agency / Consultant

Tasks:

```txt
Manage many repos
Work across clients
Track tasks
```

Needs:

```txt
Multi-repo support
Workspace switching
```

---

# Page Brainstorm

Even if you only build `/chat` first, it helps to know where the system could grow.

---

# Page 1: Initialization Page

```txt
┌────────────────────────────────────────────────────┐
│                                                     │
│        What would you like to build today?          │
│                                                     │
│  [ Fix failing tests ]                              │
│  [ Review a PR ]                                    │
│  [ Add a feature ]                                  │
│  [ Explain this repo ]                              │
│                                                     │
│                                                     │
│  ┌────────────────────────────────────────────┐     │
│  │ Ask the coding agent anything...           │     │
│  └────────────────────────────────────────────┘     │
│                                                     │
│          Recent Repositories                        │
│                                                     │
│  resume-builder                                    │
│  ai-jobs-board                                     │
│  openinvest                                        │
│                                                     │
└────────────────────────────────────────────────────┘
```

---

# Page 2: Chat Workspace (MVP)

```txt
┌──────────────────────────────────────────────────────────────────┐
│ Repo ▼  Branch ▼  Agent ▼  Status: Running                      │
├───────────────┬───────────────────────────────┬──────────────────┤
│ History       │ Agent Thread                  │ Context          │
│               │                               │                  │
│ Fix tests     │ User: Fix auth tests          │ Current Repo     │
│ Add Stripe    │                               │                  │
│ Refactor UI   │ Agent: I'll investigate.      │ Changed Files    │
│               │                               │                  │
│               │ [Tool: Search Code]           │ Test Status      │
│               │                               │                  │
│               │ [Tool: Run Tests]             │ Open PR          │
│               │                               │                  │
│               │ [Subagent: Tester]            │ Agent Rules      │
│               │                               │                  │
├───────────────┴───────────────────────────────┴──────────────────┤
│ Type a task...                                                   │
└──────────────────────────────────────────────────────────────────┘
```

---

# Page 3: Diff Review

```txt
┌─────────────────────────────────────────────────────────────┐
│ Draft PR: Fix auth session expiry                           │
├───────────────┬─────────────────────────────────────────────┤
│ Files         │ Diff Viewer                                 │
│               │                                             │
│ session.ts    │ - expiry = seconds                          │
│ tests.ts      │ + expiry = milliseconds                     │
│ auth.ts       │                                             │
│               │                                             │
├───────────────┴─────────────────────────────────────────────┤
│ Tests: PASS                                                 │
│                                                             │
│ [Approve] [Request Changes] [Discard]                       │
└─────────────────────────────────────────────────────────────┘
```

---

# Page 4: Agent Rules

```txt
┌────────────────────────────────────────────────────┐
│ Agent Rules                                        │
├────────────────────────────────────────────────────┤
│ Allowed Paths                                      │
│                                                    │
│ src/**                                             │
│ docs/**                                            │
│                                                    │
│ Blocked Paths                                      │
│                                                    │
│ .env*                                              │
│ infra/**                                           │
│                                                    │
│ Test Command                                       │
│                                                    │
│ pnpm test                                          │
│                                                    │
│ PR Mode                                            │
│ (x) Draft                                          │
│ ( ) Auto Open                                      │
│                                                    │
│ [Save]                                             │
└────────────────────────────────────────────────────┘
```

---

# Page 5: Run History

```txt
┌────────────────────────────────────────────────────┐
│ Previous Runs                                      │
├────────────────────────────────────────────────────┤
│ #1024  Fix tests               PASS      PR Open   │
│ #1023  Add Stripe endpoint     PASS      Merged    │
│ #1022  Refactor auth           FAIL      Closed    │
│ #1021  Explain repo            PASS      N/A       │
│                                                    │
│ Click any run to reopen the thread.               │
└────────────────────────────────────────────────────┘
```

---

# Future Page: Multi-Agent View

This is where things get interesting later.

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
│                                                           │
│ Goal: Add OAuth login support                              │
│                                                           │
└─────────────────────────────────────────────────────────────┘
```

For your current plan, I'd ignore everything except:

```txt
/ chat
```

and make that one page feel like:

```txt
Cursor
+
Claude Code
+
GitHub
+
Terminal
+
PR Review
```

all living in a single workspace. Everything else can emerge from that later.

## Prompt:
6/2/2026, 1:41:32 AM

Awesome. Could you create a prompt I can send to a design agent to design all those pages? It should be simple, somewhat specific, but not overly so, and then another system will handle it.

## Response:
6/2/2026, 1:41:33 AM

Here’s a clean prompt you can send directly to a design agent:

**standard: **

Design a modern web interface for an online background coding agent, similar in spirit to Cursor, Claude Code, Codex, and OpenCode.

The product lets a user connect GitHub, pick a repo, start coding-agent tasks, watch the agent work, review diffs, see terminal output, approve PRs, and manage agent rules. For the first version, everything can be mocked with fake data, fake streaming, fake repos, fake diffs, fake terminal logs, and fake PRs. The goal is to make the flow feel real and demoable before the backend is built.

Please design the following pages:

1. Chat Workspace / Main Agent Page

This is the most important page. It should feel like a coding-agent command center.

Include:
- Floating or central chat interface
- Repo dropdown / command bar at the top
- Branch selector
- Agent mode selector
- Run status indicator
- Chat thread with user messages and agent responses
- Rich tool cards inside the chat
- Subagent activity cards
- Terminal output cards
- Diff preview cards
- Test result cards
- Approval / PR preview cards
- Right-side context panel with repo info, changed files, test status, current run, and PR status
- Left-side history area for previous sessions

The UI should feel like a blend of Cursor chat, GitHub PR review, and an agent terminal.

2. Initialization / Start Page

A simple starter page where the user can begin a new coding task.

Include:
- Large central text bar: “What would you like the agent to do?”
- Repo picker dropdown
- Suggested task chips, such as:
  - Fix failing tests
  - Review a PR
  - Add a feature
  - Explain this repo
  - Refactor code
- Recent repos
- Recent agent sessions

This page should route into the main chat workspace.

3. Diff / PR Review Page

A focused page for reviewing agent changes.

Include:
- Draft PR title and summary
- Changed files list
- Split diff viewer
- Test results
- Agent explanation
- Buttons for Approve PR, Request Changes, Discard, and Rerun Tests

4. Agent Rules Page

A settings page for repo-specific agent behavior.

Include:
- Allowed paths
- Blocked paths
- Test command
- Lint command
- Build command
- PR mode: draft PR, ready PR, or manual only
- Command approval settings
- AGENTS.md / repo instruction editor

5. Run History Page

A history page showing previous agent runs.

Include:
- Task title
- Repo
- Status
- PR link/status
- Tests passed/failed
- Files changed
- Runtime/cost placeholder
- Ability to reopen a run

6. Future Multi-Agent View

A concept page showing multiple subagents working together.

Include:
- Planner
- Code Searcher
- Implementer
- Tester
- Reviewer
- Shared context
- Current task progress

Style direction:
- Dark-mode-first
- Developer-tool aesthetic
- Clean, sharp, modern
- Slightly futuristic but practical
- Use cards, panels, tabs, command bars, sidebars, and terminal-style blocks
- Avoid generic SaaS dashboard vibes
- Make it feel like a serious coding workspace

Important design goal:
The first thing we will actually build is the Chat Workspace page. Please make that page the strongest and most detailed design. The other pages can be lighter, but should still feel connected to the same product.

The whole experience should be mockable. Assume fake state, fake repos, fake streaming agent output, fake tool calls, fake terminal commands, fake diffs, and fake PRs. Design the screens so the fake version can later be swapped for real GitHub and real agent integrations.

## Prompt:
6/2/2026, 2:49:00 AM

Help me design the architecture for a background agent system that will work multi-tenant.

Tenants will have secrets a lot like how github has it. There will be environments, some will be org wide, and some will be specifically for teams, some will be only for a repo.

Eventually environments will have setup instructions. 

People will be able to provision agents on their own accord given an API key they get from my system. Once they have it, they can spawn new agents with their BYOK. They would only pay me based on agent coordination and spawning, but tokens will come from them.

https://backgroundagents.dev/
https://github.com/ColeMurray/background-agents

I'm using better-auth for auth and drizzle for DB, but those don't matter, only the architecture does right now.

## Response:
6/2/2026, 2:49:03 AM

> **Browsing GitHub and referenced sites for architecture insights**
>
> [Background Agents - Let Your Whole Team Ship Code](https://backgroundagents.dev/)
> [GitHub - ColeMurray/background-agents: An open-source background agents coding system · GitHub](https://github.com/ColeMurray/background-agents)
>
> **Considering architectural details for single and multi-tenant applications**
>
> I need to make sure to mention the difference between single-tenant and multi-tenant architecture, especially when discussing app installations. The user's interest in GitHub environments and secrets may require me to reference official documentation to provide accurate and up-to-date information about app installations and tokens. Could come from GitHub docs.
>
> **Searching architectural details on GitHub environments and secrets**
>
> [Secrets reference - GitHub Docs](https://docs.github.com/en/actions/reference/security/secrets)
> [Difference between Github's "Environment" and "Repository" secrets?](https://stackoverflow.com/questions/65957197/difference-between-githubs-environment-and-repository-secrets)
> [Permission System | actions/create-github-app-token | DeepWiki](https://deepwiki.com/actions/create-github-app-token/4.2-permission-system)
> [GitHub Actions: Secrets vs Environment Variables - env.dev](https://env.dev/guides/github-actions-secrets-env)
> [GitHub Actions Secrets and Variables: Understanding Repository ... - Medium](https://medium.com/%40morepravin1989/github-actions-secrets-and-variables-understanding-repository-and-environment-secrets-for-2b2eed404222)
> [A Comprehensive Guide to Creating and Using a Basic Github App for ...](https://blog.devops.dev/a-comprehensive-guide-to-creating-and-using-a-basic-github-app-for-token-management-via-0bfcfa39f5c1)
> [How to Use Secrets in GitHub Actions Workflows](https://oneuptime.com/blog/post/2025-12-20-github-actions-secrets/view)
> [github_actions_environment_secret | Resources | integrations/github ...](https://registry.terraform.io/providers/integrations/github/latest/docs/resources/actions_environment_secret)
> [Create an installation access token for an app - GitHub v3 REST API](https://github.apidog.io/api-3488868)
> [SecretBench: A Dataset of Software Secrets](https://arxiv.org/abs/2303.06729)
>
> **Drafting a multi-tenant agent system architecture**
>
> I need to create an architecture that avoids using Better Auth/Drizzle details and focuses on a multi-tenant agent system. A Mermaid diagram might be these user's preferred way to visualize things. I'll mention citations for GitHub’s secrets and single-tenant requirements while explaining tenancy, security, and BYOK.
>
> **Designing tenant-scoped keys and BYOK model integration**
>
> The system uses tenant-scoped API keys and supports tenants bringing their own LLM credentials. The key system involves billing for coordination, not tokens, and includes policy for sandbox runtime metering. For security, secrets should be encrypted with a tenant master key and handled in an isolated, ephemeral sandbox.
>
> Thought for 23s

I’ll ground this in the public background-agents project you linked, then propose a vendor-neutral architecture that keeps tenant isolation, BYOK, environments, secrets, and agent spawning cleanly separated.

Yes. The architecture should be **control-plane / data-plane**, with strict tenant boundaries.

The public `background-agents` project you linked is useful, but its current README explicitly says its security model is **single-tenant only** and would need **per-tenant GitHub App installations, access validation at session creation, and tenant isolation in the data model** for multi-tenant use. That is basically the exact fork in the road you are describing. ([GitHub](https://github.com/ColeMurray/background-agents))

# Core idea

Your system should not be “one big coding agent app.”

It should be:

```txt
Multi-tenant control plane
  manages tenants, users, repos, secrets, environments, API keys, runs

Ephemeral agent data plane
  runs isolated coding agents in disposable sandboxes

Tenant BYOK model layer
  tenants provide their own OpenAI/Anthropic/OpenRouter/etc. keys
```

The hosted `backgroundagents.dev` architecture describes a similar split: a **control plane** for session management, streaming, and GitHub integration, and a **data plane** for sandboxed coding-agent environments. ([Background Agents](https://backgroundagents.dev/))

---

# High-level architecture

```mermaid
flowchart TD
  User[User / API Client] --> API[Control Plane API]

  API --> Auth[Auth + Tenant Resolver]
  API --> Policy[RBAC / ABAC Policy Engine]
  API --> DB[(Primary DB)]
  API --> Secrets[Secrets Service]
  API --> Queue[Agent Run Queue]
  API --> Events[Event Stream / WebSocket / SSE]

  Queue --> Orchestrator[Agent Orchestrator]
  Orchestrator --> Sandbox[Ephemeral Agent Sandbox]

  Sandbox --> Git[GitHub / Git Provider]
  Sandbox --> Model[LLM Provider using Tenant BYOK]
  Sandbox --> Artifacts[Logs / Diffs / Patches / PR Metadata]

  Secrets --> Sandbox
  Sandbox --> Events
  Artifacts --> DB
```

Think of the **control plane** as the trusted brain.

Think of the **sandbox** as disposable compute that receives only the minimum repo access, secrets, environment variables, and model credentials needed for one run.

---

# Main system components

## 1. Tenant control plane

This owns:

```txt
Tenants
Organizations
Teams
Users
Roles
API keys
GitHub installations
Repositories
Agent runs
Secrets metadata
Environment definitions
Audit logs
Billing/metering
```

This should be your source of truth.

Do **not** let sandboxes decide tenant access. The sandbox should receive a signed, narrow run contract from the control plane.

---

## 2. GitHub integration layer

Use one GitHub App, but every tenant has its own installation.

```txt
GitHub App
  └── Installation per tenant/org/user
        └── selected repositories
```

For multi-tenant safety, never use one shared GitHub installation across tenants.

When an agent run starts:

```txt
1. Resolve tenant
2. Resolve repo
3. Verify tenant has installation access
4. Verify user/API key can access repo
5. Mint short-lived GitHub installation token
6. Pass token to sandbox only for that run
```

GitHub App installation tokens are the right model because they are generated for an app installation and scoped by the app’s permissions and installation access. ([GitHub Docs](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app?utm_source=chatgpt.com))

---

## 3. Secrets service

Your secrets model should feel like GitHub, but more general.

GitHub has organization, repository, and environment-level secret concepts; GitHub’s docs note that org/repo secrets and environment secrets are resolved at different points in workflow execution, which is a useful mental model for your own system. ([GitHub Docs](https://docs.github.com/en/actions/reference/security/secrets?utm_source=chatgpt.com))

You probably want:

```txt
Org secrets
Team secrets
Repo secrets
Environment secrets
Run-scoped secrets
```

Suggested precedence:

```txt
Run override
  > Environment secret
  > Repo secret
  > Team secret
  > Org secret
```

But be careful: sometimes inheritance should be explicit, not automatic.

A safer model:

```txt
Secret scope:
  org
  team
  repo
  environment

Secret exposure policy:
  inherited: true/false
  allowed_repos: [...]
  allowed_teams: [...]
  allowed_environments: [...]
  allowed_agent_modes: [...]
```

Example:

```txt
OPENAI_API_KEY
  scope: org
  allowed_environments: ["dev", "staging"]
  blocked_environments: ["production"]
```

```txt
PROD_DATABASE_URL
  scope: environment
  environment: production
  requires_approval: true
```

---

# Environment model

An environment is more than secrets.

It should be a reusable execution profile.

```txt
Environment
  name: "staging"
  scope: org | team | repo
  secrets
  variables
  setup instructions
  install commands
  test commands
  allowed tools
  network policy
  approval policy
  resource limits
```

Eventually, environment setup instructions can become the agent bootstrap recipe:

```txt
1. Clone repo
2. Install dependencies
3. Inject env vars
4. Run setup commands
5. Start services
6. Run health check
7. Begin coding task
```

Example:

```ts
type AgentEnvironment = {
  id: string;
  tenantId: string;
  scope: "org" | "team" | "repo";
  name: "dev" | "staging" | "production" | string;

  variables: Record<string, string>;
  secretRefs: string[];

  setup: {
    packageManager?: "pnpm" | "npm" | "yarn" | "uv" | "poetry" | "pip";
    installCommands: string[];
    setupCommands: string[];
    testCommands: string[];
    lintCommands: string[];
    buildCommands: string[];
  };

  policy: {
    network: "none" | "allowlist" | "open";
    allowedDomains?: string[];
    requireApprovalForCommands: boolean;
    requireApprovalForSecrets: boolean;
    allowPullRequestCreation: boolean;
    allowPush: boolean;
  };
};
```

---

# API key model

There are two very different keys:

```txt
Your platform API key
Tenant's BYOK model provider key
```

Do not blur them.

## Platform API key

This lets customers spawn and manage agents.

```txt
ak_live_xxx
```

Scopes:

```txt
agents:runs:create
agents:runs:read
agents:runs:cancel
repos:read
secrets:read-metadata
environments:read
```

Optional restrictions:

```txt
allowed_repos
allowed_environments
allowed_agent_modes
ip_allowlist
rate_limit
expires_at
created_by
```

## BYOK provider key

This is the customer’s OpenAI/Anthropic/OpenRouter/etc. key.

It should be stored as a secret and injected only when needed.

```txt
ANTHROPIC_API_KEY
OPENAI_API_KEY
OPENROUTER_API_KEY
```

The customer pays the model provider directly. You meter:

```txt
agent run creation
sandbox runtime
concurrency
event streaming
coordination overhead
storage/artifacts
premium integrations
```

---

# Agent run flow

```mermaid
sequenceDiagram
  participant C as Client / User
  participant API as Control Plane API
  participant P as Policy Engine
  participant S as Secrets Service
  participant Q as Run Queue
  participant W as Agent Orchestrator
  participant X as Sandbox
  participant G as GitHub
  participant L as LLM Provider

  C->>API: POST /agent-runs
  API->>P: Verify tenant, repo, env, API key scopes
  P-->>API: Allowed
  API->>S: Resolve secret refs, not plaintext yet
  API->>Q: Enqueue run
  Q->>W: Start run
  W->>S: Fetch plaintext secrets just-in-time
  W->>G: Mint short-lived repo token
  W->>X: Start isolated sandbox with run contract
  X->>G: Clone repo / create branch
  X->>L: Call model using tenant BYOK
  X->>API: Stream events/logs/diffs
  X->>G: Open PR if allowed
  X->>API: Final run result
```

---

# The “run contract”

This is important.

Every sandbox should receive a signed contract like:

```ts
type AgentRunContract = {
  runId: string;
  tenantId: string;
  repoId: string;
  githubInstallationId: string;

  task: string;

  environmentId: string;
  allowedSecretRefs: string[];

  git: {
    cloneUrl: string;
    baseBranch: string;
    workingBranch: string;
    canPush: boolean;
    canOpenPr: boolean;
  };

  policy: {
    allowedPaths: string[];
    blockedPaths: string[];
    allowedCommands: string[];
    blockedCommands: string[];
    networkPolicy: "none" | "allowlist" | "open";
    maxRuntimeSeconds: number;
    maxCostCents?: number;
    requireApprovalFor: string[];
  };

  model: {
    provider: "openai" | "anthropic" | "openrouter" | "local";
    model: string;
    byokSecretRef: string;
  };
};
```

The sandbox should not be asking, “What tenant am I?” or “What repos can I access?”

The control plane already decided.

---

# Minimal data model

Ignore ORM details for now. Conceptually:

```txt
tenants
users
tenant_memberships
teams
team_memberships

api_keys
api_key_scopes

github_installations
repositories
repository_permissions

environments
environment_bindings
environment_variables
environment_secret_bindings

secrets
secret_versions
secret_access_policies

agent_runs
agent_run_events
agent_run_artifacts
agent_run_approvals
agent_run_costs

pull_requests
audit_logs
```

## Important tables

### `secrets`

```txt
id
tenant_id
name
scope_type       org | team | repo | environment
scope_id
encrypted_value
kms_key_id
created_by
created_at
updated_at
deleted_at
```

### `secret_versions`

```txt
id
secret_id
version
encrypted_value
created_by
created_at
revoked_at
```

### `environments`

```txt
id
tenant_id
name
scope_type       org | team | repo
scope_id
setup_instructions
created_at
updated_at
```

### `agent_runs`

```txt
id
tenant_id
repo_id
environment_id
created_by_user_id nullable
created_by_api_key_id nullable
task
status
agent_mode
base_branch
working_branch
pull_request_url nullable
started_at
completed_at
```

### `agent_run_events`

```txt
id
tenant_id
run_id
sequence
event_type
payload_json
created_at
```

Use append-only events. They become your UI stream, audit log, replay system, and debugging source.

---

# Secret resolution

This should be deterministic.

```txt
Input:
  tenant_id
  repo_id
  environment_id
  actor_id or api_key_id

Steps:
  1. Load environment
  2. Load explicit secret bindings
  3. Load inherited secrets if allowed
  4. Apply precedence rules
  5. Check policy
  6. Return secret refs
  7. Decrypt plaintext only at sandbox startup
```

Do not hand plaintext secrets to the web app.

Do not store plaintext secrets in run events.

Do not stream secrets back to users.

Add redaction at the log/event layer.

---

# Multi-tenancy boundaries

Use multiple layers, not just `tenant_id`.

```txt
Database isolation:
  every row has tenant_id

Application isolation:
  every query is tenant-scoped

Secret isolation:
  tenant-specific encryption context

Sandbox isolation:
  one tenant/run per sandbox

GitHub isolation:
  per-tenant GitHub App installation

Event isolation:
  run streams require tenant + run access

Billing isolation:
  every run attributed to tenant
```

For a first version, row-level tenant isolation is fine if implemented carefully. Later, high-value enterprise customers may want database-per-tenant or region-specific isolation.

---

# Agent spawning API

Minimum API:

```http
POST /v1/agent-runs
Authorization: Bearer ak_live_xxx
Content-Type: application/json
```

```json
{
  "repo": "acme/web-app",
  "environment": "staging",
  "baseBranch": "main",
  "task": "Fix the failing checkout tests and open a draft PR.",
  "agentMode": "draft_pr",
  "model": {
    "provider": "anthropic",
    "model": "claude-sonnet-4",
    "byokSecretName": "ANTHROPIC_API_KEY"
  }
}
```

Response:

```json
{
  "runId": "run_123",
  "status": "queued",
  "streamUrl": "/v1/agent-runs/run_123/events"
}
```

Stream:

```http
GET /v1/agent-runs/run_123/events
Authorization: Bearer ak_live_xxx
```

Events:

```ts
type AgentEvent =
  | { type: "run.queued"; runId: string }
  | { type: "run.started"; sandboxId: string }
  | { type: "agent.message.delta"; text: string }
  | { type: "tool.started"; name: string; callId: string; args: unknown }
  | { type: "tool.output"; callId: string; output: unknown }
  | { type: "command.output"; stream: "stdout" | "stderr"; text: string }
  | { type: "diff.created"; files: string[] }
  | { type: "approval.required"; approvalId: string; reason: string }
  | { type: "pr.opened"; url: string }
  | { type: "run.completed"; result: "success" | "failed" | "cancelled" };
```

---

# Approval model

Do not let the first version freely mutate customer repos.

Use approval gates:

```txt
Read repo: allowed
Create branch: allowed
Edit files in sandbox: allowed
Run safe commands: allowed
Push branch: maybe allowed
Open draft PR: maybe allowed
Open ready PR: approval required
Access production secrets: approval required
Run destructive command: approval required
Merge PR: do not support initially
```

Approvals should be first-class:

```txt
agent_run_approvals
  id
  tenant_id
  run_id
  requested_action
  requested_payload
  status
  approved_by
  approved_at
```

---

# BYOK architecture options

## Option A: sandbox calls model provider directly

```txt
Sandbox receives tenant BYOK secret
Sandbox calls OpenAI/Anthropic directly
```

Pros:
- Simple
- Customer pays provider directly
- Less pressure on your model proxy

Cons:
- Harder to meter tokens exactly
- Harder to enforce model policy
- More secret exposure surface inside sandbox

## Option B: your model proxy calls provider

```txt
Sandbox calls your /model-proxy
Proxy injects BYOK and forwards request
```

Pros:
- Central policy
- Better logging/usage metering
- Easier provider abstraction
- Easier rate limiting

Cons:
- You handle sensitive model traffic
- More infrastructure
- More liability

## My recommendation

Start with **Option B internally**, even for BYOK.

```txt
Sandbox -> Model Proxy -> Provider
```

But make it very clear:

```txt
The tenant's provider key is used.
The tenant pays provider token costs.
Your platform meters orchestration/runtime separately.
```

This lets you enforce:

```txt
max tokens
allowed models
redaction
prompt logging policy
abuse detection
tenant rate limits
```

---

# Billing model

Since customers bring their own model keys, bill for things you control:

```txt
Agent run started
Sandbox runtime minutes
Concurrent agents
Storage/artifacts retained
Premium integrations
Websocket/event stream usage
Scheduled/background runs
Team/collaboration seats
```

Example billable units:

```txt
coordination_seconds
sandbox_cpu_seconds
sandbox_memory_gb_seconds
git_operations
artifact_storage_mb_days
active_concurrent_agents
```

Do not bill on model tokens unless you proxy and can measure them accurately. Even then, position it as usage visibility, not token resale.

---

# MVP cut

The bare minimum multi-tenant architecture:

```txt
1. Tenants
2. Tenant users
3. Tenant API keys
4. GitHub App installations per tenant
5. Repositories linked to installations
6. Environments
7. Secrets with scopes
8. Agent runs
9. Ephemeral sandboxes
10. Event stream
11. Audit logs
```

Do **not** start with:

```txt
team-level inheritance
complex secret approvals
production environments
multi-region isolation
bring-your-own-cloud
auto-merge
marketplace integrations
```

Start with:

```txt
Tenant
  └── Repos
        └── Environments
              └── Secrets
                    └── Agent Runs
```

Then add teams later.

---

# The most important design decision

Make this interface stable:

```ts
interface AgentRuntime {
  startRun(contract: AgentRunContract): Promise<AgentRunHandle>;
  cancelRun(runId: string): Promise<void>;
  streamEvents(runId: string): AsyncIterable<AgentEvent>;
}
```

Then you can swap:

```txt
Mock runtime
Local Docker runtime
Modal runtime
Kubernetes runtime
Firecracker runtime
Customer BYOC runtime
```

without changing your product model.

---

# My recommended v1 architecture

```txt
Control Plane
  Next.js / API server
  Better Auth
  Drizzle
  Postgres
  Redis queue
  Object storage for artifacts
  KMS-backed secret encryption

Agent Runtime
  Ephemeral sandbox per run
  One repo checkout per run
  One working branch per run
  No cross-tenant reuse
  Stream events back to control plane

GitHub
  One GitHub App
  Per-tenant installations
  Short-lived installation tokens
  User OAuth only for user identity/attribution if needed

Secrets
  Encrypted at rest
  Scoped to org/team/repo/environment
  Resolved by control plane
  Injected just-in-time
  Redacted from logs

Model
  BYOK stored as tenant secret
  Model proxy recommended
  Customer pays provider directly
  You bill orchestration/runtime
```

The short version: **build a multi-tenant control plane that schedules disposable, tenant-scoped sandboxes using signed run contracts. Treat secrets, GitHub access, model keys, and event streams as tenant-scoped resources from day one.**

---

**Sources:**

- [GitHub - ColeMurray/background-agents: An open-source background agents coding system · GitHub](https://github.com/ColeMurray/background-agents)
- [Background Agents - Let Your Whole Team Ship Code](https://backgroundagents.dev/)
- [Generating an installation access token for a GitHub App](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app?utm_source=chatgpt.com)

## Prompt:
6/2/2026, 2:58:48 AM

How to deal with storage for the agents? Let's say I wanted to let people have a central store to put their policies in md files, and put their memories so people can see and recall it what happened.

https://docs.langchain.com/oss/python/deepagents/memory
https://docs.langchain.com/oss/python/deepagents/skills
https://docs.langchain.com/oss/python/deepagents/backends

The five pages above are the things I'm most concerned about. What are my options?

## Response:
6/2/2026, 2:58:49 AM

> **Looking for options and docs for agent architecture**
>
> I need to check the latest on agent architecture and LangChain docs. The user wants options, focusing on about five pages. I should probably look through the relevant documentation, and maybe pull up content from those links. I'll also consider if any skills are directly relevant here.
>
> **Browsing LangChain documentation for agent architecture options**
>
> [Memory - Docs by LangChain](https://docs.langchain.com/oss/python/deepagents/memory)
>
> **Considering skills and backends for the task**
>
> I might need to explore some relevant skills or backends for this. It’s possible they could help me narrow down the best way to handle the user’s request. I’m thinking it could be useful to look for any connections or tools that align more closely with this task.
>
> **Searching for relevant lines on skills and backends**
>
> [Skills - Docs by LangChain](https://docs.langchain.com/oss/python/deepagents/skills)
>
> Thought for 15s

Yes - you want an **agent storage layer**, not just “save files somewhere.”

The clean model is:

```txt
Agent Storage
  ├── Policies         durable, mostly read-only markdown
  ├── Skills           durable, versioned skill folders
  ├── Memories         durable, scoped markdown / summaries
  ├── Run History      append-only event log
  ├── Artifacts        diffs, logs, patches, screenshots, traces
  ├── Workspace        ephemeral sandbox filesystem
  └── Secrets          separate encrypted vault, never normal storage
```

LangChain Deep Agents is actually pointing in the same direction: memory is exposed to the agent as files, and Deep Agents lets you control where those files are stored with pluggable backends. The docs also distinguish short-term thread state from long-term memory that persists across conversations. ([LangChain Docs](https://docs.langchain.com/oss/python/deepagents/memory))

# My recommendation

For your product, use a **hybrid storage architecture**:

```txt
Postgres
  metadata, permissions, run events, memory records, versions

Object Storage
  large logs, diffs, patches, artifacts, archived run files

Vector Index
  semantic recall over memories, run summaries, policies, skills

Ephemeral Sandbox Disk
  cloned repo, temporary files, generated patches

Secrets Vault
  provider keys, env vars, deploy keys, GitHub tokens
```

Do not put everything in Git. Do not put everything in the DB. Do not let the sandbox become your source of truth.

---

# Core design: virtual agent filesystem

Give every agent a filesystem-like view:

```txt
/workspace/                 ephemeral repo checkout
/policies/                  org/team/repo rules
/memories/                  durable memory files
/skills/                    reusable capabilities
/runs/                      prior run summaries
/artifacts/                 logs, diffs, screenshots, reports
/secrets/                   never directly browsable
```

Deep Agents supports this general idea because its filesystem tools operate through backends, and `CompositeBackend` can route different path prefixes to different backends. That means `/workspace/` can be ephemeral while `/memories/` or `/policies/` are durable. ([LangChain Docs](https://docs.langchain.com/oss/python/deepagents/backends))

Example mental model:

```txt
/workspace/      -> sandbox filesystem
/memories/       -> tenant/user/repo durable store
/policies/       -> org/team/repo durable store
/skills/         -> versioned skill package store
/runs/           -> run summaries and event replay
```

---

# Storage option 1: Database-backed virtual filesystem

This is the best starting option.

Store markdown files in Postgres as records:

```txt
agent_files
  id
  tenant_id
  scope_type        org | team | repo | user | agent | environment
  scope_id
  path              /policies/security.md
  content_md
  content_hash
  version
  writable_by_agent
  created_by
  updated_by
  created_at
  updated_at
```

Then expose them to agents as files.

Pros:
- Easy tenant isolation.
- Easy permissions.
- Easy version history.
- Easy UI editing.
- Easy to show on your five pages.
- Good for markdown policies and memories.

Cons:
- Not ideal for huge logs or binary artifacts.
- You need to build a backend adapter.

Use this for:

```txt
/policies/*.md
/memories/*.md
/skills/*/SKILL.md
/runs/*/summary.md
```

This maps well to Deep Agents because their memory model treats memory as files, and skills are also file/directory-based with `SKILL.md` plus optional scripts, docs, templates, or other assets. ([LangChain Docs](https://docs.langchain.com/oss/python/deepagents/memory))

---

# Storage option 2: Object storage-backed files

Use S3, R2, GCS, or Supabase Storage for large immutable files.

```txt
agent_artifacts
  id
  tenant_id
  run_id
  kind          terminal_log | diff | patch | screenshot | trace | bundle
  storage_key
  size_bytes
  content_type
  created_at
```

Pros:
- Cheap.
- Great for logs, diffs, tarballs, screenshots, generated reports.
- Good retention policies.

Cons:
- Harder to query directly.
- Needs metadata in DB.
- Not pleasant for small frequently edited markdown files.

Use this for:

```txt
/artifacts/run_123/terminal.log
/artifacts/run_123/diff.patch
/artifacts/run_123/test-output.txt
/artifacts/run_123/workspace.tar.gz
```

---

# Storage option 3: Git-backed policies and skills

Let tenants store policies in a repo:

```txt
.agent/
  policies/
    security.md
    code-style.md
    pr-rules.md
  skills/
    nextjs/
      SKILL.md
    stripe/
      SKILL.md
```

Pros:
- Developers trust Git.
- Reviewable changes.
- Branches and PRs for policy updates.
- Easy portability.

Cons:
- Harder for non-technical users.
- Slower reads.
- Needs GitHub permissions.
- Memories should probably not live here by default.

Use this for:

```txt
Team policies
Repo coding rules
Shared skills
AGENTS.md-like files
```

I would support Git-backed policies later, but not as your first storage system.

---

# Storage option 4: LangGraph / Deep Agents store backend

This is useful if you adopt Deep Agents directly.

Deep Agents has `StoreBackend` for long-term storage across threads and namespace factories for isolating storage by user, assistant, tenant, or thread. ([LangChain Docs](https://docs.langchain.com/oss/python/deepagents/backends))

Example namespaces you want conceptually:

```txt
tenant memory:
  (tenant_id, "memory")

repo memory:
  (tenant_id, "repo", repo_id)

user memory:
  (tenant_id, "user", user_id)

agent memory:
  (tenant_id, "agent", agent_id)

environment policy:
  (tenant_id, "environment", env_id)
```

Pros:
- Native fit for Deep Agents.
- Already matches the memory/filesystem abstraction.
- Supports long-term memory patterns.

Cons:
- You still need your product database.
- You may need custom storage for UI, permissions, versioning, and billing.
- You should not let framework storage become your only source of truth.

I would use this as an **agent-facing adapter**, not as the entire product storage layer.

---

# Storage option 5: Vector memory / semantic recall

Markdown files are good for human-readable memory. But recall needs search.

Add an index:

```txt
memory_chunks
  id
  tenant_id
  source_file_id
  source_run_id
  scope_type
  scope_id
  chunk_text
  embedding
  created_at
```

Use it for:

```txt
"Have we fixed this error before?"
"What did the agent learn about this repo?"
"What policies apply to this task?"
"Find previous checkout bugs."
```

Deep Agents docs describe episodic memory as preserving past experiences and note that past conversations can be searched by user or organization metadata, which is exactly the pattern you want for coding runs. ([LangChain Docs](https://docs.langchain.com/oss/python/deepagents/memory))

Do not replace markdown memory with vectors. Use both:

```txt
Markdown files = canonical, inspectable memory
Vector index   = recall layer
```

---

# The storage scopes you need

For multi-tenant agents, every file-like object should have a scope.

```txt
Platform scope
  default system skills and templates

Tenant/org scope
  company policies, default rules, approved tools

Team scope
  frontend team rules, backend team rules

Repo scope
  AGENTS.md, repo setup, test commands, known issues

Environment scope
  staging/prod setup instructions, env-specific policies

User scope
  user preferences and private memories

Agent scope
  agent-specific learned behavior

Run scope
  one execution's logs, diffs, events, scratch notes
```

Recommended virtual paths:

```txt
/policies/org/security.md
/policies/team/frontend.md
/policies/repo/AGENTS.md
/policies/env/staging.md

/memories/user/preferences.md
/memories/repo/known-issues.md
/memories/repo/debugging-history.md
/memories/agent/lessons.md

/skills/org/code-review/SKILL.md
/skills/team/frontend/SKILL.md
/skills/repo/deployment/SKILL.md

/runs/run_123/summary.md
/runs/run_123/events.jsonl
/runs/run_123/diff.patch
```

---

# How this maps to your five pages

## 1. Chat Workspace

This page reads from almost everything.

```txt
Inputs:
  /policies/*
  /memories/*
  /skills/*
  active run events
  active run artifacts

Outputs:
  new run events
  new memory candidates
  new artifacts
  approval requests
```

UI widgets:
- recalled memory card
- active policy card
- skill used card
- terminal artifact card
- “save this as memory?” card

The chat should make storage visible without making it feel like a file manager.

---

## 2. Initialization Page

This page mostly needs metadata.

```txt
Reads:
  recent repos
  recent runs
  pinned policies
  available environments
  available skills
  saved prompt templates
```

Useful cards:

```txt
Start from repo
Start from prior run
Start from issue
Start from policy template
Start with selected environment
```

---

## 3. Diff / PR Review Page

This page reads run artifacts.

```txt
Reads:
  /runs/{runId}/summary.md
  /runs/{runId}/diff.patch
  /runs/{runId}/test-output.txt
  agent_run_events
  pull_request metadata
```

Writes:
- approval decision
- review comments
- memory candidate: “this fix worked”
- maybe new repo memory after merge

Important: do not auto-write every run into memory. Let some things be candidates.

---

## 4. Agent Rules Page

This is your policy editor.

```txt
Reads/writes:
  /policies/org/*.md
  /policies/team/*.md
  /policies/repo/*.md
  /policies/env/*.md
  /skills/*/SKILL.md
```

This page should make inheritance obvious:

```txt
Org policy
  ↓
Team policy
  ↓
Repo policy
  ↓
Environment policy
  ↓
Run override
```

You need conflict display:

```txt
Org says: no production DB access
Repo says: tests need DATABASE_URL
Environment says: staging DB allowed
```

---

## 5. Run History Page

This is mostly your event log and summarized memory.

```txt
Reads:
  agent_runs
  agent_run_events
  artifacts
  run summaries
  memory links
```

This page should answer:

```txt
What happened?
What changed?
What did it cost?
What did it learn?
Was anything saved to memory?
Can I replay or fork this run?
```

I would add one strong feature here:

```txt
Convert run to memory
```

Example:

```txt
Save lesson:
"When auth tests fail with session expiry mismatch, check milliseconds vs seconds in src/auth/session.test.ts."
```

---

# The architecture I would build

```mermaid
flowchart TD
  UI[Five Product Pages] --> API[Control Plane API]

  API --> DB[(Postgres)]
  API --> Obj[Object Storage]
  API --> Vec[Vector Index]
  API --> Vault[Secrets Vault]

  Agent[Ephemeral Agent Sandbox] --> VFS[Virtual Filesystem Adapter]

  VFS --> Workspace[Sandbox /workspace]
  VFS --> DBFiles[DB-backed /policies /memories /skills]
  VFS --> ObjArtifacts[Object-backed /artifacts]
  VFS --> RunLog[Append-only /runs events]

  API --> Agent
  Agent --> API
```

The agent sees files. Your product controls where those files actually live.

---

# Recommended v1

Do this first:

```txt
Postgres:
  agent_files
  agent_file_versions
  agent_runs
  agent_run_events
  agent_memory_candidates

Object storage:
  run logs
  diffs
  patches

Vector index:
  run summaries
  memory markdown chunks

Sandbox disk:
  repo checkout only

Secrets:
  separate encrypted vault
```

Skip Git-backed policies until later.

Skip complex team inheritance until the org/repo model works.

Skip fully autonomous memory writes at first.

---

# Memory write model

Do not let the agent freely mutate shared policy memory.

Use three classes:

```txt
Read-only memory
  org policies, compliance rules, shared standards

Proposed memory
  agent suggests a lesson from a run

Writable memory
  user preferences, repo notes, agent-owned scratch memory
```

Flow:

```txt
Agent finishes run
  ↓
Agent proposes memory candidates
  ↓
User/team approves or rejects
  ↓
Approved memory becomes durable markdown
  ↓
Vector index updates
```

This avoids prompt-injection and pollution of shared memory. LangChain’s memory docs similarly call out that organization memory is typically read-only and that permissions or policy hooks should enforce this. ([LangChain Docs](https://docs.langchain.com/oss/python/deepagents/memory))

---

# Data model sketch

```txt
agent_files
  id
  tenant_id
  scope_type
  scope_id
  path
  kind              policy | memory | skill | run_summary
  content_md
  current_version_id
  writable_by_agent
  visibility
  created_at
  updated_at

agent_file_versions
  id
  file_id
  version
  content_md
  content_hash
  created_by_type   user | agent | system
  created_by_id
  change_summary
  created_at

agent_runs
  id
  tenant_id
  repo_id
  environment_id
  status
  task
  created_by
  started_at
  completed_at

agent_run_events
  id
  tenant_id
  run_id
  sequence
  event_type
  payload_json
  created_at

agent_artifacts
  id
  tenant_id
  run_id
  kind
  storage_key
  content_type
  size_bytes
  created_at

memory_candidates
  id
  tenant_id
  run_id
  proposed_path
  proposed_content_md
  reason
  status           pending | approved | rejected
  reviewed_by
  created_at
```

---

# The key storage rule

Use different storage for different lifetimes:

```txt
During one run:
  sandbox filesystem + event stream

After one run:
  append-only events + artifacts

Across runs:
  markdown memories + vector index

Across tenant/org:
  read-only policies + approved skills

Sensitive values:
  secrets vault only
```

That gives you a clean system where the UI can show everything, the agent can recall what matters, and the backend can safely serve multiple tenants.

---

**Sources:**

- [Memory - Docs by LangChain](https://docs.langchain.com/oss/python/deepagents/memory)

## Prompt:
6/2/2026, 3:03:00 AM

Okay, let's say I want to add an evaluation system so people can create their own evals and plug them in. That would be part of my API, where users can create them and have them stored in a system. When they run an agent on a specific task within a specific session, or you issue a command, you can choose which eval to use; if it doesn't exist yet, you can add a new eval, just like the Deep Agents eval system.

How would that work exactly? One last look. I’m just getting a high-level view. I think I need to focus on the multi-tenant part, but this is something I’m very interested in. Once you give me this information, I’ll have you focus completely on multi-tenant architecture.

https://docs.langchain.com/oss/python/deepagents/rubric

## Response:
6/2/2026, 3:03:04 AM

> **Searching for relevant documentation and evaluation system explanation**
>
> I need an answer, and the user mentioned something about Langchain rubric. This seems like it requires the most up-to-date information, so I need to browse for the latest docs. I’m probably going to need to explain the evaluation system architecture in a straightforward, high-level way, possibly citing relevant documentation. Let’s look this up!
>
> **Browsing for multi-tenant architecture evaluation system docs**
>
> [Grading Rubrics - Docs by LangChain](https://docs.langchain.com/oss/python/deepagents/rubric)
>
> **Creating high-level evaluation system design**
>
> I need to provide a detailed, concise answer on the Deep Agents evaluation system. It may involve searching for specifics on the rubric, tools, and API design, as well as considerations for persistence, workflow, and UI integration. I might suggest an Eval Registry and Eval Runner approach, supporting multi-tenant isolation. I'll also map the evaluation system to core pages and include any relevant citations.
>
> Thought for 16s

Yes - treat evals as a **first-class multi-tenant resource**, just like secrets, environments, memories, and policies.

The high-level architecture is:

```txt
Tenant
  ├── Repos
  ├── Environments
  ├── Secrets
  ├── Policies
  ├── Memories
  ├── Skills
  └── Evals
        ├── Rubrics
        ├── Test checks
        ├── PR quality checks
        ├── Security checks
        └── Custom agent grading workflows
```

Deep Agents’ rubric system is a good model: a separate grader sub-agent reviews the transcript against a rubric, returns verdicts like `satisfied`, `needs_revision`, `failed`, or `max_iterations_reached`, and can inject feedback back into the agent so it iterates. It is triggered by a `rubric` field, can use grader tools, emits evaluation events, and persists across checkpointed threads when the same `thread_id` is reused. ([LangChain Docs](https://docs.langchain.com/oss/python/deepagents/rubric))

# The core concept

You need an **Eval Registry** and an **Eval Runner**.

```mermaid
flowchart TD
  User[User / API Client] --> API[Control Plane API]

  API --> Registry[Eval Registry]
  API --> AgentRun[Agent Run Service]

  AgentRun --> Agent[Agent Sandbox]
  AgentRun --> Events[Run Event Stream]

  Events --> EvalRunner[Eval Runner]
  Registry --> EvalRunner

  EvalRunner --> Grader[Grader Agent / Rubric Judge]
  EvalRunner --> Tools[Eval Tools: tests, diff checks, repo readers]
  EvalRunner --> Results[Eval Results]

  Results --> AgentRun
  Results --> UI[Chat / Diff / History Pages]
```

The agent should not own evals directly. The control plane should say:

```txt
This run uses eval A, eval B, and repo default eval C.
```

Then the Eval Runner executes those evals against the agent transcript, diffs, logs, test output, PR metadata, and repo state.

---

# Types of evals you probably want

## 1. Rubric evals

These are user-authored markdown rubrics.

Example:

```md
# PR Quality Rubric

The agent output is acceptable if:

- The change solves the requested task.
- The diff is minimal.
- Tests pass.
- No secrets are introduced.
- The PR description explains the risk.
- No unrelated files are changed.
```

This is closest to Deep Agents’ rubric model.

Use it for:

```txt
"Was this task completed well?"
"Does the PR meet our standards?"
"Did the agent follow instructions?"
```

---

## 2. Deterministic command evals

These run commands.

Examples:

```txt
pnpm test
pnpm lint
pytest
npm run build
cargo test
```

Use for hard pass/fail.

---

## 3. Diff evals

These inspect changed files.

Examples:

```txt
No .env changes
No package-lock changes unless dependency task
No migrations without tests
No changes outside allowed paths
No TODO comments introduced
```

---

## 4. Security evals

Examples:

```txt
No hardcoded API keys
No token logging
No dangerous shell commands
No new public endpoints without auth
```

---

## 5. Memory / policy compliance evals

Examples:

```txt
Did the agent follow AGENTS.md?
Did it use the repo’s preferred test command?
Did it respect environment rules?
Did it avoid blocked paths?
```

---

## 6. Human review evals

These are manual approvals.

Example:

```txt
Requires human approval before opening production-impacting PR.
```

This still belongs in the eval system because it affects whether the run can proceed.

---

# Eval definition model

An eval is a reusable object.

```ts
type EvalDefinition = {
  id: string;
  tenantId: string;

  name: string;
  description?: string;

  scope: {
    type: "org" | "team" | "repo" | "environment" | "user";
    id: string;
  };

  kind:
    | "rubric"
    | "command"
    | "diff_check"
    | "security_check"
    | "policy_check"
    | "human_approval";

  version: number;
  status: "draft" | "active" | "archived";

  content: {
    markdown?: string;
    command?: string;
    criteria?: EvalCriterion[];
    allowedTools?: string[];
    graderPrompt?: string;
  };

  execution: {
    when: "before_run" | "during_run" | "after_run" | "before_pr" | "on_command";
    maxIterations?: number;
    blocksRun?: boolean;
    blocksPr?: boolean;
    autoIterate?: boolean;
  };

  model?: {
    provider: "openai" | "anthropic" | "openrouter";
    model: string;
    byokSecretRef?: string;
  };

  createdBy: string;
  createdAt: string;
  updatedAt: string;
};
```

The important part is `execution.when`.

Some evals run before the agent starts. Some run after it creates a diff. Some run before opening a PR. Some run whenever the user issues a command.

---

# Eval run model

Each time an eval is used, create an immutable eval run.

```ts
type EvalRun = {
  id: string;
  tenantId: string;

  evalDefinitionId: string;
  evalDefinitionVersion: number;

  agentRunId: string;
  sessionId: string;

  targetType: "task" | "command" | "diff" | "pr" | "artifact" | "transcript";
  targetId?: string;

  status:
    | "queued"
    | "running"
    | "satisfied"
    | "needs_revision"
    | "failed"
    | "grader_error"
    | "max_iterations_reached";

  score?: number;

  summary?: string;
  criteriaResults?: {
    criterion: string;
    verdict: "pass" | "fail" | "unknown";
    explanation: string;
  }[];

  createdAt: string;
  completedAt?: string;
};
```

This mirrors the Deep Agents idea of grader verdicts while making it product-grade and multi-tenant. Deep Agents’ documented verdicts include `satisfied`, `needs_revision`, `max_iterations_reached`, `failed`, and `grader_error`. ([LangChain Docs](https://docs.langchain.com/oss/python/deepagents/rubric))

---

# How users would create evals

You want three entry points.

## 1. From Agent Rules page

User creates persistent repo/org/team evals.

Example:

```txt
Agent Rules
  ├── Policies
  ├── Secrets
  ├── Environments
  └── Evals
        ├── PR Quality Rubric
        ├── Security Check
        ├── Test Command
        └── Production Approval Gate
```

## 2. From Chat page

User can say:

```txt
Use the strict PR quality eval for this run.
```

Or:

```txt
Create a new eval: make sure the agent only changes frontend files and all tests pass.
```

Then the system turns that into a draft eval object.

## 3. From API

Example:

```http
POST /v1/evals
Authorization: Bearer ak_live_xxx
```

```json
{
  "name": "Strict PR Quality",
  "scope": {
    "type": "repo",
    "id": "repo_123"
  },
  "kind": "rubric",
  "content": {
    "markdown": "- Solves the requested task\n- Tests pass\n- Diff is minimal\n- No unrelated files changed"
  },
  "execution": {
    "when": "before_pr",
    "maxIterations": 3,
    "blocksPr": true,
    "autoIterate": true
  }
}
```

---

# How users attach evals to a run

```http
POST /v1/agent-runs
Authorization: Bearer ak_live_xxx
```

```json
{
  "repo": "acme/web-app",
  "environment": "staging",
  "task": "Fix the failing checkout tests and open a draft PR.",
  "evals": [
    "eval_strict_pr_quality",
    "eval_no_secret_leaks",
    "eval_tests_must_pass"
  ]
}
```

Or inline:

```json
{
  "task": "Refactor the auth module.",
  "eval": {
    "name": "Auth Refactor Rubric",
    "kind": "rubric",
    "createIfMissing": true,
    "content": {
      "markdown": "- Public API remains compatible\n- Existing tests pass\n- No auth bypass is introduced"
    }
  }
}
```

That gives you the behavior you described:

```txt
Choose an existing eval.
If it does not exist, add a new one.
Use it for this task/session/command.
```

---

# How eval execution works

For a normal coding run:

```txt
1. User starts task
2. Control plane resolves default evals
3. User-selected evals are added
4. Agent runs
5. Agent produces transcript, commands, diff, test output
6. Eval Runner grades the output
7. If satisfied: continue / open PR
8. If needs_revision: inject feedback and rerun agent
9. If max iterations reached: stop and show user
10. Store eval result in run history
```

Deep Agents does this same basic loop: once the agent has output, a grader reviews the transcript; if the verdict is `needs_revision`, feedback is injected into the conversation and the agent runs again until satisfied or a maximum iteration cap is reached. ([LangChain Docs](https://docs.langchain.com/oss/python/deepagents/rubric))

---

# Event stream additions

Add eval events to your existing agent stream.

```ts
type AgentEvent =
  | { type: "agent.message.delta"; text: string }
  | { type: "tool.started"; name: string; callId: string }
  | { type: "command.output"; text: string }
  | { type: "diff.created"; files: string[] }
  | { type: "eval.started"; evalRunId: string; evalName: string }
  | {
      type: "eval.completed";
      evalRunId: string;
      verdict: "satisfied" | "needs_revision" | "failed" | "max_iterations_reached";
      summary: string;
      criteriaResults: unknown[];
    }
  | { type: "eval.feedback_injected"; evalRunId: string; feedback: string }
  | { type: "approval.required"; approvalId: string };
```

Deep Agents also exposes custom rubric evaluation events for observing grading progress, including start/end events with iteration numbers, results, explanations, and per-criterion verdicts. ([LangChain Docs](https://docs.langchain.com/oss/python/deepagents/rubric))

---

# How this appears on your five pages

## 1. Chat Workspace

Show evals as tool cards inside the chat.

```txt
Eval: Strict PR Quality
Status: needs revision
Reason: Tests pass, but PR description does not explain risk.

Agent is revising...
```

User actions:

```txt
Run eval
Change eval
Add eval
Disable eval for this run
Accept despite failure
```

---

## 2. Initialization Page

Let the user select evals before starting.

```txt
Task: Fix checkout tests
Repo: acme/web-app
Environment: staging

Evals:
[x] Tests must pass
[x] No secret leaks
[x] Strict PR quality
[+] Add eval
```

---

## 3. Diff / PR Review Page

Show eval results next to the diff.

```txt
PR Quality: Passed
Security: Passed
Tests: Passed
Policy Compliance: Needs Review
```

This page should answer:

```txt
Is this PR safe to approve?
```

---

## 4. Agent Rules Page

This is where persistent evals live.

Add an **Evals** section:

```txt
Repo Evals
  - Tests must pass before PR
  - No changes outside src/**
  - Strict PR quality rubric
  - Security scan before ready-for-review
```

Also allow default bindings:

```txt
Run this eval:
  always
  before PR
  only on production environment
  only when changed files match /auth/**
```

---

## 5. Run History Page

Store eval outcomes for every run.

```txt
Run #1024
Task: Fix checkout tests
PR: Opened
Evals:
  Tests must pass: Passed
  Security: Passed
  PR Quality: Passed after 2 iterations
```

This becomes your quality/audit layer.

---

# Multi-tenant concerns

Every eval needs:

```txt
tenant_id
scope
versioning
permissions
audit log
default bindings
```

Users should not be able to attach another tenant’s eval. API keys should have scopes like:

```txt
evals:create
evals:read
evals:update
evals:run
evals:bind
```

And eval tools need restrictions:

```txt
This eval may read transcript.
This eval may read diffs.
This eval may run tests.
This eval may access repo files.
This eval may not access secrets.
This eval may not call network.
```

This is especially important if you let users define custom eval tools later.

---

# Recommended MVP

Do not start with arbitrary custom code evals.

Start with:

```txt
1. Markdown rubric evals
2. Command evals
3. Diff/path evals
4. Eval bindings to repo/environment
5. Eval results shown in chat, PR review, and history
```

Then later add:

```txt
6. Custom evaluator tools
7. Regression datasets
8. Scheduled eval suites
9. Cross-run quality trends
```

The cleanest v1 is:

```txt
Tenant-owned eval registry
  +
Per-run eval selection
  +
Rubric grader loop
  +
Command/diff checks
  +
Eval results in event stream
```

That gives you a powerful evaluation system without distracting from the main priority: **multi-tenant agent orchestration with safe repo access, secrets, environments, and run isolation.**

---

**Sources:**

- [Grading Rubrics - Docs by LangChain](https://docs.langchain.com/oss/python/deepagents/rubric)

## Prompt:
6/2/2026, 3:07:01 AM

All right, getting back to the multi-tenant architecture, suppose I want to have my own embedded agent. I originally planned to go with OpenCode, but I think I might use OpenAI there, my OpenAI account specifically, because it’s really interesting and cool.
I want to send a command to have it run:
1. How can I run it with different providers, such as Daytona, and what about Modal or similar options?
2. How can I ensure that my Dockerfile includes all the necessary dependencies and configurations?
3. How can I securely send messages back and forth between it?

## Response:
6/2/2026, 3:07:03 AM

> **Browsing for Daytona, Modal, and OpenAI docs**
>
> [GitHub - daytonaio/daytona: Daytona is a Secure and Elastic ...](https://github.com/daytonaio/daytona)
> [Sandboxes | Modal Docs](https://frontend.modal.com/docs/guide/sandboxes)
> [Function calling - OpenAI API](https://platform.openai.com/docs/guides/function-calling?api-mode=responses&example=search-knowledge-base&project_id=proj_T6Uk3pNuMweXdG8KS7pzx6m1)
> [OpenAI Agents SDK](https://openai.github.io/openai-agents-python/)
> [Documentation · Daytona](https://www.daytona.io/docs/en/)
> [API Reference | Modal Docs](https://modal.com/docs/reference)
> [daytona_sdk · PyPI](https://pypi.org/project/daytona_sdk/)
> [Sandbox Execution Environment | modal-labs/modal-client | DeepWiki](https://deepwiki.com/modal-labs/modal-client/7-sandbox-execution-environment)
> [daytona module - github.com/daytonaio/daytona - Go Packages](https://pkg.go.dev/github.com/daytonaio/daytona)
> [Sandbox | modal](https://modal-labs.github.io/libmodal/classes/Sandbox.html)
> [@langchain/daytona | LangChain Reference](https://reference.langchain.com/javascript/langchain-daytona)
> [Engineering a Governance-Aware AI Sandbox: Design, Implementation, and Lessons Learned](https://arxiv.org/abs/2603.03394)
>
> **Summarizing secure provider architecture with options**
>
> I need to clarify the relationship between OpenAI accounts and BYOK setups, focusing on secure messages and Dockerfiles. Daytona and Modal use sandboxes for secure code execution. It's important to note the OpenAI Agents SDK by default manages responses and tools, supporting custom loops if desired.
>
> **Clarifying secure messaging and setup recommendations**
>
> I need to mention secure messaging through outbound-only agent connections using JWT, mTLS, and ephemeral tokens. It's crucial to use queues for control commands and have a Dockerfile that includes dependencies, like Git, Node, and Python, while avoiding bloat. A checklist for setup, including base image contracts, will help maintain security and efficiency.
>
> Thought for 18s

I’ll separate this into three layers: provider abstraction for sandboxes, agent image/runtime packaging, and secure bidirectional messaging between your control plane and each running agent.

Yes. For your multi-tenant system, treat the embedded coding agent as a **runtime that can be launched on different sandbox providers**, not as something tied to one provider.

The shape should be:

```txt
Control Plane
  ├── Auth / tenancy
  ├── API keys
  ├── GitHub installations
  ├── repo/env/secret resolution
  ├── agent run records
  ├── event stream
  └── provider adapter

Agent Runtime
  ├── Docker image
  ├── OpenAI-powered coding loop
  ├── git/tools/terminal access
  ├── secure command channel
  └── streams events back to control plane

Sandbox Provider
  ├── Daytona
  ├── Modal
  ├── Kubernetes
  ├── ECS/Fargate
  ├── Fly Machines
  └── local Docker for dev
```

OpenAI’s Agents SDK is a good fit if you want a higher-level runtime that manages agents, tools, guardrails, handoffs, and sessions; OpenAI’s docs say the SDK uses the Responses API by default. Use the Responses API directly only if you want to own the loop, tool dispatch, and state handling yourself. ([OpenAI GitHub](https://openai.github.io/openai-agents-python/?utm_source=chatgpt.com))

---

# 1. Running with different providers

You need a **SandboxProvider interface**.

Your control plane should not care whether the agent runs on Daytona, Modal, Kubernetes, or local Docker.

```ts
interface SandboxProvider {
  createRunSandbox(input: CreateSandboxInput): Promise<SandboxHandle>;
  sendCommand(handle: SandboxHandle, command: AgentCommand): Promise<void>;
  streamEvents(handle: SandboxHandle): AsyncIterable<AgentEvent>;
  stopSandbox(handle: SandboxHandle): Promise<void>;
  destroySandbox(handle: SandboxHandle): Promise<void>;
}
```

Then implement:

```txt
DaytonaSandboxProvider
ModalSandboxProvider
DockerSandboxProvider
KubernetesSandboxProvider
```

## Daytona option

Daytona is directly aimed at this kind of use case: secure elastic sandboxes for AI-generated code execution and agent workflows. Its SDK supports sandbox creation and process/code execution, and its docs show creating a sandbox, running code inside it, and deleting it afterward. ([GitHub](https://github.com/daytonaio/daytona?utm_source=chatgpt.com))

Use Daytona if you want:

```txt
Managed agent sandboxes
Fast sandbox lifecycle
Filesystem/process execution APIs
Less infrastructure work
Agent-specific runtime abstraction
```

Mental flow:

```txt
Control Plane
  → Daytona API
  → create sandbox from image/snapshot
  → inject run token + repo token + environment refs
  → agent starts
  → agent streams events back
  → sandbox deleted or snapshotted
```

## Modal option

Modal Sandboxes are secure containers for executing untrusted user or agent code, and Modal supports custom images, secrets, timeouts, volumes, queues, functions, and web endpoints. ([Modal](https://frontend.modal.com/docs/guide/sandboxes?utm_source=chatgpt.com))

Use Modal if you want:

```txt
Serverless-style scaling
Custom images
GPU/CPU options
Strong Python ecosystem
Queues/functions/volumes
Good infra primitives around sandboxes
```

Mental flow:

```txt
Control Plane
  → Modal Function or Sandbox
  → launch container with your agent image
  → pass signed run contract
  → stream events through queue/webhook/SSE bridge
  → terminate when done
```

## Roll-your-own option

Use Kubernetes, ECS/Fargate, Fly Machines, or Nomad if you want more control.

Good later, not necessarily first.

```txt
Control Plane
  → create one Job/Pod/Task per agent run
  → mount ephemeral volume
  → inject secrets from vault
  → network policy
  → stream logs/events
  → destroy runtime
```

This gives maximum control, but more responsibility: scheduling, isolation, logs, cleanup, network egress, image scanning, and abuse prevention.

## Recommended v1

Start with this order:

```txt
1. Local Docker provider for development
2. Daytona or Modal provider for hosted execution
3. Kubernetes/ECS provider later if needed
```

The provider should be swappable because your real product abstraction is:

```txt
AgentRunContract → SandboxProvider → AgentEvents
```

---

# 2. Dockerfile and runtime packaging

Your agent image should be boring, explicit, and repeatable.

It needs:

```txt
Base OS tools
Git + GitHub CLI if useful
Node / pnpm / npm
Python / uv / pip
Common build tools
Your agent runner
Your tool server
Entrypoint
Non-root user
No baked secrets
```

A reasonable first image:

```dockerfile
FROM python:3.12-slim

ENV DEBIAN_FRONTEND=noninteractive
ENV PNPM_HOME=/home/agent/.local/share/pnpm
ENV PATH="$PNPM_HOME:/home/agent/.local/bin:$PATH"

RUN apt-get update && apt-get install -y --no-install-recommends \
    bash \
    ca-certificates \
    curl \
    git \
    jq \
    openssh-client \
    build-essential \
    ripgrep \
    fd-find \
    unzip \
    && rm -rf /var/lib/apt/lists/*

# Node + pnpm via corepack
RUN curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
    && apt-get update \
    && apt-get install -y --no-install-recommends nodejs \
    && corepack enable \
    && corepack prepare pnpm@latest --activate \
    && rm -rf /var/lib/apt/lists/*

# Python tooling
RUN pip install --no-cache-dir \
    uv \
    openai \
    pydantic \
    httpx \
    fastapi \
    uvicorn

RUN useradd -m -s /bin/bash agent
USER agent
WORKDIR /home/agent

RUN mkdir -p /home/agent/app /home/agent/workspace /home/agent/.cache

COPY --chown=agent:agent ./agent-runtime /home/agent/app

WORKDIR /home/agent/app

ENTRYPOINT ["python", "-m", "agent_runtime"]
```

Your image contract should be:

```txt
/workspace
  repo checkout lives here

/home/agent/app
  agent runtime lives here

RUN_CONTRACT_PATH
  path to signed run contract JSON

CONTROL_PLANE_URL
  where agent phones home

RUN_TOKEN
  short-lived token for this run only

AGENT_PROVIDER
  openai | tenant_byok | mock

MODEL
  model name

GITHUB_TOKEN
  short-lived installation token, if needed
```

Do **not** bake these into the image:

```txt
OpenAI keys
GitHub private keys
tenant secrets
database URLs
platform API keys
```

A study of container image leaks found real private keys and API secrets in public/private image registries, so secrets should be injected at runtime and scanned/redacted, not baked into images. ([arXiv](https://arxiv.org/abs/2307.03958?utm_source=chatgpt.com))

## Dependency strategy

You have two choices.

### Option A: fat general-purpose image

Includes Node, Python, git, common tools.

Pros:

```txt
Simple
Works for many repos
Good for demos
```

Cons:

```txt
Large image
Slow cold starts
More attack surface
```

### Option B: environment-specific images

Examples:

```txt
agent-node-22
agent-python-3.12
agent-rust
agent-go
agent-fullstack
```

Pros:

```txt
Smaller
Faster
Cleaner
More secure
```

Cons:

```txt
More image management
Need repo detection
```

For v1, use **one fullstack image**. Later, generate specialized images or snapshots per environment.

---

# 3. Secure message passing

Use **outbound-only agent communication** at first.

Do not expose every sandbox as an inbound public server.

The agent should connect back to your control plane:

```txt
Agent sandbox
  → connects outbound to Control Plane
  → authenticates with short-lived run token
  → receives commands
  → streams events/logs/diffs back
```

This avoids the hardest problems around public sandbox URLs, dynamic firewalls, and tenant routing.

## Basic secure channel

```txt
Control Plane creates run
  ↓
Control Plane creates signed run token
  ↓
Sandbox starts with RUN_TOKEN
  ↓
Agent opens WebSocket to control plane
  ↓
Control plane verifies:
    tenant_id
    run_id
    sandbox_id
    token expiry
    allowed capabilities
  ↓
Agent and control plane exchange typed events
```

Use WebSocket for bidirectional control. Use SSE from control plane to browser UI.

```txt
Browser UI
  ← SSE/WebSocket ← Control Plane
                    ↑
                    ↓
              Agent Sandbox
```

The browser should never talk directly to the sandbox for sensitive operations.

## Event model

Use typed events:

```ts
type AgentCommand =
  | { type: "start"; task: string }
  | { type: "cancel" }
  | { type: "approve"; approvalId: string }
  | { type: "run_command"; command: string }
  | { type: "open_pr" };

type AgentEvent =
  | { type: "run.started"; runId: string }
  | { type: "agent.message.delta"; text: string }
  | { type: "tool.started"; name: string; callId: string; args: unknown }
  | { type: "command.output"; stream: "stdout" | "stderr"; text: string }
  | { type: "diff.created"; files: string[] }
  | { type: "approval.required"; approvalId: string; reason: string }
  | { type: "pr.opened"; url: string }
  | { type: "run.completed"; result: "success" | "failed" | "cancelled" };
```

Every event should include:

```txt
tenant_id
run_id
sequence
timestamp
source
event_type
payload
```

Store events append-only.

That gives you:

```txt
Live UI streaming
Replay
Audit logs
Debugging
Run history
Billing evidence
```

## Run token

Use a narrow signed token.

```json
{
  "sub": "sandbox_run_123",
  "tenant_id": "tenant_abc",
  "run_id": "run_123",
  "sandbox_id": "sbx_456",
  "capabilities": [
    "events:write",
    "commands:read",
    "artifacts:write"
  ],
  "exp": 1760000000
}
```

Rules:

```txt
Short TTL
One run only
One sandbox only
No tenant-wide permissions
Rotatable
Revoked when run is cancelled
```

## Secret handling

The sandbox should receive only the secrets required for the run.

Better:

```txt
Sandbox receives no long-lived secrets.
Sandbox receives short-lived:
  GitHub installation token
  run token
  model proxy token
```

If you use your own OpenAI account for the embedded agent, route through a **model proxy**:

```txt
Agent Sandbox
  → Model Proxy
  → OpenAI API
```

OpenAI’s Responses API supports tools/function calling and streaming events, so your proxy can standardize streaming and tool-call records before your UI sees them. ([OpenAI Platform](https://platform.openai.com/docs/guides/function-calling?api-mode=responses&example=search-knowledge-base&project_id=proj_T6Uk3pNuMweXdG8KS7pzx6m1&utm_source=chatgpt.com))

This lets you enforce:

```txt
tenant limits
model limits
redaction
usage metering
audit logging
fallback models
BYOK later
```

---

# Recommended architecture

```mermaid
flowchart TD
  UI[Browser Chat UI] --> API[Control Plane API]
  API --> DB[(Postgres)]
  API --> Queue[Run Queue]
  API --> Events[Event Stream]
  API --> Secrets[Secret Vault]
  API --> GitHub[GitHub App]

  Queue --> Orchestrator[Agent Orchestrator]

  Orchestrator --> Provider{Sandbox Provider}
  Provider --> Daytona[Daytona Sandbox]
  Provider --> Modal[Modal Sandbox]
  Provider --> Docker[Local Docker]
  Provider --> K8s[Kubernetes Job]

  Daytona --> Agent[Embedded Agent Runtime]
  Modal --> Agent
  Docker --> Agent
  K8s --> Agent

  Agent --> API
  Agent --> Proxy[Model Proxy]
  Proxy --> OpenAI[OpenAI API]

  Agent --> GitHub
  Events --> UI
```

---

# Embedded agent runtime

Inside the container, run a small agent process:

```txt
agent_runtime
  ├── loads run contract
  ├── connects to control plane
  ├── clones repo
  ├── loads policies/memories/skills
  ├── starts OpenAI agent loop
  ├── exposes tools:
  │     read_file
  │     edit_file
  │     run_command
  │     git_diff
  │     open_pr
  ├── streams events
  └── exits cleanly
```

Your OpenAI-based embedded agent should not directly own tenancy. It should receive:

```txt
Here is the repo.
Here is the task.
Here are the allowed tools.
Here are the allowed paths.
Here is the environment.
Here is the policy.
Here is the model access token.
```

That comes from the **run contract**.

---

# What I’d build first

## Phase 1: local Docker provider

```txt
POST /agent-runs
  → create DB run
  → start local Docker container
  → container connects back over WebSocket
  → stream fake/real events
```

This lets you debug the architecture cheaply.

## Phase 2: hosted provider

Add either:

```txt
DaytonaSandboxProvider
```

or:

```txt
ModalSandboxProvider
```

Same `AgentRunContract`. Same event stream. Same UI.

## Phase 3: model proxy

Move OpenAI calls behind:

```txt
POST /internal/model/responses
```

The sandbox uses a run-scoped token. Your proxy uses your OpenAI key or tenant BYOK depending on the run.

## Phase 4: hardening

Add:

```txt
per-run network policy
artifact redaction
secret redaction
image scanning
resource limits
egress allowlist
event signing
approval gates
sandbox cleanup sweeper
```

---

# Clean answer to your three questions

## 1. Different providers?

Create a `SandboxProvider` abstraction. Start with local Docker, then implement Daytona or Modal. Daytona is more agent-sandbox-native; Modal is more general serverless/sandbox infrastructure.

## 2. Dockerfile dependencies?

Create a versioned agent base image with git, Node, pnpm, Python, uv, build tools, your agent runtime, and a strict entrypoint. Never bake secrets into the image. Pass a signed run contract and short-lived tokens at runtime.

## 3. Secure messages?

Use outbound WebSocket from sandbox to control plane with a short-lived run token. Browser talks only to your control plane. Store all events append-only. Use SSE/WebSocket from control plane to UI. Put OpenAI calls behind a model proxy so you can support your own key now and tenant BYOK later.

---

**Sources:**

- [OpenAI Agents SDK](https://openai.github.io/openai-agents-python/?utm_source=chatgpt.com)
- [GitHub - daytonaio/daytona: Daytona is a Secure and Elastic ...](https://github.com/daytonaio/daytona?utm_source=chatgpt.com)
- [Sandboxes | Modal Docs](https://frontend.modal.com/docs/guide/sandboxes?utm_source=chatgpt.com)
- [Secrets Revealed in Container Images: An Internet-wide Study on Occurrence and Impact](https://arxiv.org/abs/2307.03958?utm_source=chatgpt.com)
- [Function calling - OpenAI API](https://platform.openai.com/docs/guides/function-calling?api-mode=responses&example=search-knowledge-base&project_id=proj_T6Uk3pNuMweXdG8KS7pzx6m1&utm_source=chatgpt.com)

## Prompt:
6/2/2026, 3:13:44 AM

https://cursor.com/blog/bootstrapping-composer-with-autoinstall
https://cursor.com/blog/cloud-agent-lessons

I like their lessons. I’m probably not going to implement most of them, but one thing I was really curious about is how they figure out environment setups just by having an agent run through it. How would that work exactly? How can we make more robust environments that we can set up per repo?

## Response:
6/2/2026, 3:13:46 AM

> **Browsing for Cursor blog lessons and URLs**
>
> [Bootstrapping Composer with autoinstall · Cursor](https://cursor.com/blog/bootstrapping-composer-with-autoinstall)
>
> **Browsing for Cursor blog lessons and relevant URLs**
>
> [What we’ve learned building cloud agents · Cursor](https://cursor.com/blog/cloud-agent-lessons)
>
> Thought for 11s

Yes. The important lesson is:

> For cloud coding agents, **environment setup is part of the product**, not a background detail.

Cursor explicitly says cloud agents do not inherit a developer’s local machine, so the cloud system has to reconstruct the development environment from scratch; when that is incomplete, the agent’s quality silently degrades because it cannot verify its work properly. ([Cursor](https://cursor.com/blog/cloud-agent-lessons))

Their “autoinstall” pattern is roughly:

```txt
Repo checkout
  ↓
Agent explores README, package files, Makefiles, scripts, docs
  ↓
Agent proposes setup + validation commands
  ↓
Another agent tries to make those commands pass
  ↓
System tests the result
  ↓
If good, save the environment setup for future runs
```

Cursor describes a two-stage process: one agent proposes about 10 commands and expected outputs, then another agent tries to configure the repo so selected target commands run successfully. If it fails after repeated attempts, the environment is discarded. ([Cursor](https://cursor.com/blog/bootstrapping-composer-with-autoinstall))

For your system, I would implement a simpler productized version.

# Core concept: Repo Environment Profiles

For every repo, create a durable object:

```txt
Repo Environment Profile
  repo
  base image
  package manager
  install commands
  setup commands
  test commands
  lint commands
  build commands
  start commands
  required secrets
  required services
  health checks
  successful snapshot/image
  last verified commit
```

This becomes the thing agents use before they start coding.

```txt
Agent run
  ↓
Load repo environment profile
  ↓
Start sandbox from saved image/snapshot
  ↓
Clone repo
  ↓
Run setup or restore cache
  ↓
Run health checks
  ↓
Begin coding task
```

# How automatic setup discovery works

You create a special agent mode called:

```txt
Environment Setup Agent
```

Its only job is to make the repo runnable.

## Step 1: Inspect the repo

It looks at:

```txt
README.md
AGENTS.md
package.json
pnpm-lock.yaml
yarn.lock
requirements.txt
pyproject.toml
uv.lock
Cargo.toml
go.mod
Makefile
Dockerfile
docker-compose.yml
.github/workflows/*
.env.example
scripts/*
```

It extracts candidate commands:

```txt
pnpm install
pnpm test
pnpm lint
pnpm build
docker compose up -d
pytest
uv sync
make test
```

## Step 2: Generate a setup plan

The agent proposes:

```yaml
packageManager: pnpm
install:
  - corepack enable
  - pnpm install
test:
  - pnpm test
lint:
  - pnpm lint
build:
  - pnpm build
services:
  - postgres
  - redis
missingSecrets:
  - DATABASE_URL
  - GITHUB_TOKEN
```

## Step 3: Try the plan in a clean sandbox

Run it in an isolated environment.

```txt
fresh sandbox
  ↓
clone repo
  ↓
run install commands
  ↓
start services
  ↓
run validation commands
```

Validation commands matter more than install commands.

A “good” environment is not one where install succeeded. It is one where the agent can prove:

```txt
tests run
lint runs
build runs
dev server starts
repo-specific smoke check passes
```

Cursor’s post makes this same point: the environment is valuable because it lets future agents execute tools like lint, shell, and tests against a runnable base setup. ([Cursor](https://cursor.com/blog/bootstrapping-composer-with-autoinstall))

## Step 4: Let the setup agent repair failures

If `pnpm test` fails because Postgres is missing, the agent can propose:

```yaml
services:
  postgres:
    image: postgres:16
    env:
      POSTGRES_USER: app
      POSTGRES_PASSWORD: app
      POSTGRES_DB: app_test
```

If `.env` is missing, it can generate a mock `.env.local` from `.env.example`.

If S3 is expected, it can suggest MinIO.

If Redis is expected, it can add Redis.

Cursor notes that their autoinstall system may mock missing files, placeholder images, fake database tables, S3 folders, sidecar containers, MinIO configs, Docker containers, and startup scripts for long-running processes. ([Cursor](https://cursor.com/blog/bootstrapping-composer-with-autoinstall))

For your product, make this explicit and auditable.

```txt
The setup agent wants to add:
- mock DATABASE_URL
- postgres service
- redis service
- generated .env.agent.local

Approve?
```

## Step 5: Save the working profile

When validation passes, save:

```txt
environment profile
setup logs
successful commands
failed commands
generated files
required secrets
docker services
snapshot/image id
last verified commit
```

Then future runs start from that profile instead of rediscovering everything.

# The architecture

```mermaid
flowchart TD
  A[Repo Connected] --> B[Environment Setup Agent]
  B --> C[Repo Inspection]
  C --> D[Candidate Setup Plan]
  D --> E[Clean Sandbox]
  E --> F[Run Install + Services + Checks]
  F --> G{Validation Passed?}
  G -->|No| H[Repair Attempt]
  H --> E
  G -->|Yes| I[Save Environment Profile]
  I --> J[Create Snapshot / Image]
  J --> K[Future Agent Runs Use Profile]
```

# The environment object

Something like this:

```ts
type RepoEnvironmentProfile = {
  id: string;
  tenantId: string;
  repoId: string;

  name: string; // "default", "staging", "test", "production-like"

  baseImage: string; // "agent-fullstack-node22-python312"
  snapshotId?: string;

  packageManager?: "pnpm" | "npm" | "yarn" | "uv" | "poetry" | "pip" | "cargo" | "go";

  commands: {
    install: string[];
    setup: string[];
    test: string[];
    lint: string[];
    build: string[];
    start: string[];
    smoke: string[];
  };

  services: {
    name: string;
    image: string;
    ports?: string[];
    env?: Record<string, string>;
  }[];

  files: {
    path: string;
    purpose: "mock_env" | "config" | "startup_script";
    content: string;
    generatedByAgent: boolean;
  }[];

  requiredSecrets: {
    name: string;
    required: boolean;
    description?: string;
    fallbackMock?: string;
  }[];

  validation: {
    status: "unknown" | "passing" | "failing";
    lastVerifiedCommit: string;
    lastVerifiedAt: string;
    passingCommands: string[];
    failingCommands: string[];
  };

  policy: {
    allowNetwork: boolean;
    allowedDomains: string[];
    allowMockServices: boolean;
    requireApprovalForGeneratedFiles: boolean;
  };
};
```

# Make environments per repo, but inheritable

You want inheritance like:

```txt
Org base environment
  ↓
Team environment defaults
  ↓
Repo environment profile
  ↓
Branch/session override
```

Example:

```txt
Org:
  base image = node22-python312
  network = allow npm, pypi, github
  secrets policy = redact all

Repo:
  package manager = pnpm
  install = pnpm install
  test = pnpm test
  service = postgres

Session:
  run only auth tests
```

This lets your multi-tenant system stay clean.

# What goes in your five pages

## Chat Workspace

Add cards like:

```txt
Environment check running...
Found package manager: pnpm
Detected required service: Postgres
Missing secret: DATABASE_URL
Generated mock env file
Tests passed
Environment profile saved
```

The user should be able to say:

```txt
Set up this repo for agents.
```

or:

```txt
Repair the environment.
```

## Initialization Page

Before starting a coding task, show:

```txt
Repo: acme/web-app
Environment: default
Status: verified 2 days ago
Checks: test passing, lint passing, build passing
```

If no environment exists:

```txt
No environment profile yet.
[Auto-detect setup]
```

## Diff / PR Review Page

Show whether the agent’s changes were verified in a known-good environment:

```txt
Environment: default
Snapshot: envsnap_123
Tests: passed
Build: passed
```

## Agent Rules Page

Add an **Environment Setup** tab:

```txt
Install command
Test command
Lint command
Build command
Start command
Required services
Required secrets
Allowed mocks
Network access
Setup instructions
```

This becomes your manual override when the agent guesses wrong.

## Run History Page

Store setup attempts as runs too:

```txt
Environment Setup Run #32
Repo: web-app
Result: Passing
Discovered:
  pnpm install
  pnpm test
  postgres service
  DATABASE_URL secret
```

# Make it robust with three agents

Do not use one agent for everything.

Use three roles:

```txt
1. Environment Detective
   Reads repo and proposes setup plan.

2. Environment Builder
   Executes setup in sandbox and repairs failures.

3. Environment Verifier
   Runs independent checks and decides if profile is reliable.
```

This mirrors Cursor’s “one agent defines success, the next attempts it” idea, but adapted for your product. ([Cursor](https://cursor.com/blog/bootstrapping-composer-with-autoinstall))

# The verification contract

The setup is only “good” if these pass:

```txt
install command exits 0
at least one test command exits 0
lint or build runs if available
services can start
no secrets leaked to logs
no generated file touches repo unless approved
```

Example:

```yaml
successCriteria:
  required:
    - pnpm install exits 0
    - pnpm test exits 0
  optional:
    - pnpm lint exits 0
    - pnpm build exits 0
  forbidden:
    - modify source files during setup
    - commit generated mocks
    - print secrets
```

# Self-healing environments

Cursor says they want cloud agents to report missing secrets, blocked network access, or environment blockers, then act in a self-healing way. ([Cursor](https://cursor.com/blog/cloud-agent-lessons))

You can productize that as structured environment errors:

```ts
type EnvironmentIssue =
  | {
      type: "missing_secret";
      secretName: string;
      blocking: boolean;
      suggestedFix: "add_secret" | "use_mock";
    }
  | {
      type: "missing_service";
      service: "postgres" | "redis" | "s3" | string;
      suggestedDockerImage?: string;
    }
  | {
      type: "network_blocked";
      domain: string;
      reason: string;
    }
  | {
      type: "missing_dependency";
      name: string;
      installCommand: string;
    }
  | {
      type: "unknown_command";
      command: string;
      alternative?: string;
    };
```

Then your UI can show:

```txt
Environment issue:
DATABASE_URL is missing.

Options:
[Add secret]
[Use mock Postgres]
[Skip database tests]
```

# Snapshots matter later

Once an environment passes, create a reusable snapshot.

```txt
Base image
  + installed dependencies
  + generated mock config
  + started service definitions
  + repo setup metadata
  = environment snapshot
```

Cursor mentions checkpointing, restoring, and forking VM images as part of cloud agent infrastructure. ([Cursor](https://cursor.com/blog/cloud-agent-lessons))

For your v1, you do not need perfect VM snapshotting. You can start with:

```txt
cache node_modules / package manager cache
cache Python virtualenv
save setup profile
rerun commands each time
```

Later:

```txt
provider snapshot
prewarmed sandboxes
forkable images
hibernate/resume
```

# What I would build first

Do **not** build full Cursor autoinstall.

Build this:

```txt
1. Manual environment profile editor
2. Agent-assisted setup detection
3. Clean sandbox validation run
4. Save passing setup profile
5. Show setup status in chat
6. Allow user to approve mocks/secrets/services
7. Reuse profile for coding runs
```

That gets you 80% of the value.

# Minimal v1 flow

```txt
User connects repo
  ↓
System says: No environment profile found
  ↓
User clicks: Auto-detect setup
  ↓
Environment Detective proposes:
  pnpm install
  pnpm test
  pnpm build
  needs DATABASE_URL
  ↓
Builder tries it
  ↓
Fails: DATABASE_URL missing
  ↓
UI asks:
  Add secret or use mock Postgres?
  ↓
User chooses mock Postgres
  ↓
Builder adds docker service + .env.agent.local
  ↓
Verifier runs pnpm test
  ↓
Passes
  ↓
Save profile
  ↓
Future coding agents start from this profile
```

# The simplest durable model

```txt
repo_environment_profiles
  id
  tenant_id
  repo_id
  name
  base_image
  setup_instructions_md
  install_commands
  test_commands
  lint_commands
  build_commands
  start_commands
  required_secrets
  services_json
  generated_files_json
  status
  last_verified_commit
  last_verified_at

environment_setup_runs
  id
  tenant_id
  repo_id
  profile_id
  status
  logs_artifact_id
  proposed_changes_json
  created_at

environment_issues
  id
  tenant_id
  setup_run_id
  issue_type
  payload_json
  status
```

# The big product insight

Your agents should not just run against repos.

They should run against:

```txt
Repo + Environment Profile + Secrets + Policy + Snapshot
```

So a coding run contract becomes:

```txt
Run task:
  repo = acme/web-app
  branch = main
  environment = default
  snapshot = latest passing
  policy = repo agent rules
  secrets = staging allowed secrets
```

That is how you make background agents reliable across tenants and repos.

---

**Sources:**

- [What we’ve learned building cloud agents · Cursor](https://cursor.com/blog/cloud-agent-lessons)

## Prompt:
6/2/2026, 3:20:20 AM

Is there a way to ensure API keys are provided to the agent at runtime for different vendors?

- Docker: how can I ensure the keys are passed to the agent?
- Modal: how can I initialize it, supply the keys, and complete the setup?
- Daytona: how would that work?

I’m also curious how to make sure all user preferences are incorporated.

## Response:
6/2/2026, 3:20:25 AM

> **Browsing for Modal Daytona docs and Docker secrets**
>
> [Environment variables | Modal Docs](https://modal.com/docs/guide/environment_variables)
> [Sandboxes | Daytona](https://www.daytona.io/docs/en/sandboxes/)
> [Manage sensitive data with Docker secrets | Docker Docs](https://docs.docker.com/engine/swarm/secrets/)
> [Secrets and Environment Configuration | modal-labs/modal-examples ...](https://deepwiki.com/modal-labs/modal-examples/3.5-secrets-and-environment-configuration)
> [daytona · PyPI](https://pypi.org/project/daytona/)
> [Docker Env Variables: ENV, ARG & Runtime — env.dev](https://env.dev/guides/docker-env-variables)
> [Modal - Sandbox Agent SDK](https://sandboxagent.dev/docs/deploy/modal)
> [Environment Variables and Secrets - Luca Nerlich](https://lucanerlich.com/docker/beginners-guide/environment-and-secrets/)
> [modal-client/js/examples/sandbox-secrets.ts at main - GitHub](https://github.com/modal-labs/modal-client/blob/main/js/examples/sandbox-secrets.ts)
> [Docker Environment Variables: Complete Guide with Examples (2026)](https://securebin.ai/blog/docker-environment-variables-guide/)
> [Modal Sandbox: Using Modal for AI Agent Code Execution (2026)](https://www.morphllm.com/modal-sandbox)
> [DaytonaSandboxOptions | @langchain/daytona](https://reference.langchain.com/javascript/langchain-daytona/types/DaytonaSandboxOptions)
> [How to Pass Build Arguments and Environment Variables in Docker](https://oneuptime.com/blog/post/2026-01-06-docker-build-args-env-variables/view)
> [4 Secrets – Modal Examples](https://wesslen.github.io/modal-examples/04_secrets.html)
> [Daytona: Safe Coding Sandboxes for AI Agent Workflows](https://tutorial.theaibuilders.dev/tutorials/Frameworks/daytona_sandbox_tutorial)
> [How to Pass Environment Variables to Docker Containers: Securely Access ...](https://www.tutorialpedia.org/blog/how-do-i-pass-environment-variables-to-docker-containers/)
> [New in Claude Managed Agents: self-hosted sandboxes and MCP tunnels ...](https://claude.com/blog/claude-managed-agents-updates)
> [Secrets Revealed in Container Images: An Internet-wide Study on Occurrence and Impact](https://arxiv.org/abs/2307.03958)
>
> **Clarifying design and vendor credentials**
>
> I need to provide a well-researched answer with up-to-date citations. I'll reference various technical docs and clarify what "different vendors" means—likely referring to LLM vendor or tool vendor credentials. It's important to discuss design aspects about credentials provided to agents at runtime without revealing sensitive data. I'll look for Modal-specific secrets documentation.
>
> **Clarifying Modal Secrets and Vendor Credentials**
>
> [modal.Secret | Modal Docs](https://modal.com/docs/reference/modal.Secret)
> [Documentation · Daytona](https://www.daytona.io/docs/en/)
> [Sandboxes | Modal Docs](https://frontend.modal.com/docs/guide/sandboxes)
>
> **Ensuring API keys are provided at runtime**
>
> The question asks about ensuring API keys are provided to an agent at runtime. I should mention not to put keys in a Dockerfile, but instead use environment variables or secrets. For Docker, either use `--env-file` or `--secret`, depending on the environment. For Modal, I need to check if the Sandbox class supports secrets properly.
>
> **Searching best practices for API key management in Docker**
>
> [modal.Sandbox | Modal Docs](https://modal.com/docs/reference/modal.Sandbox)
> [Sandboxes | Modal Docs](https://frontend.modal.com/docs/guide/sandboxes)
> [Sandbox | Daytona](https://www.daytona.io/docs/en/python-sdk/sync/sandbox/)
>
> **Citing Docker official documentation**
>
> I should look into the official Docker documentation to provide accurate information, especially around environment variables and Docker setups. I'll check if there is any new or specific guidance on how to open or work with Docker environments properly. Making sure the details are up-to-date is key!
>
> **Searching for Docker official resources and environment setup**
>
> [docker container run | Docker Docs](https://docs.docker.com/reference/cli/docker/container/run/)
> [Docker Env Variables: ENV, ARG & Runtime — env.dev](https://env.dev/guides/docker-env-variables)
> [How do I pass environment variables to Docker containers?](https://stackoverflow.com/questions/30494050/how-do-i-pass-environment-variables-to-docker-containers)
> [Environment Variables and Configuration | docker-library/docs | DeepWiki](https://deepwiki.com/docker-library/docs/7.1-environment-variables-and-configuration)
> [Docker Env Vars in Practice - DEV Community](https://dev.to/spacelift/how-to-run-environment-variables-in-a-docker-container-31ie)
> [Environment Variables and Secrets - Luca Nerlich](https://lucanerlich.com/docker/beginners-guide/environment-and-secrets/)
> [How to Pass Build Arguments and Environment Variables in Docker](https://oneuptime.com/blog/post/2026-01-06-docker-build-args-env-variables/view)
> [Docker ARG, ENV and .env - a Complete Guide - vsupalov.com](https://vsupalov.com/docker-arg-env-variable-guide/)
> [Multiple Methods for Setting Environment Variables in Docker …](https://sqlpey.com/docker/multiple-methods-for-setting-environment-variables-in-docker-containers/)
> [Docker Run with Environment Variables - GeeksforGeeks](https://www.geeksforgeeks.org/devops/docker-run-with-environment-variables/)
> [Passing Environment Variables to Docker Containers - Baeldung](https://www.baeldung.com/ops/docker-container-environment-variables)
>
> Thought for 21s

Yes. The pattern is:

```txt
Tenant secret store
  ↓
Run-specific secret resolver
  ↓
Provider-specific injection
  ↓
Agent reads normalized env vars
  ↓
Agent reports only secret references, never values
```

The agent should not know whether the key came from Docker, Modal, Daytona, or later Kubernetes. It should only see a normalized runtime contract:

```txt
OPENAI_API_KEY or MODEL_PROXY_TOKEN
GITHUB_TOKEN
RUN_TOKEN
CONTROL_PLANE_URL
AGENT_PREFS_PATH
REPO_ENVIRONMENT_PATH
```

## The main rule

Do **not** bake API keys into your Dockerfile or sandbox snapshots. Docker supports runtime environment injection with `--env` and `--env-file`, and Modal/Daytona both have their own runtime configuration paths. Docker’s own `docker run` reference includes `--env` for setting environment variables and `--env-file` for reading them from a file. ([Docker Documentation](https://docs.docker.com/reference/cli/docker/container/run/?utm_source=chatgpt.com))

Use this flow instead:

```txt
1. User stores vendor keys in your encrypted tenant secret store.
2. User starts an agent run.
3. Control plane resolves which secrets are allowed for that run.
4. Control plane creates a short-lived run contract.
5. Provider adapter injects only the required runtime secrets.
6. Agent validates required keys on boot.
7. Agent streams back events with secret redaction.
```

---

# 1. Docker: passing keys to the agent

For local Docker or your own container runner, you have three practical options.

## Option A: runtime environment variables

Simple development version:

```bash
docker run --rm \
  --env OPENAI_API_KEY="$OPENAI_API_KEY" \
  --env GITHUB_TOKEN="$GITHUB_TOKEN" \
  --env RUN_TOKEN="$RUN_TOKEN" \
  --env CONTROL_PLANE_URL="https://api.yourapp.com" \
  your-agent-image:latest
```

Better version:

```bash
docker run --rm \
  --env-file /tmp/agent-run-123.env \
  your-agent-image:latest
```

That `.env` file should be generated per run, chmodded tightly, and deleted after container startup or run completion.

## Option B: mounted secret file

Better than plain env vars when you control the host:

```bash
docker run --rm \
  --mount type=bind,source=/secure/run-123/secrets.json,target=/run/agent/secrets.json,readonly \
  --env AGENT_SECRETS_PATH="/run/agent/secrets.json" \
  your-agent-image:latest
```

Then the agent reads:

```ts
const secrets = JSON.parse(fs.readFileSync(process.env.AGENT_SECRETS_PATH!, "utf8"));
```

This is nice because you can pass structured secrets:

```json
{
  "model": {
    "provider": "openai",
    "keyRef": "secret_openai_default",
    "env": "OPENAI_API_KEY"
  },
  "github": {
    "tokenRef": "github_installation_token"
  }
}
```

## Option C: model proxy token only

This is my recommendation.

Do **not** give the sandbox the real OpenAI key. Give it:

```txt
MODEL_PROXY_TOKEN=run_proxy_abc
```

Then:

```txt
Agent → your model proxy → OpenAI
```

This keeps your OpenAI key or tenant BYOK out of the sandbox entirely. It also lets you meter usage, enforce model policy, redact logs, and later switch between your OpenAI account and tenant-provided keys without changing the agent image.

For Docker v1:

```bash
docker run --rm \
  --env RUN_TOKEN="$RUN_TOKEN" \
  --env MODEL_PROXY_TOKEN="$MODEL_PROXY_TOKEN" \
  --env CONTROL_PLANE_URL="https://api.yourapp.com" \
  your-agent-image:latest
```

---

# 2. Modal: initialize, supply keys, complete setup

Modal has first-class Secrets. Their docs describe `modal.Secret` as a secure way to provide credentials to containers, and secrets can be created from the dashboard, CLI, or programmatically. They are exposed as environment variables inside the running container. ([Modal](https://modal.com/docs/reference/modal.Secret?utm_source=chatgpt.com))

A Modal app/function pattern looks like:

```python
import modal

app = modal.App("agent-runner")

image = (
    modal.Image.debian_slim()
    .pip_install("openai", "httpx", "pydantic")
)

agent_secrets = modal.Secret.from_name(
    "agent-runtime-secrets",
    required_keys=["RUN_TOKEN", "CONTROL_PLANE_URL", "MODEL_PROXY_TOKEN"]
)

@app.function(image=image, secrets=[agent_secrets], timeout=3600)
def run_agent(run_id: str):
    import os
    import subprocess

    env = {
        **os.environ,
        "AGENT_RUN_ID": run_id,
    }

    subprocess.run(["python", "-m", "agent_runtime"], env=env, check=True)
```

For your architecture, I would not create a permanent Modal Secret per agent run unless you need to. Instead:

```txt
Stable Modal Secret:
  PLATFORM_AGENT_BOOTSTRAP_TOKEN

Per-run values:
  passed as function args or fetched from your control plane after auth
```

So the Modal function starts with a stable bootstrap identity, then calls your control plane:

```txt
Modal function starts
  ↓
authenticates to your control plane
  ↓
fetches signed run contract
  ↓
receives short-lived model proxy token + GitHub token
  ↓
starts agent runtime
```

Modal also has Sandboxes for secure containers that can run arbitrary code, including use cases like checking out a git repo and running tests/lint commands. ([Modal](https://frontend.modal.com/docs/guide/sandboxes)) If you use Modal Sandboxes directly, your provider adapter should still follow the same rule:

```txt
Modal provider adapter
  create sandbox/function
  attach stable secret or pass short-lived run token
  agent fetches remaining secrets just-in-time
  stream events back
```

Modal also supports named Environments, and their docs say each Modal Environment has its own set of Secrets, which could map nicely to your dev/staging/prod split if you choose to mirror your environments into Modal. ([Modal](https://modal.com/docs/reference/cli/environment?utm_source=chatgpt.com))

---

# 3. Daytona: passing keys and setup

Daytona sandboxes support environment variables on the sandbox object, and Daytona’s create API supports creating sandboxes with parameters including image, resources, environment variables, and volumes. ([Daytona](https://www.daytona.io/docs/en/python-sdk/sync/sandbox/)) Daytona also supports passing environment variables when running code/commands in a sandbox. ([Daytona](https://www.daytona.io/docs/en/process-code-execution/))

The shape is:

```python
from daytona import Daytona

daytona = Daytona()

sandbox = daytona.create(
    # pseudocode: exact params depend on the SDK object you use
    params={
        "image": "your-agent-image:latest",
        "env": {
            "RUN_TOKEN": run_token,
            "CONTROL_PLANE_URL": "https://api.yourapp.com",
            "MODEL_PROXY_TOKEN": model_proxy_token,
        },
        "labels": {
            "tenant_id": tenant_id,
            "run_id": run_id,
        },
    }
)

sandbox.process.execute_command(
    "python -m agent_runtime",
    env={
        "AGENT_RUN_ID": run_id
    }
)
```

For Daytona, I’d use snapshots for dependencies and environment setup, but not for secrets. Daytona docs describe snapshots as a way to capture a fully configured environment with installed packages and configuration, and note that sandboxes have their own network stack and firewall rules. ([Daytona](https://www.daytona.io/docs/en/sandboxes/?utm_source=chatgpt.com))

So:

```txt
Snapshot contains:
  OS packages
  language runtimes
  repo setup tools
  agent runtime
  cached dependencies maybe

Runtime injection contains:
  RUN_TOKEN
  MODEL_PROXY_TOKEN
  GITHUB_TOKEN or GitHub token ref
  tenant/repo/environment IDs
```

Do **not** snapshot a sandbox after injecting real API keys unless you are certain they are removed first.

---

# The safest universal pattern

Use a **two-stage secret delivery** model.

## Stage 1: provider bootstrap

The provider gets only enough to start the agent:

```txt
RUN_TOKEN
CONTROL_PLANE_URL
RUN_ID
TENANT_ID
```

## Stage 2: just-in-time secret fetch

The agent calls your control plane:

```http
POST /internal/agent-runs/{runId}/bootstrap
Authorization: Bearer RUN_TOKEN
```

Your control plane returns:

```json
{
  "runContract": {
    "repo": "acme/web-app",
    "branch": "main",
    "environment": "staging",
    "allowedPaths": ["src/**", "tests/**"]
  },
  "model": {
    "mode": "proxy",
    "baseUrl": "https://api.yourapp.com/model-proxy",
    "token": "model_proxy_run_abc"
  },
  "github": {
    "token": "ghs_short_lived_installation_token"
  },
  "preferences": {
    "path": "/runtime/preferences.json"
  }
}
```

Then the agent writes local runtime files:

```txt
/runtime/run-contract.json
/runtime/preferences.json
/runtime/policies.md
```

This way Docker, Modal, and Daytona only need to pass one short-lived bootstrap credential.

---

# How to incorporate user preferences

Treat preferences as another scoped runtime input, not as random prompt text.

Use scopes:

```txt
Platform defaults
  ↓
Tenant/org preferences
  ↓
Team preferences
  ↓
Repo preferences
  ↓
Environment preferences
  ↓
User preferences
  ↓
Session overrides
```

Examples:

```json
{
  "codingStyle": {
    "preferSmallDiffs": true,
    "avoidLargeRefactors": true,
    "writeTestsFirst": false
  },
  "prStyle": {
    "defaultDraftPr": true,
    "includeRiskSection": true,
    "includeTestPlan": true
  },
  "agentBehavior": {
    "askBeforeAddingDependencies": true,
    "askBeforeTouchingMigrations": true,
    "autoRunTests": true
  },
  "commands": {
    "preferredTestCommand": "pnpm test",
    "preferredLintCommand": "pnpm lint"
  }
}
```

At run start, resolve preferences the same way you resolve secrets:

```txt
Preference Resolver
  tenant defaults
  team overrides
  repo preferences
  user preferences
  session overrides
  ↓
final merged preferences
```

Then include them in the run contract:

```json
{
  "preferences": {
    "preferSmallDiffs": true,
    "defaultPrMode": "draft",
    "requireApprovalForDependencyChanges": true,
    "testCommand": "pnpm test"
  }
}
```

In the agent prompt, include a short rendered version:

```md
## User and Repo Preferences

- Prefer small, reviewable diffs.
- Open draft PRs unless explicitly told otherwise.
- Ask before adding dependencies.
- Use `pnpm test` as the default test command.
- Include a risk section and test plan in PR descriptions.
```

In the UI, make preferences visible on the Agent Rules page and on the run context panel:

```txt
Active preferences for this run
  Source: Org default + Repo override + User override
  Small diffs: on
  Draft PRs: on
  Ask before dependencies: on
```

---

# Practical design I’d choose

Use this normalized architecture:

```txt
Control Plane
  owns secrets, preferences, policies, environments

Provider Adapter
  Docker / Modal / Daytona
  only knows how to launch compute

Agent Runtime
  starts with RUN_TOKEN
  fetches run contract
  reads normalized env/preferences
  streams events back

Model Proxy
  owns OpenAI key or tenant BYOK
  sandbox receives only MODEL_PROXY_TOKEN
```

## Provider-specific injection

```txt
Docker
  pass RUN_TOKEN and CONTROL_PLANE_URL via --env or mounted secret file

Modal
  use Modal Secret for stable bootstrap values, or pass run_id as arg and fetch run contract from control plane

Daytona
  create sandbox with env containing RUN_TOKEN and CONTROL_PLANE_URL, or pass env per command execution
```

## Secret safety checklist

```txt
Never put API keys in Dockerfile ENV.
Never put API keys in image layers.
Never put API keys in snapshots.
Never put API keys in run events.
Never print env vars in terminal logs.
Redact known secret values and secret-looking strings.
Use short-lived GitHub installation tokens.
Prefer model proxy tokens over raw OpenAI keys.
Expire run tokens quickly.
Destroy or revoke tokens when run ends.
```

The biggest upgrade is **model proxy token instead of raw model vendor key**. That one design lets you use your own OpenAI account today, tenant BYOK tomorrow, and multiple providers later without exposing long-lived vendor keys directly inside every sandbox.

---

**Sources:**

- [docker container run | Docker Docs](https://docs.docker.com/reference/cli/docker/container/run/?utm_source=chatgpt.com)
- [modal.Secret | Modal Docs](https://modal.com/docs/reference/modal.Secret?utm_source=chatgpt.com)
- [Sandboxes | Modal Docs](https://frontend.modal.com/docs/guide/sandboxes)
- [Sandbox | Daytona](https://www.daytona.io/docs/en/python-sdk/sync/sandbox/)

## Prompt:
6/2/2026, 3:24:00 AM

And people can also set a base Docker image that we could have on top of our own images?

## Response:
6/2/2026, 3:24:04 AM

Yes — and this is probably the right model.

You want to support **custom repo environments**, but still keep your own **agent runtime layer** consistent.

There are two main approaches.

# Option 1: User base image + your agent layer

This means the customer chooses the base image:

```dockerfile
FROM node:22-bookworm

# Your platform adds the agent runtime on top
COPY agent-runtime /opt/agent-runtime
RUN install-agent-dependencies

ENTRYPOINT ["/opt/agent-runtime/start"]
```

Conceptually:

```txt
Customer base image
  + your agent runtime
  + run contract
  + repo checkout
  + runtime secrets
```

This is good when the repo needs a very specific environment.

Examples:

```txt
node:22-bookworm
python:3.12
oven/bun
rust
golang
custom company image
```

Best for:

```txt
"Use our exact app runtime."
"This repo needs special packages."
"We already have a Docker image for CI."
```

Downside: you need to verify their image is safe enough to run.

---

# Option 2: Your base image + user setup layer

This means you own the base image:

```dockerfile
FROM yourcompany/agent-node-python:latest

# User-defined setup
RUN apt-get update && apt-get install -y libvips
RUN pnpm install
```

Conceptually:

```txt
Your trusted agent image
  + user setup commands
  + repo checkout
  + runtime secrets
```

This is better for v1.

Best for:

```txt
Most repos
Fast setup
More predictable debugging
Simpler security model
```

Downside: it might not support every weird repo.

---

# Option 3: Two-image model

This is the cleanest long-term design.

```txt
Agent sidecar image
  runs your control/runtime process

Workspace image
  runs the user's repo environment
```

Architecture:

```txt
┌────────────────────────────────────────────┐
│ Sandbox                                    │
│                                            │
│  Agent Runtime Container                   │
│    - talks to control plane                │
│    - calls OpenAI/model proxy              │
│    - coordinates tools                     │
│                                            │
│  Workspace Container                       │
│    - user base image                       │
│    - repo checkout                         │
│    - tests/builds/dev server               │
│                                            │
└────────────────────────────────────────────┘
```

This is more complex, but safer and cleaner.

The agent runtime stays consistent. The user environment can be anything.

For v1, I would **not** start here unless your sandbox provider makes multi-container environments easy.

---

# My recommendation

Start with:

```txt
Your base image + user setup layer
```

Then later support:

```txt
User base image + your agent layer
```

Then much later:

```txt
Agent sidecar + workspace container
```

## V1 environment model

Let users configure:

```txt
Base image
Install commands
Setup commands
Test commands
Build commands
Required services
Required secrets
Allowed network domains
```

Example:

```json
{
  "baseImage": "node:22-bookworm",
  "installCommands": [
    "corepack enable",
    "pnpm install"
  ],
  "testCommands": [
    "pnpm test"
  ],
  "buildCommands": [
    "pnpm build"
  ],
  "services": [
    {
      "name": "postgres",
      "image": "postgres:16"
    }
  ]
}
```

Your system turns that into a generated runtime image or snapshot.

---

# Important distinction

There are two different “base images”:

```txt
Agent runtime image
  Your code, agent loop, communication, model access, event streaming

Workspace environment image
  User dependencies, language runtime, repo tooling
```

Do not mix these too early.

If you put everything in one image, that is fine for v1, but architect as if these are separate concepts.

---

# Safer build flow

When a tenant provides a base image:

```txt
1. User selects image
2. System pins image by digest
3. System scans image
4. System builds an agent-compatible derived image
5. System runs environment verification
6. User approves the profile
7. Future agent runs use that verified image/snapshot
```

Example:

```txt
node:22-bookworm
  ↓ pin digest
node:22-bookworm@sha256:abc123
  ↓ add agent runtime
tenant-env-web-app:v1
  ↓ verify pnpm test/build
env-profile passing
```

Avoid unpinned tags in production:

```txt
Bad:
node:latest

Better:
node:22-bookworm@sha256:...
```

---

# Generated Dockerfile pattern

Your platform could generate this:

```dockerfile
ARG USER_BASE_IMAGE=node:22-bookworm
FROM ${USER_BASE_IMAGE}

USER root

RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    curl \
    bash \
    ca-certificates \
    jq \
    ripgrep \
    && rm -rf /var/lib/apt/lists/*

RUN useradd -m -s /bin/bash agent || true

COPY agent-runtime /opt/agent-runtime
RUN chmod +x /opt/agent-runtime/start

WORKDIR /workspace

USER agent

ENTRYPOINT ["/opt/agent-runtime/start"]
```

Then at runtime:

```txt
RUN_TOKEN
CONTROL_PLANE_URL
MODEL_PROXY_TOKEN
REPO_ENVIRONMENT_PROFILE
```

are injected dynamically.

---

# What users should be able to configure

On the **Agent Rules / Environment Setup** page:

```txt
Base Image
  node:22-bookworm

Package Manager
  pnpm

Install Commands
  corepack enable
  pnpm install

Test Commands
  pnpm test

Build Commands
  pnpm build

Services
  postgres:16
  redis:7

Secrets
  DATABASE_URL
  OPENAI_API_KEY / model provider key if BYOK

Network Policy
  npm registry
  GitHub
  selected APIs

Image Policy
  require pinned digest
  allow public images
  allow private registry images
```

---

# For private images

Customers may want:

```txt
ghcr.io/acme/web-agent-base
registry.gitlab.com/acme/internal-node
123456789.dkr.ecr.us-east-1.amazonaws.com/app-base
```

You need registry credentials as secrets:

```txt
RegistryCredential
  tenant_id
  registry_url
  username
  password/token
  scope
```

Then your builder/provider pulls the image using those credentials.

Do not expose registry credentials to the agent unless needed.

---

# Security rules

Custom base images are powerful but risky.

You need guardrails:

```txt
Only run one tenant per sandbox
Never reuse dirty custom-image sandboxes across tenants
Pin image digests
Scan images before use
Disallow privileged containers
Disallow host mounts
Restrict network egress
Inject secrets only at runtime
Delete secrets after run
Redact env vars from logs
Keep agent runtime separate from repo code where possible
```

Also avoid letting user images override your agent entrypoint silently. Treat their image as the environment, but your platform controls how the agent starts.

---

# Best product abstraction

Call it an **Environment Profile**, not just a Docker image.

```txt
Environment Profile
  Base image
  Setup commands
  Services
  Secrets
  Network policy
  Validation checks
  Snapshot
```

The Docker image is only one part.

The agent run should say:

```txt
Run this task using:
  repo = acme/web
  environment = node-22-postgres
  snapshot = last passing
  secrets = staging
  policy = repo rules
```

That gives you flexibility to support Docker, Modal, Daytona, Kubernetes, or anything else later.

---

# Short answer

Yes. Let users set a base Docker image, but wrap it in your own **verified environment profile** system.

For v1:

```txt
Use your trusted agent image
+ user setup commands
+ optional base image selection
+ runtime secret injection
+ environment verification
```

For later:

```txt
User base image
+ your agent runtime layer
+ image scanning
+ digest pinning
+ snapshots
```

Long term:

```txt
Agent runtime sidecar
+ separate user workspace container
```

That gives users flexibility without letting custom Docker images destroy your multi-tenant safety model.

## Prompt:
6/2/2026, 3:27:11 AM

1. Can you write a summary, a full multi-file summary, and zip it up so I can put it inside another directory?
2. Could you create a prompt so I can extract that zip file and have an agent run through my entire codebase to get a general, not implementation-specific understanding of the architecture that I have? It’ll probably be with a fan-out of multiple agents, but it would be something that you know I could just do and then create a bunch of docs in Markdown and also create a report for you so you can see where I went wrong. I have something that works, but it’s kind of iffy, so I don’t know how I feel about it.

## Response:
6/2/2026, 3:27:13 AM

> **Creating summary and package for user**
>
> User's asking for a zip package of markdown files with a summary and prompts. I’ll craft the multi-file summary and zip it up. No need to use a specific skill here, just creating files and packaging them. I’ll include all required architecture info for context, like the agent product, storage, and environment setup.
>
> **Creating ZIP package of documentation**
>
> I’ll generate a directory of markdown files like README, architecture-summary, agent-runtime-provider, and more, then zip them up. I'll keep things focused on conceptual info, no citations required. The files will not need any web references or search functions. I’ll create the artifact in a container, then provide access via a sandbox link.
>
> **Creating zip with summary documentation and prompts**
>
>
> **Creating manageable content files**
>
> I’ll create the necessary files with bash and use "cat" to write multiple pieces of content. The content will be thorough, but I’ll make sure it stays manageable so it’s easy for the user to digest and work with. I’ll focus on clarity and structure.
>
> **Creating background agent architecture documentation**
>
>
> **Creating product and control plane documentation**
>
>
> **Creating runtime and secrets documentation**
>
>
> **Creating environment and storage documentation files**
>
>
> **Creating eval and roadmap files**
>
>
> **Creating final prompt and draft inclusion**
>
> Since the user requested a prompt and we’re including it in the zip, I may need to use a writing block for a reusable draft. The final response can provide a brief mention with a link, including the prompt inside the artifact. The writing block ensures clarity, but isn’t strictly necessary. I’ll ensure the prompt is clear, concise, and linked appropriately.
>
> **Creating prompt files for architecture review**
>
>
> **Zipping background agent architecture package**
>
>
> Thought for 3m 1s

I’ll package this as a small Markdown documentation bundle: architecture summaries, page/product notes, runtime/provider notes, and a reusable prompt for sending an agent through your codebase.

Done — I created the multi-file Markdown summary bundle and zipped it up.

Download it here:

[background-agent-architecture-pack.zip](sandbox:/mnt/data/background-agent-architecture-pack.zip)

It includes:

```txt
README.md
00-executive-summary.md
01-product-pages.md
02-multi-tenant-control-plane.md
03-agent-runtime-and-providers.md
04-secrets-byok-and-preferences.md
05-environments-and-docker-images.md
06-storage-memory-policies-skills.md
07-evals.md
08-build-roadmap.md
prompts/codebase-architecture-review-prompt.md
prompts/fanout-agent-plan.md
templates/architecture-report-template.md
```

Here’s the short prompt you can use after extracting it:

**standard: **

Extract `background-agent-architecture-pack.zip` into this repository.

Then read the architecture pack first, especially the README and the numbered Markdown files.

After that, inspect the entire codebase and create a general, non-implementation-specific architecture review. Do not make large code changes. Your goal is to understand what exists, map the architecture, compare it to the intended background-agent architecture, and identify risks, gaps, and next steps.

Use the main prompt at:

`background-agent-architecture-pack/prompts/codebase-architecture-review-prompt.md`

Create your output docs under:

`docs/agent-architecture-review/`

Use the included report template at:

`background-agent-architecture-pack/templates/architecture-report-template.md`

If possible, fan out the review across multiple specialist agents using:

`background-agent-architecture-pack/prompts/fanout-agent-plan.md`

The final output should include a concise `final-report.md` that explains what is working, what feels iffy, where the architecture diverges from the intended multi-tenant agent platform, and what should be fixed first.

## Prompt:
6/2/2026, 3:32:41 AM

It should go in the docs/design directory. We design the prompt so it doesn't make my codebase any messier than it already is.

## Response:
6/2/2026, 3:32:47 AM

> **Planning zip file modification and review**
>
> I need to adjust the existing zip file and maybe create a new one as the user requested. It sounds like a file creation task, not requiring specific formats like docx or PDF. I’ll use a container to modify the zip and check its contents, ensuring it's ready with updates and the final sandbox link.
>
> **Inspecting and listing contents of zip artifact**
>
>
> **Inspecting and editing files for user request**
>
> I need to check the files and possibly edit them by moving them into the docs/design directory. I'll use a container to copy the directory and might need to replace paths using tools like sed or perl. I'll also review the prompt to adjust accordingly.
>
> **Inspecting and modifying files with sed**
>
>
> **Inspecting and modifying files**
>
>
> **Preparing zip with adjusted files and prompts**
>
> I need to update the paths and possibly create a top-level directory as docs/design/background-agent-architecture-pack. I’ll re-zip the contents, modify the README, and make sure everything points to the new locations under docs/design. I'll also consider if a safety file or a short prompt in the writing block is needed.
>
> Thought for 1m 14s

I’ll revise the bundle so extraction at the repo root only creates files under `docs/design/`, and I’ll tighten the review prompt so the agent is explicitly read-only outside that folder.

Updated. The new zip extracts cleanly into:

```txt
docs/design/background-agent-architecture-pack/
```

And the review prompt now tells the agent to write output only into:

```txt
docs/design/agent-architecture-review/
```

It also explicitly blocks source-code edits, package installs, migrations, formatters, generators, config changes, and anything outside the docs/design review folder.

Download the updated bundle:

[background-agent-design-docs-pack.zip](sandbox:/mnt/data/background-agent-design-docs-pack.zip)

Use this prompt after extracting it at your repo root:

**standard: **

Extract `background-agent-design-docs-pack.zip` at the root of this repository.

It should create:

`docs/design/background-agent-architecture-pack/`

Then read:

`docs/design/background-agent-architecture-pack/prompts/codebase-architecture-review-prompt.md`

Follow that prompt exactly.

Important: do not modify source code, app files, package files, schemas, migrations, config files, Docker files, or existing docs outside the allowed review folder.

All generated review output must go only in:

`docs/design/agent-architecture-review/`

Create the final architecture review report at:

`docs/design/agent-architecture-review/final-report.md`

## Prompt:
6/2/2026, 3:34:43 AM

You suggested that I use my own model system. Hypothetically, if I were to use LiteLLM, which seems like a very promising project, how would a person store their secrets in the system? How would that interact with LiteLLM? I could still send one URL, but it’s very clear where everything's coming from. How would I set it up with LiteLLM?

They place provider keys into my system. I securely store them, and at the start of a process with the background agent, the agent runs using my LiteLLM system, which has all of their keys synchronized.

There are a lot of things with the Secrets Manager that I don’t quite understand yet, but it doesn’t matter. I’ll be able to iterate through this, which is pretty nice.

## Response:
6/2/2026, 3:34:44 AM

> **Browsing official LiteLLM documentation and architecture info**
>
> [Virtual Keys - liteLLM](https://docs.litellm.ai/docs/proxy/virtual_keys)
> [Proxy Configuration | mikeplavsky/litellm | DeepWiki](https://deepwiki.com/mikeplavsky/litellm/3.1-proxy-configuration)
> [litellm-docs/docs/proxy/virtual_keys.md at main · BerriAI ... - GitHub](https://github.com/BerriAI/litellm-docs/blob/main/docs/proxy/virtual_keys.md)
> [What are the Practices for Secret Management in Software Artifacts?](https://arxiv.org/abs/2208.11280)
>
> **Searching for LiteLLM documentation on model management**
>
> [Virtual Keys - liteLLM](https://docs.litellm.ai/docs/proxy/virtual_keys)
> [litellm-operator/docs/guide/secret-managers.md at main - GitHub](https://github.com/PalenaAI/litellm-operator/blob/main/docs/guide/secret-managers.md)
> [Proxy Configuration | mikeplavsky/litellm | DeepWiki](https://deepwiki.com/mikeplavsky/litellm/3.1-proxy-configuration)
> [Sync secrets from Vault to AWS Secrets Manager - HashiCorp Developer](https://developer.hashicorp.com/vault/docs/sync/awssm)
> [Virtual Keys - LiteLLM Operator](https://bbdsoftware.github.io/litellm-operator/1.1.2/user-guide/virtual-keys/)
> [Secret Managers Overview | haimaker](https://docs.haimaker.ai/docs/secret_managers/overview)
> [LiteLLM Setup: Unified Proxy for Multi-Provider LLMs](https://teachmeidea.com/litellm-setup/)
> [LiteLLM Proxy Production Tutorial: LLM Gateway in 2026](https://nerdleveltech.com/litellm-proxy-production-llm-gateway-tutorial)
> [LiteLLM Complete Guide 2025: Unify 100+ LLMs with a Single API Proxy ...](https://www.youngju.dev/blog/culture/2026-03-25-litellm-unified-llm-api-proxy-guide-2025.en)
> [litellm | Python SDK, Proxy Server (AI Gateway) to call 100+ LLM APIs ...](https://berriai.github.io/litellm/)
> [Comparative Analysis of Cryptographic Key Management Systems](https://arxiv.org/abs/2109.09905)
>
> **Explaining LiteLLM secret management options**
>
> I need to mention that LiteLLM supports an OpenAI-compatible proxy, model configuration, and secret management, possibly for enterprise use. It’s recommended to avoid syncing long-lived vendor keys directly into agents. Instead, sync to a secret manager and allow agents to use virtual keys securely. For tenants, use model aliases and metadata for extra flexibility. Secrets should be stored encrypted in your system or managed by LiteLLM.
>
> Thought for 18s

I’ll map this as a LiteLLM-as-model-gateway design: tenant keys stored in your vault, LiteLLM receives only the right key for a run, and agents call one stable OpenAI-compatible URL.

Yes. LiteLLM fits your architecture well if you treat it as your **model gateway**, not as your main secret store.

The clean pattern is:

```txt
Tenant stores provider keys in your system
  ↓
Your secret vault encrypts/version-controls them
  ↓
Your control plane creates LiteLLM model routes + virtual keys
  ↓
Background agent receives only:
    OPENAI_BASE_URL=https://llm.yourapp.com/v1
    OPENAI_API_KEY=run-scoped LiteLLM virtual key
    MODEL=coding-fast or tenant/model alias
  ↓
LiteLLM routes to the correct vendor key
```

LiteLLM’s proxy is OpenAI-compatible and supports many providers behind one API shape, so your embedded agent can keep using a single base URL even when the underlying provider is OpenAI, Anthropic, Gemini, Bedrock, Azure, etc. ([Berriai](https://berriai.github.io/litellm/?utm_source=chatgpt.com))

# The important distinction

You have **three different secrets**:

```txt
1. Tenant provider key
   Example: OPENAI_API_KEY, ANTHROPIC_API_KEY, GEMINI_API_KEY

2. LiteLLM virtual key
   Example: sk-litellm-run-abc123

3. Agent run token
   Example: run_token_123
```

The background agent should usually get only:

```txt
OPENAI_BASE_URL=https://llm.yourapp.com/v1
OPENAI_API_KEY=<LiteLLM virtual key>
MODEL=<allowed model alias>
```

It should **not** receive the tenant’s raw OpenAI or Anthropic key.

# Recommended architecture

```txt
Your App / Control Plane
  ├── Tenant secret vault
  ├── Provider key records
  ├── LiteLLM admin integration
  ├── Run-scoped virtual key creation
  └── Agent run contracts

LiteLLM Proxy
  ├── Model aliases
  ├── Provider routing
  ├── Virtual keys
  ├── Budgets / rate limits
  ├── Spend tracking
  └── Provider key access

Background Agent
  ├── talks to LiteLLM only
  ├── uses OpenAI-compatible SDK
  ├── never sees tenant provider keys
  └── streams events to your control plane
```

LiteLLM virtual keys are specifically meant to control model access, track spend, restrict access, and apply budgets/rate limits independently of the underlying provider keys. ([LiteLLM](https://docs.litellm.ai/docs/proxy/virtual_keys?utm_source=chatgpt.com))

# How tenant BYOK would work

## 1. Tenant adds provider key

In your UI:

```txt
Settings → Model Providers → Add Provider Key

Provider: OpenAI
Key name: production-openai
Secret: sk-...
Allowed scopes:
  - org-wide
  - repo: acme/web
  - environment: staging
Default models:
  - gpt-4.1
  - gpt-4.1-mini
```

Your DB stores metadata:

```txt
provider_keys
  id
  tenant_id
  provider
  display_name
  secret_ref
  status
  created_by
  created_at
  last_validated_at
```

Your vault stores the encrypted key:

```txt
secret_ref = tenant/acme/providers/openai/production-openai/v3
```

Do not store the raw key in normal database columns.

---

## 2. Your system registers a LiteLLM model route

You create a tenant-specific model alias, for example:

```txt
acme/coding-primary
acme/coding-cheap
acme/reviewer
```

LiteLLM supports `config.yaml` model lists where each model alias maps to provider-specific parameters such as model name, API key, and API base. It also supports adding models through the `/model/new` API without restarting the proxy. ([LiteLLM](https://docs.litellm.ai/docs/proxy/configs?utm_source=chatgpt.com))

Conceptually:

```yaml
model_list:
  - model_name: acme/coding-primary
    litellm_params:
      model: openai/gpt-4.1
      api_key: os.environ/ACME_OPENAI_KEY
```

But in your product, do not manually maintain one giant YAML forever. Start simple, then move toward dynamic model registration.

---

## 3. At agent run start, create a run-scoped LiteLLM virtual key

When a background agent starts:

```txt
POST /agent-runs
  tenant = acme
  repo = acme/web
  model = acme/coding-primary
```

Your control plane creates a LiteLLM virtual key with:

```txt
allowed models:
  - acme/coding-primary

metadata:
  tenant_id = acme
  run_id = run_123
  repo_id = repo_456
  environment_id = staging

budget:
  max spend for this run

expiry:
  1 hour or run duration
```

Then the agent receives:

```txt
OPENAI_BASE_URL=https://llm.yourapp.com/v1
OPENAI_API_KEY=sk-litellm-run-123
OPENAI_MODEL=acme/coding-primary
```

LiteLLM virtual keys can be generated with allowed models, aliases, durations, and spend tracking, and LiteLLM can track spend at key, user, and team levels. ([LiteLLM](https://docs.litellm.ai/docs/proxy/virtual_keys?utm_source=chatgpt.com))

# The agent experience

Inside the sandbox, the agent only knows this:

```ts
const client = new OpenAI({
  baseURL: process.env.OPENAI_BASE_URL,
  apiKey: process.env.OPENAI_API_KEY,
});

await client.chat.completions.create({
  model: process.env.OPENAI_MODEL,
  messages,
});
```

So from the agent’s perspective:

```txt
One URL
One API key
One model name
```

From your control plane’s perspective:

```txt
Tenant acme
Run run_123
Repo acme/web
Provider OpenAI
Provider key secret version v3
LiteLLM virtual key sk-litellm-run-123
Model alias acme/coding-primary
```

That gives you the “one URL, but clear where everything came from” property.

# How to store secrets

You have three good options.

## Option A: Your vault is source of truth, LiteLLM gets synced keys

This matches what you described.

```txt
Your Secret Store
  ↓ sync/update
LiteLLM model route
  ↓ uses key
Agent virtual key
```

Good for early implementation.

Flow:

```txt
Tenant adds OpenAI key
  ↓
You encrypt it in your vault
  ↓
You configure LiteLLM route for that tenant/model
  ↓
You create run-scoped virtual keys for agents
```

The downside is that LiteLLM may end up with access to long-lived provider keys. That is fine if LiteLLM is part of your trusted backend, but it means LiteLLM must be treated as high-trust infrastructure.

---

## Option B: LiteLLM reads from external secret manager

LiteLLM has documented support for reading secrets from secret managers such as AWS Secrets Manager, Azure Key Vault, Google Secret Manager, Hashicorp Vault, CyberArk Conjur, and others, although the LiteLLM docs label this secret-manager integration as an Enterprise feature. ([LiteLLM](https://docs.litellm.ai/docs/secret?utm_source=chatgpt.com))

The shape is:

```txt
AWS Secrets Manager / Vault / Azure Key Vault
  ↓
LiteLLM reads provider key at runtime
  ↓
LiteLLM routes model call
```

Example idea:

```yaml
model_list:
  - model_name: acme/coding-primary
    litellm_params:
      model: openai/gpt-4.1
      api_key: os.environ/ACME_OPENAI_KEY

general_settings:
  key_management_system: aws_secret_manager
```

This is cleaner because LiteLLM can resolve secrets from a proper secret manager instead of you pushing plaintext into config.

---

## Option C: Your own model proxy sits in front of LiteLLM

This is the most controlled but more work.

```txt
Agent
  ↓
Your Model Gateway
  ↓
LiteLLM
  ↓
Provider
```

Your gateway creates the request context:

```txt
tenant_id
run_id
allowed_model_alias
provider_key_ref
budget
logging policy
```

Then LiteLLM handles provider normalization.

This is attractive later if you need very tight policy enforcement, custom audit logs, request redaction, custom billing, or fallback logic.

For v1, you probably do not need this extra layer unless you want complete control.

# My recommended v1

Use:

```txt
Your encrypted secret store = source of truth
LiteLLM proxy = model gateway
LiteLLM virtual keys = per-run agent credentials
LiteLLM model aliases = tenant/provider routing
```

Do not pass raw provider keys to agents.

Do pass short-lived LiteLLM virtual keys to agents.

# Basic data model

```txt
model_provider_keys
  id
  tenant_id
  provider              openai | anthropic | gemini | bedrock | azure
  display_name
  secret_ref
  status                active | disabled | invalid
  last_validated_at
  created_by
  created_at

model_routes
  id
  tenant_id
  route_name            acme/coding-primary
  provider_key_id
  provider_model        openai/gpt-4.1
  litellm_model_name    acme/coding-primary
  status

agent_model_credentials
  id
  tenant_id
  run_id
  litellm_virtual_key_id
  allowed_models
  expires_at
  revoked_at

model_usage_events
  id
  tenant_id
  run_id
  model_route_id
  provider
  input_tokens
  output_tokens
  cost_estimate
  created_at
```

# Runtime flow

```txt
1. Tenant saves provider key
2. Your system validates the key
3. Your system stores it encrypted
4. Your system creates/updates LiteLLM model alias
5. User starts background agent run
6. Your system resolves tenant, repo, environment, model policy
7. Your system creates LiteLLM virtual key for that run
8. Agent receives LiteLLM base URL + virtual key
9. Agent calls LiteLLM
10. LiteLLM routes to correct provider key
11. LiteLLM tracks usage
12. Run ends
13. Your system revokes/blocks the virtual key
```

LiteLLM has APIs for virtual key generation and for blocking keys, which fits the “key per run, revoke after run” model. ([LiteLLM](https://docs.litellm.ai/docs/proxy/virtual_keys?utm_source=chatgpt.com))

# How to make provenance clear

Every request should carry metadata.

At run creation:

```json
{
  "tenantId": "tenant_acme",
  "runId": "run_123",
  "repoId": "repo_web",
  "environmentId": "env_staging",
  "modelRoute": "acme/coding-primary",
  "provider": "openai",
  "providerKeyRef": "secret_openai_prod_v3",
  "litellmVirtualKey": "vk_run_123"
}
```

In the UI, show:

```txt
Model
  Alias: acme/coding-primary
  Provider: OpenAI
  Tenant key: production-openai
  Secret version: v3
  Gateway: LiteLLM
  Run key: expires in 58m
```

Do not show the actual key.

# How it interacts with background agents

The run contract should include only model gateway details:

```json
{
  "model": {
    "gateway": "litellm",
    "baseUrl": "https://llm.yourapp.com/v1",
    "apiKeyRef": "run_litellm_virtual_key",
    "model": "acme/coding-primary",
    "expiresAt": "2026-06-02T12:00:00Z"
  }
}
```

The sandbox environment gets:

```txt
OPENAI_BASE_URL=https://llm.yourapp.com/v1
OPENAI_API_KEY=sk-litellm-run-abc
OPENAI_MODEL=acme/coding-primary
```

Many OpenAI-compatible clients and coding agents can work with this pattern by changing `OPENAI_BASE_URL`, `OPENAI_API_KEY`, and model alias.

# Multi-tenant isolation choices

## Shared LiteLLM proxy

```txt
One LiteLLM cluster
Many tenants
Tenant isolation through virtual keys, model aliases, metadata, teams
```

Pros:
- Simple to operate.
- Cheaper.
- Central spend tracking.
- Easier routing/fallback.

Cons:
- Requires careful permissions.
- A LiteLLM compromise affects many tenants.
- Config can get messy.

This is probably your v1.

## One LiteLLM proxy per tenant

```txt
Tenant A LiteLLM
Tenant B LiteLLM
Tenant C LiteLLM
```

Pros:
- Strong isolation.
- Easier enterprise story.
- Tenant-specific config.

Cons:
- More infrastructure.
- More cost.
- Harder upgrades.

This is probably enterprise later.

# Secrets manager confusion made simpler

You do not need to understand all secret-manager complexity on day one.

Start with this:

```txt
Your DB:
  stores secret metadata only

Your vault:
  stores encrypted provider keys

LiteLLM:
  receives/accesses provider keys only through controlled backend path

Agent:
  receives only LiteLLM virtual key
```

Then later improve the backend path:

```txt
v1: Your control plane syncs keys into LiteLLM config/routes
v2: LiteLLM reads keys from AWS Secrets Manager/Vault
v3: Per-tenant LiteLLM or enterprise isolation
```

# Practical v1 setup

```txt
LiteLLM deployment:
  - Postgres enabled
  - master key stored in your platform secrets
  - virtual keys enabled
  - spend tracking enabled
  - model aliases per tenant
  - no public admin access
```

LiteLLM uses a database-backed key management setup for virtual keys, and the docs specifically call out Postgres as part of deploying the proxy with key management. ([LiteLLM](https://docs.litellm.ai/docs/proxy/virtual_keys?utm_source=chatgpt.com))

Your app:

```txt
- Has LiteLLM admin master key
- Calls LiteLLM admin APIs server-side only
- Creates model routes
- Generates per-run virtual keys
- Blocks/revokes virtual keys when runs end
- Mirrors usage back into your own billing tables
```

Your agents:

```txt
- Never receive LiteLLM master key
- Never receive tenant provider key
- Only receive run-scoped virtual key
```

# The architecture in one diagram

```txt
Tenant UI
  → Add OpenAI/Anthropic/Gemini key
  → Your Control Plane
  → Encrypted Secret Store
  → LiteLLM Model Route

Agent Run
  → Control Plane creates run
  → Control Plane creates LiteLLM virtual key
  → Sandbox starts agent
  → Agent calls https://llm.yourapp.com/v1
  → LiteLLM authenticates virtual key
  → LiteLLM routes to tenant provider key
  → Provider returns response
  → LiteLLM tracks usage
  → Control Plane stores run/model usage
```

The main rule: **LiteLLM gets provider access; the agent gets gateway access.** That keeps BYOK manageable, makes one-URL agent configuration easy, and gives you a clean path to budgets, routing, fallback, usage tracking, and revocation.

---

**Sources:**

- [litellm | Python SDK, Proxy Server (AI Gateway) to call 100+ LLM APIs ...](https://berriai.github.io/litellm/?utm_source=chatgpt.com)
- [Virtual Keys - liteLLM](https://docs.litellm.ai/docs/proxy/virtual_keys?utm_source=chatgpt.com)

## Prompt:
6/2/2026, 3:43:27 AM

That's perfect, actually. If I use a central key, I could record and monitor all the logs, no matter what they do. I could also control spending and, at some point, handle routing and failover, and similar things. Of course, small-model routing would probably be costly, but if I do it inside the system, it can reduce costs by a lot.

For deep planning of infrastructure and related tasks, I could use models like OpenAI GPT-5.5, pushing it to the highest settings. When there are utilization needs for running a workspace, workspaces are like little programs you can use to spawn agents running inside different agents. You can send them to the right agent to determine whether something is present that we need, or to generate the workspace and then create a very intricate plan, and then have it spawn a bunch of smaller agents so I have more control. I can track and monitor everything with OTel and LiteLLM, which is beautiful, actually. I can monitor tool calls, which is great when you’re dealing with coding agents. Really good, actually. This is awesome.

## Response:
6/2/2026, 3:43:29 AM

Yes — that is the right shape.

What you’re describing is basically a **model-control-plane + agent-workspace-control-plane**.

The powerful part is that LiteLLM becomes the **model gateway**, while your system remains the **agent orchestrator**.

```txt
User / API
  ↓
Your Control Plane
  ├── tenant permissions
  ├── secrets
  ├── workspace policies
  ├── budgets
  ├── evals
  ├── routing decisions
  └── audit logs
        ↓
Workspace / Agent Runtime
        ↓
LiteLLM Gateway
  ├── model routing
  ├── virtual keys
  ├── spend limits
  ├── fallback
  ├── per-run metadata
  └── usage logging
        ↓
OpenAI / Anthropic / Gemini / local / etc.
```

The key architectural win is that **agents never call vendors directly**. They call your gateway.

That gives you:

```txt
One model URL
Run-scoped model credentials
Per-tenant budgets
Per-agent budgets
Per-workspace budgets
Provider routing
Model fallback
Usage attribution
Traceability
Tool-call observability
Policy enforcement
```

And then OTel gives you the other half:

```txt
agent run trace
  ├── planner span
  ├── repo scan span
  ├── model call span
  ├── tool call span
  ├── terminal command span
  ├── diff generation span
  ├── eval span
  └── PR creation span
```

That is extremely valuable for coding agents because otherwise they become a black box.

## The mental model I would use

You are not just spawning agents.

You are spawning **workspaces**.

A workspace is a controlled execution environment with:

```txt
repo
environment profile
secrets
policies
memory
skills
evals
model route
budget
observability context
agent permissions
```

Then inside the workspace, agents can fan out:

```txt
Planner Agent
  → decides the work breakdown

Environment Agent
  → verifies setup

Searcher Agent
  → finds relevant files

Implementation Agent
  → makes changes

Tester Agent
  → runs commands

Reviewer Agent
  → checks quality

Evaluator Agent
  → grades result
```

But they all share one controlled context:

```txt
workspace_id
tenant_id
run_id
repo_id
environment_id
budget_id
trace_id
```

That is how you keep the system understandable.

## Model routing idea

You could use tiers like:

```txt
Deep planner
  highest-quality model
  expensive
  used rarely

Architecture reviewer
  strong reasoning model
  medium frequency

Code search / summarization
  cheaper fast model
  high frequency

Tool output summarizer
  small model
  very high frequency

Eval grader
  model depends on strictness
```

So the agent does not just ask, “What model should I use?”

The system decides:

```txt
task type + risk + repo importance + budget + tenant policy → model route
```

Example:

```txt
planning.infrastructure.deep
  → highest-quality OpenAI route

coding.simple.patch
  → medium coding model

summarize.terminal.output
  → cheap fast model

eval.security.pr
  → strong reviewer model
```

## The important caution

Do not log everything raw.

For a coding-agent system, logs can contain:

```txt
API keys
.env values
customer code
private repo contents
database URLs
OAuth tokens
terminal output with secrets
proprietary architecture
```

So you want:

```txt
raw trace storage: restricted
redacted trace storage: default
customer-visible logs: redacted
billing metadata: structured
model call bodies: configurable retention
```

A good policy is:

```txt
Always store metadata.
Optionally store prompts/completions.
Never store raw secrets.
Always redact known secret values.
Allow tenants to disable prompt retention.
```

## The best next architecture object

I would define this next:

```ts
type WorkspaceRunContract = {
  tenantId: string;
  workspaceId: string;
  runId: string;

  repo: {
    id: string;
    cloneUrl: string;
    baseBranch: string;
    workingBranch: string;
  };

  environment: {
    profileId: string;
    baseImage: string;
    setupCommands: string[];
    testCommands: string[];
    requiredSecrets: string[];
  };

  model: {
    gateway: "litellm";
    baseUrl: string;
    virtualKeyRef: string;
    defaultRoute: string;
    allowedRoutes: string[];
    budgetId: string;
  };

  observability: {
    traceId: string;
    otelEndpoint: string;
    logLevel: "minimal" | "normal" | "debug";
    retainPrompts: boolean;
  };

  policy: {
    allowedPaths: string[];
    blockedPaths: string[];
    requireApprovalFor: string[];
    maxRuntimeSeconds: number;
    maxSpendCents: number;
  };

  agents: {
    planner: boolean;
    implementer: boolean;
    tester: boolean;
    reviewer: boolean;
    evaluator: boolean;
  };
};
```

That one object ties everything together.

## What I’d build after this insight

Your architecture should probably stabilize around these pieces:

```txt
1. Tenant system
2. Secret vault
3. LiteLLM gateway
4. Workspace/run contract
5. Sandbox provider adapter
6. Event stream
7. OTel trace pipeline
8. Agent event schema
9. Model routing policy
10. Budget policy
```

Once you have those, the actual agents can evolve. OpenCode, OpenAI Agents SDK, custom agent loop, Deep Agents, LangGraph, or anything else can plug into the same workspace/run contract.

The real product is not the first agent implementation.

The real product is the **controlled, observable, multi-tenant system for running agents safely**.

## Prompt:
6/2/2026, 3:45:48 AM

Please come up with 100 questions I should be considering regarding my architecture. Specifically, I want you to help me formulate questions about secret management for sending commands (the flow and related concerns). Also include questions about sandbox management, the user experience, monitoring, error corrections, and all related aspects. Really, just help me come up with 100 questions.

Then apply categories and groupings to each question and explain why I should be considering that question. Think from different perspectives and provide two scores for each question:

1) Its importance for architecture (from 0)
2) Your level of bias in it (i.e., your confidence, since LLMs can make inferences that aren’t necessarily true)

What needs to be done is to present the bias and also include a note that the truth might be different. I want you to consider multiple perspectives and help me ponder them.

## Response:
6/2/2026, 3:45:50 AM

> **Considering the user’s request for security questions**
>
> The user requested a brainstorm of 100 security-related architecture questions. They didn’t ask for specific, up-to-date facts, so I could avoid using sources. But high-stakes security often benefits from accurate, authoritative information, like from OWASP or NIST. Still, since it’s more about generating questions, I might skip citations here.
>
> Thought for 19s

I’ll make this as a decision-question inventory rather than a requirements list. The scores are intentionally opinionated: they help prioritize thinking, but the truth can differ once you test against your actual users, providers, and threat model.

Below is a **100-question architecture checklist** for your multi-tenant background-agent system.

Scoring:

```txt
Importance: 0–10
  10 = foundational architecture question
  0 = probably irrelevant

Confidence / bias: 0–10
  10 = I strongly believe this question matters for your system
  5 = plausible, but context-dependent
  0 = very speculative
```

Important note: **these scores are my current judgment, not truth.** Your actual priorities may differ based on customers, providers, compliance needs, budget, and how much autonomy your agents eventually get.

---

# A. Secret Management and BYOK

## 1. Where is the source of truth for tenant provider keys?

**Perspective:** platform security  
**Importance:** 10  
**Confidence / bias:** 10  
**Why:** You need to decide whether your app vault, LiteLLM, cloud Secrets Manager, or another system owns raw provider keys.

## 2. Should agents ever receive raw provider API keys?

**Perspective:** sandbox security  
**Importance:** 10  
**Confidence / bias:** 10  
**Why:** If agents receive raw keys, every sandbox becomes a high-value secret exposure point.

## 3. Should agents receive only LiteLLM virtual keys?

**Perspective:** model gateway design  
**Importance:** 10  
**Confidence / bias:** 9  
**Why:** This gives you routing, revocation, spend control, and hides tenant provider credentials.

## 4. How are tenant secrets encrypted at rest?

**Perspective:** infrastructure security  
**Importance:** 10  
**Confidence / bias:** 10  
**Why:** Multi-tenant secret storage is one of the highest-risk parts of your architecture.

## 5. Do you need per-tenant encryption keys?

**Perspective:** enterprise/security  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** Per-tenant keys improve blast-radius isolation, but may be overkill for v1.

## 6. How do you version secrets?

**Perspective:** operations  
**Importance:** 8  
**Confidence / bias:** 9  
**Why:** Provider keys rotate, expire, get revoked, and need rollback/debug history.

## 7. How do you detect invalid or expired provider keys?

**Perspective:** user experience  
**Importance:** 8  
**Confidence / bias:** 9  
**Why:** Failed model calls during agent runs create confusing failures unless key health is visible.

## 8. How do you validate provider keys without overusing them?

**Perspective:** cost/security  
**Importance:** 7  
**Confidence / bias:** 7  
**Why:** Validation may require real API calls, but you do not want validation itself to create cost or rate-limit issues.

## 9. Can a tenant restrict which repos/environments may use a provider key?

**Perspective:** policy design  
**Importance:** 9  
**Confidence / bias:** 9  
**Why:** A production OpenAI key may not be appropriate for every repo, team, or environment.

## 10. Can a provider key be scoped to a team rather than the whole organization?

**Perspective:** multi-tenant permissions  
**Importance:** 7  
**Confidence / bias:** 8  
**Why:** Team-scoped keys may matter once larger organizations use the system.

---

# B. Runtime Secret Delivery

## 11. What exact secrets are injected at sandbox startup?

**Perspective:** runtime security  
**Importance:** 10  
**Confidence / bias:** 10  
**Why:** You need a precise runtime contract so sandboxes only receive what they need.

## 12. Are secrets injected as environment variables, mounted files, or fetched just-in-time?

**Perspective:** provider abstraction  
**Importance:** 9  
**Confidence / bias:** 10  
**Why:** Docker, Modal, and Daytona support different delivery patterns, and your abstraction needs to survive that.

## 13. Should the sandbox start with only a short-lived bootstrap token?

**Perspective:** zero-trust runtime  
**Importance:** 10  
**Confidence / bias:** 9  
**Why:** This lets the agent fetch only authorized runtime config after proving its identity.

## 14. How long should run-scoped tokens live?

**Perspective:** token lifecycle  
**Importance:** 9  
**Confidence / bias:** 9  
**Why:** Too short causes failed runs; too long increases damage if leaked.

## 15. Can run-scoped tokens be revoked immediately?

**Perspective:** incident response  
**Importance:** 10  
**Confidence / bias:** 10  
**Why:** Cancelled or compromised runs must stop being able to call your APIs.

## 16. How do you prevent secrets from being written into logs?

**Perspective:** observability security  
**Importance:** 10  
**Confidence / bias:** 10  
**Why:** Agents run commands, inspect files, and may accidentally print `.env` values.

## 17. How do you redact known secret values from terminal output?

**Perspective:** logging pipeline  
**Importance:** 10  
**Confidence / bias:** 9  
**Why:** You should redact both exact stored secret values and secret-looking strings.

## 18. How do you prevent secrets from being committed into generated PRs?

**Perspective:** Git safety  
**Importance:** 10  
**Confidence / bias:** 10  
**Why:** A coding agent can accidentally create one of the worst possible security incidents: committing a secret.

## 19. Should secrets be accessible to tool calls directly, or only through approved capabilities?

**Perspective:** agent tool policy  
**Importance:** 9  
**Confidence / bias:** 8  
**Why:** Fine-grained access helps prevent arbitrary tools from reading sensitive values.

## 20. Should agents know the names of secrets they cannot access?

**Perspective:** UX/security tradeoff  
**Importance:** 6  
**Confidence / bias:** 6  
**Why:** Showing missing secret names helps debugging, but may leak information about tenant infrastructure.

---

# C. LiteLLM and Model Gateway

## 21. Should LiteLLM be the only model endpoint agents can call?

**Perspective:** network/model governance  
**Importance:** 10  
**Confidence / bias:** 9  
**Why:** A single model gateway gives you routing, logs, budgets, policy, and failover.

## 22. Do you need one LiteLLM deployment or one per tenant?

**Perspective:** isolation architecture  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** Shared LiteLLM is easier; per-tenant LiteLLM improves isolation for enterprise customers.

## 23. How do you map tenant provider keys to LiteLLM model aliases?

**Perspective:** routing design  
**Importance:** 9  
**Confidence / bias:** 9  
**Why:** Agents should call stable aliases, while your backend decides the real provider/model.

## 24. How do you create run-scoped LiteLLM virtual keys?

**Perspective:** credential orchestration  
**Importance:** 10  
**Confidence / bias:** 9  
**Why:** This is the cleanest way to make each agent run accountable and revocable.

## 25. How do you revoke LiteLLM virtual keys after runs finish?

**Perspective:** cleanup/security  
**Importance:** 9  
**Confidence / bias:** 10  
**Why:** Completed runs should not keep working model credentials.

## 26. Can different agent roles use different model routes?

**Perspective:** cost optimization  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** Planner, implementer, reviewer, summarizer, and evaluator do not all need the same model.

## 27. Who decides model routing: the agent or the control plane?

**Perspective:** governance  
**Importance:** 9  
**Confidence / bias:** 9  
**Why:** If agents choose freely, they may overspend or pick inappropriate models.

## 28. How do you enforce per-run model budgets?

**Perspective:** billing/control  
**Importance:** 10  
**Confidence / bias:** 9  
**Why:** Background agents can loop, fan out, and spend unpredictably without hard limits.

## 29. How do you handle provider fallback without changing agent code?

**Perspective:** resilience  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** Your gateway can transparently recover from provider outages or rate limits.

## 30. Do tenants see raw model logs, redacted logs, or only metadata?

**Perspective:** privacy/UX  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** Some tenants will want observability; others will not want prompts or code retained.

---

# D. Command Flow and Control Channel

## 31. What is the authoritative command channel between control plane and agent?

**Perspective:** distributed systems  
**Importance:** 10  
**Confidence / bias:** 10  
**Why:** You need one reliable path for start, stop, approve, retry, and status messages.

## 32. Should agents connect outbound to the control plane?

**Perspective:** sandbox networking  
**Importance:** 10  
**Confidence / bias:** 9  
**Why:** Outbound-only agent connections are usually simpler and safer than exposing sandboxes publicly.

## 33. Should browser clients ever talk directly to sandboxes?

**Perspective:** frontend/security  
**Importance:** 9  
**Confidence / bias:** 9  
**Why:** Direct browser-to-sandbox communication can bypass central policy and logging.

## 34. Are commands delivered over WebSocket, queue, polling, or provider API?

**Perspective:** runtime architecture  
**Importance:** 9  
**Confidence / bias:** 8  
**Why:** This choice affects latency, reliability, and provider portability.

## 35. How do you guarantee command ordering?

**Perspective:** correctness  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** Approvals, cancellations, and tool calls may arrive out of order without sequence handling.

## 36. Are commands idempotent?

**Perspective:** reliability  
**Importance:** 9  
**Confidence / bias:** 9  
**Why:** Retries can duplicate branch creation, PR creation, command execution, or billing events.

## 37. How does the agent prove which run it belongs to?

**Perspective:** authentication  
**Importance:** 10  
**Confidence / bias:** 10  
**Why:** Every event and command must bind to tenant, run, sandbox, and workspace identity.

## 38. Can a command be approved by the wrong user or API key?

**Perspective:** authorization  
**Importance:** 10  
**Confidence / bias:** 9  
**Why:** Human approvals need tenant, repo, role, and run-level authorization checks.

## 39. Do dangerous commands require approval before execution?

**Perspective:** safety policy  
**Importance:** 9  
**Confidence / bias:** 9  
**Why:** Commands that install packages, modify infrastructure, access production, or push branches should be gated.

## 40. How do you define “dangerous command”?

**Perspective:** policy design  
**Importance:** 8  
**Confidence / bias:** 7  
**Why:** A static denylist is not enough, but an overly strict policy makes the agent annoying.

---

# E. Sandbox Management

## 41. What is the lifecycle of a sandbox?

**Perspective:** orchestration  
**Importance:** 10  
**Confidence / bias:** 10  
**Why:** You need clear states: queued, starting, bootstrapping, running, stopping, failed, destroyed.

## 42. Is each run isolated in its own sandbox?

**Perspective:** tenant isolation  
**Importance:** 10  
**Confidence / bias:** 10  
**Why:** Reusing sandboxes across tenants is a major isolation risk.

## 43. Can multiple runs for the same tenant share a sandbox?

**Perspective:** performance/security tradeoff  
**Importance:** 7  
**Confidence / bias:** 7  
**Why:** Sharing can reduce cost, but increases state leakage and debugging complexity.

## 44. What provider is the first-class sandbox target: Docker, Modal, Daytona, or Kubernetes?

**Perspective:** implementation sequencing  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** Your abstraction can support all later, but v1 needs one reliable path.

## 45. What is the minimum provider interface?

**Perspective:** portability  
**Importance:** 9  
**Confidence / bias:** 9  
**Why:** A stable interface lets you swap Docker, Modal, Daytona, or future providers.

## 46. How do you clean up failed or orphaned sandboxes?

**Perspective:** operations  
**Importance:** 9  
**Confidence / bias:** 9  
**Why:** Failed cleanup causes cost leaks, credential exposure, and capacity problems.

## 47. What happens if a sandbox loses connection to the control plane?

**Perspective:** resilience  
**Importance:** 9  
**Confidence / bias:** 9  
**Why:** You need timeout, retry, heartbeat, and eventual cancellation rules.

## 48. What happens if the control plane crashes while agents are running?

**Perspective:** system recovery  
**Importance:** 9  
**Confidence / bias:** 8  
**Why:** Agent state must be recoverable from DB/events/provider state.

## 49. How do you limit sandbox CPU, memory, disk, and runtime?

**Perspective:** cost/security  
**Importance:** 10  
**Confidence / bias:** 9  
**Why:** Background agents can accidentally consume unbounded resources.

## 50. Do sandboxes have network egress restrictions?

**Perspective:** security  
**Importance:** 10  
**Confidence / bias:** 9  
**Why:** Agents may run arbitrary code from repos, so outbound access must be controlled.

---

# F. Environment Profiles and Docker Images

## 51. What is the canonical environment object for a repo?

**Perspective:** product architecture  
**Importance:** 10  
**Confidence / bias:** 9  
**Why:** Agents should run against `repo + environment profile + policy`, not just a repo.

## 52. Can users choose a base Docker image?

**Perspective:** environment flexibility  
**Importance:** 8  
**Confidence / bias:** 9  
**Why:** Some repos need specific runtimes, system libraries, or internal base images.

## 53. Do you pin user-provided images by digest?

**Perspective:** supply-chain security  
**Importance:** 9  
**Confidence / bias:** 9  
**Why:** Tags can change, making environments non-reproducible and potentially unsafe.

## 54. Do you scan custom images before use?

**Perspective:** security/enterprise  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** Custom images may contain vulnerabilities, malware, or accidental secrets.

## 55. Can users provide private registry credentials?

**Perspective:** enterprise support  
**Importance:** 7  
**Confidence / bias:** 7  
**Why:** Teams often use private images, but registry auth adds another secret-management path.

## 56. Should your agent runtime be baked into the user image or run as a sidecar?

**Perspective:** runtime design  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** Baked-in is simpler; sidecar is cleaner and safer long term.

## 57. How do you discover setup commands automatically?

**Perspective:** developer experience  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** Automatic environment setup is valuable, but hard to make reliable.

## 58. When should the agent ask for missing secrets versus generating mocks?

**Perspective:** UX/safety  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** Mocks are useful for tests, but can hide real integration failures.

## 59. How do you verify an environment is actually usable?

**Perspective:** correctness  
**Importance:** 9  
**Confidence / bias:** 9  
**Why:** Install success is not enough; tests, lint, build, or smoke checks should pass.

## 60. How often do environment profiles need re-verification?

**Perspective:** maintenance  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** Dependencies, lockfiles, base images, and repo setup change over time.

---

# G. Multi-Tenant Authorization and Policy

## 61. What is the tenant boundary in every table and API?

**Perspective:** data isolation  
**Importance:** 10  
**Confidence / bias:** 10  
**Why:** Every resource must be tenant-scoped by default.

## 62. How do API keys map to tenants, teams, repos, environments, and permissions?

**Perspective:** public API design  
**Importance:** 10  
**Confidence / bias:** 9  
**Why:** Customers spawning agents programmatically need precise delegated access.

## 63. Can an API key spawn agents in any repo, or only allowed repos?

**Perspective:** least privilege  
**Importance:** 10  
**Confidence / bias:** 10  
**Why:** A leaked broad API key could affect all tenant repos.

## 64. Can policies differ between org, team, repo, and environment?

**Perspective:** governance  
**Importance:** 9  
**Confidence / bias:** 9  
**Why:** Agent behavior often needs inheritance and overrides.

## 65. How do you resolve conflicting policies?

**Perspective:** policy engine  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** Org may forbid something that repo config asks for, and the system needs deterministic behavior.

## 66. Are policies evaluated before run creation, during runtime, or both?

**Perspective:** enforcement  
**Importance:** 9  
**Confidence / bias:** 9  
**Why:** Some constraints are known upfront; others only appear when the agent tries a tool.

## 67. What actions require human approval?

**Perspective:** safety UX  
**Importance:** 9  
**Confidence / bias:** 9  
**Why:** Approval gates are how you let agents be useful without giving them unlimited power.

## 68. Who is allowed to approve an action?

**Perspective:** RBAC  
**Importance:** 10  
**Confidence / bias:** 9  
**Why:** Approvals must respect tenant roles, repo access, and possibly environment sensitivity.

## 69. Can tenants define their own approval rules?

**Perspective:** enterprise/product  
**Importance:** 7  
**Confidence / bias:** 7  
**Why:** Useful later, but dangerous if user-defined rules become inconsistent or too complex.

## 70. How do you audit policy decisions?

**Perspective:** compliance/debugging  
**Importance:** 9  
**Confidence / bias:** 8  
**Why:** When an action is blocked or allowed, you need to explain why.

---

# H. User Experience and Product Flow

## 71. What is the simplest successful first-run experience?

**Perspective:** onboarding  
**Importance:** 10  
**Confidence / bias:** 9  
**Why:** If users cannot get one agent run working quickly, the architecture will feel broken no matter how good it is.

## 72. How visible should secret setup be to users?

**Perspective:** UX/security  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** Too hidden causes confusion; too exposed feels scary and technical.

## 73. How does the UI explain which model/provider/key is being used?

**Perspective:** trust  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** BYOK users will want clarity without seeing actual secret values.

## 74. How does the user know an agent is safely constrained?

**Perspective:** trust/product  
**Importance:** 9  
**Confidence / bias:** 9  
**Why:** Coding agents need visible boundaries: repo, branch, allowed paths, command approvals, and PR mode.

## 75. How does the user change repo/environment/model before starting a run?

**Perspective:** usability  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** These are core run parameters and should not be buried.

## 76. How does the user see what the agent is doing right now?

**Perspective:** live observability  
**Importance:** 10  
**Confidence / bias:** 9  
**Why:** Live tool calls, terminal output, and diffs are essential for trust.

## 77. How does the user stop a bad run?

**Perspective:** safety UX  
**Importance:** 10  
**Confidence / bias:** 10  
**Why:** A stop button must actually revoke tokens, stop commands, and clean up resources.

## 78. How does the user recover from a failed environment setup?

**Perspective:** developer experience  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** Environment failure will be common early, and the recovery path matters.

## 79. How does the user distinguish agent memory from policy?

**Perspective:** mental model  
**Importance:** 7  
**Confidence / bias:** 7  
**Why:** Memory can be suggestive; policy should be authoritative.

## 80. How much should the UI expose multi-agent fanout?

**Perspective:** product clarity  
**Importance:** 6  
**Confidence / bias:** 6  
**Why:** Advanced users may love it, but too much agent detail can overwhelm people.

---

# I. Monitoring, OTel, Logs, and Auditability

## 81. What is your trace model for an agent run?

**Perspective:** observability architecture  
**Importance:** 10  
**Confidence / bias:** 9  
**Why:** A run should be traceable from user request to model calls, tool calls, sandbox commands, and PR creation.

## 82. What is the difference between logs, events, traces, and artifacts?

**Perspective:** data modeling  
**Importance:** 9  
**Confidence / bias:** 9  
**Why:** Mixing these together creates messy storage, bad UI, and poor debugging.

## 83. What is stored append-only?

**Perspective:** auditability  
**Importance:** 9  
**Confidence / bias:** 9  
**Why:** Run events and approval decisions should be immutable for replay and accountability.

## 84. What do you redact before sending logs to OTel?

**Perspective:** privacy/security  
**Importance:** 10  
**Confidence / bias:** 9  
**Why:** Observability systems often become accidental secret stores.

## 85. Do tenants control prompt/completion retention?

**Perspective:** privacy/product  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** Some users will accept full logs; others will require metadata-only retention.

## 86. How do you correlate LiteLLM usage with agent runs?

**Perspective:** billing/debugging  
**Importance:** 10  
**Confidence / bias:** 9  
**Why:** Every model call should map to tenant, run, workspace, agent role, and task.

## 87. How do you correlate terminal commands with model decisions?

**Perspective:** debugging  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** Coding agents are hard to debug unless tool calls and reasoning summaries connect to actions.

## 88. What metrics indicate an agent is stuck?

**Perspective:** operations  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** Long runtime, repeated failures, repeated file edits, or repeated model calls can signal loops.

## 89. What alerts do you need for abnormal spend?

**Perspective:** cost control  
**Importance:** 10  
**Confidence / bias:** 9  
**Why:** Agents can consume model and sandbox resources rapidly.

## 90. How do you monitor provider-specific failures?

**Perspective:** reliability  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** LiteLLM can route around issues, but you still need to know when providers degrade.

---

# J. Error Correction, Evals, and Recovery

## 91. What happens when a model call fails mid-run?

**Perspective:** reliability  
**Importance:** 9  
**Confidence / bias:** 9  
**Why:** The system needs retry, fallback, pause, or fail-cleanly behavior.

## 92. What happens when a tool call fails?

**Perspective:** agent runtime  
**Importance:** 9  
**Confidence / bias:** 9  
**Why:** Tool failures are normal; the agent needs structured error feedback rather than raw chaos.

## 93. How does the system handle command timeouts?

**Perspective:** sandbox control  
**Importance:** 9  
**Confidence / bias:** 9  
**Why:** Tests and installs can hang indefinitely without enforced timeouts.

## 94. How does the agent recover from a bad edit?

**Perspective:** code safety  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** The runtime needs patch rollback, git reset, branch isolation, or checkpointing.

## 95. How do evals decide whether a run should continue?

**Perspective:** quality control  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** Rubrics, tests, diff checks, and policy checks can become automatic gates.

## 96. Can eval failures trigger automatic repair loops?

**Perspective:** agent quality  
**Importance:** 8  
**Confidence / bias:** 8  
**Why:** This can improve outputs, but also risks cost loops if not capped.

## 97. What is the max iteration policy for agent self-correction?

**Perspective:** cost/safety  
**Importance:** 9  
**Confidence / bias:** 9  
**Why:** Every autonomous loop needs hard iteration and budget limits.

## 98. How do you decide when to ask the user instead of continuing automatically?

**Perspective:** UX/autonomy  
**Importance:** 9  
**Confidence / bias:** 8  
**Why:** Agents should not guess around missing secrets, destructive changes, or ambiguous requirements forever.

## 99. How do you preserve enough failure context for future agents?

**Perspective:** memory/system learning  
**Importance:** 7  
**Confidence / bias:** 7  
**Why:** Run failures can become useful repo memory, but careless memory can pollute future behavior.

## 100. What is the incident-response path for a leaked secret or rogue agent run?

**Perspective:** security operations  
**Importance:** 10  
**Confidence / bias:** 10  
**Why:** You need a clear emergency path: revoke tokens, stop sandbox, rotate secrets, block model keys, audit logs, notify tenant.

---

# Highest-priority questions to answer first

I would start with these 15:

```txt
1. Where is the source of truth for tenant provider keys?
2. Should agents ever receive raw provider API keys?
3. Should agents receive only LiteLLM virtual keys?
11. What exact secrets are injected at sandbox startup?
13. Should the sandbox start with only a short-lived bootstrap token?
15. Can run-scoped tokens be revoked immediately?
21. Should LiteLLM be the only model endpoint agents can call?
24. How do you create run-scoped LiteLLM virtual keys?
31. What is the authoritative command channel between control plane and agent?
37. How does the agent prove which run it belongs to?
41. What is the lifecycle of a sandbox?
42. Is each run isolated in its own sandbox?
61. What is the tenant boundary in every table and API?
77. How does the user stop a bad run?
100. What is the incident-response path for a leaked secret or rogue agent run?
```

Those are the architectural spine. Once those are clear, the rest becomes much easier to reason about.

## Prompt:
6/2/2026, 3:50:05 AM

Here's another question: How should I handle the API key system? Please generate many questions related to that topic. Note that I’ll likely continue using Better Auth, but I want more detail, more perspectives, and more considerations, these are aspects I haven’t fully thought through.

## Response:
6/2/2026, 3:50:06 AM

> **Browsing official Better Auth documentation for details**
>
> [API Key | Better Auth](https://better-auth.com/docs/plugins/api-key)
> [Organization - Better Auth UI](https://better-auth-ui.com/docs/heroui/plugins/organization)
> [Bearer Token Plugin | better-auth/better-auth | DeepWiki](https://deepwiki.com/better-auth/better-auth/5.5-oidc-provider)
> [better-auth/docs/content/docs/plugins/organization.mdx at master ...](https://github.com/FastTrackStudios/better-auth/blob/master/docs/content/docs/plugins/organization.mdx)
> [Better Auth/organization — Agent Skills | officialskills.sh](https://officialskills.sh/better-auth/skills/organization)
> [Better Auth](https://better-auth.cloud/)
> [better-auth - npm](https://www.npmjs.com/package/better-auth?activeTab=readme)
> [Better Auth: Structure and Permissions with the Organization Plugin](https://www.premieroctet.com/blog/en/better-auth-structure-and-permissions-with-the-organization-plugin)
> [How to Use Better Auth API for Modern Authentication](https://apidog.com/blog/better-auth-api/)
> [Organisations | Better Auth Console](https://better-auth-console.com/docs/organisations)
> [Dynaseal: A Backend-Controlled LLM API Key Distribution Scheme with Constrained Invocation Parameters](https://arxiv.org/abs/2501.08336)
>
> **Answering user questions on Better Auth API key system**
>
> The user is asking a lot of detailed questions about the API key system. I'll focus on the core points like user/org keys, expiration, metadata, rate limiting, and how the plugin supports these features. Also, I should mention Better Auth’s capabilities—possibly adding "note" citations without overwhelming things. I'll include perspectives and consider risks, but not add scores this time. I'll keep it clear and focused.
>
> **Crafting detailed questions on API key system**
>
> I need to break down the question into 100 categorized API key questions. These should cover various types, like human session auth, public API keys, and more. I'll also include a "starter model" mentioning relevant features (e.g., Better Auth) for each. Citing factual details is key, but I don’t need to overdo citations. Each category will have a clear "why consider" with perspectives. Should be structured.
>
> Thought for 18s

I’ll focus this specifically on your platform API keys: keys customers use to spawn/manage agents, not vendor BYOK keys used by LiteLLM. I’ll include Better Auth as the likely identity layer, but keep the questions mostly architecture-level so they survive implementation changes.

Yes. For your system, “API keys” should probably become a **family of credentials**, not one thing.

You will likely have at least five credential types:

```txt
1. User sessions
   Human users signed in through Better Auth.

2. Platform API keys
   Customer-created keys used to call your API and spawn/manage agents.

3. Agent run tokens
   Short-lived internal tokens used by sandboxes to talk back to your control plane.

4. LiteLLM virtual keys
   Short-lived model-gateway keys used by agents to call models.

5. External provider secrets
   Tenant BYOK keys, GitHub installation tokens, registry credentials, etc.
```

Better Auth is relevant here because its API key plugin supports user-owned or organization-owned keys, including fields such as name, expiration, prefix, organization ID, and metadata. Its organization plugin also supports organizations, members, teams, and permissions, which maps naturally to your multi-tenant model. ([Better Auth](https://better-auth.com/docs/plugins/api-key?utm_source=chatgpt.com))

The key design question is:

> Is a platform API key just “login without a browser,” or is it a scoped machine identity with its own permissions, budgets, audit trail, and lifecycle?

For your architecture, I would treat API keys as **machine identities**.

---

# Recommended starting model

```txt
Better Auth
  ├── Human auth
  ├── Organizations
  ├── Teams
  └── Maybe base API-key primitives

Your platform layer
  ├── API key scopes
  ├── repo/environment restrictions
  ├── usage limits
  ├── agent-run permissions
  ├── billing attribution
  ├── audit logs
  └── run-token / LiteLLM-token issuance
```

Better Auth can help with user/org ownership, but your agent platform still needs its own authorization layer because “can authenticate” is not the same as “can spawn an agent on this repo with these secrets and this budget.” Better Auth’s bearer token plugin also supports authenticating API-style requests through an `Authorization: Bearer` token, which is useful conceptually, but your platform keys should still go through your own policy checks. ([Better Auth](https://better-auth.com/docs/plugins/bearer?utm_source=chatgpt.com))

---

# 100 API key architecture questions

## A. Key identity and ownership

### 1. Is an API key owned by a user, an organization, a team, or a service account?

Why it matters: ownership determines who can rotate it, revoke it, audit it, and pay for its usage.

### 2. Can a user create personal API keys that act only as themselves?

Why it matters: personal keys are useful for developer workflows, but dangerous if they inherit broad user permissions.

### 3. Can an organization create machine API keys independent of any user?

Why it matters: CI/CD systems and external automations often need stable credentials that do not disappear when an employee leaves.

### 4. Should API keys be attached to service accounts?

Why it matters: service accounts make machine identity explicit and easier to audit.

### 5. Should every API key have a human creator?

Why it matters: even machine keys need accountability and lifecycle ownership.

### 6. What happens to keys created by a user who leaves the organization?

Why it matters: you need a deterministic offboarding story.

### 7. Can keys be transferred to a different owner?

Why it matters: long-lived integrations may need continuity when team members change.

### 8. Can API keys belong to teams?

Why it matters: team-owned keys may map better to frontend/backend/platform workflows.

### 9. Can keys be created by other API keys?

Why it matters: allowing machine-created credentials enables automation but increases security risk.

### 10. Do you need “root” API keys at all?

Why it matters: root keys are convenient but dangerous. Many systems regret having overly powerful API keys.

---

## B. Key types

### 11. Are platform API keys separate from LiteLLM virtual keys?

Why it matters: they should be separate. A platform key should manage agent runs; a LiteLLM key should only call models.

### 12. Are platform API keys separate from tenant BYOK provider keys?

Why it matters: BYOK keys are secrets used by the system, not credentials for calling your API.

### 13. Are platform API keys separate from sandbox run tokens?

Why it matters: run tokens should be short-lived and internal; platform keys may be long-lived and customer-facing.

### 14. Are platform API keys separate from GitHub tokens?

Why it matters: GitHub access should come from scoped installation tokens, not your platform API key.

### 15. Do you need publishable keys and secret keys?

Why it matters: browser-safe public keys are a different class of credential than server-side secret keys.

### 16. Will API keys ever be used from browsers?

Why it matters: if yes, they must be treated as public and heavily restricted.

### 17. Do you need webhook signing secrets?

Why it matters: webhook verification credentials are not the same as API keys.

### 18. Do you need deploy tokens for agents running in customer infrastructure?

Why it matters: bring-your-own-cloud or self-hosted agents may need a special enrollment credential.

### 19. Do you need ephemeral API keys for temporary automation?

Why it matters: short-lived credentials reduce risk for one-off jobs.

### 20. Do you need environment-specific API keys?

Why it matters: development, staging, and production should often have different permissions and budgets.

---

## C. Key format and storage

### 21. What should your API key prefix look like?

Why it matters: prefixes help users identify keys and help your system route parsing. Example: `aw_live_`, `aw_test_`, `aw_run_`.

### 22. Should key prefixes reveal environment?

Why it matters: `live` versus `test` helps debugging, but leaks some context if exposed.

### 23. How much of the key should be shown after creation?

Why it matters: users need to identify keys later without seeing the full secret.

### 24. Do you store raw API keys?

Why it matters: you generally should not. Store a hash and show the raw key only once.

### 25. What hashing method will you use for API keys?

Why it matters: API keys should be stored like passwords or stronger, depending on lookup requirements.

### 26. Do you need fast key lookup by prefix or ID?

Why it matters: full-table hash comparisons can be inefficient at scale.

### 27. Should the key have a public ID and a private secret?

Why it matters: a split format like `key_id.secret` allows fast lookup by ID and secure verification by secret.

### 28. Should API keys be encrypted, hashed, or both?

Why it matters: if you need to display the key again, you need encryption. If not, hashing is safer.

### 29. Should key metadata be stored separately from key material?

Why it matters: metadata is queryable; secret material should be highly restricted.

### 30. Should API key creation generate an audit event?

Why it matters: credential creation is security-sensitive.

---

## D. Scopes and permissions

### 31. What scopes exist?

Why it matters: scope design becomes your public security model.

Example scopes:

```txt
agents:runs:create
agents:runs:read
agents:runs:cancel
agents:runs:approve
repos:read
repos:write
environments:read
secrets:read-metadata
evals:run
evals:create
```

### 32. Are scopes coarse-grained or fine-grained?

Why it matters: coarse scopes are simpler; fine scopes are safer but harder to manage.

### 33. Can a key create an agent run?

Why it matters: this is probably the most important external API permission.

### 34. Can a key cancel an agent run?

Why it matters: cancellation is safety-critical and may need to be allowed more broadly than creation.

### 35. Can a key approve dangerous actions?

Why it matters: allowing API keys to approve PR creation, production secrets, or destructive commands is risky.

### 36. Can a key open PRs?

Why it matters: PR creation mutates external systems and should be separately scoped.

### 37. Can a key push branches?

Why it matters: branch pushes are more sensitive than read-only repo inspection.

### 38. Can a key access run logs?

Why it matters: logs may contain code, errors, and redacted-but-sensitive context.

### 39. Can a key access artifacts?

Why it matters: artifacts may contain diffs, patches, generated files, screenshots, or traces.

### 40. Can a key read secret metadata?

Why it matters: even secret names can reveal infrastructure details.

---

## E. Resource restrictions

### 41. Can keys be restricted to specific repos?

Why it matters: this is essential for least privilege.

### 42. Can keys be restricted to specific environments?

Why it matters: a key that can run in `dev` should not automatically run in `production`.

### 43. Can keys be restricted to specific branches?

Why it matters: external automations may only need access to `main`, `develop`, or release branches.

### 44. Can keys be restricted to specific agent modes?

Why it matters: a key might allow “explain repo” but not “edit code.”

### 45. Can keys be restricted to read-only runs?

Why it matters: read-only analysis agents are much safer than code-modifying agents.

### 46. Can keys be restricted to draft PRs only?

Why it matters: draft PRs are a safer first automation target.

### 47. Can keys be restricted from production secrets?

Why it matters: production access should be explicit.

### 48. Can keys be restricted by file paths?

Why it matters: an API key might only be allowed to operate in `docs/**` or `tests/**`.

### 49. Can keys be restricted by IP allowlist?

Why it matters: useful for CI systems, enterprise customers, and high-risk keys.

### 50. Can keys be restricted by user agent or client identity?

Why it matters: not strong security by itself, but useful for anomaly detection.

---

## F. Budgets, quotas, and rate limits

### 51. Does each key have a monthly budget?

Why it matters: API keys can accidentally spawn expensive agent workloads.

### 52. Does each key have a per-run budget?

Why it matters: per-run caps prevent one bad command from burning a customer’s quota.

### 53. Does each key have a concurrency limit?

Why it matters: one key should not be able to spawn unlimited sandboxes.

### 54. Does each key have a model spend limit?

Why it matters: if keys trigger LiteLLM virtual keys, model spend needs to be bounded.

### 55. Does each key have a sandbox runtime limit?

Why it matters: compute cost may exceed model cost for long-running agents.

### 56. Does each key have a rate limit by endpoint?

Why it matters: run creation, event polling, and artifact download should have different limits.

### 57. Do rate limits apply per key, per org, or both?

Why it matters: per-key limits are not enough if users create many keys.

### 58. Can tenants define custom limits for keys?

Why it matters: enterprise users may want internal governance controls.

### 59. What happens when a key exceeds budget?

Why it matters: should runs stop, pause, degrade models, or ask for approval?

### 60. Can a key use expensive model routes?

Why it matters: not every automation should be allowed to invoke top-tier planning models.

---

## G. Lifecycle and rotation

### 61. Do API keys expire by default?

Why it matters: non-expiring keys are convenient but increase long-term breach risk.

### 62. Can users create non-expiring keys?

Why it matters: some integrations need stable keys, but this should probably require elevated permissions.

### 63. Can keys be rotated without downtime?

Why it matters: production integrations need overlapping old/new credentials.

### 64. Can a key have multiple active secret versions?

Why it matters: versioned keys make rotation smoother.

### 65. Can users revoke a key instantly?

Why it matters: emergency revocation must be simple and reliable.

### 66. What happens to running agents when their parent API key is revoked?

Why it matters: you need to decide whether active runs continue or are killed.

### 67. What happens to LiteLLM virtual keys created by a revoked platform key?

Why it matters: revocation should cascade to downstream credentials.

### 68. What happens to run tokens created by a revoked platform key?

Why it matters: internal run credentials must not outlive revoked authorization unexpectedly.

### 69. Do you notify users before key expiration?

Why it matters: silent expiration causes broken integrations.

### 70. Do you detect unused keys?

Why it matters: stale keys are security liabilities.

---

## H. Authentication flow

### 71. How does an API request authenticate?

Why it matters: you need a standard header format.

Likely:

```http
Authorization: Bearer aw_live_xxx
```

### 72. Do you support multiple auth methods for API calls?

Why it matters: cookies, bearer sessions, platform keys, and internal run tokens should not be confused.

### 73. How do you distinguish user bearer sessions from platform API keys?

Why it matters: both may arrive through `Authorization: Bearer`, but they have different semantics.

### 74. Does Better Auth handle platform API keys directly, or do you wrap it?

Why it matters: Better Auth can provide useful primitives, but your platform-specific authorization may need its own layer.

### 75. What happens after key authentication succeeds?

Why it matters: authentication is only step one. You still need tenant resolution, policy checks, quota checks, and audit logging.

### 76. Can API keys be used to access the web UI?

Why it matters: usually no. API keys should not become browser login credentials.

### 77. Can user sessions create API keys?

Why it matters: the UI needs a safe creation flow.

### 78. Can API keys create user sessions?

Why it matters: usually no. That would blur machine and human identity.

### 79. Can API keys call internal endpoints?

Why it matters: internal agent endpoints should require run tokens, not customer API keys.

### 80. How do you prevent confused-deputy problems?

Why it matters: an API key should not trick the control plane into using broader user/session permissions.

---

## I. Agent-run creation

### 81. What exact permissions are required to create an agent run?

Why it matters: run creation combines repo access, environment access, model access, and budget access.

### 82. Does the API key select the model, or does policy select the model?

Why it matters: letting keys request arbitrary models may cause overspend.

### 83. Can the API key choose environment secrets?

Why it matters: this is dangerous unless tightly scoped.

### 84. Can the API key choose the sandbox provider?

Why it matters: provider choice affects cost, data location, performance, and isolation.

### 85. Can the API key choose the base Docker image?

Why it matters: custom images are powerful but a supply-chain/security concern.

### 86. Can the API key create new environments?

Why it matters: environment creation can indirectly grant access to secrets or compute.

### 87. Can the API key create new evals?

Why it matters: evals can influence whether runs pass/fail or continue.

### 88. Can the API key override default policies?

Why it matters: policy override should be rare and heavily audited.

### 89. Can the API key request human approval?

Why it matters: good for workflows, but approval requests could become spam or social-engineering vectors.

### 90. Can the API key auto-approve anything?

Why it matters: auto-approval is powerful and should probably require explicit trusted-machine setup.

---

## J. Observability and audit

### 91. Do you record every API key use?

Why it matters: key usage is central to debugging and incident response.

### 92. What fields are recorded for each API key request?

Why it matters: useful fields include key ID, tenant, endpoint, status, IP, user agent, run ID, repo ID, and trace ID.

### 93. Do you expose key usage logs to customers?

Why it matters: customers will need to debug their own integrations.

### 94. Can customers see last-used timestamp and location?

Why it matters: helps detect stale or compromised keys.

### 95. Can customers see which runs were created by which key?

Why it matters: critical for cost attribution and accountability.

### 96. Can internal admins see raw key values?

Why it matters: ideally no. Admins should see metadata, not secrets.

### 97. Do you alert on unusual API key activity?

Why it matters: spikes, new locations, high spend, and unusual endpoints can indicate compromise.

### 98. Do API key events join your OTel traces?

Why it matters: every agent run should be traceable back to the credential that initiated it.

### 99. Do you separate security audit logs from product analytics?

Why it matters: audit logs need stronger integrity and retention guarantees.

### 100. Can a tenant export API key audit history?

Why it matters: enterprise customers may need this for compliance and incident review.

---

# K. UI and developer experience

### 101. What does the API key creation UI look like?

Why it matters: users need to understand scope, expiration, budget, and restrictions before key creation.

### 102. Do you provide templates for common key types?

Why it matters: templates prevent users from over-permissioning keys.

Example templates:

```txt
CI key
Read-only analysis key
Agent runner key
Repo-specific key
Eval-only key
Production-restricted key
```

### 103. Do users see warnings for dangerous scopes?

Why it matters: “can approve actions” or “can access production environments” should feel serious.

### 104. Do you show the key only once?

Why it matters: standard security UX; if lost, rotate or recreate.

### 105. Do you provide copyable `.env` snippets?

Why it matters: improves developer adoption.

Example:

```bash
AGENT_PLATFORM_API_KEY=aw_live_xxx
AGENT_API_URL=https://api.yourapp.com
```

### 106. Do you provide curl examples?

Why it matters: users need immediate feedback that the key works.

### 107. Do you provide SDK examples?

Why it matters: API keys become more useful with TypeScript/Python SDKs.

### 108. Can users test a key from the dashboard?

Why it matters: “validate this key” improves confidence.

### 109. Can users simulate what a key is allowed to do?

Why it matters: permission debugging is hard without explainability.

### 110. Can the UI explain why a key was denied?

Why it matters: “403 forbidden” is not enough for complex policy systems.

---

# L. Security edge cases

### 111. What happens if an API key leaks in a GitHub repo?

Why it matters: you need automated detection, revocation, and user notification eventually.

### 112. Can you identify your own keys by prefix for secret scanning?

Why it matters: recognizable prefixes help secret scanners detect leaked keys.

### 113. Should keys include checksums?

Why it matters: checksums help detect mistyped keys before hitting the database.

### 114. Do you rate-limit failed key attempts?

Why it matters: prevents brute-force and credential stuffing attempts.

### 115. Do you lock or throttle suspicious keys?

Why it matters: compromised keys should be containable.

### 116. Can keys be restricted from certain geographies?

Why it matters: likely later-stage, but useful for enterprise compliance.

### 117. Can a key be temporarily suspended?

Why it matters: suspension is sometimes better than deletion during investigation.

### 118. Do you support emergency org-wide key revocation?

Why it matters: incident response may require killing all machine access immediately.

### 119. Do you support dependency between credentials?

Why it matters: revoking a platform key should revoke its child run tokens and LiteLLM virtual keys.

### 120. Do you prevent API keys from being used as tenant BYOK model keys?

Why it matters: users may confuse “your platform API key” with “OpenAI API key.” The UI and naming should prevent this.

---

# The API key model I’d probably choose

For your system, I’d model API keys like this:

```txt
api_keys
  id
  tenant_id
  owner_type            user | organization | team | service_account
  owner_id
  name
  prefix
  key_hash
  status                active | revoked | expired | suspended
  environment           test | live
  scopes
  resource_restrictions
  budget_policy
  rate_limit_policy
  expires_at
  last_used_at
  created_by_user_id
  created_at
  revoked_at
```

Resource restrictions could be JSON at first:

```json
{
  "repos": ["repo_123", "repo_456"],
  "environments": ["env_dev", "env_staging"],
  "agentModes": ["read_only", "draft_pr"],
  "models": ["coding-default", "reviewer-cheap"],
  "allowProductionSecrets": false,
  "allowHumanApprovalBypass": false
}
```

Later, normalize it if needed.

---

# The most important distinction

Do **not** think of the API key as directly giving the agent power.

Think of it this way:

```txt
API key authenticates a request
  ↓
Policy engine decides if request is allowed
  ↓
Control plane creates an agent run
  ↓
Control plane mints short-lived run token
  ↓
Control plane mints short-lived LiteLLM key
  ↓
Sandbox starts with only run-scoped credentials
```

So the customer API key should never be placed inside the sandbox unless there is an extremely specific reason.

The API key is for **creating and managing runs**.

The run token is for **the sandbox talking to your control plane**.

The LiteLLM key is for **the sandbox calling models**.

The GitHub token is for **that run’s repo operations**.

That separation is the architecture.

---

**Sources:**

- [API Key | Better Auth](https://better-auth.com/docs/plugins/api-key?utm_source=chatgpt.com)

## Prompt:
6/2/2026, 3:57:27 AM

Could you create a more in-depth design for everything, including my API key? To give you an idea, a developer will use an API key to spawn agents. Generally speaking, they probably put that inside their own servers and may control some things, but I don’t know exactly what they would control, so just spawn agents and you look at some information and maybe make some small edits to create a more expressive design.

What I want you to do is think of all the different actors that would interact with this platform and list them out for me. Add your bias rating and also add your reasons. Also add the different outcomes they would want from a platform like this, the different problems and struggles and frustrations they would have before interacting with a platform like this.

## Response:
6/2/2026, 3:57:32 AM

> **Considering design response and web reference**
>
> The user seems to ask for an in-depth design, focused on API key and actor roles, rather than up-to-date or niche details. Given it's more architecture advice, web browsing doesn't seem necessary, especially since no citation is explicitly required. However, considering Better Auth documentation's current relevance could be helpful if factual details are needed, but it depends on context.
>
> Thought for 14s

I’ll treat this as a product-and-architecture design doc: who uses the platform, what they need, and how API keys should safely spawn agents without becoming all-powerful credentials.

Below is a deeper design for the **API-key-driven agent platform**, plus a broad list of actors who might interact with it.

Bias rating meaning:

```txt
Bias / confidence: 0–10
10 = I strongly believe this actor/use case matters
5 = plausible, but depends on your market
0 = speculative
```

The truth may be different once you talk to users. These are architecture/product hypotheses.

---

# 1. Core API key idea

A developer should be able to put your platform API key inside their own backend and spawn background agents.

But the API key should **not** directly become the agent’s runtime credential.

The flow should be:

```txt
Developer Server
  uses Platform API Key
        ↓
Your Control Plane
  authenticates key
  checks tenant, repo, env, scopes, budgets
  creates Agent Run
  mints short-lived runtime credentials
        ↓
Sandbox Agent
  receives run token, GitHub token, LiteLLM virtual key
  does the work
        ↓
Your Control Plane
  streams logs, tool calls, diffs, approvals, PR status
```

The platform API key is for **requesting work**.

The sandbox run token is for **executing one run**.

The LiteLLM virtual key is for **calling models during that run**.

The GitHub token is for **repo-specific operations during that run**.

Do not put the customer’s long-lived platform API key inside the sandbox.

---

# 2. Credential types

You probably need these credential categories:

```txt
1. Human session
   Used by logged-in users in the web app.

2. Platform API key
   Used by customer servers to create and manage agent runs.

3. Agent run token
   Short-lived internal token for one sandbox/run.

4. LiteLLM virtual key
   Short-lived model gateway key for one run, workspace, or agent role.

5. GitHub installation token
   Short-lived GitHub token scoped to the installation/repo.

6. Tenant BYOK provider secret
   OpenAI/Anthropic/Gemini/etc. key stored in your vault.

7. Registry credentials
   Optional credentials for private Docker images.

8. Webhook signing secret
   Used to verify outbound/inbound webhooks.
```

The important architectural principle:

```txt
Long-lived credentials create short-lived credentials.
Short-lived credentials perform runtime work.
```

---

# 3. API key design

## API key object

```ts
type PlatformApiKey = {
  id: string;
  tenantId: string;

  name: string;
  prefix: string; // e.g. aw_live_
  keyHash: string;

  ownerType: "user" | "team" | "organization" | "service_account";
  ownerId: string;

  status: "active" | "revoked" | "expired" | "suspended";

  environment: "test" | "live";

  scopes: ApiScope[];

  restrictions: {
    repoIds?: string[];
    environmentIds?: string[];
    allowedAgentModes?: AgentMode[];
    allowedModelRoutes?: string[];
    allowedSandboxProviders?: string[];
    allowedBaseImages?: string[];
    allowedEvalIds?: string[];
    allowProductionSecrets?: boolean;
    allowPrCreation?: boolean;
    allowBranchPush?: boolean;
    allowHumanApprovalBypass?: boolean;
    ipAllowlist?: string[];
  };

  limits: {
    maxRunsPerHour?: number;
    maxConcurrentRuns?: number;
    maxRuntimeSecondsPerRun?: number;
    maxSpendCentsPerRun?: number;
    maxSpendCentsPerMonth?: number;
  };

  lastUsedAt?: string;
  expiresAt?: string;
  createdByUserId: string;
  createdAt: string;
  revokedAt?: string;
};
```

## Example scopes

```txt
agents:runs:create
agents:runs:read
agents:runs:cancel
agents:runs:approve

repos:read
repos:write_branch
repos:open_pr

environments:read
environments:use

secrets:read_metadata
secrets:use_runtime

evals:read
evals:run

artifacts:read
logs:read
```

I would avoid a generic `admin:*` scope for v1.

---

# 4. API key templates

Most users should not manually choose every permission. Give them templates.

## 1. Read-only repo analysis key

```txt
Can:
  inspect repo
  explain code
  produce reports

Cannot:
  edit files
  push branches
  open PRs
  access secrets
```

## 2. Draft PR agent key

```txt
Can:
  create runs
  edit in sandbox
  push branches
  open draft PRs

Cannot:
  merge PRs
  access production secrets
  bypass approvals
```

## 3. CI repair key

```txt
Can:
  respond to failed CI
  inspect logs
  create fix branches
  open draft PRs

Restricted to:
  specific repos
  specific branches
```

## 4. Eval-only key

```txt
Can:
  run evals
  read artifacts
  grade runs

Cannot:
  spawn coding agents
  edit repos
```

## 5. Environment setup key

```txt
Can:
  run environment setup agents
  test install/build commands
  propose environment profiles

Cannot:
  open PRs
  access production secrets
```

## 6. Admin automation key

```txt
Can:
  create runs
  manage evals
  manage environment profiles

Requires:
  short expiration
  strong audit
  explicit owner
```

---

# 5. Agent spawn API

A developer’s server might call:

```http
POST /v1/agent-runs
Authorization: Bearer aw_live_xxx
Content-Type: application/json
```

```json
{
  "repo": "acme/web-app",
  "baseBranch": "main",
  "environment": "staging",
  "task": "Fix the failing checkout tests and open a draft PR.",
  "mode": "draft_pr",
  "modelRoute": "coding-default",
  "evals": ["tests-pass", "no-secret-leaks", "strict-pr-quality"],
  "limits": {
    "maxRuntimeSeconds": 1800,
    "maxSpendCents": 500
  },
  "metadata": {
    "source": "customer-ci",
    "ticket": "JIRA-123"
  },
  "webhookUrl": "https://customer.example.com/agent-webhook"
}
```

Your system responds:

```json
{
  "runId": "run_123",
  "status": "queued",
  "streamUrl": "https://api.yourapp.com/v1/agent-runs/run_123/events",
  "dashboardUrl": "https://app.yourapp.com/runs/run_123"
}
```

The developer controls:

```txt
task
repo
branch
environment
agent mode
evals
budget hints
metadata
webhook destination
```

Your platform controls:

```txt
authorization
secret resolution
GitHub token minting
LiteLLM virtual key minting
sandbox provider
model routing policy
approval gates
audit logs
runtime cleanup
```

---

# 6. Spawn flow

```txt
1. Developer server calls POST /v1/agent-runs with platform API key.

2. API key is authenticated.

3. Control plane resolves:
   tenant
   owner
   scopes
   repo restrictions
   environment restrictions
   budgets
   allowed agent modes

4. Policy engine decides whether the run is allowed.

5. Control plane creates agent_runs row.

6. Control plane creates run contract.

7. Control plane mints:
   short-lived run token
   short-lived LiteLLM virtual key
   short-lived GitHub installation token

8. Sandbox provider starts runtime.

9. Agent connects outbound to control plane.

10. Agent receives run contract.

11. Agent works and streams events.

12. Control plane records:
   logs
   tool calls
   model usage
   diffs
   evals
   approvals
   PR status

13. Run completes.

14. Platform revokes runtime credentials and cleans sandbox.
```

---

# 7. Key architectural object: Run Contract

```ts
type AgentRunContract = {
  tenantId: string;
  runId: string;
  createdByApiKeyId?: string;
  createdByUserId?: string;

  repo: {
    id: string;
    fullName: string;
    baseBranch: string;
    workingBranch: string;
  };

  task: {
    prompt: string;
    mode: "read_only" | "suggest_patch" | "draft_pr" | "ready_pr";
  };

  environment: {
    id: string;
    name: string;
    setupCommands: string[];
    testCommands: string[];
    requiredSecretRefs: string[];
  };

  model: {
    gateway: "litellm";
    baseUrl: string;
    virtualKeyRef: string;
    defaultRoute: string;
    allowedRoutes: string[];
  };

  policy: {
    allowedPaths: string[];
    blockedPaths: string[];
    requireApprovalFor: string[];
    allowNetwork: boolean;
    maxRuntimeSeconds: number;
    maxSpendCents: number;
  };

  observability: {
    traceId: string;
    logLevel: "minimal" | "normal" | "debug";
    retainPrompts: boolean;
  };

  callbacks: {
    webhookUrl?: string;
  };

  metadata: Record<string, string>;
};
```

The API key never needs to be exposed after this. It has done its job: it authorized run creation.

---

# 8. Main actor map

## Actor 1: Solo developer

**Bias / confidence:** 10  
**Why I think they matter:** They are the easiest first user and will validate whether the system feels useful.

**Before-platform struggles:**

```txt
Too many chores
Fixing tests manually
Context-switching between issues
Hard to review repetitive changes
No time to automate small tasks
```

**Desired outcomes:**

```txt
Spawn an agent quickly
Get a patch or draft PR
See exactly what changed
Avoid breaking the repo
Keep control over cost
```

**API key relevance:** Medium. They may use the UI first, API later.

---

## Actor 2: Developer using their own backend

**Bias / confidence:** 10  
**Why:** This is the exact use case you described.

**Before-platform struggles:**

```txt
Wants programmatic agent spawning
Does not want to build agent orchestration
Needs one API call to start work
Needs webhooks/status updates
Does not want raw model/vendor complexity
```

**Desired outcomes:**

```txt
POST /agent-runs
Track status
Receive webhook
Show results in their app
Control spend
Use scoped credentials
```

**API key relevance:** Very high. This actor is the core reason to design API keys carefully.

---

## Actor 3: Startup founder / technical founder

**Bias / confidence:** 9  
**Why:** They often want coding leverage without hiring a full team.

**Before-platform struggles:**

```txt
Too many product tasks
Needs features quickly
May not fully trust agent code
May not know exact implementation details
```

**Desired outcomes:**

```txt
Ask for product changes
Review human-readable summary
Approve draft PRs
Avoid production damage
Use affordable model routing
```

**API key relevance:** Medium. They may use UI more than API.

---

## Actor 4: Engineering manager

**Bias / confidence:** 9  
**Why:** If the system becomes team-based, managers care about control, visibility, and auditability.

**Before-platform struggles:**

```txt
Hard to track AI-generated work
Unclear who approved what
Worries about code quality
Worries about uncontrolled cost
```

**Desired outcomes:**

```txt
Run history
Per-key attribution
Approval policies
Cost reports
Quality/eval reports
```

**API key relevance:** High. They may approve or restrict team automation keys.

---

## Actor 5: Platform engineer

**Bias / confidence:** 10  
**Why:** This actor will care deeply about your API key, sandbox, environment, and secret model.

**Before-platform struggles:**

```txt
Internal teams want automation
Security wants controls
Developers want flexibility
Infrastructure must stay predictable
```

**Desired outcomes:**

```txt
Scoped service keys
Environment isolation
Network policy
Audit logs
Provider abstraction
Reliable cleanup
```

**API key relevance:** Very high. They will ask the hardest questions about machine credentials.

---

## Actor 6: DevOps / infrastructure engineer

**Bias / confidence:** 9  
**Why:** They will use agents for CI failures, environment setup, infra drift, and deployment issues.

**Before-platform struggles:**

```txt
CI failures are repetitive
Environment setup is fragile
Agents may run dangerous commands
Production secrets are sensitive
```

**Desired outcomes:**

```txt
CI repair agents
Environment setup agents
Secret-safe logs
Approval gates
Command restrictions
```

**API key relevance:** High. They may create CI-specific API keys.

---

## Actor 7: Security engineer

**Bias / confidence:** 10  
**Why:** Multi-tenant background agents touching code and secrets will trigger security review.

**Before-platform struggles:**

```txt
Agents may leak secrets
Unknown sandbox behavior
Model calls may contain sensitive code
Hard to audit autonomous actions
```

**Desired outcomes:**

```txt
No raw provider keys in sandbox
Secret redaction
Audit logs
Revocation
Policy enforcement
Prompt retention controls
```

**API key relevance:** Very high. They will care about scopes, rotation, compromise, and incident response.

---

## Actor 8: Compliance / governance reviewer

**Bias / confidence:** 7  
**Why:** More important for enterprise, less important for early indie users.

**Before-platform struggles:**

```txt
Needs audit history
Needs evidence of approvals
Needs control over data retention
Needs role separation
```

**Desired outcomes:**

```txt
Exportable audit logs
Access history
Approval records
Retention policies
Tenant isolation evidence
```

**API key relevance:** High for enterprise. They will care who created which key and what it did.

---

## Actor 9: Open-source maintainer

**Bias / confidence:** 8  
**Why:** Agents can help triage issues, fix bugs, and maintain docs.

**Before-platform struggles:**

```txt
Too many issues
PR review fatigue
Bug reproduction takes time
Limited maintainer capacity
```

**Desired outcomes:**

```txt
Spawn agent from issue
Open draft PR
Run tests
Explain changes
Keep permissions narrow
```

**API key relevance:** Medium-high. GitHub issue automation may use API keys.

---

## Actor 10: Agency / consultant

**Bias / confidence:** 8  
**Why:** They manage many client repos and need separation.

**Before-platform struggles:**

```txt
Multiple clients
Different repos and policies
Hard to track costs per client
Risk of cross-client leakage
```

**Desired outcomes:**

```txt
Tenant/client separation
Per-client keys
Per-repo restrictions
Run history
Billing attribution
```

**API key relevance:** Very high. They may need many scoped keys.

---

## Actor 11: Product manager

**Bias / confidence:** 7  
**Why:** PMs may not spawn agents programmatically, but they may request analysis and track progress.

**Before-platform struggles:**

```txt
Hard to understand codebase status
Needs feature feasibility answers
Depends on engineers for code explanations
```

**Desired outcomes:**

```txt
Ask questions about repo
Get architecture summaries
Track agent-generated PRs
Understand risks
```

**API key relevance:** Low. Mostly UI user.

---

## Actor 12: QA engineer

**Bias / confidence:** 8  
**Why:** Agents can generate tests, reproduce bugs, and inspect failures.

**Before-platform struggles:**

```txt
Bug reproduction is slow
Test coverage gaps
CI failure triage
Manual regression work
```

**Desired outcomes:**

```txt
Generate tests
Run failing test scenarios
Create bug-fix PRs
Attach logs and reports
```

**API key relevance:** Medium. QA automation may call the API.

---

## Actor 13: Developer tools company

**Bias / confidence:** 8  
**Why:** They may embed your agent platform into their own product.

**Before-platform struggles:**

```txt
Wants agent capability without building infra
Needs white-label or API-first workflows
Needs webhooks and status streams
Needs predictable billing
```

**Desired outcomes:**

```txt
Spawn agents from their app
Use their own UI
Receive structured events
Use scoped API keys
Control customer separation
```

**API key relevance:** Extremely high. This is one of the strongest API-first use cases.

---

## Actor 14: Internal tools team

**Bias / confidence:** 8  
**Why:** Internal teams often want automation for repo maintenance and repetitive workflows.

**Before-platform struggles:**

```txt
Many internal repos
Lots of repetitive updates
Hard to coordinate permissions
CI noise
```

**Desired outcomes:**

```txt
Scheduled maintenance agents
Dependency update agents
Repo cleanup
Codebase reports
Service account keys
```

**API key relevance:** Very high.

---

## Actor 15: Data / ML engineer

**Bias / confidence:** 6  
**Why:** They may care if agents run notebooks, pipelines, or infra scripts, but your initial product is coding-agent focused.

**Before-platform struggles:**

```txt
Complex environments
GPU dependencies
Long-running jobs
Notebook-to-code maintenance
```

**Desired outcomes:**

```txt
Custom Docker images
Environment profiles
Model/key routing
Artifact capture
```

**API key relevance:** Medium.

---

## Actor 16: SRE

**Bias / confidence:** 7  
**Why:** SREs may use agents for incident analysis, but autonomous infra mutation is risky.

**Before-platform struggles:**

```txt
Incidents require fast context gathering
Logs are noisy
Runbooks get stale
Unsafe automation is scary
```

**Desired outcomes:**

```txt
Read-only incident agents
Runbook generation
PRs for config fixes
Strict approval gates
```

**API key relevance:** High if integrated with internal incident tooling.

---

## Actor 17: Enterprise admin

**Bias / confidence:** 8  
**Why:** Becomes important as soon as teams/orgs use the system.

**Before-platform struggles:**

```txt
Needs centralized control
Needs user/team management
Needs key governance
Needs retention settings
```

**Desired outcomes:**

```txt
Org-wide policies
Team-scoped keys
Audit exports
SSO/SCIM later
Tenant-wide kill switch
```

**API key relevance:** Very high.

---

## Actor 18: Billing / finance owner

**Bias / confidence:** 7  
**Why:** Background agents can create unpredictable spend.

**Before-platform struggles:**

```txt
AI spend is hard to attribute
Model costs vary
Compute costs are hidden
Teams may overspend
```

**Desired outcomes:**

```txt
Spend by key
Spend by repo
Spend by team
Monthly caps
Budget alerts
```

**API key relevance:** High. API keys should be cost attribution units.

---

## Actor 19: External CI/CD system

**Bias / confidence:** 9  
**Why:** This is one of the most practical machine actors.

**Before-platform struggles:**

```txt
CI fails
No automatic repair loop
Logs are hard to interpret
Human devs must triage
```

**Desired outcomes:**

```txt
Call API on failed workflow
Spawn repair agent
Open draft PR
Report result back to CI
```

**API key relevance:** Extremely high. CI-specific keys should be a first-class template.

---

## Actor 20: Agent sandbox itself

**Bias / confidence:** 10  
**Why:** The sandbox is a machine actor with its own identity and credentials.

**Before-platform struggles:**

```txt
Needs runtime instructions
Needs repo token
Needs model key
Needs command channel
Needs to stream results
```

**Desired outcomes:**

```txt
Fetch run contract
Call LiteLLM
Clone repo
Stream events
Request approvals
Exit cleanly
```

**API key relevance:** It should not use a platform API key. It should use a short-lived run token.

---

## Actor 21: LiteLLM gateway

**Bias / confidence:** 9  
**Why:** If you use LiteLLM centrally, it becomes a major system actor.

**Before-platform struggles:**

```txt
Needs provider keys
Needs virtual key validation
Needs routing context
Needs budgets
Needs logging metadata
```

**Desired outcomes:**

```txt
Authenticate run-scoped key
Route to correct provider
Track usage
Enforce budgets
Support fallback
```

**API key relevance:** It should receive/control LiteLLM virtual keys, not platform API keys.

---

## Actor 22: GitHub App installation

**Bias / confidence:** 10  
**Why:** GitHub access is central to the product.

**Before-platform struggles:**

```txt
Needs repo-scoped permissions
Needs short-lived installation tokens
Needs PR/branch operations
Needs webhook event handling
```

**Desired outcomes:**

```txt
Safe repo access
Per-tenant installation mapping
PR creation
Commit status updates
Webhook-driven automation
```

**API key relevance:** Platform API key may request a run, but GitHub App tokens perform repo operations.

---

## Actor 23: Webhook receiver in customer system

**Bias / confidence:** 7  
**Why:** If developers spawn agents from servers, they will want callbacks.

**Before-platform struggles:**

```txt
Polling is annoying
Needs status updates
Needs structured result data
Needs verification
```

**Desired outcomes:**

```txt
run.started
run.needs_approval
run.pr_opened
run.failed
run.completed
```

**API key relevance:** Webhook signing secrets are separate from API keys.

---

## Actor 24: Evaluation / grading agent

**Bias / confidence:** 8  
**Why:** You already care about evals and rubrics.

**Before-platform struggles:**

```txt
Hard to know if agent succeeded
Tests are not enough
PR quality varies
Policy compliance is subjective
```

**Desired outcomes:**

```txt
Grade result
Enforce rubric
Request revision
Block PR if needed
```

**API key relevance:** Eval runs may be triggered by API keys but should have separate model budgets/routes.

---

## Actor 25: Future marketplace/plugin developer

**Bias / confidence:** 5  
**Why:** Speculative, but possible if you expose tools/skills/plugins later.

**Before-platform struggles:**

```txt
Wants to extend agent behavior
Needs safe integration boundaries
Needs test environments
```

**Desired outcomes:**

```txt
Register tools
Use scoped credentials
Get observability
Avoid tenant data leaks
```

**API key relevance:** Later-stage. Could require developer keys, app credentials, or OAuth.

---

# 9. Actor summary table

| Actor | Bias / confidence | API key relevance | Main desired outcome |
|---|---:|---:|---|
| Solo developer | 10 | Medium | Fast patch/PR |
| Developer backend | 10 | Very high | Spawn agents programmatically |
| Technical founder | 9 | Medium | Build faster safely |
| Engineering manager | 9 | High | Visibility and control |
| Platform engineer | 10 | Very high | Governed automation |
| DevOps engineer | 9 | High | CI/env repair |
| Security engineer | 10 | Very high | Secret and policy safety |
| Compliance reviewer | 7 | High | Auditability |
| OSS maintainer | 8 | Medium-high | Issue-to-PR automation |
| Agency/consultant | 8 | Very high | Multi-client separation |
| Product manager | 7 | Low | Codebase understanding |
| QA engineer | 8 | Medium | Test/bug automation |
| Devtools company | 8 | Extremely high | Embed agent infra |
| Internal tools team | 8 | Very high | Scheduled repo automation |
| Data/ML engineer | 6 | Medium | Custom environments |
| SRE | 7 | High | Read-only incident help |
| Enterprise admin | 8 | Very high | Governance |
| Finance owner | 7 | High | Cost attribution |
| CI/CD system | 9 | Extremely high | Auto-repair failed builds |
| Agent sandbox | 10 | Internal only | Execute one run |
| LiteLLM gateway | 9 | Internal/model key | Route and meter models |
| GitHub App | 10 | Separate token | Repo operations |
| Customer webhook receiver | 7 | Separate secret | Receive updates |
| Eval agent | 8 | Indirect | Grade quality |
| Plugin developer | 5 | Future | Extend platform |

---

# 10. The API key product experience

The key creation UI should ask:

```txt
What is this key for?

[ ] Spawn draft PR agents
[ ] Run read-only analysis agents
[ ] Repair failed CI
[ ] Run evals only
[ ] Manage environments
[ ] Custom
```

Then ask:

```txt
Where can it operate?

Repos:
  [x] acme/web-app
  [ ] acme/billing-service

Environments:
  [x] dev
  [x] staging
  [ ] production

Agent modes:
  [x] read-only
  [x] suggest patch
  [x] draft PR
  [ ] ready PR
  [ ] auto-merge
```

Then ask:

```txt
Limits:

Max concurrent runs: 2
Max runtime per run: 30 minutes
Max spend per run: $5
Monthly spend cap: $100
Expiration: 90 days
IP allowlist: optional
```

Then show:

```txt
This key can:
  create draft PR agent runs
  use staging environment
  operate only on acme/web-app
  spend up to $5 per run

This key cannot:
  access production secrets
  merge PRs
  use unrestricted models
  operate on other repos
```

This is how you prevent API keys from becoming mysterious superpowers.

---

# 11. Key risk areas

## Risk 1: API key becomes too powerful

Mitigation:

```txt
default to repo-restricted keys
default to draft PR only
default to no production secrets
default to expiration
require explicit approval for dangerous scopes
```

## Risk 2: API key leaks

Mitigation:

```txt
hash stored keys
recognizable key prefixes
secret scanning later
instant revocation
cascade revoke child credentials
usage anomaly alerts
```

## Risk 3: API key spawns expensive runs

Mitigation:

```txt
per-key budgets
per-run budgets
concurrency limits
LiteLLM virtual key limits
sandbox runtime caps
```

## Risk 4: API key bypasses human approval

Mitigation:

```txt
separate agents:runs:create from agents:runs:approve
never allow auto-approval by default
audit every approval
require elevated role for approval-capable keys
```

## Risk 5: API key creates confusing ownership

Mitigation:

```txt
service accounts
owner field
created_by field
run attribution
last used logs
key transfer or rotation workflows
```

---

# 12. My recommended v1 API key system

Start with four key templates:

```txt
1. Read-only analysis key
2. Draft PR agent key
3. CI repair key
4. Eval runner key
```

Use these default restrictions:

```txt
No production secrets
No auto-merge
No approval bypass
No unrestricted repo access
No raw provider keys exposed
Short-lived child credentials only
Run-level budgets required
```

Support these endpoints:

```txt
POST   /v1/api-keys
GET    /v1/api-keys
DELETE /v1/api-keys/:id

POST   /v1/agent-runs
GET    /v1/agent-runs/:id
GET    /v1/agent-runs/:id/events
POST   /v1/agent-runs/:id/cancel

GET    /v1/repos
GET    /v1/environments
GET    /v1/evals
```

Defer these until later:

```txt
API keys creating API keys
API keys managing secrets
API keys bypassing approvals
API keys accessing production environments
API keys controlling arbitrary sandbox provider choices
```

---

# 13. The clean mental model

Use this separation:

```txt
Human user:
  logs in, creates policies, creates API keys, reviews approvals

Platform API key:
  allows external systems to request agent work

Control plane:
  authorizes, limits, creates run contract

Agent run token:
  lets one sandbox talk to your backend

LiteLLM virtual key:
  lets one run call models with budget and routing

GitHub token:
  lets one run operate on one allowed repo

Audit log:
  ties all of it together
```

That gives you an expressive API-driven platform without letting API keys become uncontrolled master credentials.

## Prompt:
6/2/2026, 4:01:19 AM

Okay, next pick the three most underserved, and high-benefit, actors for this type of system. Consider the problems they face, the before state, and how this platform would be an after state for them. Also, think about a demo: if I were creating a demo, what would be the wow moment for them?

Please don't give a direct answer for the wow moment during a demo. Instead, present about 10 highly varied, distinctly different possibilities, each with strong viability. Then include some questions to prompt thinking about additional possibilities you haven't considered regarding the wow moment.

## Response:
6/2/2026, 4:01:23 AM

> **Choosing underserved high-benefit segments**
>
> It's clear that the user wants strategic advice, not a direct answer. I need to suggest underserved high-benefit sectors, like platform/internal tools teams, agencies/consultants, or DevOps/CI/CD teams. I'll avoid solo devs due to existing solutions like Cursor and Codex. I should show possible transformations before and after, with 10 possibilities instead of a direct "wow moment."
>
> **Choosing underserved high-benefit actors**
>
> I’m thinking through potential underserved high-benefit actors. Internal platform/developer teams, agencies handling many clients, or CI/CD owners seem intriguing. For the user, API-first product teams or devtools companies needing agent infrastructure seem promising. I’ll focus on combining the best possible three actors in high-need scenarios.
>
> Thought for 12s

I would **not** pick solo developers first. They are high-benefit, but they are already heavily served by Cursor, Claude Code, Codex, Devin-like tools, OpenCode, and IDE-native agents.

The underserved opportunity is more API-first and operations-heavy:

```txt
1. Internal platform / DevEx teams
2. API-first devtool/product companies embedding agents
3. Agencies / consultants managing many client codebases
```

These actors need **multi-tenant orchestration, policy, secrets, evals, auditability, and API-driven agent spawning** more than they need another chat box.

---

# 1. Internal Platform / DevEx Teams

**Bias / confidence:** 9.5 / 10  
**Why this actor is underserved:** Most coding-agent tools focus on individual developers. Internal platform teams need governed automation across many repos, teams, environments, permissions, budgets, and secrets.

## Before state

They are dealing with:

```txt
Many repos
Many teams
CI failures everywhere
Inconsistent environment setup
Developers using random AI tools
No centralized audit trail
No model spend governance
No standard agent policy
Security worried about secrets
Management asking, “What is AI actually doing?”
```

The platform team may want agents, but they cannot just say:

> “Everyone install a coding assistant and give it repo access.”

That creates chaos.

## After state

Your platform becomes their internal agent control layer:

```txt
Every agent run has a tenant, repo, environment, policy, budget, trace, and audit log.

Every model call goes through LiteLLM.

Every sandbox gets short-lived credentials.

Every repo can have an environment profile.

Every team can define agent rules.

Every run can produce a PR, report, eval result, and trace.
```

## High-benefit outcomes

They want:

```txt
Controlled agent rollout
Repo-by-repo enablement
Team-specific policies
Safe API keys for internal automations
Centralized logs and traces
Cost visibility
Sandbox isolation
Secret-safe workflows
```

## Why this is valuable

This actor can become your **enterprise wedge**.

They do not just want an agent. They want an **agent operating system for the company**.

---

# 2. API-First Devtool / Product Companies

**Bias / confidence:** 9 / 10  
**Why this actor is underserved:** Many companies want agent capabilities inside their own product, but they do not want to build sandboxes, GitHub App auth, LiteLLM routing, BYOK, run logs, evals, PR flows, or environment setup.

## Before state

They want to ship features like:

```txt
“Fix this issue”
“Generate a PR”
“Analyze this repo”
“Review this code”
“Repair this failing build”
“Explain this codebase”
```

But to do that, they need:

```txt
GitHub integration
sandbox execution
model routing
secret management
agent event streams
tool-call logging
environment setup
PR creation
evals
billing controls
```

That is a huge infrastructure burden.

## After state

They call your API:

```txt
POST /v1/agent-runs
```

And get:

```txt
run ID
event stream
structured tool events
diffs
PR URL
eval results
logs
webhook callbacks
```

They can embed your agent runs into their own UI.

## High-benefit outcomes

They want:

```txt
Agent infrastructure without building it
Simple API key model
Embeddable agent runs
Webhooks
Structured event streams
White-labelable flows later
BYOK/model routing
Safe customer isolation
```

## Why this is valuable

This actor makes your platform more than a SaaS app.

It becomes **agent infrastructure as a service**.

This is especially aligned with your API-key thinking.

---

# 3. Agencies / Consultants / Fractional CTOs

**Bias / confidence:** 8.5 / 10  
**Why this actor is underserved:** They work across many clients, many repos, many tech stacks, and messy inherited codebases. They need speed, separation, evidence, and trust.

## Before state

They face:

```txt
Client codebases are messy
Setup instructions are outdated
Every repo has a different stack
Small fixes consume too much time
Clients want progress reports
Security boundaries are unclear
Hard to track work across clients
Hard to prove what was done
```

They may already use coding agents manually, but the work is not organized.

## After state

Your platform lets them create controlled workspaces per client:

```txt
Client A tenant
  repos
  policies
  environment profiles
  API keys
  run history

Client B tenant
  separate repos
  separate secrets
  separate logs
  separate billing
```

They can run agents to:

```txt
audit a repo
fix tests
generate docs
prepare PRs
summarize architecture
triage issues
repair setup
```

## High-benefit outcomes

They want:

```txt
Multi-client separation
Fast codebase understanding
Repeatable agent workflows
PRs they can review before showing clients
Reports they can send to clients
Evidence of work
Lower delivery cost
```

## Why this is valuable

They are likely to tolerate imperfect automation because their current workflow is already messy.

They may also pay earlier because the platform directly improves margin.

---

# Runners-up

These are also strong, but I would treat them as secondary segments:

```txt
CI/CD automation owners
QA engineers
Security teams
Open-source maintainers
Solo developers
Technical founders
SRE teams
```

The reason I do not pick them top-three is that they are either narrower, more sensitive to safety, or more likely to be absorbed into one of the three stronger actors above.

---

# Demo possibilities

Instead of choosing one “wow moment,” here are **10 distinct demo directions** that could each be viable.

## 1. Failed CI to draft PR

Target actor:

```txt
Internal DevEx team
CI/CD automation owner
Agency
```

Demo flow:

```txt
A test fails.
The platform receives a webhook.
An agent run starts automatically.
The agent inspects logs, finds the failing test, patches code, reruns tests, and opens a draft PR.
```

Why it is viable:

```txt
Clear before/after
Easy to understand
Strong business value
Shows automation without being too magical
```

---

## 2. Messy repo to environment profile

Target actor:

```txt
Platform team
Agency
Technical founder
```

Demo flow:

```txt
Connect a repo with incomplete setup docs.
The environment agent inspects package files, README, workflows, .env.example, Docker files, and scripts.
It proposes install/test/build commands.
It detects missing Postgres/Redis/secrets.
It creates a verified environment profile.
```

Why it is viable:

```txt
Environment setup is a real pain
Shows agentic infrastructure value
Differentiates you from simple chat agents
```

---

## 3. One API call spawns a governed agent

Target actor:

```txt
API-first devtool company
Internal tools team
Developer backend user
```

Demo flow:

```txt
Show a small server-side code snippet.
It calls POST /v1/agent-runs with an API key.
The UI opens a live run with events, tool calls, model usage, and PR status.
```

Why it is viable:

```txt
Strong API-first positioning
Makes the product feel embeddable
Highlights your credential architecture
```

---

## 4. Multi-tenant client separation

Target actor:

```txt
Agency
Consultant
Enterprise admin
```

Demo flow:

```txt
Switch between Client A and Client B.
Show separate repos, secrets, policies, API keys, run history, and model spend.
Spawn similar agent runs in both without cross-contamination.
```

Why it is viable:

```txt
Shows trust
Shows business readiness
Makes multi-tenant architecture visible
```

---

## 5. Secret-safe sandbox run

Target actor:

```txt
Security engineer
Platform engineer
Enterprise admin
```

Demo flow:

```txt
Agent needs a model key and GitHub token.
The UI shows that the sandbox receives only short-lived run credentials and a LiteLLM virtual key.
Raw BYOK secrets never enter the sandbox.
Logs are redacted.
A stop action revokes all child credentials.
```

Why it is viable:

```txt
Turns a scary architecture into a trust-building story
Good for serious buyers
Harder for simple competitors to demonstrate
```

---

## 6. LiteLLM routing and cost control

Target actor:

```txt
Platform team
Finance owner
Devtool company
```

Demo flow:

```txt
A planner uses a strong expensive model.
A searcher uses a cheaper model.
A summarizer uses a small model.
The run trace shows model calls, cost, route, agent role, and budget.
```

Why it is viable:

```txt
Shows practical control
Makes model orchestration tangible
Strongly supports your gateway architecture
```

---

## 7. Agent eval blocks bad PR

Target actor:

```txt
Engineering manager
QA engineer
Security engineer
```

Demo flow:

```txt
Agent creates a working patch.
Tests pass.
But a rubric eval catches that the diff touches an unrelated file or lacks a migration test.
The system asks the agent to revise before opening the PR.
```

Why it is viable:

```txt
Shows quality control
Avoids “agent made code, trust me”
Makes evals feel operational, not academic
```

---

## 8. Existing codebase architecture review

Target actor:

```txt
Agency
Technical founder
Engineering manager
Product manager
```

Demo flow:

```txt
An agent fan-out scans a repo.
Different agents inspect backend, frontend, auth, database, deployments, and tests.
They create Markdown docs and a final architecture report.
```

Why it is viable:

```txt
Useful even before code mutation
Low-risk
Great for messy or inherited codebases
```

---

## 9. Human approval checkpoint

Target actor:

```txt
Security engineer
Engineering manager
Platform team
```

Demo flow:

```txt
Agent wants to add a dependency or touch a protected path.
The system pauses.
User sees reason, diff, command, expected impact, and policy source.
User approves or rejects.
```

Why it is viable:

```txt
Shows control
Makes autonomy feel safe
Good bridge between manual and automatic operation
```

---

## 10. Agent memory improves second run

Target actor:

```txt
Agency
Platform team
Solo developer
```

Demo flow:

```txt
First run discovers repo quirks:
- use pnpm
- tests require mock Postgres
- auth tests need a special command

Those are saved as approved repo memory/environment notes.

Second run starts faster and makes better choices.
```

Why it is viable:

```txt
Shows compounding value
Makes your storage/memory system meaningful
Suggests the platform gets better over time
```

---

# Questions to discover more demo possibilities

Use these to think beyond the obvious demos.

## User pain questions

```txt
What task do users already hate doing every week?
What task is important but always delayed?
What task is too small to assign but too annoying to ignore?
What task requires context from many files?
What task becomes valuable if repeated across 20 repos?
```

## Trust questions

```txt
What would make a skeptical engineering manager say, “Okay, I can let this run”?
What would make a security engineer feel safer, not more worried?
What visible boundary makes the agent feel controlled?
What evidence does the user need before approving a PR?
```

## API-first questions

```txt
What could a customer trigger from their own product with one API call?
What could be embedded into another developer tool?
What event stream would make another product feel agent-native?
What webhook result would be immediately useful to a customer?
```

## Multi-tenant questions

```txt
What demo makes tenant separation obvious?
What demo shows client/repo/environment isolation without explaining it too much?
What would convince an agency that client data will not mix?
What would convince an enterprise admin that they can govern this?
```

## Cost/control questions

```txt
What demo shows that expensive models are used only when worth it?
What demo shows a budget stopping an agent safely?
What demo shows routing from planner model to cheaper worker model?
What demo shows spend attribution by repo, run, API key, or agent role?
```

## Environment questions

```txt
What repo setup problem feels painful enough that solving it is memorable?
What happens when a repo has missing secrets?
What happens when tests require Postgres, Redis, S3, or a fake service?
Can the demo show the platform learning the setup once and reusing it?
```

## Before/after questions

```txt
What did the user have to do manually before?
What does the platform now do in one controlled run?
What report, PR, artifact, or decision exists at the end?
What would the user send to their boss, client, or team afterward?
```

---

# My strongest strategic read

The top positioning is probably:

```txt
An API-first, multi-tenant control plane for safe background coding agents.
```

Not:

```txt
A better coding chatbot.
```

The three most underserved actors all benefit from that positioning:

```txt
Internal platform teams
API-first devtool companies
Agencies/consultants
```

They have different surfaces, but the same underlying need:

```txt
Safely spawn agents.
Constrain them.
Observe them.
Evaluate them.
Reuse their environment knowledge.
Track what they did.
Stop them when needed.
```

## Prompt:
6/2/2026, 4:19:26 AM

Create a huge package with all of the docs. Create docs for all of the subsystems and points of active exploration. Create user docs with actors, issues they have and hate, their before, and after, as well as all potential wow moments for demos. 

Include page flows, and things that would be missing if I didn't add them.

Personally, I'll be using Cloudflare, vite, a frontend and backend system, react, better-auth, drizzle, postgresql for the user db, and cloudflare workers + sqlitedb for managing permitting of message and session information (where postgres will store a lot of the important stuff like metadata, etc), but most of the chat history will be in the sqlite db with the ability to pull chat llogs based on permissions system. Most of the system will be on cloudflare servers and workers, with another system being the agent controller in python (if node void/hono is better will use that) to manage sandboxes + snapshot like modal, k8s, or daytona. 

Also include another set of docs that explain the steps to get such a system out iteratively with each step being a complete app. I'll be using something like babysitter to ensure the app is done completely without gaps (https://github.com/a5c-ai/babysitter).

I'm pretty sure I missed a lot, so really think through all edge stuff I forgot to mention but will surely need.

## Response:
6/2/2026, 4:19:27 AM

> **Creating a zip of markdown files for user request**
>
> The user asks for a package of docs in a zip file, not necessarily in docx format. I think I can create this as a markdown file package, which doesn’t require the docx editing skill. There's no need for fancy API tools. Maybe I'll check the GitHub repo mentioned to ensure I have current info.
>
> **Planning documentation creation and citation process**
>
> I’m thinking about creating the requested docs, making sure I’ve got accurate and current info. Cloudflare, Better Auth, and Babysitter specifics need to be up-to-date, so I may browse official docs and cite any facts. I should include references, maybe with footnotes. Ultimately, I'll generate files and provide a link for the user.
>
> **Browsing current details for Babysitter and Cloudflare**
>
> I should browse the current details for Babysitter and Cloudflare D1, especially for SQL database and Workers Durable Objects. I need to confirm whether D1 is serverless SQL built on SQLite. For Better Auth, I might need to check API key docs too. I'll make sure to cite any official sources used.
>
> **Browsing Babysitter, Cloudflare D1, and API docs**
>
> [GitHub - a5c-ai/babysitter: Babysitter enforces obedience on agentic ...](https://github.com/a5c-ai/babysitter)
> [Overview · Cloudflare D1 docs](https://developers.cloudflare.com/d1/)
> [API Key | Better Auth](https://better-auth.com/docs/plugins/api-key)
> [a5c.ai | Babysitter - AI Development Process Automation](https://www.a5c.ai/)
> [API Keys | Better Auth Console](https://better-auth-console.com/docs/api-keys)
> [@a5c-ai/babysitter - npm](https://www.npmjs.com/package/%40a5c-ai/babysitter)
> [D1 Database | cloudflare/workers-rs | DeepWiki](https://deepwiki.com/cloudflare/workers-rs/3.4-d1-database)
> [API Key - Better Auth UI](https://better-auth-ui.com/docs/shadcn/plugins/api-key)
> [How to Use Cloudflare D1 Database - oneuptime.com](https://oneuptime.com/blog/post/2026-01-27-cloudflare-d1-database/view)
> [Cloudflare D1 Deep-Dive: SQLite at the Edge — Pickuma](https://pickuma.com/for-dev/cloudflare-d1-serverless-database-review/)
> [better_auth_api - Rust - Docs.rs](https://docs.rs/better-auth-api)
> [Getting Started with Cloudflare D1: A Visual Guide — MyD1 Blog](https://myd1.app/blog/getting-started-d1-visual)
> [Better Auth: Structure and Permissions with the Organization Plugin](https://www.premieroctet.com/blog/en/better-auth-structure-and-permissions-with-the-organization-plugin)
>
> **Creating a large documentation package**
>
> I need to create a big package with around 50 docs, potentially under docs/design. I'll generate a zip file with the structure in /mnt/data. It may include notes with references. I think I’ll only cite sources in the final package, keeping content rich and the process structured. I'll generate everything using Python.
>
> **Organizing documentation for subsystems and exploration**
>
> To create a comprehensive documentation package, I'll include a variety of topics: README, stack assumptions, architecture overview, frontend/backend breakdowns, Cloudflare workers, Postgres DB, Better Auth, various systems for storage, security, and APIs. I'll also document design decisions, requirements, and iterative build steps for each app feature.
>
> Thought for 37s

I’ll make this as a repo-ready Markdown documentation package that extracts under `docs/design/`, with subsystem docs, actor/user research, page flows, edge cases, architecture decisions, iterative build plan, and prompts/checklists for your agents/babysitter-style completion workflow.

I found that Babysitter is positioned around repeatable agentic workflows, quality gates, breakpoints, and artifact trails, which fits your goal of using it to force complete, gap-free implementation passes. I’ll bake that into the iterative build docs and completion checklists.

## Prompt:
6/2/2026, 4:29:31 AM

You made made a huge fuck-up. Try again? You messed up when writing the triple ticks for codeblocks in md. instead of keeping the code in python and running it, your chat breaks the python, then dumps the output to the machine.

## Response:
6/2/2026, 4:29:38 AM

> **Considering file creation for user request**
>
> It looks like I need to create a file for the user, using some Python code for that in a visible way. I will ensure it's properly formatted so the backticks don’t cause issues. Since this is more of a technical response, I’ll avoid unnecessary markdown and keep it short, while being careful with visibility.
>
> **Addressing user's complaint about file creation**
>
> Looks like the user is upset that the chat broke the Python output, so their request needs thoughtful handling. I’ll use Python to generate the required zip and ensure I don't accidentally expose the code to them. I should double-check how to link the final file for their access safely.
>
> **Planning large-scale document creation**
>
> I need to generate many documents (around 50 files, not too large) without overwhelming the user. To avoid Markdown code block issues, I'll let Python handle the files using a dictionary with raw triple-quoted strings. The goal is to provide the files without outputting any code or extra details.
>
> **Creating design document package**
>
>
> Thought for 2m 38s

You’re right — that failed in a dumb way. I’ll regenerate it without exposing the script, keep the zip rooted under `docs/design/`, and verify the archive contents before I hand it back.

Fixed. I regenerated the package and verified that every file in the archive extracts only under:

```txt
docs/design/background-agent-platform/
```

Download it here:

[background-agent-complete-design-pack.zip](sandbox:/mnt/data/background-agent-complete-design-pack.zip)

It contains **69 files**, including:

```txt
00-overview/
01-product/
02-architecture/
03-api-keys/
04-secrets-byok-litellm/
05-sandboxes-and-agent-controller/
06-environments-and-docker/
07-storage-memory-policies-skills/
08-evals/
09-observability/
10-security/
11-api-surface/
12-data-models/
13-active-explorations/
14-iteration-plan/
checklists/
prompts/
templates/
MANIFEST.md
README.md
```

The zip includes docs for the subsystems, actor/user docs, before/after states, demo possibilities, page flows, missing-system warnings, Cloudflare/Postgres/D1 boundaries, API keys, LiteLLM/BYOK, sandbox/controller design, environment profiles, iterative complete-app phases, and Babysitter-style completion checklists.

## Prompt:
6/2/2026, 11:11:35 AM

What would the UI look like for this system?

## Response:
6/2/2026, 11:11:37 AM

The UI should look less like a normal SaaS dashboard and more like a **cloud coding-agent cockpit**.

Think:

```txt
Cursor chat
+ GitHub PR review
+ terminal logs
+ deployment dashboard
+ API-key/security console
+ multi-tenant admin panel
```

The first version should still start with **one main page**: the chat workspace.

---

# 1. Main Chat Workspace

This is the center of the whole product.

```txt
┌──────────────────────────────────────────────────────────────────────────────┐
│  Workspace: Acme / web-app       main ▼   staging ▼   coding-default ▼       │
│  Status: Running     Spend: $1.42 / $5.00     Provider: Daytona              │
├───────────────────┬───────────────────────────────────────┬──────────────────┤
│ Sessions          │ Agent Thread                          │ Run Context      │
│                   │                                       │                  │
│  Today            │ User                                  │ Repo             │
│  ● Fix CI tests   │ Fix the failing checkout tests and     │ acme/web-app     │
│  ○ Explain repo   │ open a draft PR.                      │                  │
│  ○ Add auth logs  │                                       │ Branch           │
│                   │ Agent                                 │ main             │
│  Yesterday        │ I’ll inspect the failing workflow,     │                  │
│  ○ Setup env      │ reproduce the test failure, and make   │ Environment      │
│  ○ Review PR      │ the smallest safe patch.               │ staging          │
│                   │                                       │                  │
│  Repos            │ ┌───────────────────────────────────┐ │ Model Routes     │
│  web-app          │ │ Tool: read_ci_logs                │ │ Planner: GPT-5.5 │
│  api-server       │ │ Status: complete                  │ │ Worker: small    │
│  docs-site        │ └───────────────────────────────────┘ │                  │
│                   │                                       │ Changed Files    │
│                   │ ┌───────────────────────────────────┐ │ 3 files          │
│                   │ │ Terminal                          │ │                  │
│                   │ │ pnpm test checkout                │ │ Evals            │
│                   │ │ FAIL checkout.test.ts             │ │ Tests: pending   │
│                   │ └───────────────────────────────────┘ │ Security: pending│
│                   │                                       │                  │
│                   │ ┌───────────────────────────────────┐ │ Actions          │
│                   │ │ Diff Preview                      │ │ [Stop Run]       │
│                   │ │ checkout.ts                       │ │ [Open Diff]      │
│                   │ │ + fixed session mock              │ │ [Approve PR]     │
│                   │ └───────────────────────────────────┘ │                  │
├───────────────────┴───────────────────────────────────────┴──────────────────┤
│  Ask the agent...                                      [Run tests] [Show diff] │
└──────────────────────────────────────────────────────────────────────────────┘
```

This page should be **alive**. The user should see the agent working through events:

```txt
Planning
Searching files
Reading code
Running command
Editing file
Running tests
Evaluating result
Opening PR
Waiting for approval
```

The chat thread is not just text. It contains **rich cards**:

```txt
Tool card
Terminal card
Subagent card
Diff card
Eval card
Approval card
PR card
Environment issue card
Secret missing card
Model usage card
```

---

# 2. Start / Initialization Page

This is the “Google bar” / Cursor-style entry point.

```txt
┌──────────────────────────────────────────────────────────────┐
│                                                              │
│                 What should the agent do?                    │
│                                                              │
│    ┌────────────────────────────────────────────────────┐    │
│    │ Fix failing tests, explain a repo, or create a PR… │    │
│    └────────────────────────────────────────────────────┘    │
│                                                              │
│    Repo:  acme/web-app ▼      Environment: staging ▼          │
│                                                              │
│    Suggested tasks                                           │
│    [Fix failed CI] [Explain this repo] [Review PR]            │
│    [Set up environment] [Generate docs] [Find TODOs]          │
│                                                              │
│    Recent workspaces                                         │
│    ┌────────────────────┐ ┌────────────────────┐             │
│    │ web-app            │ │ api-server         │             │
│    │ 3 runs today       │ │ env setup needed   │             │
│    └────────────────────┘ └────────────────────┘             │
│                                                              │
└──────────────────────────────────────────────────────────────┘
```

Clicking or submitting here routes into the chat workspace.

The start page is mostly for orientation. The chat page is the real product.

---

# 3. Run Detail / Review Page

This is where trust is built.

```txt
┌──────────────────────────────────────────────────────────────────────┐
│ Draft PR: Fix checkout session expiry                                │
│ Status: Awaiting approval      Tests: Passed      Evals: Passed       │
├────────────────────┬─────────────────────────────────────────────────┤
│ Changed Files      │ Split Diff                                      │
│                    │                                                 │
│ checkout.ts        │ - expiresIn: 3600                               │
│ checkout.test.ts   │ + expiresIn: 3600 * 1000                        │
│ session.ts         │                                                 │
│                    │                                                 │
├────────────────────┴─────────────────────────────────────────────────┤
│ Agent Summary                                                        │
│ The failure was caused by seconds being used where milliseconds were  │
│ expected in the session expiry mock.                                 │
│                                                                      │
│ Test Plan                                                            │
│ ✓ pnpm test checkout                                                 │
│ ✓ pnpm lint                                                          │
│                                                                      │
│ Eval Results                                                         │
│ ✓ Tests must pass                                                    │
│ ✓ No secret leaks                                                    │
│ ✓ Diff is minimal                                                    │
│                                                                      │
│ [Approve Draft PR] [Request Changes] [Discard] [Rerun Tests]          │
└──────────────────────────────────────────────────────────────────────┘
```

This page should feel like GitHub PR review, but with extra agent context.

The user should always know:

```txt
what changed
why it changed
what tests ran
what evals passed
what risks remain
who/what started the run
what credentials were used
```

---

# 4. Agent Rules / Environment Page

This is the “control panel” for a repo.

```txt
┌──────────────────────────────────────────────────────────────┐
│ Agent Rules: acme/web-app                                    │
├──────────────────────────────────────────────────────────────┤
│ Tabs: Permissions | Environment | Secrets | Models | Evals   │
├──────────────────────────────────────────────────────────────┤
│                                                              │
│ Agent Mode                                                   │
│  (x) Read-only                                               │
│  (x) Draft PR                                                │
│  ( ) Ready PR                                                │
│  ( ) Auto-merge                                              │
│                                                              │
│ Allowed Paths                                                │
│  src/**                                                      │
│  tests/**                                                    │
│                                                              │
│ Blocked Paths                                                │
│  .env*                                                       │
│  infra/**                                                    │
│  secrets/**                                                  │
│                                                              │
│ Command Approval                                             │
│  [x] Ask before adding dependencies                          │
│  [x] Ask before touching migrations                          │
│  [x] Ask before accessing production secrets                 │
│                                                              │
│ [Save Rules]                                                 │
└──────────────────────────────────────────────────────────────┘
```

Environment tab:

```txt
┌──────────────────────────────────────────────────────────────┐
│ Environment Profile: staging                                 │
├──────────────────────────────────────────────────────────────┤
│ Base image                                                   │
│  node:22-bookworm                                            │
│                                                              │
│ Install commands                                             │
│  corepack enable                                             │
│  pnpm install                                                │
│                                                              │
│ Test commands                                                │
│  pnpm test                                                   │
│                                                              │
│ Services                                                     │
│  postgres:16                                                 │
│  redis:7                                                     │
│                                                              │
│ Required secrets                                             │
│  DATABASE_URL       configured                               │
│  STRIPE_SECRET_KEY  missing                                  │
│                                                              │
│ Validation                                                   │
│  Last verified: 2 hours ago                                  │
│  Commit: a81c3d                                              │
│  Status: passing                                             │
│                                                              │
│ [Run environment check] [Auto-detect setup]                   │
└──────────────────────────────────────────────────────────────┘
```

This page matters because without it, users will feel like the agent is “just guessing.”

---

# 5. API Keys Page

This is important for your API-first product.

```txt
┌──────────────────────────────────────────────────────────────┐
│ API Keys                                                     │
├──────────────────────────────────────────────────────────────┤
│ [Create API Key]                                             │
│                                                              │
│ Name              Scope              Last Used     Status     │
│ CI Repair Bot     draft_pr, ci       5 min ago     active     │
│ Read-only Agent   read_only          yesterday     active     │
│ Old Demo Key      draft_pr           never         revoked    │
│                                                              │
└──────────────────────────────────────────────────────────────┘
```

Create key flow:

```txt
┌──────────────────────────────────────────────────────────────┐
│ Create API Key                                               │
├──────────────────────────────────────────────────────────────┤
│ What is this key for?                                        │
│  ( ) Read-only analysis                                      │
│  (x) Draft PR agent                                          │
│  ( ) CI repair                                               │
│  ( ) Eval runner                                             │
│  ( ) Custom                                                  │
│                                                              │
│ Repos                                                        │
│  [x] acme/web-app                                            │
│  [ ] acme/api-server                                         │
│                                                              │
│ Environments                                                 │
│  [x] dev                                                     │
│  [x] staging                                                 │
│  [ ] production                                              │
│                                                              │
│ Limits                                                       │
│  Max concurrent runs: 2                                      │
│  Max spend per run: $5                                       │
│  Expires: 90 days                                            │
│                                                              │
│ This key can:                                                │
│  ✓ create draft PR runs                                      │
│  ✓ read logs for its own runs                                │
│  ✓ use staging environment                                   │
│                                                              │
│ This key cannot:                                             │
│  ✕ access production secrets                                 │
│  ✕ auto-approve actions                                      │
│  ✕ merge PRs                                                 │
│                                                              │
│ [Create key]                                                 │
└──────────────────────────────────────────────────────────────┘
```

This page should make machine permissions understandable.

---

# 6. Model Gateway / LiteLLM Page

This is where users see BYOK and routing.

```txt
┌──────────────────────────────────────────────────────────────┐
│ Model Gateway                                                │
├──────────────────────────────────────────────────────────────┤
│ Provider Keys                                                │
│                                                              │
│ OpenAI production-key      active      last checked 1h ago    │
│ Anthropic team-key         active      last checked 1h ago    │
│ Gemini fallback-key        invalid     needs attention        │
│                                                              │
│ [Add provider key]                                           │
├──────────────────────────────────────────────────────────────┤
│ Model Routes                                                 │
│                                                              │
│ planning.deep        OpenAI / GPT-5.5      high quality       │
│ coding.default       Anthropic / Sonnet     balanced          │
│ summarize.fast       OpenAI / mini          cheap             │
│ eval.strict          OpenAI / GPT-5.5       strict grader     │
│                                                              │
│ [Create route]                                               │
└──────────────────────────────────────────────────────────────┘
```

Run-level model view:

```txt
Model Usage
────────────────────────────────────
Planner        planning.deep     $0.92
Searcher       summarize.fast    $0.04
Implementer    coding.default    $0.31
Reviewer       eval.strict       $0.15
────────────────────────────────────
Total:                          $1.42
Budget:                         $5.00
```

This is one of your strongest differentiators: **model observability and routing**.

---

# 7. Secrets Page

This should feel like GitHub secrets, but agent-aware.

```txt
┌──────────────────────────────────────────────────────────────┐
│ Secrets                                                      │
├──────────────────────────────────────────────────────────────┤
│ Scope: Organization ▼                                        │
│                                                              │
│ Name                  Scope        Used By       Status       │
│ OPENAI_API_KEY        org          LiteLLM       active       │
│ DATABASE_URL          staging      web-app       active       │
│ STRIPE_SECRET_KEY     repo         web-app       missing      │
│ REGISTRY_TOKEN        team         platform      active       │
│                                                              │
│ [Add secret]                                                 │
└──────────────────────────────────────────────────────────────┘
```

When a run needs a missing secret:

```txt
┌──────────────────────────────────────────────────────────────┐
│ Missing Secret                                               │
├──────────────────────────────────────────────────────────────┤
│ The environment profile requires:                            │
│                                                              │
│ STRIPE_SECRET_KEY                                            │
│                                                              │
│ Options:                                                     │
│ [Add secret] [Use mock value for this run] [Skip Stripe tests]│
└──────────────────────────────────────────────────────────────┘
```

Do not make secrets feel hidden. Make them feel **controlled**.

---

# 8. Run History Page

This is the audit and replay surface.

```txt
┌────────────────────────────────────────────────────────────────────────────┐
│ Run History                                                                │
├────────────┬─────────────┬──────────┬────────────┬────────────┬───────────┤
│ Time       │ Task        │ Repo     │ Actor      │ Status     │ Cost      │
├────────────┼─────────────┼──────────┼────────────┼────────────┼───────────┤
│ 10:42 AM   │ Fix CI      │ web-app  │ CI key     │ PR opened  │ $1.42     │
│ 9:13 AM    │ Setup env   │ api      │ Kevin      │ Passed     │ $0.38     │
│ Yesterday  │ Explain repo│ docs     │ API key    │ Completed  │ $0.22     │
└────────────┴─────────────┴──────────┴────────────┴────────────┴───────────┘
```

Click a run:

```txt
Run #1024
────────────────────────────────────
Started by: CI Repair Bot API key
Repo: acme/web-app
Environment: staging
Sandbox: Daytona
Model gateway: LiteLLM
PR: github.com/acme/web-app/pull/42
Tests: passed
Evals: passed
Cost: $1.42
Trace: trace_abc123

[Open thread] [Open diff] [Export report] [Fork run]
```

---

# 9. Admin / Tenant Settings

This is where the multi-tenant story becomes visible.

```txt
┌──────────────────────────────────────────────────────────────┐
│ Organization Settings                                        │
├──────────────────────────────────────────────────────────────┤
│ Members                                                      │
│ Teams                                                        │
│ API Keys                                                     │
│ GitHub Installations                                         │
│ Secrets                                                      │
│ Model Gateway                                                │
│ Usage & Billing                                              │
│ Audit Logs                                                   │
│ Retention Policy                                             │
│ Security                                                     │
└──────────────────────────────────────────────────────────────┘
```

The admin view should answer:

```txt
Who can spawn agents?
Which repos can agents touch?
Which secrets can agents use?
How much are agents spending?
What did agents do?
Can I stop everything immediately?
```

---

# Overall Navigation

I would use a left sidebar like:

```txt
┌────────────────────┐
│ Agent Platform     │
├────────────────────┤
│ Chat               │
│ Runs               │
│ Repos              │
│ Environments       │
│ API Keys           │
│ Secrets            │
│ Models             │
│ Evals              │
│ Audit Logs         │
│ Settings           │
└────────────────────┘
```

But in the early version, hide most of that and start with:

```txt
Chat
Runs
Settings
```

---

# Visual Style

Dark-mode-first.

```txt
Background: deep slate / near-black
Panels: subtle borders, low contrast
Accent: green or cyan for active agent state
Terminal blocks: monospace
Tool cards: compact, collapsible
Diffs: GitHub-like
Status pills: clear and colorful
```

The product should feel like:

```txt
serious
technical
safe
observable
powerful
not playful
not generic SaaS
```

Avoid:

```txt
big marketing gradients everywhere
overly friendly chatbot bubbles
generic dashboard cards only
hiding terminal/tool details
making the agent feel magical but uninspectable
```

---

# Interaction Flow

```mermaid
flowchart TD
  A[Start Page] --> B[Select Repo and Task]
  B --> C[Chat Workspace]
  C --> D[Agent Streams Events]
  D --> E{Needs Approval?}
  E -->|Yes| F[Approval Card]
  F --> C
  E -->|No| G[Diff / PR Review]
  G --> H{Approve?}
  H -->|Yes| I[Draft PR Opened]
  H -->|No| J[Request Changes]
  J --> C
  I --> K[Run History]
```

---

# The strongest first UI slice

Build this first:

```txt
/chat
```

With mock data:

```txt
repo dropdown
environment dropdown
model route badge
history sidebar
streaming agent thread
tool cards
terminal logs
diff card
eval card
approval card
right context panel
stop button
```

That one page can demonstrate almost the entire product before your backend exists.

The user should be able to type:

```txt
Fix the failing checkout tests and open a draft PR.
```

And see:

```txt
repo selected
agent planning
files searched
tests run
failure found
patch created
tests passed
evals passed
draft PR ready
approval requested
```

That is the UI heart of the system.

## Prompt:
6/2/2026, 11:20:00 AM

Regarding the styling, we can set a default for now, since I’ll be using Shotzi in real life. Also, why is it impossible for me to be able to see the ability for me to be able to mess with my secrets?

## Response:
6/2/2026, 11:20:04 AM

> **Clarifying secret manipulation in UI constraints**
>
> User is asking why they can't manipulate their secrets' visibility in the UI. It’s not impossible; it's a UX design decision. Secrets should remain separate from actions like viewing or editing their values. Redaction, permissions, and audit roles explain this restriction. I'll mention default styling too, since it may be relevant.
>
> Thought for 11s

Yeah, styling can be a default for now. Since you’ll use Shotzi in real life, I’d keep the design docs **style-agnostic** and define only the product layout, information hierarchy, states, and components. The final visual layer can come later.

A good default is:

```txt
Theme: dark-first developer tool
Components: shadcn-style primitives
Layout: chat workspace + side panels
Visual priority: clarity over polish
```

Then later Shotzi can own:

```txt
colors
typography
spacing
motion
component styling
brand feel
```

I did a quick check and didn’t find a clear public “Shotzi” UI/design-system reference, so I’m treating it as your chosen future styling/design workflow rather than assuming specifics.

## On secrets: it is not impossible

You absolutely **should** be able to “mess with your secrets.”

The important distinction is:

```txt
You can manage secrets.
You should not be able to casually view raw secret values after creation.
```

So the UI should let users do all of this:

```txt
Add secret
Update secret
Rotate secret
Delete secret
Disable secret
Change scope
Change environment
Change repo/team access
Test whether it works
See where it is used
See last used time
See which runs used it
See missing required secrets
See secret version history
```

But usually it should **not** show:

```txt
Reveal OPENAI_API_KEY
Reveal DATABASE_URL
Reveal GITHUB_TOKEN
Reveal STRIPE_SECRET_KEY
```

except maybe during initial creation or through a highly privileged break-glass flow.

## The right Secrets UI

You want a page like this:

```txt
Secrets
────────────────────────────────────────────────────
Scope: Organization ▼

Name                  Scope       Status     Last Used
OPENAI_API_KEY        org         active     2 min ago
ANTHROPIC_API_KEY     team        active     1 hour ago
DATABASE_URL          staging     active     yesterday
STRIPE_SECRET_KEY     repo        missing    never
REGISTRY_TOKEN        org         active     3 days ago

[Add Secret]
```

Clicking a secret opens:

```txt
Secret: DATABASE_URL
────────────────────────────────────────────────────
Scope: environment / staging
Repos allowed: web-app, api-server
Status: active
Version: v4
Last rotated: 12 days ago
Last used by: run_1024
Used in:
  - staging environment profile
  - checkout test agent
  - CI repair agent

Actions:
[Update value]
[Rotate]
[Disable]
[Delete]
[Test connection]
[View usage]
[Change scope]
```

Notice what is missing: **“Show raw value.”**

That is intentional.

## Why not show raw values?

Because secrets leak through:

```txt
screenshots
screen sharing
browser extensions
logs
support sessions
copied text
frontend bugs
XSS
browser history
accidental paste
internal admin misuse
```

For your system, the risk is even higher because the secrets might power:

```txt
model provider accounts
GitHub repos
private registries
databases
deployment environments
customer infrastructure
```

So the best UX is:

```txt
You can replace the value.
You can test the value.
You can see usage.
You can rotate the value.
But you cannot casually reveal the value.
```

## There can still be a “break glass” option

For some advanced users, you might add:

```txt
Reveal secret value
```

But only if all are true:

```txt
user has owner/security-admin role
MFA recently verified
reason is required
audit event is created
secret is shown once
short timeout
tenant policy allows reveal
```

Even then, I’d make this optional per tenant.

For v1, I would skip reveal entirely.

## What users should control

Users should control **secret metadata and policy**, not just the value.

```txt
Name
Description
Scope
Allowed repos
Allowed environments
Allowed agent modes
Allowed API keys
Required approval?
Usable by LiteLLM?
Usable by sandbox?
Usable by environment setup?
Expiration
Rotation reminder
```

Example:

```txt
OPENAI_API_KEY
  scope: org
  usable by: LiteLLM only
  not exposed to sandbox
  allowed routes:
    planning.deep
    coding.default
  blocked environments:
    production
```

Example:

```txt
DATABASE_URL
  scope: staging environment
  usable by: sandbox runtime
  requires approval: false
  redacted from logs: true
```

## The missing thing in the UI

You probably need two different pages:

```txt
Secrets
  where users manage encrypted values

Secret Usage / Runtime Access
  where users understand how secrets flow into agent runs
```

A runtime view might say:

```txt
Run #1024 Secret Access
────────────────────────────────────
Raw provider keys exposed to sandbox: no
LiteLLM virtual key created: yes
GitHub installation token created: yes
DATABASE_URL injected: yes
STRIPE_SECRET_KEY injected: no, missing
Secrets redacted from logs: yes
```

That is much more useful than showing the raw secret.

## Best mental model

The UI should say:

```txt
You own the secrets.
You control where they can be used.
The platform prevents accidental exposure.
```

So, no, it is not impossible. The right design is:

```txt
Full management
Full usage visibility
Full rotation/control
No casual raw-value reveal
Strong audit for sensitive actions
```

## Prompt:
6/2/2026, 1:04:49 PM

I need to make an interface, a login screen where I access the entire web app using GitHub auth. But then I am also able to install the application to an organization and get access to various things in order to be able to pull repos, and then just directly after that I'll just plug it into the rest of the system. What's the plan for all that? I'm using Better Auth, and there's an auth-linking system. How does that exactly look? 

I need to have some proof that I have a token from The front end to know that it works and then eventually I’ll be able to integrate it in with the rest of the secret system just design it for me, please

## Response:
6/2/2026, 1:04:50 PM

> **Buscando documentación sobre autenticación y OAuth**
>
> [GitHub - Better Auth](https://better-auth.com/docs/authentication/github)
> [Authorizing OAuth apps - GitHub Docs](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)
> [Social Authentication | better-auth/examples | DeepWiki](https://deepwiki.com/better-auth/examples/3.3-social-authentication)
> [OAuth APP Web Flow - GitHubKit Documentation](https://yanyongyu.github.io/githubkit/quickstart/oauth-web-flow/)
> [GitHub API Integration Guide: REST API, OAuth, Apps & Webhooks (2026)](https://www.getknit.dev/blog/github-api-integration-guide)
> [GitHub - better-auth/better-auth: The most comprehensive authentication ...](https://github.com/better-auth/better-auth)
> [Better Auth Social Providers And OAuth | agent-skills](https://andrewsrigom.github.io/agent-skills/packs/better-auth/better-auth-social-providers-and-oauth/)
> [How to configure an OAuth App from GitHub? - GeeksforGeeks](https://www.geeksforgeeks.org/git/how-to-configure-an-oauth-app-from-github/)
> [Create an installation access token for an app - GitHub v3 REST API](https://share.apidog.com/apidoc/docs-site/347364/api-3488868)
> [How to Add Social Login with BetterAuth](https://blog.openreplay.com/add-social-login-betterauth/)
> [github - How to re-authorize the OAuth Application 'Git Credential ...](https://stackoverflow.com/questions/66475833/how-to-re-authorize-the-oauth-application-git-credential-manager)
> [Better Auth](https://better-auth.cloud/)
> [How to Set Up a GitHub OAuth Application – TheLinuxCode](https://thelinuxcode.com/how-to-set-up-a-github-oauth-application/)
> [HFUL: A Hybrid Framework for User Account Linkage across Location-Aware Social Networks](https://arxiv.org/abs/2201.02830)
>
> Pensado durante 5s

Here’s the clean plan: use **GitHub OAuth through Better Auth for user login**, and use a **GitHub App installation flow for repo/org access**. Treat them as related but separate.

```txt
GitHub OAuth login
  = Who is this human user?

GitHub App installation
  = Which GitHub org/user/repositories has authorized your app?
```

Better Auth handles the login/session/account-linking side. Your own GitHub integration tables handle installations, orgs, repos, and installation tokens.

---

# 1. The user-facing flow

## Step 1: Login screen

The login page is simple:

```txt
┌────────────────────────────────────────────┐
│                                            │
│        Background Agent Platform           │
│                                            │
│   Sign in to manage coding agents, repos,  │
│   environments, API keys, and runs.         │
│                                            │
│        [ Continue with GitHub ]             │
│                                            │
└────────────────────────────────────────────┘
```

When the user clicks the button:

```ts
authClient.signIn.social({
  provider: "github",
  callbackURL: "/onboarding/github"
});
```

Better Auth supports GitHub social auth by configuring `socialProviders.github` with a GitHub client ID and secret, then calling `signIn.social` with `provider: "github"`. ([Better Auth](https://better-auth.com/docs/authentication/github?utm_source=chatgpt.com))

---

## Step 2: Authenticated onboarding page

After login, send the user to:

```txt
/onboarding/github
```

This page checks:

```txt
Are you signed in?                       yes/no
Is your GitHub account linked?           yes/no
Have you installed the GitHub App?        yes/no
Do we have accessible installations?      yes/no
Can we list repositories?                 yes/no
```

UI:

```txt
┌────────────────────────────────────────────┐
│ GitHub setup                               │
├────────────────────────────────────────────┤
│ ✓ Signed in as Kevin Hill                  │
│ ✓ GitHub account linked                    │
│ ✕ GitHub App not installed                 │
│                                            │
│ To let agents inspect repos and open PRs,  │
│ install the GitHub App on an organization  │
│ or personal account.                       │
│                                            │
│        [ Install GitHub App ]              │
└────────────────────────────────────────────┘
```

---

## Step 3: Install GitHub App to org/user

The install button sends the user to GitHub’s app installation page:

```txt
https://github.com/apps/YOUR_APP_NAME/installations/new
```

Optionally include state:

```txt
state=tenant_id:user_id:nonce
```

The user chooses:

```txt
Personal account or organization
All repositories or selected repositories
```

After installation, GitHub redirects to your setup URL if configured.

GitHub Apps are the right mechanism here because app installations can be scoped to an organization/user and selected repositories, and your backend can later create short-lived installation access tokens for that installation. ([GitHub Docs](https://docs.github.com/en/rest/apps/installations?utm_source=chatgpt.com))

---

## Step 4: Installation callback

GitHub redirects to something like:

```txt
/github/install/callback?installation_id=123&setup_action=install&state=...
```

Your backend records:

```txt
installation_id
github_account_id
github_account_login
github_account_type = User | Organization
tenant_id
installed_by_user_id
setup_action
created_at
```

Then you show:

```txt
┌────────────────────────────────────────────┐
│ GitHub App installed                       │
├────────────────────────────────────────────┤
│ Organization: Automation Workz             │
│ Installation ID: 123456                    │
│ Repositories: loading...                   │
│                                            │
│ [Continue to repos]                        │
└────────────────────────────────────────────┘
```

---

## Step 5: Verify repo access

Your backend creates a GitHub App installation token, then lists accessible repos.

GitHub installation tokens are created for a specific app installation and are used to authenticate API requests as that installation. ([GitHub Docs](https://docs.github.com/en/rest/apps/installations?utm_source=chatgpt.com))

Your backend stores repo metadata:

```txt
repo_id
tenant_id
github_installation_id
github_repo_id
owner
name
full_name
private
default_branch
html_url
permissions
selected
last_synced_at
```

Then the UI shows:

```txt
┌────────────────────────────────────────────┐
│ Connected repositories                      │
├────────────────────────────────────────────┤
│ ✓ autoworkz/background-agent-ui             │
│ ✓ autoworkz/resume-builder                  │
│ ✓ autoworkz/job-board                       │
│                                            │
│ [Start with selected repo]                  │
└────────────────────────────────────────────┘
```

At that point, the rest of your system can plug in.

---

# 2. What Better Auth should own

Better Auth should own:

```txt
users
sessions
accounts / linked OAuth accounts
GitHub login identity
organizations / memberships if you use its org plugin
session cookies
```

Conceptually:

```txt
Better Auth user
  ↳ linked GitHub OAuth account
```

Better Auth’s OAuth docs cover social providers, account linking, scopes, access tokens, refresh tokens, and profile mapping. ([Better Auth](https://better-auth.com/docs/concepts/oauth?utm_source=chatgpt.com))

For your app login, you only need enough GitHub OAuth scope to identify the user. You do **not** need broad repo scopes for the user login if repo access comes through the GitHub App.

Use user OAuth for:

```txt
identity
avatar
GitHub username
linking the account
maybe checking which installations the user can access
```

Use GitHub App installation for:

```txt
repo listing
repo cloning
branch creation
PR creation
commit status/checks
webhooks
```

This separation is very important.

---

# 3. What your app should own

Your app should own these tables or equivalent.

## `github_accounts`

Links Better Auth users to GitHub identity.

```txt
id
user_id
github_user_id
github_login
github_avatar_url
github_profile_url
provider_account_id
created_at
updated_at
```

Better Auth may already store account data. This table can be a projection/cache if you want app-specific fields.

---

## `github_app_installations`

This is the important one.

```txt
id
tenant_id
installation_id
account_id              GitHub org/user ID
account_login           e.g. autoworkz
account_type            Organization | User
installed_by_user_id
status                  active | suspended | deleted
repository_selection    all | selected
permissions_json
events_json
created_at
updated_at
last_synced_at
```

---

## `github_repositories`

```txt
id
tenant_id
installation_id
github_repo_id
owner
name
full_name
private
default_branch
html_url
clone_url
archived
disabled
permissions_json
last_synced_at
```

---

## `github_installation_tokens`

I would **not** persist raw tokens unless you have a strong reason.

Prefer:

```txt
installation_id
expires_at
created_at
last_used_at
```

Generate tokens just-in-time and keep them in memory/cache briefly.

---

## `tenant_github_links`

If you use Better Auth organizations, you need a mapping:

```txt
id
tenant_id
better_auth_org_id
github_installation_id
github_account_login
created_at
```

This answers:

```txt
Which GitHub org installation belongs to which app tenant?
```

---

# 4. The auth-linking mental model

There are two links:

## Link A: User account link

```txt
Better Auth user
  ↔ GitHub OAuth account
```

Purpose:

```txt
This human is Kevin.
Kevin signed in with GitHub.
Kevin may belong to tenants/orgs in your app.
```

## Link B: Tenant installation link

```txt
Your tenant
  ↔ GitHub App installation
  ↔ GitHub organization/user account
```

Purpose:

```txt
This tenant has authorized the app to access these repositories.
Agents can use installation tokens for those repos.
```

Do not confuse them.

A user can sign in with GitHub but not install the app.

A tenant can have an installation created by one admin, then used by other tenant members according to your app permissions.

---

# 5. Proof that the frontend has a working auth token

You probably want two kinds of proof:

## A. Better Auth session proof

Frontend calls:

```txt
GET /api/me
```

Backend returns:

```json
{
  "authenticated": true,
  "user": {
    "id": "user_123",
    "name": "Kevin Hill",
    "email": "kevin@example.com",
    "githubLogin": "kevin"
  },
  "tenant": {
    "id": "tenant_123",
    "name": "Automation Workz"
  }
}
```

This proves:

```txt
frontend session cookie works
Better Auth session works
user identity is resolved
tenant context is available
```

In a cookie-based Better Auth app, the frontend does not need to see the raw session token. It just needs a successful authenticated response.

---

## B. GitHub integration proof

Frontend calls:

```txt
GET /api/github/status
```

Backend returns:

```json
{
  "githubUserLinked": true,
  "installations": [
    {
      "id": "inst_123",
      "githubInstallationId": 123456,
      "accountLogin": "autoworkz",
      "accountType": "Organization",
      "repositorySelection": "selected",
      "repoCount": 3,
      "status": "active"
    }
  ]
}
```

Then:

```txt
GET /api/github/repos
```

Returns:

```json
{
  "repos": [
    {
      "id": "repo_123",
      "fullName": "autoworkz/background-agent-ui",
      "defaultBranch": "main",
      "private": true,
      "installationId": "inst_123"
    }
  ]
}
```

This proves:

```txt
GitHub App is installed
backend can mint installation token
backend can list repos
tenant mapping works
```

That is the proof you need before plugging into the agent system.

---

# 6. Recommended onboarding state machine

Represent setup explicitly.

```ts
type GitHubSetupState =
  | "signed_out"
  | "signed_in_no_github_account"
  | "github_account_linked"
  | "app_install_required"
  | "installation_callback_pending"
  | "installation_active_syncing_repos"
  | "ready";
```

UI can render:

```txt
1. Sign in with GitHub
2. Install GitHub App
3. Select repositories
4. Start first agent run
```

---

# 7. Login and install page flow

```mermaid
flowchart TD
  A[Login Page] --> B[Better Auth GitHub OAuth]
  B --> C[Authenticated Session]
  C --> D[GitHub Setup Page]
  D --> E{GitHub App Installed?}
  E -->|No| F[Install GitHub App]
  F --> G[GitHub Installation Callback]
  G --> H[Store Installation]
  H --> I[Sync Repositories]
  E -->|Yes| I
  I --> J[Repo Picker]
  J --> K[Chat Workspace]
```

---

# 8. Backend endpoints

You want something like this:

```txt
GET  /api/me

GET  /api/github/status
GET  /api/github/install-url
GET  /api/github/install/callback
POST /api/github/sync-installation
GET  /api/github/repos
POST /api/github/repos/:repoId/select
```

Later:

```txt
POST /api/agent-runs
GET  /api/agent-runs/:id
GET  /api/agent-runs/:id/events
```

---

# 9. GitHub token model

There are three possible GitHub-related credentials.

## 1. Better Auth GitHub OAuth token

Used for:

```txt
user identity
maybe user-level GitHub API calls
maybe listing installations accessible to the user
```

Do not rely on this for agent repo operations.

## 2. GitHub App private key

Stored server-side only.

Used for:

```txt
creating GitHub App JWT
minting installation tokens
receiving/verifying webhooks
```

Never goes to frontend.

Never goes to sandbox.

## 3. GitHub installation access token

Minted just-in-time.

Used for:

```txt
listing repos
cloning repo
creating branch
pushing branch
opening PR
creating checks/status
```

Can be passed to the sandbox only for that run, and only if needed.

Installation tokens expire and should be treated as short-lived runtime credentials. GitHub’s REST docs describe endpoints for creating installation access tokens and listing repositories accessible to an installation. ([GitHub Docs](https://docs.github.com/en/rest/apps/installations?utm_source=chatgpt.com))

---

# 10. How this plugs into your secret system later

At first, GitHub installation access can be its own integration.

Later, model it like a secret-derived runtime credential:

```txt
GitHub App private key
  stored in platform secret store

GitHub installation token
  minted just-in-time
  scoped to installation/repositories
  passed to sandbox as runtime credential
  revoked/expired after run
```

In the run contract:

```json
{
  "github": {
    "installationId": 123456,
    "repo": "autoworkz/background-agent-ui",
    "tokenMode": "runtime_installation_token",
    "expiresAt": "2026-06-02T18:00:00Z"
  }
}
```

The frontend should never see the raw GitHub installation token.

The frontend only sees proof:

```json
{
  "githubConnected": true,
  "repoAccessVerified": true,
  "repos": [...]
}
```

---

# 11. Minimal proof-of-work implementation

Build this first.

## Login page

```txt
/login
```

Button:

```txt
Continue with GitHub
```

Success route:

```txt
/onboarding/github
```

## GitHub setup page

Show checks:

```txt
✓ Signed in
✓ GitHub account linked
✕ GitHub App installed
✕ Repos synced
```

Button:

```txt
Install GitHub App
```

## Callback

```txt
/api/github/install/callback
```

Stores installation and redirects:

```txt
/onboarding/github?installed=1
```

## Repo sync

Button:

```txt
Sync repositories
```

Calls backend. Backend mints installation token and lists repos.

## Ready state

Once repos exist:

```txt
Continue to Chat Workspace
```

---

# 12. Important UX detail

Do not say:

```txt
Give us access to all your GitHub.
```

Say:

```txt
Install the GitHub App on the repositories where you want agents to work.
You can select specific repositories.
You can remove access from GitHub at any time.
```

And show:

```txt
What the app can do:
  read repo contents
  create branches
  open pull requests
  update checks/statuses

What it cannot do:
  merge PRs unless you enable that later
  access repos you did not install it on
  see secrets stored in GitHub Actions unless permissioned
```

---

# 13. What I would build right now

## Phase 1: Auth proof

```txt
/login
/api/me
/onboarding/github
```

Goal:

```txt
Sign in with GitHub and see authenticated user info.
```

## Phase 2: Install proof

```txt
Install GitHub App
Callback stores installation_id
Status page shows installation active
```

Goal:

```txt
Tenant is linked to GitHub App installation.
```

## Phase 3: Repo proof

```txt
Mint installation token
List repos
Store repos
Show repo picker
```

Goal:

```txt
You can prove your backend has repo access.
```

## Phase 4: Agent plug-in

```txt
Select repo
Create mock agent run
Attach repo_id + installation_id to run contract
```

Goal:

```txt
The rest of your system can now assume repo access is real.
```

---

# 14. Final architecture model

```txt
Better Auth
  owns human login and linked GitHub user identity

Your GitHub integration
  owns GitHub App installations and repo access

Your tenant system
  owns which app tenant can use which installation/repos

Your agent system
  uses repo_id + installation_id to mint short-lived runtime repo tokens

Your frontend
  sees only setup status and repo metadata, never raw GitHub tokens
```

That is the clean plan. Use Better Auth for **who the user is**, GitHub App installation for **what repos the tenant authorized**, and your control plane for **turning that into safe agent runtime access**.

---

**Sources:**

- [GitHub - Better Auth](https://better-auth.com/docs/authentication/github?utm_source=chatgpt.com)
- [REST API endpoints for GitHub App installations - GitHub Docs](https://docs.github.com/en/rest/apps/installations?utm_source=chatgpt.com)

## Prompt:
6/2/2026, 1:23:54 PM

Awesome that’s great and next question. How does the data plan look exactly do I need to use python all the way through or like what setup should I have particularly for that? Right now I have python for everything which is cool for the plane but I wonder it is the best way to do it. I’m probably not gonna do any engineering work until like I know it’s 100% done, but I’m rambling just do some research please.

## Response:
6/2/2026, 1:23:56 PM

> **Investigando opciones tecnológicas para la respuesta**
>
> Parece que necesito investigar un poco sobre las opciones actuales de tecnología. Tal vez también el usuario se refiere a "data plane" en vez de "data plan". Voy a investigar sobre Cloudflare, Workers y su uso con Python. Necesito revisar la documentación oficial para asegurarme de dar una respuesta adecuada.
>
> **Investigando opciones tecnológicas y documentación oficial**
>
> [Write Cloudflare Workers in Python · Cloudflare Workers docs](https://developers.cloudflare.com/workers/languages/python/)
> [Sandboxes | Modal Docs](https://frontend.modal.com/docs/guide/sandboxes)
> [Documentation · Daytona](https://www.daytona.io/docs/en/)
> [Write Cloudflare Workers in 100% Python via Pyodide. - GitHub](https://github.com/cloudflare/workers-py)
> [Cloudflare Workers - Hono](https://hono.dev/docs/getting-started/cloudflare-workers)
> [Write Cloudflare Workers in Python · Cloudflare Workers docs](https://vuink.com/post/qrirybcref-d-dpybhqsyner-d-dpbz/workers/languages/python)
> [Sandbox | modal](https://modal-labs.github.io/libmodal/classes/Sandbox.html)
> [Cloudflare Workers - Hono](https://www.honojs.com/docs/getting-started/cloudflare-workers)
> [cloudflare · PyPI](https://pypi.org/project/cloudflare/)
> [Sandbox Execution Environment | modal-labs/modal-client | DeepWiki](https://deepwiki.com/modal-labs/modal-client/4.3-sandbox-execution-environment)
> [modAL: A modular active learning framework for Python](https://arxiv.org/abs/1805.00979)
>
> Pensado durante 5s

I’d split the system into **control plane** and **data plane**, and I would **not use Python all the way through** unless you have a strong reason. Python is great for the **agent controller / sandbox orchestration / AI runtime**, but your Cloudflare web/API surface is probably better as **TypeScript/Hono/Workers**.

Also, I’m assuming you meant **data plane**, not “data plan.”

## The simplest recommendation

Use this split:

```txt
Control Plane / Web Plane
  Cloudflare Workers + Hono + TypeScript
  Better Auth
  Drizzle
  Postgres
  D1 / SQLite for chat/session/message records
  R2 for artifacts if needed

Agent Data Plane
  Python agent-controller service
  Sandbox providers: Docker, Daytona, Modal, Kubernetes
  LiteLLM gateway
  OTel collector / traces
  Object storage for logs/artifacts
```

This gives you the best of both worlds:

```txt
TypeScript/Workers:
  auth, HTTP APIs, frontend-adjacent code, edge routing, session/chat access

Python:
  agent orchestration, sandbox SDKs, AI frameworks, repo inspection, long-running workers
```

Cloudflare Workers now documents Python Workers, but that does not automatically mean Python is the best fit for your whole web/control surface. Workers are still very naturally aligned with TypeScript/Hono, and Cloudflare’s Hono guide emphasizes Workers bindings for integrating with the Cloudflare platform. ([Cloudflare Docs](https://developers.cloudflare.com/workers/languages/python/?utm_source=chatgpt.com))

---

# What the “data plane” is in your system

The **data plane** is the part that actually runs agent work.

It includes:

```txt
Agent controller
Sandbox lifecycle
Repo checkout
Environment setup
Tool execution
Model calls through LiteLLM
Event streaming
Artifact capture
Snapshot/cache management
Cleanup
```

It should be separate from the app/web layer.

```txt
Frontend / Worker API
  asks for a run

Control Plane
  authorizes and creates the run

Data Plane
  executes the run
```

## Mental model

```mermaid
flowchart TD
  UI[React/Vite UI] --> Worker[Cloudflare Worker API]
  Worker --> Auth[Better Auth]
  Worker --> D1[(D1 Chat/Session DB)]
  Worker --> PG[(Postgres Metadata DB)]
  Worker --> Queue[Run Queue]

  Queue --> Controller[Python Agent Controller]

  Controller --> Provider{Sandbox Provider}
  Provider --> Docker[Local Docker]
  Provider --> Daytona[Daytona]
  Provider --> Modal[Modal]
  Provider --> K8s[Kubernetes]

  Docker --> Runtime[Agent Runtime]
  Daytona --> Runtime
  Modal --> Runtime
  K8s --> Runtime

  Runtime --> LiteLLM[LiteLLM Gateway]
  Runtime --> GitHub[GitHub App / Repos]
  Runtime --> Events[Event Ingestion API]
  Events --> PG
  Events --> D1
  Runtime --> Artifacts[Object Storage]
```

---

# Should the data plane be Python?

For the **agent controller**, Python is a strong choice.

Reasons:

```txt
Most AI/agent frameworks are Python-first.
Daytona has an official Python SDK.
Modal is very Python-native.
Repo/environment inspection scripts are easy in Python.
Long-running orchestration is easier outside Workers.
```

Daytona’s docs show Python SDK usage for creating sandboxes and running code/commands securely inside them, and Modal’s sandbox docs describe secure containers for executing untrusted or agent-generated code. ([Daytona](https://www.daytona.io/docs/en/?utm_source=chatgpt.com))

But I would not force Python into the **Cloudflare Worker app/API layer** unless you specifically want to experiment with Python Workers.

## My answer

Use **Python for the agent data plane**.

Use **TypeScript/Hono for the Cloudflare-facing control plane**.

---

# Why not Python all the way through?

You can do Python all the way through, but there are tradeoffs.

## Python everywhere

```txt
Pros:
  one backend language
  great agent ecosystem
  easy Modal/Daytona SDK usage
  good for orchestration and scripts

Cons:
  Cloudflare Python Workers may not fit all packages/use cases
  frontend/backend type sharing is weaker
  Better Auth is JS/TS ecosystem-first
  Hono/Workers/D1 bindings are very natural in TS
  long-running controller still should not live in Workers
```

Cloudflare does support Python Workers, but when your app stack is Vite + React + Better Auth + Drizzle + Workers, TypeScript is the path of least resistance for the web/control plane. ([Cloudflare Docs](https://developers.cloudflare.com/workers/languages/python/?utm_source=chatgpt.com))

## TypeScript everywhere

```txt
Pros:
  shared types with frontend
  Hono/Workers fit
  Better Auth fit
  Drizzle fit
  clean Cloudflare integration

Cons:
  Python AI ecosystem is richer
  provider SDKs/examples may be better in Python
  agent runtime scripting may be easier in Python
```

## Hybrid

```txt
Pros:
  TS where web stack wants TS
  Python where agent stack wants Python
  clear service boundary
  easier to replace either side later

Cons:
  two languages
  need schema contracts
  need deployment boundary
```

The hybrid is what I’d choose.

---

# The clean service split

## 1. Frontend app

```txt
Vite + React
```

Owns:

```txt
chat workspace
GitHub onboarding UI
API key UI
run history
secrets UI
model route UI
environment profile UI
```

Talks to:

```txt
Cloudflare Worker API
```

---

## 2. Cloudflare Worker API

```txt
TypeScript + Hono
Better Auth
Drizzle
```

Owns:

```txt
user sessions
tenant resolution
API key auth
public API
chat/session APIs
repo list APIs
run creation API
D1 access
Postgres metadata access
webhook receiver
event read APIs
```

This layer should be fast, user-facing, and policy-heavy.

It should not run long-running agents.

---

## 3. Postgres metadata database

Owns authoritative durable state:

```txt
tenants
users
memberships
API keys
GitHub installations
repositories
environment profiles
model routes
provider key metadata
agent runs
audit logs
billing
eval definitions
```

---

## 4. D1 / SQLite chat database

Owns chat/session/message data:

```txt
chat sessions
messages
message chunks
event cursors
conversation summaries
session access records
```

But D1 should not be the source of truth for authorization. The Worker checks permissions using Better Auth/Postgres context before returning D1 chat logs.

---

## 5. Agent controller

```txt
Python service
```

Owns:

```txt
polling/receiving run queue
starting sandboxes
stopping sandboxes
provider adapters
heartbeat monitoring
cleanup sweeper
artifact collection
snapshot orchestration
```

This can run on:

```txt
Fly
Render
Railway
ECS
Kubernetes
Modal function
your own VM
```

Do not run this inside Cloudflare Workers.

---

## 6. Agent runtime

Runs inside sandbox.

Owns:

```txt
fetch run contract
clone repo
load environment profile
call LiteLLM
execute tools
run commands
edit files
stream events
request approvals
open PRs
exit cleanly
```

This can be Python too.

---

## 7. LiteLLM gateway

Owns:

```txt
model routing
provider key use
virtual keys
budgets
fallback
usage records
```

The agent runtime should call LiteLLM, not OpenAI/Anthropic directly.

---

# The critical boundary

The frontend/Worker should not directly manage sandboxes.

Instead:

```txt
POST /v1/agent-runs
  Worker authenticates and creates run
  Worker enqueues run
  Python controller picks it up
  Python controller starts sandbox
  Sandbox streams events back
```

This avoids trying to make Cloudflare Workers do long-running orchestration.

---

# How to communicate between Worker and Python controller

You have several options.

## Option A: Queue + controller polling

Simplest.

```txt
Worker creates run in Postgres
Worker adds queue message
Python controller polls/consumes
```

Good for v1.

## Option B: Direct controller API

```txt
Worker calls Python controller:
POST /internal/controller/start-run
```

Good if you want immediate start and simpler debugging.

But protect it with internal auth.

## Option C: Cloudflare Queue

Good if you want to stay in Cloudflare for queueing.

```txt
Worker -> Cloudflare Queue -> Controller consumer/bridge
```

Need to verify your deployment model can consume it cleanly.

## Option D: Postgres as queue

Very simple early version:

```txt
agent_runs.status = queued
controller polls for queued runs
```

Not elegant, but works for early development.

My recommendation:

```txt
v1: Postgres polling or direct controller API
v2: real queue
v3: provider-specific scheduling and autoscaling
```

---

# What language should the controller be?

## Python controller is best if:

```txt
You use Modal heavily.
You use Daytona Python SDK.
You use OpenAI Agents SDK, LangGraph, Deep Agents, or Python agent tooling.
You want fast experimentation.
```

Modal is strongly Python-oriented, and its sandbox docs focus on defining containers and running arbitrary code; Daytona’s Python SDK is first-class and current. ([Modal](https://frontend.modal.com/docs/guide/sandboxes?utm_source=chatgpt.com))

## Node controller is best if:

```txt
You want one TypeScript codebase.
You mostly call HTTP APIs.
You use Hono everywhere.
You want shared Zod schemas with frontend.
You are not using Python-specific agent frameworks.
```

## Go/Rust controller is best if:

```txt
You need extreme reliability and low overhead.
You are building a serious scheduler.
You have infrastructure-heavy requirements.
```

Not recommended for your current phase.

## Recommendation

Use **Python for the controller**, but define all boundaries with JSON schemas/OpenAPI so you can replace it later.

---

# What should be in Python?

```txt
agent-controller/
  provider adapters
  sandbox lifecycle
  environment autodetection
  environment verification
  repo setup
  artifact upload
  event streaming client
  cleanup sweeper

agent-runtime/
  agent loop
  file tools
  command tools
  git tools
  PR tools
  eval runner
  model client wrapper
```

# What should be in TypeScript?

```txt
apps/web/
  React/Vite frontend

apps/api-worker/
  Hono routes
  Better Auth
  API key auth
  tenant resolver
  Drizzle schema
  D1 chat APIs
  public API
  GitHub install callback
  run creation endpoint
```

# Shared contracts

Use generated or manually maintained schemas:

```txt
packages/contracts/
  AgentRunContract.schema.json
  AgentEvent.schema.json
  ApiKeyScope.schema.json
  EnvironmentProfile.schema.json
  PolicyDecision.schema.json
```

Or in TS:

```txt
packages/contracts/src/*.ts
```

Then generate Python models from JSON Schema if needed.

The most important thing is not which language owns the schema. The important thing is that **the controller and Worker agree on the contract**.

---

# Data plane deployment options

## Option 1: Python controller on a small always-on server

Best for v1.

```txt
Cloudflare Worker -> Python Controller -> Docker/Daytona/Modal
```

Pros:

```txt
simple
debuggable
works with provider SDKs
good for iteration
```

Cons:

```txt
you operate a service
needs auth/networking
```

## Option 2: Modal-hosted controller

Good if Modal becomes your first provider.

```txt
Worker -> Modal function -> Modal sandbox
```

Pros:

```txt
serverless-ish
Python-native
close to Modal sandbox system
```

Cons:

```txt
tied to Modal
harder if using Daytona/K8s too
```

## Option 3: Kubernetes controller

Good later.

```txt
Worker -> Controller Deployment -> Jobs/Pods
```

Pros:

```txt
control
scaling
network policies
enterprise path
```

Cons:

```txt
more ops
too much for v1
```

## Option 4: Daytona-first controller

If Daytona becomes the sandbox provider, the controller may just be a service that calls Daytona’s APIs.

Pros:

```txt
fast to get sandbox workflows
less infra
agent-focused
```

Cons:

```txt
provider dependency
```

Daytona describes itself as secure elastic infrastructure for AI-generated code execution and agent workflows, with sandboxes that have isolation, their own filesystem, network stack, and allocated resources. ([GitHub](https://github.com/daytonaio/daytona?utm_source=chatgpt.com))

---

# Your likely best v1 setup

```txt
Frontend:
  Vite + React

API:
  Cloudflare Worker + Hono + Better Auth

Databases:
  Postgres for metadata
  D1 for chat/session data

Queue:
  Postgres polling first, Cloudflare Queue later

Controller:
  Python FastAPI service

Sandbox:
  local Docker first
  Daytona or Modal second

Agent runtime:
  Python package inside Docker image

Model gateway:
  LiteLLM

Events:
  sandbox -> controller/control plane -> D1/Postgres -> frontend SSE
```

## Why this is best

It lets you build a complete app without overcommitting.

```txt
Cloudflare handles web and auth.
Python handles agent/sandbox complexity.
LiteLLM handles model complexity.
Postgres handles truth.
D1 handles chat/session speed.
```

---

# Where Node/Hono might replace Python

Node/Hono could replace Python for the **controller** if the controller is mostly:

```txt
HTTP calls to providers
run state transitions
event forwarding
no Python AI frameworks
no heavy local process orchestration
```

But if the controller is doing:

```txt
environment detection
repo analysis
agent framework integration
sandbox process logic
tool execution
```

Python is more comfortable.

I would not decide permanently yet. Create a thin boundary:

```http
POST /internal/runs/:id/start
POST /internal/runs/:id/cancel
GET  /internal/runs/:id/status
```

Then Python can serve that today, Node can serve it later.

---

# The exact plane split

## Control Plane

Runs mostly in Cloudflare Workers.

```txt
User/API-facing
Security-sensitive
Tenant-aware
Short request/response
Policy and metadata
```

Examples:

```txt
login
GitHub install callback
create API key
create agent run
list repos
list runs
read chat logs
approve action
cancel run
```

## Data Plane

Runs outside Workers.

```txt
Long-running
Compute-heavy
Provider-specific
Sandbox-aware
Agent-aware
```

Examples:

```txt
start sandbox
clone repo
install deps
run tests
stream logs
open PR
snapshot workspace
cleanup sandbox
```

---

# The most important “do not do this”

Do not put the full agent runtime into your Cloudflare Worker.

Workers are great for edge APIs, auth, routing, and lightweight orchestration. They are not where you want long-running repo clones, package installs, sandboxes, or agent loops.

Do not make the frontend directly connect to the sandbox either.

Keep:

```txt
Frontend -> Worker -> Controller -> Sandbox
```

not:

```txt
Frontend -> Sandbox
```

---

# What “100% done before engineering” should mean

You probably do not need every implementation detail, but you do need these contracts finalized enough:

```txt
1. AgentRunContract
2. AgentEvent schema
3. API key scopes/restrictions
4. SandboxProvider interface
5. EnvironmentProfile schema
6. SecretResolution flow
7. LiteLLM virtual key flow
8. Postgres vs D1 ownership
9. Run lifecycle states
10. Cancellation/cleanup semantics
```

Once those are stable, engineering can proceed iteratively without painting you into a corner.

---

# My final recommendation

Use a **hybrid architecture**:

```txt
TypeScript/Hono/Cloudflare:
  frontend-adjacent control plane

Python:
  data plane, agent controller, sandbox orchestration, agent runtime
```

Start with:

```txt
Cloudflare Worker creates runs.
Python controller polls queued runs.
Local Docker sandbox executes a mock/real agent.
Events stream back into your app.
```

Then add:

```txt
GitHub App
LiteLLM virtual keys
Daytona or Modal
Environment profiles
Evals
```

This is the lowest-regret setup: it respects your Cloudflare app stack, keeps Python where it is strongest, and gives you clean boundaries so you can change the implementation later.

---

**Sources:**

- [Write Cloudflare Workers in Python · Cloudflare Workers docs](https://developers.cloudflare.com/workers/languages/python/?utm_source=chatgpt.com)
- [Documentation · Daytona](https://www.daytona.io/docs/en/?utm_source=chatgpt.com)
- [Sandboxes | Modal Docs](https://frontend.modal.com/docs/guide/sandboxes?utm_source=chatgpt.com)
- [GitHub - daytonaio/daytona: Daytona is a Secure and Elastic ...](https://github.com/daytonaio/daytona?utm_source=chatgpt.com)

## Prompt:
6/2/2026, 1:38:04 PM

Right now, I use a lot of hidden metal however I am thinking I really wanted to utilize pi agent. It has a lot of custom ability that you normally don’t get for a most harnesses.

## Response:
6/2/2026, 1:38:11 PM

I’ll sanity-check what “Pi Agent” likely refers to before giving architecture advice, because that phrase can point to a few different agent runtimes/frameworks.

Yes - Pi is probably worth considering for your **agent runtime / harness layer**, especially if you want a highly customizable coding-agent core instead of building every loop yourself.

From the current docs/site, Pi is positioned as a **minimal terminal coding harness** that you can adapt with extensions, skills, prompt templates, themes, and packages. It deliberately ships lean and lets you add workflows around it rather than forcing a fixed agent product model. ([Pi](https://pi.dev/?utm_source=chatgpt.com))

That fits your platform idea well.

## First, quick clarification

When you said “hidden metal,” I’m guessing you meant something like **Modal / bare-metal / lower-level runtime infrastructure**, not literally “hidden metal.” If you meant a specific platform or project, the architecture below still mostly applies: keep infrastructure providers replaceable.

---

# Where Pi fits

Pi should not replace your whole system.

It would fit here:

```txt
Your Platform
  ├── Control Plane
  │   ├── users / tenants / API keys
  │   ├── GitHub installations
  │   ├── secrets
  │   ├── LiteLLM routing
  │   ├── policies / evals / run history
  │   └── UI
  │
  └── Agent Data Plane
      ├── sandbox provider
      ├── environment setup
      ├── run contract
      └── Pi harness  ← here
```

So the runtime stack becomes:

```txt
Sandbox
  ├── repo checkout
  ├── environment profile
  ├── run contract
  ├── Pi coding harness
  ├── your Pi extensions/packages
  └── event bridge back to your control plane
```

The control plane still owns tenancy, authorization, secrets, budgets, GitHub access, LiteLLM virtual keys, and audit logs.

Pi owns the **coding-agent loop**.

---

# Why Pi is interesting for you

Based on its docs/site, Pi is specifically built to be customized through extensions, skills, prompt templates, themes, and packageable workflows. ([Pi](https://pi.dev/?utm_source=chatgpt.com)) Its package catalog also shows the idea of installing Pi packages through npm/git, which lines up with your “skills/workspaces/custom capabilities” direction. ([Pi](https://pi.dev/packages?utm_source=chatgpt.com))

That could give you:

```txt
Custom command/tool behavior
Custom coding workflows
Custom prompts
Custom skills/packages
Terminal-first harness that can run in sandboxes
A faster path than building your own harness from scratch
```

But Pi’s site also says it skips built-in features like sub-agents and plan mode by default. ([Pi](https://pi.dev/?utm_source=chatgpt.com)) That is not necessarily bad. It means you can build those concepts **above Pi** in your own orchestration layer.

---

# Recommended architecture with Pi

## 1. Your control plane creates a run contract

```json
{
  "tenantId": "tenant_123",
  "runId": "run_456",
  "repo": {
    "fullName": "acme/web-app",
    "baseBranch": "main",
    "workingBranch": "agent/run_456"
  },
  "task": "Fix the failing checkout tests and open a draft PR.",
  "model": {
    "baseUrl": "https://llm.yourapp.com/v1",
    "apiKey": "litellm_run_scoped_key",
    "defaultModel": "coding-default"
  },
  "policy": {
    "allowedPaths": ["src/**", "tests/**"],
    "blockedPaths": [".env*", "infra/**"],
    "maxSpendCents": 500,
    "requireApprovalFor": ["dependency_change", "open_ready_pr"]
  },
  "environment": {
    "installCommands": ["pnpm install"],
    "testCommands": ["pnpm test"]
  }
}
```

## 2. The sandbox starts your agent wrapper

Instead of launching Pi raw, launch your wrapper:

```txt
agent-runtime start --run-id run_456
```

That wrapper:

```txt
fetches run contract
sets OPENAI_BASE_URL to LiteLLM
sets OPENAI_API_KEY to run-scoped LiteLLM key
sets repo/environment variables
writes policy files
starts Pi with your configured package/extensions
captures events/logs
streams normalized events back
```

## 3. Pi performs the coding work

Pi can operate as the inner coding harness:

```txt
read files
search code
edit files
run shell commands
iterate on task
```

Your wrapper translates Pi activity into your platform event schema:

```ts
type AgentEvent =
  | { type: "agent.message.delta"; text: string }
  | { type: "tool.started"; name: string; callId: string }
  | { type: "command.output"; text: string }
  | { type: "diff.created"; files: string[] }
  | { type: "approval.required"; reason: string }
  | { type: "run.completed"; result: string };
```

---

# What you should not delegate to Pi

I would **not** let Pi own these:

```txt
tenant authorization
secret resolution
API key validation
GitHub App installation mapping
LiteLLM key creation
budget enforcement
sandbox lifecycle
audit logs
artifact retention
policy source of truth
```

Pi should be a powerful coding harness, not your platform security boundary.

The safe mental model is:

```txt
Pi is an executor.
Your platform is the authority.
```

---

# How Pi interacts with LiteLLM

This part is clean.

If Pi can speak to OpenAI-compatible endpoints or can be configured to use a model provider URL/key, then your sandbox gives it:

```txt
OPENAI_BASE_URL=https://llm.yourapp.com/v1
OPENAI_API_KEY=sk-litellm-run-abc
OPENAI_MODEL=coding-default
```

Then Pi thinks it is calling a normal model API, while LiteLLM handles:

```txt
tenant provider key
model routing
fallback
budgets
usage logs
model metadata
```

That keeps your model architecture intact.

---

# How Pi interacts with your skills/memory/policies

You can project your platform data into the sandbox as files before starting Pi.

Example:

```txt
/runtime/
  run-contract.json
  policy.md
  preferences.md
  environment.md
  memory.md
  skills/
    code-review/
      SKILL.md
    test-repair/
      SKILL.md
```

Then your Pi package/extension can load these files.

This matches Pi’s customization direction: extensions, skills, prompt templates, and packages. ([Pi](https://pi.dev/?utm_source=chatgpt.com))

Your platform remains the source of truth, but Pi gets a local filesystem view.

---

# How to handle subagents if Pi does not ship them by default

Pi skipping sub-agents by default might actually be fine. ([Pi](https://pi.dev/?utm_source=chatgpt.com))

You can model subagents at the orchestration layer:

```txt
Planner run
  launches Pi with planning prompt, no write permission

Searcher run
  launches Pi with read/search tools only

Implementer run
  launches Pi with edit permissions

Tester run
  launches Pi with command/test permissions

Reviewer run
  launches Pi with diff/eval prompt
```

So instead of Pi internally having subagents, your controller launches **multiple Pi sessions** with different contracts.

That gives you more control:

```txt
different model route per role
different budget per role
different filesystem permission
different tool permissions
different trace span
different evals
```

This is probably better for your multi-tenant platform anyway.

---

# How I would integrate Pi incrementally

## Phase 1: Pi as local sandbox command

Use local Docker.

```txt
Worker creates mock run
Python/Node controller starts Docker
Docker starts Pi wrapper
Pi works on a toy repo
Events stream back
```

Goal:

```txt
Can Pi run inside your sandbox and produce useful logs/diffs?
```

## Phase 2: Pi with LiteLLM

Configure Pi to use your LiteLLM URL and run-scoped key.

Goal:

```txt
All model calls are visible through LiteLLM.
```

## Phase 3: Pi event bridge

Wrap Pi so you can normalize output into your event schema.

Goal:

```txt
Your UI does not care whether the underlying harness is Pi, OpenCode, Codex, or custom.
```

## Phase 4: Pi package for your platform

Create your own Pi package:

```txt
pi-your-platform
  reads run contract
  enforces policy hints
  loads skills/memory
  emits structured events
  integrates with approvals
```

Goal:

```txt
Pi becomes a pluggable runtime inside your product.
```

## Phase 5: Multi-session orchestration

Use Pi sessions for planner/searcher/implementer/tester/reviewer roles.

Goal:

```txt
Your platform-level subagents work without requiring Pi to own subagents.
```

---

# Python vs Pi/TypeScript implication

Pi appears to be TypeScript/npm-oriented, based on its package system and npm/git package distribution. ([Pi](https://pi.dev/packages?utm_source=chatgpt.com)) That means if Pi becomes your core harness, you may want the **agent runtime container** to include Node and your Pi wrapper.

But your controller can still be Python.

The split could be:

```txt
Cloudflare Workers / Hono / TS
  web control plane

Python controller
  starts/stops sandboxes
  provider orchestration

Node-based Pi runtime inside sandbox
  actual coding harness

LiteLLM
  model gateway
```

That is perfectly reasonable.

Do not force everything into one language.

---

# Best design if you use Pi

```txt
Control Plane: TypeScript/Cloudflare
Controller: Python or TypeScript, provider-agnostic
Agent Harness: Pi inside sandbox
Model Gateway: LiteLLM
Event Protocol: your own schema
Policies/Secrets: your control plane
```

The most important abstraction is:

```txt
HarnessAdapter
```

Something like:

```ts
interface HarnessAdapter {
  name: "pi" | "opencode" | "custom";
  start(runContract: AgentRunContract): Promise<void>;
  stop(runId: string): Promise<void>;
  parseEvent(raw: unknown): AgentEvent;
}
```

That way Pi can be your first harness without becoming a permanent lock-in.

---

# My take

Pi sounds like a strong candidate for your **inner coding harness** because it is customizable and package-oriented rather than a rigid product. But keep your system’s core contracts independent.

Use Pi for:

```txt
coding loop
tool harness
custom packages
sandbox execution
workflow experiments
```

Do not use Pi as:

```txt
your tenant system
your secret system
your API key system
your billing system
your audit system
your sandbox authority
```

That gives you the best of both worlds: Pi’s hackability, plus your own multi-tenant platform controls.

---

**Sources:**

- [Pi Coding Agent](https://pi.dev/?utm_source=chatgpt.com)

## Prompt:
6/2/2026, 5:31:40 PM

Thank you for watching!

If we review this entire system and consider what skills could enhance our ability to create everything here, whether orchestration patterns or similar, what kinds of skills actually exist? Think of at least a hundred skills: basically the skills.sh file, plus perhaps scripts, references, templates, foundations, conditionals, etc.

## Response:
6/2/2026, 5:31:43 PM

Yes. For this project, “skills” should not mean only small prompt snippets. They can be **reusable operational packages** for your agent platform:

```txt
skill-name/
  SKILL.md
  scripts/
  references/
  templates/
  assets/
  examples/
```

A skill can contain:

```txt
instructions
decision rules
checklists
scripts
schema references
templates
quality gates
conditional workflows
prompt fragments
command recipes
diagnostic flows
```

For your system, I’d think of skills as the **repeatable knowledge layer** that sits above the agent runtime.

```txt
Agent Runtime
  executes tools

Skills
  teach the agent how to perform specific workflows safely

Policies
  constrain what the agent is allowed to do

Evals
  judge whether the result is acceptable
```

Below are **100+ candidate skills** for your platform.

---

# A. Core Platform Architecture Skills

## 1. `multi-tenant-architecture-review`

Reviews whether a codebase follows tenant isolation rules.

Includes:
- tenant-boundary checklist
- common leakage patterns
- DB query review prompts
- tenant-scoped API review template

Useful when reviewing your control plane.

---

## 2. `control-plane-design-review`

Analyzes whether auth, policy, run creation, secrets, API keys, and audit logs belong in the control plane.

Includes:
- control-plane responsibility map
- anti-pattern list
- sequence diagram templates

---

## 3. `data-plane-design-review`

Reviews agent runtime, sandbox, provider adapter, and event streaming architecture.

Includes:
- sandbox lifecycle checklist
- provider abstraction checklist
- cleanup failure modes

---

## 4. `run-contract-designer`

Creates or reviews `AgentRunContract` and `WorkspaceRunContract`.

Includes:
- JSON schema template
- required fields checklist
- policy/model/secrets/environment sections

---

## 5. `agent-event-schema-designer`

Designs normalized event schemas for UI streaming, audit, replay, and webhooks.

Includes:
- event type catalog
- required metadata fields
- sequencing/idempotency rules

---

## 6. `subagent-orchestration-designer`

Designs planner/searcher/implementer/tester/reviewer/evaluator flows.

Includes:
- subagent role templates
- routing rules
- fan-out/fan-in patterns

---

## 7. `agent-lifecycle-state-machine`

Creates lifecycle states for runs, workspaces, sandboxes, approvals, and evals.

Includes:
- state transition tables
- timeout behavior
- cancellation behavior

---

## 8. `platform-boundary-review`

Checks whether responsibilities are cleanly separated between frontend, Cloudflare Workers, Postgres, D1, controller, sandbox, LiteLLM, and GitHub.

Includes:
- boundary matrix
- “wrong owner” smell list

---

## 9. `architecture-decision-recorder`

Turns design discussions into ADRs.

Includes:
- ADR template
- tradeoff prompts
- alternatives section generator

---

## 10. `system-context-diagram-generator`

Generates Mermaid system diagrams from current architecture notes.

Includes:
- C4-style diagram templates
- control/data plane diagrams
- sequence diagram patterns

---

# B. API Key and Credential Skills

## 11. `api-key-system-designer`

Designs customer-facing API keys for spawning agents.

Includes:
- scopes
- restrictions
- budgets
- key lifecycle
- service account model

---

## 12. `api-key-threat-model`

Threat-models API key leakage, over-permissioning, replay, rotation, and revocation.

Includes:
- abuse scenarios
- mitigations
- incident response checklist

---

## 13. `api-key-scope-generator`

Generates scope sets from use cases.

Examples:
- CI repair key
- read-only analysis key
- eval runner key
- draft PR key

---

## 14. `api-key-template-builder`

Creates ready-made API key templates for the UI.

Includes:
- allowed repos
- allowed envs
- allowed modes
- spend caps
- expiration defaults

---

## 15. `api-key-audit-reviewer`

Reviews whether key usage is properly logged and attributable.

Includes:
- audit event schema
- required fields
- suspicious usage indicators

---

## 16. `service-account-designer`

Designs service accounts for machine-owned keys.

Includes:
- ownership rules
- offboarding behavior
- transfer/rotation guidance

---

## 17. `credential-cascade-revocation`

Designs revocation behavior from platform API keys to run tokens, LiteLLM virtual keys, and GitHub tokens.

Includes:
- revocation sequence diagrams
- cleanup rules

---

## 18. `run-token-designer`

Designs short-lived run tokens used by sandboxes.

Includes:
- claims
- TTL
- capabilities
- revocation model

---

## 19. `webhook-signing-designer`

Designs webhook signing, replay protection, delivery logs, and retry behavior.

Includes:
- signature format
- timestamp window
- secret rotation strategy

---

## 20. `credential-proof-ui-designer`

Designs UI proof that auth/GitHub/model/secrets are working without showing raw secrets.

Includes:
- status card templates
- “verified access” states
- failure states

---

# C. Secrets and BYOK Skills

## 21. `secrets-management-designer`

Designs tenant secrets, scopes, versioning, and access policies.

Includes:
- org/team/repo/environment/run scopes
- version history
- rotation workflows

---

## 22. `secret-runtime-injection-review`

Reviews how secrets are delivered to Docker, Modal, Daytona, or Kubernetes.

Includes:
- env var vs mounted file vs just-in-time fetch
- provider-specific risks

---

## 23. `secret-redaction-pipeline`

Designs redaction for logs, terminal output, model prompts, artifacts, and traces.

Includes:
- exact value redaction
- pattern redaction
- false-positive handling

---

## 24. `secret-usage-ui-designer`

Designs UI for where secrets are used.

Includes:
- last used
- used by runs
- used by environment profiles
- missing required secrets

---

## 25. `secret-rotation-workflow`

Creates secret rotation workflows.

Includes:
- rotation reminders
- dual-version overlap
- validation tests
- rollback behavior

---

## 26. `byok-provider-key-onboarding`

Designs flow where users add OpenAI, Anthropic, Gemini, OpenRouter, Azure, Bedrock keys.

Includes:
- validation
- metadata
- LiteLLM route creation

---

## 27. `litellm-routing-designer`

Designs LiteLLM model aliases, virtual keys, budgets, fallback, and per-run attribution.

Includes:
- route templates
- model role mapping
- budget policy

---

## 28. `litellm-usage-reconciler`

Designs how LiteLLM usage maps back to tenants, runs, API keys, agents, and billing.

Includes:
- metadata requirements
- reconciliation jobs
- usage anomalies

---

## 29. `model-gateway-incident-response`

Handles provider outages, runaway spend, bad keys, and fallback failures.

Includes:
- alert templates
- kill-switch behavior
- fallback rules

---

## 30. `secret-break-glass-policy`

Designs whether raw secret reveal is allowed.

Includes:
- MFA requirement
- audit reason
- tenant policy
- timeout rules

---

# D. GitHub Integration Skills

## 31. `github-auth-onboarding-designer`

Designs GitHub OAuth login plus GitHub App installation flow.

Includes:
- Better Auth login
- app install state machine
- repo sync proof

---

## 32. `github-app-installation-review`

Reviews installation tables, repo mapping, tenant mapping, and installation status.

Includes:
- callback handling
- installation sync
- deletion/suspension events

---

## 33. `github-repo-access-verifier`

Checks whether backend can mint installation token and list repos.

Includes:
- proof endpoint template
- failure state mapping

---

## 34. `github-pr-workflow-designer`

Designs branch creation, commit, push, draft PR, check run, and review flows.

Includes:
- PR body template
- draft/ready modes
- safety gates

---

## 35. `github-webhook-ingestion`

Designs webhook handling for installations, repo updates, PRs, issues, CI failures.

Includes:
- signature verification
- idempotency
- replay protection

---

## 36. `github-token-runtime-policy`

Designs how installation tokens are minted and passed to sandboxes.

Includes:
- JIT token creation
- TTL handling
- per-run scoping

---

## 37. `github-permission-explainer-ui`

Creates human-readable GitHub permission explanations.

Includes:
- “what we can do”
- “what we cannot do”
- selected repo messaging

---

## 38. `issue-to-agent-run`

Turns GitHub issues into agent run requests.

Includes:
- issue parsing
- labels
- repo context
- PR linking

---

## 39. `ci-failure-to-agent-run`

Creates flow where failed CI triggers a repair agent.

Includes:
- workflow log retrieval
- branch/PR behavior
- eval gates

---

## 40. `github-org-mapping-review`

Reviews mapping between Better Auth orgs, tenants, GitHub organizations, and app installations.

Includes:
- edge cases
- user installed app but tenant mismatch
- org admin requirements

---

# E. Sandbox and Provider Skills

## 41. `sandbox-provider-interface`

Designs a provider-agnostic interface for Docker, Modal, Daytona, Kubernetes.

Includes:
- create/start/stop/destroy/status
- event streaming
- artifact upload

---

## 42. `docker-sandbox-runner`

Defines how to run local Docker sandboxes.

Includes:
- Dockerfile template
- run command
- env injection
- cleanup script

---

## 43. `modal-sandbox-adapter`

Designs Modal-specific adapter behavior.

Includes:
- image setup
- secret injection
- logs/events
- timeout behavior

---

## 44. `daytona-sandbox-adapter`

Designs Daytona-specific adapter behavior.

Includes:
- sandbox creation
- snapshots
- command execution
- env vars

---

## 45. `kubernetes-agent-runner`

Designs Kubernetes Jobs/Pods for agent runs.

Includes:
- pod spec template
- network policy
- service account
- cleanup job

---

## 46. `sandbox-lifecycle-monitor`

Tracks sandbox states, heartbeats, timeouts, lost connections, and cleanup.

Includes:
- state machine
- heartbeat thresholds
- orphan sweeper rules

---

## 47. `sandbox-network-policy-designer`

Designs egress controls.

Includes:
- allowlists
- package registry access
- model gateway-only mode
- blocking arbitrary exfiltration

---

## 48. `sandbox-artifact-collector`

Collects logs, diffs, patches, screenshots, traces, and bundles.

Includes:
- artifact schema
- retention policy
- upload flow

---

## 49. `custom-docker-image-review`

Reviews user-provided base images.

Includes:
- digest pinning
- image scanning
- registry credentials
- entrypoint constraints

---

## 50. `sandbox-cleanup-sweeper`

Designs cleanup jobs for orphaned sandboxes, expired tokens, and stale artifacts.

Includes:
- polling queries
- provider reconciliation
- alert thresholds

---

# F. Environment Setup Skills

## 51. `environment-profile-designer`

Creates repo environment profiles.

Includes:
- base image
- install commands
- test commands
- services
- secrets
- validation

---

## 52. `environment-autodiscovery-agent`

Inspects repo files and proposes setup commands.

Includes:
- README/package/workflow inspection
- command inference
- missing secret detection

---

## 53. `environment-builder-agent`

Executes setup in clean sandbox and repairs failures.

Includes:
- install loop
- service discovery
- mock generation
- retry policy

---

## 54. `environment-verifier-agent`

Independently verifies environment works.

Includes:
- install/test/build checks
- smoke checks
- confidence scoring

---

## 55. `repo-setup-doctor`

Diagnoses why a repo cannot run.

Includes:
- missing package manager
- missing system dependency
- missing secret
- missing service

---

## 56. `service-dependency-detector`

Detects Postgres, Redis, S3, queues, browsers, etc.

Includes:
- file patterns
- env var patterns
- Docker Compose mapping

---

## 57. `mock-service-generator`

Suggests safe mocks for missing services.

Includes:
- Postgres test DB
- Redis
- MinIO
- fake webhook server

---

## 58. `environment-snapshot-manager`

Designs snapshot/cache strategy.

Includes:
- dependency caches
- provider snapshots
- invalidation rules

---

## 59. `environment-drift-detector`

Detects when a profile is stale.

Includes:
- lockfile changes
- Dockerfile changes
- package manager changes
- failed validation

---

## 60. `environment-ui-state-designer`

Designs UI for passing/failing/missing environment setup.

Includes:
- setup status cards
- missing secret cards
- repair options

---

# G. Agent Harness and Runtime Skills

## 61. `pi-harness-adapter`

Designs integration of Pi as inner coding harness.

Includes:
- env vars
- LiteLLM config
- event parsing
- policy injection

---

## 62. `opencode-harness-adapter`

Designs OpenCode-style harness integration.

Includes:
- command wrapping
- output parsing
- tool mapping

---

## 63. `custom-agent-loop-designer`

Designs a custom OpenAI/Responses/Agents SDK runtime loop.

Includes:
- tool dispatch
- planning
- command execution
- retry logic

---

## 64. `harness-comparison-review`

Compares Pi, OpenCode, OpenAI Agents SDK, LangGraph, Deep Agents, and custom runtime.

Includes:
- decision matrix
- fit by subsystem

---

## 65. `agent-tool-registry`

Designs registered tools and permissions.

Includes:
- read_file
- edit_file
- run_command
- git_diff
- open_pr
- request_approval

---

## 66. `agent-command-sandboxing`

Controls shell command execution.

Includes:
- timeout
- cwd constraints
- denylist/allowlist
- approval rules

---

## 67. `agent-output-normalizer`

Turns raw harness output into normalized `AgentEvent`.

Includes:
- parser patterns
- error handling
- fallback event types

---

## 68. `agent-prompt-context-builder`

Builds prompt context from policies, memory, skills, environment, repo metadata, task, and preferences.

Includes:
- priority ordering
- token budgeting
- conflict handling

---

## 69. `agent-role-router`

Routes tasks to planner/searcher/implementer/tester/reviewer/evaluator.

Includes:
- role prompts
- model routes
- tool permissions

---

## 70. `agent-loop-guardrails`

Prevents infinite loops, repeated edits, runaway commands, and repeated model calls.

Includes:
- iteration caps
- stuck detection
- budget checks

---

# H. UI and Product Skills

## 71. `chat-workspace-ui-designer`

Designs the main coding-agent cockpit.

Includes:
- chat thread
- tool cards
- right context panel
- history sidebar
- composer actions

---

## 72. `agent-tool-card-renderer`

Defines UI cards for tools, commands, diffs, evals, approvals, PRs, secrets, model usage.

Includes:
- component specs
- states
- collapsible details

---

## 73. `run-context-panel-designer`

Designs right-side panel showing repo, env, changed files, tests, evals, spend, policy.

Includes:
- compact status blocks
- action buttons

---

## 74. `api-key-ui-designer`

Designs API key creation/list/revocation UI.

Includes:
- templates
- scopes
- restrictions
- warnings

---

## 75. `secrets-ui-designer`

Designs secret management UI.

Includes:
- add/update/rotate/delete
- usage visibility
- missing secret states

---

## 76. `model-gateway-ui-designer`

Designs LiteLLM/model routing UI.

Includes:
- provider keys
- model routes
- spend
- fallback
- per-run usage

---

## 77. `environment-ui-designer`

Designs environment profile UI.

Includes:
- setup commands
- services
- validation
- missing dependencies

---

## 78. `diff-pr-review-ui-designer`

Designs PR review and diff inspection page.

Includes:
- split diff
- eval results
- test output
- approve/request changes

---

## 79. `run-history-ui-designer`

Designs run history, audit, replay, and export UI.

Includes:
- filters
- columns
- run details

---

## 80. `onboarding-flow-designer`

Designs login, GitHub install, repo selection, first run setup.

Includes:
- empty states
- proof checks
- install callbacks

---

# I. Observability and Audit Skills

## 81. `otel-trace-designer`

Designs OTel spans for agent runs.

Includes:
- model call spans
- command spans
- tool spans
- eval spans

---

## 82. `run-event-audit-mapper`

Maps live events to audit logs and durable records.

Includes:
- event categories
- immutability rules
- storage ownership

---

## 83. `model-usage-observability`

Tracks LiteLLM usage per tenant/run/API key/agent role.

Includes:
- metadata schema
- dashboards
- anomalies

---

## 84. `agent-stuck-detector`

Detects loops, repeated commands, high spend, no progress, and long idle states.

Includes:
- heuristics
- alerts
- auto-cancel policy

---

## 85. `log-retention-policy-designer`

Designs retention for logs, prompts, traces, artifacts, and summaries.

Includes:
- tenant settings
- compliance modes
- deletion flows

---

## 86. `audit-log-exporter`

Creates exportable audit reports.

Includes:
- CSV/JSON formats
- filters
- compliance report template

---

## 87. `incident-response-runbook`

Creates runbooks for leaked secrets, rogue agents, provider outages, runaway spend.

Includes:
- kill switches
- notification templates
- rotation steps

---

## 88. `billing-attribution-designer`

Maps costs to tenant, API key, run, repo, sandbox provider, and model route.

Includes:
- billing events
- reconciliation
- spend caps

---

## 89. `webhook-delivery-monitor`

Monitors outbound webhooks.

Includes:
- retry policy
- dead-letter handling
- signed delivery logs

---

## 90. `support-debug-bundle-generator`

Generates redacted support bundles for a run.

Includes:
- events
- logs
- policies
- errors
- trace links

---

# J. Evals and Quality Skills

## 91. `rubric-eval-designer`

Creates rubric evals for agent output.

Includes:
- criteria templates
- verdict schema
- feedback loop

---

## 92. `command-eval-designer`

Creates evals based on commands like tests, lint, build.

Includes:
- command config
- timeout rules
- pass/fail parsing

---

## 93. `diff-policy-evaluator`

Checks diffs for blocked files, unrelated changes, dependency changes, migration changes.

Includes:
- path rules
- severity levels

---

## 94. `security-eval-designer`

Evaluates generated code for secret leaks, auth bypass, unsafe logging, dangerous dependencies.

Includes:
- patterns
- review prompt
- block conditions

---

## 95. `pr-quality-evaluator`

Checks PR title, body, test plan, risk section, diff minimality.

Includes:
- PR rubric
- revision feedback

---

## 96. `eval-result-ui-designer`

Designs how eval results appear in chat, run history, and PR review.

Includes:
- pass/fail/needs revision states
- drill-down detail

---

## 97. `eval-auto-repair-loop`

Designs loops where failed evals inject feedback and rerun the agent.

Includes:
- max iteration caps
- budget guards
- stop conditions

---

## 98. `eval-registry-designer`

Designs tenant/repo/team eval definitions and bindings.

Includes:
- scope
- versioning
- default evals

---

## 99. `human-approval-eval`

Models human approval as an eval/gate.

Includes:
- approval request cards
- required roles
- audit trail

---

## 100. `run-quality-report-generator`

Generates final quality reports for a run.

Includes:
- tests
- evals
- diff summary
- risk analysis
- recommendations

---

# K. Codebase Review and Documentation Skills

## 101. `codebase-architecture-mapper`

Scans a repo and produces high-level architecture docs.

Includes:
- subsystem map
- dependency graph
- folder explanations
- Mermaid diagrams

---

## 102. `fanout-codebase-reviewer`

Runs multiple specialist agents over frontend/backend/data/security/runtime.

Includes:
- coordinator prompt
- specialist prompts
- final report template

---

## 103. `implementation-gap-analyzer`

Compares current codebase to intended design docs.

Includes:
- gap matrix
- missing systems
- risk ranking

---

## 104. `docs-design-pack-generator`

Creates large Markdown design packs under `docs/design`.

Includes:
- folder structure
- manifest
- prompts
- templates

---

## 105. `babysitter-slice-planner`

Creates complete-app implementation slices compatible with babysitter-style workflows.

Includes:
- acceptance criteria
- allowed files
- completion report
- gap checklist

---

## 106. `complete-app-slice-reviewer`

Checks whether a phase is truly demoable and complete.

Includes:
- loading/empty/error states
- route checks
- broken flow detection

---

## 107. `adr-backfill-agent`

Reads existing decisions and creates ADRs.

Includes:
- inferred decision
- tradeoffs
- confidence rating

---

## 108. `technical-debt-register`

Creates and maintains a debt register.

Includes:
- risk
- impact
- owner
- suggested fix

---

## 109. `architecture-report-for-human-review`

Produces concise reports for you to paste back into ChatGPT.

Includes:
- current architecture
- what feels iffy
- high-risk unknowns
- next questions

---

## 110. `repo-docs-cleanup-planner`

Plans docs structure without cluttering the repo.

Includes:
- allowed docs directories
- naming conventions
- archive strategy

---

# L. Testing, Simulation, and Mocking Skills

## 111. `mock-agent-event-stream`

Generates fake agent event streams for UI development.

Includes:
- scenarios
- timing
- event schemas
- failure cases

---

## 112. `mock-github-integration`

Mocks GitHub auth, installations, repos, PRs, checks, and webhooks.

Includes:
- fake installation data
- fake repo list
- fake PR creation

---

## 113. `mock-litellm-gateway`

Mocks model routes, virtual keys, usage events, spend, and fallback.

Includes:
- usage simulation
- route metadata

---

## 114. `mock-sandbox-provider`

Mocks Docker/Modal/Daytona lifecycle.

Includes:
- queued/running/completed states
- lost heartbeat
- timeout
- cleanup

---

## 115. `demo-scenario-builder`

Creates polished demo flows.

Includes:
- actor
- before state
- run script
- fake data
- success moment
- fallback plan

---

## 116. `edge-case-test-matrix`

Generates edge-case tests for auth, secrets, sandboxes, events, D1/Postgres, and GitHub.

Includes:
- test scenario matrix
- expected behavior

---

## 117. `failure-mode-simulator`

Simulates failures like invalid key, lost sandbox, missing secret, provider outage, failed eval.

Includes:
- event streams
- UI expected states

---

## 118. `tenant-isolation-test-planner`

Creates tests to prove one tenant cannot access another tenant’s data.

Includes:
- API tests
- DB query tests
- artifact access tests

---

## 119. `agent-ui-state-fixture-generator`

Generates frontend fixtures for every run state.

Includes:
- idle
- queued
- running
- awaiting approval
- failed
- completed

---

## 120. `contract-test-generator`

Generates contract tests between Worker API, Python controller, sandbox runtime, and UI.

Includes:
- JSON schema validation
- event replay tests
- incompatible change detection

---

# M. Deployment and Operations Skills

## 121. `cloudflare-deployment-planner`

Plans Vite/React + Workers + D1 + R2 deployment.

Includes:
- environment variables
- bindings
- local dev setup

---

## 122. `postgres-schema-reviewer`

Reviews Postgres schema for tenant metadata, agent runs, API keys, audit logs.

Includes:
- indexes
- tenant_id checks
- migration review

---

## 123. `d1-chat-store-designer`

Designs D1 schema for chat/session logs and permissioned retrieval.

Includes:
- message schema
- access records
- sync concerns

---

## 124. `postgres-d1-boundary-review`

Checks whether data ownership between Postgres and D1 is clean.

Includes:
- source-of-truth matrix
- dual-write risks

---

## 125. `agent-controller-deployment-planner`

Plans deployment for Python or Node controller.

Includes:
- queues
- health checks
- internal auth
- scaling

---

## 126. `queue-and-worker-designer`

Designs run queue, retries, dead-lettering, and concurrency.

Includes:
- Postgres polling
- Cloudflare Queue
- Redis/managed queue options

---

## 127. `r2-artifact-storage-designer`

Designs storage for logs, patches, diffs, bundles, screenshots.

Includes:
- key naming
- retention
- signed URLs

---

## 128. `environment-config-validator`

Validates required environment variables and platform config at startup.

Includes:
- missing config report
- safe defaults

---

## 129. `release-readiness-checker`

Checks if a version is safe to deploy.

Includes:
- migrations
- feature flags
- rollback plan
- smoke tests

---

## 130. `operational-dashboard-designer`

Designs internal dashboards for runs, sandboxes, spend, errors, latency, stuck agents.

Includes:
- metrics catalog
- alert thresholds

---

# Suggested “skills.sh” Starter Manifest

If you wanted a `skills.sh` or generator manifest, I’d structure it like this:

```bash
#!/usr/bin/env bash

SKILLS=(
  multi-tenant-architecture-review
  control-plane-design-review
  data-plane-design-review
  run-contract-designer
  agent-event-schema-designer
  api-key-system-designer
  api-key-threat-model
  secrets-management-designer
  secret-redaction-pipeline
  byok-provider-key-onboarding
  litellm-routing-designer
  github-auth-onboarding-designer
  github-app-installation-review
  sandbox-provider-interface
  docker-sandbox-runner
  modal-sandbox-adapter
  daytona-sandbox-adapter
  environment-profile-designer
  environment-autodiscovery-agent
  pi-harness-adapter
  agent-tool-registry
  chat-workspace-ui-designer
  api-key-ui-designer
  secrets-ui-designer
  otel-trace-designer
  audit-log-exporter
  rubric-eval-designer
  codebase-architecture-mapper
  fanout-codebase-reviewer
  mock-agent-event-stream
  tenant-isolation-test-planner
  cloudflare-deployment-planner
  postgres-d1-boundary-review
)
```

But I would **not** build 130 skills immediately.

---

# The first 12 I would actually create

Start with the reusable skills that give you the most leverage:

```txt
1. docs-design-pack-generator
2. codebase-architecture-mapper
3. fanout-codebase-reviewer
4. complete-app-slice-reviewer
5. api-key-system-designer
6. run-contract-designer
7. agent-event-schema-designer
8. sandbox-provider-interface
9. secrets-management-designer
10. litellm-routing-designer
11. github-auth-onboarding-designer
12. environment-profile-designer
```

Those 12 would help you design, review, document, and iteratively build the platform without drowning in one-off prompts.

The deeper point: your platform itself is almost a **skill execution environment**. Skills become the reusable, inspectable operating procedures that tell agents how to work inside your architecture.

## Prompt:
6/2/2026, 6:00:28 PM

Create a prompt so I can find skills using a skill that basically searches a repository of skills for me. Keep in mind we'll also probably need void, which probably is there by default, as well as Hono and Vite and Cloudflare usage, as well as Better Auth, which I already think I have that, and something about bring your own keys and billing infrastructure, probably later. I just want to be able to search for those skills and basically find the most important

## Response:
6/2/2026, 6:00:29 PM

Here’s a prompt you can give to an agent whose job is to **search a repository/library of skills and find the most useful ones for your background-agent platform**.

```txt
You are a Skill Discovery Agent.

Your job is to search a repository, directory, registry, or catalog of skills and identify the most useful skills for building a multi-tenant background coding agent platform.

The platform I am designing includes:

- Vite + React frontend
- Cloudflare Workers / Cloudflare platform
- Hono or similar API framework
- Better Auth for authentication
- Drizzle + PostgreSQL for metadata
- Cloudflare D1 / SQLite for chat/session/message storage
- GitHub OAuth login
- GitHub App installation for repo access
- API keys for customers to spawn background agents
- LiteLLM or similar model gateway
- Bring-your-own-key model provider support
- Secrets management
- Billing and usage tracking
- Agent sandbox orchestration
- Sandbox providers such as Docker, Modal, Daytona, Kubernetes, or similar
- Agent harnesses such as Void, Pi, OpenCode, or custom runtimes
- Environment profiles and repo setup automation
- Agent memory, skills, policies, evals, and run history
- Observability with OTel, logs, events, traces, and artifacts
- A chat-based coding-agent workspace UI

Your goal is to find the most relevant existing skills, not to implement them.

Search for skills that help with:

1. Multi-tenant architecture
2. API key systems
3. Secret management
4. BYOK / bring-your-own-key workflows
5. LiteLLM or model gateway routing
6. Billing, usage tracking, and quotas
7. Cloudflare Workers
8. Cloudflare D1 / SQLite
9. Cloudflare R2
10. Hono
11. Vite
12. React
13. Better Auth
14. Drizzle
15. PostgreSQL schema design
16. GitHub OAuth
17. GitHub Apps
18. GitHub repo/PR automation
19. Agent runtime orchestration
20. Sandbox management
21. Docker
22. Modal
23. Daytona
24. Kubernetes
25. Void or Void-style coding agent workflows
26. Pi or customizable coding-agent harnesses
27. OpenCode-style terminal agents
28. Agent event streaming
29. Tool-call rendering
30. Assistant UI / Tool UI style chat interfaces
31. Agent memory
32. Agent skills
33. Agent policies
34. Agent evals and rubrics
35. OTel / observability
36. Audit logs
37. Incident response
38. Codebase architecture review
39. Documentation generation
40. Iterative complete-app implementation planning

For each skill you find, create an entry with:

- Skill name
- Path or location
- Short description
- Why it is relevant to this platform
- Which subsystem it helps with
- Whether it is immediately useful or later-stage
- Confidence score from 0 to 10
- Priority score from 0 to 10
- Any important caveats
- Whether it appears ready to use, needs modification, or should inspire a new custom skill

Group the results into categories:

A. Must-have now
B. Useful soon
C. Later-stage / advanced
D. Inspiration only
E. Not relevant / skip

Prioritize skills that help me build or review:

- GitHub auth and app installation flow
- API key system for spawning agents
- Cloudflare + Hono + Vite architecture
- Better Auth integration
- Postgres + D1 data boundary
- Agent run contracts
- Sandbox provider abstraction
- Secrets and BYOK
- LiteLLM model gateway
- Event streaming UI
- Mock agent runtime
- Iterative complete-app delivery workflow

Be especially alert for skills that include:

- scripts
- templates
- checklists
- references
- design docs
- validation tools
- codebase review workflows
- architecture review workflows
- repo scanning workflows
- security review workflows
- deployment workflows

Do not only search by exact names. Use related keywords and aliases.

Search terms to try include:

- api key
- API keys
- auth
- authentication
- better-auth
- OAuth
- GitHub OAuth
- GitHub App
- GitHub PR
- repo automation
- Cloudflare
- Workers
- D1
- R2
- Hono
- Vite
- React
- Drizzle
- Postgres
- PostgreSQL
- multi tenant
- tenancy
- secrets
- secret manager
- BYOK
- bring your own key
- LiteLLM
- model gateway
- billing
- usage
- quota
- metering
- sandbox
- Docker
- Modal
- Daytona
- Kubernetes
- coding agent
- background agent
- agent runtime
- agent orchestration
- Void
- Pi
- OpenCode
- tool calls
- event stream
- SSE
- WebSocket
- Assistant UI
- Tool UI
- memory
- skills
- policies
- evals
- rubric
- OTel
- observability
- audit
- incident response
- architecture review
- codebase review
- implementation planning
- complete app
- babysitter

When you are done, produce:

1. A ranked top 20 list of the most important skills.
2. A category-grouped inventory of all relevant skills found.
3. A gap analysis: important skills I probably need but could not find.
4. Recommendations for custom skills to create next.
5. A proposed first batch of 5 to 10 skills to install/use immediately.
6. A short explanation of how these skills fit into my background-agent platform roadmap.

Be careful not to over-rank generic skills. Prefer skills that directly help me build, review, secure, or operate the background-agent platform.

If the repository has README files, metadata files, skill manifests, or SKILL.md files, inspect those first.

If a skill has references, scripts, templates, or assets, mention them briefly, especially if they would help automate or standardize work.

Final output format:

# Skill Discovery Report

## Top 20 Skills

| Rank | Skill | Priority | Confidence | Category | Why it matters |
|---|---|---:|---:|---|---|

## Must-Have Now

## Useful Soon

## Later-Stage / Advanced

## Inspiration Only

## Skip / Not Relevant

## Gaps

## Recommended Custom Skills to Create

## First Batch to Use

## Roadmap Fit
```

A shorter version you can paste quickly:

```txt
Search this skill repository for skills relevant to building a multi-tenant background coding agent platform. Prioritize skills for Cloudflare Workers, Hono, Vite, React, Better Auth, Drizzle, Postgres, D1/SQLite, GitHub OAuth/App installs, API keys, secrets, BYOK, LiteLLM/model gateway, billing, sandbox orchestration, Docker/Modal/Daytona/Kubernetes, Void/Pi/OpenCode agent harnesses, agent events, chat UI, memory, policies, evals, OTel, audit logs, and codebase architecture review.

Return a ranked top 20, grouped categories, gaps, and recommended custom skills to create. For every skill include name, path, description, relevance, subsystem, priority 0-10, confidence 0-10, caveats, and whether it is ready to use or needs modification.
```

## Prompt:
6/2/2026, 7:41:56 PM

So it looks like I can't use litellm for BYOK without enterprise. How can I build my infrastructure withioout them?

## Response:
6/2/2026, 7:42:00 PM

> **Verifying Litellm enterprise information online**
>
>
> **Searching for answers and potential citations online**
>
> [Secret Managers Overview | liteLLM](https://docs.litellm.ai/docs/secret)
>
> Thought for 12s

I’ll treat LiteLLM as optional rather than foundational: the important thing is the model-gateway pattern, which you can build yourself with a thin proxy and your own vault, then swap in LiteLLM later if licensing/features work.

You can still keep the **same architecture**. Just replace “LiteLLM as the trusted BYOK gateway” with **your own thin model gateway**.

You are right about the specific issue: LiteLLM’s docs mark **Secret Managers** as an Enterprise feature, including reading provider keys from AWS Secrets Manager, Azure Key Vault, Google Secret Manager, Hashicorp Vault, etc. ([LiteLLM](https://docs.litellm.ai/docs/secret)) LiteLLM virtual keys, spend tracking, and model access control are documented in the proxy/key-management flow, but the external secret-manager integration is not the OSS path. ([LiteLLM](https://docs.litellm.ai/docs/proxy/virtual_keys))

So the answer is:

```txt
Build your own BYOK-aware model gateway.
Optionally keep LiteLLM later for non-BYOK or internal routes.
```

## The architecture without LiteLLM BYOK

```txt
Agent Sandbox
  calls one OpenAI-compatible URL
        ↓
Your Model Gateway
  authenticates run-scoped model token
  resolves tenant/run/model route
  fetches provider key from your vault
  calls OpenAI / Anthropic / Gemini / OpenRouter / etc.
  logs usage
  enforces budget
  streams response back
        ↓
Provider API
```

The agent still receives only:

```txt
OPENAI_BASE_URL=https://models.yourapp.com/v1
OPENAI_API_KEY=run_model_token_abc
OPENAI_MODEL=coding-default
```

It does **not** receive:

```txt
OPENAI_API_KEY=tenant_raw_openai_key
ANTHROPIC_API_KEY=tenant_raw_anthropic_key
```

That is the most important part.

---

# What you build instead

Build a small service called something like:

```txt
Model Gateway
Model Proxy
LLM Gateway
Inference Gateway
```

Its job is not to be a full LiteLLM clone at first. Its v1 job is:

```txt
1. Accept OpenAI-compatible requests from agents.
2. Authenticate a run-scoped model token.
3. Look up tenant, run, model route, and provider key.
4. Call the correct provider.
5. Stream the result back.
6. Record usage and cost.
7. Enforce budget/rate limits.
```

## Minimal model gateway flow

```mermaid
sequenceDiagram
  participant A as Agent Sandbox
  participant G as Your Model Gateway
  participant V as Secret Vault
  participant P as Provider API
  participant DB as Postgres

  A->>G: POST /v1/chat/completions with run model token
  G->>DB: Verify token, run, tenant, model route, budget
  G->>V: Fetch provider key for tenant/model route
  G->>P: Forward request to provider
  P-->>G: Stream response
  G->>DB: Record usage/cost/events
  G-->>A: Stream response
```

---

# Your substitute for LiteLLM virtual keys

You create your own **model run token**.

```ts
type ModelRunToken = {
  id: string;
  tenantId: string;
  runId: string;
  workspaceId: string;

  allowedRoutes: string[];
  defaultRoute: string;

  status: "active" | "revoked" | "expired";

  maxInputTokens?: number;
  maxOutputTokens?: number;
  maxSpendCents?: number;
  maxRequests?: number;

  expiresAt: string;
  createdAt: string;
};
```

The raw token shown to the sandbox could look like:

```txt
mgw_run_abc123.secret_xyz
```

Store:

```txt
token_id
token_hash
tenant_id
run_id
allowed_routes
budget
expires_at
status
```

Never store the raw token.

---

# Your substitute for LiteLLM model aliases

Create your own `model_routes`.

```ts
type ModelRoute = {
  id: string;
  tenantId: string;

  name: string; // coding-default, planning-deep, summarize-fast

  provider: "openai" | "anthropic" | "google" | "openrouter" | "azure";
  providerModel: string;

  providerKeySecretRef: string;

  enabled: boolean;

  limits: {
    maxRequestsPerRun?: number;
    maxSpendCentsPerRun?: number;
    maxOutputTokens?: number;
  };

  fallbackRouteIds?: string[];

  metadata: {
    qualityTier?: "cheap" | "balanced" | "deep";
    purpose?: "planning" | "coding" | "summarization" | "eval";
  };
};
```

Example routes:

```txt
planning-deep
  provider: openai
  model: gpt-5.5
  key: tenant/openai/prod

coding-default
  provider: anthropic
  model: claude-sonnet
  key: tenant/anthropic/team

summarize-fast
  provider: openrouter
  model: cheap-small-model
  key: tenant/openrouter/default
```

The agent only sees:

```txt
model: "coding-default"
```

Your gateway decides what that means.

---

# Your substitute for LiteLLM BYOK secret manager

Use your own secret store.

At v1, this could be:

```txt
Postgres secret metadata
  +
encrypted secret values using KMS/envelope encryption
```

Later:

```txt
AWS Secrets Manager
GCP Secret Manager
Cloudflare Secrets / Workers secrets where appropriate
Doppler
Infisical
Vault
1Password service accounts
```

The important model:

```txt
model_provider_keys
  id
  tenant_id
  provider
  display_name
  secret_ref
  status
  created_by
  created_at
  last_validated_at

secret_versions
  id
  tenant_id
  secret_ref
  encrypted_value
  version
  created_at
  revoked_at
```

The model gateway fetches/decrypts the provider key server-side. The sandbox never sees it.

---

# Minimal provider adapters

Do not support every provider on day one. Start with a tiny interface:

```ts
interface ProviderAdapter {
  createChatCompletion(input: {
    providerKey: string;
    model: string;
    messages: unknown[];
    tools?: unknown[];
    stream?: boolean;
    temperature?: number;
    maxTokens?: number;
  }): AsyncIterable<ModelGatewayEvent> | Promise<ModelGatewayResponse>;
}
```

Then implement:

```txt
OpenAIProviderAdapter
AnthropicProviderAdapter
OpenRouterProviderAdapter
```

OpenRouter is useful because it can give you many models behind one provider key while you build your gateway.

---

# OpenAI-compatible endpoint shape

Your gateway should expose:

```txt
POST /v1/chat/completions
POST /v1/responses
POST /v1/embeddings later
GET  /v1/models
```

For v1, you can start with:

```txt
POST /v1/chat/completions
```

Even if the backend calls Anthropic, your gateway can translate.

## Agent env

```txt
OPENAI_BASE_URL=https://models.yourapp.com/v1
OPENAI_API_KEY=mgw_run_xxx
OPENAI_MODEL=coding-default
```

That keeps compatibility with many harnesses.

---

# Budget and usage without LiteLLM

You build usage metering yourself.

## Tables

```txt
model_requests
  id
  tenant_id
  run_id
  workspace_id
  model_route_id
  provider
  provider_model
  input_tokens
  output_tokens
  total_tokens
  estimated_cost_cents
  latency_ms
  status
  error_code
  created_at

model_run_tokens
  id
  token_hash
  tenant_id
  run_id
  allowed_routes
  max_spend_cents
  spend_cents
  expires_at
  revoked_at
```

## Enforcement

Before each model call:

```txt
Is token active?
Is run active?
Is route allowed?
Is tenant under budget?
Is run under budget?
Is request count under limit?
```

After each model call:

```txt
Record tokens.
Estimate cost.
Increment spend.
If over budget, block next call or stop run.
```

At first, cost estimation can be approximate.

---

# Streaming

The hardest part is streaming across providers.

I would build v1 in this order:

```txt
1. Non-streaming OpenAI
2. Streaming OpenAI
3. Non-streaming Anthropic
4. Streaming Anthropic
5. OpenRouter
6. Fallback/routing
```

Internally normalize all provider events:

```ts
type ModelGatewayEvent =
  | { type: "message.delta"; text: string }
  | { type: "tool_call.delta"; payload: unknown }
  | { type: "usage"; inputTokens: number; outputTokens: number }
  | { type: "done" }
  | { type: "error"; code: string; message: string };
```

Then your agent runtime can consume one shape.

---

# What about tool calling?

For v1, you can choose one of two paths.

## Path A: OpenAI-compatible tool calling only

Simplest if your harness expects OpenAI-style tools.

```txt
Agent -> your gateway -> OpenAI-compatible route
```

Works best with OpenAI/OpenRouter.

## Path B: No gateway-level tool normalization

Let the agent runtime handle tools. The gateway only sends/receives text/model responses.

This is simpler. Since your coding agent likely owns tool execution anyway, I’d start here.

Later, normalize tool calls across providers.

---

# Where LiteLLM can still fit

You can still use LiteLLM in limited ways:

## Option 1: Platform-owned routes only

Use LiteLLM for your own internal keys, not tenant BYOK.

```txt
Your gateway -> LiteLLM -> your provider keys
```

## Option 2: Local/development gateway

Use LiteLLM for development and experiments.

## Option 3: Later enterprise upgrade

If you decide to pay for LiteLLM Enterprise later, you can swap your provider adapter to use it.

Your architecture should keep this replaceable:

```ts
interface ModelGatewayBackend {
  complete(request: ModelRequest): Promise<ModelResponse>;
}
```

Backends:

```txt
DirectProviderBackend
LiteLLMBackend
OpenRouterBackend
TenantProxyBackend
```

---

# Recommended v1 architecture

```txt
Agent Sandbox
  ↓ OpenAI-compatible call
Your Model Gateway
  ↓ direct provider adapter
OpenAI / Anthropic / OpenRouter
```

Control plane owns:

```txt
tenant
run
model route
provider key metadata
budget
policy
```

Secret vault owns:

```txt
raw provider keys
```

Model gateway owns:

```txt
token verification
provider call
streaming
usage logging
budget enforcement
redaction hooks
```

---

# Minimal implementation plan

## Phase 1: One provider, one route

Support OpenAI only.

```txt
POST /v1/chat/completions
model = coding-default
```

Hardcode route in DB:

```txt
coding-default -> openai/gpt-4.1 or chosen model
```

## Phase 2: BYOK provider key UI

User adds OpenAI key.

You store encrypted key.

You validate it with a small request or model list check.

## Phase 3: Run-scoped model token

When an agent run starts, mint:

```txt
mgw_run_xxx
```

Allowed route:

```txt
coding-default
```

Budget:

```txt
$5
```

## Phase 4: Agent uses gateway

Sandbox receives:

```txt
OPENAI_BASE_URL=https://models.yourapp.com/v1
OPENAI_API_KEY=mgw_run_xxx
OPENAI_MODEL=coding-default
```

## Phase 5: Usage tracking

Record:

```txt
tokens
cost estimate
latency
route
provider
run_id
agent_role
```

## Phase 6: More providers

Add:

```txt
Anthropic
OpenRouter
Google
Azure
```

## Phase 7: Routing/fallback

Add:

```txt
planning-deep
coding-default
summarize-fast
eval-strict
```

---

# What you lose without LiteLLM

You will have to build:

```txt
virtual keys
model aliases
provider adapters
streaming translation
usage tracking
budgets
fallback
admin UI
rate limits
```

But you do **not** have to build all of that at once.

For v1, you only need:

```txt
one OpenAI-compatible endpoint
one provider
one model route
run-scoped token
secret lookup
usage logging
budget check
```

That is manageable.

---

# What you gain by building it yourself

You gain:

```txt
full BYOK control
no enterprise dependency
custom tenant policy
custom billing model
custom agent/run metadata
tighter sandbox integration
clearer audit trail
ability to make it exactly fit background agents
```

For your platform, this may actually be better long-term.

---

# Final recommendation

Do **not** block your architecture on LiteLLM Enterprise.

Build a **thin BYOK model gateway** now:

```txt
/v1/chat/completions
run-scoped model tokens
model_routes table
provider_key secret refs
direct OpenAI adapter first
usage/cost records
budget enforcement
```

Then keep LiteLLM as an optional backend later.

The key design remains the same:

```txt
Agents call one URL.
Agents receive only run-scoped model credentials.
Your gateway resolves tenant BYOK keys server-side.
Your control plane records usage, spend, provider, route, and run attribution.
```

That gives you the LiteLLM-style architecture without needing LiteLLM’s enterprise secret-manager feature.

---

**Sources:**

- [Secret Managers Overview | liteLLM](https://docs.litellm.ai/docs/secret)

## Prompt:
6/2/2026, 8:18:02 PM

Let's review the overall infrastructure again. For now, I think I can get by with just the secrets. I already can inject secrets into the other side. A thin build-your-own-key model gateway sounds fun, but it would be pretty annoying to keep up. I don’t know. I might go for it next,

## Response:
6/2/2026, 8:18:03 PM

That sounds right. I would **not** build your own model gateway yet unless it directly unlocks your next demo.

For now, the lowest-regret path is:

```txt
Secrets system
  ↓
Runtime secret injection
  ↓
Agent sandbox can use provider keys directly
  ↓
Later: replace direct provider key injection with model gateway token
```

In other words, design the architecture so the gateway can fit later, but do not force yourself to build it now.

## Practical v1 model

For the first working version:

```txt
User stores provider key
  → your secret store encrypts it

User starts run
  → control plane checks policy
  → resolves required secrets
  → injects selected provider key into sandbox runtime

Agent runs
  → calls OpenAI/Anthropic/etc directly

Run completes
  → sandbox destroyed
  → injected secrets disappear
```

This is acceptable for an early product as long as:

```txt
secrets are not baked into images
secrets are not stored in logs
secrets are not sent to the frontend
secrets are injected only for one run
sandboxes are destroyed after use
logs are redacted
```

## Keep the future gateway path open

Even if v1 injects raw provider keys, structure the run contract like this:

```json
{
  "model": {
    "mode": "direct_provider",
    "provider": "openai",
    "model": "gpt-4.1",
    "secretRef": "secret_openai_default"
  }
}
```

Later it becomes:

```json
{
  "model": {
    "mode": "gateway",
    "baseUrl": "https://models.yourapp.com/v1",
    "model": "coding-default",
    "credentialRef": "model_run_token_123"
  }
}
```

Same agent runtime concept, different credential source.

## What I’d build first

Focus on these pieces:

```txt
1. Secret metadata table
2. Encrypted secret value storage
3. Secret scopes: org, team, repo, environment
4. Runtime secret resolver
5. Secret injection into sandbox
6. Redaction pipeline
7. Secret usage log
8. Missing-secret UI
9. Secret rotation/update flow
10. Run cleanup / secret disposal
```

That gives you the foundation for everything else.

## Recommended near-term infrastructure

```txt
Cloudflare Worker / API
  handles user/API requests

Postgres
  stores secret metadata, runs, repos, environments

Secret vault
  stores encrypted secret values

Agent Controller
  resolves run contract
  asks secret resolver for allowed runtime secrets
  starts sandbox

Sandbox
  receives env vars or mounted secret file
  runs agent
  destroys itself after run
```

## The important abstraction

Create this now:

```ts
type ModelAccess =
  | {
      mode: "direct_provider";
      provider: "openai" | "anthropic" | "google" | "openrouter";
      model: string;
      secretRef: string;
    }
  | {
      mode: "gateway";
      baseUrl: string;
      model: string;
      credentialRef: string;
    };
```

That way you are not trapped.

## My take

Do **secrets + direct provider injection first**.

Then build the model gateway only when you need:

```txt
centralized spend control
cross-provider routing
fallback
per-run model tokens
unified model logs
tenant-visible usage reporting
small-model routing
```

Right now, your biggest dependency is not the model gateway. It is proving:

```txt
A tenant can connect GitHub,
store secrets,
spawn a sandboxed agent,
inject the right runtime credentials,
stream events,
and get a useful PR/report back.
```

Once that works, a gateway becomes an upgrade, not a blocker.

## Prompt:
6/3/2026, 1:53:58 AM

Could you give me all of the pages I need to have for my demo?

## Response:
6/3/2026, 1:53:59 AM

For a demo, you do **not** need every future admin screen. You need pages that prove the core story:

```txt
GitHub connected
Repo selected
Secrets/environment configured enough
Agent spawned
Agent works visibly
Diff/PR reviewed
Run is auditable
```

I’d build these pages in this order.

---

# Demo Page Set

## 1. Login Page

Route:

```txt
/login
```

Purpose:

```txt
Show that users enter the app through GitHub auth.
```

What it needs:

```txt
Continue with GitHub
Short product explanation
Loading/error state
```

Demo value:

```txt
“This is a secure GitHub-native coding-agent platform.”
```

---

## 2. GitHub Setup / Onboarding Page

Route:

```txt
/onboarding/github
```

Purpose:

```txt
Show GitHub account login plus GitHub App installation.
```

What it needs:

```txt
Signed-in user card
GitHub account linked status
GitHub App installation status
Install GitHub App button
Repo sync status
Continue button
```

States:

```txt
Signed out
Signed in but app not installed
Installation complete but repos syncing
Ready
```

Demo value:

```txt
“This separates user login from repo authorization.”
```

---

## 3. Start Page / Command Bar Page

Route:

```txt
/
```

or:

```txt
/start
```

Purpose:

```txt
A simple launch page where the user chooses a repo and starts a task.
```

What it needs:

```txt
Large central task input
Repo dropdown
Environment dropdown
Suggested task chips
Recent repos
Recent runs
```

Suggested task chips:

```txt
Fix failed CI
Explain this repo
Set up environment
Review PR
Generate docs
Find TODOs
```

Demo value:

```txt
“This is the fastest way to start an agent.”
```

---

## 4. Main Chat Workspace

Route:

```txt
/chat
```

or:

```txt
/workspace/:runId
```

Purpose:

```txt
The main demo page. This is the product.
```

What it needs:

```txt
History sidebar
Repo / branch / environment / model selector bar
Agent chat thread
Streaming agent messages
Tool cards
Subagent cards
Terminal output cards
Diff preview card
Eval card
Approval card
Right-side run context panel
Stop run button
```

Right panel should show:

```txt
Current repo
Environment
Sandbox provider
Model/provider
Secrets status
Changed files
Tests
Evals
Cost
PR status
```

Demo value:

```txt
“This is a live background coding agent cockpit.”
```

This page matters the most.

---

## 5. Agent Rules / Environment Page

Route:

```txt
/repos/:owner/:repo/settings
```

or:

```txt
/settings/repo/:repoId
```

Purpose:

```txt
Show that agents are configurable and constrained.
```

What it needs:

```txt
Allowed paths
Blocked paths
Agent mode
Command approval rules
Environment profile
Base Docker image
Install/test/build commands
Required services
Required secrets
Model route
Eval bindings
```

Demo value:

```txt
“This is not an uncontrolled agent. It has repo-specific rules.”
```

---

## 6. Secrets Page

Route:

```txt
/settings/secrets
```

Purpose:

```txt
Show that users can manage runtime secrets without exposing raw values.
```

What it needs:

```txt
Secret list
Scope: org/team/repo/environment
Status
Last used
Used by
Add secret
Update/rotate/disable/delete
Missing secret state
```

Do not show raw values after creation.

Demo value:

```txt
“Secrets are managed, scoped, and injected safely at runtime.”
```

---

## 7. API Keys Page

Route:

```txt
/settings/api-keys
```

Purpose:

```txt
Show API-first agent spawning.
```

What it needs:

```txt
API key list
Create key flow
Key templates
Scopes
Repo restrictions
Environment restrictions
Spend limits
Expiration
Last used
Revoke key
```

Key templates:

```txt
Read-only analysis
Draft PR agent
CI repair
Eval runner
Environment setup
```

Demo value:

```txt
“Customer servers can spawn agents safely with scoped keys.”
```

---

## 8. Diff / PR Review Page

Route:

```txt
/runs/:runId/review
```

or:

```txt
/runs/:runId/diff
```

Purpose:

```txt
Let the user review what the agent changed.
```

What it needs:

```txt
Draft PR title
PR body preview
Changed files
Split diff
Test results
Eval results
Agent explanation
Risk summary
Approve PR
Request changes
Discard
Rerun tests
```

Demo value:

```txt
“The agent does work, but the human stays in control.”
```

---

## 9. Run History Page

Route:

```txt
/runs
```

Purpose:

```txt
Show auditability and replayability.
```

What it needs:

```txt
Run table
Task
Repo
Actor/user/API key
Status
PR status
Tests
Evals
Cost
Sandbox provider
Created time
```

Run detail should show:

```txt
event timeline
logs
artifacts
model usage
approval history
trace link
```

Demo value:

```txt
“Everything agents do is tracked.”
```

---

## 10. Model / Provider Settings Page

Route:

```txt
/settings/models
```

Purpose:

```txt
Show model provider configuration and future model routing.
```

For your current version, this can be light.

What it needs:

```txt
Provider keys
Default provider
Default model
Per-environment model config
Future model gateway placeholder
```

Since you may skip the model gateway for now, label this as:

```txt
Direct provider mode
```

Future state card:

```txt
Model gateway coming later:
routing, budgets, failover, per-run model tokens
```

Demo value:

```txt
“Provider keys can be configured now; gateway routing can come later.”
```

---

# The minimum demo set

If you want the smallest useful demo, build only these **six**:

```txt
1. Login
2. GitHub Setup
3. Start Page
4. Chat Workspace
5. Agent Rules / Environment
6. Diff / PR Review
```

That proves the product.

---

# The stronger investor/customer demo set

Build these **nine**:

```txt
1. Login
2. GitHub Setup
3. Start Page
4. Chat Workspace
5. Agent Rules / Environment
6. Secrets
7. API Keys
8. Diff / PR Review
9. Run History
```

That proves the platform.

---

# The full demo set

Build these **ten**:

```txt
1. Login
2. GitHub Setup / Onboarding
3. Start Page / Command Bar
4. Main Chat Workspace
5. Agent Rules / Environment
6. Secrets
7. API Keys
8. Diff / PR Review
9. Run History
10. Model / Provider Settings
```

---

# Suggested demo flow

```txt
Login with GitHub
  ↓
Install GitHub App
  ↓
Pick repo
  ↓
Check environment/secrets/rules
  ↓
Start task from command bar
  ↓
Watch agent work in chat workspace
  ↓
See terminal logs + tool calls + diff
  ↓
Approval card appears
  ↓
Open diff review
  ↓
Approve draft PR
  ↓
View run history/audit trail
```

---

# Pages you can fake for now

These can be mock-only in the demo:

```txt
Model / Provider Settings
Secrets
API Keys
Run History
Environment setup validation
```

They just need to look plausible and connect to the story.

---

# Pages that should feel real first

These need the most polish:

```txt
Chat Workspace
GitHub Setup
Diff / PR Review
Start Page
```

The chat workspace is the heart. If that feels real, the rest of the product makes sense.

## Prompt:
6/3/2026, 1:58:32 AM

Please ascii art for everything.

## Response:
6/3/2026, 1:58:33 AM

Below is an ASCII design pack for the **demo UI** and the **overall system**.

# 1. Full Demo Flow

```txt
┌────────────┐
│  /login    │
│ GitHub SSO │
└─────┬──────┘
      │
      ▼
┌──────────────────────┐
│ /onboarding/github   │
│ Install GitHub App   │
│ Sync Repositories    │
└─────┬────────────────┘
      │
      ▼
┌──────────────────────┐
│ /start               │
│ Central command bar  │
│ Pick repo + env      │
└─────┬────────────────┘
      │
      ▼
┌──────────────────────┐
│ /chat                │
│ Live agent workspace │
│ Tool cards + logs    │
└─────┬────────────────┘
      │
      ├───────────────┐
      ▼               ▼
┌──────────────┐   ┌──────────────────────┐
│ /runs/:id/   │   │ /repos/:id/settings  │
│ review       │   │ Agent rules + env    │
│ Diff + PR    │   │ Secrets + commands   │
└─────┬────────┘   └──────────────────────┘
      │
      ▼
┌──────────────┐
│ /runs        │
│ Run history  │
│ Audit trail  │
└──────────────┘
```

---

# 2. Login Page

Route:

```txt
/login
```

```txt
┌──────────────────────────────────────────────────────────────┐
│                                                              │
│                                                              │
│                 BACKGROUND AGENT PLATFORM                    │
│                                                              │
│        Safe, observable coding agents for your repos.         │
│                                                              │
│                                                              │
│              ┌────────────────────────────────┐              │
│              │      Continue with GitHub      │              │
│              └────────────────────────────────┘              │
│                                                              │
│                                                              │
│        Agents can inspect repos, run tests, create            │
│        branches, open draft PRs, and stream their work.       │
│                                                              │
│                                                              │
│        GitHub login identifies you.                           │
│        GitHub App installation authorizes repositories.       │
│                                                              │
└──────────────────────────────────────────────────────────────┘
```

Loading state:

```txt
┌──────────────────────────────────────────────────────────────┐
│                                                              │
│                 Signing in with GitHub...                    │
│                                                              │
│                      [ spinner ]                             │
│                                                              │
└──────────────────────────────────────────────────────────────┘
```

Error state:

```txt
┌──────────────────────────────────────────────────────────────┐
│                                                              │
│                 GitHub sign-in failed                        │
│                                                              │
│       We could not complete authentication.                   │
│                                                              │
│              ┌──────────────────────────────┐                │
│              │        Try again             │                │
│              └──────────────────────────────┘                │
│                                                              │
└──────────────────────────────────────────────────────────────┘
```

---

# 3. GitHub Setup / Onboarding Page

Route:

```txt
/onboarding/github
```

```txt
┌──────────────────────────────────────────────────────────────┐
│ GitHub Setup                                                 │
├──────────────────────────────────────────────────────────────┤
│                                                              │
│  Account                                                     │
│  ┌────────────────────────────────────────────────────────┐  │
│  │  ✓ Signed in as Kevin Hill                             │  │
│  │  ✓ GitHub account linked: @kevin                       │  │
│  └────────────────────────────────────────────────────────┘  │
│                                                              │
│  Repository Access                                           │
│  ┌────────────────────────────────────────────────────────┐  │
│  │  ✕ GitHub App not installed                            │  │
│  │                                                        │  │
│  │  Install the GitHub App on the org or repos where      │  │
│  │  agents should work. You can choose selected repos.     │  │
│  │                                                        │  │
│  │  ┌──────────────────────────────────────────────────┐  │  │
│  │  │             Install GitHub App                   │  │  │
│  │  └──────────────────────────────────────────────────┘  │  │
│  └────────────────────────────────────────────────────────┘  │
│                                                              │
│  What this enables                                           │
│  ┌────────────────────────────────────────────────────────┐  │
│  │  read repository contents                              │  │
│  │  create branches                                       │  │
│  │  open draft pull requests                              │  │
│  │  update checks and statuses                            │  │
│  │                                                        │  │
│  │  agents will not merge PRs unless enabled later         │  │
│  └────────────────────────────────────────────────────────┘  │
│                                                              │
└──────────────────────────────────────────────────────────────┘
```

Ready state:

```txt
┌──────────────────────────────────────────────────────────────┐
│ GitHub Setup                                                 │
├──────────────────────────────────────────────────────────────┤
│                                                              │
│  ✓ Signed in as Kevin Hill                                   │
│  ✓ GitHub account linked: @kevin                             │
│  ✓ GitHub App installed on: autoworkz                         │
│  ✓ Repositories synced                                       │
│                                                              │
│  Connected Repositories                                      │
│  ┌────────────────────────────────────────────────────────┐  │
│  │  ✓ autoworkz/background-agent-ui        main           │  │
│  │  ✓ autoworkz/resume-builder             main           │  │
│  │  ✓ autoworkz/job-board                  main           │  │
│  └────────────────────────────────────────────────────────┘  │
│                                                              │
│              ┌────────────────────────────────┐              │
│              │        Continue to Start       │              │
│              └────────────────────────────────┘              │
│                                                              │
└──────────────────────────────────────────────────────────────┘
```

---

# 4. Start / Command Bar Page

Route:

```txt
/start
```

```txt
┌──────────────────────────────────────────────────────────────┐
│                                                              │
│                 What should the agent do?                    │
│                                                              │
│        ┌──────────────────────────────────────────────┐      │
│        │ Fix failing tests, explain a repo, or PR...  │      │
│        └──────────────────────────────────────────────┘      │
│                                                              │
│        Repo: autoworkz/background-agent-ui ▼                  │
│        Env:  staging ▼       Mode: draft PR ▼                 │
│                                                              │
│  Suggested tasks                                             │
│  ┌───────────────┐ ┌──────────────┐ ┌──────────────┐         │
│  │ Fix failed CI │ │ Explain repo │ │ Review a PR  │         │
│  └───────────────┘ └──────────────┘ └──────────────┘         │
│  ┌───────────────┐ ┌──────────────┐ ┌──────────────┐         │
│  │ Set up env    │ │ Generate docs│ │ Find TODOs   │         │
│  └───────────────┘ └──────────────┘ └──────────────┘         │
│                                                              │
│  Recent workspaces                                           │
│  ┌──────────────────────────┐ ┌──────────────────────────┐   │
│  │ background-agent-ui      │ │ resume-builder           │   │
│  │ 3 runs today             │ │ environment verified     │   │
│  │ Last: Fix auth tests     │ │ Last: Explain repo       │   │
│  └──────────────────────────┘ └──────────────────────────┘   │
│                                                              │
│  Recent runs                                                 │
│  ┌────────────────────────────────────────────────────────┐  │
│  │ 10:42  Fix failed CI      PR opened     $1.42          │  │
│  │ 09:13  Set up env         passed        $0.38          │  │
│  │ Yesterday Explain repo    completed     $0.22          │  │
│  └────────────────────────────────────────────────────────┘  │
│                                                              │
└──────────────────────────────────────────────────────────────┘
```

---

# 5. Main Chat Workspace

Route:

```txt
/chat
```

```txt
┌──────────────────────────────────────────────────────────────────────────────┐
│ autoworkz/background-agent-ui ▼  main ▼  staging ▼  draft PR ▼  running ●    │
│ Spend: $1.42 / $5.00     Sandbox: Daytona     Model: direct OpenAI           │
├──────────────────┬──────────────────────────────────────────┬────────────────┤
│ Sessions         │ Agent Thread                             │ Run Context    │
│                  │                                          │                │
│ Today            │ User                                     │ Repo           │
│ ● Fix CI tests   │ Fix the failing checkout tests and open   │ background-    │
│ ○ Explain repo   │ a draft PR.                              │ agent-ui       │
│ ○ Add auth logs  │                                          │                │
│                  │ Agent                                    │ Branch         │
│ Yesterday        │ I will inspect the failing workflow,      │ main           │
│ ○ Setup env      │ reproduce the failure, make the smallest  │                │
│ ○ Review PR      │ safe patch, and run tests.                │ Environment    │
│                  │                                          │ staging        │
│ Repos            │ ┌──────────────────────────────────────┐ │                │
│ background-ui    │ │ Tool: read_ci_logs                   │ │ Sandbox        │
│ resume-builder   │ │ Status: complete                     │ │ Daytona        │
│ job-board        │ │ Found failing job: checkout-tests     │ │                │
│                  │ └──────────────────────────────────────┘ │ Secrets        │
│                  │                                          │ ✓ OPENAI_KEY   │
│                  │ ┌──────────────────────────────────────┐ │ ✓ GITHUB_TOKEN │
│                  │ │ Terminal                             │ │ ✕ STRIPE_KEY   │
│                  │ │ $ pnpm test checkout                 │ │                │
│                  │ │ FAIL checkout.test.ts                │ │ Changed Files  │
│                  │ │ Expected milliseconds, got seconds   │ │ 3 files        │
│                  │ └──────────────────────────────────────┘ │                │
│                  │                                          │ Tests          │
│                  │ ┌──────────────────────────────────────┐ │ pending        │
│                  │ │ Subagent: Tester                     │ │                │
│                  │ │ Diagnosing test failure...            │ │ Evals          │
│                  │ └──────────────────────────────────────┘ │ pending        │
│                  │                                          │                │
│                  │ ┌──────────────────────────────────────┐ │ PR             │
│                  │ │ Diff Preview                         │ │ not opened     │
│                  │ │ checkout/session.ts                  │ │                │
│                  │ │ - expiresIn: 3600                    │ │ Actions        │
│                  │ │ + expiresIn: 3600 * 1000             │ │ [Stop Run]     │
│                  │ └──────────────────────────────────────┘ │ [Open Diff]    │
│                  │                                          │ [Approve PR]   │
├──────────────────┴──────────────────────────────────────────┴────────────────┤
│ Ask the agent...                                      [Run tests] [Show diff] │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

# 6. Chat Workspace: Approval State

```txt
┌──────────────────────────────────────────────────────────────────────────────┐
│ autoworkz/background-agent-ui ▼  main ▼  staging ▼  awaiting approval ◐      │
├──────────────────┬──────────────────────────────────────────┬────────────────┤
│ Sessions         │ Agent Thread                             │ Run Context    │
│                  │                                          │                │
│ ● Fix CI tests   │ Agent                                    │ Tests          │
│                  │ The patch is ready. Tests passed.         │ ✓ passed       │
│                  │                                          │                │
│                  │ ┌──────────────────────────────────────┐ │ Evals          │
│                  │ │ Terminal                             │ │ ✓ passed       │
│                  │ │ $ pnpm test checkout                 │ │                │
│                  │ │ PASS checkout.test.ts                │ │ Changed Files  │
│                  │ │ 18 tests passed                      │ │ 3 files        │
│                  │ └──────────────────────────────────────┘ │                │
│                  │                                          │ PR             │
│                  │ ┌──────────────────────────────────────┐ │ ready to open  │
│                  │ │ Eval: Strict PR Quality              │ │                │
│                  │ │ ✓ diff is minimal                    │ │ Cost           │
│                  │ │ ✓ tests pass                         │ │ $1.42 / $5.00  │
│                  │ │ ✓ no secrets detected                │ │                │
│                  │ └──────────────────────────────────────┘ │ Actions        │
│                  │                                          │ [Stop Run]     │
│                  │ ┌──────────────────────────────────────┐ │ [Open Diff]    │
│                  │ │ Approval Required                    │ │                │
│                  │ │ Agent wants to open a draft PR.       │ │                │
│                  │ │                                      │ │                │
│                  │ │ PR title: Fix checkout expiry tests   │ │                │
│                  │ │ Files changed: 3                     │ │                │
│                  │ │ Tests: passed                        │ │                │
│                  │ │                                      │ │                │
│                  │ │ [Approve Draft PR] [Request Changes] │ │                │
│                  │ └──────────────────────────────────────┘ │                │
├──────────────────┴──────────────────────────────────────────┴────────────────┤
│ Ask for changes or approve the draft PR...                                   │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

# 7. Agent Rules / Environment Page

Route:

```txt
/repos/:repoId/settings
```

```txt
┌──────────────────────────────────────────────────────────────────────────────┐
│ Agent Rules: autoworkz/background-agent-ui                                   │
├──────────────────────────────────────────────────────────────────────────────┤
│ Tabs:  Permissions | Environment | Secrets | Models | Evals | Memory         │
├──────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│ Permissions                                                                  │
│ ┌──────────────────────────────────────────────────────────────────────────┐ │
│ │ Agent modes                                                              │ │
│ │  [x] Read-only analysis                                                   │ │
│ │  [x] Suggest patch                                                        │ │
│ │  [x] Open draft PR                                                        │ │
│ │  [ ] Ready PR                                                             │ │
│ │  [ ] Auto-merge                                                           │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                              │
│ Paths                                                                        │
│ ┌──────────────────────────────┬───────────────────────────────────────────┐ │
│ │ Allowed paths                │ Blocked paths                             │ │
│ │                              │                                           │ │
│ │ src/**                       │ .env*                                     │ │
│ │ tests/**                     │ infra/**                                  │ │
│ │ docs/**                      │ secrets/**                                │ │
│ │                              │ migrations/** requires approval           │ │
│ └──────────────────────────────┴───────────────────────────────────────────┘ │
│                                                                              │
│ Command approvals                                                            │
│ ┌──────────────────────────────────────────────────────────────────────────┐ │
│ │ [x] Ask before adding dependencies                                       │ │
│ │ [x] Ask before touching migrations                                       │ │
│ │ [x] Ask before running destructive commands                              │ │
│ │ [x] Ask before accessing production secrets                              │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                              │
│                         [Save Rules]  [Run Policy Check]                     │
└──────────────────────────────────────────────────────────────────────────────┘
```

Environment tab:

```txt
┌──────────────────────────────────────────────────────────────────────────────┐
│ Environment: staging                                                         │
├──────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│ Base image                                                                   │
│ ┌──────────────────────────────────────────────────────────────────────────┐ │
│ │ node:22-bookworm                                                         │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                              │
│ Commands                                                                     │
│ ┌──────────────────────────────┬───────────────────────────────────────────┐ │
│ │ Install                      │ Test                                      │ │
│ │ corepack enable              │ pnpm test                                 │ │
│ │ pnpm install                 │ pnpm test checkout                        │ │
│ └──────────────────────────────┴───────────────────────────────────────────┘ │
│ ┌──────────────────────────────┬───────────────────────────────────────────┐ │
│ │ Lint                         │ Build                                     │ │
│ │ pnpm lint                    │ pnpm build                                │ │
│ └──────────────────────────────┴───────────────────────────────────────────┘ │
│                                                                              │
│ Services                                                                     │
│ ┌──────────────────────────────────────────────────────────────────────────┐ │
│ │ postgres:16       configured                                             │ │
│ │ redis:7           configured                                             │ │
│ │ minio             optional                                               │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                              │
│ Required secrets                                                             │
│ ┌──────────────────────────────────────────────────────────────────────────┐ │
│ │ DATABASE_URL       active                                                │ │
│ │ OPENAI_API_KEY     active                                                │ │
│ │ STRIPE_SECRET_KEY  missing                                               │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                              │
│ Validation                                                                   │
│ ┌──────────────────────────────────────────────────────────────────────────┐ │
│ │ Status: passing                                                          │ │
│ │ Last verified: 2 hours ago                                               │ │
│ │ Commit: a81c3d                                                           │ │
│ │ [Run environment check] [Auto-detect setup]                              │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

# 8. Secrets Page

Route:

```txt
/settings/secrets
```

```txt
┌──────────────────────────────────────────────────────────────────────────────┐
│ Secrets                                                                      │
├──────────────────────────────────────────────────────────────────────────────┤
│ Scope: Organization ▼       Search secrets...                     [Add]      │
├──────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│ Name                  Scope        Status      Last Used        Used By       │
│ ──────────────────────────────────────────────────────────────────────────── │
│ OPENAI_API_KEY        org          active      2 min ago        models        │
│ ANTHROPIC_API_KEY     team         active      1 hour ago       models        │
│ DATABASE_URL          staging      active      yesterday        env           │
│ STRIPE_SECRET_KEY     repo         missing     never            env           │
│ REGISTRY_TOKEN        org          active      3 days ago       docker        │
│                                                                              │
└──────────────────────────────────────────────────────────────────────────────┘
```

Secret detail drawer:

```txt
┌──────────────────────────────────────────────┐
│ Secret: DATABASE_URL                         │
├──────────────────────────────────────────────┤
│ Scope: environment / staging                 │
│ Status: active                               │
│ Version: v4                                  │
│ Last rotated: 12 days ago                    │
│ Last used: run_1024                          │
│                                              │
│ Allowed repos                                │
│  ✓ background-agent-ui                       │
│  ✓ api-server                                │
│                                              │
│ Used by                                      │
│  environment profile: staging                │
│  agent run: run_1024                         │
│  agent run: run_1019                         │
│                                              │
│ Raw value                                    │
│  hidden after creation                       │
│                                              │
│ Actions                                      │
│ [Update value] [Rotate] [Disable] [Delete]   │
│ [Test connection] [View usage]               │
└──────────────────────────────────────────────┘
```

Missing secret card:

```txt
┌──────────────────────────────────────────────────────────────┐
│ Missing Secret                                               │
├──────────────────────────────────────────────────────────────┤
│ The staging environment requires:                            │
│                                                              │
│ STRIPE_SECRET_KEY                                            │
│                                                              │
│ This run can continue only if Stripe tests are skipped or a   │
│ mock value is used.                                          │
│                                                              │
│ [Add secret] [Use mock for this run] [Skip Stripe tests]      │
└──────────────────────────────────────────────────────────────┘
```

---

# 9. API Keys Page

Route:

```txt
/settings/api-keys
```

```txt
┌──────────────────────────────────────────────────────────────────────────────┐
│ API Keys                                                         [Create]    │
├──────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│ Name                Template       Scope          Last Used      Status       │
│ ──────────────────────────────────────────────────────────────────────────── │
│ CI Repair Bot       CI repair      draft_pr       5 min ago      active       │
│ Read-only Agent     analysis       read_only      yesterday      active       │
│ Eval Runner         evals          evals:run      3 days ago     active       │
│ Old Demo Key        custom         draft_pr       never          revoked      │
│                                                                              │
└──────────────────────────────────────────────────────────────────────────────┘
```

Create key modal:

```txt
┌──────────────────────────────────────────────────────────────┐
│ Create API Key                                               │
├──────────────────────────────────────────────────────────────┤
│ What is this key for?                                        │
│  ( ) Read-only analysis                                      │
│  (x) Draft PR agent                                          │
│  ( ) CI repair                                               │
│  ( ) Eval runner                                             │
│  ( ) Environment setup                                       │
│  ( ) Custom                                                  │
│                                                              │
│ Repositories                                                 │
│  [x] autoworkz/background-agent-ui                           │
│  [ ] autoworkz/resume-builder                                │
│  [ ] autoworkz/job-board                                     │
│                                                              │
│ Environments                                                 │
│  [x] dev                                                     │
│  [x] staging                                                 │
│  [ ] production                                              │
│                                                              │
│ Allowed modes                                                │
│  [x] read-only                                               │
│  [x] suggest patch                                           │
│  [x] draft PR                                                │
│  [ ] ready PR                                                │
│  [ ] auto-merge                                              │
│                                                              │
│ Limits                                                       │
│  Max concurrent runs: 2                                      │
│  Max runtime per run: 30 minutes                             │
│  Max spend per run: $5                                       │
│  Expires: 90 days                                            │
│                                                              │
│ This key can                                                 │
│  ✓ create draft PR agent runs                                │
│  ✓ read logs for its own runs                                │
│  ✓ use dev and staging environments                          │
│                                                              │
│ This key cannot                                              │
│  ✕ access production secrets                                 │
│  ✕ auto-approve actions                                      │
│  ✕ merge PRs                                                 │
│                                                              │
│                         [Cancel] [Create key]                │
└──────────────────────────────────────────────────────────────┘
```

Key created state:

```txt
┌──────────────────────────────────────────────────────────────┐
│ API key created                                              │
├──────────────────────────────────────────────────────────────┤
│ Copy this key now. You will not be able to see it again.      │
│                                                              │
│ aw_live_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx                 │
│                                                              │
│ [Copy key] [I have saved it]                                 │
└──────────────────────────────────────────────────────────────┘
```

---

# 10. Model / Provider Settings Page

Route:

```txt
/settings/models
```

```txt
┌──────────────────────────────────────────────────────────────────────────────┐
│ Models and Providers                                                        │
├──────────────────────────────────────────────────────────────────────────────┤
│ Mode: Direct provider keys                                                   │
│ Gateway: planned later                                                       │
├──────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│ Provider Keys                                                                │
│ ┌──────────────────────────────────────────────────────────────────────────┐ │
│ │ OpenAI production-key       active        last checked 1h ago             │ │
│ │ Anthropic team-key          active        last checked 2h ago             │ │
│ │ OpenRouter fallback-key     inactive      not configured                  │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                              │
│ Model Defaults                                                               │
│ ┌──────────────────────────────────────────────────────────────────────────┐ │
│ │ Planner model       OpenAI / GPT-5.5                                     │ │
│ │ Coding model        OpenAI / GPT-5.5 mini or configured model            │ │
│ │ Reviewer model      OpenAI / GPT-5.5                                     │ │
│ │ Summarizer model    small fast model later                               │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                              │
│ Future Gateway                                                               │
│ ┌──────────────────────────────────────────────────────────────────────────┐ │
│ │ Planned: one gateway URL, run-scoped model tokens, routing, budgets,      │ │
│ │ fallback, and usage tracking.                                             │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                              │
│                         [Add provider key] [Save defaults]                   │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

# 11. Diff / PR Review Page

Route:

```txt
/runs/:runId/review
```

```txt
┌──────────────────────────────────────────────────────────────────────────────┐
│ Draft PR: Fix checkout session expiry                                        │
│ Status: Awaiting approval     Tests: Passed     Evals: Passed                │
├──────────────────────┬───────────────────────────────────────────────────────┤
│ Changed Files        │ Split Diff                                            │
│                      │                                                       │
│  checkout/session.ts │  checkout/session.ts                                  │
│  checkout.test.ts    │                                                       │
│  package.json        │  - expiresIn: 3600                                    │
│                      │  + expiresIn: 3600 * 1000                             │
│                      │                                                       │
│                      │  The implementation expects milliseconds but the       │
│                      │  test mock used seconds.                              │
│                      │                                                       │
├──────────────────────┴───────────────────────────────────────────────────────┤
│ Agent Summary                                                                │
│ The checkout test failed because session expiry was mocked in seconds while   │
│ the session helper expects milliseconds. The patch updates the mock and keeps │
│ the production code unchanged.                                                │
│                                                                              │
│ Test Plan                                                                    │
│  ✓ pnpm test checkout                                                        │
│  ✓ pnpm lint                                                                 │
│                                                                              │
│ Eval Results                                                                 │
│  ✓ Tests must pass                                                           │
│  ✓ No secret leaks                                                           │
│  ✓ Diff is minimal                                                           │
│  ✓ No unrelated files changed                                                │
│                                                                              │
│ Risk                                                                         │
│  Low. Test-only change. No runtime behavior changed.                          │
│                                                                              │
│        [Approve Draft PR] [Request Changes] [Discard] [Rerun Tests]          │
└──────────────────────────────────────────────────────────────────────────────┘
```

Request changes modal:

```txt
┌──────────────────────────────────────────────────────────────┐
│ Request Changes                                              │
├──────────────────────────────────────────────────────────────┤
│ Tell the agent what to change.                               │
│                                                              │
│ ┌──────────────────────────────────────────────────────────┐ │
│ │ Add a regression test for expired sessions too.           │ │
│ └──────────────────────────────────────────────────────────┘ │
│                                                              │
│ [Cancel] [Send to Agent]                                     │
└──────────────────────────────────────────────────────────────┘
```

---

# 12. Run History Page

Route:

```txt
/runs
```

```txt
┌──────────────────────────────────────────────────────────────────────────────┐
│ Run History                                                                  │
├──────────────────────────────────────────────────────────────────────────────┤
│ Filters: Repo ▼  Status ▼  Actor ▼  Date ▼                         Search    │
├──────────┬─────────────────────┬──────────────┬──────────┬────────┬─────────┤
│ Time     │ Task                │ Repo         │ Actor    │ Status │ Cost    │
├──────────┼─────────────────────┼──────────────┼──────────┼────────┼─────────┤
│ 10:42 AM │ Fix checkout tests  │ background-ui│ CI key   │ PR open│ $1.42   │
│ 09:13 AM │ Set up environment  │ api-server   │ Kevin    │ passed │ $0.38   │
│ Yesterday│ Explain repo        │ resume-build │ API key  │ done   │ $0.22   │
│ Monday   │ Review PR           │ job-board    │ Kevin    │ failed │ $0.91   │
└──────────┴─────────────────────┴──────────────┴──────────┴────────┴─────────┘
```

Run detail drawer:

```txt
┌──────────────────────────────────────────────┐
│ Run #1024                                    │
├──────────────────────────────────────────────┤
│ Task: Fix checkout tests                     │
│ Repo: autoworkz/background-agent-ui          │
│ Environment: staging                         │
│ Started by: CI Repair Bot API key            │
│ Sandbox: Daytona                             │
│ Model mode: direct OpenAI                    │
│ Status: PR opened                            │
│ Cost: $1.42                                  │
│ Runtime: 7m 42s                              │
│                                              │
│ Results                                      │
│  ✓ tests passed                              │
│  ✓ evals passed                              │
│  ✓ draft PR opened                           │
│                                              │
│ Artifacts                                    │
│  terminal.log                                │
│  diff.patch                                  │
│  eval-report.md                              │
│                                              │
│ Actions                                      │
│ [Open thread] [Open diff] [Export report]    │
│ [Fork run]                                   │
└──────────────────────────────────────────────┘
```

---

# 13. Audit Logs Page

Route:

```txt
/audit
```

```txt
┌──────────────────────────────────────────────────────────────────────────────┐
│ Audit Logs                                                                   │
├──────────────────────────────────────────────────────────────────────────────┤
│ Filters: Actor ▼  Resource ▼  Event ▼  Date ▼                       Search   │
├──────────┬──────────────────────┬──────────────┬────────────────────────────┤
│ Time     │ Actor                │ Event        │ Details                    │
├──────────┼──────────────────────┼──────────────┼────────────────────────────┤
│ 10:42 AM │ CI Repair Bot key    │ run.created  │ repo background-ui         │
│ 10:43 AM │ sandbox run_1024     │ secret.used  │ DATABASE_URL injected      │
│ 10:44 AM │ sandbox run_1024     │ command.run  │ pnpm test checkout         │
│ 10:45 AM │ Kevin                │ approval.ok  │ approved draft PR          │
│ 10:45 AM │ GitHub App           │ pr.opened    │ pull request #42           │
└──────────┴──────────────────────┴──────────────┴────────────────────────────┘
```

---

# 14. Tenant / Organization Settings

Route:

```txt
/settings/org
```

```txt
┌──────────────────────────────────────────────────────────────┐
│ Organization Settings                                        │
├──────────────────────────────────────────────────────────────┤
│ Organization: Automation Workz                               │
│ Plan: demo                                                   │
│ Region: default                                              │
│                                                              │
│ Sections                                                     │
│  ┌────────────────────────────────────────────────────────┐  │
│  │ Members                                                │  │
│  │ Teams                                                  │  │
│  │ GitHub Installations                                   │  │
│  │ API Keys                                               │  │
│  │ Secrets                                                │  │
│  │ Models                                                 │  │
│  │ Usage & Billing                                        │  │
│  │ Audit Logs                                             │  │
│  │ Retention Policy                                       │  │
│  │ Security                                               │  │
│  └────────────────────────────────────────────────────────┘  │
│                                                              │
└──────────────────────────────────────────────────────────────┘
```

---

# 15. Usage / Billing Page

Route:

```txt
/settings/usage
```

```txt
┌──────────────────────────────────────────────────────────────────────────────┐
│ Usage                                                                        │
├──────────────────────────────────────────────────────────────────────────────┤
│ Current month                                                                │
│                                                                              │
│ Agent runs             128                                                   │
│ Sandbox runtime        41h 12m                                               │
│ Estimated model spend  $214.38                                               │
│ Platform spend         $38.90                                                │
│ Artifact storage       2.4 GB                                                │
│                                                                              │
├──────────────────────────────────────────────────────────────────────────────┤
│ Usage by repo                                                                │
│                                                                              │
│ background-agent-ui       $92.14      52 runs                                │
│ resume-builder            $61.28      34 runs                                │
│ job-board                 $39.21      20 runs                                │
│ docs-site                 $21.75      22 runs                                │
│                                                                              │
├──────────────────────────────────────────────────────────────────────────────┤
│ Usage by API key                                                             │
│                                                                              │
│ CI Repair Bot             $120.52     73 runs                                │
│ Read-only Agent           $31.90      19 runs                                │
│ Kevin UI                  $61.96      36 runs                                │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

# 16. Mobile Chat Workspace

```txt
┌────────────────────────────────────┐
│ background-ui ▼  running ●          │
│ Spend $1.42 / $5.00                 │
├────────────────────────────────────┤
│ User                               │
│ Fix checkout tests.                │
│                                    │
│ Agent                              │
│ I will inspect the failure.        │
│                                    │
│ ┌────────────────────────────────┐ │
│ │ Tool: read_ci_logs             │ │
│ │ complete                       │ │
│ └────────────────────────────────┘ │
│                                    │
│ ┌────────────────────────────────┐ │
│ │ Terminal                       │ │
│ │ pnpm test checkout             │ │
│ │ FAIL checkout.test.ts          │ │
│ └────────────────────────────────┘ │
│                                    │
│ ┌────────────────────────────────┐ │
│ │ Diff Preview                   │ │
│ │ checkout/session.ts            │ │
│ │ + expiresIn: 3600 * 1000       │ │
│ └────────────────────────────────┘ │
│                                    │
├────────────────────────────────────┤
│ [Context] [Diff] [Stop]            │
├────────────────────────────────────┤
│ Ask the agent...                   │
└────────────────────────────────────┘
```

Context drawer:

```txt
┌────────────────────────────────────┐
│ Run Context                         │
├────────────────────────────────────┤
│ Repo: background-agent-ui           │
│ Branch: main                        │
│ Environment: staging                │
│ Sandbox: Daytona                    │
│ Model: direct OpenAI                │
│                                    │
│ Secrets                             │
│ ✓ OPENAI_API_KEY                    │
│ ✓ GITHUB_TOKEN                      │
│ ✕ STRIPE_SECRET_KEY                 │
│                                    │
│ Tests: pending                      │
│ Evals: pending                      │
│ PR: not opened                      │
│ Cost: $1.42 / $5.00                 │
│                                    │
│ [Stop Run]                          │
└────────────────────────────────────┘
```

---

# 17. Overall System Architecture

```txt
┌──────────────────────────────────────────────────────────────────────────────┐
│                              Browser / UI                                    │
│                                                                              │
│  Vite + React                                                                │
│  Chat workspace, setup pages, settings, run history                          │
└─────────────────────────────────┬────────────────────────────────────────────┘
                                  │
                                  ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                         Cloudflare Worker API                                │
│                                                                              │
│  Hono                                                                        │
│  Better Auth                                                                 │
│  API key auth                                                                │
│  tenant resolver                                                             │
│  public API                                                                  │
│  GitHub onboarding                                                           │
│  run creation                                                                │
│  chat/session APIs                                                           │
└───────────────┬───────────────────────┬───────────────────────┬──────────────┘
                │                       │                       │
                ▼                       ▼                       ▼
┌────────────────────────┐  ┌────────────────────────┐  ┌──────────────────────┐
│ PostgreSQL             │  │ Cloudflare D1 / SQLite │  │ Object Storage / R2   │
│                        │  │                        │  │                      │
│ tenants                │  │ chat sessions          │  │ logs                 │
│ users                  │  │ messages               │  │ diffs                │
│ api keys               │  │ session access         │  │ patches              │
│ repos                  │  │ event cursors          │  │ artifacts            │
│ runs                   │  │ summaries              │  │ reports              │
│ secrets metadata       │  │                        │  │                      │
│ environments           │  │                        │  │                      │
│ audit logs             │  │                        │  │                      │
└────────────────────────┘  └────────────────────────┘  └──────────────────────┘
                │
                ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                         Agent Controller                                     │
│                                                                              │
│  Python or Node                                                              │
│  provider adapters                                                           │
│  sandbox lifecycle                                                           │
│  environment setup                                                           │
│  cleanup sweeper                                                             │
│  event bridge                                                                │
└─────────────────────────────────┬────────────────────────────────────────────┘
                                  │
                                  ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                         Sandbox Providers                                    │
│                                                                              │
│  Docker            Modal            Daytona            Kubernetes             │
│    │                 │                 │                  │                   │
│    └─────────────────┴─────────────────┴──────────────────┘                   │
│                                  │                                           │
│                                  ▼                                           │
│                         Agent Runtime                                        │
│                                                                              │
│  repo checkout                                                               │
│  command tools                                                               │
│  file tools                                                                  │
│  model calls                                                                 │
│  git operations                                                              │
│  event streaming                                                             │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

# 18. Auth + GitHub Installation Architecture

```txt
┌────────────────────────────┐
│ User clicks GitHub login   │
└─────────────┬──────────────┘
              ▼
┌────────────────────────────┐
│ Better Auth GitHub OAuth   │
│ identifies the human user  │
└─────────────┬──────────────┘
              ▼
┌────────────────────────────┐
│ App session established    │
│ user_id, tenant_id         │
└─────────────┬──────────────┘
              ▼
┌────────────────────────────┐
│ Install GitHub App         │
│ org/user chooses repos     │
└─────────────┬──────────────┘
              ▼
┌────────────────────────────┐
│ Installation callback      │
│ installation_id stored     │
└─────────────┬──────────────┘
              ▼
┌────────────────────────────┐
│ Backend mints installation │
│ token and syncs repos      │
└─────────────┬──────────────┘
              ▼
┌────────────────────────────┐
│ Repos available to agents  │
└────────────────────────────┘
```

---

# 19. API Key Agent Spawn Architecture

```txt
┌──────────────────────────────────────────────────────┐
│ Customer Server                                      │
│                                                      │
│ Authorization: Bearer aw_live_xxx                    │
│ POST /v1/agent-runs                                  │
└──────────────────────────┬───────────────────────────┘
                           ▼
┌──────────────────────────────────────────────────────┐
│ Control Plane                                        │
│                                                      │
│ verify key hash                                      │
│ resolve tenant                                       │
│ check scopes                                         │
│ check repo restrictions                              │
│ check environment restrictions                       │
│ check budget                                         │
│ create run                                           │
└──────────────────────────┬───────────────────────────┘
                           ▼
┌──────────────────────────────────────────────────────┐
│ Runtime credentials                                  │
│                                                      │
│ run token                                            │
│ GitHub installation token                            │
│ provider API key or future model gateway token       │
│ environment secrets                                  │
└──────────────────────────┬───────────────────────────┘
                           ▼
┌──────────────────────────────────────────────────────┐
│ Sandbox Agent                                        │
│                                                      │
│ fetch run contract                                   │
│ clone repo                                           │
│ run tools                                            │
│ stream events                                        │
│ open draft PR                                        │
└──────────────────────────────────────────────────────┘
```

---

# 20. Secret Injection Flow

```txt
┌──────────────────────────────┐
│ Tenant stores secret         │
│ OPENAI_API_KEY               │
└───────────────┬──────────────┘
                ▼
┌──────────────────────────────┐
│ Secret vault                 │
│ encrypted value              │
└───────────────┬──────────────┘
                ▼
┌──────────────────────────────┐
│ Agent run starts             │
└───────────────┬──────────────┘
                ▼
┌──────────────────────────────┐
│ Secret resolver              │
│ checks tenant/repo/env/policy │
└───────────────┬──────────────┘
                ▼
┌──────────────────────────────┐
│ Runtime injection            │
│ env var or mounted file       │
└───────────────┬──────────────┘
                ▼
┌──────────────────────────────┐
│ Sandbox agent                │
│ uses secret during run        │
└───────────────┬──────────────┘
                ▼
┌──────────────────────────────┐
│ Cleanup                      │
│ destroy sandbox              │
│ revoke short-lived tokens     │
│ redact logs                   │
└──────────────────────────────┘
```

---

# 21. Future Model Gateway Flow

```txt
┌──────────────────────────────┐
│ Tenant provider key          │
│ stored in your vault         │
└───────────────┬──────────────┘
                ▼
┌──────────────────────────────┐
│ Agent run starts             │
└───────────────┬──────────────┘
                ▼
┌──────────────────────────────┐
│ Control plane creates        │
│ run-scoped model token       │
└───────────────┬──────────────┘
                ▼
┌──────────────────────────────┐
│ Agent sandbox receives       │
│ OPENAI_BASE_URL=your gateway │
│ OPENAI_API_KEY=run token     │
└───────────────┬──────────────┘
                ▼
┌──────────────────────────────┐
│ Your model gateway           │
│ resolves tenant route        │
│ fetches raw provider key      │
│ calls provider                │
│ records usage                 │
└───────────────┬──────────────┘
                ▼
┌──────────────────────────────┐
│ Provider API                 │
│ OpenAI / Anthropic / etc.    │
└──────────────────────────────┘
```

---

# 22. Environment Setup Flow

```txt
┌──────────────────────────────┐
│ Repo connected               │
└───────────────┬──────────────┘
                ▼
┌──────────────────────────────┐
│ Environment Detective        │
│ reads README, package files, │
│ workflows, Docker files      │
└───────────────┬──────────────┘
                ▼
┌──────────────────────────────┐
│ Proposed profile             │
│ install/test/build/services  │
└───────────────┬──────────────┘
                ▼
┌──────────────────────────────┐
│ Environment Builder          │
│ runs setup in clean sandbox  │
└───────────────┬──────────────┘
                ▼
        ┌───────┴────────┐
        ▼                ▼
┌──────────────┐   ┌────────────────┐
│ Setup passes │   │ Setup fails     │
└──────┬───────┘   └───────┬────────┘
       │                   ▼
       │          ┌────────────────┐
       │          │ Repair attempt │
       │          │ missing secret │
       │          │ missing service│
       │          └───────┬────────┘
       │                  │
       └──────────┬───────┘
                  ▼
┌──────────────────────────────┐
│ Environment Verifier         │
│ test/lint/build/smoke        │
└───────────────┬──────────────┘
                ▼
┌──────────────────────────────┐
│ Save environment profile     │
│ future runs reuse it         │
└──────────────────────────────┘
```

---

# 23. Demo Page Navigation

```txt
┌────────────────────┐
│ Agent Platform     │
├────────────────────┤
│ Chat               │
│ Start              │
│ Runs               │
│ Repos              │
│ Environments       │
│ Secrets            │
│ API Keys           │
│ Models             │
│ Evals              │
│ Audit Logs         │
│ Settings           │
└────────────────────┘
```

Minimal demo nav:

```txt
┌────────────────────┐
│ Agent Platform     │
├────────────────────┤
│ Chat               │
│ Runs               │
│ Settings           │
└────────────────────┘
```

---

# 24. Page Priority for Demo

```txt
┌──────┬──────────────────────────────┬──────────┬────────────────────────────┐
│ Rank │ Page                         │ Priority │ Why                        │
├──────┼──────────────────────────────┼──────────┼────────────────────────────┤
│ 1    │ Chat Workspace               │ High     │ Main product surface       │
│ 2    │ GitHub Setup                 │ High     │ Proves repo connection     │
│ 3    │ Start Page                   │ High     │ Simple entry point         │
│ 4    │ Diff / PR Review             │ High     │ Builds trust               │
│ 5    │ Agent Rules / Environment    │ High     │ Shows control              │
│ 6    │ Secrets                      │ Medium   │ Shows runtime readiness    │
│ 7    │ API Keys                     │ Medium   │ Shows API-first platform   │
│ 8    │ Run History                  │ Medium   │ Shows auditability         │
│ 9    │ Model Settings               │ Low      │ Can be placeholder         │
│ 10   │ Usage / Billing              │ Low      │ Later-stage proof          │
└──────┴──────────────────────────────┴──────────┴────────────────────────────┘
```

---

# 25. The Demo Story in One Screen

```txt
┌──────────────────────────────────────────────────────────────┐
│ The story                                                     │
├──────────────────────────────────────────────────────────────┤
│                                                              │
│  1. Sign in with GitHub                                      │
│        ↓                                                     │
│  2. Install GitHub App                                       │
│        ↓                                                     │
│  3. Pick repo and environment                                │
│        ↓                                                     │
│  4. Store required secrets                                   │
│        ↓                                                     │
│  5. Start coding-agent task                                  │
│        ↓                                                     │
│  6. Watch tools, terminal, diffs, evals                      │
│        ↓                                                     │
│  7. Approve draft PR                                         │
│        ↓                                                     │
│  8. Review run history and audit trail                       │
│                                                              │
└──────────────────────────────────────────────────────────────┘
```

## Prompt:
6/3/2026, 3:16:18 AM

Environment Setup Flow even further?

## Response:
6/3/2026, 3:16:19 AM

Absolutely. The **Environment Setup Flow** deserves to be its own mini-product because reliable background agents depend on it.

The goal is:

```txt
Turn an unknown repo into a verified, repeatable agent workspace.
```

Meaning:

```txt
Repo
  + base image
  + install commands
  + services
  + secrets
  + tests/build/lint
  + validation
  = reusable environment profile
```

---

# 1. Environment Setup: Full Flow

```txt
┌──────────────────────────────────────────────┐
│ User selects repo                            │
│ autoworkz/background-agent-ui                │
└──────────────────────┬───────────────────────┘
                       │
                       ▼
┌──────────────────────────────────────────────┐
│ Check for existing environment profile       │
│                                              │
│ Does repo already have a verified profile?   │
└──────────────────────┬───────────────────────┘
                       │
          ┌────────────┴────────────┐
          ▼                         ▼
┌──────────────────────┐   ┌────────────────────────────┐
│ Profile exists       │   │ No profile exists           │
│ Use latest verified  │   │ Start setup discovery       │
└──────────┬───────────┘   └──────────────┬─────────────┘
           │                              │
           ▼                              ▼
┌──────────────────────┐   ┌────────────────────────────┐
│ Run validation check │   │ Environment Detective       │
│ against latest commit│   │ inspects repo               │
└──────────┬───────────┘   └──────────────┬─────────────┘
           │                              │
           ▼                              ▼
┌──────────────────────┐   ┌────────────────────────────┐
│ Ready for agent run  │   │ Proposed setup plan         │
└──────────────────────┘   └──────────────┬─────────────┘
                                          │
                                          ▼
                           ┌────────────────────────────┐
                           │ User approves or edits     │
                           │ proposed setup             │
                           └──────────────┬─────────────┘
                                          │
                                          ▼
                           ┌────────────────────────────┐
                           │ Clean sandbox validation   │
                           └──────────────┬─────────────┘
                                          │
                            ┌─────────────┴─────────────┐
                            ▼                           ▼
                  ┌──────────────────┐       ┌─────────────────────┐
                  │ Validation passes│       │ Validation fails    │
                  └────────┬─────────┘       └──────────┬──────────┘
                           │                            │
                           ▼                            ▼
                  ┌──────────────────┐       ┌─────────────────────┐
                  │ Save environment │       │ Diagnose issue      │
                  │ profile          │       └──────────┬──────────┘
                  └────────┬─────────┘                  │
                           │                            ▼
                           ▼                 ┌─────────────────────┐
                  ┌──────────────────┐       │ Repair proposal     │
                  │ Ready for agents │       │ secret/service/cmd  │
                  └──────────────────┘       └──────────┬──────────┘
                                                        │
                                                        ▼
                                             ┌─────────────────────┐
                                             │ User approves fix   │
                                             └──────────┬──────────┘
                                                        │
                                                        └─────── back to
                                                                validation
```

---

# 2. Environment Setup Page

Route:

```txt
/repos/:repoId/environment
```

or inside:

```txt
/repos/:repoId/settings?tab=environment
```

```txt
┌──────────────────────────────────────────────────────────────────────────────┐
│ Environment Setup: autoworkz/background-agent-ui                             │
├──────────────────────────────────────────────────────────────────────────────┤
│ Status: Needs verification     Last checked: never                           │
│ Base branch: main             Latest commit: a81c3d                          │
├──────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│ Setup Progress                                                               │
│                                                                              │
│  1. Repo inspection             complete                                      │
│  2. Setup plan                  needs review                                  │
│  3. Clean sandbox validation    not started                                   │
│  4. Environment profile         not saved                                     │
│                                                                              │
├──────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│ Detected Stack                                                               │
│ ┌──────────────────────────────────────────────────────────────────────────┐ │
│ │ Runtime          Node 22                                                  │ │
│ │ Package manager  pnpm                                                     │ │
│ │ Framework        Vite + React                                             │ │
│ │ Backend          Hono / Cloudflare Workers                                │ │
│ │ Database         Postgres + D1                                            │ │
│ │ Test runner      Vitest                                                   │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                              │
│ Proposed Commands                                                            │
│ ┌──────────────────────────────┬───────────────────────────────────────────┐ │
│ │ Install                      │ Validation                                │ │
│ │ corepack enable              │ pnpm test                                 │ │
│ │ pnpm install                 │ pnpm lint                                 │ │
│ │                              │ pnpm build                                │ │
│ └──────────────────────────────┴───────────────────────────────────────────┘ │
│                                                                              │
│ Required Services                                                            │
│ ┌──────────────────────────────────────────────────────────────────────────┐ │
│ │ postgres:16      required      configured                                │ │
│ │ redis:7          optional      not configured                             │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                              │
│ Required Secrets                                                             │
│ ┌──────────────────────────────────────────────────────────────────────────┐ │
│ │ DATABASE_URL       required      active                                   │ │
│ │ OPENAI_API_KEY     required      active                                   │ │
│ │ STRIPE_SECRET_KEY  optional      missing                                  │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                              │
│        [Edit Setup Plan] [Run Clean Validation] [Auto-Repair Issues]          │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

# 3. Environment Setup State Machine

```txt
unknown
  │
  ▼
inspecting_repo
  │
  ▼
plan_proposed
  │
  ├── user_edits_plan
  │       │
  │       ▼
  │   plan_ready
  │
  ▼
validating_in_sandbox
  │
  ├── validation_failed
  │       │
  │       ▼
  │   diagnosing_failure
  │       │
  │       ▼
  │   repair_proposed
  │       │
  │       ├── user_rejects_repair ───► failed_needs_manual_setup
  │       │
  │       └── user_approves_repair
  │               │
  │               ▼
  │          validating_in_sandbox
  │
  └── validation_passed
          │
          ▼
      profile_saved
          │
          ▼
      ready_for_agent_runs
```

With stale profile branch:

```txt
ready_for_agent_runs
  │
  ├── repo_changed_significantly
  │       │
  │       ▼
  │   needs_revalidation
  │
  ├── validation_fails_later
  │       │
  │       ▼
  │   degraded
  │
  └── user_changes_profile
          │
          ▼
      needs_revalidation
```

---

# 4. The Three Environment Agents

You should separate setup into three conceptual agents.

```txt
┌──────────────────────────────────────────────────────────────┐
│ Environment Detective                                        │
├──────────────────────────────────────────────────────────────┤
│ Reads repo files.                                            │
│ Infers stack, package manager, commands, services, secrets.   │
│ Does not modify anything.                                    │
└──────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────┐
│ Environment Builder                                          │
├──────────────────────────────────────────────────────────────┤
│ Runs setup in a clean sandbox.                               │
│ Tries install/test/build.                                    │
│ Diagnoses missing packages, services, and secrets.            │
│ Can propose generated config or mocks.                        │
└──────────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────┐
│ Environment Verifier                                         │
├──────────────────────────────────────────────────────────────┤
│ Independently validates the final setup.                     │
│ Decides whether profile is reliable enough for future runs.  │
│ Produces confidence score and verification report.            │
└──────────────────────────────────────────────────────────────┘
```

ASCII orchestration:

```txt
┌──────────────┐
│ Repo Checkout│
└──────┬───────┘
       │
       ▼
┌──────────────────────┐
│ Environment Detective│
└──────┬───────────────┘
       │ proposed plan
       ▼
┌──────────────────────┐
│ Environment Builder  │
└──────┬───────────────┘
       │ setup attempt
       ▼
┌──────────────────────┐
│ Environment Verifier │
└──────┬───────────────┘
       │ result
       ▼
┌──────────────────────┐
│ Environment Profile  │
└──────────────────────┘
```

---

# 5. Repo Inspection Detail

The detective should inspect:

```txt
┌──────────────────────────────────────────────────────────────┐
│ Repo Inspection Inputs                                       │
├──────────────────────────────────────────────────────────────┤
│ README.md                                                    │
│ AGENTS.md                                                    │
│ package.json                                                 │
│ pnpm-lock.yaml / yarn.lock / package-lock.json               │
│ pyproject.toml / requirements.txt / uv.lock                  │
│ Dockerfile                                                   │
│ docker-compose.yml                                           │
│ Makefile                                                     │
│ turbo.json / nx.json                                         │
│ vitest.config.ts / jest.config.ts / playwright.config.ts     │
│ wrangler.toml                                                │
│ drizzle.config.ts                                            │
│ .github/workflows/*                                          │
│ .env.example                                                 │
│ scripts/*                                                    │
│ docs/*                                                       │
└──────────────────────────────────────────────────────────────┘
```

Detection output:

```txt
┌──────────────────────────────────────────────────────────────┐
│ Detection Result                                             │
├──────────────────────────────────────────────────────────────┤
│ Runtime:        Node 22                                      │
│ Package mgr:    pnpm                                         │
│ Frontend:       Vite + React                                 │
│ API:            Hono / Cloudflare Workers                    │
│ Auth:           Better Auth                                  │
│ DB:             Postgres + D1                                │
│ ORM:            Drizzle                                      │
│ Tests:          Vitest                                       │
│ Deploy target:  Cloudflare                                   │
│ Services:       Postgres, optional Redis                     │
│ Secrets:        DATABASE_URL, BETTER_AUTH_SECRET, GH keys    │
│ Commands:       pnpm install, pnpm test, pnpm build          │
└──────────────────────────────────────────────────────────────┘
```

---

# 6. Proposed Setup Plan

```txt
┌──────────────────────────────────────────────────────────────────────────────┐
│ Proposed Environment Setup Plan                                              │
├──────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│ Base image                                                                   │
│   node:22-bookworm                                                            │
│                                                                              │
│ System packages                                                              │
│   git curl bash jq ripgrep ca-certificates                                    │
│                                                                              │
│ Install commands                                                             │
│   corepack enable                                                             │
│   pnpm install                                                               │
│                                                                              │
│ Setup commands                                                               │
│   cp .env.example .env.agent.local                                           │
│                                                                              │
│ Validation commands                                                          │
│   pnpm test                                                                  │
│   pnpm lint                                                                  │
│   pnpm build                                                                 │
│                                                                              │
│ Services                                                                     │
│   postgres:16                                                                │
│                                                                              │
│ Secrets                                                                      │
│   DATABASE_URL         required                                              │
│   BETTER_AUTH_SECRET   required                                              │
│   GITHUB_APP_ID        required for GitHub flows                              │
│   GITHUB_PRIVATE_KEY   required for GitHub flows                              │
│                                                                              │
│ Generated files                                                              │
│   .env.agent.local      sandbox-only, not committed                           │
│                                                                              │
│ Network                                                                       │
│   allow npm registry                                                          │
│   allow GitHub                                                                │
│   allow model provider                                                        │
│                                                                              │
│                    [Approve Plan] [Edit Plan] [Reject]                       │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

# 7. Clean Sandbox Validation

```txt
┌──────────────────────────────────────────────┐
│ Clean Sandbox Validation                     │
├──────────────────────────────────────────────┤
│ 1. Create sandbox                            │
│ 2. Clone repo                                │
│ 3. Checkout commit a81c3d                    │
│ 4. Apply environment profile                 │
│ 5. Inject allowed secrets                    │
│ 6. Start services                            │
│ 7. Run install commands                      │
│ 8. Run validation commands                   │
│ 9. Collect logs/artifacts                    │
│ 10. Destroy sandbox or snapshot              │
└──────────────────────────────────────────────┘
```

Expanded:

```txt
┌──────────────────────────────────────────────────────────────────────────────┐
│ Validation Run: envcheck_1042                                                │
├──────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│ Sandbox                                                                      │
│   Provider: Docker                                                           │
│   Image: node:22-bookworm                                                     │
│   Commit: a81c3d                                                             │
│                                                                              │
│ Steps                                                                        │
│   ✓ sandbox created                                                          │
│   ✓ repo cloned                                                              │
│   ✓ secrets injected                                                         │
│   ✓ postgres started                                                         │
│   ✓ corepack enable                                                          │
│   ✓ pnpm install                                                             │
│   ✕ pnpm test                                                                │
│                                                                              │
│ Failure                                                                      │
│   DATABASE_URL is present, but database schema is missing.                    │
│                                                                              │
│ Suggested Repair                                                             │
│   Run `pnpm db:migrate` before tests.                                         │
│                                                                              │
│                  [Approve repair] [Edit command] [Stop]                      │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

# 8. Failure Diagnosis Tree

```txt
validation_failed
  │
  ├── install_failed
  │     ├── missing_package_manager
  │     ├── lockfile_mismatch
  │     ├── node_version_mismatch
  │     ├── system_dependency_missing
  │     └── private_registry_auth_missing
  │
  ├── test_failed
  │     ├── real_test_failure
  │     ├── missing_service
  │     ├── missing_secret
  │     ├── missing_database_schema
  │     ├── timezone/env mismatch
  │     └── flaky_test
  │
  ├── build_failed
  │     ├── missing_env_var
  │     ├── type_error
  │     ├── generated_file_missing
  │     └── dependency_issue
  │
  ├── service_failed
  │     ├── port_conflict
  │     ├── image_pull_failed
  │     ├── healthcheck_failed
  │     └── init_script_failed
  │
  └── permission_failed
        ├── network_blocked
        ├── secret_not_allowed
        ├── command_requires_approval
        └── path_blocked
```

---

# 9. Environment Issue Cards

## Missing secret

```txt
┌──────────────────────────────────────────────────────────────┐
│ Missing Secret                                               │
├──────────────────────────────────────────────────────────────┤
│ The validation command needs:                                │
│                                                              │
│ DATABASE_URL                                                 │
│                                                              │
│ Found references in:                                         │
│  .env.example                                                │
│  drizzle.config.ts                                           │
│  src/db/client.ts                                            │
│                                                              │
│ Options                                                      │
│  [Add secret]                                                │
│  [Use generated local Postgres URL]                           │
│  [Skip DB tests]                                             │
└──────────────────────────────────────────────────────────────┘
```

## Missing service

```txt
┌──────────────────────────────────────────────────────────────┐
│ Missing Service                                              │
├──────────────────────────────────────────────────────────────┤
│ Tests tried to connect to Postgres.                          │
│                                                              │
│ Suggested service:                                           │
│  postgres:16                                                 │
│                                                              │
│ Suggested env:                                               │
│  DATABASE_URL=postgres://agent:agent@postgres:5432/app_test   │
│                                                              │
│ Options                                                      │
│  [Add Postgres service]                                      │
│  [Use existing DATABASE_URL secret]                           │
│  [Skip database tests]                                       │
└──────────────────────────────────────────────────────────────┘
```

## Missing command

```txt
┌──────────────────────────────────────────────────────────────┐
│ Missing Setup Command                                        │
├──────────────────────────────────────────────────────────────┤
│ Tests failed because database tables do not exist.            │
│                                                              │
│ Suggested setup command:                                     │
│  pnpm db:migrate                                             │
│                                                              │
│ Evidence:                                                    │
│  relation "users" does not exist                             │
│                                                              │
│ Options                                                      │
│  [Add setup command] [Edit command] [Ignore]                  │
└──────────────────────────────────────────────────────────────┘
```

## Private registry auth

```txt
┌──────────────────────────────────────────────────────────────┐
│ Private Registry Authentication Needed                       │
├──────────────────────────────────────────────────────────────┤
│ pnpm install failed while fetching a private package.         │
│                                                              │
│ Registry: npm.pkg.github.com                                 │
│ Package: @autoworkz/internal-sdk                             │
│                                                              │
│ Required secret:                                             │
│  NPM_TOKEN                                                   │
│                                                              │
│ Options                                                      │
│  [Add NPM_TOKEN] [Use mock package] [Stop setup]              │
└──────────────────────────────────────────────────────────────┘
```

---

# 10. Auto-Repair Loop

```txt
┌────────────────────┐
│ Validation fails   │
└─────────┬──────────┘
          ▼
┌────────────────────┐
│ Classify failure   │
└─────────┬──────────┘
          ▼
┌────────────────────┐
│ Propose repair     │
└─────────┬──────────┘
          ▼
┌────────────────────┐
│ User/policy check  │
└─────────┬──────────┘
          │
   ┌──────┴─────────┐
   ▼                ▼
┌─────────┐    ┌─────────────┐
│ Reject  │    │ Approve     │
└────┬────┘    └──────┬──────┘
     │                ▼
     │       ┌────────────────┐
     │       │ Apply repair   │
     │       └──────┬─────────┘
     │              ▼
     │       ┌────────────────┐
     │       │ Re-run check   │
     │       └──────┬─────────┘
     │              ▼
     │       ┌────────────────┐
     │       │ Pass or fail   │
     │       └────────────────┘
     ▼
┌──────────────┐
│ Manual setup │
└──────────────┘
```

Hard limits:

```txt
┌────────────────────────────────────┐
│ Auto-repair limits                 │
├────────────────────────────────────┤
│ Max repair attempts: 3             │
│ Max runtime: 20 minutes            │
│ Max spend: $2                      │
│ Max generated files: 3             │
│ Requires approval for dependencies │
│ Requires approval for secrets      │
└────────────────────────────────────┘
```

---

# 11. Environment Profile Object

```txt
┌──────────────────────────────────────────────────────────────┐
│ EnvironmentProfile                                           │
├──────────────────────────────────────────────────────────────┤
│ id                                                           │
│ tenant_id                                                    │
│ repo_id                                                      │
│ name                                                         │
│ base_branch                                                  │
│ base_image                                                   │
│ snapshot_id                                                  │
│ package_manager                                              │
│ install_commands                                             │
│ setup_commands                                               │
│ test_commands                                                │
│ lint_commands                                                │
│ build_commands                                               │
│ start_commands                                               │
│ smoke_commands                                               │
│ services                                                     │
│ required_secrets                                             │
│ generated_files                                              │
│ network_policy                                               │
│ validation_status                                            │
│ confidence_score                                             │
│ last_verified_commit                                         │
│ last_verified_at                                             │
│ created_by                                                   │
│ updated_by                                                   │
└──────────────────────────────────────────────────────────────┘
```

Detailed nested shape:

```txt
EnvironmentProfile
│
├── Runtime
│   ├── base_image
│   ├── node_version
│   ├── python_version
│   └── system_packages
│
├── Commands
│   ├── install
│   ├── setup
│   ├── test
│   ├── lint
│   ├── build
│   ├── start
│   └── smoke
│
├── Services
│   ├── postgres
│   ├── redis
│   └── minio
│
├── Secrets
│   ├── DATABASE_URL
│   ├── OPENAI_API_KEY
│   └── BETTER_AUTH_SECRET
│
├── Files
│   ├── .env.agent.local
│   └── scripts/agent-setup.sh
│
├── Policy
│   ├── allow_network
│   ├── allowed_domains
│   ├── approval_required_for
│   └── blocked_commands
│
└── Validation
    ├── status
    ├── last_verified_commit
    ├── passing_commands
    ├── failing_commands
    └── confidence_score
```

---

# 12. Environment Profile Versioning

```txt
Environment Profile: staging
│
├── v1
│   ├── base image: node:20
│   ├── install: npm install
│   ├── status: failing
│   └── reason: lockfile mismatch
│
├── v2
│   ├── base image: node:22
│   ├── install: pnpm install
│   ├── status: passing
│   └── verified: commit a81c3d
│
└── v3
    ├── added postgres service
    ├── added pnpm db:migrate
    ├── status: passing
    └── current
```

UI:

```txt
┌──────────────────────────────────────────────────────────────┐
│ Environment Profile Versions                                 │
├──────────────────────────────────────────────────────────────┤
│ v3   current   passing   added postgres + migrate   2h ago   │
│ v2             passing   node22 + pnpm              yesterday│
│ v1             failing   npm install                3 days ago│
│                                                              │
│ [Compare versions] [Rollback to selected]                    │
└──────────────────────────────────────────────────────────────┘
```

---

# 13. Environment Setup in Chat

The chat page should show setup as a first-class agent task.

```txt
┌──────────────────────────────────────────────────────────────────────────────┐
│ Agent Thread                                                                 │
├──────────────────────────────────────────────────────────────────────────────┤
│ User                                                                         │
│ Set up this repo so agents can run tests.                                    │
│                                                                              │
│ Agent                                                                        │
│ I will inspect the repo, propose a setup plan, validate it in a clean         │
│ sandbox, and save a reusable environment profile if it passes.                │
│                                                                              │
│ ┌──────────────────────────────────────────────────────────────────────────┐ │
│ │ Environment Detective                                                    │ │
│ │ ✓ Found Node 22, pnpm, Vite, Hono, Better Auth, Drizzle                  │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                              │
│ ┌──────────────────────────────────────────────────────────────────────────┐ │
│ │ Proposed Setup Plan                                                      │ │
│ │ Install: corepack enable && pnpm install                                 │ │
│ │ Test: pnpm test                                                          │ │
│ │ Services: postgres:16                                                    │ │
│ │ Secrets: DATABASE_URL, BETTER_AUTH_SECRET                                │ │
│ │ [Approve Plan] [Edit]                                                    │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                              │
│ ┌──────────────────────────────────────────────────────────────────────────┐ │
│ │ Validation Run                                                           │ │
│ │ ✓ sandbox created                                                        │ │
│ │ ✓ repo cloned                                                            │ │
│ │ ✓ pnpm install                                                           │ │
│ │ ✕ pnpm test                                                              │ │
│ │ Issue: database schema missing                                           │ │
│ │ Suggested fix: pnpm db:migrate                                           │ │
│ │ [Approve Repair] [Reject]                                                │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

# 14. Environment Setup Timeline

```txt
┌──────────────────────────────────────────────────────────────┐
│ Environment Setup Timeline                                   │
├──────────────────────────────────────────────────────────────┤
│ 10:01  started environment setup                             │
│ 10:01  cloned repo                                           │
│ 10:02  detected pnpm workspace                               │
│ 10:02  detected Vite + Hono + Better Auth                    │
│ 10:03  proposed setup plan                                   │
│ 10:04  user approved plan                                    │
│ 10:04  created clean sandbox                                 │
│ 10:05  installed dependencies                                │
│ 10:08  tests failed: database schema missing                 │
│ 10:09  proposed repair: pnpm db:migrate                      │
│ 10:10  user approved repair                                  │
│ 10:12  tests passed                                          │
│ 10:13  saved environment profile v3                          │
└──────────────────────────────────────────────────────────────┘
```

---

# 15. Confidence Scoring

The verifier should produce a confidence score.

```txt
┌──────────────────────────────────────────────────────────────┐
│ Environment Confidence                                       │
├──────────────────────────────────────────────────────────────┤
│ Score: 82 / 100                                              │
│                                                              │
│ Positive signals                                             │
│  ✓ install command passed                                    │
│  ✓ tests passed                                              │
│  ✓ lint passed                                               │
│  ✓ build passed                                              │
│  ✓ required services started                                 │
│                                                              │
│ Negative signals                                             │
│  ⚠ STRIPE_SECRET_KEY missing, Stripe tests skipped           │
│  ⚠ no smoke test configured                                  │
│  ⚠ setup uses generated .env.agent.local                     │
│                                                              │
│ Recommendation                                               │
│  Safe for draft PR agents. Not verified for production flows. │
└──────────────────────────────────────────────────────────────┘
```

Score bands:

```txt
0-39    unusable
40-59   partial setup
60-74   usable for read-only / analysis
75-89   usable for draft PR agents
90-100  high confidence
```

---

# 16. Environment Profile Status Badges

```txt
┌──────────────────────┐
│ unknown              │ no setup attempted
├──────────────────────┤
│ detecting            │ repo inspection in progress
├──────────────────────┤
│ needs review         │ setup plan proposed
├──────────────────────┤
│ validating           │ clean sandbox check running
├──────────────────────┤
│ failing              │ validation failed
├──────────────────────┤
│ degraded             │ previously passed, now failing
├──────────────────────┤
│ passing              │ verified for current commit
├──────────────────────┤
│ stale                │ repo changed since verification
└──────────────────────┘
```

---

# 17. What Makes a Profile Stale?

```txt
┌──────────────────────────────────────────────────────────────┐
│ Staleness Triggers                                           │
├──────────────────────────────────────────────────────────────┤
│ package.json changed                                         │
│ lockfile changed                                             │
│ Dockerfile changed                                           │
│ docker-compose.yml changed                                   │
│ wrangler.toml changed                                        │
│ drizzle config changed                                       │
│ .env.example changed                                         │
│ test config changed                                          │
│ GitHub workflow changed                                      │
│ base image updated                                           │
│ required secret rotated                                      │
│ validation failed on later run                               │
└──────────────────────────────────────────────────────────────┘
```

Stale UI:

```txt
┌──────────────────────────────────────────────────────────────┐
│ Environment profile is stale                                 │
├──────────────────────────────────────────────────────────────┤
│ This profile was last verified on commit a81c3d.              │
│                                                              │
│ Since then, these files changed:                             │
│  package.json                                                │
│  pnpm-lock.yaml                                              │
│  wrangler.toml                                               │
│                                                              │
│ Recommended action: re-run environment validation.            │
│                                                              │
│ [Revalidate now] [Use anyway for this run]                    │
└──────────────────────────────────────────────────────────────┘
```

---

# 18. Manual Override Flow

Some users will know better than the agent.

```txt
┌──────────────────────────────────────────────┐
│ Agent proposes setup                         │
└──────────────────┬───────────────────────────┘
                   ▼
┌──────────────────────────────────────────────┐
│ User edits commands                          │
│ install: pnpm install --frozen-lockfile      │
│ test: pnpm test:unit                         │
│ build: pnpm build                            │
└──────────────────┬───────────────────────────┘
                   ▼
┌──────────────────────────────────────────────┐
│ Save as manual draft                         │
└──────────────────┬───────────────────────────┘
                   ▼
┌──────────────────────────────────────────────┐
│ Validate in clean sandbox                    │
└──────────────────┬───────────────────────────┘
                   ▼
┌──────────────────────────────────────────────┐
│ If passing, mark profile as user-authored    │
└──────────────────────────────────────────────┘
```

UI:

```txt
┌──────────────────────────────────────────────────────────────┐
│ Edit Setup Plan                                              │
├──────────────────────────────────────────────────────────────┤
│ Base image                                                   │
│ node:22-bookworm                                             │
│                                                              │
│ Install commands                                             │
│ ┌──────────────────────────────────────────────────────────┐ │
│ │ corepack enable                                          │ │
│ │ pnpm install --frozen-lockfile                           │ │
│ └──────────────────────────────────────────────────────────┘ │
│                                                              │
│ Test commands                                                │
│ ┌──────────────────────────────────────────────────────────┐ │
│ │ pnpm test:unit                                           │ │
│ └──────────────────────────────────────────────────────────┘ │
│                                                              │
│ [Save draft] [Validate] [Cancel]                             │
└──────────────────────────────────────────────────────────────┘
```

---

# 19. Environment Setup Data Flow

```txt
┌────────────┐
│ Repo files │
└─────┬──────┘
      ▼
┌────────────────────┐
│ Detection engine   │
└─────┬──────────────┘
      ▼
┌────────────────────┐
│ Proposed profile   │
└─────┬──────────────┘
      ▼
┌────────────────────┐
│ Profile draft DB   │
└─────┬──────────────┘
      ▼
┌────────────────────┐
│ Validation sandbox │
└─────┬──────────────┘
      ▼
┌────────────────────┐
│ Validation logs    │
└─────┬──────────────┘
      ▼
┌────────────────────┐
│ Issues + repairs   │
└─────┬──────────────┘
      ▼
┌────────────────────┐
│ Profile version    │
└─────┬──────────────┘
      ▼
┌────────────────────┐
│ Future agent runs  │
└────────────────────┘
```

---

# 20. Database Tables for Environment Setup

```txt
repo_environment_profiles
  id
  tenant_id
  repo_id
  name
  status
  confidence_score
  current_version_id
  last_verified_commit
  last_verified_at
  created_at
  updated_at

repo_environment_profile_versions
  id
  profile_id
  version
  base_image
  package_manager
  commands_json
  services_json
  required_secrets_json
  generated_files_json
  network_policy_json
  validation_json
  created_by
  created_at

environment_setup_runs
  id
  tenant_id
  repo_id
  profile_id
  status
  sandbox_provider
  sandbox_id
  started_at
  completed_at
  logs_artifact_id
  created_by

environment_setup_events
  id
  tenant_id
  setup_run_id
  sequence
  event_type
  payload_json
  created_at

environment_issues
  id
  tenant_id
  setup_run_id
  issue_type
  severity
  payload_json
  status
  created_at
  resolved_at

environment_repairs
  id
  tenant_id
  issue_id
  proposed_change_json
  status
  approved_by
  applied_at
  created_at
```

---

# 21. Environment Setup Events

```txt
environment.setup.started
environment.repo.cloned
environment.repo.inspected
environment.stack.detected
environment.plan.proposed
environment.plan.approved
environment.sandbox.created
environment.command.started
environment.command.output
environment.command.completed
environment.service.started
environment.secret.missing
environment.issue.detected
environment.repair.proposed
environment.repair.approved
environment.repair.applied
environment.validation.passed
environment.validation.failed
environment.profile.saved
environment.setup.completed
```

---

# 22. Runtime Use of Environment Profile

Once saved, normal agent runs use it.

```txt
┌──────────────────────────────┐
│ User starts coding task      │
└───────────────┬──────────────┘
                ▼
┌──────────────────────────────┐
│ Load environment profile     │
│ status: passing              │
└───────────────┬──────────────┘
                ▼
┌──────────────────────────────┐
│ Start sandbox from profile   │
│ base image / snapshot        │
└───────────────┬──────────────┘
                ▼
┌──────────────────────────────┐
│ Inject allowed secrets       │
└───────────────┬──────────────┘
                ▼
┌──────────────────────────────┐
│ Run setup commands or restore│
│ cached/snapshotted state     │
└───────────────┬──────────────┘
                ▼
┌──────────────────────────────┐
│ Quick health check           │
└───────────────┬──────────────┘
                ▼
┌──────────────────────────────┐
│ Begin coding-agent task      │
└──────────────────────────────┘
```

If profile is stale:

```txt
┌──────────────────────────────┐
│ Profile stale                │
└───────────────┬──────────────┘
                ▼
       ┌────────┴────────┐
       ▼                 ▼
┌──────────────┐  ┌────────────────┐
│ Revalidate   │  │ Use anyway      │
│ before run   │  │ with warning    │
└──────────────┘  └────────────────┘
```

---

# 23. Environment Setup Demo Flow

```txt
┌──────────────────────────────────────────────────────────────┐
│ Demo: Set up repo for agents                                 │
├──────────────────────────────────────────────────────────────┤
│ 1. User selects repo with no environment profile              │
│ 2. UI says "No verified setup found"                          │
│ 3. User clicks "Auto-detect setup"                            │
│ 4. Detective identifies stack                                 │
│ 5. Setup plan appears                                         │
│ 6. User approves plan                                         │
│ 7. Clean sandbox starts                                       │
│ 8. Install passes, tests fail                                 │
│ 9. Agent diagnoses missing DB migration                       │
│ 10. User approves repair                                      │
│ 11. Tests pass                                                │
│ 12. Profile saved                                             │
│ 13. User starts normal coding agent task                      │
└──────────────────────────────────────────────────────────────┘
```

The important demo message:

```txt
Before:
  Agents fail because they do not know how to run the repo.

After:
  The platform learns and verifies the repo environment once,
  then every future agent run starts from that known-good setup.
```

---

# 24. “What If I Don’t Add This?”

```txt
┌──────────────────────────────────────────────────────────────┐
│ If environment setup is weak                                 │
├──────────────────────────────────────────────────────────────┤
│ Agents cannot run tests reliably.                            │
│ Agents make unverified changes.                              │
│ Users lose trust.                                            │
│ Every run wastes tokens rediscovering setup.                  │
│ Missing secrets become confusing failures.                    │
│ Multi-tenant support becomes harder.                          │
│ CI repair demos become fragile.                               │
│ PR review becomes "trust me" instead of evidence-based.       │
└──────────────────────────────────────────────────────────────┘
```

---

# 25. Minimal v1 Environment Setup

Build this first:

```txt
┌──────────────────────────────────────────────┐
│ Minimal v1                                   │
├──────────────────────────────────────────────┤
│ Manual environment profile editor            │
│ Base image field                             │
│ Install command field                        │
│ Test command field                           │
│ Required secrets list                        │
│ Run validation button                        │
│ Validation logs                              │
│ Passing/failing status                       │
│ Save profile                                 │
└──────────────────────────────────────────────┘
```

Then add:

```txt
┌──────────────────────────────────────────────┐
│ v2                                           │
├──────────────────────────────────────────────┤
│ Auto-detect setup                            │
│ Missing secret detection                     │
│ Missing service detection                    │
│ Repair proposal cards                        │
│ Profile versioning                           │
└──────────────────────────────────────────────┘
```

Then:

```txt
┌──────────────────────────────────────────────┐
│ v3                                           │
├──────────────────────────────────────────────┤
│ Snapshots                                    │
│ Staleness detection                          │
│ Environment confidence score                 │
│ Multi-agent setup flow                       │
│ Auto-repair loops                            │
└──────────────────────────────────────────────┘
```

## Prompt:
6/3/2026, 3:20:09 AM

Dig even further into it.

@oh-my-pi/pi-coding-agent

https://github.com/can1357/oh-my-pi/tree/main/packages/coding-agent/examples/sdk

The SDK is what I'll use.

## Response:
6/3/2026, 3:20:13 AM

> **Browsing GitHub for current information**
>
> [i-PI: A Python interface for ab initio path integral molecular dynamics simulations](https://arxiv.org/abs/1402.1045)
>
> **Searching for poor search results or open URL**
>
> [oh-my-pi/packages/coding-agent/examples/sdk at main · can1357/oh-my-pi · GitHub](https://github.com/can1357/oh-my-pi/tree/main/packages/coding-agent/examples/sdk)
>
> **Managing open files and system resources**
>
> [oh-my-pi/packages/coding-agent/examples/sdk at main · can1357/oh-my-pi · GitHub](https://github.com/can1357/oh-my-pi/tree/main/packages/coding-agent/examples/sdk)
> [raw.githubusercontent.com](https://raw.githubusercontent.com/can1357/oh-my-pi/main/packages/coding-agent/examples/sdk/01-minimal.ts)
>
> **Exploring how to use GitHub click files**
>
>
> Thought for 15s

I’ll look at the Pi coding-agent SDK example structure and then map it into your environment setup + sandbox architecture, focusing on how the SDK changes the design.

Yes - if you use `@oh-my-pi/pi-coding-agent` SDK, the environment setup flow gets **much more concrete**, because Pi already gives you a programmatic coding-agent session API instead of making you build the whole harness.

The SDK examples show that the package exposes `createAgentSession()`, model discovery, skills discovery, hooks discovery, custom tools, context files, slash commands, settings, sessions, built-in tools, hidden tools, and full-control mode. The example README also says the SDK supports custom model selection, custom prompts, skills, hooks, AGENTS.md context files, API key/OAuth config, session persistence, and full replacement of defaults. ([GitHub](https://github.com/can1357/oh-my-pi/tree/main/packages/coding-agent/examples/sdk))

That means your platform architecture should look like this:

```txt
Your Platform Control Plane
  owns tenants, repos, API keys, secrets, policies, environments, runs

Agent Controller
  starts sandbox and passes run contract

Sandbox Runtime
  runs your wrapper around @oh-my-pi/pi-coding-agent

Pi SDK
  performs coding-agent loop, tools, skills, hooks, sessions, prompts
```

The big shift is:

```txt
Before:
  You build the whole agent harness.

After:
  You build the platform wrapper around Pi.
```

---

# 1. Where Pi fits in your architecture

```txt
┌──────────────────────────────────────────────────────────────┐
│ Your Control Plane                                           │
│                                                              │
│ Better Auth                                                  │
│ tenants                                                      │
│ GitHub App installs                                          │
│ API keys                                                     │
│ secrets                                                      │
│ environment profiles                                         │
│ agent run records                                            │
│ event stream                                                 │
└───────────────────────────────┬──────────────────────────────┘
                                │
                                ▼
┌──────────────────────────────────────────────────────────────┐
│ Agent Controller                                             │
│                                                              │
│ starts Docker / Daytona / Modal / K8s sandbox                 │
│ injects RUN_TOKEN                                             │
│ injects runtime secrets                                       │
│ tracks heartbeat                                              │
│ collects events                                               │
└───────────────────────────────┬──────────────────────────────┘
                                │
                                ▼
┌──────────────────────────────────────────────────────────────┐
│ Sandbox                                                      │
│                                                              │
│ /workspace       cloned repo                                 │
│ /runtime         run contract, policies, secrets refs         │
│ /agent-wrapper   your wrapper                                │
│                                                              │
│ @oh-my-pi/pi-coding-agent                                    │
│  - createAgentSession()                                      │
│  - model selection                                           │
│  - skills                                                    │
│  - hooks                                                     │
│  - custom tools                                              │
│  - context files                                             │
│  - slash commands                                            │
│  - sessions                                                  │
└──────────────────────────────────────────────────────────────┘
```

Pi becomes the **inner harness**. Your platform remains the **authority**.

---

# 2. What the SDK gives you that matters

From the SDK README, Pi supports:

```txt
createAgentSession()
discoverAuthStorage()
discoverModels()
discoverSkills()
discoverHooks()
discoverCustomTools()
discoverContextFiles()
discoverSlashCommands()
loadSettings()
buildSystemPrompt()
ModelRegistry
SessionManager
BUILTIN_TOOLS
HIDDEN_TOOLS
createTools()
ResolveTool
```

It also exposes options like:

```txt
authStorage
modelRegistry
cwd
agentDir
model
thinkingLevel
systemPrompt
toolNames
customTools
hooks
skills
contextFiles
slashCommands
sessionManager
settingsManager
```

And the event stream includes events such as:

```txt
message_update
tool_execution_start
tool_execution_end
agent_end
```

The README also notes that `ast_edit` returns a preview, and finalizing requires the hidden `resolve` tool with an explicit `apply` or `discard` action and a required reason. That is very relevant to your approval/diff-review design because it naturally supports preview-before-apply workflows. ([GitHub](https://github.com/can1357/oh-my-pi/tree/main/packages/coding-agent/examples/sdk))

So Pi gives you hooks for:

```txt
streaming text
tool-call visibility
custom tools
skill injection
custom prompts
session persistence
read-only tool filtering
full control mode
preview/resolve edit workflow
```

That maps extremely well to your product.

---

# 3. Environment setup with Pi: deeper version

Your environment setup flow should become a **Pi-powered setup run**.

Instead of manually writing a custom environment detective from scratch, you can create specialized Pi sessions:

```txt
Environment Detective Session
Environment Builder Session
Environment Verifier Session
```

Each one is just a Pi session with different:

```txt
systemPrompt
toolNames
skills
contextFiles
hooks
cwd
sessionManager
model/thinkingLevel
```

The SDK examples show custom prompt support, custom model selection, skills, hooks, context files, slash commands, settings, and full-control mode, so this session-per-role design fits the SDK structure. ([GitHub](https://github.com/can1357/oh-my-pi/tree/main/packages/coding-agent/examples/sdk))

---

# 4. The three Pi environment setup sessions

## A. Environment Detective

Purpose:

```txt
Inspect the repo.
Infer stack.
Propose setup plan.
Do not modify files.
Do not run destructive commands.
```

Pi session config concept:

```ts
createAgentSession({
  cwd: "/workspace",
  systemPrompt: defaultPrompt => defaultPrompt + detectiveInstructions,
  toolNames: ["read", "search", "find"],
  skills: [environmentDetectionSkill],
  contextFiles: discoveredContextFiles,
  sessionManager: SessionManager.inMemory()
})
```

Use read-only tools. The README shows `toolNames` can filter tools, with an example using `["read", "search", "find"]` for read-only usage. ([GitHub](https://github.com/can1357/oh-my-pi/tree/main/packages/coding-agent/examples/sdk))

Output:

```json
{
  "detectedStack": {
    "runtime": "node",
    "packageManager": "pnpm",
    "frontend": "vite-react",
    "backend": "hono-cloudflare",
    "auth": "better-auth",
    "orm": "drizzle",
    "databases": ["postgres", "d1"]
  },
  "proposedProfile": {
    "baseImage": "node:22-bookworm",
    "installCommands": ["corepack enable", "pnpm install"],
    "testCommands": ["pnpm test"],
    "buildCommands": ["pnpm build"],
    "requiredSecrets": ["DATABASE_URL", "BETTER_AUTH_SECRET"],
    "services": ["postgres"]
  }
}
```

---

## B. Environment Builder

Purpose:

```txt
Try the setup in a clean sandbox.
Run install/test/build.
Diagnose failures.
Propose repairs.
```

Pi session config concept:

```ts
createAgentSession({
  cwd: "/workspace",
  systemPrompt: defaultPrompt => defaultPrompt + builderInstructions,
  toolNames: ["read", "search", "find", "bash"],
  skills: [environmentBuilderSkill],
  hooks: [commandPolicyHook, eventBridgeHook],
  sessionManager: SessionManager.inMemory()
})
```

This is where you let Pi use shell tools, but with hooks and policy.

The README says hooks can be used for logging, blocking, and result modification, which is exactly what you want for command approval, log redaction, and event streaming. ([GitHub](https://github.com/can1357/oh-my-pi/tree/main/packages/coding-agent/examples/sdk))

Builder actions:

```txt
run install command
run test command
observe failure
classify failure
propose repair
request approval if repair modifies environment profile
```

---

## C. Environment Verifier

Purpose:

```txt
Independently verify the proposed profile.
Do not repair.
Only judge.
Produce confidence score.
```

Pi session config concept:

```ts
createAgentSession({
  cwd: "/workspace",
  systemPrompt: defaultPrompt => defaultPrompt + verifierInstructions,
  toolNames: ["read", "search", "find", "bash"],
  skills: [environmentVerifierSkill],
  hooks: [eventBridgeHook, redactionHook],
  sessionManager: SessionManager.inMemory()
})
```

Verifier output:

```json
{
  "status": "passing",
  "confidenceScore": 84,
  "passingCommands": ["pnpm install", "pnpm test", "pnpm build"],
  "warnings": [
    "STRIPE_SECRET_KEY missing, Stripe tests skipped",
    "No smoke test configured"
  ],
  "recommendation": "Safe for draft PR agents, not verified for production flows."
}
```

---

# 5. Pi-specific environment setup architecture

```txt
┌──────────────────────────────────────────────────────────────┐
│ Environment Setup Run                                        │
└───────────────────────────────┬──────────────────────────────┘
                                │
                                ▼
┌──────────────────────────────────────────────────────────────┐
│ Pi Detective Session                                         │
│                                                              │
│ toolNames: read, search, find                                │
│ skills: environment-detection                                │
│ output: proposed setup profile                               │
└───────────────────────────────┬──────────────────────────────┘
                                │
                                ▼
┌──────────────────────────────────────────────────────────────┐
│ User / Policy Review                                         │
│                                                              │
│ approve commands                                             │
│ approve services                                             │
│ approve generated files                                      │
│ approve secret requirements                                  │
└───────────────────────────────┬──────────────────────────────┘
                                │
                                ▼
┌──────────────────────────────────────────────────────────────┐
│ Pi Builder Session                                           │
│                                                              │
│ toolNames: read, search, find, bash                          │
│ hooks: command policy, log redaction, event bridge           │
│ output: setup attempt, issues, repair proposals              │
└───────────────────────────────┬──────────────────────────────┘
                                │
                                ▼
┌──────────────────────────────────────────────────────────────┐
│ Pi Verifier Session                                          │
│                                                              │
│ validates only                                               │
│ produces confidence score                                    │
│ output: pass/fail report                                     │
└───────────────────────────────┬──────────────────────────────┘
                                │
                                ▼
┌──────────────────────────────────────────────────────────────┐
│ Saved Environment Profile                                    │
│                                                              │
│ base image                                                   │
│ commands                                                     │
│ services                                                     │
│ required secrets                                             │
│ validation report                                            │
│ last verified commit                                         │
└──────────────────────────────────────────────────────────────┘
```

---

# 6. Your Pi wrapper

Do not run Pi directly. Run your own wrapper that calls Pi.

```txt
agent-runtime/
  src/
    main.ts
    run-contract.ts
    pi-session.ts
    event-bridge.ts
    hooks/
      command-policy-hook.ts
      redaction-hook.ts
      event-stream-hook.ts
      approval-hook.ts
    skills/
      environment-detect.ts
      environment-build.ts
      environment-verify.ts
```

The wrapper should:

```txt
1. Read RUN_TOKEN.
2. Fetch run contract from your control plane.
3. Clone or verify repo checkout.
4. Write runtime files.
5. Configure Pi AuthStorage/model keys.
6. Configure model, tools, skills, hooks, context files.
7. Subscribe to Pi events.
8. Translate Pi events to your AgentEvent schema.
9. Stream events to control plane.
10. Exit with structured result.
```

Pi’s minimal example shows `createAgentSession()` and `session.subscribe(...)`, then `session.prompt(...)`; the README’s event section shows subscribing to `message_update`, `tool_execution_start`, `tool_execution_end`, and `agent_end`. ([GitHub](https://raw.githubusercontent.com/can1357/oh-my-pi/main/packages/coding-agent/examples/sdk/01-minimal.ts)) ([GitHub](https://github.com/can1357/oh-my-pi/tree/main/packages/coding-agent/examples/sdk))

Your wrapper is where platform control happens.

---

# 7. Runtime secret handling with Pi

Pi has `AuthStorage`, `discoverAuthStorage()`, `ModelRegistry`, and runtime API key setting in the quick reference. The README example shows creating custom auth storage and setting a runtime API key, then creating a model registry from it. ([GitHub](https://github.com/can1357/oh-my-pi/tree/main/packages/coding-agent/examples/sdk))

For your v1 direct-provider approach:

```txt
Control plane resolves provider key.
Sandbox receives it as runtime secret.
Wrapper sets it into Pi AuthStorage.
Pi uses it for model calls.
```

Conceptually:

```ts
const authStorage = await AuthStorage.create("/runtime/pi-auth.db");
authStorage.setRuntimeApiKey("openai", process.env.OPENAI_API_KEY!);

const modelRegistry = new ModelRegistry(authStorage);

const { session } = await createAgentSession({
  authStorage,
  modelRegistry,
  model,
  cwd: "/workspace",
  sessionManager: SessionManager.inMemory()
});
```

But the important product rule remains:

```txt
The API key from your platform never goes into Pi.
Only the run-specific provider credential or future gateway credential goes into Pi.
```

Future gateway mode:

```txt
OPENAI_BASE_URL=https://models.yourapp.com/v1
OPENAI_API_KEY=mgw_run_xxx
```

Direct provider mode:

```txt
OPENAI_API_KEY=tenant_provider_key_for_this_run
```

---

# 8. Pi hooks are your policy layer

The SDK examples list hooks as supporting logging, blocking, and result modification. ([GitHub](https://github.com/can1357/oh-my-pi/tree/main/packages/coding-agent/examples/sdk))

That maps directly to your needs:

## Command policy hook

Blocks or pauses:

```txt
rm -rf
git push
npm install new dependency
touch migrations
read .env
curl unknown domain
```

## Redaction hook

Redacts:

```txt
DATABASE_URL
OPENAI_API_KEY
GITHUB_TOKEN
STRIPE_SECRET_KEY
private keys
secret-looking strings
```

## Event bridge hook

Converts Pi internals into your events:

```txt
tool_execution_start -> tool.started
tool_execution_end   -> tool.completed
message text delta   -> agent.message.delta
agent_end            -> run.completed
```

## Approval hook

When Pi attempts something risky:

```txt
hook blocks
creates approval request
streams approval.required
waits for approve/reject command
continues or fails
```

This is probably one of the most important integration points.

---

# 9. Pi tools and your environment setup

The README says `toolNames` can filter built-in tools, and full-control mode can pass `customTools`, `hooks`, `skills`, `contextFiles`, `slashCommands`, and `sessionManager`. ([GitHub](https://github.com/can1357/oh-my-pi/tree/main/packages/coding-agent/examples/sdk))

Use that to create strict modes.

## Read-only environment detection

```txt
Tools:
  read
  search
  find

No:
  bash
  edit
  ast_edit
```

## Setup validation

```txt
Tools:
  read
  search
  find
  bash

Restrictions:
  bash commands are policy-hooked
  no persistent source edits
```

## Coding task

```txt
Tools:
  read
  search
  find
  ast_edit
  bash
  resolve

Restrictions:
  ast_edit previews require resolve
  git push requires approval
```

The `ast_edit` preview + hidden `resolve` workflow is very aligned with your review model because edits can be previewed before being applied/discarded. ([GitHub](https://github.com/can1357/oh-my-pi/tree/main/packages/coding-agent/examples/sdk))

---

# 10. Environment setup as Pi skills

Create Pi skills specifically for your setup system:

```txt
environment-detect
environment-build
environment-verify
cloudflare-vite-hono-detect
better-auth-detect
drizzle-postgres-d1-detect
github-app-detect
secret-requirement-detect
docker-profile-detect
```

Each skill should be small and specific.

Example skill responsibilities:

## `cloudflare-vite-hono-detect`

Looks for:

```txt
vite.config.*
wrangler.toml
src/worker.ts
src/index.ts
Hono imports
Cloudflare bindings
D1/R2/KV usage
```

Outputs:

```txt
runtime requirements
Cloudflare bindings
local dev command
build command
needed secrets
```

## `better-auth-detect`

Looks for:

```txt
better-auth imports
auth schema
session tables
OAuth providers
BETTER_AUTH_SECRET
GitHub provider config
```

Outputs:

```txt
required env vars
auth migration needs
test setup notes
```

## `drizzle-postgres-d1-detect`

Looks for:

```txt
drizzle.config.ts
schema files
migrations
DATABASE_URL
D1 bindings
```

Outputs:

```txt
DB requirements
migration command
test DB setup
```

---

# 11. Context files with Pi

The SDK examples mention `discoverContextFiles()` and AGENTS.md context files. ([GitHub](https://github.com/can1357/oh-my-pi/tree/main/packages/coding-agent/examples/sdk))

For your platform, context files should be composed from:

```txt
repo AGENTS.md
repo README
environment profile
your generated policy.md
your generated secrets-available.md
your generated preferences.md
your generated run-task.md
approved memory.md
```

In the sandbox:

```txt
/runtime/context/
  task.md
  policy.md
  environment.md
  secrets.md
  preferences.md
  memory.md
  repo-summary.md
```

Then pass them as Pi context files.

This gives Pi the same “local filesystem” feel while your control plane still owns the data.

---

# 12. Pi sessions and your Run History

The SDK supports `SessionManager`, including in-memory, persistent, continue, and list sessions per the README examples list. ([GitHub](https://github.com/can1357/oh-my-pi/tree/main/packages/coding-agent/examples/sdk))

For your platform:

## Environment setup runs

Use:

```txt
SessionManager.inMemory()
```

because setup agents are temporary and their canonical record is your own run events/artifacts.

## User chat workspace

You may use persistent Pi sessions inside sandbox only if you need continuation within a run. But the durable user-facing history should be in your platform DB/D1, not Pi’s local session store.

Recommended:

```txt
Pi session = runtime execution state
Your D1/Postgres = product history
```

Do not make Pi’s session DB your source of truth.

---

# 13. Deeper environment setup flow with Pi events

```txt
User clicks Auto-detect setup
  ↓
Control plane creates environment_setup_run
  ↓
Controller starts sandbox
  ↓
Wrapper starts Pi Detective session
  ↓
Pi events stream:
    message_update
    tool_execution_start
    tool_execution_end
  ↓
Wrapper normalizes:
    environment.repo.inspected
    environment.stack.detected
    environment.plan.proposed
  ↓
User approves plan
  ↓
Wrapper starts Pi Builder session
  ↓
Builder runs commands through policy hooks
  ↓
Failures become environment issues
  ↓
Repairs require approval
  ↓
Verifier session validates final profile
  ↓
Profile saved
```

ASCII:

```txt
┌────────────────────────────┐
│ Auto-detect setup clicked  │
└──────────────┬─────────────┘
               ▼
┌────────────────────────────┐
│ Start sandbox              │
└──────────────┬─────────────┘
               ▼
┌────────────────────────────┐
│ Pi Detective Session       │
│ read/search/find only      │
└──────────────┬─────────────┘
               ▼
┌────────────────────────────┐
│ Proposed setup plan        │
└──────────────┬─────────────┘
               ▼
┌────────────────────────────┐
│ User approves plan         │
└──────────────┬─────────────┘
               ▼
┌────────────────────────────┐
│ Pi Builder Session         │
│ bash with policy hooks     │
└──────────────┬─────────────┘
               ▼
       ┌───────┴────────┐
       ▼                ▼
┌──────────────┐  ┌────────────────┐
│ Setup passes │  │ Setup fails     │
└──────┬───────┘  └───────┬────────┘
       │                  ▼
       │          ┌────────────────┐
       │          │ Repair proposal│
       │          └───────┬────────┘
       │                  ▼
       │          ┌────────────────┐
       │          │ User approval  │
       │          └───────┬────────┘
       │                  │
       └──────────┬───────┘
                  ▼
┌────────────────────────────┐
│ Pi Verifier Session        │
└──────────────┬─────────────┘
               ▼
┌────────────────────────────┐
│ Save Environment Profile   │
└────────────────────────────┘
```

---

# 14. How Pi changes your data model

You should add Pi/harness fields to your run records.

```txt
agent_runs
  id
  tenant_id
  repo_id
  environment_id
  harness_type          pi | opencode | custom
  harness_version
  harness_session_id
  status
  task
  created_at

agent_run_events
  id
  tenant_id
  run_id
  source                pi | wrapper | controller | sandbox
  raw_event_type
  normalized_event_type
  payload_json
  sequence
  created_at

environment_setup_runs
  id
  tenant_id
  repo_id
  harness_type          pi
  detective_session_id
  builder_session_id
  verifier_session_id
  status
  created_at
```

Keep raw Pi events optionally for debugging, but your UI should consume normalized events.

---

# 15. Pi wrapper event mapping

```txt
Pi event                         Your event
────────────────────────────────────────────────────────
message_update:text_delta        agent.message.delta
tool_execution_start             tool.started
tool_execution_end               tool.completed
agent_end                        run.completed
bash tool start                  command.started
bash tool output                 command.output
bash tool end                    command.completed
ast_edit preview                 diff.preview_created
resolve apply                    diff.applied
resolve discard                  diff.discarded
hook block                       approval.required
hook modification                tool.result_modified
```

The exact raw event shapes should be confirmed in your implementation, but the README explicitly lists the main subscription event types and the `ast_edit` preview/resolve workflow. ([GitHub](https://github.com/can1357/oh-my-pi/tree/main/packages/coding-agent/examples/sdk))

---

# 16. Best v1 architecture with Pi SDK

```txt
Cloudflare Worker / Hono
  Better Auth
  GitHub setup
  API keys
  creates runs

Postgres
  tenants, repos, runs, environment profiles

D1
  chat sessions/messages

Agent Controller
  starts Docker sandbox first

Sandbox Image
  Node runtime
  @oh-my-pi/pi-coding-agent
  your wrapper
  git, pnpm, node, bash, ripgrep

Pi Wrapper
  fetches run contract
  sets AuthStorage
  chooses model
  chooses tools
  loads skills/context files
  registers hooks
  subscribes to events
  streams normalized events
```

This means your “data plane” becomes more Node-heavy inside the sandbox, even if your controller remains Python.

That is okay.

```txt
Control plane: TypeScript/Cloudflare
Controller: Python or Node
Sandbox harness: Node/Pi SDK
```

Do not force Python everywhere if Pi is your harness.

---

# 17. Direct secrets mode with Pi

Since you said you can get by with secrets and may delay the model gateway:

```txt
Control plane resolves OPENAI_API_KEY
  ↓
Controller injects it into sandbox
  ↓
Pi wrapper writes it into AuthStorage runtime key
  ↓
Pi model registry uses it
  ↓
Pi agent runs
```

You should still wrap it with safeguards:

```txt
redact env vars from logs
do not persist Pi auth DB after run
destroy sandbox after run
never send raw key to frontend
store usage if possible
```

Pi’s quick reference includes custom `AuthStorage` and `setRuntimeApiKey(...)`, which is likely the integration point for your direct secret injection. ([GitHub](https://github.com/can1357/oh-my-pi/tree/main/packages/coding-agent/examples/sdk))

---

# 18. Future model gateway mode with Pi

Later:

```txt
Control plane creates model gateway token
  ↓
Pi wrapper configures OpenAI-compatible base URL/key
  ↓
Pi uses your gateway as provider
```

You may need to check exactly how Pi’s model/provider abstraction supports custom base URLs. The SDK README clearly shows model selection via `getModel(...)`, `ModelRegistry`, and auth storage, but I would verify custom base URL support directly in package docs/source before designing the final gateway integration. ([GitHub](https://github.com/can1357/oh-my-pi/tree/main/packages/coding-agent/examples/sdk))

---

# 19. What to build first with Pi

## Step 1: Local Pi SDK proof

Inside a repo:

```txt
install @oh-my-pi/pi-coding-agent
run createAgentSession()
subscribe to events
prompt it to list files
```

The minimal example does exactly this: it creates a session, subscribes to text deltas, prompts “What files are in the current directory?”, then prints session messages. ([GitHub](https://raw.githubusercontent.com/can1357/oh-my-pi/main/packages/coding-agent/examples/sdk/01-minimal.ts))

## Step 2: Your wrapper

Create:

```txt
agent-runtime-pi
```

It accepts:

```txt
RUN_TOKEN
CONTROL_PLANE_URL
RUN_ID
```

Fetches contract and starts Pi.

## Step 3: Read-only environment detective

Use only:

```txt
read
search
find
```

Ask it to produce a JSON setup plan.

## Step 4: Builder with bash hook

Allow bash, but with policy hook.

## Step 5: Event bridge into UI

Map Pi events into your existing tool cards.

## Step 6: Resolve/diff preview flow

Use Pi’s preview/resolve behavior to drive your approval UX.

---

# 20. The biggest design advantage

Pi’s SDK gives you **controlled composition points**:

```txt
model
thinkingLevel
systemPrompt
toolNames
customTools
hooks
skills
contextFiles
slashCommands
sessionManager
```

That maps almost one-to-one with your platform concepts:

```txt
model route
agent mode
policy prompt
tool permissions
platform tools
approval/redaction/logging hooks
repo/team skills
AGENTS.md / environment files
commands
run/session state
```

So your architecture should treat Pi session config as the compiled output of your platform policy.

```txt
Tenant policy
+ repo environment
+ API key restrictions
+ user preferences
+ task mode
+ secrets
+ evals
= Pi session config
```

That is the cleanest mental model.

---

# 21. One important warning

Do not let Pi discovery randomly load everything in production.

The minimal SDK defaults discover skills, hooks, tools, and context files from `cwd` and `~/.omp/agent`. ([GitHub](https://raw.githubusercontent.com/can1357/oh-my-pi/main/packages/coding-agent/examples/sdk/01-minimal.ts))

That is great locally, but in your multi-tenant sandbox you should prefer **explicit configuration**:

```txt
skills: platform-approved skills
hooks: platform hooks only
contextFiles: selected files
slashCommands: selected commands
sessionManager: controlled
toolNames: policy-filtered
```

Use Pi’s “full control” style for production runs. The README lists a full-control example where auth storage, model registry, prompt, tool names, custom tools, hooks, skills, context files, slash commands, and session manager are explicitly provided. ([GitHub](https://github.com/can1357/oh-my-pi/tree/main/packages/coding-agent/examples/sdk))

This matters because auto-discovery can accidentally load tenant/repo files you did not intend to trust.

---

# Bottom line

Using `@oh-my-pi/pi-coding-agent` SDK makes a lot of sense for your system.

Your platform should compile each run into a **Pi session configuration**:

```txt
AgentRunContract
  -> model/auth storage
  -> system prompt
  -> toolNames
  -> custom tools
  -> hooks
  -> skills
  -> context files
  -> session manager
```

For environment setup specifically:

```txt
Detective Pi session
  read-only, proposes setup

Builder Pi session
  command-enabled, repairs setup with hooks

Verifier Pi session
  validates, scores, saves profile
```

The architecture becomes much more practical because Pi handles the inner coding-agent mechanics, while your system handles the things Pi should not own: tenancy, GitHub app mapping, API keys, secrets, runtime credentials, sandbox lifecycle, audit logs, UI state, and billing.

---

**Sources:**

- [oh-my-pi/packages/coding-agent/examples/sdk at main · can1357/oh-my-pi · GitHub](https://github.com/can1357/oh-my-pi/tree/main/packages/coding-agent/examples/sdk)
- [raw.githubusercontent.com](https://raw.githubusercontent.com/can1357/oh-my-pi/main/packages/coding-agent/examples/sdk/01-minimal.ts)

## Prompt:
6/3/2026, 3:32:36 AM

Here's what I want you to do. Create a handoff for me so I can send the design to get further worked on in another chat. This one is slowing down by a lot.

## Response:
6/3/2026, 3:32:37 AM

Here’s a clean handoff you can paste into a fresh chat so the next assistant can continue without needing this whole conversation.

**document: **

# Background Agent Platform — Design Handoff

I am designing a multi-tenant background coding agent platform. The current chat has become slow, so this is a compressed handoff of the full design direction, architectural assumptions, and current decisions.

## 1. Product Thesis

The product is **not just another coding chatbot**. It is an API-first, multi-tenant control plane for safely spawning, observing, evaluating, and managing background coding agents across repos, tenants, environments, secrets, and sandbox providers.

Positioning:

> A safe, observable, multi-tenant background coding-agent platform for teams, products, agencies, and API-first developer tools.

The platform should let users:

- Sign in with GitHub.
- Install a GitHub App to an org/user account.
- Select repos.
- Configure environment profiles.
- Store and scope secrets.
- Create API keys that can spawn background agents.
- Run agents in sandboxes.
- Stream tool calls, terminal logs, diffs, evals, approvals, and PR status.
- Review draft PRs.
- Audit everything.

## 2. Core Actors

The three most underserved / high-benefit actors are:

1. **Internal Platform / DevEx Teams**
   - Before: many repos, CI failures, uncontrolled AI use, weak governance, no central audit.
   - After: governed agent runs, policies, budgets, logs, repo environment profiles, central observability.

2. **API-first Devtool / Product Companies**
   - Before: want agent features but do not want to build sandboxing, GitHub App auth, model routing, logs, evals, and PR flows.
   - After: call `POST /v1/agent-runs`, get event stream, webhooks, PRs, reports, diffs, and evals.

3. **Agencies / Consultants**
   - Before: many messy client repos, inconsistent setup, hard to show evidence, cross-client separation risk.
   - After: tenant/client separation, environment profiles, agent-generated reports, draft PRs, run history, and work evidence.

Other important actors:

- Solo developers
- Technical founders
- Security engineers
- Engineering managers
- QA engineers
- SRE / DevOps
- Enterprise admins
- CI/CD systems
- GitHub App installation
- Agent sandbox
- Model gateway / provider layer
- Customer webhook receivers

## 3. Current Tech Stack Assumptions

Frontend:

- Vite
- React
- shadcn-style primitives for now
- Styling can remain default / style-agnostic because final styling may use Shotzi later

Auth / Web/API:

- Cloudflare Workers
- Hono or similar
- Better Auth
- Drizzle
- PostgreSQL for important metadata
- Cloudflare D1 / SQLite for chat/session/message storage and permissioned chat retrieval

Agent Controller:

- Could be Python or Node.
- Current leaning: use Python or Node depending on provider/harness integration, but keep boundary clean.
- The controller manages sandboxes, starts runs, tracks heartbeat, handles cleanup, and bridges events.
- It should run outside Cloudflare Workers.

Agent Harness:

- Strong interest in `@oh-my-pi/pi-coding-agent` SDK.
- The SDK is likely used inside the sandbox as the actual coding-agent harness.
- The platform wraps Pi rather than letting Pi own tenancy/security.

Sandbox Providers:

- Local Docker first for development.
- Daytona, Modal, or Kubernetes later.
- Provider abstraction should remain stable.

Model Provider:

- Direct provider-key injection for v1 is acceptable.
- A thin BYOK model gateway could come later but is not necessary for the first demo.
- LiteLLM BYOK may require Enterprise secret-manager features, so do not depend on LiteLLM for BYOK now.

## 4. Control Plane vs Data Plane

Control Plane:

- User auth
- Tenant resolution
- API key auth
- GitHub App installations
- Repo metadata
- Secret metadata
- Environment profiles
- Run records
- Audit logs
- Billing/usage metadata
- Policy decisions
- Run creation
- Approval decisions

Data Plane:

- Sandbox lifecycle
- Repo checkout
- Environment setup
- Agent harness execution
- Tool execution
- Terminal commands
- Diffs
- PR creation
- Event streaming
- Artifact collection
- Cleanup

Important rule:

> The sandbox is not trusted as an authority. It receives a run contract and short-lived/runtime-scoped credentials. The control plane owns policy and authorization.

## 5. GitHub Auth and GitHub App Flow

Use two separate mechanisms:

### GitHub OAuth via Better Auth

Purpose:

- Identifies the human user.
- Creates user session.
- Links GitHub account to Better Auth user.

### GitHub App Installation

Purpose:

- Authorizes repo/org access.
- Lets backend mint installation tokens.
- Lets agents clone repos, create branches, open draft PRs, and update checks.

Flow:

1. User visits `/login`.
2. Clicks “Continue with GitHub”.
3. Better Auth handles GitHub OAuth.
4. User lands on `/onboarding/github`.
5. Page checks:
   - Signed in?
   - GitHub account linked?
   - GitHub App installed?
   - Repos synced?
6. User clicks “Install GitHub App”.
7. GitHub redirects back with `installation_id`.
8. Backend records installation.
9. Backend mints installation token server-side.
10. Backend lists repos and stores repo metadata.
11. User selects repo and can start an agent run.

Frontend should never see raw GitHub installation tokens.

## 6. API Key System

Developers will use API keys from their own backend servers to spawn agents.

API keys should be **machine identities**, not just login substitutes.

API key flow:

1. Customer server calls `POST /v1/agent-runs` with `Authorization: Bearer aw_live_xxx`.
2. Control plane verifies key hash.
3. Resolves tenant, owner, scopes, restrictions, and budget.
4. Checks repo/environment/mode/model restrictions.
5. Creates agent run.
6. Creates run contract.
7. Mints runtime credentials:
   - Run token
   - GitHub installation token
   - Direct provider model key for v1, or model gateway token later
8. Starts sandbox.
9. Agent streams events back.

Important rule:

> The customer platform API key should never be passed into the sandbox.

Credential types:

- Human session
- Platform API key
- Agent run token
- GitHub installation token
- Provider API key / BYOK secret
- Future model gateway token
- Webhook signing secret

API key templates:

- Read-only analysis key
- Draft PR agent key
- CI repair key
- Eval runner key
- Environment setup key
- Admin automation key later

Default restrictions:

- No production secrets
- No auto-merge
- No approval bypass
- Repo-restricted
- Environment-restricted
- Per-run budget
- Concurrency limit
- Expiration recommended

## 7. Secrets System

For now, the system can use direct secret injection.

Secret architecture:

- User stores provider keys and environment secrets in the platform.
- Secret metadata lives in Postgres.
- Encrypted secret values live in a vault or encrypted secret table.
- At run start, control plane resolves allowed secrets.
- Controller injects allowed secrets into the sandbox as env vars or mounted secret file.
- Sandbox uses them during the run.
- Sandbox is destroyed after run.
- Logs must be redacted.

Users should be able to:

- Add secret
- Update secret
- Rotate secret
- Disable secret
- Delete secret
- Scope secret to org/team/repo/environment
- See last used
- See which runs used it
- See missing required secrets
- Test connection where possible

Users should generally **not** casually reveal raw secret values after creation.

Secret scopes:

- Org
- Team
- Repo
- Environment
- Run

The UI should make secret usage visible without exposing raw values.

## 8. Model Gateway Decision

Earlier idea: use LiteLLM as model gateway.

Concern: LiteLLM BYOK + external secret manager may require Enterprise.

Current practical path:

- Do direct provider-key injection first.
- Keep future model gateway path open.
- Model gateway is optional, not foundational for v1.

Run contract should support both:

```ts
type ModelAccess =
  | {
      mode: "direct_provider";
      provider: "openai" | "anthropic" | "google" | "openrouter";
      model: string;
      secretRef: string;
    }
  | {
      mode: "gateway";
      baseUrl: string;
      model: string;
      credentialRef: string;
    };
```

Do not build a custom model gateway until needed for:

- centralized spend control
- routing
- failover
- per-run model tokens
- unified model logs
- smaller-model routing
- billing attribution

## 9. Pi Coding Agent SDK Integration

The intended inner harness may be:

`@oh-my-pi/pi-coding-agent`

Repo/example reference:

`https://github.com/can1357/oh-my-pi/tree/main/packages/coding-agent/examples/sdk`

Relevant SDK concepts:

- `createAgentSession()`
- model discovery
- skills discovery
- hooks discovery
- custom tools
- context files
- slash commands
- settings
- sessions
- built-in tools
- hidden tools
- full-control mode

Pi should be used as the **inner coding harness**, not the full platform authority.

Platform owns:

- tenants
- API keys
- secrets
- GitHub installation mapping
- repo/environment policies
- sandbox lifecycle
- audit logs
- billing
- event storage
- UI state

Pi owns:

- agent session
- coding loop
- tool execution abstraction
- prompt/tool/skill/hook composition

Recommended pattern:

- Build a sandbox wrapper around Pi.
- The wrapper fetches run contract.
- It configures Pi AuthStorage/model config.
- It sets `cwd`.
- It explicitly passes tools, skills, hooks, context files.
- It subscribes to Pi events.
- It normalizes Pi events into platform events.
- It streams events to control plane.

Important production rule:

> Do not let Pi auto-discover arbitrary skills/hooks/context in production. Use explicit configuration compiled from the run contract.

Pi event mapping concept:

- `message_update` → `agent.message.delta`
- `tool_execution_start` → `tool.started`
- `tool_execution_end` → `tool.completed`
- `agent_end` → `run.completed`
- bash output → `command.output`
- edit preview → `diff.preview_created`
- resolve apply → `diff.applied`
- policy hook block → `approval.required`

## 10. Environment Setup Flow

Environment setup is a major subsystem. Reliable agents depend on reliable repo environments.

Goal:

> Turn an unknown repo into a verified, repeatable agent workspace.

Environment profile includes:

- repo
- base image
- package manager
- install commands
- setup commands
- test commands
- lint commands
- build commands
- start/smoke commands
- required services
- required secrets
- generated sandbox-only files
- network policy
- validation status
- confidence score
- last verified commit

Environment setup agents:

1. **Environment Detective**
   - Read-only.
   - Inspects repo files.
   - Infers stack, package manager, setup commands, services, secrets.
   - Uses Pi read/search/find tools only.

2. **Environment Builder**
   - Runs setup in clean sandbox.
   - Runs install/test/build.
   - Diagnoses failures.
   - Proposes repairs.
   - Uses bash with policy hooks.

3. **Environment Verifier**
   - Independently validates final setup.
   - Does not repair.
   - Produces confidence score and validation report.

Environment setup state machine:

- `unknown`
- `inspecting_repo`
- `plan_proposed`
- `plan_ready`
- `validating_in_sandbox`
- `validation_failed`
- `diagnosing_failure`
- `repair_proposed`
- `failed_needs_manual_setup`
- `validation_passed`
- `profile_saved`
- `ready_for_agent_runs`
- `needs_revalidation`
- `degraded`
- `stale`

Environment issue types:

- missing secret
- missing service
- missing setup command
- missing package manager
- lockfile mismatch
- private registry auth missing
- missing DB schema
- service healthcheck failure
- network blocked
- command requires approval

Profile staleness triggers:

- `package.json` changed
- lockfile changed
- Dockerfile changed
- Docker Compose changed
- `wrangler.toml` changed
- Drizzle config changed
- `.env.example` changed
- GitHub workflow changed
- test config changed
- base image updated
- required secret rotated
- later validation failure

Minimal v1 environment setup:

- Manual environment profile editor
- Base image
- Install command
- Test command
- Required secrets
- Run validation button
- Validation logs
- Passing/failing status
- Save profile

v2:

- Auto-detect setup
- Missing secret detection
- Missing service detection
- Repair proposal cards
- Profile versioning

v3:

- Snapshots
- Staleness detection
- Confidence scoring
- Multi-agent setup
- Auto-repair loops

## 11. Demo Pages Needed

Full demo set:

1. `/login` — GitHub login
2. `/onboarding/github` — GitHub App install + repo sync
3. `/start` — central command bar / start page
4. `/chat` or `/workspace/:runId` — main agent cockpit
5. `/repos/:repoId/settings` — agent rules + environment
6. `/settings/secrets` — secrets page
7. `/settings/api-keys` — API keys page
8. `/runs/:runId/review` — diff / PR review
9. `/runs` — run history
10. `/settings/models` — model/provider settings, can be light for v1

Minimum strong demo set:

1. Login
2. GitHub Setup
3. Start Page
4. Chat Workspace
5. Agent Rules / Environment
6. Diff / PR Review

The chat workspace is the most important page.

## 12. Main Chat Workspace UI

Should feel like:

- Cursor chat
- GitHub PR review
- Terminal logs
- Deployment dashboard
- Agent control panel

Layout:

- Left sidebar: sessions, repos, recent runs
- Center: agent thread with rich event cards
- Right panel: run context
- Top bar: repo, branch, environment, mode, status, spend, provider
- Bottom: composer with quick commands

Cards:

- Tool card
- Terminal card
- Subagent card
- Diff preview card
- Eval card
- Approval card
- PR card
- Environment issue card
- Secret missing card
- Model usage card

Right panel shows:

- repo
- branch
- environment
- sandbox provider
- model/provider
- secrets status
- changed files
- tests
- evals
- cost
- PR status
- stop/open diff/approve actions

## 13. ASCII UI Design Direction

Keep styling default for now. Final styling can be handled later.

Default product feel:

- dark-first developer tool
- shadcn-style primitives
- chat workspace with panels
- terminal-like cards
- GitHub-like diffs
- status pills
- clear empty/loading/error states
- focus on clarity over polish

Avoid:

- generic SaaS dashboard only
- overly playful chatbot bubbles
- hiding tool/terminal details
- too much marketing visual noise

## 14. Run Lifecycle

Run states:

- `queued`
- `allocating`
- `booting`
- `bootstrapping`
- `running`
- `awaiting_approval`
- `cancelling`
- `completed`
- `failed`
- `timed_out`
- `cleanup_pending`
- `destroyed`

Cancellation should:

- stop sandbox
- revoke run token
- revoke/expire GitHub token where possible
- revoke future model token if gateway exists
- mark run cancelled
- record audit event
- stop event streaming cleanly

## 15. Event Schema

Normalize everything into platform events.

Required metadata:

- `tenant_id`
- `run_id`
- `workspace_id`
- `sequence`
- `event_type`
- `payload`
- `source`
- `timestamp`
- `trace_id`
- `span_id`
- `redaction_status`

Example events:

- `run.started`
- `agent.message.delta`
- `tool.started`
- `tool.completed`
- `command.started`
- `command.output`
- `command.completed`
- `diff.preview_created`
- `diff.applied`
- `approval.required`
- `approval.approved`
- `approval.rejected`
- `eval.started`
- `eval.completed`
- `pr.opened`
- `run.completed`
- `run.failed`

## 16. Storage Split

Postgres owns authoritative metadata:

- tenants
- users
- memberships
- API keys
- GitHub installations
- repositories
- secret metadata
- environment profiles
- agent runs
- audit logs
- billing/usage
- eval definitions
- policy records

D1 / SQLite owns chat/session data:

- chat sessions
- messages
- message chunks
- session UI state
- session access records
- summaries
- event cursors

Important rule:

> Postgres owns identity, authorization, billing, and run metadata. D1 owns chat/message/session content and retrieval state.

Sandbox should not talk directly to either database. It talks to control plane with run token.

## 17. Skills System Ideas

Potential reusable skills for the platform:

- `api-key-system-designer`
- `secrets-management-designer`
- `github-auth-onboarding-designer`
- `environment-profile-designer`
- `environment-autodiscovery-agent`
- `sandbox-provider-interface`
- `pi-harness-adapter`
- `agent-event-schema-designer`
- `run-contract-designer`
- `chat-workspace-ui-designer`
- `codebase-architecture-mapper`
- `fanout-codebase-reviewer`
- `complete-app-slice-reviewer`
- `docs-design-pack-generator`
- `tenant-isolation-test-planner`
- `mock-agent-event-stream`
- `mock-github-integration`
- `mock-sandbox-provider`

First 12 skills to actually create/use:

1. `docs-design-pack-generator`
2. `codebase-architecture-mapper`
3. `fanout-codebase-reviewer`
4. `complete-app-slice-reviewer`
5. `api-key-system-designer`
6. `run-contract-designer`
7. `agent-event-schema-designer`
8. `sandbox-provider-interface`
9. `secrets-management-designer`
10. `github-auth-onboarding-designer`
11. `environment-profile-designer`
12. `pi-harness-adapter`

## 18. Iterative Build Plan

Each step should be a complete, demoable app slice.

Use a Babysitter-style process to prevent half-finished work.

Phases:

1. Static UI shell
   - login
   - onboarding
   - start
   - chat workspace
   - mock data

2. Mock event runtime
   - fake streaming agent events
   - tool cards
   - terminal logs
   - diff cards
   - approval cards

3. Better Auth + tenant shell
   - real login
   - tenant context
   - protected routes

4. GitHub setup proof
   - GitHub OAuth
   - GitHub App install
   - installation callback
   - repo sync proof

5. API keys
   - create/list/revoke
   - scoped key templates
   - mock run creation via API key

6. Secrets
   - add/update/rotate
   - scope secrets
   - missing-secret UI
   - runtime injection proof

7. Local Docker + Pi proof
   - start local sandbox
   - run Pi SDK wrapper
   - stream events back

8. Environment profiles
   - manual editor
   - validation logs
   - save passing profile

9. Real repo read-only agent
   - GitHub installation token
   - clone repo
   - inspect repo
   - produce report

10. Draft PR run
   - branch
   - edit
   - test
   - diff review
   - draft PR

11. Environment autodiscovery
   - detective/builder/verifier
   - repair cards
   - profile versioning

12. Managed sandbox provider
   - Daytona or Modal
   - same run contract

13. Evals and memory
   - attach evals
   - eval cards
   - propose memory
   - approve memory

## 19. Things Not to Forget

Edge cases and missing parts that will matter:

- API key revocation cascading to child credentials
- missing GitHub installation
- GitHub App uninstalled
- repo access removed
- repo renamed
- branch deleted
- installation token expired mid-run
- secret missing
- secret rotated mid-run
- raw secret printed in logs
- sandbox loses heartbeat
- controller crashes
- event sequence gaps
- D1 write succeeds but Postgres write fails
- webhook delivery fails
- command hangs
- tests hang
- sandbox OOMs
- run exceeds budget
- user clicks stop
- approval expires
- environment profile goes stale
- private registry auth missing
- custom Docker image unsafe
- prompt injection in repo files
- agent tries to read `.env`
- agent tries to push to protected branch
- agent opens too broad a PR
- eval passes despite bad output
- eval loops forever
- artifact retention grows without bound

## 20. Immediate Next Task for New Chat

The next chat should help turn this handoff into one of these:

Option A: A repo-ready design package under `docs/design/background-agent-platform/`.

Option B: A concrete implementation plan for the first complete app slice.

Option C: A set of prompts for coding agents / Babysitter to build the UI shell.

Option D: A detailed technical design specifically for:
- GitHub auth + app installation
- Pi SDK sandbox wrapper
- environment setup flow
- secrets runtime injection
- API key run creation

Recommended next focus:

> Build the first complete demo shell: GitHub login/onboarding, start page, chat workspace with mock event stream, agent rules/environment page, secrets page, API keys page, diff review page, and run history page. Keep everything mockable, but model it around the real contracts.

The shortest version to paste if you want the new chat to start immediately:

```txt
I am designing a multi-tenant background coding-agent platform. Use the handoff above as the source of truth. Help me continue from there. Prioritize practical, complete-app architecture and implementation sequencing. Do not over-focus on styling. My stack is Vite + React, Cloudflare Workers/Hono, Better Auth, Drizzle, Postgres, D1/SQLite for chat/session data, GitHub OAuth + GitHub App installations, secrets with runtime injection, local Docker first, and likely @oh-my-pi/pi-coding-agent SDK inside the sandbox. The next goal is to build a demoable UI and architecture where GitHub is connected, repos are synced, secrets/environment are configured, an agent run is spawned, mock/real events stream into chat, and a diff/PR review can be shown.
```

## Prompt:
6/3/2026, 3:36:38 AM

I only want to focus on the environment setup really.

## Response:
6/3/2026, 3:36:38 AM

Got it — we’ll narrow the whole design down to **environment setup only**: how a repo becomes runnable, verified, reusable, and safe for future agent runs.

Yes. Narrow the project to **Environment Setup** only.

The focused product becomes:

> **A system that turns any connected repo into a verified, reusable agent workspace.**

Everything else - chat, PRs, API keys, evals, model gateway - can wait. The environment setup system is the foundation that makes background coding agents reliable.

Your existing design already points to the right shape: use Pi as the inner harness, but keep your platform as the authority. The uploaded handoff says Pi gives you a programmatic agent session layer with tools, skills, hooks, context files, model config, and event streaming, while your platform owns tenants, repos, secrets, policies, environment profiles, and runs. `Background Agent Web Interface.txt`

# The Environment Setup Product

The core flow should be:

```txt
Repo connected
  ↓
Environment setup requested
  ↓
Detect repo stack
  ↓
Propose environment profile
  ↓
Run setup in clean sandbox
  ↓
Diagnose failures
  ↓
Propose repairs
  ↓
Validate again
  ↓
Save verified environment profile
  ↓
Future agents reuse it
```

The environment profile is the durable artifact.

```txt
Environment Profile
  repo
  base image
  package manager
  install commands
  setup commands
  test commands
  lint commands
  build commands
  required services
  required secrets
  generated sandbox-only files
  network policy
  validation result
  confidence score
  last verified commit
```

# The Three Environment Setup Agents

Use three Pi sessions, not one general agent.

## 1. Environment Detective

Read-only. It inspects the repo and proposes a setup plan.

Allowed tools:

```txt
read
search
find
```

Not allowed:

```txt
bash
edit
ast_edit
git push
```

It looks for:

```txt
README.md
AGENTS.md
package.json
lockfiles
Dockerfile
docker-compose.yml
wrangler.toml
drizzle.config.*
.env.example
.github/workflows/*
Makefile
scripts/*
test config
```

Output:

```json
{
  "detectedStack": {
    "runtime": "node",
    "packageManager": "pnpm",
    "frontend": "vite-react",
    "backend": "hono-cloudflare",
    "auth": "better-auth",
    "orm": "drizzle",
    "databases": ["postgres", "d1"]
  },
  "proposedProfile": {
    "baseImage": "node:22-bookworm",
    "installCommands": ["corepack enable", "pnpm install"],
    "setupCommands": [],
    "testCommands": ["pnpm test"],
    "buildCommands": ["pnpm build"],
    "requiredSecrets": ["DATABASE_URL", "BETTER_AUTH_SECRET"],
    "services": ["postgres"]
  }
}
```

## 2. Environment Builder

Runs the proposed setup inside a clean sandbox.

Allowed tools:

```txt
read
search
find
bash
```

But `bash` must go through hooks:

```txt
command policy hook
redaction hook
event bridge hook
approval hook
```

It should:

```txt
create sandbox
clone repo
inject allowed secrets
start services
run install commands
run setup commands
run test/lint/build
classify failures
propose repairs
```

Example repair:

```txt
Issue:
  Tests fail because database schema is missing.

Evidence:
  relation "users" does not exist

Proposed repair:
  Add setup command: pnpm db:migrate

Requires approval:
  yes
```

## 3. Environment Verifier

Runs independently after the builder finishes. It does not repair. It judges.

Output:

```json
{
  "status": "passing",
  "confidenceScore": 84,
  "passingCommands": [
    "pnpm install",
    "pnpm test",
    "pnpm build"
  ],
  "warnings": [
    "STRIPE_SECRET_KEY missing, Stripe tests skipped",
    "No smoke test configured"
  ],
  "recommendation": "Safe for draft PR agents, not verified for production-like flows."
}
```

# The Main State Machine

```txt
unknown
  ↓
inspecting_repo
  ↓
plan_proposed
  ↓
awaiting_plan_approval
  ↓
validating_in_sandbox
  ↓
validation_failed
  ↓
diagnosing_failure
  ↓
repair_proposed
  ↓
awaiting_repair_approval
  ↓
repair_applied
  ↓
validating_in_sandbox
  ↓
validation_passed
  ↓
profile_saved
  ↓
ready_for_agent_runs
```

Also support:

```txt
stale
degraded
failed_needs_manual_setup
cancelled
timed_out
```

# The Environment Setup UI

You only need one serious page for now:

```txt
/repos/:repoId/environment
```

Layout:

```txt
┌──────────────────────────────────────────────────────────────┐
│ Environment Setup: autoworkz/background-agent-ui              │
├──────────────────────────────────────────────────────────────┤
│ Status: Needs verification                                    │
│ Last verified: never                                          │
│ Latest commit: a81c3d                                         │
├──────────────────────────────────────────────────────────────┤
│ Progress                                                      │
│  ✓ Repo inspected                                             │
│  ◐ Setup plan proposed                                        │
│  ○ Clean sandbox validation                                   │
│  ○ Environment profile saved                                  │
├──────────────────────────────────────────────────────────────┤
│ Detected Stack                                                │
│ Runtime: Node 22                                              │
│ Package Manager: pnpm                                         │
│ Frontend: Vite + React                                        │
│ Backend: Hono / Cloudflare Workers                            │
│ Auth: Better Auth                                             │
│ Database: Postgres + D1                                       │
├──────────────────────────────────────────────────────────────┤
│ Proposed Commands                                             │
│ Install: corepack enable && pnpm install                      │
│ Test:    pnpm test                                            │
│ Build:   pnpm build                                           │
├──────────────────────────────────────────────────────────────┤
│ Services                                                      │
│ postgres:16    required    configured                         │
│ redis:7        optional    not configured                     │
├──────────────────────────────────────────────────────────────┤
│ Secrets                                                       │
│ DATABASE_URL        required    active                        │
│ BETTER_AUTH_SECRET  required    active                        │
│ STRIPE_SECRET_KEY   optional    missing                       │
├──────────────────────────────────────────────────────────────┤
│ [Edit Plan] [Run Clean Validation] [Auto-Repair Issues]       │
└──────────────────────────────────────────────────────────────┘
```

The page needs these cards:

```txt
Detected Stack Card
Proposed Setup Plan Card
Required Secrets Card
Required Services Card
Validation Run Card
Failure Diagnosis Card
Repair Proposal Card
Confidence Score Card
Profile Version History Card
```

# The Minimal V1

Do not start with full autodiscovery.

Start with a **manual + assisted** environment setup.

V1 should include:

```txt
1. Environment profile table
2. Manual profile editor
3. Base image field
4. Install/test/build command fields
5. Required secrets list
6. Required services list
7. Run validation button
8. Validation event log
9. Passing/failing status
10. Save verified profile
```

That alone gives you a complete product slice.

The first demo flow:

```txt
User selects repo
  ↓
No environment profile exists
  ↓
User enters:
  base image: node:22-bookworm
  install: corepack enable && pnpm install
  test: pnpm test
  build: pnpm build
  required secret: DATABASE_URL
  service: postgres:16
  ↓
System runs clean sandbox validation
  ↓
Validation passes or fails
  ↓
Profile is saved
  ↓
Future agent runs use it
```

# V2: Pi-Powered Autodetection

After manual setup works, add Pi.

The handoff says Pi can be configured with `systemPrompt`, `toolNames`, `skills`, `contextFiles`, `hooks`, `cwd`, session manager, and model/thinking settings, which maps directly to the three setup agents. `Background Agent Web Interface.txt`

V2 flow:

```txt
Auto-detect setup clicked
  ↓
Start sandbox
  ↓
Pi Detective Session
  read/search/find only
  ↓
Proposed setup plan
  ↓
User approves
  ↓
Pi Builder Session
  bash with policy hooks
  ↓
Validation issues / repair proposals
  ↓
User approves repairs
  ↓
Pi Verifier Session
  validates only
  ↓
Save profile
```

# V3: Real Repair System

Add structured issue classes.

```txt
missing_secret
missing_service
missing_setup_command
package_manager_mismatch
node_version_mismatch
private_registry_auth_missing
database_schema_missing
service_healthcheck_failed
network_blocked
command_requires_approval
test_failure_real
test_failure_environmental
```

Each issue should have:

```ts
type EnvironmentIssue = {
  id: string;
  setupRunId: string;
  type: string;
  severity: "info" | "warning" | "blocking";
  evidence: string[];
  suggestedRepairs: EnvironmentRepair[];
  status: "open" | "approved" | "rejected" | "resolved";
};
```

Repair:

```ts
type EnvironmentRepair = {
  type:
    | "add_command"
    | "add_service"
    | "add_secret_requirement"
    | "add_mock_secret"
    | "change_base_image"
    | "add_system_package"
    | "skip_command"
    | "mark_manual";
  description: string;
  proposedChange: unknown;
  requiresApproval: boolean;
};
```

# Data Model

Use Postgres for this.

```txt
environment_profiles
  id
  tenant_id
  repo_id
  name
  status
  confidence_score
  current_version_id
  last_verified_commit
  last_verified_at
  created_at
  updated_at

environment_profile_versions
  id
  profile_id
  version
  base_image
  package_manager
  install_commands_json
  setup_commands_json
  test_commands_json
  lint_commands_json
  build_commands_json
  start_commands_json
  services_json
  required_secrets_json
  generated_files_json
  network_policy_json
  validation_json
  created_by
  created_at

environment_setup_runs
  id
  tenant_id
  repo_id
  profile_id
  status
  harness_type
  sandbox_provider
  sandbox_id
  detective_session_id
  builder_session_id
  verifier_session_id
  started_at
  completed_at
  logs_artifact_id
  created_by

environment_setup_events
  id
  tenant_id
  setup_run_id
  sequence
  event_type
  payload_json
  created_at

environment_issues
  id
  tenant_id
  setup_run_id
  issue_type
  severity
  payload_json
  status
  created_at
  resolved_at

environment_repairs
  id
  tenant_id
  issue_id
  proposed_change_json
  status
  approved_by
  applied_at
  created_at
```

The uploaded handoff also notes that environment setup should store Pi/harness session IDs for detective, builder, and verifier sessions, while your UI consumes normalized events rather than raw Pi events. `Background Agent Web Interface.txt`

# Event Types

```txt
environment.setup.started
environment.repo.cloned
environment.repo.inspected
environment.stack.detected
environment.plan.proposed
environment.plan.edited
environment.plan.approved
environment.sandbox.created
environment.secret.injected
environment.secret.missing
environment.service.started
environment.command.started
environment.command.output
environment.command.completed
environment.issue.detected
environment.repair.proposed
environment.repair.approved
environment.repair.rejected
environment.repair.applied
environment.validation.passed
environment.validation.failed
environment.profile.saved
environment.setup.completed
```

# Confidence Scoring

Keep it simple.

```txt
+20 install command passes
+20 test command passes
+15 build command passes
+10 lint command passes
+10 required services started
+10 required secrets present
+10 no generated mocks needed
+5 smoke check passes
```

Warnings subtract:

```txt
-15 required secret missing
-10 service mocked
-10 tests skipped
-10 generated env file required
-10 no build command
-10 no test command
-20 validation only partially passed
```

Bands:

```txt
0-39    unusable
40-59   partial setup
60-74   usable for read-only analysis
75-89   usable for draft PR agents
90-100  high confidence
```

# What the Pi Wrapper Does for Environment Setup

The wrapper should be specific, not general.

```txt
agent-runtime-pi/
  src/
    main.ts
    env-setup-runner.ts
    detective-session.ts
    builder-session.ts
    verifier-session.ts
    run-contract.ts
    event-bridge.ts
    hooks/
      command-policy-hook.ts
      redaction-hook.ts
      event-stream-hook.ts
      approval-hook.ts
    skills/
      environment-detect.ts
      cloudflare-vite-hono-detect.ts
      better-auth-detect.ts
      drizzle-postgres-d1-detect.ts
```

The uploaded design says the wrapper should fetch the run contract, configure Pi model/tools/skills/hooks/context, subscribe to Pi events, translate them into your event schema, stream them to the control plane, and exit with a structured result. `Background Agent Web Interface.txt`

# The One Thing to Build Next

Build this slice:

```txt
Environment Setup V1: Manual Profile + Clean Validation
```

Acceptance criteria:

```txt
User can open repo environment page
User can create/edit environment profile
User can specify base image
User can specify install/test/build commands
User can specify required secrets
User can specify services
User can click "Run validation"
System creates environment_setup_run
System streams validation events
System shows pass/fail
System saves a verified profile
System marks profile ready_for_agent_runs
```

Only after that, add Pi Detective.

That keeps the project grounded. The environment setup system should become your first real “agent infrastructure” product because every other coding-agent feature depends on it.



---
Powered by [ChatGPT Exporter](https://www.chatgptexporter.com)