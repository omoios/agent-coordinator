// Single source of truth for the local dev stack. Keep in sync with
// wrangler.jsonc (HYPERDRIVE localConnectionString), package.json (pg:migrate:local
// default), and infra/docker-compose.dev.yml.

/** pg0 named instance for this project's app Postgres. */
export const PG0_INSTANCE = "agent-coordinator";
export const PG0_PORT = 5440;
export const PG0_DATABASE = "agent_coordinator";

/** Local app-Postgres URL (pg0). Hyperdrive's localConnectionString points here. */
export const LOCAL_PG_URL = `postgresql://postgres:postgres@127.0.0.1:${PG0_PORT}/${PG0_DATABASE}`;

/** LiteLLM proxy (infra/docker-compose.dev.yml). */
export const LITELLM_DEFAULT_URL = "http://localhost:4000";
export const LITELLM_DEFAULT_MASTER_KEY = "sk-localdev-master";

/** The keyless mock route defined in infra/litellm/config.dev.yaml. */
export const MOCK_MODEL = "dev-mock";
export const MOCK_EXPECTED = "pong-from-litellm";

/** Compose file, relative to repo root. */
export const COMPOSE_FILE = "infra/docker-compose.dev.yml";
