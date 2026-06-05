/**
 * Policy-enforcement maturity manifest — the single source of truth for WHICH
 * `AgentRunContract.policy` fields the runtime actually honors.
 *
 * Why this lives in CODE (not a database): a policy is enforced exactly when the
 * code that enforces it ships. A runtime flag in a DB can drift from what the
 * code does — claiming "enforced" while no code path acts on it (a silent hole)
 * or vice-versa. Keeping the maturity here, type-linked to the contract, makes
 * drift a compile error (see `PolicyEnforcementManifest`) and a test failure
 * (see test/policy-enforcement.test.ts), never a production surprise.
 *
 * Design: docs/design/sandboxes-and-snapshots/policy-enforcement.md
 */
import type { AgentRunContract } from "./agent-run-contract";

/**
 * Maturity of a policy field's runtime enforcement. Three gears so the
 * unenforced → enforced transition is never a surprising binary flip:
 *
 * - `unenforced` — declared in the contract, accepted, IGNORED at runtime.
 *   Consumers MUST treat it as advisory; setting it changes nothing yet.
 * - `shadow`     — evaluated and LOGGED ("would do X"), but NOT acted on. Lets
 *   us see exactly who a rule would affect before flipping it on, with zero
 *   breakage. (Mirrors the existing `entitlement.shadow_allow` pattern.)
 * - `enforced`   — honored at runtime for real.
 */
export type PolicyEnforcementState = "unenforced" | "shadow" | "enforced";

/** The policy fields, derived from the contract so the two cannot diverge. */
export type PolicyField = keyof AgentRunContract["policy"];

/**
 * A complete map: every policy field MUST appear (the `Record` makes a missing
 * or stray key a compile error — the compile-time half of the tripwire).
 */
export type PolicyEnforcementManifest = Record<
  PolicyField,
  PolicyEnforcementState
>;

/**
 * CURRENT STATE (2026-06). Everything is `unenforced`: the `AgentRunContract` is
 * not yet wired into the live spawn path (that cutover is tracked separately),
 * so no contract policy field is honored end-to-end today. Some fields have a
 * RELATED mechanism that is NOT yet driven by the contract — noted per field so
 * the gap is explicit, not implied. Flip a field to `shadow` (then `enforced`)
 * only together with the code that acts on it + an `audit_log` cutover event.
 */
export const POLICY_ENFORCEMENT: PolicyEnforcementManifest = {
  // Path allow/block lists are an in-sandbox/agent concern; nothing reads them.
  allowedPaths: "unenforced",
  blockedPaths: "unenforced",
  // An approval flow EXISTS (POST /api/runs/:id/approval) but is not yet gated by
  // this list — approvals are not auto-required from the contract.
  requireApprovalFor: "unenforced",
  // A sandbox timeout EXISTS (Modal DEFAULT_SANDBOX_TIMEOUT_SECONDS) but is a
  // provider constant, not sourced from this contract field.
  maxRuntimeSeconds: "unenforced",
  // No spend tracking gates runs; the field is nullable (null = no cap asserted).
  maxSpendCents: "unenforced",
  // Read by no code path yet (added with the provider-neutral contract).
  agentMode: "unenforced",
  allowNetwork: "unenforced",
};

/** Should the runtime ACT on this policy field? (true only when `enforced`.) */
export function isEnforced(field: PolicyField): boolean {
  return POLICY_ENFORCEMENT[field] === "enforced";
}

/** Should the runtime EVALUATE + LOG this field but not act on it? */
export function isShadowed(field: PolicyField): boolean {
  return POLICY_ENFORCEMENT[field] === "shadow";
}

/** Policy fields the runtime currently honors. Empty today, by design. */
export function enforcedPolicyFields(): PolicyField[] {
  return (Object.keys(POLICY_ENFORCEMENT) as PolicyField[]).filter(isEnforced);
}
