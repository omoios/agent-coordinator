import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeAll } from "vitest";
import { and, desc, eq, sql } from "drizzle-orm";
import { withPgDb } from "../../src/db/pg/client";
import { environmentProfileVersion } from "../../src/db/pg/schema";
import { createEnvironmentRepo } from "../../src/lib/environment-repo";
import { createEnvironmentSetupRepo } from "../../src/lib/environment-setup-repo";
import { generateModalToken } from "../../src/lib/modal-auth";
import type { ValidationReport } from "../../src/lib/environment-confidence";
import { evaluateGoal, formatReport, type Predicate } from "./goal-state";

/**
 * Goal-State acceptance for the ENV-PROFILE COMPOSITE-IMAGE end goal:
 *
 *   "A repo is agent-runnable from a pre-built image — detect -> profile ->
 *    validate (builds a composite image) -> a session bound to the profile
 *    spawns from that image and the run completes."
 *
 * This drives the REAL control-plane pipeline (detect route -> create route ->
 * validate -> the Modal HMAC callback carrying provider_image_id -> the spawn
 * config seam) and asserts the goal as predicates over real Postgres + DO state.
 *
 * Layer split (honest, not a false label):
 *   G1-G3 + G4-logic : DETERMINISTIC — proven here against real code + test PG.
 *   G4-payload/G5/G6 : LIVE — only a real Modal run can observe them; reported
 *                       PENDING_LIVE and asserted by scripts/goal-state-live.ts.
 */

const SFX = "goalimg-" + crypto.randomUUID().slice(0, 8);
const MODAL_SECRET = "test-modal-secret"; // matches vitest.config.ts binding
const conn = (env as unknown as { HYPERDRIVE?: { connectionString: string } }).HYPERDRIVE?.connectionString;
let pgUp = false;

const GOAL = "A repo is agent-runnable from a pre-built composite image (detect -> validate -> spawn-from-image -> run completes)";

const NODE_FILES = {
  "package.json": JSON.stringify({ scripts: { test: "vitest run", build: "tsc" } }),
  "package-lock.json": "{}",
};

interface EnvImageState {
  /** the provider_image_id the (faithfully-simulated) Modal callback returned */
  imageId: string;
  profile: {
    packageManager: string | null;
    installCommands: string[] | null;
    testCommands: string[] | null;
    validationStatus: string;
    lastVerifiedCommit: string | null;
  };
  /** latest environment_profile_version.providerImageId read straight from PG */
  versionProviderImageId: string | null;
  /** buildEnvironmentSpawnFields output for a VERIFIED profile (real DO seam) */
  spawnVerified: { environment_repo_image_id?: string | null };
  /** ...and for an UNVERIFIED profile (the verified-only gate) */
  spawnUnverified: { environment_repo_image_id?: string | null };
  /** live-only state — filled by scripts/goal-state-live.ts, absent here */
  live: {
    spawnPayloadRepoImageId?: string | null;
    runStatus?: string;
    warmReadyMs?: number;
    coldBaselineMs?: number;
  };
}

const PREDICATES: Predicate<EnvImageState>[] = [
  {
    id: "G1",
    describe: "profile carries detected setup (package manager + install/test commands)",
    layer: "deterministic",
    check: (s) => {
      const install = s.profile.installCommands?.length ?? 0;
      const test = s.profile.testCommands?.length ?? 0;
      return {
        ok: s.profile.packageManager !== null && (install > 0 || test > 0),
        observed: { packageManager: s.profile.packageManager, installCommands: s.profile.installCommands, testCommands: s.profile.testCommands },
        expected: "packageManager set AND install or test commands non-empty",
      };
    },
  },
  {
    id: "G2",
    describe: "validation passed -> profile is verified with a verified commit",
    layer: "deterministic",
    check: (s) => ({
      ok: s.profile.validationStatus === "verified" && !!s.profile.lastVerifiedCommit,
      observed: { validationStatus: s.profile.validationStatus, lastVerifiedCommit: s.profile.lastVerifiedCommit },
      expected: { validationStatus: "verified", lastVerifiedCommit: "set" },
    }),
  },
  {
    id: "G3",
    describe: "composite image recorded — latest version row carries the provider_image_id",
    layer: "deterministic",
    check: (s) => ({
      ok: typeof s.versionProviderImageId === "string" && s.versionProviderImageId.length > 0 && s.versionProviderImageId === s.imageId,
      observed: s.versionProviderImageId,
      expected: s.imageId,
    }),
  },
  {
    id: "G4-logic",
    describe: "a verified profile maps providerImageId -> spawn image field; an unverified one does NOT (the gate)",
    layer: "deterministic",
    check: (s) => ({
      ok:
        s.spawnVerified.environment_repo_image_id === s.imageId &&
        (s.spawnUnverified.environment_repo_image_id === undefined || s.spawnUnverified.environment_repo_image_id === null),
      observed: { verified: s.spawnVerified.environment_repo_image_id, unverified: s.spawnUnverified.environment_repo_image_id ?? null },
      expected: { verified: s.imageId, unverified: null },
    }),
  },
  {
    id: "G4-payload",
    describe: "the real api_create_sandbox body carried repo_image_id == providerImageId",
    layer: "live",
    check: (s) => ({
      ok: s.live.spawnPayloadRepoImageId === s.imageId,
      observed: s.live.spawnPayloadRepoImageId ?? null,
      expected: s.imageId,
    }),
  },
  {
    id: "G5",
    describe: "the profile-bound session reached execution_complete (agent_runs terminal)",
    layer: "live",
    check: (s) => ({ ok: s.live.runStatus === "completed", observed: s.live.runStatus ?? null, expected: "completed" }),
  },
  {
    id: "G6",
    describe: "warm spawn (from the image) is faster than a cold clone+install baseline",
    layer: "live",
    check: (s) => ({
      ok: typeof s.live.warmReadyMs === "number" && typeof s.live.coldBaselineMs === "number" && s.live.warmReadyMs < s.live.coldBaselineMs,
      observed: { warmReadyMs: s.live.warmReadyMs ?? null, coldBaselineMs: s.live.coldBaselineMs ?? null },
      expected: "warmReadyMs < coldBaselineMs",
    }),
  },
];

// ── Real-pipeline driver (the FakeModalCollector) ────────────────────────────

async function signup(email: string): Promise<string> {
  const res = await SELF.fetch("http://localhost/api/auth/sign-up/email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "testpass123", name: "Goal Tester" }),
  });
  expect(res.status).toBe(200);
  let cookie = res.headers.get("Set-Cookie");
  if (!cookie && "getSetCookie" in res.headers) {
    const cookies = (res.headers as unknown as { getSetCookie(): string[] }).getSetCookie();
    cookie = cookies.find((x) => x.includes("better-auth")) || cookies[0];
  }
  if (!cookie) throw new Error("no signup cookie");
  return cookie;
}

function withCookie(method: string, path: string, cookie: string, body?: object): Promise<Response> {
  const headers: Record<string, string> = { Cookie: cookie };
  if (body) headers["Content-Type"] = "application/json";
  return SELF.fetch(`http://localhost${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
}

const passingReport = (): ValidationReport => ({
  commands: [
    { phase: "install", command: "npm install", exitCode: 0, durationMs: 10, outputTail: "" },
    { phase: "test", command: "npm test", exitCode: 0, durationMs: 10, outputTail: "" },
  ],
  servicesStarted: true,
  servicesMocked: false,
  secretsPresent: [],
  secretsMissing: [],
  generatedFilesUsed: [],
  testsSkipped: false,
  smokePassed: false,
  partiallyPassed: false,
});

async function postCallback(orgId: string, runId: string, opts: { report?: ValidationReport; providerImageId?: string; failure?: { status: "error" | "timed_out" | "cancelled"; error?: string } }): Promise<Response> {
  const token = await generateModalToken(MODAL_SECRET);
  const body: Record<string, unknown> = { run_id: runId, tenant_id: orgId };
  if (opts.failure) body.failure = opts.failure;
  else body.report = opts.report ?? passingReport();
  if (opts.providerImageId) body.provider_image_id = opts.providerImageId;
  return SELF.fetch("http://localhost/internal/environment-validation-callback", {
    method: "POST",
    headers: { Authorization: token, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function spawnFields(profile: object): Promise<{ environment_repo_image_id?: string | null }> {
  const stub = env.SESSION_DO.get(env.SESSION_DO.idFromName(`goalimg-preview-${crypto.randomUUID().slice(0, 6)}`));
  const res = await stub.fetch("http://do/?action=__spawn_config_preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(profile),
  });
  return (await res.json()) as { environment_repo_image_id?: string | null };
}

async function readVersionImageId(orgId: string, profileId: string): Promise<string | null> {
  const rows = await withPgDb(conn!, (db) =>
    db
      .select({ providerImageId: environmentProfileVersion.providerImageId })
      .from(environmentProfileVersion)
      .where(and(eq(environmentProfileVersion.profileId, profileId), eq(environmentProfileVersion.tenantId, orgId)))
      .orderBy(desc(environmentProfileVersion.version))
      .limit(1),
  );
  return rows[0]?.providerImageId ?? null;
}

interface CollectOpts {
  /** omit the provider_image_id in the callback (G3 falsifiability) */
  dropImage?: boolean;
  /** send a failure callback instead of a passing report (G2 falsifiability) */
  failValidation?: boolean;
  /** create a profile with no detected commands (G1 falsifiability) */
  emptyProfile?: boolean;
}

/** Drive the real pipeline end-to-end and collect the deterministic state snapshot. */
async function collect(opts: CollectOpts = {}): Promise<EnvImageState> {
  const cookie = await signup(`${SFX}-${crypto.randomUUID().slice(0, 6)}@example.com`);
  const me = (await (await withCookie("GET", "/api/me", cookie)).json()) as { userId: string; organizationId: string };
  const orgId = me.organizationId;
  const repoName = `goalimg-${crypto.randomUUID().slice(0, 6)}`;
  const imageId = `im-goalstate-${crypto.randomUUID().slice(0, 8)}`;

  // 1. Detect (the Detective) -> suggestion, unless we want an empty profile.
  let profileBody: Record<string, unknown> = { repoOwner: "acme", repoName, name: "default", baseImage: "node:20-bookworm-slim" };
  if (!opts.emptyProfile) {
    const detect = (await (
      await withCookie("POST", "/api/environments/detect", cookie, { repoOwner: "acme", repoName, files: NODE_FILES })
    ).json()) as { suggestion: { packageManager: string | null; installCommands: string[]; testCommands: string[]; buildCommands: string[]; setupCommands: string[] } };
    profileBody = {
      ...profileBody,
      packageManager: detect.suggestion.packageManager,
      installCommands: detect.suggestion.installCommands,
      testCommands: detect.suggestion.testCommands,
      buildCommands: detect.suggestion.buildCommands,
      setupCommands: detect.suggestion.setupCommands,
    };
  }

  // 2. Create the profile.
  const created = (await (await withCookie("POST", "/api/environments", cookie, profileBody)).json()) as { id: string };
  const profileId = created.id;

  // 3. Seed a validation run in `running` state via the REAL repo, then play
  //    Modal's role by POSTing the HMAC callback. We seed directly rather than
  //    via POST /validate because that route dispatches to Modal (unreachable
  //    127.0.0.1:9 in tests) and fails the run on dispatch error — which is the
  //    correct prod behavior for a FAILED dispatch, but not how we simulate a
  //    SUCCESSFUL Modal validation. The run lifecycle (createRun -> completeRun
  //    -> appendVersion persisting providerImageId) is the real finalize path.
  const ctx = { userId: me.userId, organizationId: orgId };
  const run = await withPgDb(conn!, (pg) =>
    createEnvironmentSetupRepo(pg, createEnvironmentRepo(pg)).createRun(ctx, {
      profileId,
      repoOwner: "acme",
      repoName,
      commitSha: "sha-goalstate",
      trigger: "manual",
    }),
  );
  const runId = run.id;
  if (opts.failValidation) {
    await postCallback(orgId, runId, { failure: { status: "error", error: "forced failure (G2 falsifiability)" } });
  } else {
    await postCallback(orgId, runId, { report: passingReport(), providerImageId: opts.dropImage ? undefined : imageId });
  }

  // 4. Read back the resulting state.
  const profile = (await (await withCookie("GET", `/api/environments/${profileId}`, cookie)).json()) as {
    packageManager: string | null;
    installCommands: string[] | null;
    testCommands: string[] | null;
    validationStatus: string;
    lastVerifiedCommit: string | null;
  };
  const versionProviderImageId = await readVersionImageId(orgId, profileId);

  // 5. Drive the REAL spawn-config mapping for verified + unverified profiles.
  const spawnVerified = await spawnFields({ validationStatus: "verified", baseImage: "node:20-bookworm-slim", setupCommands: null, providerImageId: versionProviderImageId });
  const spawnUnverified = await spawnFields({ validationStatus: "unverified", baseImage: "node:20-bookworm-slim", setupCommands: null, providerImageId: versionProviderImageId ?? imageId });

  return { imageId, profile, versionProviderImageId, spawnVerified, spawnUnverified, live: {} };
}

beforeAll(async () => {
  if (!conn) return;
  try {
    await withPgDb(conn, (db) => db.execute(sql`select 1`));
    pgUp = true;
  } catch {
    pgUp = false;
  }
});

describe("Goal-State: env-profile composite image", () => {
  it("reaches the goal — G1-G4(logic) PASS against real state; G4-payload/G5/G6 pending live", async (t) => {
    if (!pgUp) return t.skip();
    const state = await collect();
    const report = evaluateGoal(GOAL, PREDICATES, state, { runLive: false });
    // Print the evidence (observed values) so a pass is backed by data, not prose.
    console.log("\n" + formatReport(report) + "\n");
    expect(report.deterministicPassed, "every deterministic predicate must PASS").toBe(true);
    expect(report.livePending, "the 3 live predicates stay explicitly unproven here").toBe(3);
    // Spot-check the crux: the verified profile injects the exact recorded image.
    expect(state.versionProviderImageId).toBe(state.imageId);
    expect(state.spawnVerified.environment_repo_image_id).toBe(state.imageId);
  });
});

describe("Goal-State: falsifiability — each predicate bites under its failure state", () => {
  it("G3 FAILS when the validation callback omits provider_image_id (no image recorded)", async (t) => {
    if (!pgUp) return t.skip();
    const state = await collect({ dropImage: true });
    const report = evaluateGoal(GOAL, PREDICATES, state, { runLive: false });
    const g3 = report.outcomes.find((o) => o.id === "G3")!;
    expect(g3.status, "G3 must catch a missing composite image").toBe("FAIL");
    expect(state.versionProviderImageId).toBeNull();
  });

  it("G2 FAILS when validation reports a failure (profile not verified)", async (t) => {
    if (!pgUp) return t.skip();
    const state = await collect({ failValidation: true });
    const report = evaluateGoal(GOAL, PREDICATES, state, { runLive: false });
    expect(report.outcomes.find((o) => o.id === "G2")!.status).toBe("FAIL");
    expect(state.profile.validationStatus).not.toBe("verified");
  });

  it("G1 FAILS when the profile carries no detected setup", async (t) => {
    if (!pgUp) return t.skip();
    const state = await collect({ emptyProfile: true });
    const report = evaluateGoal(GOAL, PREDICATES, state, { runLive: false });
    expect(report.outcomes.find((o) => o.id === "G1")!.status).toBe("FAIL");
  });

  it("G4-logic FAILS when the spawn image field does not match the recorded image (discrimination)", async (t) => {
    if (!pgUp) return t.skip();
    const state = await collect();
    // Corrupt only the observed spawn field — proves the predicate is not expect(true).
    const broken: EnvImageState = { ...state, spawnVerified: { environment_repo_image_id: "im-WRONG" } };
    const report = evaluateGoal(GOAL, PREDICATES, broken, { runLive: false });
    expect(report.outcomes.find((o) => o.id === "G4-logic")!.status).toBe("FAIL");
  });

  it("the live predicates are reported PENDING_LIVE, never silently PASS", async (t) => {
    if (!pgUp) return t.skip();
    const state = await collect();
    const report = evaluateGoal(GOAL, PREDICATES, state, { runLive: false });
    for (const id of ["G4-payload", "G5", "G6"]) {
      expect(report.outcomes.find((o) => o.id === id)!.status).toBe("PENDING_LIVE");
    }
  });
});
