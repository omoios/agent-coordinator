# Sandbox Provider Adapter — Implementation Plan

## Status: ⚠️  Pre-Implementation (Design Complete)

**Build status**: ~0% done. Modal is hardwired throughout `session-do.ts`. No `SandboxProvider` interface, no signed `AgentRunContract`, no Agent Controller, no full lifecycle.

### Documents

| # | Document | Coverage |
|---|----------|----------|
| 1 | [Surface Mapping](01-surface-mapping.md) | All sandbox surfaces: DO spawn path, Modal adapter, lifecycle states, command channel |
| 2 | [Flow Analysis](02-flow-analysis.md) | Spawn, send command, stop, destroy, heartbeat flows |
| 3 | [Gap Analysis](03-gap-analysis.md) | 6 verified gaps with severity, root cause, fix direction |
| 4 | [Scoring](04-scoring.md) | 7 criteria, current score, target 9.5+ |
| 5 | [Design & Roadmap](05-design-and-roadmap.md) | Design decisions, wave plan (adapter first → contract → lifecycle), effort |
| 6 | [Parallelization & Coordination](06-parallelization.md) | What can run in parallel with other subsystems |

### TL;DR

1. ❌ **SandboxProvider interface** — `create/sendCommand/stop/destroy/getStatus` interface. Modal adapter. **Slice 7**
2. ❌ **Signed AgentRunContract** — Zod schema exists in the `agent-run-contract` skill but is not in `src/lib`, not built/signed/verified
3. ❌ **Full sandbox lifecycle** — Only running/completed/failed/timed_out states exist; missing `queued`→`allocating`→`booting`→`awaiting_approval`→`cleanup_pending`→`destroyed`
4. ❌ **Command channel approvals** — Missing `approve`/`reject`/`run_command` commands
5. ❌ **Agent Controller** — No centralized heartbeat monitor, orphan cleanup, lifecycle transitions
6. ❌ **Warm/snapshot/restore** — Endpoints exist in Modal, completely unwired from control plane

**Design refs**: `docs/design/background-agent-platform/05-sandboxes-and-agent-controller/provider-adapters.md`, `05-sandboxes-and-agent-controller/agent-controller.md`, `05-sandboxes-and-agent-controller/sandbox-lifecycle.md`, `05-sandboxes-and-agent-controller/command-channel.md`, `12-data-models/run-contracts.md`
