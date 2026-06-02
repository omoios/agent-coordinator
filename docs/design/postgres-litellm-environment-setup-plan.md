# Plan — Postgres (Neon + Hyperdrive) & LiteLLM environment + setup system

> **Status:** ✅ **Local dev environment IMPLEMENTED & verified** (2026-06-02). Prod path is documented + dry-runnable, not yet provisioned. See "Implementation status" below.
>
> ### Implementation status (what's built)
>
> The local dev environment is live and verified end-to-end:
> - **App Postgres = `pg0`** (decision D-2 resolved): single-binary Postgres 18 + pgvector, no Docker. Instance `agent-coordinator` on port 5440. Only **LiteLLM + its state DB** run in Docker (`infra/docker-compose.dev.yml`).
> - **Drizzle PG track**: `drizzle.pg.config.ts`, `src/db/pg/{schema,client}.ts` (seed table `setup_check`), `drizzle-pg/` migrations, `pg:generate` / `pg:migrate:{local,remote}` scripts. Generate→migrate→insert→select verified.
> - **`HYPERDRIVE` binding** in `wrangler.jsonc` (`localConnectionString` → pg0); `LITELLM_BASE_URL` / `LITELLM_MASTER_KEY` / `ALLOW_LOCAL_ORIGIN=1` in `.dev.vars`. `GET /health/db` proves Worker→Hyperdrive→Postgres (returned `{"ok":true,"via":"hyperdrive","rows":[{"ok":1}]}`).
> - **`acdev` CLI** (`packages/devtools`, zero-dep TS, twin of `acdeploy`): `up` / `down` / `verify` / `provision-prod`. Root `./dev.sh` wrapper + `npm run acdev`. 14 unit tests; `down --volumes` → `up` → `verify` cycle passes clean.
> - **All 205 existing worker tests still pass** with the Hyperdrive binding added (additive — D1 untouched).
> - **Tunnel (D-6)**: sandbox→LiteLLM uses `cloudflared tunnel --url http://localhost:4000` (HTTP, so quick tunnels work — unlike the WS callback path). Documented in `infra/README.md`; can become `acdev tunnel` when Slice 6 wires it.
>
> Quick start: **`./dev.sh up`** → `npm run dev` → `./dev.sh verify`. Operational guide: `infra/README.md`.
>
> **Status (original plan):** the sections below are the pre-execution plan; they remain the rationale + the prod runbook + the Slice 4/6 roadmap. Where they say "Docker Postgres for the app DB," the implementation uses pg0 instead (D-2).
> **Goal:** Stand up the *infrastructure and setup tooling* for Postgres-over-Hyperdrive (Neon) and a LiteLLM proxy, with a one-command **local dev** environment and a repeatable **push-to-prod** path — **before** any data migration or gateway integration.
> **Author context:** grounded in `docs/design/background-agent-platform/02-architecture/{postgres-and-d1-data-boundary,cloudflare-stack}.md`, `04-secrets-byok-litellm/*`, `12-data-models/conceptual-schema.md`, and `docs/design/agent-architecture-review/{current-architecture,recommended-next-slices}.md`.

## 1. Scope

**In scope (this plan):**
- A local dev stack (Docker: Postgres + LiteLLM) that the Worker talks to via a Hyperdrive binding using `localConnectionString`.
- The Drizzle **Postgres track** (separate from the existing D1 track): config, client, migrations dir, npm scripts — seeded with **one** trivial table to exercise the pipeline end-to-end.
- A Hyperdrive binding + new env/secrets in `wrangler.jsonc`, wired for both local (`wrangler dev`) and prod.
- A **setup system** (`acdev` CLI + `infra/` files + npm scripts) that brings the stack up/down, runs migrations, and **verifies connectivity** (Postgres `SELECT 1` through Hyperdrive; LiteLLM `/health` + a `/key/generate` round-trip).
- A documented **prod provisioning runbook**: create Neon → create Hyperdrive → set secrets → migrate → deploy.

**Explicitly OUT of scope (later slices / later decisions):**
- Migrating any real table off D1 / DO-SQLite into Postgres — that is **Slice 4** (durable run record).
- Integrating LiteLLM into the spawn path (virtual keys, removing raw BYOK injection, signed run contract) — that is **Slice 6**.
- Choosing where to host the LiteLLM proxy in prod (left as a parameterized URL + secret).
- Any change to the security must-fix slices (1–3).

This plan is **Slice 0 / infra enablement**: it makes the environment exist so Slices 4 and 6 are "fill in the schema / wire the calls," not "also invent the platform."

## 2. Current vs target

**Current** (verified in `current-architecture.md`): D1-only. Drizzle wires `drizzle-orm/d1` (`src/db/schema.ts`), migrations in `drizzle/0000–0008`, `drizzle.config.ts` uses `dialect: "sqlite", driver: "d1-http"`. `grep -rniE 'postgres|neon|hyperdrive' src/` is empty. Authoritative run/session data lives in per-`SessionDO` SQLite; only `provider_usage` is mirrored to D1. No LiteLLM.

**Target of this plan:** **additive**. Keep D1 and the DO exactly as they are. Add a *parallel* Postgres connection (Neon in prod, Docker locally, both fronted by the `HYPERDRIVE` binding) and a *parallel* LiteLLM proxy (Docker locally, hosted URL in prod). Per `postgres-and-d1-data-boundary.md` the long-term split is **Postgres = authoritative metadata, D1 = chat/session edge data** — this plan provisions the Postgres side without forcing the cutover.

> **Decision to confirm (D-1):** the design keeps D1 for chat; your phrasing was "Postgres + Hyperdrive instead of D1." This plan assumes the **design's split** (additive Postgres, D1 stays). If you instead want D1 *fully* retired eventually, that's a larger migration tracked separately — but the dev environment built here is identical either way.

## 3. Architecture of the environment

```
LOCAL DEV (wrangler dev)
  Worker (workerd) ──HYPERDRIVE binding (localConnectionString)──▶ Docker Postgres :5432  (db: agent_coordinator)
        │                                                          └────────────────────── (db: litellm)  ◀─┐
        └── fetch LITELLM_BASE_URL=http://localhost:4000 ─────────▶ Docker LiteLLM :4000 ──DATABASE_URL──────┘
  (Hyperdrive pooling/cache are OFF locally — direct connection)

PROD (wrangler deploy)
  Worker ──HYPERDRIVE (id)──▶ Cloudflare Hyperdrive ──pooled──▶ Neon Postgres (project: agent-coordinator)
        └── fetch LITELLM_BASE_URL=https://<hosted-litellm>/v1  (hosting TBD; secret master key)
```

Boundary lesson carried over from `docs/deployment-guide.md`: the **sandbox** (Modal) reaching LiteLLM has the same "must be a public URL" constraint as `CONTROL_PLANE_URL` over WSS. Local LiteLLM (`localhost:4000`) is reachable by the **Worker** in `wrangler dev`, but **not** by a real Modal sandbox. So the *control-plane-side* LiteLLM work (route/key management) is fully exercisable locally; the *sandbox→LiteLLM* leg needs a publicly reachable proxy (deferred with the hosting decision). Call this out wherever the two are conflated.

## 4. Files to create / change

### 4.1 `infra/` (tracked — note: `scripts/` is gitignored, so infra lives here)
```
infra/
  docker-compose.dev.yml          # postgres + litellm services
  postgres/init/01-litellm-db.sql # CREATE DATABASE litellm;
  litellm/config.dev.yaml         # model_list + general_settings.master_key (env)
  litellm/.env.example            # LITELLM_MASTER_KEY + provider keys for local
  README.md                       # how the stack fits together
```

**`infra/docker-compose.dev.yml`** (proposed):
```yaml
services:
  postgres:
    image: postgres:16
    environment:
      POSTGRES_USER: agent
      POSTGRES_PASSWORD: localdev
      POSTGRES_DB: agent_coordinator
    ports: ["5432:5432"]
    volumes:
      - ac-pgdata:/var/lib/postgresql/data
      - ./postgres/init:/docker-entrypoint-initdb.d:ro
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U agent -d agent_coordinator"]
      interval: 3s
      timeout: 3s
      retries: 20
  litellm:
    image: ghcr.io/berriai/litellm-database:main-stable   # -database variant: bakes Prisma client for key/spend
    depends_on:
      postgres: { condition: service_healthy }
    environment:
      LITELLM_MASTER_KEY: ${LITELLM_MASTER_KEY:-sk-localdev-master}
      DATABASE_URL: postgresql://agent:localdev@postgres:5432/litellm
    volumes:
      - ./litellm/config.dev.yaml:/app/config.yaml:ro
    command: ["--config", "/app/config.yaml", "--port", "4000"]
    ports: ["4000:4000"]
volumes:
  ac-pgdata:
```

**`infra/litellm/config.dev.yaml`** (proposed): a minimal `model_list` (e.g. one Anthropic + one OpenAI alias keyed off env provider keys) plus `general_settings.master_key: os.environ/LITELLM_MASTER_KEY`. Model *routes* (`planning.deep`, `coding.default`, …) from `model-routing-policy.md` are Slice-6 work; dev only needs one working alias to prove the round-trip.

### 4.2 Drizzle Postgres track (parallel to the D1 track — do not touch `src/db/schema.ts`)
```
src/db/pg/
  schema.ts        # PG tables — start with ONE: `setup_check(id, note, created_at)` (or `tenants` if you want a real first table)
  client.ts        # createPgDb(connectionString) via drizzle-orm/node-postgres + `pg`
drizzle-pg/        # generated PG migrations (separate from ./drizzle)
drizzle.pg.config.ts
```

**`drizzle.pg.config.ts`** (proposed):
```ts
import type { Config } from "drizzle-kit";
export default {
  schema: "./src/db/pg/schema.ts",
  out: "./drizzle-pg",
  dialect: "postgresql",
  dbCredentials: { url: process.env.DATABASE_URL! },
} satisfies Config;
```

**`src/db/pg/client.ts`** (proposed — `pg` is Cloudflare's recommended Hyperdrive driver):
```ts
import { drizzle } from "drizzle-orm/node-postgres";
import { Client } from "pg";
import * as pgSchema from "./schema";

// Per-request: Hyperdrive yields a fresh connectionString; open, use, close.
export async function withPgDb<T>(
  connectionString: string,
  fn: (db: ReturnType<typeof drizzle<typeof pgSchema>>) => Promise<T>,
): Promise<T> {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    return await fn(drizzle(client, { schema: pgSchema }));
  } finally {
    await client.end(); // ctx.waitUntil(client.end()) is the perf-tuned variant
  }
}
```
> Driver note (confirmed against Cloudflare Hyperdrive docs): `node-postgres` (`pg`) is recommended for best Hyperdrive cache compatibility; `postgres-js` (`>=3.4.5`, `prepare:false`, `fetch_types:false`) is the alternative. `nodejs_compat` is already set in `wrangler.jsonc`.

### 4.3 `wrangler.jsonc` additions
```jsonc
"hyperdrive": [
  { "binding": "HYPERDRIVE", "id": "<prod-hyperdrive-id-from-create>",
    "localConnectionString": "postgres://agent:localdev@localhost:5432/agent_coordinator" }
],
"vars": { /* …existing… */ "LITELLM_BASE_URL": "http://localhost:4000" }
```
- `LITELLM_MASTER_KEY` is a **secret**, never a var (`wrangler secret put` in prod; `.dev.vars` locally).
- Prefer the env var `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` in `.dev.vars` over committing `localConnectionString` (env wins; keeps creds out of the tracked config).
- After editing, run `npm run cf-typegen` so `c.env.HYPERDRIVE` / `c.env.LITELLM_*` are typed (the control plane is not on Void — types come from `worker-configuration.d.ts`, not a Void `env.ts`).

### 4.4 `.dev.vars` additions (local only; already gitignored)
```
CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE=postgres://agent:localdev@localhost:5432/agent_coordinator
LITELLM_BASE_URL=http://localhost:4000
LITELLM_MASTER_KEY=sk-localdev-master
DATABASE_URL=postgres://agent:localdev@localhost:5432/agent_coordinator   # for drizzle-kit (local)
```

### 4.5 Dependencies (root `package.json`)
Add runtime `pg` (+ dev `@types/pg`); `drizzle-kit` and `drizzle-orm` already present. (If choosing postgres-js instead: add `postgres`.)

### 4.6 npm scripts (root `package.json`)
```
"pg:generate":      "drizzle-kit generate --config drizzle.pg.config.ts",
"pg:migrate:local": "DATABASE_URL=$DATABASE_URL drizzle-kit migrate --config drizzle.pg.config.ts",
"pg:migrate:remote":"drizzle-kit migrate --config drizzle.pg.config.ts",   # DATABASE_URL=<neon>
"dev:up":           "acdev up",
"dev:down":         "acdev down"
```

## 5. The setup system — `acdev` CLI (`packages/devtools`)

Mirror the existing `packages/deploy` (`acdeploy`) shape: **zero runtime deps**, pure `node:*`, a pure command planner + tests, a thin spawn runner, a tracked root `dev.sh` wrapper. Keep it separate from `acdeploy` because **dev/setup orchestration ≠ deploy** (different verbs, different safety profile). Reuse the patterns proven in `packages/deploy/src/{plan,runner,preflight,args}.ts`.

Commands:
| Command | Does |
|---|---|
| `acdev up` | `docker compose -f infra/docker-compose.dev.yml up -d`; wait for `postgres` healthy + LiteLLM `/health`; `pg:migrate:local`; print next steps (`npm run dev`). |
| `acdev down [--volumes]` | compose down (optionally drop `ac-pgdata`). |
| `acdev verify` | **Connectivity proof** (see §8): PG `SELECT 1` over `DATABASE_URL`; `GET $LITELLM_BASE_URL/health`; `POST /key/generate` with master key then a 1-token completion with the virtual key; assert pg migrations applied. |
| `acdev provision-prod` | **Guided** Neon + Hyperdrive provisioning (see §7). Non-destructive by default; prints each step and asks before any create. |

Preflight (like acdeploy's): `docker` present + daemon up; `infra/docker-compose.dev.yml` exists; for `provision-prod`, `wrangler whoami` + Neon auth (`neonctl`/MCP). Add `--dry-run` everywhere.

Tracked wrapper: root **`dev.sh`** (twin of `deploy.sh`) builds `packages/devtools` on first run, then forwards args. Add `"acdev": "bash dev.sh"` to root scripts.

## 6. Local dev flow (what the developer runs)

```bash
cp infra/litellm/.env.example infra/litellm/.env   # add local provider keys
./dev.sh up                                          # postgres + litellm, migrations, health
# (add CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE + LITELLM_* to .dev.vars)
npm run dev                                           # wrangler dev — Worker reaches PG via HYPERDRIVE, LiteLLM via localhost
./dev.sh verify                                       # prove all three legs
./dev.sh down                                         # stop (keep data) | --volumes to wipe
```

## 7. Push-to-prod runbook (Neon + Hyperdrive)

1. **Neon project** — create `agent-coordinator` (or reuse). Get the **connection string** (Neon dashboard / `neonctl connection-string` / Neon MCP `get_connection_string`). Use Neon's **direct (unpooled)** endpoint for Hyperdrive — Hyperdrive does its own pooling. *(Confirm pooled-vs-direct against the Neon↔Hyperdrive guide at execution.)*
2. **Hyperdrive config** — `npx wrangler hyperdrive create agent-coordinator-pg --connection-string="<neon-direct-url>"` → copy the returned `id` into `wrangler.jsonc` `hyperdrive[].id`.
3. **Secrets/vars** — `wrangler secret put LITELLM_MASTER_KEY`; set `LITELLM_BASE_URL` var to the hosted proxy URL (placeholder until hosting is chosen).
4. **Migrate Neon** — `DATABASE_URL=<neon-url> npm run pg:migrate:remote` (or Neon MCP `prepare_database_migration` → verify on a temp branch → `complete_database_migration`).
5. **Deploy** — `./deploy.sh control-plane` (the existing `acdeploy`). `wrangler dev --remote` can be used first to exercise the real Hyperdrive path before deploying.

> Neon MCP tools are available (`create_project`, `create_branch`, `get_connection_string`, `run_sql`, `prepare/complete_database_migration`) — `acdev provision-prod` can drive these, but **gate every create behind confirmation** (creating cloud resources is consequential, like the production-deploy gate).

## 8. Connectivity proof / acceptance criteria

The environment is "done" (without migrating anything real) when:
- [ ] `./dev.sh up` brings up Postgres + LiteLLM, both healthy, and applies the seed PG migration locally.
- [ ] `wrangler dev` + a temporary `GET /health/db` route returns the result of `SELECT 1` **through the `HYPERDRIVE` binding** (proves Worker→Hyperdrive→PG end-to-end locally).
- [ ] `./dev.sh verify` passes: PG reachable; LiteLLM `/health` 200; `/key/generate` mints a virtual key; a 1-token completion through that key returns 200.
- [ ] `pg:generate` + `pg:migrate:remote` apply the seed migration to a **Neon** branch and `wrangler hyperdrive create` + a deployed `/health/db` returns `SELECT 1` from Neon (proves Worker→Hyperdrive→Neon in prod).
- [ ] D1 path, existing tests, and live runs are **unchanged** (additive only).

The `/health/db` route is a throwaway connectivity probe (delete or gate behind the `__` debug pattern before Slice 4); it is the cheapest proof the wiring works.

## 9. Test strategy

- **Unit** (`acdev` planner/args, like `packages/deploy/test/plan.test.ts`): pure, no infra. Required.
- **PG-backed integration**: `@cloudflare/vitest-pool-workers` runs in workerd/miniflare; miniflare supports the Hyperdrive binding via a **local connection string** → point it at the Docker Postgres (or an **ephemeral Neon branch** created per CI run and dropped after, via Neon MCP/`neonctl`). **Validate the exact miniflare/vitest-pool-workers Hyperdrive wiring during execution** — this is the one piece I have not run; treat it as a spike at the top of the PG-integration step, with the Docker-PG fallback if miniflare emulation is insufficient.
- Keep the existing D1 vitest config untouched; PG integration tests are a separate, opt-in project so the default `npm test` stays hermetic.

## 10. Sequencing (small, verifiable steps)

1. `infra/` + `docker-compose.dev.yml` + LiteLLM config → `docker compose up` healthy by hand. *(verify: psql + curl /health)*
2. Drizzle PG track (`drizzle.pg.config.ts`, `src/db/pg/{schema,client}.ts`, seed table) → `pg:generate` + `pg:migrate:local`. *(verify: table exists in local PG)*
3. `wrangler.jsonc` Hyperdrive binding + `.dev.vars` + `cf-typegen` + throwaway `/health/db` → `wrangler dev` returns `SELECT 1`. *(verify: curl)*
4. LiteLLM env wiring + a control-plane probe that mints a virtual key. *(verify: ./dev.sh verify)*
5. `acdev` CLI (`up`/`down`/`verify`) + `dev.sh` wrapper + npm scripts + unit tests. *(verify: tests + ./dev.sh up/verify/down)*
6. Prod runbook dry-run: Neon branch + `wrangler hyperdrive create` + `pg:migrate:remote` + `wrangler dev --remote` `/health/db` from Neon. *(verify: curl against --remote)*
7. `acdev provision-prod` (guided, confirmation-gated) + docs. *(verify: --dry-run prints the full plan)*

Each step leaves the repo working and the D1 path untouched.

## 11. Open decisions (please confirm at execution)
- **D-1 (scope):** additive Postgres + keep D1 (design's split) — assumed — vs. eventually retire D1 entirely.
- **D-2 (local PG):** single Docker Postgres with two databases (`agent_coordinator` + `litellm`) — proposed — vs. two containers, vs. **Neon Local** (Docker proxy creating ephemeral branches).
- **D-3 (driver):** `pg` (node-postgres, Cloudflare-recommended) — proposed — vs. `postgres-js`.
- **D-4 (CLI home):** new `packages/devtools` `acdev` — proposed — vs. fold `setup` subcommands into `acdeploy`.
- **D-5 (Neon string for Hyperdrive):** direct/unpooled — proposed — vs. `-pooler`. Confirm against the Neon↔Hyperdrive guide.
- **D-6 (LiteLLM prod hosting):** deferred — `LITELLM_BASE_URL` is a parameter + `LITELLM_MASTER_KEY` a secret. Candidates to evaluate later: Railway/Render/Fly/Modal/CF Containers/self-host. The sandbox→LiteLLM leg needs this to be **publicly reachable** (same lesson as `CONTROL_PLANE_URL`).
- **D-7 (first PG table):** trivial `setup_check` (pure plumbing proof) — proposed — vs. start with a real table like `tenants` to front-load Slice 4.

## 12. Risks & gotchas
- Hyperdrive pooling/caching are **off** in `wrangler dev` (`localConnectionString` = direct). Use `wrangler dev --remote` to exercise real Hyperdrive before trusting prod behavior.
- Never bake provider keys or the master key into images or snapshots (`docker-image-strategy.md`); `.dev.vars` and `infra/litellm/.env` stay gitignored.
- `pg`/`postgres-js` on Workers require `nodejs_compat` (already set) and per-request connect/close (no module-scope client).
- The seed `/health/db` route must not ship to prod un-gated — remove it or put it behind the `__` debug gate (Slice 2's positive prod gate).
- This is **additive**: do not point existing D1 reads/writes at Postgres in this slice. The cutover is Slice 4.

## 13. What this unblocks
- **Slice 4** (durable run record): schema lands in `src/db/pg/schema.ts`, flush path from `SessionDO`, migrations via the track built here. The environment already exists.
- **Slice 6** (LiteLLM gateway + virtual keys + signed contract): the proxy, master key, and `LITELLM_BASE_URL` plumbing already exist; that slice adds route management, run-scoped key mint in `doSpawn`, and removes raw BYOK injection.
