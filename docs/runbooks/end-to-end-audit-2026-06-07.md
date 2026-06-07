# End-to-End Audit — Can Kevin run it and see a reply? (2026-06-07)

**Branch:** `integration/known-gaps-7` · **Auditor ran everything below on this machine.**

## Bottom line

**Yes — Kevin can run a full message-in → reply-out round-trip locally TODAY, with ZERO cloud, in one command.** The fastest proven path streams a reply through the **real SessionDO + real Worker WS**, but the agent is a **FAKE echo** (no LLM):

```bash
npx tsx scripts/acp-flow-watch.ts
```

A **real-LLM** local round-trip is *almost* wired (`bash test/e2e/zai-cli-smoke.sh`): the real Python bridge dials the local worker over WS, real `opencode serve` boots and runs the prompt loop — but it dies on a **model-registry mismatch** (`zai-coding-plan/glm-5.1` is not a provider opencode knows in this build; it suggests bare `glm-5.1`) plus a `secrets:write` scope gap on the minted API key. So: **real wire, real bridge, real opencode — but no successful LLM token yet.**

The **chat UI at :5174 does NOT round-trip locally** — its create-session→start path always calls **cloud Modal**, which I observed fail with `Modal API error: 404` locally. Message sits `pending` forever; no local agent is on that path.

---

## (i) Message path — traced with file:line

Two inbound shapes converge on the same FIFO queue → dispatcher.

```
CLIENT MESSAGE IN
 ├─ WS frame  {type:"prompt"}      src/do/session-do.ts:645  (webSocketMessage → case "prompt")
 │     └ INSERT INTO messages      src/do/session-do.ts:653
 └─ HTTP POST /api/sessions/:id/messages
       src/index.ts:691  → DO http://do/messages
       → createMessage()           src/do/session-do.ts:1334 / :654 insert
                          │
                          ▼
 processMessageQueue()  (the ONLY dispatcher)   src/do/session-do.ts:2030
   • FIFO: oldest pending  ORDER BY created_at ASC LIMIT 1   :2047
   • mark processing + persist prompt_dispatched + broadcast :2061-2079
   • BRANCH on runtime mode:
       ├─ controller  → #drainControllerPrompt   :2088 / :1900   (EchoCodingAgent, in-DO, no sandbox)
       ├─ acp         → #drainAcpPrompt           :2103 / (createAcpDoRuntime echo or real sandbox WS)
       └─ sandbox     → ws.send({type:"prompt"})  :2109-2138     (PRODUCTION — to Modal sandbox WS)
                          │
                          ▼  (sandbox path) agent runs, streams bridge events back over the SAME WS
 webSocketMessage()  src/do/session-do.ts:573  → processSandboxEvent()  :681
   • persistEvent + broadcastToClients({type:"sandbox_event"})  :696
   • critical events get ackId, re-sent until ACK                :794-837
                          │
                          ▼
 broadcastToClients(...)  → every connected client WS  (events back to client)
```

**Spawn (which backend?)** — `POST /api/sessions/:id/start` (`src/index.ts:673`) → DO `handleStart` → `doSpawn` (`src/do/session-do.ts:2606`):
- `isControllerMode()` (`:389`) → in-DO controller, no Modal (`:2619`)
- else → **Modal** spawn (`:2639`+, `sandbox.spawn.start` at `:2645`).

**Mode selection:** `SANDBOX_RUNTIME` env (`src/env.ts:77`) OR the **test-only** `__set_runtime_mode` action (`:1211`, hard-gated to local by `isProductionBlockedDebugAction` at `:1017`). `SANDBOX_RUNTIME` is **absent** from `wrangler.jsonc` AND from `.dev.vars`, so **both prod and `npm run dev:local` run the Modal path.** The chat UI has no code path that sets controller/acp mode (`grep` of `packages/chat/src` for `SANDBOX_RUNTIME`/`runtime_mode` = empty).

---

## (ii) Per-path verdict table

| Path | Runnable locally now? | Real or FAKE agent | Evidence (I ran it) | What it needs |
|---|---|---|---|---|
| `scripts/acp-flow-watch.ts` | ✅ YES | **FAKE-AGENT** (echo template) | Printed full ACP JSON-RPC: `initialize`→`session/new`→`session/prompt`→4×`session/update`→`stopReason:end_turn`, survived an injected WS drop+reconnect. | nothing (zero deps) |
| `scripts/local-loop.ts` | ✅ YES | **FAKE-AGENT** (scripted) but **real `LocalProvider`** | `provider=local`, 6 golden events streamed (token→reasoning→tool_call→tool_result→step_finish→execution_complete), deterministic A===B. | nothing |
| `npm run test:node` (real-WS bridge) | ✅ YES | **FAKE-AGENT** | 16/16 pass incl. `local-sandbox-bridge.ws.test.ts`, `acp-relay.e2e.test.ts` (real sockets). | nothing |
| Integration round-trip tests | ✅ YES | **FAKE-AGENT** | `walking-skeleton` + `controller-mode-do` + `controller-mode-acp-do` + `acp-do-disruption` = **5/5 pass**. Logs show `message.enqueue`→`message.dispatch`→`acp.dispatch`→`acp.prompt.complete` through a **real DO + Worker WS (status 101)**. | nothing |
| Python bridge conformance | ✅ YES | **FAKE-AGENT** (mock_opencode) | `cd packages/sandbox-runtime && uv run pytest tests/harness/test_bridge_conformance.py` = **13 passed**. Real Python bridge ↔ Python fake-DO over real WS. | nothing |
| `scripts/local-process-sandbox-e2e.ts` | ❌ NO (broken) | would be real opencode | `LOCAL-PROCESS SANDBOX E2E FAILED: unknown sandbox … Cannot find module .../scripts/local-sandbox-runtime.ts`. `LocalProcessProvider` spawns `tsx scripts/local-sandbox-runtime.ts` with `cwd` = empty temp dir (`src/lib/sandbox/local-process-provider.ts:185-186`) → relative path doesn't resolve. Contract-first/RED by design. | fix the spawn cwd/abs-path (S4 unfinished) |
| `bash test/e2e/zai-cli-smoke.sh` (full local real-LLM) | ⚠️ PARTIAL | **REAL** opencode+bridge, **LLM call fails** | worker healthy, data-plane healthy, key minted, session created, **`bridge.connect outcome:success`** (real bridge dialed local DO over WS), real `opencode serve` booted + ran loop — then `ProviderModelNotFoundError: zai-coding-plan/glm-5.1 (did you mean glm-5.1?)` + `store ZAI_CODING_PLAN → 403 insufficient_scope [secrets:write]`. | (a) opencode provider registration for `zai-coding-plan`; (b) `secrets:write` scope on the minted key |
| **Chat UI :5174 → start → message** | ❌ NO | n/a (Modal) | Booted `dev:local --cp-only`; signed up, created session, posted message, hit `/start`. Log: `sandbox.spawn.start` → `github.token.error 404` → `model.gateway.key_minted` → **`sandbox.spawn.error: Modal API error: 404 modal-http: invalid function call`**. Message stayed `status:"pending"`, **no reply**. | cloud Modal (deployed app) OR flag-wiring of acp/controller into `/start` |

Labels: **PROVEN** = first 5 rows. **NEEDS-CLOUD** = chat-UI row. **UNVERIFIED/REAL-LLM-blocked** = zai-cli-smoke (real wire proven, LLM token not).

---

## (iii) THE recommended runbook (copy-paste, works today, zero cloud)

```bash
cd /Users/kevinhill/Coding/Projects/agent-coordinator
npx tsx scripts/acp-flow-watch.ts
```

You will SEE a prompt go in (`session/prompt`) and a streamed reply come back (`session/update` × N → `stopReason:end_turn`), plus a mid-flow WS drop that the durable transport survives. **The "agent" is an echo template — no LLM.** This exercises the real `AcpClient` ↔ durable transport ↔ `AcpRouter` stack (`src/lib/sandbox/local-bridge/`), the same machinery the DO's acp mode uses.

For a round-trip through the **actual SessionDO + Worker route** (still echo agent):

```bash
npx vitest run test/integration/controller-mode-acp-do.test.ts
# logs: message.enqueue → acp.dispatch → acp.prompt.complete, client WS gets the tokens
```

---

## (iv) The gap to a real chat-UI → real-agent-reply loop

Two independent gaps:

1. **Reachability gap (chat UI is hardwired to Modal).** `/api/sessions/:id/start` → `doSpawn` only branches to the local controller when `isControllerMode()`/`isAcpMode()` is true, and nothing on the chat path sets that. **Smallest change (do NOT implement here):** make `doSpawn`/`processMessageQueue` honor `SANDBOX_RUNTIME=acp` (or `controller`) from `.dev.vars` — the branches at `session-do.ts:2619` and `:2088/:2103` already exist; only the env var is missing locally. Set `SANDBOX_RUNTIME=acp` in `.dev.vars` and the chat UI would round-trip against the **in-DO echo agent** (still no LLM). That is the one-line flag to make :5174 reply locally with a fake agent.

2. **Real-agent gap (LLM never succeeds locally).** Even with the data plane fully local (`zai-cli-smoke.sh`), the LLM call fails on:
   - **model/provider registration** — opencode rejects provider id `zai-coding-plan` (knows bare `glm-5.1`). Either register the `zai-coding-plan` provider in the opencode config the data-plane writes, or route via the LiteLLM gateway (`OPENAI_BASE_URL` is already injected — `model.gateway.key_minted` log — pointing at `localhost:4000`, which was not running).
   - **API-key scope** — the smoke's minted key lacks `secrets:write`, so the tenant ZAI secret never stored (HTTP 403). The smoke script is stale vs current api-key-policy scoping.

   Net: the **wire and the agent process are real and local**; only model resolution + one scope stand between this and a genuine local real-LLM reply.

---

## (v) Docker verdict

**No Dockerfile exists** for `packages/sandbox-runtime` (it ships as a Modal image, not a container; `find` for Dockerfiles outside `node_modules` = none; "docker" appears only in design docs). But the question — *can the Python OpenCode+bridge run in a local container and dial back to a local DO over WS, completing a round-trip?* — **is feasible, and I proved the load-bearing half without a container.**

**Why it's feasible (and the WS-tunnel myth):** the bridge is the **WS client**; it dials *out* to `CONTROL_PLANE_URL` (`bridge.py:218`, `wss://`/`ws://`). The DO is the WS **server** (`/api/sessions/:id/ws?type=sandbox`, `src/index.ts:852`; DO accept at `session-do.ts:462-491` after matching `X-Sandbox-ID` + token-hash at `:465-491`). A container reaching a host `wrangler dev` over WS is an ordinary **outbound** connection — no inbound tunnel from wrangler needed. I **proved this exact dial works locally**: in `zai-cli-smoke.sh` the real Python bridge (separate process, same wire) logged `bridge.connect outcome:success` against the local `wrangler dev` DO. (The historical "wrangler can't tunnel a WS" caveat is about wrangler reaching a **deployed external Modal sandbox**, i.e. wrangler-as-client — not this direction.)

**The real blocker is the handshake credential, not the network.** `auth_token_hash` is only seeded inside `doSpawn`'s Modal path — which fails locally. To let a container hand-shake without Modal you seed it via the **test-only** `__init` action (`session-do.ts:3360-3388`, `sandbox_auth_token` → hash into `sandbox_state`), exactly as `test/e2e/smoke-test.sh:71` and `zai-cli-dataplane.mjs` do. From the host, `localhost` reaches the worker; from a real Docker container use `host.docker.internal` for `CONTROL_PLANE_URL`.

**Exact steps to do it in a container (untested in-container; host-equivalent proven):**
1. Write a Dockerfile for `packages/sandbox-runtime` (python3.13, `uv sync`, install `opencode`).
2. `npm run dev:local -- --cp-only` (worker on :8789).
3. Create a session; seed the handshake: `POST http://localhost:8789/api/sessions/:id/ws?action=__init` with `{sandbox_auth_token, organization_id, repo_owner, repo_name}` (returns the hash).
4. Run the container with `CONTROL_PLANE_URL=ws://host.docker.internal:8789 SANDBOX_ID=… SESSION_ID=… SANDBOX_AUTH_TOKEN=<same token>` and entrypoint `python scripts/sandbox-acp-runtime.ts`-equivalent (or the runtime entrypoint).
5. Post a message; events stream back through the DO.

**Caveat (same as zai-cli-smoke):** the round-trip completes mechanically, but a real LLM reply still needs the model/provider registration + a reachable gateway. Without that you get a `ProviderModelNotFoundError` echoed back as a `bridge.session_error` — a *real* error round-tripping through a *real* container, not a token.

**Verdict: Docker round-trip is feasible without cloud Modal** (no deploy required, no inbound tunnel required), gated only by writing a Dockerfile and seeding the `__init` handshake. A *real-LLM* reply additionally needs the model-resolution fix.

---

## What I ran (evidence index)

- `npm run typecheck` → clean.
- `npx vitest run test/integration/{walking-skeleton,controller-mode-do,controller-mode-acp-do,acp-do-disruption}.test.ts` → **5/5**.
- `npm run test:node` → **16/16** (real-WS bridge).
- `npx tsx scripts/acp-flow-watch.ts` → full ACP flow + reconnect, PASS.
- `npx tsx scripts/local-loop.ts` → real LocalProvider, golden events, PASS.
- `npx tsx scripts/local-process-sandbox-e2e.ts` → **FAIL** (spawn-cwd bug, RED-by-design).
- `cd packages/sandbox-runtime && uv run pytest tests/harness/test_bridge_conformance.py` → **13 passed**.
- `npm run doctor` → 8/8 (pg0 up, `.dev.vars` present).
- `npm run dev:local -- --cp-only` + real API (signup→session→message→start) → Modal spawn **404**, message stuck `pending`. Torn down.
- `bash test/e2e/zai-cli-smoke.sh` → real bridge connected (`bridge.connect success`), real opencode booted, LLM call failed on `ProviderModelNotFoundError` + `secrets:write` 403. Torn down (all ports free).

All started processes torn down; no prod code modified; nothing committed.
