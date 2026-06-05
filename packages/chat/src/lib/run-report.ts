// Pure, client-side generation of a downloadable run report from REAL run data.
//
// A run report is a markdown document built ONLY from facts the control plane
// already has: the `RunRow` metadata (status, repo, PR url, timing, spend) and
// the run's derived activity (`deriveRunActivity` over the SDK history — the
// agent's own summary, the files it changed, and the edit content each
// file-editing tool call carried). Nothing is fabricated: panels with no
// derivable data render an honest "_none recorded._" line instead of inventing
// content. This keeps Export honest with no backend involvement.

import type { RunRow } from "@agent-coordinator/sdk";
import type { RunActivity } from "./run-activity.js";

/** Human runtime ("7m 42s") from a millisecond duration, or `null` when absent. */
function formatRuntime(ms: number | null): string | null {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return null;
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${seconds.toString().padStart(2, "0")}s`;
}

/** A fenced code block, only when there is body text to fence. */
function fence(label: string, body: string): string[] {
  return [`${label}`, "```", body, "```"];
}

/**
 * Build a markdown run report from real run metadata and (optionally) the run's
 * derived activity. Pure and total: `activity === undefined` (history could not
 * be fetched) or an empty activity yields honest "_none recorded._" sections
 * rather than omitting them, so the reader can tell "no data" from "not shown".
 */
export function buildRunReport(run: RunRow, activity?: RunActivity): string {
  const repo =
    run.repoOwner && run.repoName
      ? `${run.repoOwner}/${run.repoName}`
      : (run.repoOwner ?? run.repoName ?? "—");
  const runtime = formatRuntime(run.runtimeMs);

  const lines: string[] = [];
  lines.push(`# Run Report — ${run.runId}`, "");

  lines.push("## Overview", "");
  lines.push(`- **Run ID:** ${run.runId}`);
  lines.push(`- **Repo:** ${repo}`);
  if (run.baseBranch) lines.push(`- **Base branch:** ${run.baseBranch}`);
  lines.push(`- **Status:** ${run.status}`);
  if (run.testsStatus) lines.push(`- **Tests:** ${run.testsStatus}`);
  if (run.prUrl) lines.push(`- **PR:** ${run.prUrl}`);
  lines.push(`- **Runtime:** ${runtime ?? "—"}`);
  lines.push(`- **Model spend:** $${run.modelSpendUsd.toFixed(2)}`);
  lines.push(`- **Sandbox:** ${run.sandboxProvider}`);
  lines.push(`- **Started by:** ${run.actorUserId ?? "system"}`);
  lines.push(`- **Created:** ${run.createdAt}`);
  lines.push("");

  lines.push("## Summary", "");
  lines.push(activity?.summary ?? "_No agent summary recorded._");
  lines.push("");

  lines.push("## Changed files", "");
  if (activity && activity.changedFiles.length > 0) {
    for (const file of activity.changedFiles) lines.push(`- \`${file}\``);
  } else {
    lines.push("_No file changes recorded._");
  }
  lines.push("");

  lines.push("## Edits", "");
  const edits = (activity?.actions ?? []).filter(
    (a) => a.removed !== undefined || a.added !== undefined || a.content !== undefined,
  );
  if (edits.length > 0) {
    for (const edit of edits) {
      lines.push(`### ${edit.file ?? "(unknown file)"} — ${edit.tool}`, "");
      if (edit.removed !== undefined) lines.push(...fence("Removed:", edit.removed));
      if (edit.added !== undefined) lines.push(...fence("Added:", edit.added));
      if (edit.content !== undefined) lines.push(...fence("Content:", edit.content));
      lines.push("");
    }
  } else {
    lines.push("_No edits recorded._", "");
  }

  return `${lines.join("\n").trimEnd()}\n`;
}
