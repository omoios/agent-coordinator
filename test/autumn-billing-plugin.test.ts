import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { createAuth } from "../src/lib/auth";

/**
 * Autumn (Stripe-proxy) billing plugin wiring.
 *
 * The plugin is registered only when billing is BOTH flagged on
 * (BILLING_ENABLED="1") AND a secret is present — so billing stays hidden until
 * launch even if the secret is pre-provisioned, and billing-less environments
 * (tests, bare local) are unaffected. These checks are network-free: they
 * inspect the `auth.api` surface produced by plugin REGISTRATION only, never
 * invoking an endpoint (which would call Autumn's API).
 *
 * What this locks in:
 *  - Flag off (any key)      → no Autumn endpoints mounted (feature hidden).
 *  - Flag on, no key         → still off (misconfig fails safe).
 *  - Flag on + key           → Autumn's checkout/customer/usage endpoints appear
 *    on auth.api, and the existing auth surface is preserved (strict superset).
 */

type AnyEnv = Parameters<typeof createAuth>[0];

// Minimal env for building the auth instance. drizzleAdapter is lazy, so
// construction touches no database — pg0 is not required for this suite.
function baseEnv(overrides: Partial<AnyEnv> = {}): AnyEnv {
  const e = env as unknown as {
    HYPERDRIVE: { connectionString: string };
    BETTER_AUTH_SECRET?: string;
    BETTER_AUTH_URL?: string;
    RESEND_API_KEY?: string;
    GITHUB_CLIENT_ID?: string;
    GITHUB_CLIENT_SECRET?: string;
  };
  return {
    HYPERDRIVE: e.HYPERDRIVE as AnyEnv["HYPERDRIVE"],
    BETTER_AUTH_SECRET: e.BETTER_AUTH_SECRET ?? "test-secret-32-chars-long-padding!",
    BETTER_AUTH_URL: e.BETTER_AUTH_URL ?? "http://localhost",
    RESEND_API_KEY: e.RESEND_API_KEY ?? "re_test",
    GITHUB_CLIENT_ID: e.GITHUB_CLIENT_ID ?? "test",
    GITHUB_CLIENT_SECRET: e.GITHUB_CLIENT_SECRET ?? "test",
    ...overrides,
  };
}

function apiKeys(envObj: AnyEnv): Set<string> {
  const auth = createAuth(envObj);
  return new Set(Object.keys(auth.api as Record<string, unknown>));
}

// A representative slice of Autumn's Better Auth endpoints (checkout, customer
// portal, usage events). Stable public surface of the plugin.
const AUTUMN_ENDPOINTS = ["attach", "listPlans", "openCustomerPortal", "listEvents"];

const ON = { BILLING_ENABLED: "1", AUTUMN_SECRET_KEY: "am_sk_test_placeholder" };

describe("Autumn billing plugin registration", () => {
  it("stays off when the flag is off, even with a secret present", () => {
    const keys = apiKeys(baseEnv({ BILLING_ENABLED: "0", AUTUMN_SECRET_KEY: "am_sk_x" }));
    for (const name of AUTUMN_ENDPOINTS) {
      expect(keys.has(name)).toBe(false);
    }
  });

  it("stays off when flagged on but no secret is configured (fail-safe)", () => {
    const keys = apiKeys(baseEnv({ BILLING_ENABLED: "1", AUTUMN_SECRET_KEY: undefined }));
    for (const name of AUTUMN_ENDPOINTS) {
      expect(keys.has(name)).toBe(false);
    }
  });

  it("mounts Autumn endpoints only when flagged on AND a secret is set", () => {
    const keys = apiKeys(baseEnv(ON));
    for (const name of AUTUMN_ENDPOINTS) {
      expect(keys.has(name)).toBe(true);
    }
  });

  it("preserves the existing auth surface — billing is purely additive", () => {
    const off = apiKeys(baseEnv({ BILLING_ENABLED: "0" }));
    const on = apiKeys(baseEnv(ON));
    // Every endpoint present without billing is still present with it.
    for (const name of off) {
      expect(on.has(name)).toBe(true);
    }
    // And billing strictly adds surface.
    expect(on.size).toBeGreaterThan(off.size);
  });
});
