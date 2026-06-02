# Evals

Evals should be first-class multi-tenant resources, just like secrets, environments, policies, skills, and memories.

## Core concept

```txt
Tenant
  -> Evals
    -> Rubrics
    -> Command checks
    -> Diff checks
    -> Security checks
    -> Policy checks
    -> Human approval gates
```

You need two services:

```txt
Eval Registry
  stores reusable eval definitions and versions

Eval Runner
  runs selected evals against a task, command, transcript, diff, PR, or artifact
```

## Eval types

### Rubric evals

Markdown criteria judged by a grader agent.

Example:

```md
# PR Quality Rubric

The output is acceptable if:

- The change solves the requested task.
- The diff is minimal.
- Tests pass.
- No secrets are introduced.
- The PR description explains risk.
- No unrelated files are changed.
```

### Command evals

Commands with hard pass/fail results.

```txt
pnpm test
pnpm lint
pnpm build
pytest
cargo test
```

### Diff evals

Checks over changed files.

```txt
No .env files changed
No source changes outside allowed paths
No migrations without tests
No package lock changes unless dependency task
```

### Security evals

```txt
No hardcoded API keys
No token logging
No public endpoint without auth
No dangerous shell commands
```

### Policy compliance evals

```txt
Did the agent follow AGENTS.md?
Did it use the preferred test command?
Did it respect blocked paths?
Did it follow environment rules?
```

### Human review evals

```txt
Requires human approval before opening production-impacting PR.
```

## Eval definition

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

  createdBy: string;
  createdAt: string;
  updatedAt: string;
};
```

## Eval run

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

## Per-run eval attachment

Existing evals:

```json
{
  "repo": "acme/web-app",
  "environment": "staging",
  "task": "Fix checkout tests and open a draft PR.",
  "evals": [
    "eval_strict_pr_quality",
    "eval_no_secret_leaks",
    "eval_tests_must_pass"
  ]
}
```

Inline create-if-missing eval:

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

## Eval events

```ts
type EvalEvent =
  | { type: "eval.started"; evalRunId: string; evalName: string }
  | { type: "eval.completed"; evalRunId: string; verdict: string; summary: string; criteriaResults: unknown[] }
  | { type: "eval.feedback_injected"; evalRunId: string; feedback: string };
```

## UI mapping

Chat Workspace:

```txt
Eval started/completed cards
Needs revision cards
Feedback injected cards
Disable/change/add eval actions
```

Initialization Page:

```txt
Select evals before starting a run
Add new eval from task context
```

Diff / PR Review:

```txt
Show eval results next to the diff
Block approval if required evals fail
```

Agent Rules:

```txt
Manage persistent evals and default bindings
```

Run History:

```txt
Show eval outcomes, iterations, failures, and quality trends
```

## Recommended MVP

Start with:

```txt
Markdown rubric evals
Command evals
Diff/path evals
Eval bindings to repo/environment
Eval results in chat, PR review, and history
```

Add custom evaluator tools and scheduled eval suites later.
