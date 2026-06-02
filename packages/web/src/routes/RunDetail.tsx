import { useState } from "react";
import { Link, useParams } from "@tanstack/react-router";
import type { RunDecision } from "@agent-coordinator/sdk";
import { useRun } from "../hooks/useRun.js";

/**
 * /runs/:id — Diff / PR Review + approval checkpoint (T6).
 * See docs/design/.../page-flows/diff-pr-review.md.
 *
 * Delivers the policy/review surface and the approve-reject channel (wow #9):
 * run status, PR link, agent activity (event log), cost/risk, and an approval
 * card that records approve / request-changes / discard with full history.
 *
 * The literal split-diff / changed-files viewer (wow #1) needs the run's GitHub
 * diff, which requires the GitHub App integration that is currently PARKED — so
 * that panel is a labeled placeholder rather than a stub pretending to work.
 */

const STATUS_CLASS: Record<string, string> = {
  completed: "text-emerald-300",
  failed: "text-red-300",
  stopped: "text-amber-300",
  deleted: "text-zinc-400",
};

const DECISION_CLASS: Record<string, string> = {
  approved: "bg-emerald-950/50 text-emerald-300 border-emerald-900",
  changes_requested: "bg-amber-950/50 text-amber-300 border-amber-900",
  discarded: "bg-zinc-800/60 text-zinc-400 border-zinc-700",
};

const DECISION_LABEL: Record<string, string> = {
  approved: "Approved",
  changes_requested: "Changes requested",
  discarded: "Discarded",
};

export function RunDetail() {
  const { runId } = useParams({ from: "/app/runs/$runId" });
  const { run, loading, error, approve } = useRun(runId);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState<RunDecision | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  async function decide(decision: RunDecision) {
    setSubmitting(decision);
    setActionError(null);
    try {
      await approve({ decision, comment: comment.trim() || undefined });
      setComment("");
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(null);
    }
  }

  const latest = run?.approvals[0];

  return (
    <div className="flex h-full flex-col overflow-y-auto px-6 py-8">
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <div className="flex items-center justify-between">
          <Link to="/runs" className="text-xs text-zinc-400 hover:text-zinc-200">
            ← Run History
          </Link>
          {run?.prUrl && (
            <a
              href={run.prUrl}
              target="_blank"
              rel="noreferrer"
              className="text-xs text-accent hover:underline"
            >
              View PR ↗
            </a>
          )}
        </div>

        {error && (
          <p className="rounded border border-red-900 bg-red-950/40 p-3 text-xs text-red-300">
            {error}
          </p>
        )}
        {loading && !run && <p className="text-sm text-zinc-500">Loading…</p>}

        {run && (
          <>
            {/* Header: PR title-ish + status line */}
            <div>
              <h1 className="font-mono text-lg font-semibold">{run.runId}</h1>
              <p className="mt-1 text-xs text-zinc-500">
                <span className={STATUS_CLASS[run.status] ?? "text-zinc-300"}>
                  {run.status}
                </span>
                {" · "}
                Tests: {run.testsStatus ?? "—"}
                {" · "}
                {latest ? (
                  <span className={`rounded border px-1.5 py-0.5 ${DECISION_CLASS[latest.decision]}`}>
                    {DECISION_LABEL[latest.decision] ?? latest.decision}
                  </span>
                ) : (
                  <span className="text-zinc-400">Awaiting review</span>
                )}
              </p>
            </div>

            {/* Metadata grid */}
            <dl className="grid grid-cols-2 gap-3 rounded-lg border border-zinc-800 p-4 text-xs sm:grid-cols-4">
              {[
                ["Repo", run.repoOwner && run.repoName ? `${run.repoOwner}/${run.repoName}` : "—"],
                ["Branch", run.baseBranch ?? "—"],
                ["Model spend", `$${run.modelSpendUsd.toFixed(4)}`],
                ["Runtime", run.runtimeMs != null ? `${run.runtimeMs} ms` : "—"],
                ["Provider", run.sandboxProvider],
                ["Trace", run.traceId ?? "—"],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-[10px] uppercase tracking-wider text-zinc-500">{label}</dt>
                  <dd className="mt-0.5 truncate font-mono text-zinc-300" title={value ?? ""}>
                    {value}
                  </dd>
                </div>
              ))}
            </dl>

            {/* Diff viewer — gated on the parked GitHub App integration */}
            <div className="rounded-lg border border-dashed border-zinc-800 p-4">
              <p className="text-xs font-medium text-zinc-400">Changed files · Split diff</p>
              <p className="mt-1 text-xs text-zinc-600">
                The diff viewer renders the run's GitHub diff, which requires the
                GitHub App integration (currently parked). Until it lands, use the
                {run.prUrl ? " PR link above" : " PR link"} to review changes.
              </p>
            </div>

            {/* Agent activity (event log) */}
            <div className="rounded-lg border border-zinc-800">
              <p className="border-b border-zinc-800 px-4 py-2 text-xs font-medium text-zinc-400">
                Agent activity ({run.events.length} events)
              </p>
              <ul className="max-h-60 overflow-y-auto px-4 py-2 text-xs">
                {run.events.length === 0 && <li className="text-zinc-600">No events.</li>}
                {run.events.map((e) => (
                  <li key={e.id} className="flex gap-3 py-0.5 font-mono text-zinc-400">
                    <span className="w-8 text-right text-zinc-600">{e.seq}</span>
                    <span>{e.type}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Approval card */}
            <div className="rounded-lg border border-zinc-800 p-4">
              <p className="text-sm font-medium">Review decision</p>
              <textarea
                value={comment}
                onChange={(ev) => setComment(ev.target.value)}
                placeholder="Optional comment for the record…"
                rows={2}
                className="mt-2 w-full rounded border border-zinc-800 bg-zinc-950/50 px-2 py-1.5 text-xs text-zinc-200 placeholder:text-zinc-600"
              />
              {actionError && (
                <p className="mt-2 text-xs text-red-300">{actionError}</p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={submitting !== null}
                  onClick={() => decide("approved")}
                  className="rounded border border-emerald-800 bg-emerald-950/40 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-950/70 disabled:opacity-50"
                >
                  {submitting === "approved" ? "…" : "Approve"}
                </button>
                <button
                  type="button"
                  disabled={submitting !== null}
                  onClick={() => decide("changes_requested")}
                  className="rounded border border-amber-800 bg-amber-950/40 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-950/70 disabled:opacity-50"
                >
                  {submitting === "changes_requested" ? "…" : "Request changes"}
                </button>
                <button
                  type="button"
                  disabled={submitting !== null}
                  onClick={() => decide("discarded")}
                  className="rounded border border-zinc-700 bg-zinc-900/60 px-3 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-900 disabled:opacity-50"
                >
                  {submitting === "discarded" ? "…" : "Discard"}
                </button>
              </div>

              {run.approvals.length > 0 && (
                <ul className="mt-4 space-y-1.5 border-t border-zinc-800 pt-3 text-xs">
                  {run.approvals.map((a) => (
                    <li key={a.id} className="flex items-baseline gap-2">
                      <span className={`rounded border px-1.5 py-0.5 ${DECISION_CLASS[a.decision]}`}>
                        {DECISION_LABEL[a.decision] ?? a.decision}
                      </span>
                      <span className="text-zinc-500">
                        {a.reviewerUserId ? `user ${a.reviewerUserId.slice(0, 8)}` : a.reviewerApiKeyId ? `key ${a.reviewerApiKeyId.slice(0, 8)}` : "—"}
                      </span>
                      {a.comment && <span className="text-zinc-400">— {a.comment}</span>}
                      <span className="ml-auto text-zinc-600">
                        {new Date(a.createdAt).toLocaleString()}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
