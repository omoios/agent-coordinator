import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { admin, organization } from "better-auth/plugins";
import { apiKey } from "@better-auth/api-key";
import { autumn } from "autumn-js/better-auth";
import { getPgDb } from "../db/pg/pool";
import * as authSchema from "../db/pg/auth-schema";
import { Resend } from "resend";
import { createLogger } from "./logger";
import { ac, owner, admin as adminRole, member as memberRole } from "./permissions";

const log = createLogger("auth");

export function createAuth(env: {
  HYPERDRIVE: Hyperdrive;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  RESEND_API_KEY: string;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  ALLOW_LOCAL_ORIGIN?: string;
  /** Comma-separated browser origins (the web/chat frontends). Trusted for the
   *  OAuth `callbackURL` redirect so social sign-in can return to the SPA. */
  ALLOWED_ORIGINS?: string;
  /** Autumn (Stripe-proxy) billing secret. When billing is enabled AND this is
   *  set, the Autumn plugin mounts its checkout/customer/track endpoints under
   *  `/api/auth/*`, scoped to the caller's user + active organization. */
  AUTUMN_SECRET_KEY?: string;
  /** Billing feature flag ("1" = on). Off by default — billing is intentionally
   *  hidden until launch, so the Autumn plugin stays unregistered even if the
   *  secret is present. A single deliberate switch, decoupled from secret
   *  presence. */
  BILLING_ENABLED?: string;
}) {
  const db = getPgDb(env.HYPERDRIVE.connectionString);

  let auth: { api: Record<string, unknown> };

  // Trust the configured browser frontends so Better Auth allows them as
  // social-login `callbackURL` targets. Local dev keeps the bare-localhost
  // entry (cookies are not port-scoped) so any localhost port works.
  const trustedOrigins = [
    ...(env.ALLOW_LOCAL_ORIGIN === "1" ? ["http://localhost"] : []),
    ...(env.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  ];

  // Billing is OFF unless explicitly flagged on AND a secret is configured.
  // A flag set without a secret is a misconfiguration (billing stays off).
  const billingEnabled = env.BILLING_ENABLED === "1" && !!env.AUTUMN_SECRET_KEY;
  if (env.BILLING_ENABLED === "1" && !env.AUTUMN_SECRET_KEY) {
    log.warn("billing.flag.without.secret", {
      msg: "BILLING_ENABLED=1 but AUTUMN_SECRET_KEY is unset — billing left off",
    });
  }

  auth = betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    trustedOrigins,
    database: drizzleAdapter(db, {
      provider: "pg",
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
      // Autumn billing (Stripe proxy). Gated behind the explicit BILLING_ENABLED
      // flag (off by default) AND the secret being present — so billing stays
      // hidden until launch even if the secret is pre-provisioned, and
      // billing-less envs (tests, bare local) are unaffected.
      // `user_and_organization` scope keys the Autumn customer off the active
      // org when one is set, falling back to the user — matching our
      // (userId, organizationId) tenancy. The plugin adds endpoints only (no
      // tables), so it needs no schema migration and is intentionally NOT
      // mirrored into the `auth.ts` CLI stub (that stub exists to derive the
      // DB schema). secretKey is passed explicitly because Workers has no
      // `process.env` for the plugin's default lookup.
      ...(billingEnabled
        ? [
            autumn({
              secretKey: env.AUTUMN_SECRET_KEY!,
              customerScope: "user_and_organization",
            }),
          ]
        : []),
    ],
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
    },
    // Encrypt OAuth access/refresh tokens at rest (AES-256-GCM, keyed by
    // BETTER_AUTH_SECRET). The GitHub token is stored ciphered in `account`;
    // read it back only via `auth.api.getAccessToken` (which decrypts).
    account: {
      encryptOAuthTokens: true,
    },
    socialProviders: {
      github: {
        clientId: env.GITHUB_CLIENT_ID,
        clientSecret: env.GITHUB_CLIENT_SECRET,
        redirectURI: `${env.BETTER_AUTH_URL}/api/auth/callback/github`,
        // Beyond the default identity scopes (read:user, user:email), request
        // `repo` so the stored token can list and create the user's repos.
        scope: ["repo"],
      },
    },
    accountLinking: {
      enabled: true,
      trustedProviders: ["github"],
    },
    // The browser frontends (chat :5174, web :5173) are a DIFFERENT origin from
    // this worker, so auth cookies — including the short-lived OAuth `state`
    // cookie — must survive cross-site requests. SameSite=Lax is dropped on the
    // cross-site top-level redirect back from GitHub (→ "State not found"), so
    // we set SameSite=None; Secure. Chrome treats http://localhost as a secure
    // context, so Secure cookies work in local dev too.
    advanced: {
      defaultCookieAttributes: {
        sameSite: "none",
        secure: true,
      },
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
