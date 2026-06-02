# Session changelog — tracing + demo tiers (2026-05-31)

Everything done this session, so it isn't lost.

## Code changes (committed-worthy, working tree)

**Whole-stack tracing (restored — was dropped in the rework):**
- `src/lib/logger.ts` — rewrote to the upstream wide-event envelope (`service`/`component`/`msg`/`ts` + correlation, reserved keys, `child()`, error expansion). Service = `control-plane`.
- `src/lib/correlation.ts` (new) — `CorrelationContext` + `correlationFromHeaders` (mint/adopt), `applyCorrelationHeaders`, `correlationHeaderRecord`, `withCorrelationHeaders`.
- `src/index.ts` — edge middleware mints/echoes `trace_id`, logs `http.request`; session routes forward `x-session-id`; 4 `console.*` → `c.get("log")`.
- `src/do/session-do.ts` — `this.log` getter bound to session/sandbox/trace; lifecycle events (`do.init`, `message.enqueue/dispatch`, `sandbox.connected`, `sandbox.spawn.*`, `execution.complete`); captures `x-trace-id` (incl. the bridge's `X-Trace-ID` WS header); re-emits `x-*` on Modal calls.
- `src/cron/repo-image-build.ts` — structured logger, per-run `trace_id`.
- `src/lib/auth.ts` — 2 `console.*` → module logger.
- `src/lib/modal.ts` — `modalEndpointUrl` localhost override (routes by path) so a local mock-Modal can stand in.

**Data-plane trace propagation (`packages/modal-infra` + `packages/sandbox-runtime`):**
- modal-infra `manager.py`/`web_api.py` — `SandboxConfig.trace_id`; injects `TRACE_ID` env from the `x-trace-id` header.
- sandbox-runtime `bridge.py` — accepts `trace_id`, binds to logger, sends `X-Trace-ID` on the WS handshake; `entrypoint.py` reads `TRACE_ID`.
- **`log_config.py` fix** — `get_logger(service=...)` now actually applies (was swallowed into context → everything logged `service:"modal-infra"`; bridge/supervisor now log `service:"sandbox"`).

**Tests:** `test/tracing.test.ts` (13), `test/modal-url.test.ts` (+localhost case), `packages/sandbox-runtime/tests/test_bridge_trace_propagation.py` (4), `test_log_config.py` (+1). All green: TS tracing 13, sandbox-runtime 281, modal-infra 121.

## Docs

- `docs/debugging.md` — trace flow, log envelope, event catalog, `cf-logs` usage.
- `docs/demo.md` — mock / local / real tiers.
- `docs/deployment-guide.md` — architecture, the two-package split, rename rationale, **the tunnel resolution (deploy the worker)**, gotchas table.
- `scripts/cf-logs.ts` + `npm run logs` — Workers Observability query CLI (`--trace`/`--session`).
- `docs/upstream-reference/` — all 13 upstream docs pulled in.
- Corrected both packages' `DEVIATIONS.md` to reflect real (non-namespace-only) changes.

## Demo scaffolding

- `scripts/demo/mock-modal.mjs` + `run-mock.sh` — **Tier 1 mock**: verified working (CLI streamed scripted reply; full trace across worker + mock-sandbox + CLI).
- `scripts/demo/local-modal.mjs` + `run-local.sh` — **Tier 2 local**: verified working with **real `zai-coding-plan/glm-5.1`** — 3 distinct queries, 3 distinct GLM answers, distinct per-query traces; bridge logs `service:"sandbox"`.
- `scripts/demo/run-real.sh` + `bootstrap.mjs` — **Tier 3 real Modal**: see handoff.

## Infra actions (Modal / Cloudflare)

- Deployed `open-inspect` Modal app to the **omoios** workspace (has the trace-aware image). Created secrets I control there: `internal-api` (MODAL_API_SECRET I set + `ALLOWED_CONTROL_PLANE_HOSTS`), `github-app` (dummy), `llm-api-keys` (now the **ZAI key** + `OPENCODE_MODEL_TAG=zai-coding-plan/glm-5.1`).
- **Deployed the control-plane Worker to Cloudflare** (`npm run deploy`) — `https://agent-coordinator.kevin-c73.workers.dev` is live again (was returning 1042). This is what fixed the WS tunnel problem.
- `.dev.vars` got local demo values (`CONTROL_PLANE_URL`, `MODAL_API_URL`, `MODAL_API_SECRET`) — local only; revert/ignore for prod.

## What works vs. what's left
- ✅ Tiers 1 & 2 fully working. Trace verified end-to-end on **real Modal** (omoios sandbox logs carry `trace_id` + `service:"sandbox"`).
- ✅ Tier 3 plumbing: real sandbox spawns, bridge connects to the deployed Worker over **native WSS** (no tunnel), prompt dispatches.
- ❌ Tier 3 last mile: the sandbox's OpenCode rejects every model id tried (`Model not found`) because zai needs an **auth.json provider** in the sandbox, not an env key. See `tier3-handoff.md`.
