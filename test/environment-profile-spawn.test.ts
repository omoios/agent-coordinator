import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";

/**
 * Phase 5 — verified environment profile → spawn config.
 *
 * A session bound to a VERIFIED environment profile must spawn its sandbox with
 * the profile's base image + setup commands; an unverified/missing profile must
 * not. The control plane (src/do/session-do.ts:doSpawn) loads the profile from
 * Postgres (tenant-scoped) and threads two fields into the Modal create-sandbox
 * config: `environment_base_image` (string|null) and
 * `environment_setup_commands` (string[]).
 *
 * The Workers test pool has no Hyperdrive (Postgres) binding, so the real load
 * (loadVerifiedEnvironmentProfile) no-ops here — the actual PG read is verified
 * against acdev. The VERIFIED-ONLY GATE itself is the pure mapping
 * `buildEnvironmentSpawnFields(profile)`, exercised via the dev-gated
 * `__spawn_config_preview` action: it returns exactly the fields createConfig
 * spreads in, derived from a profile row, WITHOUT a PG connection.
 */

const NAMESPACE = "env-profile-spawn-test";

function getStub(): DurableObjectStub {
  return env.SESSION_DO.get(env.SESSION_DO.idFromName(NAMESPACE));
}

interface SpawnConfigFields {
  environment_base_image?: string | null;
  environment_setup_commands?: string[];
}

async function previewSpawnConfig(
  stub: DurableObjectStub,
  profile: unknown,
): Promise<SpawnConfigFields> {
  const res = await stub.fetch("http://do/?action=__spawn_config_preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(profile),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as SpawnConfigFields;
}

describe("Phase 5 — verified environment profile carried into createConfig", () => {
  it("carries base_image + setup_commands ONLY when the profile is verified", async () => {
    const stub = getStub();
    const fields = await previewSpawnConfig(stub, {
      validationStatus: "verified",
      baseImage: "ghcr.io/acme/ci:1.2.3",
      setupCommands: JSON.stringify(["npm ci", "make build"]),
    });

    // The verified profile's base image rides into the config...
    expect(fields.environment_base_image).toBe("ghcr.io/acme/ci:1.2.3");
    // ...and its setup commands (JSON text → string[]).
    expect(fields.environment_setup_commands).toEqual(["npm ci", "make build"]);
  });

  it("omits BOTH fields for an unverified profile (no consumption)", async () => {
    const stub = getStub();
    const fields = await previewSpawnConfig(stub, {
      validationStatus: "unverified",
      baseImage: "ghcr.io/acme/ci:1.2.3",
      setupCommands: JSON.stringify(["npm ci"]),
    });

    // The gate is verified-only: an unverified profile contributes nothing, so
    // the sandbox spawns on the default base with no injected setup commands.
    expect(fields.environment_base_image).toBeUndefined();
    expect(fields.environment_setup_commands).toBeUndefined();
  });

  it("omits BOTH fields when no profile is bound (null)", async () => {
    const stub = getStub();
    const fields = await previewSpawnConfig(stub, null);
    expect(fields).toEqual({});
  });

  it("verified profile with a null base image carries base_image:null and no setup commands", async () => {
    const stub = getStub();
    const fields = await previewSpawnConfig(stub, {
      validationStatus: "verified",
      baseImage: null,
      setupCommands: null,
    });

    // A verified profile that only customizes nothing still flags as "applied"
    // (base_image present as null); no setup commands means the key is omitted.
    expect("environment_base_image" in fields).toBe(true);
    expect(fields.environment_base_image).toBeNull();
    expect(fields.environment_setup_commands).toBeUndefined();
  });

  it("verified profile with malformed setup-commands JSON degrades to no commands (never throws)", async () => {
    const stub = getStub();
    const fields = await previewSpawnConfig(stub, {
      validationStatus: "verified",
      baseImage: "ghcr.io/acme/ci:1.2.3",
      setupCommands: "{not valid json",
    });

    expect(fields.environment_base_image).toBe("ghcr.io/acme/ci:1.2.3");
    expect(fields.environment_setup_commands).toBeUndefined();
  });

  it("filters non-string entries out of the setup-commands array", async () => {
    const stub = getStub();
    const fields = await previewSpawnConfig(stub, {
      validationStatus: "verified",
      baseImage: "ghcr.io/acme/ci:1.2.3",
      setupCommands: JSON.stringify(["npm ci", 42, null, "make build"]),
    });

    expect(fields.environment_setup_commands).toEqual(["npm ci", "make build"]);
  });
});
