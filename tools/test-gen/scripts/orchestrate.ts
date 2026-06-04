#!/usr/bin/env -S npx tsx
/**
 * orchestrate.ts — the front-end test-gen harness. Runs in your TS project.
 *
 *   npx tsx scripts/orchestrate.ts smoke                       # Step 0 gate — fail fast
 *   npx tsx scripts/orchestrate.ts capture --session s --url U # drive agent-browser, harvest artifacts
 *   npx tsx scripts/orchestrate.ts signals --session s         # mine HAR -> {waitFor, stub}
 *   npx tsx scripts/orchestrate.ts gate    --spec f.spec.ts    # enforce invariants (exit 1 on violation)
 *   npx tsx scripts/orchestrate.ts gen     --session s --url U # plan + generate + heal a spec
 *   npx tsx scripts/orchestrate.ts heal    --spec f --session s# run cold, repair until green
 *
 * Deterministic parts (gate, run, heal loop, HAR mining) are code. The model only writes specs.
 * All agent-browser commands here are the documented ones (agent-browser.dev), direct binary, --session.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const MAX_HEAL = 4;
const args = process.argv.slice(2);
const cmd = args[0];
const opt = (k: string, d = "") => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const RENDER_ONLY = args.includes("--render-only"); // #1: gen render/nav-only (set when the probe says PW interactions don't fire)

// ---------------------------------------------------------------- shells
function ab(session: string, a: string[], input?: string) {
  const r = spawnSync("agent-browser", ["--session", session, ...a], {
    input, encoding: "utf8", maxBuffer: 64 << 20,
  });
  return { ok: r.status === 0, out: (r.stdout || "").trim(), err: (r.stderr || "").trim() };
}
function pw(a: string[]) {
  const r = spawnSync("npx", ["playwright", ...a], { encoding: "utf8", maxBuffer: 64 << 20 });
  return { ok: r.status === 0, out: (r.stdout || "") + (r.stderr || "") };
}

// ---------------------------------------------------------------- LLM (wire to your provider)
async function askModel(system: string, user: string): Promise<string> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("set OPENROUTER_API_KEY (or rewire askModel for your stack)");
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: process.env.MODEL ?? "deepseek/deepseek-chat",
      temperature: 0.2,
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
    }),
  });
  const j: any = await res.json();
  return strip(j?.choices?.[0]?.message?.content ?? "");
}
// Extract the code even when the model wraps it in a fenced block and/or adds
// prose around it ("Here's the spec:" … ```ts … ```). Grab the first fenced
// block's body; fall back to the raw text. A weak single-fence strip leaves
// prose in the .ts and every run dies on a syntax error.
const strip = (s: string) => {
  const fenced = s.match(/```[a-zA-Z]*\n([\s\S]*?)```/);
  return (fenced ? fenced[1] : s).trim();
};

// ---------------------------------------------------------------- STEP 0: smoke gate
function smoke(): number {
  let fail = 0;
  const line = (ok: boolean, label: string, detail = "") =>
    console.log(`${ok ? "✓" : "✗"} ${label}${detail ? "  — " + detail : ""}`), pass = (b: boolean) => (b ? 0 : (fail++, 0));

  const doc = ab("_smoke", ["doctor", "--offline", "--quick"]);
  line(doc.ok || /pass|ok/i.test(doc.out), "agent-browser present (doctor)", doc.out.split("\n")[0] || doc.err.slice(0, 80));
  pass(doc.ok || /agent-browser/i.test(doc.out + doc.err));

  ab("_smoke", ["open", "https://example.com"]);
  const snap = ab("_smoke", ["snapshot", "-i", "-c", "--json"]);
  ab("_smoke", ["close"]);
  const hasRefs = /ref=e\d+|@e\d+|"e\d+"\s*:/.test(snap.out); // ref=eN (current) | @eN (legacy) | JSON refs map
  line(hasRefs, "snapshot returns @eN refs", hasRefs ? "" : snap.err.slice(0, 80));
  pass(hasRefs);

  const v = pw(["--version"]);
  line(v.ok, "playwright present", v.out.trim().split("\n")[0]);
  pass(v.ok);

  if (args.includes("--full")) {
    const tmp = join(ROOT, "tests", "_smoke.spec.ts");
    mkdirSync(join(ROOT, "tests"), { recursive: true });
    writeFileSync(tmp, `import { test, expect } from "@playwright/test";
test("smoke", async ({ page }) => { await page.goto("https://example.com"); await expect(page.getByRole("heading")).toBeVisible(); });\n`);
    const run = pw(["test", "tests/_smoke.spec.ts", "--reporter=line"]);
    line(run.ok, "playwright runs a trivial spec cold", run.ok ? "" : "see output");
    pass(run.ok);
  }

  // Extended gate: does a @playwright/test trusted click actually fire this
  // app's handlers? Only runs when a target is given: smoke --url U --click "Name" [--expect "text"]
  if (opt("url") && opt("click")) {
    pass(smokeInteraction(opt("url"), opt("click"), opt("expect")) === 0);
  }

  console.log(fail ? `\nSMOKE FAILED (${fail}). Stop — fix the toolchain before generating tests.` : `\nSMOKE OK. Proceed.`);
  return fail ? 1 : 0;
}

// interaction contract probe. SSR apps (Void/Next/Remix) paint server HTML before
// the client hydrates, so a click before hydration is a silent no-op. The probe
// spec waits for hydration (a React fiber on any interactive element) BEFORE the
// click, then verifies the result — exactly what generated specs must do.
function smokeInteraction(url: string, name: string, expectText: string): number {
  const exp = expectText || name;
  mkdirSync(join(ROOT, "tests"), { recursive: true });
  writeFileSync(
    join(ROOT, "tests", "_probe.spec.ts"),
    `import { test, expect } from "@playwright/test";
test("probe", async ({ page }) => {
  await page.goto(${JSON.stringify(url)});
  await page.waitForFunction(() => { const els = document.querySelectorAll("button,a,input,textarea,[role=button]"); for (const e of els) if (Object.keys(e).some((k) => k.startsWith("__react"))) return true; return false; }, undefined, { timeout: 15000 });
  await page.getByRole("button", { name: ${JSON.stringify(name)} }).first().click();
  await expect(page.getByText(${JSON.stringify(exp)}).first()).toBeVisible({ timeout: 8000 });
});
`,
  );
  const pwPass = pw(["test", "tests/_probe.spec.ts", "--reporter=line"]).ok;

  ab("_probe", ["open", url]);
  ab("_probe", ["wait", "--load", "networkidle"]);
  ab("_probe", ["find", "role", "button", "click", "--name", name]);
  const abPass = ab("_probe", ["get", "text", "body"]).out.includes(exp);
  ab("_probe", ["close"]);

  console.log(`\n-- interaction contract probe (${url}, click "${name}") --`);
  console.log(`${pwPass ? "✓" : "✗"} @playwright/test trusted click fires the handler`);
  console.log(`${abPass ? "✓" : "✗"} agent-browser (CDP) click fires the handler`);
  if (!pwPass && abPass) {
    console.log("\u26a0 Playwright click failed where agent-browser succeeded \u2014 re-check the hydration gate or the selector. This is NOT a trusted-event incompatibility (root cause: SSR hydration race; see waitForFunction in the probe spec).");
    return 1;
  }
  if (!pwPass && !abPass) {
    console.log("✗ neither fired — check --click name / --expect text / that the app is running at --url.");
    return 1;
  }
  console.log("✓ interaction contract OK — generated Playwright interaction specs will fire.");
  return 0;
}

// ---------------------------------------------------------------- capture (generic skeleton)
// The actual interactions are emitted by the agent per TRIBE-PROMPT.md. This captures the
// stable bookends (HAR, first/last snapshot, react tree, error baseline) around them.
function captureOpen(session: string, url: string) {
  const dir = join(ROOT, "sessions", session);
  mkdirSync(dir, { recursive: true });
  ab(session, ["network", "har", "start"]);
  ab(session, ["open", "--enable", "react-devtools", url]); // hook must be set at launch
  ab(session, ["wait", "--load", "networkidle"]);
  ab(session, ["record", "start", join(dir, "flow.webm")]); // record every flow (evidence)
  writeFileSync(join(dir, "step01.snapshot.json"), ab(session, ["snapshot", "-i", "-c", "--json"]).out);
  console.log(`capture armed for ${session}. Drive the flow (find role…click / fill), then: orchestrate.ts capture --session ${session} --finish`);
}
function captureFinish(session: string) {
  const dir = join(ROOT, "sessions", session);
  writeFileSync(join(dir, "step02.snapshot.json"), ab(session, ["snapshot", "-i", "-c", "--json"]).out);
  writeFileSync(join(dir, "react.tree.json"), ab(session, ["react", "tree", "--json"]).out || '{"note":"no react / hook off"}');
  writeFileSync(join(dir, "errors.json"), ab(session, ["errors", "--json"]).out || "[]");
  ab(session, ["network", "har", "stop", join(dir, "session.har")]); // PATH arg, not stdout
  ab(session, ["screenshot", "--annotate", join(dir, "end-state.png")]);
  ab(session, ["record", "stop"]); // save sessions/<s>/flow.webm
  ab(session, ["close"]);
  console.log(`capture done -> ${dir}`);
}

// ---------------------------------------------------------------- HAR mining
function signals(session: string) {
  const har = readJSON(join(ROOT, "sessions", session, "session.har"), { log: { entries: [] } });
  const waitFor: any[] = [], stub: string[] = [];
  for (const e of har.log.entries ?? []) {
    const url = e.request?.url ?? "";
    const m = e.request?.method ?? "GET";
    const status = e.response?.status ?? 0;
    const noise = /(analytics|segment|sentry|doubleclick|\/gtm|hotjar)/i.test(url);
    if (noise) stub.push(url);
    else if ((["POST", "PUT", "PATCH"].includes(m) || /\/api\//.test(url)) && status > 0 && status < 400)
      waitFor.push({ url, status });
  }
  return { waitFor: waitFor.slice(0, 3), stub: [...new Set(stub)] };
}

// ---------------------------------------------------------------- invariant gate
function gate(specPath: string): number {
  const t = readFileSync(specPath, "utf8");
  const problems: string[] = [];
  if (/@e\d+/.test(t)) problems.push("contains an agent-browser ref (@eN) — refs are ephemeral, never put them in a spec");
  if (/waitForTimeout|\bsleep\(/.test(t)) problems.push("uses a sleep / waitForTimeout — use web-first waits");
  if (/__reactFiber\$|__reactInternalInstance\$/.test(t)) problems.push("walks React fiber — locators must be role+name");
  if (!/expect\(/.test(t)) problems.push("has no assertions");
  if (/```/.test(t)) problems.push("contains a markdown fence — model output wasn't extracted to clean TS");
  if (!/from\s+["']@playwright\/test["']/.test(t)) problems.push("missing the @playwright/test import — not a valid spec");
  const actions = (t.match(/\.(click|fill|press|check|selectOption)\(/g) || []).length;
  const asserts = (t.match(/expect\(/g) || []).length;
  if (actions > 0 && asserts < Math.ceil(actions / 2)) problems.push(`assertion-thin (${asserts} expects for ${actions} actions)`);
  if (problems.length) { console.log("GATE FAIL:\n - " + problems.join("\n - ")); return 1; }
  console.log("GATE OK"); return 0;
}

// ---------------------------------------------------------------- run + heal
function runSpec(specRel: string) {
  return pw(["test", specRel, "--trace=on", "--reporter=line"]);
}
async function heal(session: string, specRel: string): Promise<number> {
  const specPath = join(ROOT, specRel);
  for (let i = 0; i <= MAX_HEAL; i++) {
    if (gate(specPath)) return 1;                     // never run an invalid spec
    const r = runSpec(specRel);
    if (r.ok) { console.log(`GREEN after ${i} heal(s) -> ${specRel}`); return 0; }
    if (i === MAX_HEAL) break;
    const url = (readFileSync(specPath, "utf8").match(/goto\(["'](.+?)["']\)/) || [])[1] || "";
    if (url) { ab(session, ["open", url]); ab(session, ["wait", "--load", "networkidle"]); }
    const aria = ab(session, ["snapshot", "-i", "-c", "--json"]).out;
    ab(session, ["close"]);
    const fixed = await askModel(HEAL_SYS, JSON.stringify({ spec: readFileSync(specPath, "utf8"), error: r.out.slice(-2000), aria }));
    writeFileSync(specPath, fixed);
    console.log(`heal ${i + 1}: rewrote ${specRel}`);
  }
  console.log(`RED after ${MAX_HEAL} heals — human review: ${specRel}`); return 1;
}

// ---------------------------------------------------------------- plan + generate
// #2: evidence-only generator — assert what the capture proves, never invent behavior.
const GEN_SYS = `Convert the plan + a11y tree into a @playwright/test spec. NON-NEGOTIABLE:
- Locators: page.getByRole(role,{name}) from the a11y tree. Never @eN, never CSS-by-structure, never React fiber.
- Waits: page.waitForResponse(...) on the provided signals. NEVER waitForTimeout / sleep.
- Assertions: web-first (expect(locator).toBeVisible()/toHaveText()), ~one per meaningful step.
- page.on('pageerror') collector; assert NO NEW uncaught error beyond the captured baseline (errors.json).
- Stub the provided noise URLs via page.route(url, r => r.abort()).
- frameLocator(...) for any node the a11y tree marked inside an iframe.
- EVIDENCE ONLY: assert ONLY what the provided a11y tree / signals / snapshots prove. Do NOT invent URL query
  params (?search=, ?status=, ?sort=…), routes, navigations, option labels, sort/filter behavior, or anything
  not present in the capture. If it is not in the a11y data, do not assert it.
- Names must match the a11y 'name' EXACTLY; never guess accessible names for comboboxes/filters/controls.
Output ONLY TypeScript — no prose, no markdown fences.`;
const RENDER_ONLY_RULES = `
RENDER-ONLY MODE — this app's handlers do NOT respond to Playwright's trusted events, so:
- Emit NO interactions: no .click(), .fill(), .press(), .check(), .selectOption(), .type().
- Assert only the initial render: visible headings, text, links, columnheaders, row/cell content, counts.
- No post-interaction or URL-change assertions. Assert the page exactly as it loads.`;
const HEAL_SYS = `A Playwright test failed. Given the spec, the error, and the page's current a11y snapshot,
re-resolve the failing locator (role+name). Timing failures -> waitForResponse or a web-first assertion, never a sleep.
Output the full corrected spec only.`;

async function gen(session: string, url: string): Promise<number> {
  const dir = join(ROOT, "sessions", session);
  const sig = signals(session);
  const planSys = RENDER_ONLY
    ? "Write a Playwright TEST PLAN (markdown) for a RENDER-ONLY check: every step asserts initial visible content (headings, text, links, table rows/cells) with NO interactions and NO url-change expectations. Only assert what the a11y data proves. Output only markdown."
    : "Write a Playwright TEST PLAN in markdown. Steps are INTENT grounded in the a11y data (visible text / role+name / response status). Do NOT invent URL params, routes, or behaviors absent from the capture. Output only markdown.";
  const plan = await askModel(planSys,
    JSON.stringify({ url, a11y_first: readJSON(join(dir, "step01.snapshot.json"), {}), a11y_final: readJSON(join(dir, "step02.snapshot.json"), {}), signals: sig.waitFor, react: readJSON(join(dir, "react.tree.json"), {}) }),
  );
  writeFileSync(join(dir, "plan.md"), plan);
  const genSys = RENDER_ONLY ? GEN_SYS + RENDER_ONLY_RULES : GEN_SYS;
  const ts = await askModel(genSys, JSON.stringify({ plan, a11y: [readJSON(join(dir, "step01.snapshot.json"), {}), readJSON(join(dir, "step02.snapshot.json"), {})], ...sig, baselineErrors: readJSON(join(dir, "errors.json"), []), url }));
  const specRel = join("tests", `${session}.spec.ts`);
  writeFileSync(join(ROOT, specRel), ts);
  console.log(`generated ${specRel} — entering heal loop`);
  return heal(session, specRel);
}

// ---------------------------------------------------------------- utils + dispatch
function readJSON(p: string, d: any) { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return d; } }

(async () => {
  switch (cmd) {
    case "smoke": process.exit(smoke());
    case "capture":
      if (args.includes("--finish")) { captureFinish(opt("session")); break; }
      captureOpen(opt("session"), opt("url")); break;
    case "signals": console.log(JSON.stringify(signals(opt("session")), null, 2)); break;
    case "gate": process.exit(gate(join(ROOT, opt("spec"))));
    case "gen": process.exit(await gen(opt("session"), opt("url")));
    case "heal": process.exit(await heal(opt("session"), opt("spec")));
    default:
      console.log("usage: orchestrate.ts <smoke|capture|signals|gate|gen|heal> [--session s --url U --spec f --finish --full]");
      process.exit(2);
  }
})();
