import { COMPOSE_FILE, LOCAL_PG_URL } from "./constants.js";
import type { Action, CommandName, Flags } from "./types.js";

export const COMMANDS: readonly CommandName[] = [
  "up",
  "down",
  "verify",
  "provision-prod",
];

export function isCommandName(value: string): value is CommandName {
  return COMMANDS.includes(value as CommandName);
}

const composeArgs = (...rest: string[]): string[] => [
  "compose",
  "-f",
  COMPOSE_FILE,
  ...rest,
];

/**
 * Build the ordered action list for a command. Pure: depends only on its
 * arguments, so the whole command surface is unit-testable without Docker,
 * pg0, or the network.
 */
export function buildPlan(
  command: CommandName,
  flags: Flags,
  repoRoot: string,
): Action[] {
  switch (command) {
    case "up":
      return [
        { kind: "ensure-pg0", id: "pg0", label: "Ensure pg0 app instance is running" },
        {
          kind: "shell",
          id: "compose-up",
          label: "Start LiteLLM stack (docker compose up -d)",
          command: "docker",
          args: composeArgs("up", "-d"),
          cwd: repoRoot,
        },
        { kind: "wait-litellm", id: "litellm-health", label: "Wait for LiteLLM to be healthy" },
        {
          // Stable named tunnel (ac-bridge.omoios.dev → local worker :8789) so the
          // Modal sandbox bridge can call back. Idempotent + coexists with a
          // `cloudflared service install` daemon: only starts a copy if no
          // cloudflared process is already running.
          kind: "shell",
          id: "ac-bridge-tunnel",
          label: "Ensure ac-bridge cloudflared tunnel is running (→ :8789)",
          command: "sh",
          args: [
            "-c",
            "pgrep -f cloudflared >/dev/null 2>&1 && echo 'cloudflared already running — ac-bridge tunnel up' || { nohup cloudflared tunnel run ac-bridge >/tmp/ac-bridge-tunnel.log 2>&1 & echo 'started ac-bridge tunnel (log: /tmp/ac-bridge-tunnel.log)'; }",
          ],
          cwd: repoRoot,
        },
        {
          kind: "shell",
          id: "pg-migrate",
          label: "Apply Postgres migrations (pg:migrate:local)",
          command: "npm",
          args: ["run", "pg:migrate:local"],
          cwd: repoRoot,
          env: { DATABASE_URL: LOCAL_PG_URL },
        },
        {
          kind: "note",
          id: "next",
          label: "Next steps",
          lines: [
            "Local dev stack is up.",
            "  • App Postgres (pg0):  " + LOCAL_PG_URL,
            "  • LiteLLM proxy:       http://localhost:4000",
            "  • Start the worker:    npm run dev   (then GET /health/db proves Hyperdrive→Postgres)",
            "  • Verify everything:   ./dev.sh verify",
          ],
        },
      ];

    case "down": {
      const actions: Action[] = [
        {
          kind: "shell",
          id: "compose-down",
          label: flags.volumes
            ? "Stop LiteLLM stack + drop its data volume"
            : "Stop LiteLLM stack (keep data)",
          command: "docker",
          args: flags.volumes ? composeArgs("down", "-v") : composeArgs("down"),
          cwd: repoRoot,
        },
      ];
      if (flags.stopDb) {
        actions.push({
          kind: "shell",
          id: "pg0-stop",
          label: "Stop pg0 app instance",
          command: "pg0",
          args: ["stop", "--name", "agent-coordinator"],
          cwd: repoRoot,
        });
      }
      return actions;
    }

    case "verify":
      return [
        { kind: "check-pg", id: "pg", label: "Postgres (pg0) answers select 1" },
        {
          kind: "check-litellm",
          id: "litellm",
          label: "LiteLLM health + virtual key + mock completion",
        },
      ];

    case "provision-prod":
      return [
        {
          kind: "note",
          id: "runbook",
          label: "Production provisioning runbook (review, then run each step)",
          lines: [
            "1. Neon project + DIRECT (unpooled) connection string:",
            "     neonctl projects create --name agent-coordinator   (or Neon MCP create_project)",
            "     neonctl connection-string --project <id>",
            "2. Cloudflare Hyperdrive config:",
            "     npx wrangler hyperdrive create agent-coordinator-pg --connection-string=<neon-direct-url>",
            "     → copy the returned id into wrangler.jsonc hyperdrive[].id",
            "3. Secrets / vars:",
            "     npx wrangler secret put LITELLM_MASTER_KEY",
            "     set LITELLM_BASE_URL (var or secret) to the hosted proxy URL",
            "4. Migrate Neon:",
            "     DATABASE_URL=<neon-url> npm run pg:migrate:remote",
            "5. Deploy:  ./deploy.sh control-plane   (or: wrangler dev --remote to test first)",
            "",
            "Note: this command prints the runbook only — it never creates cloud resources.",
          ],
        },
      ];
  }
}
