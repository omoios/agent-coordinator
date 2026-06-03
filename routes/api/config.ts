import { defineHandler } from "void";
import type { Env } from "@/env";

// Public, unauthenticated capability probe. The frontend reads this on load to
// decide which sign-in options to surface, so the sign-in page stays usable
// (email/password "Workz" auth) even before GitHub OAuth credentials are set.
export const GET = defineHandler((c) => {
  const env = c.env as unknown as Env;
  const clientId = env.GITHUB_CLIENT_ID?.trim();
  const githubConfigured = Boolean(clientId) && clientId !== "stub";
  return c.json({
    emailPassword: true,
    githubConfigured,
    githubAppConfigured: Boolean(env.GITHUB_APP_ID && env.GITHUB_APP_PRIVATE_KEY),
  });
});
