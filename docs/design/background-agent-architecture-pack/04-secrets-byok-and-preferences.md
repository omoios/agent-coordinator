# Secrets, BYOK, and Preferences

Secrets, model keys, GitHub credentials, and user preferences should be resolved by the control plane and supplied to the agent at runtime through a narrow, auditable mechanism.

## Universal runtime pattern

```txt
Tenant secret store
  -> run-specific secret resolver
  -> provider-specific injection
  -> agent reads normalized env/contract
  -> agent reports only secret refs, never values
```

## Do not bake secrets into images

Avoid putting any of these in Dockerfiles, image layers, snapshots, or logs:

```txt
OPENAI_API_KEY
ANTHROPIC_API_KEY
GITHUB_TOKEN
DATABASE_URL
provider API keys
tenant secrets
platform API keys
```

## Prefer a model proxy

Instead of giving sandboxes raw OpenAI or tenant BYOK keys, give them a run-scoped model proxy token.

```txt
Agent Sandbox
  -> Model Proxy
  -> OpenAI / Anthropic / OpenRouter / Tenant BYOK provider
```

This lets the platform enforce:

```txt
tenant limits
model limits
usage metering
redaction
fallback providers
audit logging
BYOK later without changing the agent runtime
```

## Two-stage secret delivery

Stage 1: provider bootstrap

```txt
RUN_TOKEN
CONTROL_PLANE_URL
RUN_ID
```

Stage 2: just-in-time runtime fetch

```http
POST /internal/agent-runs/{runId}/bootstrap
Authorization: Bearer RUN_TOKEN
```

Response shape:

```json
{
  "runContract": {},
  "model": {
    "mode": "proxy",
    "baseUrl": "https://api.yourapp.com/model-proxy",
    "token": "model_proxy_run_abc"
  },
  "github": {
    "token": "short_lived_github_installation_token"
  },
  "preferences": {},
  "policies": [],
  "skills": []
}
```

## Docker injection

Development version:

```bash
docker run --rm \
  --env RUN_TOKEN="$RUN_TOKEN" \
  --env CONTROL_PLANE_URL="https://api.yourapp.com" \
  --env MODEL_PROXY_TOKEN="$MODEL_PROXY_TOKEN" \
  your-agent-image:latest
```

Better version:

```bash
docker run --rm \
  --mount type=bind,source=/secure/run-123/bootstrap.json,target=/run/agent/bootstrap.json,readonly \
  --env AGENT_BOOTSTRAP_PATH="/run/agent/bootstrap.json" \
  your-agent-image:latest
```

## Modal injection

Recommended pattern:

```txt
Modal function starts with stable bootstrap secret or run_id
  -> calls control plane
  -> fetches run contract and run-scoped tokens
  -> starts agent runtime
```

Avoid creating a new permanent Modal secret for every run unless necessary.

## Daytona injection

Recommended pattern:

```txt
Daytona sandbox starts with RUN_TOKEN and CONTROL_PLANE_URL
  -> agent fetches remaining runtime data from control plane
  -> tokens are short-lived and run-scoped
```

Snapshots should contain dependencies and setup state, not live API keys.

## Preferences

Preferences should be resolved just like policies.

```txt
Platform defaults
  -> tenant/org preferences
  -> team preferences
  -> repo preferences
  -> environment preferences
  -> user preferences
  -> session overrides
```

Example resolved preference object:

```json
{
  "codingStyle": {
    "preferSmallDiffs": true,
    "avoidLargeRefactors": true
  },
  "prStyle": {
    "defaultDraftPr": true,
    "includeRiskSection": true,
    "includeTestPlan": true
  },
  "agentBehavior": {
    "askBeforeAddingDependencies": true,
    "askBeforeTouchingMigrations": true,
    "autoRunTests": true
  },
  "commands": {
    "preferredTestCommand": "pnpm test",
    "preferredLintCommand": "pnpm lint"
  }
}
```

Render them for the prompt as concise instructions:

```md
## Active Preferences

- Prefer small, reviewable diffs.
- Open draft PRs unless explicitly told otherwise.
- Ask before adding dependencies.
- Use `pnpm test` as the default test command.
- Include risk and test plan sections in PR descriptions.
```

## Secret safety checklist

```txt
Never put API keys in Dockerfile ENV.
Never put API keys in image layers.
Never put API keys in snapshots.
Never put API keys in run events.
Never print env vars in terminal logs.
Redact known secret values and secret-looking strings.
Use short-lived GitHub installation tokens.
Prefer model proxy tokens over raw model provider keys.
Expire run tokens quickly.
Destroy or revoke tokens when run ends.
```
