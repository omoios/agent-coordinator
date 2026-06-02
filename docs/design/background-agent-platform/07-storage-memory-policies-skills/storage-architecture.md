# Storage Architecture

## Stores

```txt
Postgres:
  metadata, runs, keys, policies, evals, audit

D1:
  chat sessions, messages, UI conversation state

Object storage:
  logs, patches, diffs, screenshots, bundles

Vector index:
  semantic recall over memory, docs, summaries

Secret vault:
  provider keys and sensitive values

Sandbox disk:
  ephemeral repo checkout
```

## Virtual filesystem

Expose agent-readable context as:

```txt
/workspace
/policies
/memories
/skills
/runs
/artifacts
```

The agent sees a file-like interface. The control plane decides where data actually lives.
