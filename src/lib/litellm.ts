import type { Env } from "../env";
import { PROVIDER_API_KEYS } from "./crypto";

/**
 * LiteLLM gateway — run-scoped virtual keys (T5).
 *
 * The security invariant this module exists to enforce: a sandbox NEVER receives
 * a raw provider key. Instead `doSpawn` mints a short-lived, run-scoped virtual
 * key here and injects only that (as `OPENAI_API_KEY`) plus `OPENAI_BASE_URL`
 * pointing at the gateway. Model spend is then attributable to the run and the
 * credential dies with it (revoked on stop/cleanup).
 */

/**
 * Provider secret env-var names that must be stripped from the sandbox env once
 * the gateway is in play. Superset of `PROVIDER_API_KEYS` plus the OpenCode
 * `ZAI_CODING_PLAN` alias (see sandbox-runtime/bin/write-auth.js mappings).
 */
export const SANDBOX_PROVIDER_SECRET_KEYS: ReadonlySet<string> = new Set([
  ...PROVIDER_API_KEYS,
  "ZAI_CODING_PLAN",
]);

export interface MintRunKeyInput {
  /** = run/session id. Carried in key metadata for attribution. */
  runId: string;
  /** organization_id — the tenant the spend belongs to. */
  tenantId: string;
  /** Whole-stack trace id, for joining gateway spend to the run trace. */
  traceId?: string | null;
}

function gatewayBase(env: Env): string | null {
  const base = env.LITELLM_BASE_URL?.replace(/\/+$/, "");
  return base && env.LITELLM_MASTER_KEY ? base : null;
}

/** True when the LiteLLM gateway is configured for this deployment. */
export function isGatewayConfigured(env: Env): boolean {
  return gatewayBase(env) !== null;
}

/**
 * Return a copy of `secrets` with every model-provider key removed, so raw BYOK
 * never reaches the sandbox once the gateway is active. Non-provider tenant
 * secrets (build tokens, app config, …) are preserved.
 */
export function stripProviderSecrets(
  secrets: Record<string, string>,
): { sanitized: Record<string, string>; stripped: string[] } {
  const sanitized: Record<string, string> = {};
  const stripped: string[] = [];
  for (const [key, value] of Object.entries(secrets)) {
    if (SANDBOX_PROVIDER_SECRET_KEYS.has(key)) stripped.push(key);
    else sanitized[key] = value;
  }
  return { sanitized, stripped };
}

/**
 * Mint a short-lived, run-scoped LiteLLM virtual key. Throws on any failure so
 * the caller stays fail-closed (no raw-BYOK fallback). Logs nothing — the
 * returned secret is the caller's responsibility to handle name-only.
 */
export async function mintRunVirtualKey(env: Env, input: MintRunKeyInput): Promise<string> {
  const base = gatewayBase(env);
  if (!base) throw new Error("LiteLLM gateway not configured");
  const res = await fetch(`${base}/key/generate`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.LITELLM_MASTER_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      // Short-lived: the key is meant to live only as long as the run.
      duration: "24h",
      metadata: {
        run_id: input.runId,
        tenant_id: input.tenantId,
        trace_id: input.traceId ?? null,
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`LiteLLM /key/generate failed: ${res.status}`);
  }
  const body = (await res.json()) as { key?: string };
  if (!body.key) throw new Error("LiteLLM /key/generate returned no key");
  return body.key;
}

/**
 * Revoke a run-scoped virtual key. Best-effort: returns false (never throws) on
 * any failure — revocation is durability hygiene, not part of the live path.
 */
export async function revokeRunVirtualKey(env: Env, key: string): Promise<boolean> {
  const base = gatewayBase(env);
  if (!base || !key) return false;
  try {
    const res = await fetch(`${base}/key/delete`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.LITELLM_MASTER_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ keys: [key] }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
