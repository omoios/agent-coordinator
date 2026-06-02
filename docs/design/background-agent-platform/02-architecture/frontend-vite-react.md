# Frontend Architecture: Vite + React

## Main surfaces

- Chat Workspace
- Initialization Page
- Diff / PR Review
- Agent Rules / Environment
- Run History
- API Keys
- Model Provider Keys
- Tenant Settings

## Event-driven UI

The UI should render `AgentEvent` objects rather than hardcoded chat messages.

```txt
agent.message.delta
tool.started
tool.completed
command.output
diff.created
approval.required
eval.completed
pr.opened
run.completed
```

## State

Start simple:

- active tenant
- selected repo
- selected environment
- selected model route
- active run
- active event stream
- chat session
- context panel state

## Risks

- Chat can hide important safety state.
- Tool cards can become noisy.
- Streaming reconnection needs deliberate handling.
- Context panel must not reveal unauthorized data.
