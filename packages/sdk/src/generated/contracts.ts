// Auto-generated from src/contracts/. Do not edit manually.
// Regenerate with:  npx tsx scripts/generate-sdk-contracts.ts
// Pure TypeScript declarations for the SDK; keep this file runtime-free.
export interface ErrorResponse {
  error: string;
}

export interface Identity {
  userId: string;
  organizationId: string;
}

export interface Pagination {
  cursor?: string;
  limit?: number;
}

export interface ApiKey {
  id: string;
  key: string;
  name: string | null;
  organizationId: string;
}

export interface CreateApiKeyBody {
  name?: string;
  expiresIn?: number | null;
}

export interface SessionIdParam {
  id: string;
}

export interface MessageIdParam {
  id: string;
  messageId: string;
}

export interface SecretKeyParam {
  key: string;
}

export interface EnvironmentIdParam {
  id: string;
}

export interface RunIdParam {
  id: string;
}

export interface Me {
  userId: string;
  organizationId: string;
}

export interface UserProfile {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
  emailVerified?: boolean;
}

export interface GithubStatus {
  linked: boolean;
  accountId?: string;
  scope?: string | null;
  expiresAt?: string | null;
}

export interface GithubRepo {
  id: number;
  name: string;
  fullName: string;
  private: boolean;
  htmlUrl: string;
  description: string | null;
  defaultBranch: string;
  updatedAt: string | null;
}

export interface GithubToken {
  accessToken: string;
  expiresAt: string | null;
}

export interface SessionRow {
  id: string;
  organizationId: string;
  createdByUserId: string;
  title: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSessionBody {
  title: string;
  repo_owner?: string;
  repo_name?: string;
  base_branch?: string;
  model?: string;
  reasoning_effort?: "low" | "medium" | "high" | "max";
  environment_profile_id?: string;
}

export interface UpdateSessionBody {
  title?: string;
  status?: string;
}

export type SessionList = SessionRow[];

export interface MessageRow {
  id: string;
  author_id: string;
  content: string;
  status: "pending" | "processing" | "completed" | "failed";
  started_at: number | null;
  error_message: string | null;
  created_at: number;
}

export interface PostMessageBody {
  author_id: string;
  content: string;
}

export type MessageList = MessageRow[];

export interface SecretSummary {
  key: string;
  createdAt: string;
  updatedAt: string;
  repoOwner?: string | null;
  repoName?: string | null;
  excludedRepos?: string | null;
  status?: "active" | "disabled" | "revoked" | null;
}

export interface SetSecretBody {
  value: string;
  excluded_repos?: string[];
}

export interface SetSecretStatusBody {
  status: "active" | "disabled";
}

export interface SecretQuery {
  repo?: string;
  scope?: "org" | "repo" | "team" | "environment" | "user";
  teamId?: string;
  environmentProfileId?: string;
  userId?: string;
}

export type SecretList = SecretSummary[];

export interface EnvironmentProfile {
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
  lastVerifiedAt: string | null;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateEnvironmentBody {
  repoOwner: string;
  repoName: string;
  name: string;
  teamId?: string | null;
  baseImage?: string | null;
  packageManager?: string | null;
  installCommands?: string[];
  setupCommands?: string[];
  testCommands?: string[];
  lintCommands?: string[];
  buildCommands?: string[];
  startCommands?: string[];
  servicesJson?: string | null;
  requiredSecrets?: string[];
  generatedFilesJson?: string | null;
  networkPolicyJson?: string | null;
}

export interface EnvironmentSecretStatus {
  environmentId: string;
  required: string[];
  present: string[];
  missing: string[];
}

export type EnvironmentList = EnvironmentProfile[];

export interface RunRow {
  runId: string;
  tenantId: string;
  repoOwner: string | null;
  repoName: string | null;
  baseBranch: string | null;
  actorUserId: string | null;
  apiKeyId: string | null;
  status: string;
  prUrl: string | null;
  testsStatus: string | null;
  runtimeMs: number | null;
  modelSpendUsd: number;
  sandboxProvider: string;
  traceId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RunEventRow {
  id: number;
  runId: string;
  tenantId: string;
  type: string;
  data: string | null;
  seq: number;
  createdAt: string;
}

export type RunDecision = "approved" | "changes_requested" | "discarded";

export interface RunApproval {
  id: number;
  runId: string;
  tenantId: string;
  reviewerUserId: string | null;
  reviewerApiKeyId: string | null;
  decision: RunDecision;
  comment: string | null;
  createdAt: string;
}

export interface RunDetail extends RunRow {
  events: RunEventRow[];
  approvals: RunApproval[];
}

export interface CreateApprovalBody {
  decision: RunDecision;
  comment?: string;
}

export type RunList = RunRow[];

export interface UsageTotals {
  runs: number;
  runtimeMs: number;
  modelSpendUsd: number;
}

export interface UsageByRepo {
  repo: string;
  runs: number;
  modelSpendUsd: number;
  runtimeMs: number;
}

export interface UsageByKey {
  apiKeyId: string | null;
  name: string | null;
  runs: number;
  modelSpendUsd: number;
  runtimeMs: number;
}

export interface UsageSummary {
  organizationId: string;
  totals: UsageTotals;
  byRepo: UsageByRepo[];
  byKey: UsageByKey[];
}

