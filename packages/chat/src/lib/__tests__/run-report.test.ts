import { describe, it, expect } from "vitest";
import type { RunRow } from "@agent-coordinator/sdk";
import type { RunActivity } from "../run-activity.js";
import { buildRunReport } from "../run-report.js";

function run(overrides: Partial<RunRow> = {}): RunRow {
  return {
    runId: "run-42",
    tenantId: "org-1",
    repoOwner: "octo",
    repoName: "demo",
    baseBranch: "main",
    actorUserId: "kevin",
    apiKeyId: null,
    status: "completed",
    prUrl: "https://github.com/octo/demo/pull/7",
    testsStatus: "passing",
    runtimeMs: 462000,
    modelSpendUsd: 1.42,
    sandboxProvider: "modal",
    traceId: null,
    createdAt: "2026-06-05T10:42:00.000Z",
    updatedAt: "2026-06-05T10:49:42.000Z",
    ...overrides,
  };
}

const activity: RunActivity = {
  summary: "Fixed: expiry was in seconds, now scaled to ms.",
  actions: [
    {
      tool: "edit",
      file: "src/checkout/session.ts",
      removed: "expiresIn: 3600",
      added: "expiresIn: 3600 * 1000",
    },
    { tool: "write", file: "src/checkout/session.test.ts", content: "test('expiry', ...)" },
    { tool: "bash", file: undefined }, // a non-edit action: excluded from Edits
  ],
  changedFiles: ["src/checkout/session.ts", "src/checkout/session.test.ts"],
};

describe("buildRunReport", () => {
  it("renders real run metadata", () => {
    const md = buildRunReport(run(), activity);
    expect(md).toContain("# Run Report — run-42");
    expect(md).toContain("- **Run ID:** run-42");
    expect(md).toContain("- **Repo:** octo/demo");
    expect(md).toContain("- **Base branch:** main");
    expect(md).toContain("- **Status:** completed");
    expect(md).toContain("- **Tests:** passing");
    expect(md).toContain("- **PR:** https://github.com/octo/demo/pull/7");
    expect(md).toContain("- **Runtime:** 7m 42s");
    expect(md).toContain("- **Model spend:** $1.42");
    expect(md).toContain("- **Sandbox:** modal");
    expect(md).toContain("- **Started by:** kevin");
    expect(md).toContain("- **Created:** 2026-06-05T10:42:00.000Z");
  });

  it("renders the agent summary, changed files, and edit content from activity", () => {
    const md = buildRunReport(run(), activity);
    expect(md).toContain("Fixed: expiry was in seconds, now scaled to ms.");
    expect(md).toContain("- `src/checkout/session.ts`");
    expect(md).toContain("- `src/checkout/session.test.ts`");
    expect(md).toContain("### src/checkout/session.ts — edit");
    expect(md).toContain("expiresIn: 3600");
    expect(md).toContain("expiresIn: 3600 * 1000");
    expect(md).toContain("### src/checkout/session.test.ts — write");
    expect(md).toContain("test('expiry', ...)");
  });

  it("excludes non-edit actions (no removed/added/content) from the Edits section", () => {
    const md = buildRunReport(run(), activity);
    // The `bash` action carried no change payload — it must not appear as an edit.
    expect(md).not.toContain("— bash");
  });

  it("omits the PR line when there is no PR url", () => {
    const md = buildRunReport(run({ prUrl: null }));
    expect(md).not.toContain("- **PR:**");
  });

  it("shows an em dash for an absent runtime instead of fabricating one", () => {
    const md = buildRunReport(run({ runtimeMs: null }), activity);
    expect(md).toContain("- **Runtime:** —");
  });

  it("falls back to honest empty sections when activity is undefined", () => {
    const md = buildRunReport(run());
    expect(md).toContain("_No agent summary recorded._");
    expect(md).toContain("_No file changes recorded._");
    expect(md).toContain("_No edits recorded._");
  });

  it("stays honest for an empty activity (no summary, no files, no actions)", () => {
    const md = buildRunReport(run(), { actions: [], changedFiles: [] });
    expect(md).toContain("_No agent summary recorded._");
    expect(md).toContain("_No file changes recorded._");
    expect(md).toContain("_No edits recorded._");
  });

  it("renders a single repo segment when one side is missing", () => {
    expect(buildRunReport(run({ repoName: null }))).toContain("- **Repo:** octo");
    expect(buildRunReport(run({ repoOwner: null, repoName: null }))).toContain(
      "- **Repo:** —",
    );
  });
});
