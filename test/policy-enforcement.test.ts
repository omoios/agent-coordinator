/**
 * Policy-enforcement manifest <-> contract tripwire.
 *
 * Fails the build the instant POLICY_ENFORCEMENT and the AgentRunContract policy
 * block drift apart — the runtime belt-and-suspenders to the compile-time
 * `Record<PolicyField, …>` check. This is the "if the contract breaks, raise a
 * flag" mechanism applied to policy maturity (see
 * docs/design/sandboxes-and-snapshots/policy-enforcement.md).
 */

import { describe, it, expect } from "vitest";
import { AgentRunContract } from "../src/contracts/agent-run-contract";
import {
  POLICY_ENFORCEMENT,
  isEnforced,
  isShadowed,
  enforcedPolicyFields,
} from "../src/contracts/policy-enforcement";
import type { PolicyEnforcementState } from "../src/contracts/policy-enforcement";

const VALID_STATES: readonly PolicyEnforcementState[] = [
  "unenforced",
  "shadow",
  "enforced",
];

type ManifestKey = keyof typeof POLICY_ENFORCEMENT;
const manifestFields = (): ManifestKey[] =>
  Object.keys(POLICY_ENFORCEMENT) as ManifestKey[];

describe("policy-enforcement manifest <-> contract tripwire", () => {
  it("covers exactly the contract's policy fields (no missing, no stray)", () => {
    const contractPolicyKeys = Object.keys(
      AgentRunContract.shape.policy.shape,
    ).sort();
    const manifestKeys = Object.keys(POLICY_ENFORCEMENT).sort();
    expect(manifestKeys).toEqual(contractPolicyKeys);
  });

  it("assigns every field a valid enforcement state", () => {
    for (const field of manifestFields()) {
      expect(VALID_STATES).toContain(POLICY_ENFORCEMENT[field]);
    }
  });

  it("helpers agree with the manifest", () => {
    for (const field of manifestFields()) {
      expect(isEnforced(field)).toBe(POLICY_ENFORCEMENT[field] === "enforced");
      expect(isShadowed(field)).toBe(POLICY_ENFORCEMENT[field] === "shadow");
    }
    const expectedEnforced = manifestFields().filter(
      (f) => POLICY_ENFORCEMENT[f] === "enforced",
    );
    expect(enforcedPolicyFields().sort()).toEqual(expectedEnforced.sort());
  });
});
