# Demo Possibilities

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

Do not commit to one demo yet. These are viable directions.

## 1. Failed CI to draft PR

A failed workflow triggers an agent. The agent reads logs, patches code, reruns tests, and opens a draft PR.

## 2. Messy repo to verified environment profile

The environment agent inspects the repo, detects setup commands, finds missing services/secrets, validates tests, and saves a reusable profile.

## 3. One API call starts a governed run

A short backend snippet calls `POST /v1/agent-runs`. The UI opens a live run with streaming events, model usage, and diff status.

## 4. Multi-client tenant separation

Switch between Client A and Client B. Each has separate repos, secrets, policies, keys, and run history.

## 5. Secret-safe model gateway

The agent calls one LiteLLM URL with a run-scoped key. Raw BYOK keys never enter the sandbox.

## 6. Expensive planner and cheap workers

A premium model performs planning. Smaller models handle search and summarization. The trace shows cost and routing.

## 7. Eval catches bad PR

Tests pass, but a rubric eval catches a missing test plan or unrelated file change. The agent revises before PR creation.

## 8. Architecture review fan-out

Agents inspect frontend, backend, auth, database, deployment, and tests. They create Markdown docs and a final report.

## 9. Human approval checkpoint

The agent wants to add a dependency or touch a protected path. The UI pauses with policy source, reason, and approval options.

## 10. Memory improves second run

First run discovers repo quirks. Approved memory makes the second run faster and better.

## Questions for more demo ideas

- What task do users hate doing every week?
- What task is too small to assign but too annoying to ignore?
- What task becomes valuable when repeated across 20 repos?
- What evidence would convince a security engineer?
- What would an API-first customer embed in their own UI?
- What would a consultant show a client?
