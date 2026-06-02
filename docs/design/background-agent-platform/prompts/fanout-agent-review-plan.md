# Prompt: Fan-Out Agent Review Plan

Use multiple specialist agents if available.

## Agent 1: Frontend Reviewer

Review React/Vite UI, routes, state, chat workspace, and page flows.

## Agent 2: Backend Reviewer

Review API routes, auth, tenant resolution, key handling, and DB boundaries.

## Agent 3: Data Reviewer

Review Postgres/D1 usage, schema ownership, migrations, and storage boundaries.

## Agent 4: Security Reviewer

Review API keys, secrets, auth, sandbox assumptions, redaction, and audit.

## Agent 5: Agent Runtime Reviewer

Review sandbox/controller/runtime integration points.

## Agent 6: Product Reviewer

Review actor fit, UX gaps, page flows, demoability, and missing states.

## Coordinator output

Merge all findings into:

`docs/design/agent-architecture-review/final-report.md`
