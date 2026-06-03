# Scoring — Sandbox Provider Adapter

## Criteria

| # | Criterion | Score | Evidence |
|---|-----------|-------|----------|
| 1 | **Spawn** — Can start a sandbox (currently works via Modal) | 7 | Spawning works via hardwired Modal path. No abstraction. |
| 2 | **Provider Abstraction** — SandboxProvider interface with Modal adapter | 0 | No interface. Modal hardwired throughout. |
| 3 | **Provider Swap** — A second provider can be added without DO changes | 0 | Adding Daytona/Kubernetes requires rewriting doSpawn. |
| 4 | **AgentRunContract** — Signed, verifiable contract passed to sandbox | 0 | Schema exists in skill. Not in src/lib. Not built/signed/verified. |
| 5 | **Lifecycle States** — Full state machine with 15 states | 3 | Only 4 of 15 states exist (running, completed, failed, timed_out). |
| 6 | **Command Channel** — Approve/reject/run_command commands | 3 | Start/cancel work. Approve/reject exist in approval model but not in command channel. |
| 7 | **Cleanup** — Credential revocation on sandbox destroy | 5 | LiteLLM key revoked on teardown. Run token and GitHub token have TTL but no explicit revoke. |

**Overall**: **2.6/10** (weighted: Provider Abstraction and Contract are the foundational gaps)

## Target: 9.5+

| Fix | Expected Delta |
|-----|----------------|
| SandboxProvider interface + Modal adapter | +3.0 |
| Signed AgentRunContract | +2.0 |
| Full lifecycle states | +1.0 |
| Command channel approvals | +0.6 |
| Credential revocation on cleanup | +0.5 |
| **Projected** | **~9.7/10** |
