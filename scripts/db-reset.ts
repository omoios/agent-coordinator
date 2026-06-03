/**
 * Truncate the public-schema tables of a LOCAL pg0 database.
 *
 *   npm run db:reset:local            # reset the dev DB  (agent_coordinator)
 *   npm run db:reset:local -- --test  # reset the test DB (agent_coordinator_test)
 *   npm run db:reset:local -- --help
 *
 * Loopback-only by construction (hardcoded 127.0.0.1:5440). It deliberately
 * IGNORES any ambient DATABASE_URL, so a stray prod Neon URL in the shell can
 * never be truncated. The `drizzle` migrations schema is preserved, so the DB
 * stays migrated — only application/auth rows are cleared.
 *
 * Node 23.6+ runs this .ts file directly via native type stripping. The `pg`
 * package is a root dependency.
 */
import { Client } from "pg";

const argv = process.argv.slice(2);

if (argv.includes("--help") || argv.includes("-h")) {
  process.stdout.write(
    [
      "db-reset — truncate public tables of a local pg0 database",
      "",
      "  npm run db:reset:local            reset the dev DB  (agent_coordinator)",
      "  npm run db:reset:local -- --test  reset the test DB (agent_coordinator_test)",
      "",
      "Loopback-only (127.0.0.1:5440); ignores DATABASE_URL; keeps the schema migrated.",
      "",
    ].join("\n"),
  );
  process.exit(0);
}

const database = argv.includes("--test")
  ? "agent_coordinator_test"
  : "agent_coordinator";
const url = `postgres://postgres:postgres@127.0.0.1:5440/${database}`;

async function main(): Promise<void> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const tables = await client.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public'",
    );
    if (!tables.rowCount) {
      process.stdout.write(
        `db-reset: ${database} has no public tables — nothing to do\n`,
      );
      return;
    }
    const list = tables.rows.map((r) => `"public"."${r.tablename}"`).join(", ");
    await client.query(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
    process.stdout.write(
      `db-reset: truncated ${tables.rowCount} public tables in ${database} (127.0.0.1:5440)\n`,
    );
  } finally {
    await client.end();
  }
}

main().catch((e: unknown) => {
  process.stderr.write(
    `\u2716 db-reset failed: ${e instanceof Error ? e.message : String(e)}\n`,
  );
  process.exit(1);
});
