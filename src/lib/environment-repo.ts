import { and, asc, eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { environmentProfile, environmentProfileVersion } from "../db/app-schema";
import type { AppContext } from "./resolve-context";
import type { Schema } from "../db/schema";
import { team } from "../db/auth-schema";

/** Thrown by create() when (org, repo, name) already exists. Route maps to 409. */
export class EnvironmentConflictError extends Error {
  constructor(message = "environment profile name already exists for this repo") {
    super(message);
    this.name = "EnvironmentConflictError";
  }
}

/** Thrown when input references a resource outside the tenant (cross-org team). Route maps to 400. */
export class EnvironmentValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnvironmentValidationError";
  }
}

/**
 * Environment profiles — reusable, repo-bound execution environments. Every
 * operation is tenant-scoped by `ctx.organizationId`; cross-org reads/writes
 * resolve to null/false (fail closed). Command lists and `requiredSecrets` are
 * stored as JSON text and surfaced as parsed arrays.
 */

export interface EnvironmentProfileInput {
  repoOwner: string;
  repoName: string;
  name: string;
  teamId?: string | null;
  baseImage?: string | null;
  packageManager?: string | null;
  installCommands?: string[] | null;
  setupCommands?: string[] | null;
  testCommands?: string[] | null;
  lintCommands?: string[] | null;
  buildCommands?: string[] | null;
  startCommands?: string[] | null;
  servicesJson?: string | null;
  requiredSecrets?: string[] | null;
  generatedFilesJson?: string | null;
  networkPolicyJson?: string | null;
}

export interface EnvironmentProfilePatch {
  name?: string;
  teamId?: string | null;
  baseImage?: string | null;
  packageManager?: string | null;
  installCommands?: string[] | null;
  setupCommands?: string[] | null;
  testCommands?: string[] | null;
  lintCommands?: string[] | null;
  buildCommands?: string[] | null;
  startCommands?: string[] | null;
  servicesJson?: string | null;
  requiredSecrets?: string[] | null;
  generatedFilesJson?: string | null;
  networkPolicyJson?: string | null;
  validationStatus?: string;
  lastVerifiedCommit?: string | null;
  lastVerifiedAt?: Date | null;
}

export interface EnvironmentProfileRow {
  id: string;
  organizationId: string;
  teamId: string | null;
  repoOwner: string;
  repoName: string;
  name: string;
  baseImage: string | null;
  packageManager: string | null;
  installCommands: string[] | null;
  setupCommands: string[] | null;
  testCommands: string[] | null;
  lintCommands: string[] | null;
  buildCommands: string[] | null;
  startCommands: string[] | null;
  servicesJson: string | null;
  requiredSecrets: string[] | null;
  generatedFilesJson: string | null;
  networkPolicyJson: string | null;
  validationStatus: string;
  lastVerifiedCommit: string | null;
  lastVerifiedAt: Date | null;
  createdByUserId: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface EnvironmentRepo {
  list(
    ctx: AppContext,
    options?: { repoOwner?: string; repoName?: string },
  ): Promise<EnvironmentProfileRow[]>;
  get(ctx: AppContext, id: string): Promise<EnvironmentProfileRow | null>;
  create(ctx: AppContext, input: EnvironmentProfileInput): Promise<EnvironmentProfileRow>;
  update(
    ctx: AppContext,
    id: string,
    patch: EnvironmentProfilePatch,
  ): Promise<EnvironmentProfileRow | null>;
  remove(ctx: AppContext, id: string): Promise<boolean>;
}

type DbRow = typeof environmentProfile.$inferSelect;

function serializeArr(a: string[] | null | undefined): string | null {
  return a == null ? null : JSON.stringify(a);
}

function parseArr(s: string | null): string[] | null {
  if (s == null) return null;
  try {
    const v: unknown = JSON.parse(s);
    return Array.isArray(v) ? v.map(String) : null;
  } catch {
    return null;
  }
}

function toRow(r: DbRow): EnvironmentProfileRow {
  return {
    id: r.id,
    organizationId: r.organizationId,
    teamId: r.teamId,
    repoOwner: r.repoOwner,
    repoName: r.repoName,
    name: r.name,
    baseImage: r.baseImage,
    packageManager: r.packageManager,
    installCommands: parseArr(r.installCommands),
    setupCommands: parseArr(r.setupCommands),
    testCommands: parseArr(r.testCommands),
    lintCommands: parseArr(r.lintCommands),
    buildCommands: parseArr(r.buildCommands),
    startCommands: parseArr(r.startCommands),
    servicesJson: r.servicesJson,
    requiredSecrets: parseArr(r.requiredSecretsJson),
    generatedFilesJson: r.generatedFilesJson,
    networkPolicyJson: r.networkPolicyJson,
    validationStatus: r.validationStatus,
    lastVerifiedCommit: r.lastVerifiedCommit,
    lastVerifiedAt: r.lastVerifiedAt,
    createdByUserId: r.createdByUserId,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

export function createEnvironmentRepo(db: DrizzleD1Database<Schema>): EnvironmentRepo {
  async function getById(ctx: AppContext, id: string): Promise<DbRow | undefined> {
    return db.query.environmentProfile.findFirst({
      where: and(
        eq(environmentProfile.organizationId, ctx.organizationId),
        eq(environmentProfile.id, id),
      ),
    });
  }

  async function appendVersion(
    ctx: AppContext,
    profileId: string,
    snapshot: EnvironmentProfileRow,
  ): Promise<void> {
    const existing = await db.query.environmentProfileVersion.findMany({
      where: eq(environmentProfileVersion.profileId, profileId),
    });
    const next = existing.reduce((m, v) => Math.max(m, v.version), 0) + 1;
    await db.insert(environmentProfileVersion).values({
      id: crypto.randomUUID(),
      organizationId: ctx.organizationId,
      profileId,
      version: next,
      snapshotJson: JSON.stringify(snapshot),
      createdByUserId: ctx.userId,
    });
  }

  async function assertTeamInOrg(ctx: AppContext, teamId: string): Promise<void> {
    const t = await db.query.team.findFirst({
      where: and(eq(team.id, teamId), eq(team.organizationId, ctx.organizationId)),
    });
    if (!t) {
      throw new EnvironmentValidationError("teamId does not belong to this organization");
    }
  }

  return {
    async list(ctx, options) {
      const conditions = [eq(environmentProfile.organizationId, ctx.organizationId)];
      if (options?.repoOwner && options?.repoName) {
        conditions.push(eq(environmentProfile.repoOwner, options.repoOwner));
        conditions.push(eq(environmentProfile.repoName, options.repoName));
      }
      const rows = await db.query.environmentProfile.findMany({
        where: and(...conditions),
        orderBy: asc(environmentProfile.name),
      });
      return rows.map(toRow);
    },

    async get(ctx, id) {
      const row = await getById(ctx, id);
      return row ? toRow(row) : null;
    },

    async create(ctx, input) {
      const dupe = await db.query.environmentProfile.findFirst({
        where: and(
          eq(environmentProfile.organizationId, ctx.organizationId),
          eq(environmentProfile.repoOwner, input.repoOwner),
          eq(environmentProfile.repoName, input.repoName),
          eq(environmentProfile.name, input.name),
        ),
      });
      if (dupe) throw new EnvironmentConflictError();
      if (input.teamId) await assertTeamInOrg(ctx, input.teamId);
      const id = crypto.randomUUID();
      await db.insert(environmentProfile).values({
        id,
        organizationId: ctx.organizationId,
        teamId: input.teamId ?? null,
        repoOwner: input.repoOwner,
        repoName: input.repoName,
        name: input.name,
        baseImage: input.baseImage ?? null,
        packageManager: input.packageManager ?? null,
        installCommands: serializeArr(input.installCommands),
        setupCommands: serializeArr(input.setupCommands),
        testCommands: serializeArr(input.testCommands),
        lintCommands: serializeArr(input.lintCommands),
        buildCommands: serializeArr(input.buildCommands),
        startCommands: serializeArr(input.startCommands),
        servicesJson: input.servicesJson ?? null,
        requiredSecretsJson: serializeArr(input.requiredSecrets),
        generatedFilesJson: input.generatedFilesJson ?? null,
        networkPolicyJson: input.networkPolicyJson ?? null,
        createdByUserId: ctx.userId,
      });
      const created = await getById(ctx, id);
      if (!created) throw new Error("environment profile vanished after insert");
      const row = toRow(created);
      await appendVersion(ctx, id, row);
      return row;
    },

    async update(ctx, id, patch) {
      const existing = await getById(ctx, id);
      if (!existing) return null;
      if (patch.teamId) await assertTeamInOrg(ctx, patch.teamId);

      const values: Partial<DbRow> = { updatedAt: new Date() };
      if (patch.name !== undefined) values.name = patch.name;
      if (patch.teamId !== undefined) values.teamId = patch.teamId;
      if (patch.baseImage !== undefined) values.baseImage = patch.baseImage;
      if (patch.packageManager !== undefined) values.packageManager = patch.packageManager;
      if (patch.installCommands !== undefined)
        values.installCommands = serializeArr(patch.installCommands);
      if (patch.setupCommands !== undefined)
        values.setupCommands = serializeArr(patch.setupCommands);
      if (patch.testCommands !== undefined)
        values.testCommands = serializeArr(patch.testCommands);
      if (patch.lintCommands !== undefined)
        values.lintCommands = serializeArr(patch.lintCommands);
      if (patch.buildCommands !== undefined)
        values.buildCommands = serializeArr(patch.buildCommands);
      if (patch.startCommands !== undefined)
        values.startCommands = serializeArr(patch.startCommands);
      if (patch.servicesJson !== undefined) values.servicesJson = patch.servicesJson;
      if (patch.requiredSecrets !== undefined)
        values.requiredSecretsJson = serializeArr(patch.requiredSecrets);
      if (patch.generatedFilesJson !== undefined)
        values.generatedFilesJson = patch.generatedFilesJson;
      if (patch.networkPolicyJson !== undefined)
        values.networkPolicyJson = patch.networkPolicyJson;
      if (patch.validationStatus !== undefined)
        values.validationStatus = patch.validationStatus;
      if (patch.lastVerifiedCommit !== undefined)
        values.lastVerifiedCommit = patch.lastVerifiedCommit;
      if (patch.lastVerifiedAt !== undefined) values.lastVerifiedAt = patch.lastVerifiedAt;

      await db
        .update(environmentProfile)
        .set(values)
        .where(
          and(
            eq(environmentProfile.organizationId, ctx.organizationId),
            eq(environmentProfile.id, id),
          ),
        );

      const updated = await getById(ctx, id);
      if (!updated) return null;
      const row = toRow(updated);
      await appendVersion(ctx, id, row);
      return row;
    },

    async remove(ctx, id) {
      const existing = await getById(ctx, id);
      if (!existing) return false;
      await db
        .delete(environmentProfile)
        .where(
          and(
            eq(environmentProfile.organizationId, ctx.organizationId),
            eq(environmentProfile.id, id),
          ),
        );
      return true;
    },
  };
}
