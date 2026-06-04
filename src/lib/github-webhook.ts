/**
 * Inbound GitHub App webhook: HMAC verification + installation/repository sync.
 *
 * This is GitHub → us (authenticated by GITHUB_WEBHOOK_SECRET over the raw body),
 * NOT the outbound run-webhook delivery the design pack describes. It keeps the
 * entitlement tables fresh after the Setup-URL redirect creates the org binding.
 *
 * The org binding is established ONLY by the cookie-authenticated Setup route.
 * The webhook never creates a github_installation row from nothing (the sender is
 * a GitHub user, not one of our orgs) — it only mutates rows that already exist,
 * so an "unclaimed" installation is a no-op until its admin completes Setup.
 */
import { and, eq, sql } from "drizzle-orm";
import type { PgDatabase } from "../db/pg/pool";
import { githubInstallation, installationRepository } from "../db/pg/app-schema";

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length === 0 || hex.length % 2 !== 0) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    const byte = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) return null;
    out[i] = byte;
  }
  return out;
}

/**
 * Verify `X-Hub-Signature-256: sha256=<hex>` = HMAC-SHA256(secret, rawBody).
 * Uses crypto.subtle.verify (constant-time) — never a hex string compare.
 */
export async function verifyGithubSignature(
  secret: string,
  rawBody: ArrayBuffer,
  signatureHeader: string | null | undefined,
): Promise<boolean> {
  if (!secret) return false;
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) return false;
  const expected = hexToBytes(signatureHeader.slice("sha256=".length));
  if (!expected) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  // `expected` (Uint8Array) and `rawBody` (ArrayBuffer) are both valid BufferSources.
  return crypto.subtle.verify("HMAC", key, expected, rawBody);
}

// ── Event payload shapes (only the fields we read) ──────────────────────────
interface InstallationPayload {
  action?: string;
  installation?: { id?: number };
  repositories?: Array<{ id?: number; name?: string; full_name?: string }>;
  repositories_added?: Array<{ id?: number; name?: string; full_name?: string }>;
  repositories_removed?: Array<{ id?: number; name?: string; full_name?: string }>;
}

function splitFullName(repo: { name?: string; full_name?: string }): { owner: string; name: string } | null {
  if (repo.full_name && repo.full_name.includes("/")) {
    const [owner, name] = repo.full_name.split("/");
    if (owner && name) return { owner, name };
  }
  return null;
}

async function materializeRepos(
  db: PgDatabase,
  installationId: number,
  repos: Array<{ id?: number; name?: string; full_name?: string }>,
): Promise<void> {
  // Batch INSERT: the per-row existence SELECT is replaced by a DB-level
  // ON CONFLICT DO NOTHING, which is safe because of the unique index on
  // (installationId, repoOwner, repoName) — duplicates are silently skipped.
  // N SELECT + N INSERT → a single INSERT.
  const values = repos
    .map((r) => {
      const parsed = splitFullName(r);
      if (!parsed) return null;
      return {
        id: crypto.randomUUID(),
        installationId,
        repoOwner: parsed.owner,
        repoName: parsed.name,
        githubRepoId: r.id ?? null,
      };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  if (values.length === 0) return;

  await db.insert(installationRepository).values(values).onConflictDoNothing();
}

async function removeRepos(
  db: PgDatabase,
  installationId: number,
  repos: Array<{ name?: string; full_name?: string }>,
): Promise<void> {
  // Batch DELETE: collect every (owner, name) pair and match them in one
  // statement via a row-value IN comparison. The installation_id guard is
  // preserved so a removal can never touch another installation's rows.
  // N DELETE → a single DELETE. Drizzle's `sql` tag parameterizes the values
  // ($1, $2, …) in the pg driver, so the payload-supplied owner/name strings
  // are bound, not interpolated.
  const pairs = repos
    .map((r) => {
      const parsed = splitFullName(r);
      if (!parsed) return null;
      return { owner: parsed.owner, name: parsed.name };
    })
    .filter((p): p is NonNullable<typeof p> => p !== null);

  if (pairs.length === 0) return;

  const tuples = sql.join(
    pairs.map((p) => sql`(${p.owner}, ${p.name})`),
    sql`, `,
  );

  await db
    .delete(installationRepository)
    .where(
      and(
        eq(installationRepository.installationId, installationId),
        sql`(${installationRepository.repoOwner}, ${installationRepository.repoName}) IN (${tuples})`,
      ),
    );
}

export type WebhookOutcome =
  | "ignored"
  | "unclaimed"
  | "repos_synced"
  | "repos_removed"
  | "installation_deleted"
  | "suspended"
  | "unsuspended";

/**
 * Apply an installation / installation_repositories webhook to the entitlement
 * tables. Returns a small outcome tag for logging/tests. Never throws on
 * unknown events (returns "ignored"). Idempotent.
 */
export async function handleGithubWebhookEvent(
  db: PgDatabase,
  eventType: string | null | undefined,
  payload: InstallationPayload,
): Promise<WebhookOutcome> {
  const installationId = payload.installation?.id;
  if (installationId == null) return "ignored";

  // Only mutate installations we already have an org binding for (Setup created it).
  const bound = await db
    .select({ id: githubInstallation.id })
    .from(githubInstallation)
    .where(eq(githubInstallation.installationId, installationId))
    .limit(1);

  if (eventType === "installation") {
    if (payload.action === "deleted") {
      // Explicitly remove the bound repos first. The Postgres schema declares the
      // FK as ON DELETE CASCADE, but the deployed migration did not emit the
      // constraint, so the cascade does not fire at the DB level — delete the
      // installation_repository rows here to guarantee no orphaned bindings.
      await db
        .delete(installationRepository)
        .where(eq(installationRepository.installationId, installationId));
      await db.delete(githubInstallation).where(eq(githubInstallation.installationId, installationId));
      return "installation_deleted";
    }
    if (bound.length === 0) return "unclaimed";
    if (payload.action === "suspend") {
      await db
        .update(githubInstallation)
        .set({ suspendedAt: new Date() })
        .where(eq(githubInstallation.installationId, installationId));
      return "suspended";
    }
    if (payload.action === "unsuspend") {
      await db
        .update(githubInstallation)
        .set({ suspendedAt: null })
        .where(eq(githubInstallation.installationId, installationId));
      return "unsuspended";
    }
    if (payload.action === "created" && payload.repositories) {
      await materializeRepos(db, installationId, payload.repositories);
      return "repos_synced";
    }
    return "ignored";
  }

  if (eventType === "installation_repositories") {
    if (bound.length === 0) return "unclaimed";
    if (payload.repositories_added?.length) {
      await materializeRepos(db, installationId, payload.repositories_added);
    }
    if (payload.repositories_removed?.length) {
      await removeRepos(db, installationId, payload.repositories_removed);
      return "repos_removed";
    }
    return "repos_synced";
  }

  return "ignored";
}