// Boot-time environment validation. A missing required secret/var (e.g. an
// operator forgot `wrangler secret put ENCRYPTION_KEY`) otherwise surfaces as a
// confusing 500 deep inside a request — or, worse, silently degrades (auth fails
// closed, crypto throws, Modal spawn 401s). This module names the gap up front.
//
// Enforcement mirrors the ENTITLEMENT_ENFORCE idiom: default is SHADOW
// (log-only, never blocks traffic — so a misconfigured deploy can't rollback-loop
// the worker), flipped to "enforce" per-deployment once the secret set is
// confirmed. The deploy preflight (packages/deploy/src/preflight.ts) checks the
// SECRET subset of REQUIRED_KEYS before a deploy; keep the two lists in sync.
import type { MiddlewareHandler } from "hono";
import { structuredLog } from "./logger";

/**
 * String env keys the worker MUST have to serve its core surface (auth, crypto,
 * Modal spawn, GitHub App). Missing any of these means a core subsystem is
 * broken. The SECRET subset (not in wrangler.jsonc `vars`) is mirrored in the
 * deploy preflight's REQUIRED_SECRETS.
 */
const REQUIRED_KEYS = [
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "ENCRYPTION_KEY",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "MODAL_API_SECRET",
  "MODAL_API_URL",
  "CONTROL_PLANE_URL",
  "RESEND_API_KEY",
] as const;

/** Bindings (objects, not strings) the worker can't run without. */
const REQUIRED_BINDINGS = ["HYPERDRIVE", "SESSION_DO"] as const;

type EnvLike = Record<string, unknown>;

function isPresentString(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Returns the names of required env vars/bindings that are absent or blank.
 * Empty array = fully configured. Pure — no logging, no side effects — so it can
 * be unit-tested and reused by the boot middleware and any preflight.
 */
export function validateRequiredEnv(env: EnvLike): string[] {
  const missing: string[] = [];

  for (const key of REQUIRED_KEYS) {
    if (!isPresentString(env[key])) missing.push(key);
  }
  for (const binding of REQUIRED_BINDINGS) {
    if (env[binding] == null) missing.push(binding);
  }

  // Clone credential: doSpawn needs EITHER a clone PAT (GITHUB_CLONE_TOKEN, which
  // bypasses the App resolver, session-do.ts) OR the GitHub App pair. So the App
  // pair is required only when no clone token is set. A deploy with neither path
  // can't clone repos.
  if (!isPresentString(env.GITHUB_CLONE_TOKEN)) {
    if (!isPresentString(env.GITHUB_APP_ID)) missing.push("GITHUB_APP_ID");
    if (!isPresentString(env.GITHUB_APP_PRIVATE_KEY)) {
      missing.push("GITHUB_APP_PRIVATE_KEY");
    }
  }
  // NOTE: GITHUB_WEBHOOK_SECRET is intentionally NOT required — inbound webhooks
  // degrade gracefully (POST /api/webhooks/github returns 503 "not configured").

  // Billing on → the Autumn (Stripe-proxy) secret is required.
  if (env.BILLING_ENABLED === "1" && !isPresentString(env.AUTUMN_SECRET_KEY)) {
    missing.push("AUTUMN_SECRET_KEY");
  }

  // Model gateway: "litellm" is the code default, so an unset value means litellm
  // and needs the master key; "bifrost" needs its base URL; "direct" needs none.
  const gateway = (
    isPresentString(env.MODEL_GATEWAY) ? (env.MODEL_GATEWAY as string) : "litellm"
  ).toLowerCase();
  if (gateway === "litellm" && !isPresentString(env.LITELLM_MASTER_KEY)) {
    missing.push("LITELLM_MASTER_KEY");
  }
  if (gateway === "bifrost" && !isPresentString(env.BIFROST_BASE_URL)) {
    missing.push("BIFROST_BASE_URL");
  }

  return missing;
}

// One structured error per distinct missing-signature per isolate — enough for
// an operator to see the gap once without flooding logs on every request.
const loggedSignatures = new Set<string>();

/**
 * Hono middleware: validates the env on each request (cheap — a dozen property
 * checks). On a gap it logs once, and ONLY in `ENV_VALIDATION_ENFORCE=enforce`
 * mode fails closed with 503 (the /health liveness probe stays reachable so an
 * operator can still confirm the worker is up). Default (shadow) continues.
 */
export const envValidationMiddleware: MiddlewareHandler = async (c, next) => {
  const env = c.env as EnvLike;
  const missing = validateRequiredEnv(env);

  if (missing.length > 0) {
    const enforce = env.ENV_VALIDATION_ENFORCE === "enforce";
    const signature = missing.join(",");
    if (!loggedSignatures.has(signature)) {
      loggedSignatures.add(signature);
      structuredLog("error", "env.misconfigured", { missing, enforce });
    }
    if (enforce && new URL(c.req.url).pathname !== "/health") {
      // Names of missing vars go to the log (operator-only), NOT the response —
      // the 503 is pre-auth, so don't disclose which subsystem is unconfigured.
      return c.json({ error: "env_misconfigured" }, 503);
    }
  }

  await next();
};
