# Better Auth + Multi-Tenant — Step-by-Step Playbook

> **The thesis:** Better Auth's `organization` plugin already implements your tenant model. Don't duplicate it. Use Better Auth's `organization` table as your tenant, key everything in your app's tables on `organization_id`, and let Better Auth's `activeOrganizationId` (on the session) tell you which tenant the current request is operating in. Solo users get an auto-created personal organization on signup — they never see it, but it's the same code path as teams.

You're about to do this in **8 steps**. Each step ends in a checkable "done" state. Don't move forward until that step is green.

---

## What you're getting from Better Auth (read this once, internalize, save 3 hours)

Better Auth ships these tables for free via plugins. You don't write them. You don't migrate them. The CLI generates them.

| Table          | Plugin            | What it is                                   |
| -------------- | ----------------- | -------------------------------------------- |
| `user`         | core              | The human                                    |
| `account`      | core              | OAuth providers, password hashes per user    |
| `session`      | core              | Browser cookie sessions (+ `activeOrganizationId`) |
| `verification` | core              | Email verification, password reset tokens    |
| `organization` | `organization`    | **Your tenant.** Don't make a parallel one.  |
| `member`       | `organization`    | user × org with role (`owner|admin|member`)  |
| `invitation`   | `organization`    | Pending invites with email + role            |
| `team`         | `organization`    | Optional sub-grouping inside an org          |
| `apiKey`       | `apiKey`          | API keys, scoped to user OR org              |
| `twoFactor`    | `twoFactor`       | TOTP/backup codes per user                   |

## Step 1 — Get the bare bones running locally (60 min)

**Goal:** A Worker that boots, has D1 wired up, runs Better Auth with email/password, and lets you sign up and sign in via curl.

**You'll know you're done when:** `curl -X POST localhost:8787/api/auth/sign-up/email ...` returns a session cookie.

### 1a. Project scaffold

```bash
# From a fresh directory
npm create hono@latest agent-coordinator
# Pick: cloudflare-workers template
cd agent-coordinator
npm install better-auth drizzle-orm
npm install -D drizzle-kit @better-auth/cli wrangler @cloudflare/workers-types
```

### 1b. Create the D1 database

```bash
npx wrangler d1 create agent-coordinator-db
```

### 1c. Generate Cloudflare types

```bash
npx wrangler types
```

### 1d. Better Auth config (minimal — add plugins in Step 3)

`src/lib/auth.ts` — per-request factory with `drizzleAdapter`.

### 1e. Empty schema placeholder

`src/db/schema.ts` → `export {};`

### 1f. Wire into Hono

`app.on(["GET", "POST"], "/api/auth/*", handler)`.

### 1g. Generate schema + migrate

```
npm run auth:generate
npm run db:generate
npm run db:migrate:local
```

### 1h. Test

Signup via curl returns `Set-Cookie`.

✅ **Done when:** signup returns a cookie.

## Step 2 — Add Drizzle for your app tables (30 min)

You can write your own tables alongside Better Auth's.

### 2a. Split schema files

Better Auth's CLI overwrites `schema.ts`. Keep `auth-schema.ts` separate from `app-schema.ts`. Re-export both from `schema.ts`.

### 2b. Create `session_index` table

```ts
export const sessionIndex = sqliteTable("session_index", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  createdByUserId: text("created_by_user_id").notNull(),
  title: text("title"),
  status: text("status").notNull().default("active"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});
```

✅ **Done when:** Both `user` and `session_index` tables exist.

## Step 3 — Organization plugin + personal-org pattern (45 min)

Every user has an org. Solo users get one auto-created on signup via `databaseHooks.user.create.after`.

```ts
plugins: [
  organization({ allowUserToCreateOrganization: true, organizationLimit: 10, membershipLimit: 100 }),
],
databaseHooks: {
  user: { create: { after: async (user) => { /* create personal org, set active */ } } },
},
```

✅ **Done when:** Session response has non-null `activeOrganizationId`.

## Step 4 — The auth resolver (20 min)

Single function every request goes through. Returns `AppContext | null`.

`resolveContext()` in `src/lib/resolve-context.ts` handles:
- Bearer token (API key) path → `auth.api.verifyApiKey()`
- Cookie path → `auth.api.getSession()`
- Both paths return `{ userId, organizationId, role, source }`

✅ **Done when:** `/api/me` returns the right shape.

## Step 5 — Tenant-scoped queries (30 min)

**Repository pattern** — every repo takes `AppContext`, every query `WHERE`s on `ctx.organizationId`.

`SessionRepo` in `src/lib/repos/session-repo.ts` with `list()`, `create()`, `getById()` — all org-scoped.

✅ **Done when:** Two users in different orgs each see only their own sessions.

## Step 6 — API key plugin (org-scoped) (30 min)

```ts
apiKey({ references: "organization", defaultPrefix: "ak_live_", enableMetadata: true, rateLimit: { enabled: true, timeWindow: 60000, maxRequests: 100 } }),
```

✅ **Done when:** Bearer auth and cookie auth both return the same `AppContext`.

## Step 7 — Inviting another user (30 min)

`sendInvitationEmail` callback (console.log for now). Create team org, invite, accept flow.

✅ **Done when:** Two accounts collaborate in a shared org.

## Step 8 — Deploy to Cloudflare (15 min)

```bash
wrangler secret put BETTER_AUTH_SECRET
wrangler secret put BETTER_AUTH_URL
npm run db:migrate:remote
npx wrangler deploy
```

✅ **Done when:** Live signup works.

---

## After the 8 steps — iteration list

### Iteration 1: Email verification + password reset (60 min)
### Iteration 2: GitHub OAuth (30 min)
### Iteration 3: Per-tenant secrets table (45 min)
### Iteration 4: Session DO wired up (90 min)
### Iteration 5: Active session persistence (15 min)
### Iteration 6: Admin plugin (45 min)
### Iteration 7: Roles & permissions on app actions (60 min)
### Iteration 8: API key permissions and metadata (30 min)
### Iteration 9: 2FA (45 min)
### Iteration 10: Audit log (60 min)
### Iteration 11: SCIM / SAML (when needed)
### Iteration 12: Observability (30 min)

---

## The mental model to carry forward

**Rule 1:** The org is the tenant. Period.
**Rule 2:** Every query is scoped through the resolver.
**Rule 3:** The DO ID is your enforcement point for sessions.

## Watch-outs
1. Better Auth's CLI overwrites its schema file — keep separate files.
2. D1 binding is per-request — `createAuth(env)` is a factory.
3. `activeOrganizationId` can be null right after signup.
4. D1 has no multi-statement transactions via HTTP API.
5. Member roles type varies (string vs array).
6. Invitation links are your app route, not Better Auth's.
7. Don't put ENCRYPTION_KEY in BETTER_AUTH_SECRET.
