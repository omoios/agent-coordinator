# Chat Workspace Page

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Purpose

The main coding-agent command center.

## Layout

```txt
┌──────────────────────────────────────────────────────────────────┐
│ Repo ▼ Branch ▼ Env ▼ Model ▼ Agent Mode ▼ Status                │
├───────────────┬───────────────────────────────┬──────────────────┤
│ History       │ Agent Thread                  │ Context          │
│               │                               │                  │
│ Recent runs   │ User messages                 │ Current repo     │
│ Sessions      │ Streaming agent output        │ Environment      │
│ Saved prompts │ Tool cards                    │ Changed files    │
│               │ Terminal logs                 │ Test status      │
│               │ Subagent cards                │ Model usage      │
│               │ Approval cards                │ Policies         │
│               │ Diff previews                 │ PR status        │
├───────────────┴───────────────────────────────┴──────────────────┤
│ Composer: ask the agent, attach issue/PR, choose quick commands    │
└──────────────────────────────────────────────────────────────────┘
```

## Must-have features

- Chat composer
- Streaming event renderer
- Repo/environment/model selector
- Tool cards
- Terminal output card
- Diff preview
- Approval card
- Stop run button
- Context panel
- History sidebar

## Missing if skipped

- Without tool cards, it feels like a chatbot.
- Without terminal logs, users cannot trust execution.
- Without stop controls, users fear runaway agents.
- Without context panel, users lose track of repo/env/model/policy.
