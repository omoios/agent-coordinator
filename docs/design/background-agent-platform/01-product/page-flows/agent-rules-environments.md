# Agent Rules / Environment Settings Page

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Purpose

Configure repo-specific and inherited rules for how agents behave.

## Sections

- Permissions
- Allowed paths
- Blocked paths
- Environment setup
- Base Docker image
- Services
- Required secrets
- Model routes
- Evals
- Memory/policies
- Approval rules
- Network policy

## Missing if skipped

- Users cannot constrain agents.
- Agents fail repeatedly on setup.
- Model spend control is weak.
- Quality gates become manual.
