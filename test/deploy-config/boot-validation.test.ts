import { describe, it, expect } from "vitest";
import { Hono } from "hono";
import { envValidationMiddleware } from "../../src/lib/env-validator";

// A throwaway app carrying ONLY the boot middleware + two terminal routes. Hono's
// `app.fetch(req, env)` injects the env, so we exercise the enforcement decision
// without any miniflare binding surgery — the same middleware that index.ts mounts.
function appUnderTest() {
  const app = new Hono();
  app.use("*", envValidationMiddleware);
  app.get("/health", (c) => c.text("ok"));
  app.all("*", (c) => c.text("ok"));
  return app;
}

// Fully-configured (App-pair clone path, direct gateway, billing off, no webhook).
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

describe("envValidationMiddleware", () => {
  it("enforce mode + missing secret → 503 env_misconfigured (no var names leaked)", async () => {
    const app = appUnderTest();
    const env = { ...fullEnv(), ENV_VALIDATION_ENFORCE: "enforce" };
    delete env.MODAL_API_SECRET;

    const res = await app.fetch(new Request("http://x/api/sessions"), env);
    expect(res.status).toBe(503);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.error).toBe("env_misconfigured");
    // the pre-auth response must NOT disclose which vars are missing
    expect(body.missing).toBeUndefined();
  });

  it("enforce mode + fully configured → request passes through (200)", async () => {
    const app = appUnderTest();
    const env = { ...fullEnv(), ENV_VALIDATION_ENFORCE: "enforce" };

    const res = await app.fetch(new Request("http://x/api/sessions"), env);
    expect(res.status).toBe(200);
  });

  it("enforce mode + missing secret → /health stays reachable (fail-open liveness)", async () => {
    const app = appUnderTest();
    const env = { ...fullEnv(), ENV_VALIDATION_ENFORCE: "enforce" };
    delete env.ENCRYPTION_KEY;

    const res = await app.fetch(new Request("http://x/health"), env);
    expect(res.status).toBe(200);
  });

  it("shadow mode (default) + missing secret → request continues (200), never blocks", async () => {
    const app = appUnderTest();
    const env = fullEnv(); // no ENV_VALIDATION_ENFORCE → shadow
    delete env.ENCRYPTION_KEY;

    const res = await app.fetch(new Request("http://x/api/sessions"), env);
    expect(res.status).toBe(200);
  });
});
