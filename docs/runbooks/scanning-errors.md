# Runbook: Scanning errors in agent-coordinator

How to find and review errors **after they happen**. This stack uses **custom `trace_id`
correlation** (NOT Sentry/OTel). There is **no external error tracker wired** — errors live in
two log planes + four durable stores, all joinable by `trace_id`.

> The fastest answer: **`npm run logs -- --level error --mins 60`** (control-plane errors,
> last hour). But read the **Gotchas** — `--level error` alone misses agent/provider failures.

---

## TL;DR cheat sheet

```bash
# Control-plane (Worker + DO) — historical, needs CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID
npm run logs -- --level error --mins 60          # hard errors, last hour
npm run logs -- --level warn  --mins 60          # provider/auth/secret-fallback failures (see gotcha!)
npm run logs -- --session <sessionId>            # everything for one session
npm run logs -- --trace <traceId>                # follow ONE request end-to-end (control-plane half)
npm run logs -- --search "sandbox.spawn.error"   # by event name
npm run logs -- --trace <id> --json | pbcopy     # full JSON for an LLM / deep dive

# Control-plane — LIVE tail (ad hoc, not preconfigured)
npx wrangler tail agent-coordinator --status error --format pretty
npx wrangler tail agent-coordinator --format json | grep '"level":"error"'

# Modal data plane (sandbox / bridge / supervisor / scheduler) — app id is "open-inspect"
modal app logs open-inspect | grep '"level":"error"'
modal app logs open-inspect | grep '<traceId>'         # the Modal half of one trace
modal app logs open-inspect | grep '"event":"api.error"'   # spawn/snapshot endpoint failures
modal app dashboard open-inspect                       # web UI, easiest per-container view

# Chat frontend (browser) — NOT in any server log; use DevTools
#   Console + Network(XHR → /api/*) + Network(WS → /api/events/ws frames & close code)

# Durable post-mortem (Postgres), even after the DO is gone
curl -H "x-api-key: <key>" 'https://<host>/api/audit?event=secret.decrypt_failed'
curl -H "x-api-key: <key>" 'https://<host>/api/runs'      # then filter status in (failed,reclaimed,stopped)
```

---

## The two log planes (join on `trace_id`)

A request mints/adopts a `trace_id` at the edge (`src/index.ts:87-119`) and echoes it on the
`x-trace-id` response header. It threads Worker → SessionDO → Modal (env var `TRACE_ID`, WS
handshake `X-Trace-ID`). **Half a failing request lives in Cloudflare, the other half in Modal.**

### 1. Cloudflare — Worker + Durable Objects
- **Logger**: `src/lib/logger.ts` emits one-line JSON (`level/service/component/msg/trace_id/...ts`).
  `console.*` is auto-ingested because `wrangler.jsonc` has `observability.enabled` (no Logpush/Sentry).
- **Historical scan**: `npm run logs` → `scripts/cf-logs.ts` (Workers Telemetry Query API).
  Requires `CLOUDFLARE_API_TOKEN` (Workers:Read) + `CLOUDFLARE_ACCOUNT_ID`. Flags: `--level`,
  `--trace`, `--session`, `--request-id`, `--search`, `--script`, `--mins N` (≤7d), `--limit`, `--json`.
- **Live**: `npx wrangler tail agent-coordinator --status error --format pretty` (ephemeral, no history).

### 2. Modal — sandbox / bridge / supervisor / scheduler
- **Logger**: `packages/sandbox-runtime/.../log_config.py` — same JSON envelope (`service:"sandbox"`,
  `exc=` expands to `error_type/error_message/error_stack`). App id = **`open-inspect`**
  (`packages/modal-infra/src/app.py:24`).
- **View**: `modal app logs open-inspect` (CLI) or `modal app dashboard open-inspect` (web).
  Needs `modal setup` / correct workspace. Grep by `sandbox_id` to isolate one container's boot.
- **Cross-plane error path**: the bridge sends WS events (`error`, `execution_complete{success:false}`,
  `provider_auth_error`, `push_error`) that the DO persists + rebroadcasts. The authoritative
  *failure* signal is `execution_complete{success:false}`, not the bare `error` event.

---

## Durable post-mortem stores (query after the DO is gone)

| Store | How | Find failures by |
|-------|-----|------------------|
| **audit_log** (PG) | `GET /api/audit?event=&resource=&actor=&dateFrom=&dateTo=&search=` (owner-only, `audit:read`, last 50) | `event=` one of: `secret.decrypt_failed`, `prompt.provider_error`, `api_key.restriction_denied`, `entitlement.denied`, `installation.relink_blocked/suspended`. No severity column — match the action string. |
| **agent_runs / agent_run_events** (PG) | `GET /api/runs` (list, 100) · `GET /api/runs/:id` (run + ordered events + approvals) | `status IN ('failed','reclaimed','stopped')` — `failed` alone undercounts crashes. `agent_run_events.type IN ('error','push_error')` or `execution_complete` with `success=false`. Durable mirror of the DO event stream (best-effort flush on terminal transition). |
| **SessionDO `events` / `messages`** (SQLite, per-session) | `GET /api/sessions/:id/messages/:messageId/events` | `type==='error'`/`'push_error'`; `messages.status='failed'` carries `error_message`. **Ephemeral — destroyed on DO reclamation**; use `agent_run_events` for anything older. |
| **environment_setup_run / environment_issue** (PG) | `GET /api/environments/:id/runs[/:runId]` | repo-setup validation only (not agent runs). `environment_issue.severity` is the *one* real severity column (`info/warning/blocking`). |

**Live (not post-mortem)**: `run.status_changed` over `GET /api/events/ws` (OrgEventsDO, wired).
`wscat -c 'wss://<host>/api/events/ws?key=<apiKey>'` → watch `{type:'run.status_changed',
data:{status:'failed'}}`. In-memory buffer (≤50 events), NOT a durable log.

---

## Gotchas that will bite you

1. **`--level error` misses agent failures.** A failed agent run logs as `execution.complete`
   at **level `info`** (`success:false`) plus `prompt.provider_error` at **level `warn`** — not
   `error`. Always also scan `--level warn` or `--search prompt.provider_error`.
2. **The sandbox half isn't in Cloudflare.** Bridge/supervisor/scheduler lines are in **Modal** logs.
   For a full picture of a failed run: `npm run logs -- --trace <id>` **and** `modal app logs
   open-inspect | grep <id>`.
3. **Chat-side errors hit no server log.** `packages/chat` is a client-only SPA — no `void/log`,
   no `console.error`, no `window.onerror`. Render crashes show only the React error-boundary
   fallback (truncated message — read the full one in the **console**); failed API calls surface
   only in the **Network** tab or as a toast / inline thread error part. `void project logs` covers
   the control-plane worker, NOT chat. The EventsClient WS is **silent** on reconnect/give-up —
   inspect the Network → WS frames + close code.
4. **No `level`/`severity` column** on `audit_log` or `agent_run_events` — identify errors by the
   `action`/`type` string (only `environment_issue` has a real severity).
5. **Spawn failures return HTTP 200.** Modal endpoints catch broad `Exception` → `{success:false,
   error}` with status 500, but async workers (`api_build_repo_image`, `api_validate_environment`)
   return 200 immediately and only report via callback/`modal app logs`. Inspect the JSON body, not
   just the status.
6. **`wrangler tail --status error`** filters by invocation outcome (threw), not your app `level`
   field — a `logger.error` on a request that still returns 500 may look like a normal invocation;
   also `grep '"level":"error"'`.

---

## The one move that solves most incidents: pivot on `trace_id`

1. Get the `trace_id` from the failing API call's `x-trace-id` response header (`curl -i ...`).
2. Control-plane half: `npm run logs -- --trace <id>` (add `--level warn` to catch provider errors).
3. Modal half: `modal app logs open-inspect | grep <id>`.
4. Durable: `SELECT * FROM audit_log WHERE trace_id=$1;` and
   `SELECT * FROM agent_run_events WHERE run_id=(SELECT run_id FROM agent_runs WHERE trace_id=$1) ORDER BY seq;`

See `docs/debugging.md` for the full correlation diagram + event catalog.

---

## Known blind spots (worth fixing if error-visibility matters)
- No Sentry/Logpush sink — prod relies solely on Workers Logs (7-day retention via the query API).
- Chat error boundaries + `EventsClient` emit nothing to ops — adding `logger.error`/`console.error`
  in the two fallbacks (`layout.tsx`, `index.tsx`) and in `events.ts` onerror/give-up would make
  frontend failures visible without a browser open.
- `settings/usage.tsx` silently drops its store `error` (renders a zeroed summary).
- `sandbox_state.last_spawn_error` is recorded but exposed by no production GET route.
