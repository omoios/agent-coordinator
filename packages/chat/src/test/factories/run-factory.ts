import type { RunRow } from "@agent-coordinator/sdk";

function createRunId(seed?: string): string {
  return seed ? `run_${seed}` : `run_${Math.random().toString(36).slice(2, 8)}`;
}

export function fakeRun(overrides?: Partial<RunRow>): RunRow {
  const now = new Date().toISOString();

  return {
    runId: createRunId(),
    tenantId: "org_demo",
    repoOwner: "octocat",
    repoName: "Hello-World",
    baseBranch: "main",
    actorUserId: "user_demo",
    apiKeyId: null,
    status: "completed",
    prUrl: null,
    testsStatus: "passed",
    runtimeMs: 120000,
    modelSpendUsd: 0.42,
    sandboxProvider: "modal",
    traceId: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

export function fakeRuns(count = 3, overrides?: Partial<RunRow>): RunRow[] {
  return Array.from({ length: count }, (_, index) =>
    fakeRun({
      ...overrides,
      runId: overrides?.runId ?? createRunId(String(index)),
    }),
  );
}
