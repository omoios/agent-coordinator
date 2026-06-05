import { spawn, type SpawnOptions } from "node:child_process";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import {
  LITELLM_DEFAULT_MASTER_KEY,
  LITELLM_DEFAULT_URL,
  LOCAL_PG_URL,
  MOCK_MODEL,
  PG0_DATABASE,
  PG0_INSTANCE,
  PG0_PORT,
} from "./constants.js";
import type { Action, ActionResult, CommandName, Flags } from "./types.js";

/**
 * Pure: does this command + flag combination destroy data that the user
 * should confirm before losing? Only `down --volumes` (drops the LiteLLM data
 * volume) and `down --stop-db` (stops the shared pg0 instance) are destructive.
 */
export function requiresConfirmation(command: CommandName, flags: Flags): boolean {
  return command === "down" && (flags.volumes || flags.stopDb);
}

/** Human-readable summary of what a destructive command is about to do. */
export function destructiveSummary(flags: Flags): string {
  const losses: string[] = [];
  if (flags.volumes) losses.push("drop the LiteLLM data volume (its data is unrecoverable)");
  if (flags.stopDb) losses.push("stop the shared pg0 instance");
  return losses.join(" and ");
}

/**
 * Ask the user to confirm a destructive action. Returns true to proceed.
 * `skip` (driven by the `--yes` flag) short-circuits to true without prompting.
 * Streams are injectable so this is testable without a TTY. A non-"y" answer,
 * a closed input (EOF), or any read error all decline.
 */
export function confirmDestructive(
  summary: string,
  skip: boolean,
  input: Readable = process.stdin,
  output: Writable = process.stdout,
): Promise<boolean> {
  if (skip) return Promise.resolve(true);
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const rl = createInterface({ input, output });
  let answered = false;
  // `close` decline only counts when no answer arrived (EOF / Ctrl-D). The
  // question callback closes the interface, which synchronously emits `close`,
  // so guard against that handler clobbering a real answer.
  rl.on("close", () => {
    if (!answered) resolve(false);
  });
  rl.question(`This will ${summary}.\nProceed? [y/N] `, (answer) => {
    answered = true;
    resolve(answer.trim().toLowerCase() === "y");
    rl.close();
  });
  return promise;
}

const litellmUrl = (): string => process.env.LITELLM_BASE_URL ?? LITELLM_DEFAULT_URL;
const masterKey = (): string =>
  process.env.LITELLM_MASTER_KEY ?? LITELLM_DEFAULT_MASTER_KEY;
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function sleep(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

/** Spawn streaming to the terminal; resolve the exit code (127 if unspawnable). */
function spawnInherit(
  command: string,
  args: readonly string[],
  opts: SpawnOptions = {},
): Promise<number> {
  const { promise, resolve } = Promise.withResolvers<number>();
  const child = spawn(command, [...args], { stdio: "inherit", ...opts });
  child.on("error", (e) => {
    process.stderr.write(`\n  could not start \`${command}\`: ${e.message}\n`);
    resolve(127);
  });
  child.on("close", (code) => resolve(code ?? 1));
  return promise;
}

/** Spawn capturing stdout+stderr; resolve { code, out }. */
function capture(
  command: string,
  args: readonly string[],
): Promise<{ code: number; out: string }> {
  const { promise, resolve } = Promise.withResolvers<{ code: number; out: string }>();
  const child = spawn(command, [...args], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout?.on("data", (d) => (out += d));
  child.stderr?.on("data", (d) => (out += d));
  child.on("error", () => resolve({ code: 127, out }));
  child.on("close", (code) => resolve({ code: code ?? 1, out }));
  return promise;
}

/** Start the pg0 instance only if it is not already running. */
async function ensurePg0(): Promise<number> {
  const { out } = await capture("pg0", ["list"]);
  const running = new RegExp(`${PG0_INSTANCE}\\b[^\\n]*running`, "i").test(out);
  if (running) {
    console.log(`  pg0 '${PG0_INSTANCE}' already running — skipping start`);
    return 0;
  }
  return spawnInherit("pg0", [
    "start",
    "--name",
    PG0_INSTANCE,
    "--port",
    String(PG0_PORT),
    "--database",
    PG0_DATABASE,
  ]);
}

async function waitLitellm(timeoutMs = 90_000): Promise<boolean> {
  const url = `${litellmUrl()}/health/liveliness`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url);
      if (r.ok) {
        console.log(`  litellm healthy (${url})`);
        return true;
      }
    } catch {
      // not up yet
    }
    await sleep(2000);
  }
  console.error(`  litellm not healthy within ${timeoutMs / 1000}s (${url})`);
  return false;
}

async function checkPg(): Promise<boolean> {
  // Prefer pg0's bundled psql; fall back to a system psql against the URL.
  let r = await capture("pg0", ["psql", "--name", PG0_INSTANCE, "-c", "select 1"]);
  if (r.code !== 0) r = await capture("psql", [LOCAL_PG_URL, "-c", "select 1"]);
  return r.code === 0;
}

/** LiteLLM: health -> mint a virtual key -> a keyless mock completion. */
async function checkLitellm(): Promise<boolean> {
  const base = litellmUrl();
  try {
    const h = await fetch(`${base}/health/liveliness`);
    if (!h.ok) {
      console.error(`    health returned ${h.status}`);
      return false;
    }
  } catch {
    console.error(`    litellm unreachable at ${base}`);
    return false;
  }

  let key: string;
  try {
    const r = await fetch(`${base}/key/generate`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${masterKey()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ models: [MOCK_MODEL] }),
    });
    if (!r.ok) {
      console.error(`    /key/generate returned ${r.status}`);
      return false;
    }
    const j = (await r.json()) as { key?: string };
    if (!j.key) {
      console.error("    /key/generate returned no key");
      return false;
    }
    key = j.key;
  } catch (e) {
    console.error(`    /key/generate failed: ${errMsg(e)}`);
    return false;
  }

  try {
    const r = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MOCK_MODEL,
        messages: [{ role: "user", content: "ping" }],
      }),
    });
    if (!r.ok) {
      console.error(`    completion returned ${r.status}`);
      return false;
    }
    const j = (await r.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const content = j.choices?.[0]?.message?.content;
    if (!content) {
      console.error("    completion returned empty content");
      return false;
    }
    console.log(`    completion via virtual key: "${content}"`);
    return true;
  } catch (e) {
    console.error(`    completion failed: ${errMsg(e)}`);
    return false;
  }
}

/** Execute one action; returns its result (never throws). */
export async function runAction(action: Action): Promise<ActionResult> {
  switch (action.kind) {
    case "shell": {
      const code = await spawnInherit(action.command, action.args, {
        cwd: action.cwd,
        env: { ...process.env, ...action.env },
      });
      return { id: action.id, ok: code === 0, detail: code === 0 ? undefined : `exit ${code}` };
    }
    case "ensure-pg0": {
      const code = await ensurePg0();
      return { id: action.id, ok: code === 0, detail: code === 0 ? undefined : `exit ${code}` };
    }
    case "wait-litellm":
      return { id: action.id, ok: await waitLitellm() };
    case "check-pg": {
      const ok = await checkPg();
      console.log(`  ${ok ? "✓" : "✗"} ${action.label}`);
      return { id: action.id, ok };
    }
    case "check-litellm": {
      const ok = await checkLitellm();
      console.log(`  ${ok ? "✓" : "✗"} ${action.label}`);
      return { id: action.id, ok };
    }
    case "note": {
      console.log();
      for (const line of action.lines) console.log(line);
      return { id: action.id, ok: true };
    }
  }
}
