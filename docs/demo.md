# Agent demo — CLI → control plane → agent → CLI, traced end-to-end

Three tiers, simplest first. All use the CLI (`agentctl`) as the frontend and the
whole-stack `trace_id` (see `docs/debugging.md`) so you can follow one request
across the worker, the (mock/real) data plane, and back.

## Shared setup

`.dev.vars` needs (local-only) values so the DO can reach a local data plane and
the sandbox can dial back:

```
CONTROL_PLANE_URL=http://localhost:8787
MODAL_API_URL=http://localhost:8790      # localhost → modalEndpointUrl routes by path
MODAL_API_SECRET=dev-mock-secret
```

Then, in one terminal:

```bash
npm run dev                 # control plane on :8787
(cd packages/cli && npm run build)   # builds agentctl → dist/index.js
```

> Note: the CLI's Ink UI renders best in a real terminal (TTY). In a pipe it
> still streams the answer but the layout is plainer.

## Tier 1 — mock (no key, no LLM)  ✅ working

A local mock-Modal launches a mock bridge that speaks the real wire protocol and
returns scripted `reasoning` + `token` events.

```bash
bash scripts/demo/run-mock.sh
```

What you see: the CLI streams a scripted reply; `scripts/demo/mock-modal.mjs`
logs `modal.create_sandbox → bridge.connect → prompt.start → prompt.complete`;
the worker logs `http.request → do.init → sandbox.spawn.* → sandbox.connected →
message.enqueue → message.dispatch → execution.complete` — all one `trace_id`.
This proves the full path (DO → Modal `x-trace-id` → sandbox `TRACE_ID` → bridge
`X-Trace-ID` → DO) without Modal or a model.

Pieces: `scripts/demo/mock-modal.mjs` (mock data plane + bridge),
`scripts/demo/bootstrap.mjs` (mint a dev api-key), `scripts/demo/run-mock.sh`.

## Tier 2 — local real agent (Z.ai coding plan)  ✅ working

Same control plane; the local data plane runs **real OpenCode** (using your
stored Z.ai Coding Plan auth — `opencode auth list`) driven by the **real**
`packages/sandbox-runtime` bridge. Model from `.env`:
`OPENCODE_MODEL_TAG=zai-coding-plan/glm-5.1` (a registered OpenCode model).

```bash
bash scripts/demo/run-local.sh
```

`scripts/demo/local-modal.mjs` starts `opencode serve` and, per
`api_create_sandbox`, launches the real bridge (`uv run … bridge`) with `TRACE_ID`
from the `x-trace-id` header. The bridge dials the worker (sending `X-Trace-ID`)
and OpenCode → Z.ai. The script sends **three distinct queries** and saves each
response + logs under `dogfood-output/demo-local/`. Verified: distinct
`trace_id`s and distinct GLM-5.1 answers per query; bridge logs show
`service:"sandbox"` with `bridge.connect → opencode.session.ensure → prompt.run`.

## Tier 3 — real Modal  (scaffolded — needs deploy + secret)

Same code path, but `session.start()` spawns a **real, billable** Modal sandbox.

```bash
bash scripts/demo/run-real.sh    # 3 distinct queries (different from tiers 1–2)
```

Prerequisites (each is a real cloud/credential step):
1. **Redeploy this repo's Modal app** so the sandbox image carries the trace
   work (`trace_id` env, `service=sandbox`, `X-Trace-ID` handshake) — the
   deployed `open-inspect` app predates it. First build ≈10 min, billable:
   `(cd packages/modal-infra && modal deploy deploy.py)` — reuses the existing
   `internal-api`, `github-app`, `llm-api-keys` secrets.
2. **`MODAL_API_SECRET`** — the local worker must sign with the same value held
   in the `internal-api` Modal secret (write-only; you have it).
3. **Public `CONTROL_PLANE_URL`** — the Modal sandbox dials back over WSS, so
   `localhost` won't do; use a `cloudflared` tunnel to `:8787` or a deployed worker.
4. Sandbox LLM = `provider=anthropic` + `llm-api-keys ANTHROPIC_API_KEY`, so use
   an Anthropic `AC_MODEL` (the script defaults to `anthropic/claude-haiku-4-5`).

Watch: `npm run logs -- --trace <id>` (control plane, needs `CLOUDFLARE_*`) +
`modal app logs open-inspect` (data plane), joined by `trace_id`.

## Watching the trace

- Control plane (local): the `npm run dev` terminal prints the structured JSON.
- Control plane (deployed): `npm run logs -- --trace <id>` / `--session <id>`.
- Data plane: mock-modal stdout (tier 1) or Modal logs (tier 3), same `trace_id`.
