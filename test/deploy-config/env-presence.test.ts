import { describe, it, expect } from "vitest";
import { validateRequiredEnv } from "../../src/lib/env-validator";

// A fully-configured env: every always-required string present, both bindings
// present, MODEL_GATEWAY=direct (so no gateway secret is required) and billing
// off (so AUTUMN_SECRET_KEY is not required).
function fullEnv(): Record<string, unknown> {
  return {
    BETTER_AUTH_SECRET: "s",
    BETTER_AUTH_URL: "https://cp.example",
    ENCRYPTION_KEY: "k",
    GITHUB_APP_ID: "123",
    GITHUB_APP_PRIVATE_KEY: "pem",
    GITHUB_CLIENT_ID: "cid",
    GITHUB_CLIENT_SECRET: "csec",
    GITHUB_WEBHOOK_SECRET: "wh",
    MODAL_API_SECRET: "msec",
    MODAL_API_URL: "https://modal.example",
    CONTROL_PLANE_URL: "https://cp.example",
    RESEND_API_KEY: "rk",
    HYPERDRIVE: { connectionString: "postgres://x" },
    SESSION_DO: {},
    MODEL_GATEWAY: "direct",
    BILLING_ENABLED: "0",
  };
}

const ALWAYS_REQUIRED = [
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "ENCRYPTION_KEY",
  "GITHUB_APP_ID",
  "GITHUB_APP_PRIVATE_KEY",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "GITHUB_WEBHOOK_SECRET",
  "MODAL_API_SECRET",
  "MODAL_API_URL",
  "CONTROL_PLANE_URL",
  "RESEND_API_KEY",
  "HYPERDRIVE",
  "SESSION_DO",
] as const;

describe("validateRequiredEnv", () => {
  it("returns [] when every required var/binding is present", () => {
    expect(validateRequiredEnv(fullEnv())).toEqual([]);
  });

  it("reports every required key when the env is empty", () => {
    const missing = validateRequiredEnv({});
    for (const key of ALWAYS_REQUIRED) {
      expect(missing).toContain(key);
    }
    // empty env defaults MODEL_GATEWAY→litellm, so the master key is also reported
    expect(missing).toContain("LITELLM_MASTER_KEY");
  });

  it.each(ALWAYS_REQUIRED)("reports %s when it alone is missing", (key) => {
    const env = fullEnv();
    delete env[key];
    const missing = validateRequiredEnv(env);
    expect(missing).toContain(key);
    // nothing else spuriously flagged
    expect(missing).toEqual([key]);
  });

  it("treats a blank string as missing", () => {
    const env = fullEnv();
    env.ENCRYPTION_KEY = "   ";
    expect(validateRequiredEnv(env)).toEqual(["ENCRYPTION_KEY"]);
  });

  describe("conditional: model gateway", () => {
    it("requires LITELLM_MASTER_KEY when MODEL_GATEWAY=litellm", () => {
      const env = fullEnv();
      env.MODEL_GATEWAY = "litellm";
      expect(validateRequiredEnv(env)).toEqual(["LITELLM_MASTER_KEY"]);
    });

    it("requires LITELLM_MASTER_KEY when MODEL_GATEWAY is unset (litellm default)", () => {
      const env = fullEnv();
      delete env.MODEL_GATEWAY;
      expect(validateRequiredEnv(env)).toContain("LITELLM_MASTER_KEY");
    });

    it("does NOT require LITELLM_MASTER_KEY when MODEL_GATEWAY=direct", () => {
      const env = fullEnv(); // already direct
      expect(validateRequiredEnv(env)).not.toContain("LITELLM_MASTER_KEY");
    });

    it("requires BIFROST_BASE_URL when MODEL_GATEWAY=bifrost", () => {
      const env = fullEnv();
      env.MODEL_GATEWAY = "bifrost";
      expect(validateRequiredEnv(env)).toEqual(["BIFROST_BASE_URL"]);
    });
  });

  describe("conditional: billing", () => {
    it("requires AUTUMN_SECRET_KEY when BILLING_ENABLED=1", () => {
      const env = fullEnv();
      env.BILLING_ENABLED = "1";
      expect(validateRequiredEnv(env)).toEqual(["AUTUMN_SECRET_KEY"]);
    });

    it("does NOT require AUTUMN_SECRET_KEY when billing is off", () => {
      const env = fullEnv(); // BILLING_ENABLED=0
      expect(validateRequiredEnv(env)).not.toContain("AUTUMN_SECRET_KEY");
    });
  });
});
