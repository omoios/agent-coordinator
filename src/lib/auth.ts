import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { admin, organization } from "better-auth/plugins";
import { apiKey } from "@better-auth/api-key";
import { createDb, authSchema } from "../db/schema";
import { Resend } from "resend";
import { createLogger } from "./logger";
import { ac, owner, admin as adminRole, member as memberRole } from "./permissions";

const log = createLogger("auth");

export function createAuth(env: {
  DB: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  RESEND_API_KEY: string;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  ALLOW_LOCAL_ORIGIN?: string;
}) {
  const db = createDb(env.DB);

  let auth: { api: Record<string, unknown> };

  const trustedOrigins = env.ALLOW_LOCAL_ORIGIN === "1" ? ["http://localhost"] : [];

  auth = betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    trustedOrigins,
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema: authSchema,
    }),
    plugins: [
      admin({
        defaultRole: "user",
        adminRoles: ["admin"],
      }),
      organization({
        ac,
        roles: { owner, admin: adminRole, member: memberRole },
        teams: { enabled: true, maximumTeams: 50, allowRemovingAllTeams: false },
        sendInvitationEmail: async (data) => {
          const resend = new Resend(env.RESEND_API_KEY);
          const invitationLink = `${env.BETTER_AUTH_URL}/accept-invitation/${data.id}`;
          const { error } = await resend.emails.send({
            from: "OmoiOS <noreply@updates.omoios.dev>",
            to: [data.email],
            subject: `You've been invited to join ${data.organization.name}`,
            html: `<p>Hello,</p>
<p>${data.inviter.user.name || data.inviter.user.email} has invited you to join <strong>${data.organization.name}</strong> on Agent Coordinator.</p>
<p>Click the link below to accept the invitation:</p>
<p><a href="${invitationLink}">${invitationLink}</a></p>
<p>This invitation expires on ${data.invitation.expiresAt.toLocaleDateString()}.</p>`,
          });
          if (error) {
            log.error("invitation.email.error", { error });
          }
        },
      }),
      apiKey({
        enableMetadata: true,
        // A safety valve against runaway/abusive callers, not a product quota.
        // Generous on purpose (the streaming CLI verifies the key per WS/HTTP
        // call); tune down if a tighter quota is wanted. These values are the
        // per-key defaults applied at key creation.
        rateLimit: {
          enabled: true,
          timeWindow: 60_000, // 1 minute
          maxRequests: 1000,
        },
      }),
    ],
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
    },
    socialProviders: {
      github: {
        clientId: env.GITHUB_CLIENT_ID,
        clientSecret: env.GITHUB_CLIENT_SECRET,
        redirectURI: `${env.BETTER_AUTH_URL}/api/auth/callback/github`,
      },
    },
    accountLinking: {
      enabled: true,
      trustedProviders: ["github"],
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
              log.error("organization.create.error", { error });
            }
          },
        },
      },
    },
  });

  return auth as ReturnType<typeof betterAuth>;
}
