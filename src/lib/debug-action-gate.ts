/**
 * The SessionDO exposes a handful of test/debug-only HTTP actions, namespaced
 * with a `__` prefix (`__init`, `__trigger_alarm`, `__set_processing_time`).
 * They must never be reachable in production: `__init` lets the caller rewrite
 * the session's `organization_id` and `auth_token_hash` and returns the raw
 * sandbox token, which — combined with the per-tenant secret injection in
 * spawnSandbox — is a cross-tenant escalation path.
 *
 * They are hard-gated to local/dev exactly like `POST /api/inject-test-session`:
 * `ALLOW_LOCAL_ORIGIN` is set in dev/test (see `.dev.vars` / vitest bindings)
 * and is absent from production `wrangler.jsonc` vars.
 *
 * This gate is required because `POST|GET /api/sessions/:id/ws` forwards the
 * raw request (preserving `?action=__init`) to the DO, whereas every other
 * DO-forwarding route rebuilds the URL and strips the query string.
 */

/** The one value of ALLOW_LOCAL_ORIGIN that enables local/dev-only surfaces. */
const LOCAL_DEV_FLAG = "1";

/**
 * Positive assertion that we are in a local/dev (non-production) environment.
 *
 * This is an EXACT match against `"1"` on purpose. A truthiness check
 * (`!!env.ALLOW_LOCAL_ORIGIN`) is a footgun: it treats `"0"` / `"false"` as
 * "local dev" and silently opens local-only surfaces in a misconfigured
 * production. Dev/test set the flag to exactly `"1"` (see vitest bindings and
 * auth.ts trustedOrigins); production omits it entirely.
 */
export function isLocalDevEnvironment(env: { ALLOW_LOCAL_ORIGIN?: string }): boolean {
  return env.ALLOW_LOCAL_ORIGIN === LOCAL_DEV_FLAG;
}

/**
 * @returns true when the action is a `__` debug action AND we are not in
 *          local/dev, i.e. the request must be refused with a 404.
 */
export function isProductionBlockedDebugAction(
  action: string | null,
  env: { ALLOW_LOCAL_ORIGIN?: string },
): boolean {
  return action !== null && action.startsWith("__") && !isLocalDevEnvironment(env);
}
