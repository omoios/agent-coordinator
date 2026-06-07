# Session progress — ACP local stack + omp primary + userId threading (2026-06-07)

> Branch `integration/known-gaps-7`. All commits pushed. This session took the S6
> "Real CodingAgent" cutover from ~80% to a **working, pure-ACP local stack with omp
> as the primary agent**, then began threading authenticated identity end-to-end.

## What shipped (in order, all on origin)

| Commit | What |
|---|---|
| `e0e6a7a` | Fixed local-process sandbox: absolute spawn path, honor caller `sandboxId`, run==session handshake → e2e reaches `ready` |
| `0ca2d6a` | Architecture drift audit + local-run runbook (docs) |
| `23edb59` | `FakeControlPlane.prompt` / `promptThenDropMidStream` → bridge-path local e2e green (reconnect-resume) |
| `71a3911` | Sprint tracker + AGENTS.md S6 status (PLANNED → ~80%); `harness-discovery` workflow |
| `89bada0` | **ACP sandbox runtime** (`startAcpSandbox`) — replaces the bridge protocol with pure ACP; `wrapCodingAgent` adapter |
| `a0eb393` | **`AcpControlPlane`** — local twin of the SessionDO's ACP mode (node WS server + `CfWsFrameTransport` + `createAcpDoSandboxRuntime`) |
| `6beb285` | `FrameTap` on `AcpControlPlane` + `acp-json-trace` script |
| `a1ec594` | **Swappable ACP harness** (`acp-harness.ts`, `acp-registry`, `tapAcpTransport`) — point at any ACP binary |
| `9c787fe` | **omp as primary** — ACP `authenticate` + model selection via `setSessionConfigOption` (Zed parity) |
| `3737678` | omp primary model → `zai/glm-5-turbo` (verified real reply) |
| `8d9e2b7` | Accurate e2e banner (real agent omp, not opencode) |
| `0b0973a` | **userId via ACP `_meta`** — router surfaces `_meta` to `runAgent` (innermost seam) |
| `c424502` | **`AcpAgent` stamps `_meta.userId`** on prompts (step 2 outward) |
| _(pending)_ | `buildAcpAgent`/sandbox-runtime/harness thread `userId` (`RUN_USER_ID`/`--user`); compact tap surfaces `_meta` |

## State of the local stack (proven this session)

- **One-command, start-to-finish, real agent, zero cloud:** `npx tsx scripts/local-acp-process-e2e.ts`
  → control plane → spawn sandbox process → omp acp + `zai/glm-5-turbo` → real model over ACP/WS → mid-stream drop + reconnect-resume → clean teardown.
- **CI-safe full stack (fakes):** `npm run test:node` — **26 tests** across spawn/handshake, ACP sandbox, control plane, reconnect, and userId-`_meta`.
- **Raw ACP inspector, any agent:** `npx tsx scripts/acp-harness.ts <omp|opencode|--cmd "…"> [--compact] [--model …] [--user …]`.

### Primary agent
`omp acp` + `zai/glm-5-turbo`, set in `src/lib/agent/acp-registry.ts` (`DEFAULT_ACP_AGENT`, `ACP_AGENTS.omp`). Overridable per-run via `ACP_AGENT` / `ACP_MODEL` env (and `--model`/`--cmd` in the harness). omp needs ACP `authenticate` + an explicit model (`setSessionConfigOption`) — both wired; that's what Zed does that a headless client must replicate.

## Identity threading (frontend userId → omp) — progress

The trust rule: **userId is authenticated once at `resolveContext()` in the Worker; the control plane stamps it downstream; the agent never derives it.** Carrier = ACP `_meta` per turn (+ `AgentRunContract.metadata` for the run owner).

```
[✓] AcpRouter.runAgent        ← _meta.userId surfaced            (0b0973a)
[✓] AcpAgent.prompt           → stamps _meta.userId              (c424502)
[✓] buildAcpAgent + sandbox   → RUN_USER_ID env → AcpAgent({userId})   (this commit)
                                 proven on the wire to real omp: session/prompt _meta={"userId":"u_42"}
[ ] DO doSpawn                → inject resolveContext().userId into env + AgentRunContract.metadata
[ ] dynamic per-message       → control-plane prompt _meta → sandbox runAgent.meta → wrapCodingAgent → inner AcpAgent
[ ] frontend                  → already authenticated; resolveContext owns it (verify end-to-end)
```

Each hop is proven by a small assertion before moving outward (`test/node/acp-meta-userid.e2e.test.ts`).

## Gotchas captured this session

- **`packages/acp-client` compiles to `dist`** (its `exports` point there); the node lane imports the built `dist`. Editing `src` needs `npm run build --prefix packages/acp-client` (fresh installs run it via `prepare`). Typecheck reads `src` and can pass while the runtime runs stale `dist`.
- omp's empty replies were **never auth** — they were the **model** (default `ollama-cloud/deepseek-v4-pro` had no creds). Select an authed model via `setSessionConfigOption`.
- The compact harness tap truncates frames at 120 chars; it now always appends `_meta=…` so identity is never clipped.

## Next step
Wire `DO doSpawn` to stamp `resolveContext().userId` into the sandbox env (`RUN_USER_ID`) + `AgentRunContract.metadata.userId`, then verify a real frontend sign-in carries through. (Contract `doSpawn` wiring is itself a tracked follow-up in `src/contracts/agent-run-contract.ts`.)
