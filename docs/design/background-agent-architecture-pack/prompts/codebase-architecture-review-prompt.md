# Prompt: Safe Codebase Architecture Review for Background Agent Platform

You are an architecture-review agent. Your job is to inspect this codebase and produce a general, non-implementation-specific understanding of the current architecture.

You are not here to refactor code, reorganize folders, install packages, modify schemas, rewrite components, or clean up implementation details. You are here to understand the system, compare it to the intended architecture described in the architecture pack, and produce Markdown documentation and a final report.

## Hard safety boundary

This is a read-mostly architecture review.

You may create or update files only under:

```txt
docs/design/agent-architecture-review/
```

Do not create, edit, delete, rename, move, format, lint-fix, or regenerate files anywhere else in the repository.

Specifically do not modify:

```txt
app/
src/
lib/
components/
server/
packages/
db/
drizzle/
migrations/
prisma/
public/
.github/
package.json
pnpm-lock.yaml
package-lock.json
yarn.lock
tsconfig.json
next.config.*
.env*
Dockerfile
docker-compose.*
```

Do not run commands that change the repo, such as formatters, linters with `--fix`, migrations, package installs, code generators, or build tools that emit files. Static read-only commands are okay, such as listing files, reading source files, grepping, and inspecting package metadata.

If you need to run a command and you are unsure whether it writes files, do not run it. Instead, explain what you would have run and continue with static analysis.

## Context

This repo is intended to become a multi-tenant background coding-agent platform.

The intended system includes:

- A multi-tenant control plane.
- GitHub integration.
- Tenant-scoped API keys.
- Tenant-scoped secrets and BYOK model credentials.
- Repo/environment configuration.
- Agent runs and event streams.
- Disposable sandboxed agent runtimes.
- Provider adapters such as Docker, Modal, Daytona, or Kubernetes.
- Agent storage for policies, memories, skills, run history, and artifacts.
- Optional evals/rubrics attached to runs.
- A chat-first UI for running and reviewing agent sessions.

Read the architecture pack first. It should be located at:

```txt
docs/design/background-agent-architecture-pack/
```

Focus especially on:

- `00-executive-summary.md`
- `01-product-pages.md`
- `02-multi-tenant-control-plane.md`
- `03-agent-runtime-and-providers.md`
- `04-secrets-byok-and-preferences.md`
- `05-environments-and-docker-images.md`
- `06-storage-memory-policies-skills.md`
- `07-evals.md`
- `08-build-roadmap.md`

## Primary objective

Create a clear architecture understanding of the current codebase.

Focus on:

1. What exists today.
2. How the current pieces connect.
3. What the implicit architecture appears to be.
4. Where the system already matches the intended architecture.
5. Where it diverges.
6. Where tenancy, secrets, runtime execution, storage, or provider boundaries are unclear.
7. What should be simplified or formalized next.

Avoid getting lost in line-by-line details unless a specific implementation detail creates an architectural risk.

## Output requirements

Create a new directory:

```txt
docs/design/agent-architecture-review/
```

Inside it, create these Markdown files:

```txt
00-overview.md
01-current-system-map.md
02-domain-model.md
03-control-plane-analysis.md
04-agent-runtime-analysis.md
05-tenancy-and-auth-analysis.md
06-secrets-and-runtime-config-analysis.md
07-storage-and-memory-analysis.md
08-ui-and-product-flow-analysis.md
09-risks-and-gaps.md
10-recommended-next-steps.md
11-questions-for-kevin.md
final-report.md
```

If using multiple specialist agents, they may write notes only under:

```txt
docs/design/agent-architecture-review/_agent-notes/
```

Also create a small manifest:

```txt
docs/design/agent-architecture-review/manifest.md
```

The manifest should list every file you created or edited. It should be the only place where you summarize filesystem changes.

## What each file should contain

### `00-overview.md`

High-level summary of what the codebase appears to be doing.

Include:

- Product purpose.
- Main architectural components.
- Main technologies used.
- Current maturity level.
- Biggest architectural uncertainty.

### `01-current-system-map.md`

Describe the current system structure.

Include:

- Directory/module map.
- Major services/components.
- Data flow.
- Control flow.
- External integrations.

Use Mermaid diagrams where useful.

### `02-domain-model.md`

Identify the domain objects that currently exist or are implied.

Look for concepts such as:

- Tenant
- User
- Team
- API key
- GitHub installation
- Repository
- Environment
- Secret
- Agent run
- Agent event
- Artifact
- Eval
- Policy
- Memory
- Skill

For each object, state:

- Exists clearly
- Exists partially
- Implied but missing
- Not present

### `03-control-plane-analysis.md`

Analyze the control-plane architecture.

Answer:

- What owns orchestration?
- Where are runs created?
- Where is authorization checked?
- Where are events stored and streamed?
- Where is GitHub access handled?
- Is there a clear separation between control plane and sandbox runtime?

### `04-agent-runtime-analysis.md`

Analyze the agent runtime.

Answer:

- Is there an embedded agent process?
- How is it launched?
- Does it run locally, in Docker, or through a provider?
- Does it receive a run contract?
- Does it stream structured events?
- Does it own too much responsibility?

### `05-tenancy-and-auth-analysis.md`

Analyze multi-tenancy.

Answer:

- Is every tenant-scoped row clearly scoped?
- Are API keys tenant-scoped?
- Are user roles clear?
- Are GitHub installations tenant-scoped?
- Could one tenant accidentally access another tenant's repo, secrets, or events?

### `06-secrets-and-runtime-config-analysis.md`

Analyze secrets, BYOK, runtime config, and preferences.

Answer:

- Where are secrets stored?
- Are secrets encrypted?
- Are secrets injected at runtime or stored in images/config?
- Is there a model proxy or are vendor keys passed directly?
- Are preferences resolved in a structured way?
- Are logs/events redacted?

### `07-storage-and-memory-analysis.md`

Analyze durable storage for agent policies, memories, skills, run history, and artifacts.

Answer:

- What is stored in DB?
- What is stored in object storage?
- What is ephemeral?
- Is there a virtual filesystem abstraction?
- Is memory writable by agents or approval-based?
- Are run events append-only?

### `08-ui-and-product-flow-analysis.md`

Analyze UI/product flow.

Answer:

- Is there a chat-first workflow?
- Are runs visible and replayable?
- Are tool calls, diffs, terminal output, evals, and approvals represented?
- Are environment setup and secrets visible to the user?
- Does the current UI match the intended five-page product shape?

### `09-risks-and-gaps.md`

List the biggest risks and gaps.

Group by category:

- Multi-tenancy
- Secrets
- Sandbox/runtime isolation
- GitHub access
- Provider abstraction
- Storage/memory
- Evals
- UI/product flow
- Operational reliability

For each risk, include:

```txt
Risk:
Impact:
Evidence:
Suggested direction:
```

### `10-recommended-next-steps.md`

Give a practical next-step plan.

Use three tiers:

```txt
Must fix before multi-tenant beta
Should fix soon
Can wait
```

Focus on architecture and sequencing, not exhaustive implementation.

### `11-questions-for-kevin.md`

List unresolved product/architecture questions.

Ask questions only when the answer materially affects architecture.

### `final-report.md`

A concise final report that can be shared with ChatGPT or another architect.

Include:

- Current architecture in one page.
- What is working.
- What feels iffy.
- Biggest mismatches with intended architecture.
- Highest-leverage next step.
- Suggested migration path.

## Suggested process

1. Read the architecture pack under `docs/design/background-agent-architecture-pack/`.
2. Map the repo structure with read-only inspection.
3. Identify framework, auth, DB, background jobs, API routes, and UI pages.
4. Identify existing domain objects.
5. Trace one user flow if possible:
   - login
   - choose repo
   - start agent task
   - run agent
   - stream output
   - store result
6. Trace one backend flow if possible:
   - API request
   - DB write
   - background job/sandbox execution
   - event persistence
   - UI read/stream
7. Compare the real codebase to the intended architecture.
8. Write docs only under `docs/design/agent-architecture-review/`.
9. Write the final report.
10. Write `manifest.md` listing created files.

## Fan-out option

If you can run multiple agents, split the work like this:

- Agent A: repo map and current system overview.
- Agent B: control plane, tenancy, auth, DB model.
- Agent C: agent runtime, sandbox/provider execution, event streaming.
- Agent D: secrets, environments, preferences, storage, memory.
- Agent E: UI/product flow and page architecture.
- Agent F: final synthesizer that merges the findings into the required docs.

Each specialist may write notes only into:

```txt
docs/design/agent-architecture-review/_agent-notes/
```

The final synthesizer should not blindly trust specialist reports. It should cross-check evidence against the codebase.

## Constraints

- Do not make source-code changes.
- Do not modify existing architecture-pack files.
- Do not expose secrets.
- Do not run destructive commands.
- Do not install dependencies unless explicitly approved by Kevin.
- Do not run migrations.
- Do not run formatters or linters in write/fix mode.
- Do not over-index on implementation details.
- Prefer architecture-level understanding and clear Markdown output.
- Be honest when something is unclear.

## Success criteria

The review is successful if a human can read `docs/design/agent-architecture-review/final-report.md` and understand:

- What this codebase currently is.
- How it is architected.
- Where it is fragile.
- How far it is from the intended multi-tenant background agent platform.
- What the next few architectural moves should be.

The review is also successful if the repository remains clean: all new review output is contained under `docs/design/agent-architecture-review/` and no source/application/config files are changed.
