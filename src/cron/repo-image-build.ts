import type { Env } from "../env";
import { modalEndpointUrl } from "../lib/modal";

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

interface Snapshot {
  id: string;
  session_id: string;
  provider_image_id: string;
  created_at: number;
  last_used_at: number;
}

interface ActiveSession {
  session_id: string;
  snapshot_id: string | null;
  repo_image_id: string | null;
}

// ── Cron Handler ───────────────────────────────────────────────────────────────
export async function handleRepoImageCron(
  event: ScheduledEvent,
  env: Env,
): Promise<void> {
  const startTime = Date.now();
  console.log(`[repo-image-cron] Starting daily repo image build at ${new Date().toISOString()}`);

  try {
    // 1. Build repo images for active repositories
    await buildRepoImages(env);

    // 2. Clean up stale snapshots and images
    await cleanupStaleArtifacts(env);

    const duration = Date.now() - startTime;
    console.log(`[repo-image-cron] Completed in ${duration}ms`);
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error(`[repo-image-cron] Failed: ${errorMessage}`);
    throw error;
  }
}

// ── Repo Image Building ──────────────────────────────────────────────────────
async function buildRepoImages(env: Env): Promise<void> {
  console.log("[repo-image-cron] Building repo images for active repositories");

  // Get unique active repositories from sessions
  const repos = await getActiveRepositories(env);
  console.log(`[repo-image-cron] Found ${repos.length} active repositories`);

  for (const repo of repos) {
    try {
      // Check if we already have a recent repo image for this SHA
      const existingImage = await getLatestRepoImage(
        env,
        repo.repo_owner,
        repo.repo_name,
        repo.branch,
        repo.current_sha,
      );

      if (existingImage && existingImage.status === "ready") {
        console.log(
          `[repo-image-cron] Skipping build for ${repo.repo_owner}/${repo.repo_name}:${repo.branch} - ` +
          `already have ready image for SHA ${repo.current_sha.substring(0, 8)}`,
        );
        continue;
      }

      // Trigger repo image build
      console.log(
        `[repo-image-cron] Triggering build for ${repo.repo_owner}/${repo.repo_name}:${repo.branch} ` +
        `at SHA ${repo.current_sha.substring(0, 8)}`,
      );

      await triggerRepoImageBuild(env, repo);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(
        `[repo-image-cron] Failed to build image for ${repo.repo_owner}/${repo.repo_name}: ${errorMessage}`,
      );
      // Continue with next repo - don't fail entire cron
    }
  }
}

async function getActiveRepositories(
  env: Env,
): Promise<Array<{ repo_owner: string; repo_name: string; branch: string; current_sha: string }>> {
  const db = env.DB;

  // Get unique repositories from sessions that have been active in the last 24 hours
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

    console.log(
      `[repo-image-cron] Repo image built successfully: ${result.data.provider_image_id}`,
    );
  } else {
    // Mark as building - Modal will update when complete
    await db.prepare(`
      UPDATE repo_images
      SET status = 'building', updated_at = unixepoch('subsecond')
      WHERE id = ?
    `).bind(imageId).run();

    console.log(`[repo-image-cron] Repo image build started: ${imageId}`);
  }
}

// ── Retention Cleanup ────────────────────────────────────────────────────────
async function cleanupStaleArtifacts(env: Env): Promise<void> {
  console.log("[repo-image-cron] Starting retention cleanup");

  const cutoffTime = Date.now() - RETENTION_MS;
  const cutoffSeconds = Math.floor(cutoffTime / 1000);

  // Get list of active sessions to protect their artifacts
  const activeSessions = await getActiveSessions(env);
  const protectedSnapshotIds = new Set(
    activeSessions.map((s) => s.snapshot_id).filter(Boolean) as string[],
  );
  const protectedRepoImageIds = new Set(
    activeSessions.map((s) => s.repo_image_id).filter(Boolean) as string[],
  );

  console.log(
    `[repo-image-cron] Protecting ${protectedSnapshotIds.size} active snapshots ` +
    `and ${protectedRepoImageIds.size} active repo images`,
  );

  // Clean up old snapshots
  await cleanupOldSnapshots(env, cutoffSeconds, protectedSnapshotIds);

  // Clean up old repo images
  await cleanupOldRepoImages(env, cutoffSeconds, protectedRepoImageIds);
}

async function getActiveSessions(env: Env): Promise<ActiveSession[]> {
  const db = env.DB;

  // Get sessions with active sandboxes (not stopped/failed)
  const stmt = db.prepare(`
    SELECT s.id as session_id, sb.snapshot_id, sb.snapshot_image_id as repo_image_id
    FROM session s
    JOIN sandbox_state sb ON sb.id = 'default'
    WHERE s.status NOT IN ('stopped', 'failed', 'archived')
  `);

  const results = await stmt.all<ActiveSession>();
  return results.results || [];
}

async function cleanupOldSnapshots(
  env: Env,
  cutoffSeconds: number,
  protectedIds: Set<string>,
): Promise<void> {
  const db = env.DB;

  // Find old snapshots that are not protected
  const stmt = db.prepare(`
    SELECT id, provider_image_id
    FROM session_snapshots
    WHERE created_at < ?
  `);

  const results = await stmt.bind(cutoffSeconds).all<{ id: string; provider_image_id: string }>();
  const snapshots = results.results || [];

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
        await deleteModalImage(env, snapshot.provider_image_id);
      }

      // Delete from database
      await db.prepare("DELETE FROM session_snapshots WHERE id = ?").bind(snapshot.id).run();
      deletedCount++;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(`[repo-image-cron] Failed to delete snapshot ${snapshot.id}: ${errorMessage}`);
    }
  }

  console.log(
    `[repo-image-cron] Snapshot cleanup: ${deletedCount} deleted, ${protectedCount} protected`,
  );
}

async function cleanupOldRepoImages(
  env: Env,
  cutoffSeconds: number,
  protectedIds: Set<string>,
): Promise<void> {
  const db = env.DB;

  // Find old repo images that are not protected
  const stmt = db.prepare(`
    SELECT id, provider_image_id
    FROM repo_images
    WHERE created_at < ?
      AND status = 'ready'
  `);

  const results = await stmt.bind(cutoffSeconds).all<{ id: string; provider_image_id: string | null }>();
  const images = results.results || [];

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
        await deleteModalImage(env, image.provider_image_id);
      }

      // Delete from database
      await db.prepare("DELETE FROM repo_images WHERE id = ?").bind(image.id).run();
      deletedCount++;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(`[repo-image-cron] Failed to delete repo image ${image.id}: ${errorMessage}`);
    }
  }

  console.log(
    `[repo-image-cron] Repo image cleanup: ${deletedCount} deleted, ${protectedCount} protected`,
  );
}

async function deleteModalImage(env: Env, providerImageId: string): Promise<void> {
  const modalApiUrl = env.MODAL_API_URL;
  if (!modalApiUrl || !env.MODAL_API_SECRET) {
    console.warn("[repo-image-cron] Modal API not configured, skipping image deletion");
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

    console.log(`[repo-image-cron] Deleted Modal image: ${providerImageId}`);
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error(`[repo-image-cron] Failed to delete Modal image ${providerImageId}: ${errorMessage}`);
    // Don't throw - continue with cleanup
  }
}
