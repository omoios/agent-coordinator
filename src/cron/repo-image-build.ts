import type { Env } from "../env";
import { modalEndpointUrl } from "../lib/modal";
import { createLogger, type Logger } from "../lib/logger";
import { correlationHeaderRecord } from "../lib/correlation";

// ── Helpers ──────────────────────────────────────────────────────────────────

async function generateModalToken(env: Env): Promise<string> {
  const secret = env.MODAL_API_SECRET;
  if (!secret) throw new Error("MODAL_API_SECRET not configured");
  const timestamp = String(Date.now());
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" },
    false, ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(timestamp));
  const hex = Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `Bearer ${timestamp}.${hex}`;
}

/**
 * Run a read query whose table/columns may not exist in the current D1 schema.
 * The repo-image data layer (session repo columns, `repo_images`,
 * `session_snapshots`) is carried over from upstream and not yet provisioned in
 * this control plane's D1, so a "no such table/column" error must degrade to
 * "nothing to do" rather than crashing the whole scheduled run.
 */
async function safeRead<T>(
  label: string,
  log: Logger,
  read: () => Promise<T[]>,
): Promise<T[]> {
  try {
    return await read();
  } catch (error) {
    log.warn("cron.read.skip", { query: label, error });
    return [];
  }
}

// ── Constants ────────────────────────────────────────────────────────────────
const RETENTION_DAYS = 7;
const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;

// ── Types ────────────────────────────────────────────────────────────────────
interface RepoImage {
  id: string;
  repo_owner: string;
  repo_name: string;
  branch: string;
  base_sha: string;
  provider_image_id: string | null;
  status: "pending" | "building" | "ready" | "failed";
  created_at: number;
  updated_at: number;
}

interface ActiveSession {
  session_id: string;
  snapshot_id: string | null;
  repo_image_id: string | null;
}

// ── Cron Handler ───────────────────────────────────────────────────────────────
export async function handleRepoImageCron(
  event: ScheduledController,
  env: Env,
): Promise<void> {
  const startTime = Date.now();
  // One trace_id ties together every log line from this cron run, and is
  // propagated to Modal so the build can be followed across the stack.
  const traceId = crypto.randomUUID();
  const log = createLogger("repo-image-cron").child({ trace_id: traceId });

  // Kill-switch. The repo-image data layer (repo_images / session_snapshots /
  // the session repo columns) exists in NEITHER D1 nor Postgres yet, so every
  // read here would no-op (its error swallowed by safeRead) and nothing would be
  // built or cleaned. Keep the scheduled handler wired but gated OFF until that
  // data layer is provisioned and consumed; flip REPO_IMAGE_CRON_ENABLED="1"
  // (env.ts / wrangler.jsonc) to enable. Until then the daily run is a
  // deliberate, visible no-op rather than a silent one.
  if (env.REPO_IMAGE_CRON_ENABLED !== "1") {
    log.info("cron.disabled", { cron: event.cron });
    return;
  }

  log.info("cron.start", { cron: event.cron });

  try {
    await buildRepoImages(env, log, traceId);
    await cleanupStaleArtifacts(env, log);
    log.info("cron.complete", { duration_ms: Date.now() - startTime });
  } catch (error) {
    log.error("cron.error", { error, duration_ms: Date.now() - startTime });
    throw error;
  }
}

/** x-trace-id (+ x-request-id) headers for Modal calls made by the cron run. */
function cronModalHeaders(traceId: string): Record<string, string> {
  return correlationHeaderRecord({ trace_id: traceId, request_id: traceId.slice(0, 8) });
}

// ── Repo Image Building ──────────────────────────────────────────────────────
async function buildRepoImages(env: Env, log: Logger, traceId: string): Promise<void> {
  const repos = await getActiveRepositories(env, log);
  log.info("repo_image.scan", { active_repos: repos.length });

  for (const repo of repos) {
    const repoLog = log.child({
      repo_owner: repo.repo_owner,
      repo_name: repo.repo_name,
      branch: repo.branch,
    });
    try {
      const existingImage = await getLatestRepoImage(
        env,
        repo.repo_owner,
        repo.repo_name,
        repo.branch,
        repo.current_sha,
      );

      if (existingImage && existingImage.status === "ready") {
        repoLog.info("repo_image.build.skip", { base_sha: repo.current_sha.substring(0, 8) });
        continue;
      }

      repoLog.info("repo_image.build.trigger", { base_sha: repo.current_sha.substring(0, 8) });
      await triggerRepoImageBuild(env, repo, repoLog, traceId);
    } catch (error) {
      // Continue with next repo — don't fail the entire cron.
      repoLog.error("repo_image.build.error", { error });
    }
  }
}

async function getActiveRepositories(
  env: Env,
  log: Logger,
): Promise<Array<{ repo_owner: string; repo_name: string; branch: string; current_sha: string }>> {
  const db = env.DB;

  // Get unique repositories from sessions that have been active in the last 24 hours
  return safeRead("active_repositories", log, async () => {
    const stmt = db.prepare(`
      SELECT DISTINCT repo_owner, repo_name, base_branch as branch, current_sha
      FROM session
      WHERE repo_owner IS NOT NULL
        AND repo_name IS NOT NULL
        AND updated_at > (unixepoch('subsecond') - 86400)
      ORDER BY repo_owner, repo_name, base_branch
    `);

    const results = await stmt.all<{
      repo_owner: string;
      repo_name: string;
      branch: string;
      current_sha: string;
    }>();

    return results.results || [];
  });
}

async function getLatestRepoImage(
  env: Env,
  repoOwner: string,
  repoName: string,
  branch: string,
  baseSha: string,
): Promise<RepoImage | null> {
  const db = env.DB;

  const stmt = db.prepare(`
    SELECT * FROM repo_images
    WHERE repo_owner = ?
      AND repo_name = ?
      AND branch = ?
      AND base_sha = ?
    ORDER BY created_at DESC
    LIMIT 1
  `);

  const result = await stmt.bind(repoOwner, repoName, branch, baseSha).first<RepoImage>();
  return result || null;
}

async function triggerRepoImageBuild(
  env: Env,
  repo: { repo_owner: string; repo_name: string; branch: string; current_sha: string },
  log: Logger,
  traceId: string,
): Promise<void> {
  const modalApiUrl = env.MODAL_API_URL;
  if (!modalApiUrl) {
    throw new Error("Modal API not configured");
  }

  const authToken = await generateModalToken(env);

  // Record pending image in database
  const db = env.DB;
  const imageId = crypto.randomUUID();

  await db.prepare(`
    INSERT INTO repo_images (
      id, repo_owner, repo_name, branch, base_sha, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, unixepoch('subsecond'), unixepoch('subsecond'))
  `).bind(
    imageId,
    repo.repo_owner,
    repo.repo_name,
    repo.branch,
    repo.current_sha,
    "pending",
  ).run();

  // Call Modal API to build repo image
  const response = await fetch(modalEndpointUrl(modalApiUrl, "api_build_repo_image"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: authToken,
      ...cronModalHeaders(traceId),
    },
    body: JSON.stringify({
      repo_owner: repo.repo_owner,
      repo_name: repo.repo_name,
      branch: repo.branch,
      base_sha: repo.current_sha,
      image_build_id: imageId,
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    // Update status to failed
    await db.prepare(`
      UPDATE repo_images
      SET status = 'failed', updated_at = unixepoch('subsecond')
      WHERE id = ?
    `).bind(imageId).run();

    throw new Error(`Modal API error: ${response.status} ${errorText}`);
  }

  const result = await response.json<{ data?: { provider_image_id?: string } }>();

  // Update with provider image ID if available
  if (result.data?.provider_image_id) {
    await db.prepare(`
      UPDATE repo_images
      SET provider_image_id = ?, status = 'ready', updated_at = unixepoch('subsecond')
      WHERE id = ?
    `).bind(result.data.provider_image_id, imageId).run();

    log.info("repo_image.build.ok", { image_id: imageId, provider_image_id: result.data.provider_image_id });
  } else {
    // Mark as building - Modal will update when complete
    await db.prepare(`
      UPDATE repo_images
      SET status = 'building', updated_at = unixepoch('subsecond')
      WHERE id = ?
    `).bind(imageId).run();

    log.info("repo_image.build.started", { image_id: imageId });
  }
}

// ── Retention Cleanup ────────────────────────────────────────────────────────
async function cleanupStaleArtifacts(env: Env, log: Logger): Promise<void> {
  const cutoffTime = Date.now() - RETENTION_MS;
  const cutoffSeconds = Math.floor(cutoffTime / 1000);

  // Get list of active sessions to protect their artifacts
  const activeSessions = await getActiveSessions(env, log);
  const protectedSnapshotIds = new Set(
    activeSessions.map((s) => s.snapshot_id).filter(Boolean) as string[],
  );
  const protectedRepoImageIds = new Set(
    activeSessions.map((s) => s.repo_image_id).filter(Boolean) as string[],
  );

  log.info("cleanup.start", {
    protected_snapshots: protectedSnapshotIds.size,
    protected_repo_images: protectedRepoImageIds.size,
  });

  await cleanupOldSnapshots(env, cutoffSeconds, protectedSnapshotIds, log);
  await cleanupOldRepoImages(env, cutoffSeconds, protectedRepoImageIds, log);
}

async function getActiveSessions(env: Env, log: Logger): Promise<ActiveSession[]> {
  const db = env.DB;

  // Get sessions with active sandboxes (not stopped/failed)
  return safeRead("active_sessions", log, async () => {
    const stmt = db.prepare(`
      SELECT s.id as session_id, sb.snapshot_id, sb.snapshot_image_id as repo_image_id
      FROM session s
      JOIN sandbox_state sb ON sb.id = 'default'
      WHERE s.status NOT IN ('stopped', 'failed', 'archived')
    `);

    const results = await stmt.all<ActiveSession>();
    return results.results || [];
  });
}

async function cleanupOldSnapshots(
  env: Env,
  cutoffSeconds: number,
  protectedIds: Set<string>,
  log: Logger,
): Promise<void> {
  const db = env.DB;

  // Find old snapshots that are not protected
  const snapshots = await safeRead("old_snapshots", log, async () => {
    const stmt = db.prepare(`
      SELECT id, provider_image_id
      FROM session_snapshots
      WHERE created_at < ?
    `);

    const results = await stmt.bind(cutoffSeconds).all<{ id: string; provider_image_id: string }>();
    return results.results || [];
  });

  let deletedCount = 0;
  let protectedCount = 0;

  for (const snapshot of snapshots) {
    if (protectedIds.has(snapshot.id) || protectedIds.has(snapshot.provider_image_id)) {
      protectedCount++;
      continue;
    }

    try {
      // Delete from Modal if provider image exists
      if (snapshot.provider_image_id) {
        await deleteModalImage(env, snapshot.provider_image_id, log);
      }

      // Delete from database
      await db.prepare("DELETE FROM session_snapshots WHERE id = ?").bind(snapshot.id).run();
      deletedCount++;
    } catch (error) {
      log.error("cleanup.snapshot.error", { snapshot_id: snapshot.id, error });
    }
  }

  log.info("cleanup.snapshots", { deleted: deletedCount, protected: protectedCount });
}

async function cleanupOldRepoImages(
  env: Env,
  cutoffSeconds: number,
  protectedIds: Set<string>,
  log: Logger,
): Promise<void> {
  const db = env.DB;

  // Find old repo images that are not protected
  const images = await safeRead("old_repo_images", log, async () => {
    const stmt = db.prepare(`
      SELECT id, provider_image_id
      FROM repo_images
      WHERE created_at < ?
        AND status = 'ready'
    `);

    const results = await stmt.bind(cutoffSeconds).all<{ id: string; provider_image_id: string | null }>();
    return results.results || [];
  });

  let deletedCount = 0;
  let protectedCount = 0;

  for (const image of images) {
    if (protectedIds.has(image.id) || (image.provider_image_id && protectedIds.has(image.provider_image_id))) {
      protectedCount++;
      continue;
    }

    try {
      // Delete from Modal if provider image exists
      if (image.provider_image_id) {
        await deleteModalImage(env, image.provider_image_id, log);
      }

      // Delete from database
      await db.prepare("DELETE FROM repo_images WHERE id = ?").bind(image.id).run();
      deletedCount++;
    } catch (error) {
      log.error("cleanup.repo_image.error", { image_id: image.id, error });
    }
  }

  log.info("cleanup.repo_images", { deleted: deletedCount, protected: protectedCount });
}

async function deleteModalImage(env: Env, providerImageId: string, log: Logger): Promise<void> {
  const modalApiUrl = env.MODAL_API_URL;
  if (!modalApiUrl || !env.MODAL_API_SECRET) {
    log.warn("image.delete.skip", { reason: "modal_not_configured", provider_image_id: providerImageId });
    return;
  }

  const authToken = await generateModalToken(env);

  try {
    const response = await fetch(modalEndpointUrl(modalApiUrl, "api_delete_image"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: authToken,
      },
      body: JSON.stringify({ provider_image_id: providerImageId }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Modal API error: ${response.status} ${errorText}`);
    }

    log.info("image.delete.ok", { provider_image_id: providerImageId });
  } catch (error) {
    // Don't throw — continue with cleanup.
    log.error("image.delete.error", { provider_image_id: providerImageId, error });
  }
}
