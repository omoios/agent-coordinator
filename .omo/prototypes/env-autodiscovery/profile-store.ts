// Prototype profile store: one JSON file per (repoOwner, repoName, name), with the
// same field names as the D1 `environment_profile` table. To port into the control
// plane, replace these two functions with a Drizzle client against app-schema.ts —
// nothing else in the prototype changes.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { EnvironmentProfile } from "./types";

const STORE_DIR = join(import.meta.dirname, ".store");

function profilePath(repoOwner: string, repoName: string, name: string): string {
  return join(STORE_DIR, `${repoOwner}__${repoName}__${name}.json`);
}

export async function loadProfile(
  repoOwner: string,
  repoName: string,
  name: string,
): Promise<EnvironmentProfile> {
  try {
    const raw = await readFile(profilePath(repoOwner, repoName, name), "utf8");
    return JSON.parse(raw) as EnvironmentProfile;
  } catch {
    // No row yet → a fresh, unverified profile (matches the CRUD-created default).
    return {
      organizationId: "local-org",
      repoOwner,
      repoName,
      name,
      baseImage: null,
      packageManager: null,
      installCommands: [],
      setupCommands: [],
      buildCommands: [],
      testCommands: [],
      startCommands: [],
      validationStatus: "unverified",
      lastVerifiedCommit: null,
      lastVerifiedAt: null,
      issues: [],
    };
  }
}

export async function saveProfile(profile: EnvironmentProfile): Promise<void> {
  const path = profilePath(profile.repoOwner, profile.repoName, profile.name);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(profile, null, 2)}\n`);
}
