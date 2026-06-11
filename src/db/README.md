# Database layer

Two database systems back the agent-coordinator. This README explains the split
and where to make changes.

## D1 (Cloudflare D1)

**Purpose**: DO routing index + SessionDO private SQLite.

- `src/db/schema.ts` — **App schema.** `session_index`, `audit_log`, `tenant_secret`, env profiles.
  Exports alongside `auth-schema.ts` through the combined `schema.ts` (what drizzle-kit reads).
- `src/db/auth-schema.ts` — **Generated.** Better Auth tables (users, sessions, accounts, organizations, API keys).
  Regenerate with `npm run auth:generate`. **Never hand-edit.**
- Migrations live in `drizzle/` — applied by `npm run db:migrate:local` or `npm run db:migrate:remote`.

## Postgres (Neon in prod, pg0 locally)

**Purpose**: Better Auth (users/orgs/sessions) + app data (`agent_runs`, `tenant_secret`, env profiles, `audit_log`).

- `src/db/pg/` — **Drizzle PostgreSQL migrations.** Applied with `npm run pg:migrate:local` (local pg0) or `npm run pg:migrate:remote` (Neon).
- `src/db/agent-runs-schema.ts` — App-side PG tables.
- Auth tables are managed by Better Auth's schema generation — they live in PG via `src/lib/auth.ts` → `drizzleAdapter(getPgDb(...))`.

## Load-bearing gotchas

1. **pg pool is per-request everywhere (never module-scoped).** `getPgDb` builds a fresh `pg.Pool` per call and never caches across requests — a pg socket can't cross request IO-contexts in workerd, which hung prod even behind Hyperdrive (a cached connection dies on Neon idle/scale-to-zero → "code had hung"). Hyperdrive does the real server-side pooling. For an explicit open/run/close lifecycle, prefer `withPgDb` (`src/db/pg/client.ts`).
2. **`DATABASE_URL` is a prod footgun.** `pg:migrate:local` pins the local pg0 URL — a stray prod Neon URL won't be migrated by a `:local` command.
3. **Migration `0006` can't replay from scratch with drizzle-kit.** The test migrator tolerates this (deferred FK retry), but `npm run setup` expects a pre-seeded pg0.

## Schema changes

```bash
# D1 changes
npm run db:generate          # drizzle-kit generate → drizzle/*.sql
npm run db:migrate:local     # apply to local D1

# Postgres changes
# Add migration in src/db/pg/ → npm run pg:migrate:local

# Auth schema changes
# Edit src/lib/auth.ts → mirror in root auth.ts → npm run auth:generate
```
