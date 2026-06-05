# Initialization / Start Page

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Purpose

A simple starting surface for a new task.

## Layout

```txt
┌────────────────────────────────────────────────────┐
│ What would you like the agent to do?               │
│ ┌────────────────────────────────────────────────┐ │
│ │ Fix failing tests in the selected repo...      │ │
│ └────────────────────────────────────────────────┘ │
│ Repo ▼ Environment ▼ Model Route ▼                 │
│                                                    │
│ Suggested tasks:                                   │
│ [Fix CI] [Review PR] [Explain Repo] [Add Feature]  │
│ [Set up environment] [Generate architecture docs]  │
│                                                    │
│ Recent repos                                       │
│ Recent runs                                        │
└────────────────────────────────────────────────────┘
```

## Must-have features

- Central task bar
- Repo picker
- Environment status
- Suggested task chips
- Recent repos
- Recent runs
- Route into chat workspace

## Missing if skipped

- Users may not know what to ask.
- Users may start runs without a working environment.
- Product may feel blank.
