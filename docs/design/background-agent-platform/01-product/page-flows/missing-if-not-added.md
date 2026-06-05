# Things Missing If You Do Not Add Them

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## API key scopes

Without scopes, platform keys become dangerous master credentials.

## Run-scoped credentials

Without them, sandboxes require long-lived secrets.

## LiteLLM virtual keys

Without them, per-run model budgets, routing, and revocation are weak.

## Environment profiles

Without them, agents fail repeatedly on setup.

## Audit logs

Without them, you cannot answer who did what and why.

## Approval gates

Without them, users will not trust agents to touch real repos.

## Redaction

Without it, logs and prompts can become secret leaks.

## Event schema

Without it, UI and runtime become tightly coupled and messy.

## Cancellation semantics

Without them, stop buttons may not actually stop model calls, commands, or sandbox work.

## Artifact retention policy

Without it, storage and privacy become unclear.
