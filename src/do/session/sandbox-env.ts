/**
 * SessionDO secret-resolution + sandbox-env collaborators (DO slice D2).
 *
 * Extracted VERBATIM from SessionDO so the secret/env cluster lives off the DO.
 * This module is the SOURCE of the privilege-escalation closure
 * (`mergeSandboxEnvVars` + `RESERVED_SYSTEM_KEYS`); session-do.ts re-exports both
 * so existing importers (test/integration/system-var-merge.test.ts) are unchanged.
 *
 * The DO keeps thin private delegates that pass `this.log` into the functions
 * here. `SessionInfo` is imported type-only (erased at runtime) so there is no
 * runtime import cycle with session-do.ts.
 *
 * SECURITY: `mergeSandboxEnvVars` order is load-bearing — user secrets first, then
 * any RESERVED_SYSTEM_KEYS dropped so the system value always wins. Reordering
 * re-opens a privilege-escalation path (.opencode/rules/multi-tenant-invariants.md).
 */
import { type Env } from "../../env";
import { eq, and } from "drizzle-orm";
import { getPgDb } from "../../db/pg/pool";
import { createSecretRepo, type AccessPrincipal } from "../../lib/secret-repo";
import { member } from "../../db/pg/auth-schema";
import { owner as ownerRole, admin as adminRole, member as memberRole } from "../../lib/permissions";
import { SecretError } from "../../lib/crypto";
import type { Logger } from "../../lib/logger";
import type { SessionInfo } from "../session-do";

// Capability grants by role, derived from the single RBAC source of truth in
// lib/permissions.ts. Mirrors the ROLE_STATEMENTS map in src/index.ts so the
// DO-side runtime-secret gate matches the route-side requireCapability gates.
const ROLE_STATEMENTS: Record<string, Record<string, readonly string[]>> = {
  owner: ownerRole.statements,
  admin: adminRole.statements,
  member: memberRole.statements,
};

// Reserved system keys that cannot be overridden by user secrets
export const RESERVED_SYSTEM_KEYS = new Set([
  "SANDBOX_ID",
  "CONTROL_PLANE_URL",
  "SANDBOX_AUTH_TOKEN",
  "REPO_OWNER",
  "REPO_NAME",
  "PYTHONUNBUFFERED",
  // Phase 5: environment-profile fields are set only via the verified-profile
  // gate (buildEnvironmentSpawnFields), never user secrets. Reserve them so a
  // same-named tenant secret is dropped here and logged via secrets.repo_override
  // rather than smuggling code-executing setup commands into the sandbox.
  "ENVIRONMENT_SETUP_COMMANDS",
  "ENVIRONMENT_BASE_IMAGE",
  // Internal control-plane preference, not a secret and not a sandbox env var.
  // Persisted as an org-scoped tenant_secret by PUT /api/models/defaults (see
  // MODEL_DEFAULT_SECRET_KEY in src/index.ts). Reserve it so the org-scope row is
  // DROPPED here rather than leaking a literal __MODEL_DEFAULT__ var into every
  // sandbox the org spawns. (No system var supplies it, so it's simply removed.)
  "__MODEL_DEFAULT__",
  // Authenticated run owner, injected at spawn from the session's actor_user_id
  // (prod) / contract.principal.userId (local). RESERVED so a tenant secret can
  // never spoof the run owner — the sandbox/agent NEVER derives userId.
  "RUN_USER_ID",
]);

/**
 * Pure system-var merge (privilege-escalation closure). User secrets are applied
 * first, but any key in RESERVED_SYSTEM_KEYS is dropped from the user set so the
 * system value ALWAYS wins — re-ordering this re-opens a privilege-escalation
 * path (see .opencode/rules/multi-tenant-invariants.md). Returns the merged vars
 * plus the reserved keys a user tried to set (for logging). Exported (with
 * RESERVED_SYSTEM_KEYS) so the invariant can be unit-tested directly, off the DO.
 */
export function mergeSandboxEnvVars(
  userSecrets: Record<string, string>,
  systemVars: Record<string, string>,
): { envVars: Record<string, string>; overriddenKeys: string[] } {
  const envVars: Record<string, string> = {};
  const overriddenKeys: string[] = [];
  for (const [key, value] of Object.entries(userSecrets)) {
    if (!RESERVED_SYSTEM_KEYS.has(key)) {
      envVars[key] = value;
    } else {
      overriddenKeys.push(key);
    }
  }
  for (const [key, value] of Object.entries(systemVars)) {
    envVars[key] = value;
  }
  return { envVars, overriddenKeys };
}

/**
 * Build environment variables for sandbox spawn.
 * Merge order: user vars first, system vars override reserved keys.
 * This prevents malicious user secrets from shadowing system-critical keys.
 */
export function buildSandboxEnvVars(
  userSecrets: Record<string, string>,
  systemVars: Record<string, string>,
  log: Logger,
): Record<string, string> {
  const { envVars, overriddenKeys } = mergeSandboxEnvVars(userSecrets, systemVars);
  if (overriddenKeys.length > 0) {
    log.info("secrets.repo_override", {
      keys: overriddenKeys,
      count: overriddenKeys.length,
    });
  }
  return envVars;
}

/**
 * Fetch and decrypt the effective tenant secrets for a run, resolving across
 * the generalized scope model (org → team → repo → environment → user → run,
 * later wins on key collision). The `target` selects which scopes apply; the
 * resolver applies per-row exclusions and per-secret access policies, where
 * `initiatingUserId` is the principal whose access-policy/role grants govern
 * which secrets are visible.
 *
 * Provider key decryption failures propagate (throw) to halt spawn.
 * Non-provider key failures are silently skipped.
 * Supports ENCRYPTION_KEY_PREVIOUS for key rotation fallback.
 */
export async function fetchTenantSecrets(
  env: Env,
  organizationId: string,
  target: {
    repoOwner?: string;
    repoName?: string;
    environmentId?: string;
    teamId?: string;
    userId?: string;
    runId?: string;
    principals?: readonly AccessPrincipal[];
  } = {},
  log: Logger,
): Promise<Record<string, string>> {
  if (!organizationId || !env.ENCRYPTION_KEY) {
    if (!env.ENCRYPTION_KEY && organizationId) {
      log.info("secrets.fallback_used", {
        organization_id: organizationId,
        reason: "no_encryption_key",
      });
    }
    return {};
  }

  try {
    const db = getPgDb(env.HYPERDRIVE?.connectionString ?? "");
    const secretRepo = createSecretRepo(db, {
      previousKey: env.ENCRYPTION_KEY_PREVIOUS,
      logger: log,
    });

    // The resolver runs as the initiating principal so per-secret access
    // policies (allowlist narrowing) and role grants are evaluated against
    // the user who created the run, not a synthetic "system" identity.
    const ctx = {
      userId: target.userId ?? "system",
      organizationId,
    };

    log.info("secrets.effective_fetch", {
      organization_id: organizationId,
      repo_owner: target.repoOwner ?? null,
      repo_name: target.repoName ?? null,
      environment_id: target.environmentId ?? null,
      team_id: target.teamId ?? null,
      run_id: target.runId ?? null,
    });

    return await secretRepo.getEffectiveSecrets(
      ctx,
      env.ENCRYPTION_KEY,
      {
        repoOwner: target.repoOwner,
        repoName: target.repoName,
        environmentId: target.environmentId,
        teamId: target.teamId,
        userId: target.userId,
        runId: target.runId,
        principals: target.principals,
      },
      env.ENCRYPTION_KEY_PREVIOUS,
    );
  } catch (error) {
    if (error instanceof SecretError) {
      // Provider-key decryption failure: surface it for observability (key
      // names/reason only, never values), then halt spawn — the caller
      // treats a thrown SecretError as fatal.
      log.error("secrets.decrypt_failed", {
        organization_id: organizationId,
        reason: "provider_key_decrypt_failed",
      });
      throw error;
    }
    log.error("secrets.decrypt_failed", {
      error,
      organization_id: organizationId,
    });
    log.error("secrets.fetch.error", { error });
    log.warn("secrets.fallback_used", {
      organization_id: organizationId,
      reason: "decrypt_failed",
    });
    return {};
  }
}

/**
 * Whether the initiating principal holds `secret:use_runtime` — the
 * capability required to inject org/tenant secrets into a run. Mirrors the
 * route-side requireCapability gate, but evaluated DO-side at spawn against
 * the run's actor. Fails closed: no actor, no membership, unknown role, or a
 * role whose grant lacks `secret:use_runtime` => false (no secrets injected).
 * Per-secret access policies (allowlist narrowing) are applied separately by
 * the resolver via the initiating principal threaded into getEffectiveSecrets.
 */
export async function resolveRuntimeSecretPrincipal(
  env: Env,
  organizationId: string,
  actorUserId: string | null,
  teamId: string | null,
  log: Logger,
): Promise<{ canUseRuntime: boolean; principals: AccessPrincipal[] }> {
  if (!actorUserId || !organizationId) return { canUseRuntime: false, principals: [] };
  try {
    const db = getPgDb(env.HYPERDRIVE?.connectionString ?? "");
    const membership = await db.query.member.findFirst({
      where: and(
        eq(member.organizationId, organizationId),
        eq(member.userId, actorUserId),
      ),
    });
    const grants = membership ? ROLE_STATEMENTS[membership.role] : undefined;
    const canUseRuntime = !!grants && grants.secret?.includes("use_runtime") === true;
    // Principals the access-policy allowlist is evaluated against: the actor
    // (user), their org role, and the run's team (when carried).
    const principals: AccessPrincipal[] = [{ type: "user", id: actorUserId }];
    if (membership) principals.push({ type: "role", id: membership.role });
    if (teamId) principals.push({ type: "team", id: teamId });
    return { canUseRuntime, principals };
  } catch (err) {
    log.warn("secrets.capability_check_failed", {
      organization_id: organizationId,
      reason: "membership_lookup_error",
      error: err instanceof Error ? err.message : String(err),
    });
    return { canUseRuntime: false, principals: [] };
  }
}

/**
 * Resolve the effective tenant secrets for this run: gate on the actor's
 * `secret:use_runtime` capability, then fetch + decrypt across the scope model
 * (org → team → repo → environment → user → run). Returns {} (and logs the
 * denial) when the actor lacks the capability. Shared by spawnSandbox (real
 * injection) and the __merged_env observation seam so the seam can never drift
 * from the real resolution. A provider-key decrypt failure propagates (fatal).
 */
export async function resolveEffectiveTenantSecrets(
  env: Env,
  session: SessionInfo,
  log: Logger,
): Promise<{ secrets: Record<string, string>; canUseRuntime: boolean }> {
  const { canUseRuntime, principals } = await resolveRuntimeSecretPrincipal(
    env,
    session.organization_id,
    session.actor_user_id,
    session.team_id,
    log,
  );
  if (!canUseRuntime) {
    log.warn("secrets.use_runtime_denied", {
      organization_id: session.organization_id,
      run_id: session.id,
      actor_user_id: session.actor_user_id ?? null,
      reason: "principal_lacks_secret_use_runtime",
    });
    return { secrets: {}, canUseRuntime: false };
  }
  const secrets = await fetchTenantSecrets(
    env,
    session.organization_id,
    {
      repoOwner: session.repo_owner,
      repoName: session.repo_name,
      teamId: session.team_id ?? undefined,
      environmentId: session.environment_profile_id ?? undefined,
      userId: session.actor_user_id ?? undefined,
      runId: session.id,
      principals,
    },
    log,
  );
  return { secrets, canUseRuntime: true };
}

/**
 * The authoritative system env that must ride into the sandbox's
 * `user_env_vars`, because Modal maps that field into the sandbox process env
 * (unlike SANDBOX_ID / REPO_* which travel as dedicated createConfig fields).
 * Carries the run owner (RUN_USER_ID — read by the sandbox runtime and stamped
 * onto the agent's ACP _meta) plus the gateway model creds. The merge applies
 * these AFTER stripping reserved keys from the user set, so a tenant secret can
 * never shadow RUN_USER_ID (it is in RESERVED_SYSTEM_KEYS).
 */
export function buildAuthoritativeSandboxEnv(
  session: SessionInfo,
  modelEnv: Record<string, string>,
): Record<string, string> {
  return {
    ...modelEnv,
    ...(session.actor_user_id ? { RUN_USER_ID: session.actor_user_id } : {}),
  };
}
