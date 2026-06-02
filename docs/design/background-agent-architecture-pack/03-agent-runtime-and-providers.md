# Agent Runtime and Sandbox Providers

The embedded coding agent should be launched through a provider abstraction. The control plane should not care whether the runtime is local Docker, Modal, Daytona, Kubernetes, ECS, Fly Machines, or another provider.

## Provider abstraction

```ts
interface SandboxProvider {
  createRunSandbox(input: CreateSandboxInput): Promise<SandboxHandle>;
  sendCommand(handle: SandboxHandle, command: AgentCommand): Promise<void>;
  streamEvents(handle: SandboxHandle): AsyncIterable<AgentEvent>;
  stopSandbox(handle: SandboxHandle): Promise<void>;
  destroySandbox(handle: SandboxHandle): Promise<void>;
}
```

Provider implementations:

```txt
DockerSandboxProvider
ModalSandboxProvider
DaytonaSandboxProvider
KubernetesSandboxProvider
```

## Embedded agent runtime

Inside the sandbox, run a small agent runtime process.

```txt
agent_runtime
  -> loads bootstrap env
  -> connects to control plane
  -> fetches run contract
  -> clones repo
  -> loads policies, memories, skills, preferences
  -> starts model/tool loop
  -> runs tools and commands
  -> streams events
  -> exits cleanly
```

The runtime should not own tenancy or broad authorization. It should only follow the run contract.

## Recommended provider sequence

```txt
Phase 1: Local Docker provider for development
Phase 2: Daytona or Modal provider for hosted execution
Phase 3: Kubernetes/ECS/Fly provider if you need deeper control
```

## Docker provider

Docker is the best place to debug the architecture first.

```txt
POST /agent-runs
  -> create DB run
  -> create short-lived run token
  -> docker run your-agent-image
  -> pass RUN_TOKEN and CONTROL_PLANE_URL
  -> agent connects outbound
  -> stream events back
```

Use runtime env vars or mounted files for bootstrap data. Do not bake secrets into the image.

## Modal provider

Modal is a good fit for serverless-style sandboxes, custom images, queues, functions, volumes, and Python-friendly infrastructure.

Recommended pattern:

```txt
Modal function/sandbox starts
  -> receives run_id or short bootstrap token
  -> authenticates to control plane
  -> fetches run contract
  -> starts agent runtime
  -> streams events back
```

Use Modal secrets for stable bootstrap values only. Prefer fetching run-specific secrets just-in-time from the control plane.

## Daytona provider

Daytona is a good fit for managed development sandboxes and agent-oriented execution.

Recommended pattern:

```txt
Control Plane
  -> Daytona create sandbox
  -> inject RUN_TOKEN and CONTROL_PLANE_URL
  -> use prepared image/snapshot
  -> agent connects back
  -> run task
  -> delete or snapshot sandbox
```

Daytona snapshots can store installed dependencies and environment setup. Do not snapshot real API keys or tenant secrets.

## Secure messaging

Use outbound-only communication from the sandbox to the control plane at first.

```txt
Agent Sandbox
  -> opens WebSocket to Control Plane
  -> authenticates with short-lived run token
  -> receives commands
  -> streams events/logs/diffs back
```

Browser UI should talk to the control plane, not directly to the sandbox.

```txt
Browser UI
  <- SSE/WebSocket <- Control Plane
                    <- WebSocket <- Agent Sandbox
```

## Event model

```ts
type AgentEvent =
  | { type: "run.started"; runId: string }
  | { type: "agent.message.delta"; text: string }
  | { type: "tool.started"; name: string; callId: string; args: unknown }
  | { type: "tool.output"; callId: string; output: unknown }
  | { type: "command.output"; stream: "stdout" | "stderr"; text: string }
  | { type: "diff.created"; files: string[] }
  | { type: "eval.started"; evalRunId: string; evalName: string }
  | { type: "eval.completed"; evalRunId: string; verdict: string; summary: string }
  | { type: "approval.required"; approvalId: string; reason: string }
  | { type: "pr.opened"; url: string }
  | { type: "run.completed"; result: "success" | "failed" | "cancelled" };
```

Every event should include tenant/run/sequence metadata when stored.

## Run token

Use a narrow signed token.

```json
{
  "sub": "sandbox_run_123",
  "tenant_id": "tenant_abc",
  "run_id": "run_123",
  "sandbox_id": "sbx_456",
  "capabilities": ["events:write", "commands:read", "artifacts:write"],
  "exp": 1760000000
}
```

Rules:

```txt
short TTL
one run only
one sandbox only
no tenant-wide permissions
revoked when run is cancelled
rotated on retry
```
