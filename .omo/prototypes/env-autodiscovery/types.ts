// Shared contract for the env-autodiscovery prototype.
//
// These field names mirror `environment_profile` / `environment_issue` in
// src/db/app-schema.ts on purpose — the prototype writes a local JSON store
// with the same shape so the Detective/Builder/Verifier logic ports into the
// control plane by swapping the store, not rewriting the types.

export type ProposedCommands = {
  baseImage: string; // a docker image that can run the repo, e.g. "node:20-bookworm"
  packageManager: string; // "npm" | "pnpm" | "bun" | "pip" | "uv" | ...
  installCommands: string[];
  setupCommands: string[];
  buildCommands: string[];
  testCommands: string[];
  startCommands: string[];
};

// Mirrors environment_issue (kind/detail/status).
export type EnvironmentIssue = {
  kind: string; // short slug: "missing_dependency" | "wrong_base_image" | "test_failure" | ...
  detail: string;
  status: "open" | "resolved";
};

export type VerifyVerdict = {
  verdict: "pass" | "fail";
  issues: Array<Pick<EnvironmentIssue, "kind" | "detail">>;
};

// Subset of environment_profile relevant to the prototype.
export type EnvironmentProfile = {
  organizationId: string;
  repoOwner: string;
  repoName: string;
  name: string; // 'default' | 'staging' | ...
  baseImage: string | null;
  packageManager: string | null;
  installCommands: string[];
  setupCommands: string[];
  buildCommands: string[];
  testCommands: string[];
  startCommands: string[];
  validationStatus: "unverified" | "verified" | "failed";
  lastVerifiedCommit: string | null;
  lastVerifiedAt: number | null;
  issues: EnvironmentIssue[];
};
