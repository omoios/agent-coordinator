import { Link } from "@tanstack/react-router";
import type { RunRow } from "@agent-coordinator/sdk";
import { useRuns } from "../hooks/useRuns.js";

/**
 * /runs — Run History. The first visible governance surface: every durable run
 * (T1) listed with its tenant attribution, status, model spend, PR, runtime and
 * sandbox provider. Tenant-scoped server-side, so this only ever shows the
 * caller's org. See docs/design/.../01-product/page-flows/run-history.md.
 */

const STATUS_CLASS: Record<string, string> = {
  completed: "bg-emerald-950/50 text-emerald-300 border-emerald-900",
  failed: "bg-red-950/50 text-red-300 border-red-900",
  stopped: "bg-amber-950/50 text-amber-300 border-amber-900",
  deleted: "bg-zinc-800/50 text-zinc-400 border-zinc-700",
};

function formatRuntime(ms: number | null): string {
  if (ms == null) return "—";
  if (ms < 1000) return `${ms}ms`;
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}m ${sec}s`;
}

function actorLabel(run: RunRow): string {
  if (run.apiKeyId) return `key ${run.apiKeyId.slice(0, 8)}`;
  if (run.actorUserId) return `user ${run.actorUserId.slice(0, 8)}`;
  return "—";
}

export function Runs() {
  const { rows, loading, error } = useRuns();

  return (
    <div className="flex h-full flex-col overflow-y-auto px-6 py-8">
      <div className="mx-auto w-full max-w-6xl space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold">Run History</h1>
            <p className="mt-1 text-xs text-zinc-500">
              Every agent run, with tenant attribution, status, model spend and
              the PR it produced. Durable — survives sandbox teardown.
            </p>
          </div>
          <Link to="/" className="text-xs text-zinc-400 hover:text-zinc-200">
            ← Back
          </Link>
        </div>

        {error && (
          <p className="rounded border border-red-900 bg-red-950/40 p-3 text-xs text-red-300">
            {error}
          </p>
        )}

        <div className="overflow-hidden rounded-lg border border-zinc-800">
          {loading && rows.length === 0 && (
            <p className="px-4 py-3 text-sm text-zinc-500">Loading…</p>
          )}

          {!loading && rows.length === 0 && !error && (
            <div className="px-4 py-12 text-center">
              <p className="text-sm text-zinc-400">No runs yet.</p>
              <p className="mt-1 text-xs text-zinc-600">
                Start a session and run the agent — completed and stopped runs
                appear here with their cost and trace.
              </p>
              <Link
                to="/new"
                className="mt-4 inline-flex rounded border border-zinc-800 bg-zinc-900/50 px-3 py-1.5 text-xs font-medium text-zinc-100 hover:bg-zinc-900"
              >
                + New session
              </Link>
            </div>
          )}

          {rows.length > 0 && (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-800 text-[10px] uppercase tracking-wider text-zinc-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Run</th>
                  <th className="px-3 py-2 font-medium">Repo</th>
                  <th className="px-3 py-2 font-medium">Branch</th>
                  <th className="px-3 py-2 font-medium">Actor / Key</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">PR</th>
                  <th className="px-3 py-2 text-right font-medium">Runtime</th>
                  <th className="px-3 py-2 text-right font-medium">Spend</th>
                  <th className="px-3 py-2 font-medium">Provider</th>
                  <th className="px-3 py-2 font-medium">Created</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((run) => (
                  <tr
                    key={run.runId}
                    className="border-b border-zinc-900 last:border-b-0 hover:bg-zinc-900/40"
                  >
                    <td className="px-3 py-2 font-mono" title={run.runId}>
                      <Link
                        to="/runs/$runId"
                        params={{ runId: run.runId }}
                        className="text-accent hover:underline"
                      >
                        {run.runId.slice(0, 8)}
                      </Link>
                    </td>
                    <td className="px-3 py-2 text-zinc-400">
                      {run.repoOwner && run.repoName
                        ? `${run.repoOwner}/${run.repoName}`
                        : "—"}
                    </td>
                    <td className="px-3 py-2 font-mono text-zinc-500">
                      {run.baseBranch ?? "—"}
                    </td>
                    <td className="px-3 py-2 font-mono text-zinc-500">{actorLabel(run)}</td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] ${
                          STATUS_CLASS[run.status] ?? STATUS_CLASS.deleted
                        }`}
                      >
                        {run.status}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {run.prUrl ? (
                        <a
                          href={run.prUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-accent hover:underline"
                        >
                          PR ↗
                        </a>
                      ) : (
                        <span className="text-zinc-600">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-zinc-400">
                      {formatRuntime(run.runtimeMs)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-zinc-300">
                      ${run.modelSpendUsd.toFixed(4)}
                    </td>
                    <td className="px-3 py-2 text-zinc-500">{run.sandboxProvider}</td>
                    <td className="px-3 py-2 text-zinc-500">
                      {new Date(run.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
