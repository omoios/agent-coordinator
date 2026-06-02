export type Env = {
  DB: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  RESEND_API_KEY: string;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  SESSION_DO: DurableObjectNamespace;
  CONTROL_PLANE_URL: string;
  MODAL_API_URL: string;
  MODAL_API_SECRET: string;
  GITHUB_APP_ID: string;
  GITHUB_APP_PRIVATE_KEY: string;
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
};
