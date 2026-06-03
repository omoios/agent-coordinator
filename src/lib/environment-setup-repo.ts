import { and, asc, desc, eq } from "drizzle-orm";
import {
  environmentIssue,
  environmentSetupEvent,
  environmentSetupRun,
} from "../db/pg/schema";
import type { AppContext } from "./resolve-context";
import type { PgDatabase, PgExecutor } from "../db/pg/client";
import type { EnvironmentRepo, EnvironmentProfilePatch } from "./environment-repo";
import { scoreReport, type ProfileFacts, type ValidationReport } from "./environment-confidence";

/**
 * Environment setup runs — the durable record of a clean-sandbox validation
 * attempt, plus its normalized event log. Postgres-authoritative, tenant-scoped
 * by `ctx.organizationId` (the `tenant_id` column). Finalizing a run scores it,
 * records issues, and stamps the profile's verification status (reusing the
 * profile repo so a version snapshot is written) — all in ONE transaction so a
 * partial failure can never leave a run terminal-but-incomplete.
 */

export type SetupRunStatus =
  | "queued"
  | "running"
  | "passed"
  | "failed"
  | "timed_out"
  | "error"
  | "cancelled";

const TERMINAL: ReadonlySet<SetupRunStatus> = new Set([
  "passed",
  "failed",
  "timed_out",
  "error",
  "cancelled",
]);

export interface EnvironmentSetupRunRow {
  id: string;
  organizationId: string;
  profileId: string;
  repoOwner: string;
  repoName: string;
  commitSha: string | null;
  status: SetupRunStatus;
  confidenceScore: number | null;
  sandboxId: string | null;
  trigger: string;
  error: string | null;
  createdByUserId: string;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface EnvironmentSetupEventRow {
  id: number;
  setupRunId: string;
  sequence: number;
  eventType: string;
  payload: unknown;
  createdAt: Date;
}

export interface CreateSetupRunInput {
  profileId: string;
  repoOwner: string;
  repoName: string;
  commitSha?: string | null;
  trigger?: string;
  sandboxId?: string | null;
}

export interface SetupRunEventInput {
  eventType: string;
  payload?: unknown;
}

export interface EnvironmentSetupRepo {
  createRun(ctx: AppContext, input: CreateSetupRunInput): Promise<EnvironmentSetupRunRow>;
  getRun(ctx: AppContext, runId: string): Promise<EnvironmentSetupRunRow | null>;
  listRuns(ctx: AppContext, profileId: string): Promise<EnvironmentSetupRunRow[]>;
  appendEvents(
    ctx: AppContext,
    runId: string,
    events: SetupRunEventInput[],
  ): Promise<number>;
  getEvents(ctx: AppContext, runId: string): Promise<EnvironmentSetupEventRow[]>;
  setSandbox(ctx: AppContext, runId: string, sandboxId: string): Promise<void>;
  completeRun(
    ctx: AppContext,
    runId: string,
    report: ValidationReport,
    providerImageId?: string,
  ): Promise<EnvironmentSetupRunRow | null>;
  failRun(
    ctx: AppContext,
    runId: string,
    status: "error" | "timed_out" | "cancelled",
    error?: string,
  ): Promise<EnvironmentSetupRunRow | null>;
}

type RunDbRow = typeof environmentSetupRun.$inferSelect;
type EventDbRow = typeof environmentSetupEvent.$inferSelect;

function toRunRow(r: RunDbRow): EnvironmentSetupRunRow {
  return {
    id: r.id,
    organizationId: r.tenantId,
    profileId: r.profileId,
    repoOwner: r.repoOwner,
    repoName: r.repoName,
    commitSha: r.commitSha,
    status: r.status as SetupRunStatus,
    confidenceScore: r.confidenceScore,
    sandboxId: r.sandboxId,
    trigger: r.trigger,
    error: r.error,
    createdByUserId: r.createdByUserId,
    startedAt: r.startedAt,
    completedAt: r.completedAt,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

function toEventRow(r: EventDbRow): EnvironmentSetupEventRow {
  let payload: unknown = null;
  if (r.payloadJson != null) {
    try {
      payload = JSON.parse(r.payloadJson);
    } catch {
      payload = r.payloadJson;
    }
  }
  return {
    id: r.id,
    setupRunId: r.setupRunId,
    sequence: r.sequence,
    eventType: r.eventType,
    payload,
    createdAt: r.createdAt,
  };
}

export function createEnvironmentSetupRepo(
  db: PgDatabase,
  environmentRepo: EnvironmentRepo,
): EnvironmentSetupRepo {
  async function getRunById(
    ctx: AppContext,
    runId: string,
    exec: PgExecutor = db,
  ): Promise<RunDbRow | undefined> {
    return exec.query.environmentSetupRun.findFirst({
      where: and(
        eq(environmentSetupRun.tenantId, ctx.organizationId),
        eq(environmentSetupRun.id, runId),
      ),
    });
  }

  /**
   * Append events on the given executor. The max-sequence read is tenant-scoped
   * (can't observe another tenant's run); callers that haven't already proven
   * the run belongs to the tenant must go through the public `appendEvents`,
   * which gates first. The (setup_run_id, sequence) unique index is the final
   * backstop against a duplicate write.
   */
  async function insertEvents(
    exec: PgExecutor,
    ctx: AppContext,
    runId: string,
    events: SetupRunEventInput[],
  ): Promise<number> {
    const existing = await exec.query.environmentSetupEvent.findMany({
      where: and(
        eq(environmentSetupEvent.setupRunId, runId),
        eq(environmentSetupEvent.tenantId, ctx.organizationId),
      ),
    });
    let seq = existing.reduce((m, e) => Math.max(m, e.sequence), 0);
    if (events.length === 0) return seq;
    const rows = events.map((ev) => {
      seq += 1;
      return {
        tenantId: ctx.organizationId,
        setupRunId: runId,
        sequence: seq,
        eventType: ev.eventType,
        payloadJson: ev.payload === undefined ? null : JSON.stringify(ev.payload),
      };
    });
    await exec.insert(environmentSetupEvent).values(rows);
    return seq;
  }

  /** Issues to record for a finished report (failed commands + missing deps). */
  function deriveIssues(report: ValidationReport): { kind: string; detail: string; severity: string }[] {
    const failedCmds = report.commands.filter((c) => c.exitCode !== 0);
    return [
      ...failedCmds.map((c) => ({
        kind: "command_failed",
        detail: `${c.phase}: ${c.command} (exit ${c.exitCode})`,
        severity: "blocking",
      })),
      ...report.secretsMissing.map((k) => ({
        kind: "missing_secret",
        detail: k,
        severity: "warning",
      })),
      ...(report.servicesMocked
        ? [{ kind: "service_mocked", detail: "a required service was mocked", severity: "warning" }]
        : []),
      ...report.generatedFilesUsed.map((f) => ({
        kind: "generated_file",
        detail: f,
        severity: "warning",
      })),
    ];
  }

  return {
    async createRun(ctx, input) {
      const id = crypto.randomUUID();
      await db.insert(environmentSetupRun).values({
        id,
        tenantId: ctx.organizationId,
        profileId: input.profileId,
        repoOwner: input.repoOwner,
        repoName: input.repoName,
        commitSha: input.commitSha ?? null,
        status: "running",
        sandboxId: input.sandboxId ?? null,
        trigger: input.trigger ?? "manual",
        createdByUserId: ctx.userId,
        startedAt: new Date(),
      });
      const created = await getRunById(ctx, id);
      if (!created) throw new Error("setup run vanished after insert");
      await insertEvents(db, ctx, id, [
        {
          eventType: "environment.setup.started",
          payload: {
            profileId: input.profileId,
            repo: `${input.repoOwner}/${input.repoName}`,
            commitSha: input.commitSha ?? null,
            trigger: input.trigger ?? "manual",
          },
        },
      ]);
      return toRunRow(created);
    },

    async getRun(ctx, runId) {
      const row = await getRunById(ctx, runId);
      return row ? toRunRow(row) : null;
    },

    async listRuns(ctx, profileId) {
      const rows = await db.query.environmentSetupRun.findMany({
        where: and(
          eq(environmentSetupRun.tenantId, ctx.organizationId),
          eq(environmentSetupRun.profileId, profileId),
        ),
        orderBy: desc(environmentSetupRun.createdAt),
      });
      return rows.map(toRunRow);
    },

    // Public event append — tenant-gated. Internal callers (createRun /
    // completeRun / failRun) use insertEvents directly after their own guard.
    async appendEvents(ctx, runId, events) {
      const run = await getRunById(ctx, runId);
      if (!run) throw new Error("setup run not found in this tenant");
      return insertEvents(db, ctx, runId, events);
    },

    async getEvents(ctx, runId) {
      const run = await getRunById(ctx, runId);
      if (!run) return [];
      const rows = await db.query.environmentSetupEvent.findMany({
        where: eq(environmentSetupEvent.setupRunId, runId),
        orderBy: asc(environmentSetupEvent.sequence),
      });
      return rows.map(toEventRow);
    },

    async setSandbox(ctx, runId, sandboxId) {
      await db
        .update(environmentSetupRun)
        .set({ sandboxId, updatedAt: new Date() })
        .where(
          and(
            eq(environmentSetupRun.tenantId, ctx.organizationId),
            eq(environmentSetupRun.id, runId),
          ),
        );
    },

    async completeRun(ctx, runId, report, providerImageId?: string) {
      // Cheap early no-op outside the transaction.
      const pre = await getRunById(ctx, runId);
      if (!pre) return null;
      if (TERMINAL.has(pre.status as SetupRunStatus)) return toRunRow(pre);

      // Profile facts (read-only) for scoring.
      const profile = await environmentRepo.get(ctx, pre.profileId);
      const facts: ProfileFacts = {
        hasBuildCommand: (profile?.buildCommands?.length ?? 0) > 0,
        hasTestCommand: (profile?.testCommands?.length ?? 0) > 0,
        requiredSecretCount: profile?.requiredSecrets?.length ?? 0,
      };
      const failedCmds = report.commands.filter((c) => c.exitCode !== 0);
      // A report where NOTHING ran is not a vacuous pass — treat as failed.
      const status: SetupRunStatus =
        report.commands.length > 0 && failedCmds.length === 0 ? "passed" : "failed";
      const confidence = scoreReport(report, facts);
      const issues = deriveIssues(report);

      // One transaction: lock the run, re-check terminal (serializes concurrent
      // callbacks), then write status + events + issues + profile stamp atomically.
      return db.transaction(async (tx) => {
        const locked = await tx
          .select()
          .from(environmentSetupRun)
          .where(
            and(
              eq(environmentSetupRun.tenantId, ctx.organizationId),
              eq(environmentSetupRun.id, runId),
            ),
          )
          .for("update")
          .limit(1);
        const run = locked[0];
        if (!run) return null;
        if (TERMINAL.has(run.status as SetupRunStatus)) return toRunRow(run);

        await tx
          .update(environmentSetupRun)
          .set({
            status,
            confidenceScore: confidence.score,
            completedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(environmentSetupRun.tenantId, ctx.organizationId),
              eq(environmentSetupRun.id, runId),
            ),
          );

        await insertEvents(tx, ctx, runId, [
          {
            eventType:
              status === "passed"
                ? "environment.validation.passed"
                : "environment.validation.failed",
            payload: {
              confidenceScore: confidence.score,
              band: confidence.band,
              recommendation: confidence.recommendation,
              failedCommands: failedCmds.map((c) => ({
                phase: c.phase,
                command: c.command,
                exitCode: c.exitCode,
              })),
              secretsMissing: report.secretsMissing,
            },
          },
        ]);

        for (const issue of issues) {
          await tx.insert(environmentIssue).values({
            id: crypto.randomUUID(),
            tenantId: ctx.organizationId,
            profileId: run.profileId,
            setupRunId: runId,
            kind: issue.kind,
            detail: issue.detail,
            severity: issue.severity,
          });
        }

        const patch: EnvironmentProfilePatch = {
          validationStatus: status === "passed" ? "verified" : "failed",
        };
        if (status === "passed") {
          patch.lastVerifiedCommit = run.commitSha ?? null;
          patch.lastVerifiedAt = new Date();
        }
        if (providerImageId) {
          patch.providerImageId = providerImageId;
        }
        await environmentRepo.update(ctx, run.profileId, patch, tx);

        const updated = await getRunById(ctx, runId, tx);
        return updated ? toRunRow(updated) : null;
      });
    },

    async failRun(ctx, runId, status, error) {
      return db.transaction(async (tx) => {
        const locked = await tx
          .select()
          .from(environmentSetupRun)
          .where(
            and(
              eq(environmentSetupRun.tenantId, ctx.organizationId),
              eq(environmentSetupRun.id, runId),
            ),
          )
          .for("update")
          .limit(1);
        const run = locked[0];
        if (!run) return null;
        if (TERMINAL.has(run.status as SetupRunStatus)) return toRunRow(run);

        await tx
          .update(environmentSetupRun)
          .set({
            status,
            error: error ?? null,
            completedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(environmentSetupRun.tenantId, ctx.organizationId),
              eq(environmentSetupRun.id, runId),
            ),
          );
        await insertEvents(tx, ctx, runId, [
          { eventType: "environment.setup.failed", payload: { status, error: error ?? null } },
        ]);
        // Infra failures (error/timed_out/cancelled) are not a validation verdict,
        // so the profile's validation_status is left untouched.
        const updated = await getRunById(ctx, runId, tx);
        return updated ? toRunRow(updated) : null;
      });
    },
  };
}
