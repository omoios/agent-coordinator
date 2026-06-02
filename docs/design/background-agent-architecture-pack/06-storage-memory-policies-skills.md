# Storage, Memory, Policies, and Skills

The agent needs storage that is durable, inspectable, tenant-scoped, and usable as a virtual filesystem.

## Storage layers

```txt
Postgres
  metadata, permissions, markdown files, versions, run events

Object Storage
  large logs, diffs, patches, screenshots, traces, archived workspaces

Vector Index
  semantic recall over memories, run summaries, policies, and skills

Ephemeral Sandbox Disk
  cloned repo, temporary files, generated patches

Secrets Vault
  provider keys, environment variables, GitHub tokens, registry creds
```

## Virtual agent filesystem

Give agents a filesystem-like view.

```txt
/workspace/                 ephemeral repo checkout
/policies/                  durable org/team/repo/environment rules
/memories/                  durable memories and summaries
/skills/                    reusable capabilities
/runs/                      prior run summaries and event replays
/artifacts/                 logs, diffs, screenshots, reports
/secrets/                   not directly browsable
```

Different path prefixes can map to different storage backends.

## Storage scopes

```txt
Platform scope
  default system skills and templates

Tenant/org scope
  company policies, default rules, approved tools

Team scope
  frontend/backend/team-specific rules

Repo scope
  AGENTS.md, repo setup, test commands, known issues

Environment scope
  staging/prod setup instructions and env-specific policies

User scope
  user preferences and private memories

Agent scope
  agent-specific learned behavior

Run scope
  one execution's logs, diffs, events, scratch notes
```

## Recommended virtual paths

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

## Database-backed markdown files

Use Postgres for policies, memories, small skills, and summaries.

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
```

## Object storage artifacts

Use object storage for large or immutable artifacts.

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

## Memory write model

Do not let the agent freely mutate shared memory.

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
  -> proposes memory candidates
  -> user/team approves or rejects
  -> approved memory becomes durable markdown
  -> vector index updates
```

## Memory candidates

```txt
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

## UI mapping

Chat Workspace:

```txt
show recalled memories
show active policies
show skills used
show memory candidate cards
```

Initialization Page:

```txt
show recent runs
show pinned policies
show available environments and skills
```

Diff / PR Review:

```txt
show run summary, diff, test output, evals, memory candidates
```

Agent Rules:

```txt
edit policies, skills, AGENTS.md-style instructions
```

Run History:

```txt
replay events
convert successful run lesson into memory
```
