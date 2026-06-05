# Actor Map

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

Bias means confidence that this actor matters for the platform. The truth may differ after user research.

| Actor | Bias | Before state | Desired after state |
|---|---:|---|---|
| Internal Platform / DevEx Team | 9.5 | Many repos, inconsistent automation, weak AI governance | Governed agent rollout with policies, budgets, logs |
| API-first Devtool Company | 9 | Wants agent features but not sandbox/GitHub/model infra | One API call to spawn governed agents |
| Agency / Consultant | 8.5 | Many messy client repos, weak separation, slow onboarding | Tenant-separated client workspaces and agent reports |
| Security Engineer | 10 | Fear of secrets leaking into logs, prompts, PRs, sandboxes | Short-lived credentials, redaction, audit, revocation |
| Developer Backend User | 10 | Needs to spawn agents from their own app/server | Scoped API key, webhooks, event streams |
| Engineering Manager | 9 | Cannot track AI work quality or cost | Run history, evals, approvals, cost views |
| CI/CD System | 9 | Failed builds require human triage | CI failure can spawn a fix agent |
| Agent Sandbox | 10 | Needs runtime instructions and safe credentials | Receives only run-scoped contract and tokens |
| LiteLLM Gateway | 9 | Needs model keys, routing context, and budgets | Central model gateway and usage attribution |
| GitHub App | 10 | Needs repo-scoped access | Short-lived installation tokens |
| Enterprise Admin | 8 | Needs org-wide control and audit | API key governance and tenant policies |
| QA Engineer | 8 | Bug reproduction and test generation are tedious | Test-agent workflows and reports |
| DevOps/SRE | 8 | Environment drift and incidents are painful | Controlled read-only investigation and fix PRs |
| Product Manager | 7 | Needs repo understanding without code spelunking | Architecture summaries and status reports |
| Solo Developer | 8 | Chores and context switching | Quick draft PRs and explanations |
| Future Plugin Developer | 5 | Wants extension surface | Tool/skill API later |

## Most underserved high-benefit actors

1. Internal Platform / DevEx Teams
2. API-first Devtool Companies
3. Agencies / Consultants

These actors care more about infrastructure, API keys, tenant isolation, audit, and orchestration than ordinary individual coding-agent users.
