/**
 * Org-scoped view of the GitHub App installations bound to an organization and
 * the repositories they grant. This reads the control-plane's own source of
 * truth (`github_installation` + `installation_repository`, materialized at
 * install time and kept fresh by the webhook) — it never touches a user's OAuth
 * token and never calls the live GitHub API.
 *
 * The account/repos UI uses this to render the org's connected GitHub state
 * (installations + entitled repos) even before — or without — a per-user OAuth
 * link. The OAuth-token path (`github-user.ts`) remains the way a user lists or
 * creates repos under their own account.
 */
import { and, eq, isNull } from "drizzle-orm";
import { githubInstallation, installationRepository } from "../db/pg/app-schema";
import type { PgDatabase } from "../db/pg/pool";

export interface InstallationRepo {
  owner: string;
  name: string;
  fullName: string;
  githubRepoId: number | null;
  defaultBranch?: string;
}

export interface OrgInstallation {
  installationId: number;
  accountLogin: string;
  accountType: string;
  repositorySelection: string;
  suspended: boolean;
  repos: InstallationRepo[];
}

/**
 * List the non-suspended GitHub App installations bound to `organizationId`,
 * each with its materialized repositories. Scoped strictly to the org — one
 * tenant can never see another's installations.
 */
export async function listOrgInstallations(
  db: PgDatabase,
  organizationId: string,
): Promise<OrgInstallation[]> {
  const installations = await db
    .select({
      installationId: githubInstallation.installationId,
      accountLogin: githubInstallation.accountLogin,
      accountType: githubInstallation.accountType,
      repositorySelection: githubInstallation.repositorySelection,
      suspendedAt: githubInstallation.suspendedAt,
    })
    .from(githubInstallation)
    .where(
      and(
        eq(githubInstallation.organizationId, organizationId),
        isNull(githubInstallation.suspendedAt),
      ),
    );

  if (installations.length === 0) return [];

  const result: OrgInstallation[] = [];
  for (const inst of installations) {
    const repos = await db
      .select({
        repoOwner: installationRepository.repoOwner,
        repoName: installationRepository.repoName,
        githubRepoId: installationRepository.githubRepoId,
      })
      .from(installationRepository)
      .where(eq(installationRepository.installationId, inst.installationId));

    result.push({
      installationId: inst.installationId,
      accountLogin: inst.accountLogin,
      accountType: inst.accountType,
      repositorySelection: inst.repositorySelection,
      suspended: inst.suspendedAt != null,
      repos: repos.map((r) => ({
        owner: r.repoOwner,
        name: r.repoName,
        fullName: `${r.repoOwner}/${r.repoName}`,
        githubRepoId: r.githubRepoId,
      })),
    });
  }
  return result;
}
