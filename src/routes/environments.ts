/**
 * Environment profiles domain router (extracted from the index.ts monolith — slice W3).
 *
 * GET    /api/environments                     — list environment profiles (optional repo filter).
 * POST   /api/environments                     — create a new environment profile.
 * GET    /api/environments/:id                  — get a single environment profile.
 * PUT    /api/environments/:id                  — update an environment profile.
 * DELETE /api/environments/:id                  — delete an environment profile.
 * GET    /api/environments/:id/secret-status    — reconcile required vs available secrets.
 * POST   /api/environments/:id/validate         — trigger a clean-sandbox validation run.
 * GET    /api/environments/:id/runs             — list validation runs for an environment.
 * GET    /api/environments/:id/runs/:runId      — get a single validation run + events.
 * POST   /internal/environment-validation-callback — Modal HMAC-authenticated callback.
 *
 * Behavior is byte-identical to the inlined routes. Global tracing + CORS still
 * wrap these via app.route().
 */
import { Hono } from "hono";
import { eq, and } from "drizzle-orm";
import { requireAuth, requireCapability, type Bindings, type Variables } from "../lib/route-auth";
import { requireScope } from "../lib/require-scope";
import { getPgDb } from "../db/pg/pool";
import { withPgDb } from "../db/pg/client";
import { team } from "../db/pg/auth-schema";
import {
  createEnvironmentRepo,
  EnvironmentConflictError,
  type EnvironmentProfileInput,
  type EnvironmentProfilePatch,
} from "../lib/environment-repo";
import { createEnvironmentSetupRepo } from "../lib/environment-setup-repo";
import type { ValidationReport } from "../lib/environment-confidence";
import { generateModalToken, verifyModalToken } from "../lib/modal-auth";
import { modalEndpointUrl } from "../lib/modal";
import { createSecretRepo, parseRepoSlug, parseExcludedRepos } from "../lib/secret-repo";
import { createAuditLogger, AuditActions } from "../lib/audit";
import { detectEnvironment, DETECTION_FILES } from "../lib/environment-detect";
import { isRepoEntitled } from "../lib/repo-entitlement";
import { fetchRepoFiles } from "../lib/github-app-client";

export function createEnvironmentsRouter(): Hono<{ Bindings: Bindings; Variables: Variables }> {
  const router = new Hono<{ Bindings: Bindings; Variables: Variables }>();

  // Tenant-scoped environment profiles. Layered gates: api-key scope AND org role.
  // read_metadata (any member) for reads; create/update/delete for owner|admin.
  router.get("/api/environments", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    const scopeError = requireScope("environments:read")(c);
    if (scopeError) return scopeError;
    const roleError = await requireCapability(c, "environment", "read");
    if (roleError) return roleError;

    const conn = c.env.HYPERDRIVE?.connectionString;
    if (!conn) return c.json({ error: "Environment store unavailable" }, 503);
    const ctx = { userId: c.get("userId"), organizationId: c.get("organizationId") };
    const repoParam = c.req.query("repo");
    let options: { repoOwner?: string; repoName?: string } | undefined;
    if (repoParam) {
      const parsed = parseRepoSlug(repoParam);
      if (!parsed) {
        return c.json({ error: "Malformed repo parameter. Expected 'owner/name'." }, 400);
      }
      options = { repoOwner: parsed[0], repoName: parsed[1] };
    }
    return c.json(await withPgDb(conn, (pg) => createEnvironmentRepo(pg).list(ctx, options)));
  });

  router.post("/api/environments", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    const scopeError = requireScope("environments:write")(c);
    if (scopeError) return scopeError;
    const roleError = await requireCapability(c, "environment", "create");
    if (roleError) return roleError;

    let body: EnvironmentProfileInput;
    try {
      body = await c.req.json<EnvironmentProfileInput>();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    if (!body.repoOwner || !body.repoName || !body.name) {
      return c.json({ error: "repoOwner, repoName, and name are required" }, 400);
    }

    const conn = c.env.HYPERDRIVE?.connectionString;
    if (!conn) return c.json({ error: "Environment store unavailable" }, 503);
    const db = getPgDb(c.env.HYPERDRIVE.connectionString);
    const ctx = { userId: c.get("userId"), organizationId: c.get("organizationId") };
    // Team binding lives in Postgres (auth DB); validate it belongs to this org.
    if (body.teamId) {
      const t = await db.query.team.findFirst({
        where: and(eq(team.id, body.teamId), eq(team.organizationId, ctx.organizationId)),
      });
      if (!t) return c.json({ error: "teamId does not belong to this organization" }, 400);
    }
    try {
      const created = await withPgDb(conn, (pg) => createEnvironmentRepo(pg).create(ctx, body));
      // Fire-and-forget, but kept alive past the response with waitUntil so the
      // detached insert isn't canceled when the request's IO context tears down
      // (the row would otherwise never land in Postgres).
      c.executionCtx.waitUntil(
        createAuditLogger(db, c.get("correlation")?.trace_id).log({
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: AuditActions.ENVIRONMENT_CREATED,
          targetType: "environment",
          targetId: created.id,
          metadata: JSON.stringify({
            repoOwner: created.repoOwner,
            repoName: created.repoName,
            name: created.name,
          }),
        }).catch(() => {}),
      );
      return c.json(created, 201);
    } catch (e) {
      if (e instanceof EnvironmentConflictError) {
        return c.json({ error: e.message }, 409);
      }
      return c.json({ error: e instanceof Error ? e.message : String(e) }, 500);
    }
  });

  // POST /api/environments/detect — autodiscovery (the Environment Detective,
  // design pack §06). Pure suggestion: given a map of the repo's key files, infer
  // the package manager + install/setup/test/lint/build/start commands, services,
  // and required secrets. Read-only — never writes, validates, or injects secrets
  // (the human-approval gate). The returned `suggestion` can be reviewed then
  // spread into POST /api/environments. Callers supply `files` (a future increment
  // can fetch them server-side via the GitHub App/OAuth token — see DETECTION_FILES).
  router.post("/api/environments/detect", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    const scopeError = requireScope("environments:read")(c);
    if (scopeError) return scopeError;
    const roleError = await requireCapability(c, "environment", "read");
    if (roleError) return roleError;

    let body: {
      repoOwner?: string;
      repoName?: string;
      name?: string;
      files?: Record<string, string>;
      paths?: string[];
      ref?: string;
    };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    // Resolve the repo's key files: either caller-supplied (`files`), or — when
    // only `{repoOwner, repoName}` is given — fetched server-side via the org's
    // OWN GitHub App installation. The org MUST be entitled to the repo
    // (isRepoEntitled). That entitlement check is the cross-tenant gate: without
    // it, any authed user could read DETECTION_FILES (incl. .env.example secret
    // names, Dockerfile) of any repo the App touches. Read-only — never writes.
    let files: Record<string, string>;
    let paths: string[] | undefined;
    let source: "caller" | "github-app";
    if (body.files && typeof body.files === "object" && !Array.isArray(body.files)) {
      for (const [k, v] of Object.entries(body.files)) {
        if (typeof v !== "string") return c.json({ error: `files["${k}"] must be a string` }, 400);
      }
      files = body.files;
      paths = Array.isArray(body.paths) ? body.paths.filter((p) => typeof p === "string") : undefined;
      source = "caller";
    } else if (typeof body.repoOwner === "string" && typeof body.repoName === "string") {
      if (!c.env.GITHUB_APP_ID || !c.env.GITHUB_APP_PRIVATE_KEY) {
        return c.json({ error: "GitHub App not configured; pass `files` directly instead." }, 501);
      }
      const db = getPgDb(c.env.HYPERDRIVE.connectionString);
      const ent = await isRepoEntitled(db, c.get("organizationId"), body.repoOwner, body.repoName);
      if (!ent.allowed || ent.installationId === undefined) {
        return c.json(
          {
            error: `Your organization is not entitled to ${body.repoOwner}/${body.repoName}. Install the GitHub App on it, or pass \`files\` directly.`,
          },
          403,
        );
      }
      try {
        const fetched = await fetchRepoFiles(
          { appId: c.env.GITHUB_APP_ID, privateKey: c.env.GITHUB_APP_PRIVATE_KEY },
          ent.installationId,
          body.repoOwner,
          body.repoName,
          DETECTION_FILES,
          typeof body.ref === "string" ? body.ref : undefined,
        );
        files = fetched.files;
        paths = fetched.paths;
        source = "github-app";
      } catch (err) {
        return c.json(
          {
            error: `Failed to read ${body.repoOwner}/${body.repoName} from GitHub: ${err instanceof Error ? err.message : "unknown error"}`,
          },
          502,
        );
      }
    } else {
      return c.json(
        {
          error:
            "Provide either `files` (repo path -> content) OR `repoOwner`+`repoName` to fetch them server-side via the GitHub App.",
          detectionFiles: DETECTION_FILES,
        },
        400,
      );
    }

    const d = detectEnvironment({ files, paths });
    const suggestion = {
      repoOwner: body.repoOwner ?? null,
      repoName: body.repoName ?? null,
      name: body.name ?? "default",
      baseImage: d.baseImage,
      packageManager: d.packageManager,
      installCommands: d.installCommands,
      setupCommands: d.setupCommands,
      testCommands: d.testCommands,
      lintCommands: d.lintCommands,
      buildCommands: d.buildCommands,
      startCommands: d.startCommands,
      servicesJson: d.services.length > 0 ? JSON.stringify(d.services) : null,
      requiredSecrets: d.requiredSecrets,
    };
    return c.json({
      suggestion,
      ecosystems: d.ecosystems,
      services: d.services,
      confidence: d.confidence,
      sources: d.sources,
      source,
      filesDetected: [...new Set([...Object.keys(files), ...(paths ?? [])])],
      note: "Auto-detected suggestion — review, then POST /api/environments and validate. Detection never auto-creates or injects secrets.",
    });
  });

  router.get("/api/environments/:id", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    const scopeError = requireScope("environments:read")(c);
    if (scopeError) return scopeError;
    const roleError = await requireCapability(c, "environment", "read");
    if (roleError) return roleError;

    const conn = c.env.HYPERDRIVE?.connectionString;
    if (!conn) return c.json({ error: "Environment store unavailable" }, 503);
    const ctx = { userId: c.get("userId"), organizationId: c.get("organizationId") };
    const env = await withPgDb(conn, (pg) => createEnvironmentRepo(pg).get(ctx, c.req.param("id")));
    if (!env) return c.json({ error: "Environment not found" }, 404);
    return c.json(env);
  });

  router.put("/api/environments/:id", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    const scopeError = requireScope("environments:write")(c);
    if (scopeError) return scopeError;
    const roleError = await requireCapability(c, "environment", "update");
    if (roleError) return roleError;

    let body: EnvironmentProfilePatch;
    try {
      body = await c.req.json<EnvironmentProfilePatch>();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const conn = c.env.HYPERDRIVE?.connectionString;
    if (!conn) return c.json({ error: "Environment store unavailable" }, 503);
    const db = getPgDb(c.env.HYPERDRIVE.connectionString);
    const ctx = { userId: c.get("userId"), organizationId: c.get("organizationId") };
    // Team binding lives in Postgres (auth DB); validate it belongs to this org.
    if (body.teamId) {
      const t = await db.query.team.findFirst({
        where: and(eq(team.id, body.teamId), eq(team.organizationId, ctx.organizationId)),
      });
      if (!t) return c.json({ error: "teamId does not belong to this organization" }, 400);
    }
    try {
      const updated = await withPgDb(conn, (pg) =>
        createEnvironmentRepo(pg).update(ctx, c.req.param("id"), body),
      );
      if (!updated) return c.json({ error: "Environment not found" }, 404);
      // waitUntil keeps the detached audit insert alive past the response (see the
      // create route) so the row reliably lands in Postgres.
      c.executionCtx.waitUntil(
        createAuditLogger(db, c.get("correlation")?.trace_id).log({
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: AuditActions.ENVIRONMENT_UPDATED,
          targetType: "environment",
          targetId: updated.id,
          metadata: JSON.stringify({
            repoOwner: updated.repoOwner,
            repoName: updated.repoName,
            name: updated.name,
          }),
        }).catch(() => {}),
      );
      return c.json(updated);
    } catch (e) {
      return c.json({ error: e instanceof Error ? e.message : String(e) }, 500);
    }
  });

  router.delete("/api/environments/:id", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    const scopeError = requireScope("environments:write")(c);
    if (scopeError) return scopeError;
    const roleError = await requireCapability(c, "environment", "delete");
    if (roleError) return roleError;

    const conn = c.env.HYPERDRIVE?.connectionString;
    if (!conn) return c.json({ error: "Environment store unavailable" }, 503);
    const db = getPgDb(c.env.HYPERDRIVE.connectionString);
    const ctx = { userId: c.get("userId"), organizationId: c.get("organizationId") };
    const ok = await withPgDb(conn, (pg) => createEnvironmentRepo(pg).remove(ctx, c.req.param("id")));
    if (!ok) return c.json({ error: "Environment not found" }, 404);
    // waitUntil keeps the detached audit insert alive past the response (see the
    // create route) so the row reliably lands in Postgres.
    c.executionCtx.waitUntil(
      createAuditLogger(db, c.get("correlation")?.trace_id).log({
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: AuditActions.ENVIRONMENT_DELETED,
        targetType: "environment",
        targetId: c.req.param("id"),
      }).catch(() => {}),
    );
    return new Response(null, { status: 204 });
  });

  // Reconcile an environment's declared required_secrets against what the org
  // actually has for that repo (org-level minus exclusions + repo-scoped). Returns
  // KEY NAMES only — never values. Requires both env + secret read scopes so it
  // can't be used to enumerate secret keys without secrets:read.
  router.get("/api/environments/:id/secret-status", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    const scopeError = requireScope("environments:read", "secrets:read")(c);
    if (scopeError) return scopeError;
    const roleError = await requireCapability(c, "secret", "read_metadata");
    if (roleError) return roleError;

    const conn = c.env.HYPERDRIVE?.connectionString;
    if (!conn) return c.json({ error: "Environment store unavailable" }, 503);
    const db = getPgDb(c.env.HYPERDRIVE.connectionString);
    const ctx = { userId: c.get("userId"), organizationId: c.get("organizationId") };
    const env = await withPgDb(conn, (pg) => createEnvironmentRepo(pg).get(ctx, c.req.param("id")));
    if (!env) return c.json({ error: "Environment not found" }, 404);

    const all = await createSecretRepo(db).list(ctx);
    const slug = `${env.repoOwner}/${env.repoName}`;
    const available = new Set<string>();
    for (const s of all) {
      if (s.repoOwner === env.repoOwner && s.repoName === env.repoName) {
        available.add(s.key); // repo-scoped to this env's repo
        continue;
      }
      // Only TRUE org-level secrets count as ambient availability. Team/env/user-
      // scoped secrets also have repoOwner == null but must NOT be reported present
      // for an arbitrary repo's clean-sandbox run (they require that scope to resolve).
      if (!s.repoOwner && s.scopeType === "org") {
        let excluded: string[] = [];
        if (s.excludedRepos) {
          try {
            excluded = parseExcludedRepos(s.excludedRepos);
          } catch {
            excluded = [];
          }
        }
        if (!excluded.includes(slug)) available.add(s.key); // org-level, not excluded here
      }
    }
    const required = env.requiredSecrets ?? [];
    return c.json({
      environmentId: env.id,
      required,
      present: required.filter((k) => available.has(k)),
      missing: required.filter((k) => !available.has(k)),
    });
  });

  // ── Environment validation runs ────────────────────────────────────────────────
  // Trigger a clean-sandbox validation (Modal job → HMAC callback) and read the
  // run history + normalized event log. Owner|admin (environment:update) to trigger.
  router.post("/api/environments/:id/validate", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    const scopeError = requireScope("environments:write")(c);
    if (scopeError) return scopeError;
    const roleError = await requireCapability(c, "environment", "update");
    if (roleError) return roleError;

    const conn = c.env.HYPERDRIVE?.connectionString;
    if (!conn) return c.json({ error: "Environment store unavailable" }, 503);
    if (!c.env.MODAL_API_URL || !c.env.MODAL_API_SECRET) {
      return c.json({ error: "Validation runner not configured" }, 503);
    }

    let body: { commit?: string; branch?: string } = {};
    try {
      body = await c.req.json();
    } catch {
      body = {};
    }

    const ctx = { userId: c.get("userId"), organizationId: c.get("organizationId") };

    // Load the profile and create the run in one connection. A run is recorded
    // BEFORE dispatch so a failed dispatch still leaves an auditable trail.
    const prep = await withPgDb(conn, async (pg) => {
      const envRepo = createEnvironmentRepo(pg);
      const env = await envRepo.get(ctx, c.req.param("id"));
      if (!env) return null;
      const run = await createEnvironmentSetupRepo(pg, envRepo).createRun(ctx, {
        profileId: env.id,
        repoOwner: env.repoOwner,
        repoName: env.repoName,
        commitSha: body.commit ?? null,
        trigger: "manual",
      });
      return { env, run };
    });
    if (!prep) return c.json({ error: "Environment not found" }, 404);
    const { env, run } = prep;

    // Worker is the secret authority — compute which required secrets resolve for
    // this repo (org-level + repo-scoped), and pass that to Modal to echo back.
    const allSecrets = await createSecretRepo(getPgDb(c.env.HYPERDRIVE.connectionString)).list(ctx);
    const slug = `${env.repoOwner}/${env.repoName}`;
    const available = new Set<string>();
    for (const s of allSecrets) {
      if (s.repoOwner === env.repoOwner && s.repoName === env.repoName) {
        available.add(s.key);
        continue;
      }
      if (!s.repoOwner && s.scopeType === "org") {
        let excluded: string[] = [];
        if (s.excludedRepos) {
          try {
            excluded = parseExcludedRepos(s.excludedRepos);
          } catch {
            excluded = [];
          }
        }
        if (!excluded.includes(slug)) available.add(s.key);
      }
    }
    const required = env.requiredSecrets ?? [];
    const dispatch = {
      run_id: run.id,
      tenant_id: ctx.organizationId,
      repo_owner: env.repoOwner,
      repo_name: env.repoName,
      branch: body.branch ?? null,
      base_image: env.baseImage,
      package_manager: env.packageManager,
      install_commands: env.installCommands ?? [],
      setup_commands: env.setupCommands ?? [],
      test_commands: env.testCommands ?? [],
      lint_commands: env.lintCommands ?? [],
      build_commands: env.buildCommands ?? [],
      required_secrets: required,
      present_secrets: required.filter((k) => available.has(k)),
      missing_secrets: required.filter((k) => !available.has(k)),
      callback_url: new URL(c.req.url).origin + "/internal/environment-validation-callback",
    };

    const failDispatch = async (reason: string) => {
      await withPgDb(conn, (pg) =>
        createEnvironmentSetupRepo(pg, createEnvironmentRepo(pg)).failRun(ctx, run.id, "error", reason),
      );
    };

    try {
      const token = await generateModalToken(c.env.MODAL_API_SECRET);
      const res = await fetch(modalEndpointUrl(c.env.MODAL_API_URL, "api_validate_environment"), {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: token },
        body: JSON.stringify(dispatch),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        await failDispatch(`dispatch ${res.status}: ${text.slice(0, 200)}`);
        return c.json({ runId: run.id, error: "validation dispatch failed" }, 502);
      }
      const data = (await res.json().catch(() => ({}))) as { sandbox_id?: string };
      if (data.sandbox_id) {
        await withPgDb(conn, (pg) =>
          createEnvironmentSetupRepo(pg, createEnvironmentRepo(pg)).setSandbox(ctx, run.id, data.sandbox_id!),
        );
      }
      return c.json({ runId: run.id, status: "running" }, 202);
    } catch (e) {
      await failDispatch(e instanceof Error ? e.message : String(e));
      return c.json({ runId: run.id, error: "validation dispatch failed" }, 502);
    }
  });

  router.get("/api/environments/:id/runs", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    const scopeError = requireScope("environments:read")(c);
    if (scopeError) return scopeError;
    const roleError = await requireCapability(c, "environment", "read");
    if (roleError) return roleError;
    const conn = c.env.HYPERDRIVE?.connectionString;
    if (!conn) return c.json({ error: "Environment store unavailable" }, 503);
    const ctx = { userId: c.get("userId"), organizationId: c.get("organizationId") };
    const runs = await withPgDb(conn, (pg) =>
      createEnvironmentSetupRepo(pg, createEnvironmentRepo(pg)).listRuns(ctx, c.req.param("id")),
    );
    return c.json(runs);
  });

  router.get("/api/environments/:id/runs/:runId", async (c) => {
    const authError = await requireAuth(c);
    if (authError) return authError;
    const scopeError = requireScope("environments:read")(c);
    if (scopeError) return scopeError;
    const roleError = await requireCapability(c, "environment", "read");
    if (roleError) return roleError;
    const conn = c.env.HYPERDRIVE?.connectionString;
    if (!conn) return c.json({ error: "Environment store unavailable" }, 503);
    const ctx = { userId: c.get("userId"), organizationId: c.get("organizationId") };
    const result = await withPgDb(conn, async (pg) => {
      const setupRepo = createEnvironmentSetupRepo(pg, createEnvironmentRepo(pg));
      const run = await setupRepo.getRun(ctx, c.req.param("runId"));
      if (!run) return null;
      const events = await setupRepo.getEvents(ctx, c.req.param("runId"));
      return { run, events };
    });
    if (!result) return c.json({ error: "Run not found" }, 404);
    return c.json(result);
  });

  // Internal Modal → worker callback that finalizes a validation run. Authenticated
  // by the shared Modal HMAC (no user session). The tenant comes from the signed
  // payload and is re-scoped on every write, so a wrong tenant → run-not-found.
  router.post("/internal/environment-validation-callback", async (c) => {
    if (!c.env.MODAL_API_SECRET) return c.json({ error: "not configured" }, 503);
    const ok = await verifyModalToken(c.env.MODAL_API_SECRET, c.req.header("Authorization"));
    if (!ok) return c.json({ error: "unauthorized" }, 401);

    const conn = c.env.HYPERDRIVE?.connectionString;
    if (!conn) return c.json({ error: "Environment store unavailable" }, 503);

    let body: {
      run_id?: string;
      tenant_id?: string;
      report?: ValidationReport;
      failure?: { status?: "error" | "timed_out" | "cancelled"; error?: string };
      provider_image_id?: string;
    };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid JSON" }, 400);
    }
    if (!body.run_id || !body.tenant_id) {
      return c.json({ error: "run_id and tenant_id are required" }, 400);
    }
    const ctx = { userId: "system:env-validation", organizationId: body.tenant_id };

    const result = await withPgDb(conn, async (pg) => {
      const setupRepo = createEnvironmentSetupRepo(pg, createEnvironmentRepo(pg));
      if (body.failure) {
        return setupRepo.failRun(ctx, body.run_id!, body.failure.status ?? "error", body.failure.error);
      }
      if (!body.report) return undefined;
      return setupRepo.completeRun(ctx, body.run_id!, body.report, body.provider_image_id);
    });
    if (result === undefined) return c.json({ error: "report or failure required" }, 400);
    if (result === null) return c.json({ error: "run not found" }, 404);
    return c.json({ ok: true, status: result.status, confidenceScore: result.confidenceScore });
  });

  return router;
}
