// Stub auth instance for @better-auth/cli generate.
// The real instance is built per-request in src/lib/auth.ts via createAuth(env).
// This stub mirrors the same plugin set so the CLI can derive the schema
// (including the apikey table from the api-key plugin).
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { admin, organization } from "better-auth/plugins";
import { apiKey } from "@better-auth/api-key";
import { drizzle } from "drizzle-orm/better-sqlite3";
import Database from "better-sqlite3";

const sqlite = new Database(":memory:");
const db = drizzle(sqlite);

export const auth = betterAuth({
  secret: "stub-secret-for-cli-schema-generation-only-32chars",
  baseURL: "http://stub.local",
  database: drizzleAdapter(db, { provider: "sqlite" }),
  plugins: [
    admin({ defaultRole: "user", adminRoles: ["admin"] }),
    apiKey({ enableMetadata: true, rateLimit: { enabled: false } }),
    organization({ teams: { enabled: false } }),
  ],
  emailAndPassword: { enabled: true, requireEmailVerification: false },
  account: { encryptOAuthTokens: true },
  socialProviders: {
    github: { clientId: "stub", clientSecret: "stub", scope: ["repo"] },
  },
  accountLinking: { enabled: true, trustedProviders: ["github"] },
});
