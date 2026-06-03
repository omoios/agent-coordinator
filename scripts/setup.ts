/**
 * Dev-env bootstrap for agent-coordinator.
 *
 * Gets a fresh clone from zero to ready-for-`npm run dev:local` with one
 * command. Idempotent: safe to re-run, and on a fully-set-up machine every
 * step is a no-op.
 *
 *   node scripts/setup.ts            # full bootstrap
 *   npm run setup                    # same, via npm alias (caller wires this)
 *   npm run setup -- --skip-install  # skip step 1 (fast re-run)
 *   npm run setup -- --help
 *
 * Steps (in order, fail-fast — a hard failure prints what to do and exits):
 *   1. Install deps: `npm install` at root, plus packages/chat if missing.
 *   2. Verify `.dev.vars` exists (local secrets — cannot be fabricated).
 *   3. Bring up local deps: `bash dev.sh up` (pg0 + LiteLLM).
 *   4. Apply local migrations: D1 then pg.
 *   5. Print the ready banner.
 *
 * Node 23.6+ runs this .ts file directly via native type stripping (matches the
 * other scripts/*.ts in this repo). Zero runtime dependencies.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const CHAT_DIR = join(ROOT, "packages", "chat");
const DEV_VARS = join(ROOT, ".dev.vars");

// Local pg0 (matches wrangler.jsonc Hyperdrive localConnectionString). Forced
// for the migration step so a stray prod DATABASE_URL in the environment can
// never target a remote database during local setup.
const LOCAL_PG_URL =
  "postgresql://postgres:postgres@127.0.0.1:5440/agent_coordinator";

/** Secret keys that must live in `.dev.vars` (non-secret vars go in wrangler.jsonc). */
const REQUIRED_SECRETS = [
  "BETTER_AUTH_SECRET",
  "ENCRYPTION_KEY",
  "GITHUB_APP_PRIVATE_KEY",
  "GITHUB_CLIENT_SECRET",
  "GITHUB_WEBHOOK_SECRET",
  "MODAL_API_SECRET",
  "RESEND_API_KEY",
];

const argv = process.argv.slice(2);
const flags = {
  skipInstall: argv.includes("--skip-install"),
  help: argv.includes("--help") || argv.includes("-h"),
};

const log = (m: string): void => void process.stdout.write(`\u25b6 ${m}\n`);
const err = (m: string): void => void process.stderr.write(`\u2716 ${m}\n`);

function printHelp(): void {
  process.stdout.write(
    [
      "setup \u2014 bootstrap a fresh agent-coordinator dev environment",
      "",
      "  npm run setup                    full bootstrap (install, .dev.vars, deps, migrations)",
      "  npm run setup -- --skip-install  skip dependency install (fast re-run)",
      "",
      "Idempotent: safe to re-run; on a ready machine every step is a no-op.",
      "End state: ready for `npm run dev:local`.",
      "",
    ].join("\n"),
  );
}

/**
 * Run a sub-command with inherited stdio so its output streams to the user.
 * On a non-zero exit (or spawn error), print an actionable hint and hard-exit
 * so we never continue past a failed step.
 */
function run(
  cmd: string,
  args: string[],
  cwd: string,
  hint: string,
  extraEnv?: Record<string, string>,
): void {
  const r = spawnSync(cmd, args, {
    cwd,
    stdio: "inherit",
    env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
  });
  if (r.error) {
    err(`failed to run \`${cmd} ${args.join(" ")}\`: ${r.error.message}`);
    err(hint);
    process.exit(1);
  }
  if (typeof r.status === "number" && r.status !== 0) {
    err(`\`${cmd} ${args.join(" ")}\` exited with code ${r.status}`);
    err(hint);
    process.exit(r.status);
  }
  if (r.status === null) {
    err(`\`${cmd} ${args.join(" ")}\` was terminated by signal ${r.signal ?? "unknown"}`);
    err(hint);
    process.exit(1);
  }
}

function main(): void {
  if (flags.help) {
    printHelp();
    return;
  }

  // Step 1 — install dependencies (idempotent; npm no-ops when up to date).
  if (flags.skipInstall) {
    log("step 1/5: skipping dependency install (--skip-install)");
  } else {
    log("step 1/5: installing root dependencies (npm install)\u2026");
    run("npm", ["install"], ROOT, "fix the npm install error above, then re-run npm run setup");

    if (existsSync(join(CHAT_DIR, "node_modules"))) {
      log("packages/chat already installed \u2014 skipping");
    } else {
      log("installing chat dependencies (packages/chat: npm install)\u2026");
      run(
        "npm",
        ["install"],
        CHAT_DIR,
        "fix the chat npm install error above, then re-run npm run setup",
      );
    }
  }

  // Step 2 — verify local secrets exist (cannot be fabricated).
  log("step 2/5: verifying .dev.vars\u2026");
  if (!existsSync(DEV_VARS)) {
    err(".dev.vars is missing at the repo root");
    process.stderr.write(
      [
        "",
        "Create a .dev.vars file containing these secret keys:",
        ...REQUIRED_SECRETS.map((k) => `  ${k}=...`),
        "",
        "(Non-secret vars live in wrangler.jsonc \u2014 only secrets go in .dev.vars.)",
        "",
      ].join("\n"),
    );
    err("create .dev.vars then re-run npm run setup");
    process.exit(1);
  }
  log(".dev.vars present");

  // Step 3 — bring up local deps (pg0 + LiteLLM). Required by the control
  // plane's Hyperdrive binding. Idempotent (`acdev up`).
  log("step 3/5: bringing up local deps (bash dev.sh up)\u2026");
  run(
    "bash",
    ["dev.sh", "up"],
    ROOT,
    "could not start local deps (pg0/LiteLLM); check Docker is running, then re-run npm run setup",
  );

  // Step 4 — apply local migrations (idempotent).
  log("step 4/5: applying local D1 migrations (npm run db:migrate:local)\u2026");
  run(
    "npm",
    ["run", "db:migrate:local"],
    ROOT,
    "D1 migration failed; review the error above, then re-run npm run setup",
  );
  log("applying local pg migrations (npm run pg:migrate:local)\u2026");
  run(
    "npm",
    ["run", "pg:migrate:local"],
    ROOT,
    "pg migration failed (is pg0 up on :5440?); review the error above, then re-run npm run setup",
    { DATABASE_URL: LOCAL_PG_URL },
  );

  // Step 5 — done.
  log("step 5/5: done");
  process.stdout.write("\n\u2705 setup complete \u2014 run: npm run dev:local\n");
}

main();
