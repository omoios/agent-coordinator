# Environments and Docker Images

For background coding agents, environment setup is part of the product. A repo is not enough. An agent run should target:

```txt
Repo + Environment Profile + Secrets + Policies + Preferences + Evals
```

## Repo Environment Profile

A repo environment profile captures how to make a repo runnable for agents.

```txt
Repo Environment Profile
  repo
  environment name
  base image
  package manager
  install commands
  setup commands
  test commands
  lint commands
  build commands
  start commands
  required services
  required secrets
  generated mock files
  validation status
  snapshot/image id
  last verified commit
```

## Automatic setup discovery

Use a special agent mode:

```txt
Environment Setup Agent
```

Its job is to make the repo runnable.

Flow:

```txt
Repo checkout
  -> inspect README, package files, Makefiles, Dockerfile, workflows, env examples
  -> propose setup plan
  -> run setup in clean sandbox
  -> repair failures
  -> verify tests/build/lint
  -> save profile
  -> create snapshot/cache if possible
```

## Three setup roles

```txt
Environment Detective
  reads repo and proposes setup plan

Environment Builder
  executes setup and repairs failures

Environment Verifier
  independently checks whether the profile is reliable
```

## Example profile

```json
{
  "name": "default",
  "baseImage": "node:22-bookworm",
  "packageManager": "pnpm",
  "commands": {
    "install": ["corepack enable", "pnpm install"],
    "test": ["pnpm test"],
    "lint": ["pnpm lint"],
    "build": ["pnpm build"],
    "start": ["pnpm dev"],
    "smoke": []
  },
  "services": [
    {
      "name": "postgres",
      "image": "postgres:16"
    }
  ],
  "requiredSecrets": [
    {
      "name": "DATABASE_URL",
      "required": true,
      "fallbackMock": "postgres://app:app@localhost:5432/app_test"
    }
  ],
  "validation": {
    "status": "passing",
    "lastVerifiedCommit": "abc123",
    "passingCommands": ["pnpm test", "pnpm build"]
  }
}
```

## Environment issues

Setup agents should produce structured issues.

```ts
type EnvironmentIssue =
  | { type: "missing_secret"; secretName: string; blocking: boolean; suggestedFix: "add_secret" | "use_mock" }
  | { type: "missing_service"; service: string; suggestedDockerImage?: string }
  | { type: "network_blocked"; domain: string; reason: string }
  | { type: "missing_dependency"; name: string; installCommand: string }
  | { type: "unknown_command"; command: string; alternative?: string };
```

UI actions:

```txt
Add secret
Use mock service
Skip specific check
Edit command
Approve generated file
Repair environment
```

## Base Docker images

Users should be allowed to set a base Docker image, but it should be wrapped in an environment profile.

There are three approaches.

### Option 1: Your base image + user setup layer

Best for v1.

```txt
Your trusted agent image
  + user setup commands
  + repo checkout
  + runtime secrets
```

Pros:

```txt
simple
predictable
safer
fast to build
```

### Option 2: User base image + your agent layer

Useful when repos need specific OS/runtime dependencies.

```txt
Customer base image
  + your agent runtime
  + run contract
  + repo checkout
  + runtime secrets
```

Generated Dockerfile pattern:

```dockerfile
ARG USER_BASE_IMAGE=node:22-bookworm
FROM ${USER_BASE_IMAGE}

USER root

RUN apt-get update && apt-get install -y --no-install-recommends \
    git curl bash ca-certificates jq ripgrep \
    && rm -rf /var/lib/apt/lists/*

RUN useradd -m -s /bin/bash agent || true

COPY agent-runtime /opt/agent-runtime
RUN chmod +x /opt/agent-runtime/start

WORKDIR /workspace
USER agent

ENTRYPOINT ["/opt/agent-runtime/start"]
```

### Option 3: agent sidecar + workspace container

Best long term.

```txt
Sandbox
  Agent Runtime Container
    talks to control plane, model proxy, event stream

  Workspace Container
    user base image, repo checkout, tests/builds/dev server
```

This keeps your agent process stable while the user's environment can vary widely.

## Image safety

When users provide images:

```txt
pin by digest
scan image
reject privileged containers
no host mounts
no shared tenant sandboxes
restricted network egress
runtime-only secrets
clean up after run
```

Avoid unpinned tags in production:

```txt
Bad: node:latest
Better: node:22-bookworm@sha256:...
```

## Minimal data model

```txt
repo_environment_profiles
  id
  tenant_id
  repo_id
  name
  base_image
  setup_instructions_md
  install_commands
  test_commands
  lint_commands
  build_commands
  start_commands
  required_secrets
  services_json
  generated_files_json
  status
  last_verified_commit
  last_verified_at

environment_setup_runs
  id
  tenant_id
  repo_id
  profile_id
  status
  logs_artifact_id
  proposed_changes_json
  created_at

environment_issues
  id
  tenant_id
  setup_run_id
  issue_type
  payload_json
  status
```
