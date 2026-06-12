import { describe, it, expect } from "vitest";
import { validateRequiredEnv } from "../../src/lib/env-validator";

// A fully-configured env: every always-required string present, both bindings
// present, the GitHub App pair present (so the clone-credential conditional is
// satisfied without a clone token), MODEL_GATEWAY=direct (no gateway secret
// required), billing off (no AUTUMN_SECRET_KEY), and deliberately NO
// GITHUB_WEBHOOK_SECRET — it is optional and must not be flagged.
function fullEnv(): Record<string, unknown> {
  return {
    BETTER_AUTH_SECRET: "s",
    BETTER_AUTH_URL: "https://cp.example",
    ENCRYPTION_KEY: "k",
    GITHUB_CLIENT_ID: "cid",
    GITHUB_CLIENT_SECRET: "csec",
    GITHUB_APP_ID: "123",
    GITHUB_APP_PRIVATE_KEY: "pem",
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

// Unconditionally required, regardless of clone path / gateway / billing.
const ALWAYS_REQUIRED = [
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "ENCRYPTION_KEY",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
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

  it("GITHUB_WEBHOOK_SECRET is optional — a valid env omits it", () => {
    const env = fullEnv();
    expect(env.GITHUB_WEBHOOK_SECRET).toBeUndefined();
    expect(validateRequiredEnv(env)).toEqual([]);
  });

  it("reports the core required keys when the env is empty", () => {
    const missing = validateRequiredEnv({});
    for (const key of ALWAYS_REQUIRED) {
      expect(missing).toContain(key);
    }
    // empty env: no clone token → App pair required; gateway defaults to litellm
    expect(missing).toContain("GITHUB_APP_ID");
    expect(missing).toContain("GITHUB_APP_PRIVATE_KEY");
    expect(missing).toContain("LITELLM_MASTER_KEY");
    // ...but the optional webhook secret is never reported
    expect(missing).not.toContain("GITHUB_WEBHOOK_SECRET");
  });

  it.each(ALWAYS_REQUIRED)("reports %s when it alone is missing", (key) => {
    const env = fullEnv();
    delete env[key];
    const missing = validateRequiredEnv(env);
    expect(missing).toEqual([key]);
  });

  it("treats a blank string as missing", () => {
    const env = fullEnv();
    env.ENCRYPTION_KEY = "   ";
    expect(validateRequiredEnv(env)).toEqual(["ENCRYPTION_KEY"]);
  });

  describe("conditional: clone credential", () => {
    it("requires the GitHub App pair when neither a clone token nor App keys are set", () => {
      const env = fullEnv();
      delete env.GITHUB_APP_ID;
      delete env.GITHUB_APP_PRIVATE_KEY;
      const missing = validateRequiredEnv(env);
      expect(missing).toContain("GITHUB_APP_ID");
      expect(missing).toContain("GITHUB_APP_PRIVATE_KEY");
    });

    it("does NOT require the App pair when GITHUB_CLONE_TOKEN is set (PAT clone path)", () => {
      const env = fullEnv();
      delete env.GITHUB_APP_ID;
      delete env.GITHUB_APP_PRIVATE_KEY;
      env.GITHUB_CLONE_TOKEN = "ghp_xxx";
      expect(validateRequiredEnv(env)).toEqual([]);
    });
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
      expect(validateRequiredEnv(fullEnv())).not.toContain("LITELLM_MASTER_KEY");
    });

    it("matches the gateway value case-insensitively (Direct === direct)", () => {
      const env = fullEnv();
      env.MODEL_GATEWAY = "Direct";
      expect(validateRequiredEnv(env)).toEqual([]);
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
      expect(validateRequiredEnv(fullEnv())).not.toContain("AUTUMN_SECRET_KEY");
    });
  });
});
