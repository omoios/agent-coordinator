// Durable run record (T1) — extracted from session-do.ts (slice D3).
//
// The per-DO SQLite is authoritative-but-ephemeral: when the DO hibernates or is
// reclaimed the run's metadata + event log are gone. On every terminal transition
// the DO snapshots a run row + its events into Postgres so they survive and become
// queryable per tenant. Run == session (1:1) — see the ADR in src/db/pg/schema.ts.
//
// These functions read the DO's own SQLite (`ctx.sql`) + `ctx.getSession()`, so they
// take a per-call RunRecordContext the DO builds fresh (sandboxId / traceId are
// dynamic instance fields). The flush telemetry counters stay on the DO instance
// (the run-flush test observation seam) — see the delegate in session-do.ts.
import { eq } from "drizzle-orm";
import { type Env } from "../../env";
import { getPgDb } from "../../db/pg/pool";
import { withPgDb } from "../../db/pg/client";
import { agentRuns, agentRunEvents } from "../../db/pg/schema";
import { providerUsage } from "../../db/pg/app-schema";
import { pushOrgEvent } from "../../lib/push-org-event";
import { EventTypes } from "../../schemas/platform-event";
import { type Logger } from "../../lib/logger";
import type { SessionInfo } from "../session-do";

/**
 * Per-call dependency bundle. The DO builds this fresh on each delegate call so
 * `sandboxId` / `traceId` snapshot the current instance state; `sql`/`env`/`log`
 * are stable, and `getSession` stays lazy (reads the DO's SQLite on demand).
 */
export interface RunRecordContext {
  readonly sql: SqlStorage;
  readonly env: Env;
  readonly log: Logger;
  getSession(): SessionInfo | null;
  readonly sandboxId: string | null;
  readonly traceId: string | null;
}

/** The durable run snapshot built from DO SQLite — a run row + its event log. */
export interface RunRecordSnapshot {
  run: typeof agentRuns.$inferInsert;
  events: (typeof agentRunEvents.$inferInsert)[];
}

export function addSessionCost(sql: SqlStorage, event: Record<string, unknown>): void {
  const cost = event.cost as number | undefined;
  if (cost !== undefined && cost > 0) {
    sql.exec(
      "UPDATE sandbox_state SET total_cost = COALESCE(total_cost, 0) + ? WHERE id = 'default'",
      cost,
    );
  }
}

/** Non-blocking provider usage record. Persists cost data from step_finish. */
export function recordProviderUsage(
  ctx: RunRecordContext,
  event: Record<string, unknown>,
): void {
  const cost = event.cost as number | undefined;
  if (cost === undefined || cost <= 0) return;

  const session = ctx.getSession();
  if (!session) return;

  ctx.log.info("cost.provider_recorded", {
    organization_id: session.organization_id,
    session_id: session.id,
    sandbox_id: ctx.sandboxId,
    provider: (event.provider as string) ?? null,
    model: (event.model as string) ?? null,
    amount: cost,
    message_id: (event.messageId as string) ?? null,
  });

  try {
    const db = getPgDb(ctx.env.HYPERDRIVE?.connectionString ?? "");
    void db.insert(providerUsage).values({
      id: crypto.randomUUID(),
      organizationId: session.organization_id,
      sessionId: session.id,
      sandboxId: ctx.sandboxId,
      provider: (event.provider as string) ?? "unknown",
      model: (event.model as string) ?? "unknown",
      amount: cost,
      messageId: (event.messageId as string) ?? null,
    }).catch(() => {});
  } catch {
    // Non-blocking — never let cost persistence fail the prompt path
  }
}

/**
 * Build the durable run record from the DO's authoritative SQLite state.
 * Pure read — no Postgres, no mutation — so it is unit-testable and reused by
 * the flush. Returns null when there is no session row to snapshot.
 */
export function buildRunRecord(
  ctx: RunRecordContext,
  status: string,
): RunRecordSnapshot | null {
  const session = ctx.getSession();
  if (!session) return null;

  const meta = [
    ...ctx.sql.exec(
      "SELECT actor_user_id, api_key_id, created_at, base_branch FROM session WHERE id = ?",
      session.id,
    ),
  ][0];

  const costRow = [
    ...ctx.sql.exec("SELECT total_cost FROM sandbox_state WHERE id = 'default'"),
  ][0];
  const modelSpendUsd =
    costRow && costRow.total_cost != null ? Number(costRow.total_cost) : 0;

  // created_at is unixepoch('subsecond') — seconds with a fractional part.
  const createdAtSec =
    meta && meta.created_at != null ? Number(meta.created_at) : Date.now() / 1000;
  const nowMs = Date.now();
  const runtimeMs = Math.max(0, Math.round(nowMs - createdAtSec * 1000));

  const eventRows = [
    ...ctx.sql.exec(
      "SELECT type, data, created_at FROM events ORDER BY created_at ASC, rowid ASC",
    ),
  ];

  // Best-effort enrichment from the event stream: a PR url and a tests status
  // if the run produced them. Both are real fields off the wire — never
  // fabricated — and stay null when absent.
  let prUrl: string | null = null;
  let testsStatus: string | null = null;
  for (const row of eventRows) {
    const raw = typeof row.data === "string" ? row.data : null;
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const candidate = parsed.prUrl ?? parsed.pr_url;
      if (typeof candidate === "string" && candidate.length > 0) prUrl = candidate;
      if (parsed.type === "smoke_test" && typeof parsed.result === "string") {
        testsStatus = parsed.result;
      }
    } catch {
      /* non-JSON event payload — skip enrichment for this row */
    }
  }

  const tenantId = session.organization_id || "";
  const run: typeof agentRuns.$inferInsert = {
    runId: session.id,
    tenantId,
    repoOwner: session.repo_owner || null,
    repoName: session.repo_name || null,
    baseBranch: meta && meta.base_branch ? String(meta.base_branch) : session.base_branch,
    actorUserId: meta && meta.actor_user_id ? String(meta.actor_user_id) : null,
    apiKeyId: meta && meta.api_key_id ? String(meta.api_key_id) : null,
    status,
    prUrl,
    testsStatus,
    runtimeMs,
    modelSpendUsd,
    sandboxProvider: "modal",
    traceId: ctx.traceId,
    createdAt: new Date(Math.round(createdAtSec * 1000)),
    updatedAt: new Date(nowMs),
  };

  const events: (typeof agentRunEvents.$inferInsert)[] = eventRows.map((row, i) => ({
    runId: session.id,
    tenantId,
    type: String(row.type),
    data: typeof row.data === "string" ? row.data : null,
    seq: i,
    createdAt:
      row.created_at != null ? new Date(Math.round(Number(row.created_at) * 1000)) : new Date(nowMs),
  }));

  return { run, events };
}

/**
 * Snapshot the run + its events into Postgres. Best-effort and non-blocking:
 * any failure (no Hyperdrive binding, connection error, partial DO state) is
 * logged and swallowed so it can NEVER block or fail the live run. Idempotent
 * — re-flushing the same run upserts the row and replaces its events.
 *
 * The flush-attempt telemetry counters live on the DO instance and are bumped by
 * the DO delegate before this runs (the run-flush test observation seam).
 */
export async function flushRunToPostgres(
  ctx: RunRecordContext,
  status: string,
): Promise<void> {
  try {
    // Ops/test kill-switch: when set, skip the Postgres write entirely (the
    // run already happened — durability is best-effort). Set in the vitest
    // pool so the suite never opens real pg connections (per-flush connection
    // churn against the locally-emulated Hyperdrive exhausts ephemeral ports
    // and destabilizes the runtime); the real write is verified via acdev.
    if (ctx.env.RUN_FLUSH_DISABLED === "1") return;
    const connectionString = ctx.env.HYPERDRIVE?.connectionString;
    if (!connectionString) {
      // No Postgres configured (e.g. pre-PG deploy) — skip.
      return;
    }
    const record = buildRunRecord(ctx, status);
    if (!record) return;
    const { run, events } = record;

    await withPgDb(connectionString, async (db) => {
      await db.transaction(async (tx) => {
        await tx
          .insert(agentRuns)
          .values(run)
          .onConflictDoUpdate({
            target: agentRuns.runId,
            set: {
              tenantId: run.tenantId,
              repoOwner: run.repoOwner,
              repoName: run.repoName,
              baseBranch: run.baseBranch,
              actorUserId: run.actorUserId,
              apiKeyId: run.apiKeyId,
              status: run.status,
              prUrl: run.prUrl,
              testsStatus: run.testsStatus,
              runtimeMs: run.runtimeMs,
              modelSpendUsd: run.modelSpendUsd,
              sandboxProvider: run.sandboxProvider,
              traceId: run.traceId,
              updatedAt: run.updatedAt,
            },
          });
        // Replace the event log so re-flushes don't duplicate rows.
        await tx.delete(agentRunEvents).where(eq(agentRunEvents.runId, run.runId));
        if (events.length > 0) {
          await tx.insert(agentRunEvents).values(events);
        }
      });
    });

    ctx.log.info("run.flushed", {
      run_id: run.runId,
      status,
      events: events.length,
      model_spend_usd: run.modelSpendUsd,
    });
  } catch (err) {
    // Never propagate — the run already happened; durability is best-effort.
    ctx.log.error("run.flush.error", {
      status,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Push a `run.status_changed` platform event to the org's OrgEventsDO on a
 * terminal run transition. Best-effort: the run already happened, so this
 * never blocks or fails the execution path. No-ops when ORG_EVENTS is unbound.
 */
export async function pushRunStatusChanged(
  ctx: RunRecordContext,
  status: string,
  extra: Record<string, unknown> = {},
): Promise<void> {
  const session = ctx.getSession();
  const organizationId = session?.organization_id;
  if (!organizationId) return;
  await pushOrgEvent(ctx.env, {
    type: EventTypes.RunStatusChanged,
    orgId: organizationId,
    data: {
      sessionId: session?.id ?? null,
      runId: session?.id ?? null,
      status,
      ...extra,
    },
    timestamp: new Date().toISOString(),
  });
}
