import { Hono } from "hono";
import type { Context } from "hono";
import { eq } from "drizzle-orm";
import { createAuth } from "./lib/auth";
import { resolveContext } from "./lib/resolve-context";
import { createSessionRepo } from "./lib/session-repo";
import { createDb } from "./db/schema";
import { session } from "./db/auth-schema";

type Bindings = {
  DB: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
};

type Variables = {
  userId: string;
  organizationId: string;
};

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

app.get("/", (c) => {
  return c.text("agent-coordinator");
});

app.get("/health", (c) => {
  return c.json({ status: "ok" });
});

app.all("/api/auth/*", async (c) => {
  const auth = createAuth({
    DB: c.env.DB,
    BETTER_AUTH_SECRET: c.env.BETTER_AUTH_SECRET,
    BETTER_AUTH_URL: c.env.BETTER_AUTH_URL,
  });

  return auth.handler(c.req.raw);
});

async function requireAuth(
  c: Context<{ Bindings: Bindings; Variables: Variables }>,
): Promise<Response | undefined> {
  const auth = createAuth({
    DB: c.env.DB,
    BETTER_AUTH_SECRET: c.env.BETTER_AUTH_SECRET,
    BETTER_AUTH_URL: c.env.BETTER_AUTH_URL,
  });
  type AuthSessionData = {
    user: { id: string };
    session: Record<string, unknown>;
  };
  let authSession: AuthSessionData | null = await auth.api.getSession({
    headers: c.req.raw.headers,
  });
  if (!authSession) {
    const authorization = c.req.header("Authorization");
    if (authorization?.startsWith("Bearer ")) {
      const tokenValue = authorization.slice(7);
      const db = createDb(c.env.DB);
      const sessionRow = await db.query.session.findFirst({
        where: eq(session.token, tokenValue),
      });
      if (sessionRow && sessionRow.expiresAt > new Date()) {
        authSession = { user: { id: sessionRow.userId }, session: sessionRow };
      }
    }
  }
  if (!authSession) return c.json({ error: "Unauthorized" }, 401);

  try {
    const ctx = await resolveContext(
      c.env,
      authSession.user.id,
      (authSession.session as { activeOrganizationId?: string | null }).activeOrganizationId,
    );
    c.set("userId", ctx.userId);
    c.set("organizationId", ctx.organizationId);
  } catch {
    return c.json(
      { error: "Organization context invalid. Membership may have been revoked." },
      403,
    );
  }
}

app.get("/api/me", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  return c.json({
    userId: c.get("userId"),
    organizationId: c.get("organizationId"),
  });
});

app.get("/api/sessions", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;

  const db = createDb(c.env.DB);
  const repo = createSessionRepo(db);
  const rows = await repo.listByOrg(c.get("organizationId"));
  return c.json(rows);
});

app.post("/api/sessions", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;

  let body: { title?: string };
  try {
    body = await c.req.json<{ title?: string }>();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  if (!body.title || typeof body.title !== "string") {
    return c.json({ error: "title is required" }, 400);
  }

  const db = createDb(c.env.DB);
  const repo = createSessionRepo(db);
  const row = await repo.create(
    { userId: c.get("userId"), organizationId: c.get("organizationId") },
    { title: body.title },
  );
  return c.json(row, 201);
});

app.get("/api/sessions/:id", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const id = c.req.param("id");
  const db = createDb(c.env.DB);
  const repo = createSessionRepo(db);
  const row = await repo.getById(id, c.get("organizationId"));
  if (!row) return c.json({ error: "Session not found" }, 404);
  return c.json(row);
});

app.patch("/api/sessions/:id", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const id = c.req.param("id");

  let body: { title?: string; status?: string };
  try {
    body = await c.req.json<{ title?: string; status?: string }>();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  if (Object.keys(body).length === 0) {
    return c.json({ error: "No fields to update" }, 400);
  }

  const db = createDb(c.env.DB);
  const repo = createSessionRepo(db);
  const row = await repo.updateById(
    { userId: c.get("userId"), organizationId: c.get("organizationId") },
    id,
    body,
  );
  if (!row) return c.json({ error: "Session not found" }, 404);
  return c.json(row);
});

app.delete("/api/sessions/:id", async (c) => {
  const authError = await requireAuth(c);
  if (authError) return authError;
  const id = c.req.param("id");
  const db = createDb(c.env.DB);
  const repo = createSessionRepo(db);
  const deleted = await repo.deleteById(
    { userId: c.get("userId"), organizationId: c.get("organizationId") },
    id,
  );
  if (!deleted) return c.json({ error: "Session not found" }, 404);
  return new Response(null, { status: 204 });
});

export default app;
