# User Pain, Before State, After State

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Internal Platform / DevEx Teams

### Before

- Developers use random local agents.
- Security has no single place to audit AI activity.
- CI failures generate constant noise.
- Repo setup differs wildly.
- Model spend is not attributable.
- Teams ask for agent automation but platform teams cannot govern it.

### After

- Agents are spawned through a governed control plane.
- Every run has tenant, repo, environment, policy, budget, trace, and actor.
- Platform teams define safe defaults.
- Security can inspect and revoke.
- CI repair and environment setup become standardized workflows.

## API-first Devtool Companies

### Before

- They want to embed agent features.
- They do not want to build sandboxing, GitHub, LiteLLM, event streams, evals, and PR flows.
- They need structured status events and webhooks.

### After

- Their backend calls your API.
- They receive a run ID, stream, and webhook updates.
- Their product can show agent progress without owning the full infra.

## Agencies and Consultants

### Before

- Each client repo is different.
- Setup docs are stale.
- Work evidence is scattered.
- Cross-client separation is risky.
- Reports are manual.

### After

- Each client has isolated tenants, secrets, logs, policies, and run history.
- Agents generate architecture docs, PRs, and reports.
- Consultants can show traceable evidence of work.

## Security Engineers

### Before

- They worry about raw secrets in sandboxes.
- They worry about prompts containing private code.
- They cannot see what agents did.

### After

- Sandboxes use short-lived credentials.
- LiteLLM virtual keys isolate model access.
- Logs are redacted.
- Every approval, command, and PR is auditable.
