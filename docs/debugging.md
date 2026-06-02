# Debugging with whole-stack tracing

agent-coordinator emits **structured wide-event logs** correlated by a single
`trace_id` that flows across every service boundary. Filtering logs on one
`trace_id` (or `session_id`) reconstructs a request end-to-end. This is a
homegrown correlation scheme — **not** OpenTelemetry — modelled on the upstream
`background-agents` `DEBUGGING_PLAYBOOK.md`.

## The correlation chain

```
caller ─(x-trace-id?)─▶ Worker edge ─(x-trace-id, x-request-id, x-session-id)─▶ SessionDO
                            │ mints trace_id if absent                              │
                            │ echoes x-trace-id back on response                    │ captures correlation
                            ▼                                                       ▼
                      http.request event           ─(x-trace-id, x-session-id, x-sandbox-id)─▶ Modal (api_create_sandbox)
                                                                                               │ TRACE_ID env var
                                                                                               ▼
                            SessionDO ◀─(WS handshake: X-Trace-ID)── bridge ◀── sandbox supervisor + bridge
                                       captures it onto sandbox.connected         log under the same trace_id
```

- **Edge** (`src/index.ts`): a Hono middleware mints or adopts `trace_id`
  (`x-trace-id` header) + `request_id`, stores them on the request context,
  echoes them on the response, and logs one `http.request` event per request.
- **Forwarding** (`src/lib/correlation.ts`): session routes inject
  `x-trace-id`/`x-request-id`/`x-session-id` into the request forwarded to the
  `SessionDO`.
- **SessionDO** (`src/do/session-do.ts`): `captureCorrelation()` reads the `x-*`
  headers; every DO log line carries `session_id`/`sandbox_id`/`trace_id` via the
  `this.log` getter. Outbound Modal calls re-emit the `x-*` headers.
- **Modal → sandbox** (`packages/modal-infra`): `api_create_sandbox` reads the
  `x-trace-id` header and `manager.create_sandbox` surfaces it as a **`TRACE_ID`**
  env var inside the sandbox.
- **Sandbox runtime** (`packages/sandbox-runtime`): the supervisor and bridge read
  `TRACE_ID` and bind it to their loggers; the bridge adds **`X-Trace-ID`** to the
  control-plane WS handshake, which the DO captures (so `sandbox.connected` and
  later DO logs carry the spawn trace).
- **Cron** (`src/cron/repo-image-build.ts`): each run mints its own `trace_id`
  and propagates it to Modal build calls.

The sandbox/bridge/supervisor lines land in **Modal's** logs, not Cloudflare's.
A full cross-plane trace therefore spans `npm run logs` (control plane) **plus**
Modal's log viewer, joined by `trace_id`.

## Log envelope

Every line is flat JSON (`src/lib/logger.ts`):

```json
{"level":"info","service":"control-plane","component":"session-do","msg":"sandbox.spawn.start",
 "trace_id":"…","request_id":"…","session_id":"…","sandbox_id":"…","repo_owner":"acme","ts":1780231109614}
```

`msg` is the **event name**; `service`/`component`/`level`/`ts` are reserved
(callers can't overwrite them). An `Error` passed as `{ error }` is expanded into
`error_message`/`error_stack`/`error_type`/`error_code`.

## Event catalog

| Component | Event | When |
|-----------|-------|------|
| `router` | `http.request` | every request (method, path, status, duration_ms, outcome) |
| `router` | `auth.resolve.error`, `session.init.error`, `session.create.error`, `invitation.accept.error` | request-handling failures |
| `session-do` | `do.init` | session initialized in the DO |
| `session-do` | `message.enqueue` | a prompt is queued (`source: ws\|http`) |
| `session-do` | `message.dispatch` | a queued prompt is sent to the sandbox bridge |
| `session-do` | `sandbox.connected` | the bridge WS authenticates and connects |
| `session-do` | `sandbox.spawn.start` / `sandbox.spawn.ok` / `sandbox.spawn.error` | Modal sandbox spawn lifecycle |
| `session-do` | `execution.complete` | the bridge reports a run finished |
| `session-do` | `secrets.fetch.error`, `github.token.error`, `sandbox.stop.error` | DO-side failures |
| `repo-image-cron` | `cron.start` / `cron.complete` / `cron.error` | cron run boundaries |
| `repo-image-cron` | `repo_image.build.*`, `cleanup.*`, `image.delete.*` | image build + retention cleanup |
| `auth` | `invitation.email.error`, `organization.create.error` | Better Auth hooks |

## Querying logs

`scripts/cf-logs.ts` queries the Cloudflare Workers Observability Telemetry API.

```bash
export CLOUDFLARE_API_TOKEN=…   # Workers:Read
export CLOUDFLARE_ACCOUNT_ID=…

npm run logs -- --trace <trace-id>          # whole request, edge → DO
npm run logs -- --session <session-id>       # everything for one session
npm run logs -- --session <id> --level error # only errors
npm run logs -- --search "sandbox.spawn"     # by event name
npm run logs -- --trace <id> --json | pbcopy # raw JSON for LLM debugging
```

Get the `trace_id` from the `x-trace-id` response header (echoed on every
non-WebSocket response) or from any log line.

## Adding logs

Use the component logger, never `console.*`:

- In a request handler: `c.get("log")?.info("event.name", { … })` — already bound
  to `trace_id`/`request_id`.
- In the SessionDO: `this.log.info("event.name", { … })` — bound to the session's
  identity + active trace.
- In a standalone module: `createLogger("component").info("event.name", { … })`.

Keep `msg` a short dotted event name; put variable data in the second argument.
Never log secrets (auth headers, tokens, GitHub App keys).
