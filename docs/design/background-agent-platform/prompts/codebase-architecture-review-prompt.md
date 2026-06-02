# Prompt: Codebase Architecture Review

You are reviewing this codebase against the design docs in:

`docs/design/background-agent-platform/`

Do not modify source code.

Allowed output folder:

`docs/design/agent-architecture-review/`

## Goals

1. Build a high-level architecture map.
2. Identify existing subsystems.
3. Compare current implementation to the intended platform architecture.
4. Identify gaps, risks, and confusing areas.
5. Recommend next complete-app slices.

## Do not

- install packages
- run migrations
- edit source files
- reformat code
- change configs
- modify existing docs outside the allowed output folder

## Output files

Create:

```txt
docs/design/agent-architecture-review/final-report.md
docs/design/agent-architecture-review/current-architecture.md
docs/design/agent-architecture-review/subsystem-map.md
docs/design/agent-architecture-review/gaps-and-risks.md
docs/design/agent-architecture-review/recommended-next-slices.md
```

## Review perspective

Focus on general architecture, not low-level implementation details.
