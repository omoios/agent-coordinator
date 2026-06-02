# Multi-Tenant Control Plane

The control plane is the trusted system. It owns tenancy, authorization, policy, GitHub installation access, secrets, environment profiles, agent runs, event streams, audit logs, and billing.

The sandbox is not trusted to decide what it is allowed to do. It receives a narrow run contract created by the control plane.

## High-level shape

```txt
User / API Client
  -> Control Plane API
    -> Tenant Resolver
    -> Policy Engine
    -> Secret Resolver
    -> Environment Resolver
    -> Run Orchestrator
    -> Event Stream
    -> Audit Log
  -> Sandbox Provider
    -> Agent Runtime
```

## Tenant boundaries

Use multiple isolation layers:

```txt
Database isolation:
  every row has tenant_id

Application isolation:
  every query is tenant-scoped

Secret isolation:
  tenant-specific encryption context

Sandbox isolation:
  one tenant/run per sandbox

GitHub isolation:
  per-tenant GitHub App installations

Event isolation:
  run streams require tenant + run authorization

Billing isolation:
  every run attributed to tenant
```

## Core data objects

```txt
tenants
users
tenant_memberships
teams
team_memberships
api_keys
api_key_scopes
github_installations
repositories
repository_permissions
environment_profiles
secrets
secret_versions
policies
preferences
skills
eval_definitions
agent_runs
agent_run_events
agent_artifacts
agent_run_approvals
audit_logs
```

## Run contract

Every sandbox should start from a signed run contract.

```ts
type AgentRunContract = {
  runId: string;
  tenantId: string;
  repoId: string;
  githubInstallationId: string;

  task: string;

  environmentId: string;
  environmentProfileVersion: number;

  git: {
    cloneUrl: string;
    baseBranch: string;
    workingBranch: string;
    canPush: boolean;
    canOpenPr: boolean;
  };

  model: {
    mode: "platform_openai" | "tenant_byok" | "proxy";
    provider: "openai" | "anthropic" | "openrouter" | "local";
    model: string;
    modelProxyUrl?: string;
  };

  policy: {
    allowedPaths: string[];
    blockedPaths: string[];
    allowedCommands: string[];
    blockedCommands: string[];
    networkPolicy: "none" | "allowlist" | "open";
    maxRuntimeSeconds: number;
    requireApprovalFor: string[];
  };

  preferences: Record<string, unknown>;
  evals: string[];
  secretRefs: string[];
};
```

## Agent run flow

```txt
1. User/API key starts run.
2. Control plane resolves tenant and actor.
3. Control plane verifies repo access.
4. Control plane resolves environment, policies, preferences, evals, and allowed secrets.
5. Control plane creates agent_run row.
6. Control plane creates short-lived run token.
7. Sandbox provider launches runtime.
8. Agent connects outbound to control plane.
9. Agent fetches run contract and runtime tokens.
10. Agent streams events.
11. Control plane persists events and forwards them to UI.
12. Run completes, fails, or waits for approval.
```

## API keys

Platform API keys should allow customers to spawn and manage agents.

Example scopes:

```txt
agents:runs:create
agents:runs:read
agents:runs:cancel
repos:read
evals:run
evals:create
environments:read
secrets:read-metadata
```

API keys should support:

```txt
allowed repos
allowed environments
allowed agent modes
IP allowlist
rate limits
expiration
created_by attribution
```

## Approvals

Approval gates should be first-class.

```txt
Read repo: allowed
Create branch: allowed
Edit files in sandbox: allowed
Run safe commands: allowed
Push branch: maybe allowed
Open draft PR: maybe allowed
Open ready PR: approval required
Access production secrets: approval required
Run destructive command: approval required
Merge PR: unsupported initially
```

## Minimal v1

Start with:

```txt
Tenant
  -> Users
  -> API keys
  -> GitHub installations
  -> Repositories
  -> Environment profiles
  -> Secrets
  -> Agent runs
  -> Agent events
  -> Artifacts
  -> Audit logs
```

Add teams, complex inheritance, and advanced permissions after the org/repo/environment model works.
