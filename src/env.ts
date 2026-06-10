export type Env = {
  DB: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  RESEND_API_KEY: string;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  SESSION_DO: DurableObjectNamespace;
  /**
   * Per-org platform-events hub (OrgEventsDO). Optional so test bindings and any
   * pre-events deploy still type-check; producers (pushOrgEvent) no-op when it's
   * absent.
   */
  ORG_EVENTS?: DurableObjectNamespace;
  /**
   * Cloudflare Hyperdrive → Postgres (pg0 locally, Neon in prod). Optional so
   * test bindings (which don't provision Hyperdrive) and any pre-Postgres
   * deploy still type-check; the durable-run flush no-ops when it's absent.
   */
  HYPERDRIVE?: Hyperdrive;
  CONTROL_PLANE_URL: string;
  MODAL_API_URL: string;
  MODAL_API_SECRET: string;
  GITHUB_APP_ID: string;
  GITHUB_APP_PRIVATE_KEY: string;
  // Hardcoded git clone credential (a PAT) — the pre-GitHub-App path. When set,
  // doSpawn uses it as the clone_token and SKIPS the App resolver entirely, so
  // cloning works without a GitHub App installation. The App resolver stays as
  // the fallback for when we circle back to it (a dedicated setup page).
  GITHUB_CLONE_TOKEN?: string;
  // HMAC secret for verifying inbound GitHub App webhooks (POST /api/webhooks/github).
  // Production: `wrangler secret put GITHUB_WEBHOOK_SECRET`. Dev/test: .dev.vars / bindings.
  GITHUB_WEBHOOK_SECRET?: string;
  ENCRYPTION_KEY: string;
  ENCRYPTION_KEY_PREVIOUS?: string;
  // Set in dev/test (`.dev.vars`, vitest bindings); ABSENT in production
  // wrangler.jsonc. Gates local-only surfaces (inject-test-session, DO `__`
  // debug actions) to 404 in production.
  ALLOW_LOCAL_ORIGIN?: string;
  // "enforce" → hard-deny on failed repo entitlement; anything else → shadow
  // (log-only). Read by both the Worker (session create) and the DO (spawn re-check).
  ENTITLEMENT_ENFORCE?: string;
  // Kill-switch for the durable run flush (T1). "1" → skip the Postgres write
  // (best-effort durability, never blocks the run). Unset in prod/dev so runs
  // flush; set in the vitest pool so the suite never opens real pg connections.
  RUN_FLUSH_DISABLED?: string;
  // Activation flag for the daily repo-image-build cron (0 2 * * *). "1" → run.
  // Default (unset/"0") → the scheduled handler is a deliberate no-op: the cron's
  // data layer (repo_images / session_snapshots / the session repo columns) is
  // not yet provisioned in D1 or Postgres, so every query would silently no-op
  // (errors swallowed by safeRead). Flip to "1" only once that data layer exists
  // and is consumed. See src/cron/repo-image-build.ts.
  REPO_IMAGE_CRON_ENABLED?: string;
  // LiteLLM gateway (T5). When set, doSpawn mints a run-scoped virtual key and
  // injects it (as OPENAI_API_KEY) + OPENAI_BASE_URL. Optional so deployments
  // not yet on the gateway keep the legacy path.
  LITELLM_BASE_URL?: string;
  LITELLM_MASTER_KEY?: string;
  // Transition flag for the BYOK strip. "1" → strip raw provider keys from the
  // sandbox (the no-raw-key end-state). Default (unset) → KEEP raw BYOK so models
  // the gateway does not yet route still run. Stripping unconditionally would
  // break every real run until the LiteLLM route table serves its models, so the
  // strip is opt-in and flipped per-deployment once routing is in place.
  LITELLM_STRIP_BYOK?: string;
  // Model-gateway layer selector (swappable adapters in src/lib/model-gateway).
  // "litellm" (default) | "bifrost". Bifrost's OSS core does BYOK (per-tenant
  // provider-key registration) that LiteLLM gates behind Enterprise — see
  // infra/bifrost/README.md.
  MODEL_GATEWAY?: string;
  // Bifrost gateway base URL + optional admin auth for its governance API
  // (/api/governance/*, /api/providers/*). Used only when MODEL_GATEWAY=bifrost.
  BIFROST_BASE_URL?: string;
  BIFROST_API_KEY?: string;
  // Direct/BYOK mode (MODEL_GATEWAY=direct): no managed gateway. The tenant's own
  // provider key (a tenant secret) is used directly. Optional OpenAI-compatible base
  // URL (e.g. https://openrouter.ai/api/v1) injected as OPENAI_BASE_URL; unset → the
  // provider's own default endpoint.
  MODEL_PROVIDER_BASE_URL?: string;
  // "controller" → routes spawn + message loop through the decoupled port
  // layer (DoAgentController with fakes) instead of the real Modal sandbox
  // path. Dev/test only; absent in production.
  SANDBOX_RUNTIME?: string;
};
