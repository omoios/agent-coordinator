# Deploying agent-coordinator

How to ship every part of this repo, and the `acdeploy` CLI that orchestrates it.

For the **first-time** Modal ⇄ control-plane handshake and the hard-won Modal
gotchas (WSS callbacks, `ALLOWED_CONTROL_PLANE_HOSTS`, model availability), read
[`deployment-guide.md`](./deployment-guide.md) — this doc is the day-to-day
"push it up" runbook and assumes that one-time setup is done.

## The deployable units

| Unit | Path | What deploys | Command | Target |
|---|---|---|---|---|
| **control-plane** | repo root | Hono API Worker + `SessionDO` + D1 | `wrangler deploy` | Cloudflare (`*.workers.dev`) |
| **modal** | `packages/modal-infra` | `open-inspect` app + sandbox image | `modal deploy deploy.py` | Modal |
| **chat** | `packages/chat` | Void SPA (Vite + Hono) | `void deploy` | Cloudflare (via Void) |

Two things that **don't deploy on their own**:

- `packages/sandbox-runtime` — the supervisor + bridge that run *inside* a
  sandbox. It is **baked into the Modal image**, so it ships transitively when
  you deploy `modal`. There is no separate deploy step.
- `packages/web` is a legacy plain-Vite SPA superseded by `chat`; it has no
  deploy target and is intentionally excluded from `acdeploy`.
- `packages/{sdk,cli,assistant-adapter,tool-renderers}` are `private` and built
  locally; they are not published.

## Quick start — the `acdeploy` CLI

`acdeploy` (in `packages/deploy`) runs each unit's real deploy command in a safe
order, after fast preflight checks. **Always dry-run first** to see the plan:

```bash
./deploy.sh all --dry-run        # print the plan, run nothing
./deploy.sh all                   # control-plane → chat → modal (billable last)
./deploy.sh control-plane         # just the Worker
./deploy.sh control-plane --migrate   # remote D1 migrations, then deploy
./deploy.sh chat                   # just the Void SPA
./deploy.sh chat --skip-build      # reuse the existing build
./deploy.sh modal --yes            # skip the billable-step confirmation
```

`./deploy.sh` (repo root) builds the CLI on first run, then forwards args. Equivalents:
`npm run acdeploy -- all --dry-run`, or `node packages/deploy/dist/index.js …`.

### Targets & flags

```
acdeploy <control-plane | modal | chat | all> [flags]

  -n, --dry-run         Print the plan and exit; run nothing
      --migrate         Run remote D1 migrations before the control-plane deploy
      --skip-build      Pass --skip-build through to `void deploy` (chat only)
      --skip-preflight  Skip prerequisite checks (escape hatch)
  -y, --yes             Skip the confirmation prompt for billable steps
  -h, --help            Show help
```

### `all` ordering

`all` runs **control-plane → chat → modal**: cheap/fast units first so a failure
surfaces in seconds, and the **billable Modal image build runs last** so a typo
in an earlier target never triggers it. For *redeploys* there is no hard artifact
dependency between units — the control-plane ⇄ Modal handshake is one-time
secret/config (see `deployment-guide.md`).

### Preflight

Before running anything, `acdeploy` checks the prerequisites for the chosen
target and prints actionable fixes if any fail — so you never discover a missing
login deep inside a 10-minute Modal build:

- **control-plane**: `wrangler` installed at the repo root; `wrangler whoami` succeeds.
- **modal**: `modal` CLI installed; `modal profile current` succeeds; `deploy.py` present.
- **chat**: `void` installed in `packages/chat`; `~/.void/config.json` exists (logged in); `.void/project.json` exists (project linked).

`acdeploy` never mutates secrets and never runs git — it only deploys.

## First-time setup (per unit)

### control-plane (Cloudflare)

1. `npx wrangler login`
2. Set production secrets (the `ENCRYPTION_KEY` in `wrangler.jsonc` `vars` is a
   **dev placeholder** — production MUST override it):
   ```bash
   wrangler secret put ENCRYPTION_KEY
   wrangler secret put BETTER_AUTH_SECRET
   wrangler secret put RESEND_API_KEY
   wrangler secret put GITHUB_CLIENT_SECRET
   wrangler secret put GITHUB_APP_PRIVATE_KEY
   wrangler secret put MODAL_API_SECRET      # must equal Modal's internal-api MODAL_API_SECRET
   ```
3. D1 migrations (needs `CLOUDFLARE_API_TOKEN` in env):
   ```bash
   npm run db:generate          # after a schema change in src/db/
   npm run db:migrate:remote    # or: acdeploy control-plane --migrate
   ```

### modal (data plane)

1. `pip install modal && modal setup`
2. Create secrets (see `packages/modal-infra/README.md` and `deployment-guide.md`):
   ```bash
   modal secret create internal-api \
     MODAL_API_SECRET=<same as the Worker's> \
     ALLOWED_CONTROL_PLANE_HOSTS=<your-worker-host>.workers.dev
   modal secret create llm-api-keys ANTHROPIC_API_KEY=...
   modal secret create github-app GITHUB_APP_ID=... GITHUB_APP_PRIVATE_KEY=... GITHUB_APP_INSTALLATION_ID=...
   ```
   > `ALLOWED_CONTROL_PLANE_HOSTS` is mandatory — sandbox callbacks fail closed
   > with `400 security.hosts_not_configured` if the Worker host isn't listed.

### chat (Void)

The chat package is **not linked yet**. One-time:

1. `cd packages/chat && npm install`
2. `npx void auth login`
3. `npx void project link` (or create a project), or set `VOID_PROJECT`.

After that, `acdeploy chat` works. For CI, `void init --github` scaffolds a
`.github/workflows/deploy.yml`.

## Known gaps (not yet wired)

- **Cron is dead**: `wrangler.jsonc` declares a `0 2 * * *` trigger but
  `src/index.ts` exports only the Hono `fetch` handler (no `scheduled`), so
  `handleRepoImageCron` never fires. Wire it (`export default { fetch, scheduled }`)
  or drop the trigger.
- **No deploy in CI**: `.github/workflows/ci.yml` only runs tests. Deploys are
  manual via `acdeploy` (or each unit's command).
- `packages/web` has no deploy path (superseded by `chat`).

## Under the hood (what `acdeploy` shells out to)

| Step | Command | cwd |
|---|---|---|
| control-plane | `npm run deploy` (`wrangler deploy`) | repo root |
| control-plane `--migrate` | `npm run db:migrate:remote` | repo root |
| chat | `npx void deploy [--skip-build]` | `packages/chat` |
| modal | `modal deploy deploy.py` | `packages/modal-infra` |

So you can always bypass the CLI and run the raw command yourself.
