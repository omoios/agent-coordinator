# Background Agent Architecture Pack

This bundle summarizes the architecture direction for a multi-tenant background coding-agent product.

It is intentionally located under:

```txt
docs/design/background-agent-architecture-pack/
```

Use it as planning context for a design agent, coding agent, or architecture-review agent without letting that agent scatter files across the rest of the repository.

## Contents

- `00-executive-summary.md` - high-level product and architecture summary.
- `01-product-pages.md` - the five core product pages and what each page owns.
- `02-multi-tenant-control-plane.md` - tenant, repo, environment, secret, run, and policy architecture.
- `03-agent-runtime-and-providers.md` - embedded agent runtime, provider abstraction, Docker, Modal, Daytona, and messaging.
- `04-secrets-byok-and-preferences.md` - runtime key delivery, BYOK, model proxy, and user preference resolution.
- `05-environments-and-docker-images.md` - repo environment profiles, auto-detected setup, snapshots, and custom Docker images.
- `06-storage-memory-policies-skills.md` - storage architecture for policies, memories, skills, artifacts, and run history.
- `07-evals.md` - user-defined eval registry, rubric evals, command evals, and per-run eval attachment.
- `08-build-roadmap.md` - suggested order of implementation so the system stays demoable.
- `prompts/codebase-architecture-review-prompt.md` - prompt to give an agent for repo-wide architecture understanding and report generation.
- `prompts/fanout-agent-plan.md` - optional fan-out plan for multiple specialist agents.
- `templates/architecture-report-template.md` - output template for the reviewing agent.

## Recommended use

1. Extract this zip at the root of your repository.
2. Confirm it created `docs/design/background-agent-architecture-pack/`.
3. Give the prompt in `docs/design/docs/design/background-agent-architecture-pack/prompts/codebase-architecture-review-prompt.md` to a coding or design agent.
4. The agent should inspect the repo in read-only mode and create review docs only under `docs/design/agent-architecture-review/`.
5. The agent should not modify source code, app files, configuration files, database schemas, package files, or generated artifacts outside `docs/design/agent-architecture-review/`.

## Important framing

The goal is not to produce implementation-specific code changes immediately. The goal is to help an agent understand the current system, compare it against the intended architecture, and identify mismatches, risks, missing abstractions, and simplification opportunities.

This pack is designed to keep the codebase clean: architecture context lives in `docs/design/background-agent-architecture-pack/`, and generated review output lives in `docs/design/agent-architecture-review/`.
