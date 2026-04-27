import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { organization } from "better-auth/plugins";
import { createDb, authSchema } from "../db/schema";

export function createAuth(env: {
  DB: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
}) {
  const db = createDb(env.DB);

  let auth: { api: Record<string, unknown> };

  auth = betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema: authSchema,
    }),
    plugins: [
      organization({
        teams: { enabled: false },
      }),
    ],
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
    },
    cookieCache: {
      enabled: false,
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            try {
              const api = auth.api as unknown as {
                createOrganization(params: {
                  body: {
                    name: string;
                    slug: string;
                    userId: string;
                    metadata?: Record<string, string>;
                  };
                }): Promise<unknown>;
              };
              await api.createOrganization({
                body: {
                  name: `${user.name || user.email}'s Workspace`,
                  slug: `personal-${user.id.slice(0, 8)}`,
                  userId: user.id,
                  metadata: { kind: "personal" },
                },
              });
            } catch (error) {
              console.error("Failed to create personal organization:", error);
              throw error;
            }
          },
        },
      },
    },
  });

  return auth as ReturnType<typeof betterAuth>;
}
