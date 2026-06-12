import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Governance tripwire — D1 is gone (merged WS3+WS1 cut, 2026-06-12).
 *
 * External/persistent state is Postgres via the HYPERDRIVE binding; SQLite is
 * used ONLY inside Durable Objects. D1 (the `DB` binding, the `drizzle/` D1
 * migrations, `drizzle.config.ts`) was vestigial — its only consumer was the
 * dead repo-image cron. These assertions fail the build the instant anyone
 * reintroduces a D1 binding, a D1Database type, or the D1 migration tooling.
 *
 * Postgres tooling (`drizzle-pg/`, `drizzle.pg.config.ts`, `pg:migrate:*`) is
 * the surviving migration path and is intentionally NOT matched here.
 */
const ROOT = resolve(__dirname, "..", "..");

/** tracked-only grep; returns matching lines or "" when none (git grep exits 1). */
function gitGrep(pattern: string, ...pathspecs: string[]): string {
  try {
    return execFileSync("git", ["grep", "-nE", pattern, "--", ...pathspecs], {
      cwd: ROOT,
      encoding: "utf8",
    });
  } catch (err) {
    const e = err as { status?: number; stdout?: string };
    if (e.status === 1) return ""; // no matches
    throw err;
  }
}

describe("D1 is fully removed (no reintroduction)", () => {
  it("no application code references the D1Database type", () => {
    // worker-configuration.d.ts carries the ambient CF runtime lib (D1Database
    // class) which is unavoidable; scope to hand-written app code only.
    const hits = gitGrep("D1Database", "src/", "routes/");
    expect(hits, `D1Database referenced in app code:\n${hits}`).toBe("");
  });

  it("no code reads the D1 `env.DB` binding", () => {
    const hits = gitGrep("env\\.DB\\b", "src/", "routes/");
    expect(hits, `env.DB still read:\n${hits}`).toBe("");
  });

  it("wrangler.jsonc declares no d1_databases binding", () => {
    const hits = gitGrep("d1_databases", "wrangler.jsonc");
    expect(hits, `d1_databases still bound:\n${hits}`).toBe("");
  });

  it("the D1 migration tooling is deleted (drizzle/ + drizzle.config.ts)", () => {
    expect(existsSync(resolve(ROOT, "drizzle")), "drizzle/ (D1 migrations) still exists").toBe(false);
    expect(existsSync(resolve(ROOT, "drizzle.config.ts")), "drizzle.config.ts (D1) still exists").toBe(false);
  });

  it("the Postgres migration path is preserved", () => {
    // belt-and-suspenders: ensure we didn't delete the PG tooling by mistake.
    expect(existsSync(resolve(ROOT, "drizzle-pg")), "drizzle-pg/ must survive").toBe(true);
    expect(existsSync(resolve(ROOT, "drizzle.pg.config.ts")), "drizzle.pg.config.ts must survive").toBe(true);
  });

  it("no D1 migration npm scripts remain", () => {
    const hits = gitGrep("\"db:migrate:(local|remote)\"|\"db:generate\"", "package.json");
    expect(hits, `D1 npm scripts still present:\n${hits}`).toBe("");
  });
});
