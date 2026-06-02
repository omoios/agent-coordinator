/**
 * Repository entitlement: does an organization have a GitHub App installation
 * that covers the given repo? This is the source of truth for "which repos may
 * this org run agents against" (see docs/design/security-designs/github-entitlement.md).
 *
 * An org is entitled to `owner/name` when it has a non-suspended installation
 * whose grant covers that repo:
 *   - repository_selection = 'all'  AND account_login === owner, OR
 *   - an installation_repository row matches (installation_id, owner, name).
 *
 * Used at session creation (Worker, authoritative gate) and re-checked at spawn
 * (DO, defense in depth). The returned installationId is threaded into the DO so
 * the token is minted via the org's own installation, never an arbitrary repo.
 */
import { and, eq, isNull } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { Schema } from "../db/schema";
import { githubInstallation, installationRepository } from "../db/app-schema";

export type EntitlementResult = {
  allowed: boolean;
  /** The installation_id to mint the token from, present only when allowed. */
  installationId?: number;
};

export async function isRepoEntitled(
  db: DrizzleD1Database<Schema>,
  organizationId: string,
  repoOwner: string,
  repoName: string,
): Promise<EntitlementResult> {
  // All active (non-suspended) installations bound to this org.
  const installations = await db
    .select({
      installationId: githubInstallation.installationId,
      accountLogin: githubInstallation.accountLogin,
      repositorySelection: githubInstallation.repositorySelection,
    })
    .from(githubInstallation)
    .where(
      and(
        eq(githubInstallation.organizationId, organizationId),
        isNull(githubInstallation.suspendedAt),
      ),
    );

  if (installations.length === 0) return { allowed: false };

  // 'all'-repo installations cover any repo under their account.
  for (const inst of installations) {
    if (inst.repositorySelection === "all" && inst.accountLogin === repoOwner) {
      return { allowed: true, installationId: inst.installationId };
    }
  }

  // Otherwise the repo must be explicitly materialized for one of the org's
  // installations.
  for (const inst of installations) {
    const row = await db
      .select({ id: installationRepository.id })
      .from(installationRepository)
      .where(
        and(
          eq(installationRepository.installationId, inst.installationId),
          eq(installationRepository.repoOwner, repoOwner),
          eq(installationRepository.repoName, repoName),
        ),
      )
      .limit(1);
    if (row.length > 0) {
      return { allowed: true, installationId: inst.installationId };
    }
  }

  return { allowed: false };
}
