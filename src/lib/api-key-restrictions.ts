/**
 * API Key restrictions and limits types and validation (Wave 1).
 *
 * restrictions — per-key constraints on what the key can do:
 *   repos:           repo allowlist (owner/name slugs). Empty = no repo restriction.
 *   environments:    allowed environment profile ids. Empty = no env restriction.
 *   agentMode:       "full_access" | "read_only" | "draft_pr". Default "full_access".
 *   modelRoutes:     allowed model route names (e.g. "coding-default", "planning-deep").
 *   productionSecrets: boolean. Default false — denied by design for self-mint.
 *   approvalBypass:  boolean. Default false — denied by design for self-mint.
 *
 * limits — per-key usage caps (not enforced in Wave 1, stored for future):
 *   perRunBudget:    max spend per run in cents. null = unlimited.
 *   concurrency:     max simultaneous runs. null = unlimited.
 *   maxRunsPerDay:   optional daily cap. null = unlimited.
 */

export interface ApiKeyRestrictions {
  repos: string[];
  environments: string[];
  agentMode: "full_access" | "read_only" | "draft_pr";
  modelRoutes: string[];
  productionSecrets: boolean;
  approvalBypass: boolean;
}

export interface ApiKeyLimits {
  perRunBudget?: number | null;
  concurrency?: number | null;
  maxRunsPerDay?: number | null;
}

const ALLOWED_AGENT_MODES = ["full_access", "read_only", "draft_pr"] as const;

/**
 * Validate restrictions/limits coming from a self-mint request.
 * Returns a string error message or null (valid).
 *
 * Dangerous defaults are rejected outright for self-mint:
 *   - productionSecrets: true
 *   - approvalBypass: true
 */
export function validateSelfMintRestrictions(
  restrictions: Record<string, unknown> | undefined,
  limits: Record<string, unknown> | undefined,
): string | null {
  if (restrictions) {
    if (typeof restrictions !== "object" || Array.isArray(restrictions)) {
      return "restrictions must be a JSON object";
    }

    // Reject dangerous defaults
    if (restrictions.productionSecrets === true) {
      return "productionSecrets cannot be enabled on self-minted keys";
    }
    if (restrictions.approvalBypass === true) {
      return "approvalBypass cannot be enabled on self-minted keys";
    }

    // Validate agentMode if present
    if (
      restrictions.agentMode !== undefined &&
      typeof restrictions.agentMode === "string" &&
      !(ALLOWED_AGENT_MODES as readonly string[]).includes(restrictions.agentMode)
    ) {
      return `agentMode must be one of: ${ALLOWED_AGENT_MODES.join(", ")}`;
    }

    // Validate repos is a string array if present
    if (restrictions.repos !== undefined) {
      if (!Array.isArray(restrictions.repos)) {
        return "restrictions.repos must be an array of strings (owner/name)";
      }
      for (const r of restrictions.repos) {
        if (typeof r !== "string") {
          return "restrictions.repos must be an array of strings";
        }
        // Allow "*" (wildcard all) or "owner/*" (wildcard org) or "owner/name"
        if (r !== "*" && !r.includes("/")) {
          return `restrictions.repos entry "${r}" must be in owner/name format`;
        }
        // Validate owner/* format if it has a slash
        if (r.includes("/") && !r.endsWith("/*") && !r.match(/^[^/]+\/[^/]+$/)) {
          return `restrictions.repos entry "${r}" must be in owner/name or owner/* format`;
        }
      }
    }

    // Validate environments is a string array if present
    if (restrictions.environments !== undefined) {
      if (!Array.isArray(restrictions.environments)) {
        return "restrictions.environments must be an array of strings";
      }
      for (const e of restrictions.environments) {
        if (typeof e !== "string") {
          return "restrictions.environments must be an array of strings";
        }
      }
    }

    // Validate modelRoutes is a string array if present
    if (restrictions.modelRoutes !== undefined) {
      if (!Array.isArray(restrictions.modelRoutes)) {
        return "restrictions.modelRoutes must be an array of strings";
      }
      for (const m of restrictions.modelRoutes) {
        if (typeof m !== "string") {
          return "restrictions.modelRoutes must be an array of strings";
        }
      }
    }
  }

  if (limits) {
    if (typeof limits !== "object" || Array.isArray(limits)) {
      return "limits must be a JSON object";
    }

    // Validate numeric fields
    for (const key of ["perRunBudget", "concurrency", "maxRunsPerDay"] as const) {
      const val = limits[key];
      if (val !== undefined && val !== null) {
        if (typeof val !== "number" || !Number.isFinite(val) || val < 0) {
          return `limits.${key} must be a non-negative number or null`;
        }
      }
    }
  }

  return null;
}

/**
 * Apply defaults and return a clean restrictions object.
 */
export function normalizeRestrictions(
  restrictions: Record<string, unknown> | undefined,
): ApiKeyRestrictions {
  const repos = restrictions?.repos;
  const environments = restrictions?.environments;
  const modelRoutes = restrictions?.modelRoutes;
  return {
    repos: Array.isArray(repos) ? (repos as string[]) : [],
    environments: Array.isArray(environments) ? (environments as string[]) : [],
    agentMode: (restrictions?.agentMode as ApiKeyRestrictions["agentMode"]) ?? "full_access",
    modelRoutes: Array.isArray(modelRoutes) ? (modelRoutes as string[]) : [],
    productionSecrets: restrictions?.productionSecrets === true,
    approvalBypass: restrictions?.approvalBypass === true,
  };
}

/**
 * Apply defaults and return a clean limits object.
 */
export function normalizeLimits(
  limits: Record<string, unknown> | undefined,
): ApiKeyLimits {
  return {
    perRunBudget: limits?.perRunBudget != null ? Number(limits.perRunBudget) : null,
    concurrency: limits?.concurrency != null ? Number(limits.concurrency) : null,
    maxRunsPerDay: limits?.maxRunsPerDay != null ? Number(limits.maxRunsPerDay) : null,
  };
}

/**
 * Check whether a key with the given restrictions is allowed to spawn a session
 * targeting the given repo. Returns null (allowed) or an error message string.
 */
export function checkRepoRestriction(
  restrictions: ApiKeyRestrictions | undefined | null,
  repoOwner: string,
  repoName: string,
): string | null {
  if (!restrictions) return null; // No restrictions → always allowed
  const repos = restrictions.repos;
  if (!repos || repos.length === 0) return null; // Empty allowlist → no restriction

  const fullSlug = `${repoOwner}/${repoName}`;
  // Support exact match and wildcard: owner/* matches any repo in the owner's org
  const allowed = repos.some((allowed) => {
    if (allowed === fullSlug) return true;
    if (allowed === `${repoOwner}/*`) return true;
    if (allowed === "*") return true; // wildcard allow-all (explicit)
    return false;
  });

  if (!allowed) {
    return `API key does not have access to repo "${fullSlug}". Allowed repos: ${repos.join(", ")}`;
  }

  return null;
}

/**
 * Check whether a key may target the given environment profile. Returns null
 * (allowed) or an error message. Empty allowlist → no restriction. A non-empty
 * allowlist with no environment specified on the run is a denial (the key is
 * pinned to specific environments; "none" isn't one of them).
 */
export function checkEnvironmentRestriction(
  restrictions: ApiKeyRestrictions | undefined | null,
  environmentProfileId: string | null | undefined,
): string | null {
  if (!restrictions) return null;
  const environments = restrictions.environments;
  if (!environments || environments.length === 0) return null;

  if (!environmentProfileId) {
    return `API key is restricted to environment profiles [${environments.join(", ")}]; this run specifies none`;
  }
  if (!environments.includes(environmentProfileId)) {
    return `API key does not have access to environment "${environmentProfileId}". Allowed: ${environments.join(", ")}`;
  }
  return null;
}

/** The run inputs the spawn gate can evaluate restrictions against. */
export interface KeyPolicyRunContext {
  repoOwner?: string | null;
  repoName?: string | null;
  environmentProfileId?: string | null;
}

/**
 * Spawn-gate: the subset of a key's policy enforceable at run creation from the
 * run's declared inputs alone — repo allowlist + environment allowlist. Returns
 * the first denial reason, or null when the run is allowed. A null/empty
 * `restrictions` (no policy row, or an unrestricted one) always allows.
 *
 * NOT gated here, by design:
 *  - perRunBudget — no cost estimate exists pre-spawn; enforce mid-run against
 *    agent_runs.model_spend_usd.
 *  - concurrency — needs a live active-run count; INERT until agent_runs holds
 *    in-flight rows (flushed on terminal transitions only). See
 *    ApiKeyPolicyRepo.countActiveRuns.
 *  - agentMode / productionSecrets / approvalBypass — behavioural flags consumed
 *    downstream (secret resolution, approval flow), not yes/no gates on inputs.
 */
export function enforceKeyPolicy(
  restrictions: ApiKeyRestrictions | undefined | null,
  ctx: KeyPolicyRunContext,
): string | null {
  if (ctx.repoOwner && ctx.repoName) {
    const repoError = checkRepoRestriction(restrictions, ctx.repoOwner, ctx.repoName);
    if (repoError) return repoError;
  }
  return checkEnvironmentRestriction(restrictions, ctx.environmentProfileId);
}
