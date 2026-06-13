/**
 * GitHub domain router (extracted from the index.ts monolith — slice W5).
 *
 * GET  /api/github/setup       — GitHub App Setup URL redirect target.
 * POST /api/webhooks/github    — inbound GitHub App webhook.
 *
 * Behavior is byte-identical to the inlined routes. The only change vs the
 * inline version: the local `InstallationPayload` type replaces a
 * `Parameters<typeof handleGithubWebhookEvent>[2]` reference (project lint
 * rule). Global tracing + CORS still wrap these via app.route().
 */
import { Hono } from "hono";
import { eq, and } from "drizzle-orm";
import { requireAuth, type Bindings, type Variables } from "../lib/route-auth";
import { verifyGithubSignature, handleGithubWebhookEvent } from "../lib/github-webhook";
import { getInstallation, listInstallationRepositories } from "../lib/github-app-client";
import { githubInstallation, installationRepository } from "../db/pg/app-schema";
import { getPgDb } from "../db/pg/pool";
import { createAuditLogger, AuditActions } from "../lib/audit";

// Inline type matching the (unexported) InstallationPayload from github-webhook.ts,
// used in the webhook route body for the type assertion.
interface InstallationPayload {
  action?: string;
  installation?: { id?: number };
  repositories?: Array<{ id?: number; name?: string; full_name?: string }>;
  repositories_added?: Array<{ id?: number; name?: string; full_name?: string }>;
  repositories_removed?: Array<{ id?: number; name?: string; full_name?: string }>;
}

/**
 * The post-install redirect target. GitHub preserves the `state` we put on the
 * install URL through the install → Setup-URL hop, so the SPA can ask to be
 * returned to itself. We ONLY honor an https origin that is in the trusted
 * frontend allowlist (ALLOWED_ORIGINS) — otherwise `state` is an open-redirect
 * vector. Returns the validated absolute URL, or null to fall back.
 */
export function trustedReturnUrl(
  state: string | undefined,
  allowedOrigins: string | undefined,
): string | null {
  if (!state) return null;
  let url: URL;
  try {
    url = new URL(state);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const trusted = (allowedOrigins ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return trusted.includes(url.origin) ? url.toString() : null;
}

export function createGithubRouter(): Hono<{ Bindings: Bindings; Variables: Variables }> {
  const router = new Hono<{ Bindings: Bindings; Variables: Variables }>();

  // GET /api/github/setup — GitHub App Setup URL redirect target. Cookie-authed:
  // binds the installation to the caller's active org (the source of truth for
  // repo entitlement). See docs/design/security-designs/github-entitlement.md.
  router.get("/api/github/setup", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    // Setup is a browser redirect completed by a human admin (cookie/Bearer
    // session), not an API-key operation — binding org entitlement must not be
    // reachable by a least-privilege machine key (review SCOPE-1).
    if (c.get("principalKind") === "apiKey") {
      return c.json(
        { error: "GitHub App setup must be completed in a browser session, not via API key." },
        403,
      );
    }

    const installationId = Number(c.req.query("installation_id"));
    if (!Number.isInteger(installationId) || installationId <= 0) {
      return c.json({ error: "installation_id query parameter is required" }, 400);
    }
    if (!c.env.GITHUB_APP_ID || !c.env.GITHUB_APP_PRIVATE_KEY) {
      return c.json({ error: "GitHub App is not configured" }, 500);
    }

    const organizationId = c.get("organizationId");
    const userId = c.get("userId");
    const db = getPgDb(c.env.HYPERDRIVE.connectionString);
    const creds = { appId: c.env.GITHUB_APP_ID, privateKey: c.env.GITHUB_APP_PRIVATE_KEY };

    // A successful read proves our App owns this installation.
    let meta;
    try {
      meta = await getInstallation(creds, installationId);
    } catch (err) {
      c.get("log").warn("github.setup.lookup_failed", { installation_id: installationId, error: String(err) });
      return c.json({ error: "installation not found or not owned by this app" }, 404);
    }

    // Relink guard: installation already bound to a DIFFERENT org → 409 (do not let
    // one tenant claim another's installation by guessing the numeric id).
    const existing = await db
      .select({ organizationId: githubInstallation.organizationId })
      .from(githubInstallation)
      .where(eq(githubInstallation.installationId, installationId))
      .limit(1);
    if (existing.length > 0 && existing[0].organizationId !== organizationId) {
      try {
        await createAuditLogger(db, c.get("correlation")?.trace_id).log({
          organizationId,
          userId,
          action: AuditActions.INSTALLATION_RELINK_BLOCKED,
          targetType: "github_installation",
          targetId: String(installationId),
        });
      } catch {
        /* audit must not block */
      }
      return c.json({ error: "installation is already linked to another organization" }, 409);
    }

    const suspendedAt = meta.suspended ? new Date() : null;
    if (existing.length > 0) {
      await db
        .update(githubInstallation)
        .set({
          accountLogin: meta.accountLogin,
          accountType: meta.accountType,
          repositorySelection: meta.repositorySelection,
          suspendedAt,
        })
        .where(eq(githubInstallation.installationId, installationId));
    } else {
      await db.insert(githubInstallation).values({
        id: crypto.randomUUID(),
        organizationId,
        installationId,
        accountLogin: meta.accountLogin,
        accountType: meta.accountType,
        repositorySelection: meta.repositorySelection,
        suspendedAt,
        createdByUserId: userId,
      });
    }

    // Materialize the granted repos for 'selected' installations (idempotent).
    if (meta.repositorySelection === "selected") {
      try {
        const repos = await listInstallationRepositories(creds, installationId);
        for (const r of repos) {
          const ex = await db
            .select({ id: installationRepository.id })
            .from(installationRepository)
            .where(
              and(
                eq(installationRepository.installationId, installationId),
                eq(installationRepository.repoOwner, r.owner),
                eq(installationRepository.repoName, r.name),
              ),
            )
            .limit(1);
          if (ex.length === 0) {
            await db.insert(installationRepository).values({
              id: crypto.randomUUID(),
              installationId,
              repoOwner: r.owner,
              repoName: r.name,
              githubRepoId: r.githubRepoId,
            });
          }
        }
      } catch (err) {
        // Non-fatal: the webhook will sync repos. Don't fail the binding.
        c.get("log").warn("github.setup.repo_materialize_failed", { installation_id: installationId, error: String(err) });
      }
    }

    try {
      await createAuditLogger(db, c.get("correlation")?.trace_id).log({
        organizationId,
        userId,
        action: AuditActions.INSTALLATION_LINKED,
        targetType: "github_installation",
        targetId: String(installationId),
        metadata: JSON.stringify({
          accountLogin: meta.accountLogin,
          repositorySelection: meta.repositorySelection,
        }),
      });
    } catch {
      /* audit must not block */
    }

    // Return to the SPA that started the install (its origin rides along as
    // `state`); fall back to the control-plane URL when absent/untrusted.
    const returnTo = trustedReturnUrl(c.req.query("state"), c.env.ALLOWED_ORIGINS);
    return c.redirect(returnTo ?? c.env.BETTER_AUTH_URL ?? "/");
  });

  // POST /api/webhooks/github — inbound GitHub App webhook. Authenticated by the
  // GitHub HMAC over the raw body, NOT by requireAuth. Keeps entitlement fresh.
  router.post("/api/webhooks/github", async (c) => {
    const secret = c.env.GITHUB_WEBHOOK_SECRET;
    if (!secret) return c.json({ error: "webhook not configured" }, 503);

    const raw = await c.req.raw.clone().arrayBuffer();
    const ok = await verifyGithubSignature(secret, raw, c.req.header("x-hub-signature-256"));
    if (!ok) return c.json({ error: "invalid signature" }, 401);

    // Defense in depth: the delivery must target OUR app.
    const targetId = c.req.header("x-github-hook-installation-target-id");
    if (c.env.GITHUB_APP_ID && targetId && targetId !== c.env.GITHUB_APP_ID) {
      return c.json({ error: "unexpected app target" }, 401);
    }

    let payload: unknown;
    try {
      payload = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return c.json({ error: "invalid JSON body" }, 400);
    }

    const eventType = c.req.header("x-github-event");
    const db = getPgDb(c.env.HYPERDRIVE.connectionString);
    try {
      const outcome = await handleGithubWebhookEvent(
        db,
        eventType,
        payload as InstallationPayload,
      );
      c.get("log").info("github.webhook", {
        event: eventType ?? null,
        delivery: c.req.header("x-github-delivery") ?? null,
        outcome,
      });
    } catch (err) {
      // Return 200 anyway: GitHub disables endpoints on repeated non-2xx, and the
      // upsert is idempotent so a manual redelivery is safe.
      c.get("log").error("github.webhook.error", { event: eventType ?? null, error: String(err) });
      return c.json({ ok: false }, 200);
    }
    return c.json({ ok: true }, 200);
  });

  return router;
}
