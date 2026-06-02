# Executive Summary

The product is a multi-tenant background coding-agent platform. Users connect GitHub, select repositories, configure environments/secrets/policies, and run coding agents that inspect code, make changes, run commands, open PRs, and stream their progress through a web UI.

The architecture should be split into two major layers:

```txt
Control Plane
  owns tenants, users, auth, API keys, GitHub installations, environments,
  secrets, preferences, policies, evals, run records, billing, audit logs,
  and event streams.

Agent Data Plane
  runs disposable, tenant-scoped sandboxes where the embedded coding agent
  checks out code, executes tools, calls model providers, runs tests, and
  streams events back to the control plane.
```

The most important architectural principle is that agent sandboxes should be disposable and narrow. They should receive a signed run contract, short-lived credentials, the selected environment profile, relevant preferences/policies, and only the secrets needed for that run.

## Core product loop

```txt
User connects GitHub
  -> selects repo
  -> selects or creates environment profile
  -> provides secrets and preferences
  -> starts agent run
  -> agent streams work/events
  -> evals and checks run
  -> user reviews diff/PR
  -> run history and memory are updated
```

## MVP direction

Start with a single `/chat` workspace page that feels like a coding-agent cockpit. It can use fake state and fake streaming first. The UI should be designed around the same event model that the real backend will eventually use.

The five major pages are:

1. Chat Workspace
2. Initialization / Start Page
3. Diff / PR Review Page
4. Agent Rules / Environment Page
5. Run History Page

The system should support future providers such as Docker, Modal, Daytona, Kubernetes, or other sandbox providers through a provider abstraction. The control plane should not care where the agent runs.

## Key abstractions

```txt
Tenant
Repository
GitHubInstallation
EnvironmentProfile
Secret
PreferenceProfile
PolicyFile
Skill
EvalDefinition
AgentRun
AgentRunEvent
Artifact
SandboxProvider
AgentRunContract
```

## Design goal

Build the platform so that the mock system and the real system share the same event, run, environment, and storage models. That way, fake demos become progressively real instead of being thrown away.
