# Optional Fan-Out Agent Plan

Use this if your coding-agent system supports multiple agents working in parallel.

## Goal

Run a coordinated, non-destructive architecture review of the codebase and produce Markdown documentation only under:

```txt
docs/design/agent-architecture-review/
```

The architecture context pack lives under:

```txt
docs/design/background-agent-architecture-pack/
```

## Non-negotiable write boundary

Specialist agents may read the entire repository, but they may only write under:

```txt
docs/design/agent-architecture-review/_agent-notes/
```

The final synthesizer may write the final review files under:

```txt
docs/design/agent-architecture-review/
```

No agent may modify source code, app files, package files, migrations, schemas, config files, env files, Docker files, or existing docs outside `docs/design/agent-architecture-review/`.

## Agent A: Repository Cartographer

Mission:

- Map the repository structure.
- Identify frameworks, apps, packages, services, jobs, API routes, DB/schema files, and UI pages.
- Produce a high-level system map.

Output:

```txt
docs/design/agent-architecture-review/_agent-notes/A-repo-map.md
```

## Agent B: Control Plane and Tenancy Reviewer

Mission:

- Identify tenant, user, team, API key, auth, repo, GitHub installation, and permission models.
- Look for tenant boundary risks.
- Look for places where queries or events are not tenant-scoped.

Output:

```txt
docs/design/agent-architecture-review/_agent-notes/B-control-plane-tenancy.md
```

## Agent C: Runtime and Provider Reviewer

Mission:

- Identify how agents are spawned or planned to be spawned.
- Look for Docker, Modal, Daytona, Kubernetes, local process, queues, jobs, event streams, and run contracts.
- Assess whether runtime execution is separated from control-plane logic.

Output:

```txt
docs/design/agent-architecture-review/_agent-notes/C-runtime-provider.md
```

## Agent D: Secrets, Environment, Storage, and Memory Reviewer

Mission:

- Identify how secrets, env vars, BYOK keys, preferences, repo environments, storage, memories, policies, and skills are represented.
- Look for plaintext secrets or unclear runtime injection.
- Identify what is durable vs ephemeral.

Output:

```txt
docs/design/agent-architecture-review/_agent-notes/D-secrets-storage-memory.md
```

## Agent E: UI and Product Flow Reviewer

Mission:

- Identify existing pages/components.
- Map current UI against the intended five pages:
  - Chat Workspace
  - Initialization Page
  - Diff / PR Review
  - Agent Rules / Environment
  - Run History
- Identify missing product surfaces.

Output:

```txt
docs/design/agent-architecture-review/_agent-notes/E-ui-product-flow.md
```

## Agent F: Final Synthesizer

Mission:

- Read all specialist notes.
- Cross-check against the codebase.
- Produce the final required docs:

```txt
docs/design/agent-architecture-review/00-overview.md
docs/design/agent-architecture-review/01-current-system-map.md
docs/design/agent-architecture-review/02-domain-model.md
docs/design/agent-architecture-review/03-control-plane-analysis.md
docs/design/agent-architecture-review/04-agent-runtime-analysis.md
docs/design/agent-architecture-review/05-tenancy-and-auth-analysis.md
docs/design/agent-architecture-review/06-secrets-and-runtime-config-analysis.md
docs/design/agent-architecture-review/07-storage-and-memory-analysis.md
docs/design/agent-architecture-review/08-ui-and-product-flow-analysis.md
docs/design/agent-architecture-review/09-risks-and-gaps.md
docs/design/agent-architecture-review/10-recommended-next-steps.md
docs/design/agent-architecture-review/11-questions-for-kevin.md
docs/design/agent-architecture-review/final-report.md
docs/design/agent-architecture-review/manifest.md
```

Rules:

- Do not assume specialist notes are correct.
- Cite files and modules when possible.
- Prioritize architectural clarity over exhaustive detail.
- Identify what works, what is iffy, and what should be fixed first.
- Keep all output contained under `docs/design/agent-architecture-review/`.
