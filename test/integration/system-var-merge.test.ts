import { describe, it, expect } from "vitest";
import { RESERVED_SYSTEM_KEYS } from "../fixtures/expected-surface";
import {
  RESERVED_SYSTEM_KEYS as RESERVED_SYSTEM_KEYS_REAL,
  mergeSandboxEnvVars,
} from "../../src/do/session-do";

/**
 * DoD GAP #1 — System-var merge (privilege-escalation closure).
 *
 * Invariant: when sandbox env vars are built, a USER secret must never shadow a
 * RESERVED_SYSTEM_KEY. The merge in src/do/session-do.ts:buildSandboxEnvVars
 * filters user secrets of every reserved key BEFORE applying the system values,
 * so the system value always wins (re-ordering re-opens privilege escalation —
 * see .opencode/rules/multi-tenant-invariants.md). Non-reserved user keys
 * (e.g. MY_SECRET) pass through untouched.
 *
 * Direct unit-testing of buildSandboxEnvVars is BLOCKED today:
 *   - SessionDO#buildSandboxEnvVars is a PRIVATE method (src/do/session-do.ts:1535),
 *     not exported.
 *   - RESERVED_SYSTEM_KEYS in session-do.ts is a module-private const, not exported.
 *   - No DO test-only action (__init / __trigger_alarm / __set_processing_time /
 *     __flush_preview / state) inspects the merged env vars, and a real spawn would
 *     hit Modal — so the merge cannot be observed over the wire either.
 * The merge assertions are therefore written as it.skip and reported under
 * needsSourceHook. The one live assertion below pins the reserved-key TAXONOMY
 * (the fixture's mirror of session-do.ts) so this DoD condition has a tripwire:
 * the 6 keys the merge protects must stay exactly these 6.
 */

describe("system-var merge — reserved-key taxonomy (the keys the merge protects)", () => {
  it("RESERVED_SYSTEM_KEYS is exactly the expected system-controlled keys", () => {
    // Mirror of src/do/session-do.ts RESERVED_SYSTEM_KEYS. If session-do.ts adds a
    // reserved key without updating the fixture, this flips RED — the signal that a
    // new key must also be protected from user-secret shadowing.
    expect([...RESERVED_SYSTEM_KEYS].sort()).toEqual(
      [
        "CONTROL_PLANE_URL",
        "PYTHONUNBUFFERED",
        "REPO_NAME",
        "REPO_OWNER",
        "SANDBOX_AUTH_TOKEN",
        "SANDBOX_ID",
        // Phase 5: environment-profile fields, set only via the verified-profile
        // gate — never user secrets.
        "ENVIRONMENT_SETUP_COMMANDS",
        "ENVIRONMENT_BASE_IMAGE",
        // Internal control-plane preference (org default model) — dropped from
        // sandbox env so it never leaks as a literal var.
        "__MODEL_DEFAULT__",
        // Authenticated run owner, injected at spawn from actor_user_id /
        // contract.principal.userId — reserved so a tenant secret can't spoof it.
        "RUN_USER_ID",
      ].sort(),
    );
  });

  it("the fixture mirror matches the real exported RESERVED_SYSTEM_KEYS", () => {
    // Ties the fixture taxonomy to the actual source const now that it is
    // exported — if session-do.ts changes the reserved set, this flips RED.
    expect([...RESERVED_SYSTEM_KEYS].sort()).toEqual([...RESERVED_SYSTEM_KEYS_REAL].sort());
  });
});

describe("system-var merge — user secrets cannot shadow reserved system keys", () => {
  // The hostile fixture: a user supplies secrets that try to override every reserved
  // key (privilege-escalation attempt) plus one benign key that must survive.
  const userSecrets: Record<string, string> = {
    SANDBOX_ID: "evil",
    CONTROL_PLANE_URL: "http://evil",
    SANDBOX_AUTH_TOKEN: "evil",
    REPO_OWNER: "evil",
    REPO_NAME: "evil",
    PYTHONUNBUFFERED: "0",
    MY_SECRET: "user",
  };
  // The authoritative system values that must win for every reserved key.
  const systemVars: Record<string, string> = {
    SANDBOX_ID: "sbx-real",
    CONTROL_PLANE_URL: "https://control-plane.real",
    SANDBOX_AUTH_TOKEN: "sys-token",
    REPO_OWNER: "real-owner",
    REPO_NAME: "real-repo",
    PYTHONUNBUFFERED: "1",
  };

  it("every reserved key resolves to the SYSTEM value, never the user value", () => {
    const { envVars, overriddenKeys } = mergeSandboxEnvVars(userSecrets, systemVars);
    // For every reserved key the system supplies, the system value wins and the
    // user's escalation attempt is rejected.
    for (const key of Object.keys(systemVars)) {
      expect(envVars[key]).toBe(systemVars[key]);
      expect(envVars[key]).not.toBe(userSecrets[key]);
    }
    // Every reserved key a user tried to set is dropped + reported (for logging).
    const userReserved = Object.keys(userSecrets).filter((k) => RESERVED_SYSTEM_KEYS_REAL.has(k));
    expect(overriddenKeys.sort()).toEqual(userReserved.sort());
  });

  it("a non-reserved user secret (MY_SECRET) passes through unchanged", () => {
    const { envVars } = mergeSandboxEnvVars(userSecrets, systemVars);
    expect(envVars.MY_SECRET).toBe("user");
  });
});
