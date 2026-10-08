# D1 Migration Number Registry

Coordination ledger so concurrent agents don't collide on `drizzle/NNNN_*.sql`
numbers. Claim the next free number HERE before running `drizzle-kit generate`.

Source of truth for D1 migrations: the `drizzle/*.sql` files + `drizzle/meta/_journal.json`
(both are kept in sync by `drizzle-kit generate`). `wrangler d1 migrations apply DB`
reads the SQL files.

| Number | Tag | Claimed by | Plan / branch | Status |
|---|---|---|---|---|
| 0000–0009 | (existing) | — | landed on `main` | applied |
| 0010 | `0010_teams` | secrets-env slice | branch `secrets-env/teams-rbac` | generated + applied locally |
| 0011 | `0011_environments` | secrets-env slice | branch `secrets-env/teams-rbac` | generated + applied locally |
| 0012 | `0012_fix_teams_session` | secrets-env slice | branch `secrets-env/teams-rbac` | generated + applied locally |

Next free number: **0013**.
