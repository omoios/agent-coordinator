# Local dev infrastructure — Postgres (pg0) + LiteLLM

The local dev environment for the **Postgres (Neon + Hyperdrive)** and **LiteLLM**
work. Additive: it does not touch D1, the SessionDO, or existing tests.

- **App Postgres** runs via [`pg0`](https://github.com/vectorize-io/pg0) — a single-binary
  Postgres 18 + pgvector, no Docker. The Worker reaches it through the `HYPERDRIVE`
  binding (`localConnectionString` in `wrangler.jsonc`).
- **LiteLLM + its state DB** run here in Docker (`docker-compose.dev.yml`).

## Quick start

```bash
./dev.sh up          # pg0 instance + LiteLLM stack + Postgres migrations
npm run dev          # wrangler dev — Worker on :8789 (or your port)
./dev.sh verify      # prove Postgres + LiteLLM are healthy
./dev.sh down        # stop LiteLLM (pg0 stays up; --stop-db to stop it too)
```

`./dev.sh` builds the `acdev` CLI (`packages/devtools`) on first run. Equivalent:
`npm run acdev -- up`, or `node packages/devtools/dist/index.js up`.

### `.dev.vars` additions (local secrets — gitignored, so set these per clone)

The Postgres side needs nothing in `.dev.vars` (the `HYPERDRIVE` `localConnectionString`
is committed in `wrangler.jsonc`). For the LiteLLM side and the `/health/db` probe, add:

```sh
ALLOW_LOCAL_ORIGIN=1                       # enables local-dev-only surfaces (/health/db, __ debug actions)
LITELLM_BASE_URL=http://localhost:4000
LITELLM_MASTER_KEY=sk-localdev-master
```

### Prove the full Worker → Hyperdrive → Postgres path

With `npm run dev` running:

```bash
curl localhost:8789/health/db
# {"ok":true,"via":"hyperdrive","rows":[{"ok":1}]}
```

`/health/db` is a local-dev-only probe (gated by `ALLOW_LOCAL_ORIGIN=1`, 404 in prod).

## What's in this directory

| File | Purpose |
|---|---|
| `docker-compose.dev.yml` | LiteLLM proxy (`:4000`) + its own Postgres (`litellm-db`, no host port). |
| `docker-compose.debug.yml` | Opt-in overlay that appends `--detailed_debug` to the proxy. Used by `litellm/watch.sh`; not loaded by `acdev up`. |
| `docker-compose.watch.yml` | Opt-in overlay: native Compose `watch` rule (`action: restart`) that restarts the proxy when `config.dev.yaml` is saved. Used by `litellm/watch.sh`. |
| `litellm/config.dev.yaml` | LiteLLM model list. Ships `dev-mock` — a **keyless** mock route (`mock_response`) so `verify` needs no provider keys. The file you iterate on. |
| `litellm/.env.example` | Copy to `litellm/.env` (gitignored) to add real provider keys / change the master key. |
| `litellm/watch.sh` | Fast-iteration harness (native Compose `watch`): restart the proxy on `config.dev.yaml` save + stream the `--detailed_debug` log. |
| `litellm/smoke.sh` | Mint a virtual key → call a completion → print the served model. `./infra/litellm/smoke.sh dev-mock`. |
| `litellm/PROTOTYPING.md` | The iterative LiteLLM prototyping plan (the loop, the route ladder, the reference playbook). |

## Connection details

| Thing | Value |
|---|---|
| App Postgres (pg0) | `postgresql://postgres:postgres@127.0.0.1:5440/agent_coordinator` |
| pg0 instance | `agent-coordinator` (port 5440) — `pg0 list` / `pg0 psql --name agent-coordinator` |
| LiteLLM proxy | `http://localhost:4000` |
| LiteLLM master key | `sk-localdev-master` (dev default; override via `infra/litellm/.env`) |
| Migrations | `npm run pg:generate` (from `src/db/pg/schema.ts`) → `npm run pg:migrate:local` |

## Tunnelling LiteLLM to the sandbox (Slice 6)

The Worker reaches local LiteLLM at `localhost:4000`, but a real **Modal sandbox
cannot** — same lesson as `CONTROL_PLANE_URL`. LiteLLM is plain HTTPS (not WS), so a
cloudflared **quick tunnel** works (unlike the WS callback path):

```bash
cloudflared tunnel --url http://localhost:4000
# → https://<random>.trycloudflare.com  — use this as the sandbox's LITELLM_BASE_URL
```

(`cloudflared` is already installed. A first-class `acdev tunnel` command can wrap
this when the sandbox→LiteLLM leg is wired in Slice 6.)

## Prod

`./dev.sh provision-prod` prints the Neon + Hyperdrive runbook (it creates nothing).
Full design + rationale: `docs/design/postgres-litellm-environment/README.md`.
